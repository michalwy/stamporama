import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import {
  extractMarketDatapoints,
  extractObservationDatapoints,
  type MarketLotInput,
} from "./market-value";
import { valuateItemRows, type ValuationRow } from "./item-valuation";
import { buildEffectivePrimaryCatalogMap, getCollectionBaseCurrency } from "./pricing";
import {
  groupTrendLabel,
  effectiveCatalogueFactor,
  learnedCatalogueRatio,
  ratioBucketLabel,
  resolveGroupTrend,
  resolveRealizationRatio,
  type GroupTrend,
  type RatioObservation,
  type RatioSubject,
  type ResolvedRatio,
} from "./realization-ratio";
import { isUnknownVariantStamp, VARIANT_FLAG_SELECT } from "./variant-classification";
import { onlySettledLots, type SettledConditionLot } from "./auction-line-condition";
import { OBSERVATION_SELECT, observationInput } from "./price-observations";
import { anchoringResolver, resultMarket } from "./market-anchoring";
import { buildAnchoringMarketsMap, getCollectionHomeMarket } from "./market-anchorings";
import { cachedRealizationRatios } from "./realization-ratio-cache";

// **The learned realization ratio, read out of the lots already recorded** (#520; ADR-0029 §2).
//
// The ladder itself is in the pure `realization-ratio.ts`. What this module does is the three
// things that need a database: turn every closed, priced lot of the collection into datapoints
// (ADR-0022's own extraction, reused rather than re-derived), divide each one by the catalogue
// value of its key, and name the bucket the ladder came back with.
//
// **Computed on demand, nothing stored** (ADR-0029 §10). A stored ratio table would need
// invalidating on every lot edit, every catalogue price change and every area reassignment, and the
// figures move slowly enough that recomputing them per page costs less than one class of staleness
// bug.
//
// **Exact price observations from other people's auctions count too** (#1633; ADR-0063 §7): each is
// one stamp at one key, taken whole, read against its key's catalogue value exactly as a single-line
// lot is. Uncertain ones never do — the same rule market value follows.
//
// **Only results from a stamp's own anchoring markets teach** (#1634; ADR-0064 §4): a ratio is a
// datapoint over a catalogue value, and a datapoint its own stamp does not count is a hint there and
// a hint here. Each is judged by the stamp it is about, never by the stamp being anchored.
//
// **The whole collection is read, not the stamps being anchored.** Bucket 4 is *every* ratio
// recorded, and buckets 1–3 are ratios about other stamps by definition — the point of the ladder
// is to price a stamp that has no evidence of its own. So the query is the collection's closed
// lots, once, and the resolver it returns answers a whole page of lines off that one load.
//
// Catalogue values come from `valuateItemRows` (`item-valuation.ts`) exactly as `market-values.ts` takes
// them: the area's primary catalogue at its latest edition, format factors per ADR-0020, the
// unknown-variant rollup per #238, in the collection's base currency. The market side of the ratio
// is in the base currency too, so the ratio is unitless and applies to a catalogue value in any
// currency (ADR-0029 §5).
//
// **The catalogue is a bucket, and its manual factor the rung beneath it** (#1828). An observation's
// catalogue is the book its catalogue value was read in (`CopyValuation.catalogNameId`); the subject's
// is its primary area's effective primary catalogue — the only book `valuateItemRows` ever reads a
// copy's figure from — so callers keep asking with area, condition and year and never name a book.
//
// **Pieces are left out** (#2359): a lot or an observation in a format on cover or on piece is a
// cover's price, and a cover's catalogue value is its method's result, not a stamp's.
//
// Ownership is **not** checked here — every entry point is called from a module that has already
// resolved the collection for the owner.

const RATIO_LOT_SELECT = {
  id: true,
  // Named, dated and linkable — a bucket expanded into the lots it was learned from (#602) has to
  // reach them, and these are the same fields `market-values.ts` shows its own evidence with.
  auctionLotNo: true,
  lotNo: true,
  title: true,
  endsAt: true,
  finalPrice: true,
  fxRateToBase: true,
  auctionSale: {
    select: {
      id: true,
      name: true,
      currency: true,
      seller: { select: { market: true } },
      platform: { select: { market: true } },
    },
  },
  lines: {
    orderBy: { id: "asc" },
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      quantity: true,
      condition: { select: { abbreviation: true } },
      stamp: {
        select: {
          name: true,
          issuedYear: true,
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          variants: { select: VARIANT_FLAG_SELECT },
          ...VARIANT_FLAG_SELECT,
        },
      },
    },
  },
} satisfies Prisma.AuctionLotSelect;

/** An observation as the ladder reads it: what market value reads, plus the stamp's area and year
 * the buckets are drawn on, and its name for the drill-down. */
const RATIO_OBSERVATION_SELECT = {
  ...OBSERVATION_SELECT,
  stamp: {
    select: {
      name: true,
      issuedYear: true,
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      variants: { select: VARIANT_FLAG_SELECT },
      ...VARIANT_FLAG_SELECT,
    },
  },
} satisfies Prisma.PriceObservationSelect;

type RatioObservationRow = Prisma.PriceObservationGetPayload<{ select: typeof RATIO_OBSERVATION_SELECT }>;

type RatioLotPayload = Prisma.AuctionLotGetPayload<{ select: typeof RATIO_LOT_SELECT }>;
/** A lot whose every line has its condition settled — the only kind that is evidence (#1623). */
type RatioLotRow = SettledConditionLot<RatioLotPayload>;
type RatioLineRow = RatioLotRow["lines"][number];

/** The area a stamp is priced under: its primary link, else whichever link it has. The same
 * resolution every other stamp surface makes, so a line and the evidence behind it are bucketed on
 * the same area. */
export function primaryAreaIdOf(links: { collectionAreaId: string; isPrimary: boolean }[]): string | null {
  const link = links.find((l) => l.isPrimary) ?? links[0];
  return link?.collectionAreaId ?? null;
}

/** What a caller asks the ladder about: the subject's catalogue is derived here, from its area. */
export type LadderSubject = Omit<RatioSubject, "catalogNameId">;

/** A collection's catalogues as the ladder reads them: the area → book map and each book's name and
 * manual factor. Loaded before anything else, since even a collection with nothing recorded applies
 * its manual factors. */
interface CatalogueLadderContext {
  catalogueByArea: Map<string, string | null>;
  /** Each book's name and the factor the ladder applies for it: its own, else its vendor's (#3049),
   *  with the vendor named when inherited. */
  catalogues: Map<string, { name: string; manualFactor: number | null; factorVendor: string | null }>;
}

async function loadCatalogueLadderContext(collectionId: string): Promise<CatalogueLadderContext> {
  const [catalogueByArea, names] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    collectionDb(collectionId).catalogName.findMany({
      where: { vendor: { collectionId } },
      select: {
        id: true,
        name: true,
        manualFactor: true,
        vendor: { select: { name: true, manualFactor: true } },
      },
    }),
  ]);
  return {
    catalogueByArea,
    catalogues: new Map(
      names.map((n) => [
        n.id,
        {
          // The name the areas screen gives a valuing volume — `Michel / Online`.
          name: `${n.vendor.name} / ${n.name}`,
          ...ladderFactor(n),
        },
      ])
    ),
  };
}

/** A book's factor as the ladder applies it — its own, else its vendor's (#3049). */
function ladderFactor(n: {
  manualFactor: { toString(): string } | null;
  vendor: { name: string; manualFactor: { toString(): string } | null };
}): { manualFactor: number | null; factorVendor: string | null } {
  const { factor, inheritedFrom } = effectiveCatalogueFactor(
    n.manualFactor === null ? null : Number(n.manualFactor),
    { name: n.vendor.name, factor: n.vendor.manualFactor === null ? null : Number(n.vendor.manualFactor) }
  );
  return { manualFactor: factor, factorVendor: inheritedFrom };
}

/** Resolve one subject against loaded evidence and name its bucket — the one spelling shared by the
 * full resolver and the empty one. */
function resolveSubject(
  subject: LadderSubject,
  observations: RatioObservation[],
  fallbackPercent: number,
  catalogues: CatalogueLadderContext,
  names: { areaName: string | null; conditionName: string | null }
): RealizationRatio {
  const catalogNameId = subject.areaId ? (catalogues.catalogueByArea.get(subject.areaId) ?? null) : null;
  const catalogue = catalogNameId ? catalogues.catalogues.get(catalogNameId) : undefined;
  const resolved = resolveRealizationRatio(
    { ...subject, catalogNameId },
    observations,
    fallbackPercent,
    catalogue?.manualFactor ?? null,
    catalogue?.factorVendor ?? null
  );
  return {
    ...resolved,
    bucketLabel: ratioBucketLabel(resolved, { ...names, catalogueName: catalogue?.name ?? null }),
  };
}

/** A group's price trend with its bucket named (#2460) — what a stamp with too few results of its
 * own borrows, and says it borrowed. */
export interface BorrowedTrend extends GroupTrend {
  /** e.g. `Polska Ludowa, MNH, 1945–1949`. */
  bucketLabel: string;
}

/** A resolved ratio with the bucket named — what #511 renders and #510 anchors a line on. */
export interface RealizationRatio extends ResolvedRatio {
  /** e.g. `Polska Ludowa, MNH, 1945–1949`. */
  bucketLabel: string;
}

/**
 * The collection's ratio evidence, loaded once and asked many times.
 *
 * Every line of a page resolves its own sample — the period bucket is a window centred on the
 * stamp being anchored — so the resolver is a function over the loaded observations rather than a
 * precomputed table.
 */
export interface RealizationRatioResolver {
  resolve(subject: LadderSubject): RealizationRatio;
  /** The price trend of the subject's group (#2460) — area × condition × period, then area ×
   * condition — or null when neither holds enough results. Read off the same loaded ratios. */
  trend(subject: LadderSubject): BorrowedTrend | null;
  /** What one catalogue's own results say, with no minimum sample (#1828) — the learned figure the
   * catalogue settings show beside the manual factor. */
  learnedForCatalogue(catalogNameId: string): { ratio: number | null; n: number };
  /** A catalogue's name as the areas screen gives a valuing volume — `Michel / Online` — or null for
   * one this collection does not have. Loaded with the ladder, so a caller naming the book a figure
   * was read in (#1839) asks nothing more of the database. */
  catalogueName(catalogNameId: string): string | null;
  /** Observations behind every answer, for a caller that wants to say how much was recorded at
   * all. Deduplication is per bucket, so this is the raw count. */
  observationCount: number;
  /**
   * The lots a resolved bucket was learned from, newest first — the drill-down behind an estimated
   * figure (#602).
   *
   * Deliberately **not** part of {@link RealizationRatio}: the lot rows are only wanted by the one
   * surface that expands a figure, while `resolve` runs per line for a whole page of lots (#511)
   * and has no use for them. Empty at `fallback`, which is a policy percentage and has no evidence
   * by definition.
   */
  describeLots(resolved: ResolvedRatio): RatioEvidenceLot[];
  /** The price observations among a resolved bucket's evidence (#1633), newest sale first — the
   * other half of {@link describeLots}, kept apart for the same reason market value keeps its lots
   * and its observations apart: one is a link to a lot, the other a source to read. */
  describeObservations(resolved: ResolvedRatio): RatioEvidenceObservation[];
}

/** One lot behind a bucket's median, in the shape the market-value evidence list already uses. */
export interface RatioEvidenceLot {
  lotId: string;
  /** Ours, per collection (#432). */
  auctionLotNo: number;
  /** The house's own number, when it was typed in. */
  lotNo: string | null;
  lotTitle: string | null;
  saleId: string;
  saleName: string;
  endsAt: Date;
  /** The stamp this ratio was read off, and at what condition — a bucket is other stamps' evidence
   * by construction, so saying which ones is most of what makes it arguable. */
  stampName: string | null;
  conditionAbbreviation: string;
  /** What this observation contributed, unitless. */
  ratio: number;
  /** Carved out of a mixed lot's pro-rata split rather than taken whole (ADR-0022 §3). */
  split: boolean;
}

/** One price observation behind a bucket's median (#1633). */
export interface RatioEvidenceObservation {
  observationId: string;
  soldOn: Date;
  platformName: string;
  auctionHouseName: string | null;
  auctionName: string | null;
  lotNo: string | null;
  url: string | null;
  stampName: string | null;
  conditionAbbreviation: string;
  /** What this observation contributed, unitless. */
  ratio: number;
}

/**
 * Load every ratio the collection has recorded and return a resolver over them.
 *
 * A collection with no closed lots yields a resolver that answers `fallback` to everything, which
 * is the cold start ADR-0029 §9 describes and not an error.
 */
export function loadRealizationRatios(collectionId: string): Promise<RealizationRatioResolver> {
  // Kept for a while once learned (#2426) — `realization-ratio-cache.ts` has the rule.
  return cachedRealizationRatios(collectionId, () => learnRealizationRatios(collectionId));
}

async function learnRealizationRatios(collectionId: string): Promise<RealizationRatioResolver> {
  const [collection, catalogues, lots, observationRows] = await Promise.all([
    collectionDb(collectionId).collection.findUnique({
      where: { id: collectionId },
      select: { bidFallbackPercent: true },
    }),
    loadCatalogueLadderContext(collectionId),
    collectionDb(collectionId).auctionLot.findMany({
      where: {
        // The lifecycle plus a price, and nothing else (ADR-0022 §2): won, lost and merely observed
        // are all real prices the market paid.
        status: "closed",
        finalPrice: { not: null },
        auctionSale: { collectionId },
        AND: [
          // …once every line's condition is settled (#1623): a share of the price cannot be stated
          // as a fraction of a catalogue value the line has not committed to.
          { lines: { none: { conditionId: null } } },
          // …and none of it is a piece on cover or on piece (#2359): a cover's value is not a
          // stamp's, so what it fetched says nothing about how far a stamp's catalogue overstates.
          { lines: { none: { format: { is: { pieceKind: { not: null } } } } } },
        ],
      },
      select: RATIO_LOT_SELECT,
    }).then(onlySettledLots),
    // Only the ones that name a condition can be exact; the extraction judges the rest.
    collectionDb(collectionId).priceObservation.findMany({
      where: {
        collectionId,
        conditionId: { not: null },
        // A piece is left out for the lots' reason (#2359).
        NOT: { format: { is: { pieceKind: { not: null } } } },
      },
      select: RATIO_OBSERVATION_SELECT,
    }),
  ]);
  const fallbackPercent = collection?.bidFallbackPercent ?? 100;

  if (lots.length === 0 && observationRows.length === 0) return emptyResolver(fallbackPercent, catalogues);

  const homeMarket = await getCollectionHomeMarket(collectionId);
  const [baseCurrency, areas, conditions, anchorsByArea] = await Promise.all([
    getCollectionBaseCurrency(collectionId),
    collectionDb(collectionId).collectionArea.findMany({ where: { collectionId }, select: { id: true, name: true } }),
    collectionDb(collectionId).stampCondition.findMany({
      where: { collectionId },
      // Conditions are named by their **abbreviation** (`MNH`), which is what every other
      // figure-beside-a-condition surface prints.
      select: { id: true, abbreviation: true },
    }),
    buildAnchoringMarketsMap(collectionId, homeMarket),
  ]);
  const areaNames = new Map(areas.map((a) => [a.id, a.name]));
  const conditionNames = new Map(conditions.map((c) => [c.id, c.abbreviation]));

  // Every line of every closed lot, valued in one pass — the lines the split weighs against are the
  // same ones that become ratios themselves — and every observation beside them.
  const valuations = await valuateItemRows(collectionId, [
    ...lots.flatMap((lot) =>
      lot.lines.map<ValuationRow>((line) => ({
        id: line.id,
        stampId: line.stampId,
        conditionId: line.conditionId,
        certificateStatusId: line.certificateStatusId,
        formatId: line.formatId,
        unknownVariant: isUnknownVariantStamp(line.stamp),
        copy: null,
        faultReductionPercent: null,
        valueModifier: null,
        candidateStampIds: null,
      }))
    ),
    ...observationRows.map<ValuationRow>((row) => ({
      id: row.id,
      stampId: row.stampId,
      // Filtered to a named condition by the query above.
      conditionId: row.conditionId!,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
      unknownVariant: isUnknownVariantStamp(row.stamp),
      copy: null,
      faultReductionPercent: null,
      valueModifier: null,
      candidateStampIds: null,
    })),
  ]);

  const lineRows = new Map<string, RatioLineRow>();
  for (const lot of lots) for (const line of lot.lines) lineRows.set(line.id, line);

  const input = lots.map<MarketLotInput>((lot) => ({
    lotId: lot.id,
    status: "closed",
    endsAt: lot.endsAt,
    finalPrice: lot.finalPrice?.toString() ?? null,
    fxRateToBase: lot.fxRateToBase?.toString() ?? null,
    inBaseCurrency: lot.auctionSale.currency === baseCurrency,
    market: resultMarket(lot.auctionSale.seller, lot.auctionSale.platform),
    lines: lot.lines.map((line) => ({
      lineId: line.id,
      stampId: line.stampId,
      conditionId: line.conditionId,
      certificateStatusId: line.certificateStatusId,
      formatId: line.formatId,
      quantity: line.quantity,
      unitCatalogueValue: valuations.get(line.id)?.baseAmount ?? null,
    })),
  }));

  const observationById = new Map<string, RatioObservationRow>(observationRows.map((row) => [row.id, row]));

  const observations: RatioObservation[] = [];
  const datapoints = [
    ...extractMarketDatapoints(input),
    ...extractObservationDatapoints(observationRows.map((row) => observationInput(row, baseCurrency))),
  ];
  // The area each datapoint's stamp is valued in, read off the rows already loaded.
  const areaOfStamp = new Map<string, string | null>();
  for (const lot of lots) {
    for (const line of lot.lines) areaOfStamp.set(line.stampId, primaryAreaIdOf(line.stamp.stampAreaLinks));
  }
  for (const row of observationRows) areaOfStamp.set(row.stampId, primaryAreaIdOf(row.stamp.stampAreaLinks));
  const anchoring = anchoringResolver(homeMarket, areaOfStamp, anchorsByArea);

  for (const point of datapoints) {
    if (!anchoring.anchors(point.key.stampId, point.market)) continue;
    // A datapoint whose key has no catalogue value yields a market value but no ratio — there is
    // nothing to state it as a fraction of.
    const valuedId = point.source.kind === "lot" ? point.source.lineId : point.source.observationId;
    const valuation = valuations.get(valuedId);
    const catalogueValue = valuation?.baseAmount ?? null;
    if (catalogueValue === null || catalogueValue <= 0) continue;
    const stamp =
      point.source.kind === "lot"
        ? lineRows.get(point.source.lineId)?.stamp
        : observationById.get(point.source.observationId)?.stamp;
    if (!stamp) continue;
    observations.push({
      source: point.source,
      split: point.split,
      ratio: point.amount / catalogueValue,
      at: point.at,
      areaId: primaryAreaIdOf(stamp.stampAreaLinks),
      conditionId: point.key.conditionId,
      issuedYear: stamp.issuedYear,
      catalogNameId: valuation?.catalogNameId ?? null,
    });
  }

  const lotById = new Map(lots.map((lot) => [lot.id, lot]));
  const conditionAbbreviationOf = (id: string) => conditionNames.get(id) ?? "";

  return {
    observationCount: observations.length,
    describeObservations(resolved) {
      return resolved.observations
        .map<RatioEvidenceObservation | null>((observation) => {
          if (observation.source.kind !== "observation") return null;
          const row = observationById.get(observation.source.observationId);
          if (!row) return null;
          return {
            observationId: row.id,
            soldOn: row.soldOn,
            platformName: row.platform.name,
            auctionHouseName: row.auctionHouse?.name ?? null,
            auctionName: row.auctionName,
            lotNo: row.lotNo,
            url: row.url,
            stampName: row.stamp.name,
            conditionAbbreviation: conditionAbbreviationOf(observation.conditionId),
            ratio: observation.ratio,
          };
        })
        .filter((row): row is RatioEvidenceObservation => row !== null)
        .sort((a, b) => b.soldOn.getTime() - a.soldOn.getTime());
    },
    describeLots(resolved) {
      return resolved.observations
        .map<RatioEvidenceLot | null>((observation) => {
          if (observation.source.kind !== "lot") return null;
          const lot = lotById.get(observation.source.lotId);
          const line = lineRows.get(observation.source.lineId);
          if (!lot || !line) return null;
          return {
            lotId: lot.id,
            auctionLotNo: lot.auctionLotNo,
            lotNo: lot.lotNo,
            lotTitle: lot.title,
            saleId: lot.auctionSale.id,
            saleName: lot.auctionSale.name,
            endsAt: lot.endsAt,
            stampName: line.stamp.name,
            conditionAbbreviation: line.condition.abbreviation,
            ratio: observation.ratio,
            split: observation.split,
          };
        })
        .filter((lot): lot is RatioEvidenceLot => lot !== null)
        .sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime());
    },
    learnedForCatalogue(catalogNameId) {
      return learnedCatalogueRatio(catalogNameId, observations);
    },
    catalogueName: (catalogNameId) => catalogues.catalogues.get(catalogNameId)?.name ?? null,
    resolve(subject) {
      return resolveSubject(subject, observations, fallbackPercent, catalogues, {
        areaName: subject.areaId ? (areaNames.get(subject.areaId) ?? null) : null,
        conditionName: conditionNames.get(subject.conditionId) ?? null,
      });
    },
    trend(subject) {
      const group = resolveGroupTrend(subject, observations);
      if (group === null) return null;
      return {
        ...group,
        bucketLabel: groupTrendLabel(group, {
          areaName: subject.areaId ? (areaNames.get(subject.areaId) ?? null) : null,
          conditionName: conditionNames.get(subject.conditionId) ?? null,
        }),
      };
    },
  };
}

/** A resolver over no evidence at all: a catalogue's manual factor where it has one, the fallback
 * everywhere else, and nothing more is queried to say so. */
function emptyResolver(
  fallbackPercent: number,
  catalogues: CatalogueLadderContext
): RealizationRatioResolver {
  return {
    observationCount: 0,
    describeLots: () => [],
    describeObservations: () => [],
    learnedForCatalogue: () => ({ ratio: null, n: 0 }),
    trend: () => null,
    catalogueName: (catalogNameId) => catalogues.catalogues.get(catalogNameId)?.name ?? null,
    resolve(subject) {
      return resolveSubject(subject, [], fallbackPercent, catalogues, { areaName: null, conditionName: null });
    },
  };
}

/**
 * Each catalogue's learned factor, for the catalogue settings (#1828): *catalogue ÷ realised*, the
 * inverse of the catalogue bucket's median, so it reads in the same unit as the manual factor beside
 * it. Null with `n = 0` for a catalogue nothing has been recorded against.
 */
export async function readLearnedCatalogueFactors(
  collectionId: string
): Promise<Map<string, { factor: number | null; n: number }>> {
  const [resolver, names] = await Promise.all([
    loadRealizationRatios(collectionId),
    collectionDb(collectionId).catalogName.findMany({ where: { vendor: { collectionId } }, select: { id: true } }),
  ]);
  return new Map(
    names.map(({ id }) => {
      const learned = resolver.learnedForCatalogue(id);
      return [id, { factor: learned.ratio === null ? null : 1 / learned.ratio, n: learned.n }];
    })
  );
}
