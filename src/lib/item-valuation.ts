import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import {
  buildDescendantMap,
  buildEffectivePrimaryCatalogMap,
  getCollectionBaseCurrency,
  getLatestEditionYearByName,
  safeRateMap,
} from "./pricing";
import type { RawCatalogPrice } from "./catalog-price";
import { makeFormatFactorLookup, makeStillValidLookup } from "./format-pricing";
import { PIECE_COPY_SELECT, pieceCopyOf, type PieceCopyInput } from "./carrier-value";
import {
  DEFAULT_FRANKING,
  DEFAULT_VALUATION_METHOD,
  PIECE_PRICES,
  inheritedMethod,
  isPiece,
  isPieceKind,
  isValuationMethod,
  mostExpensiveStamp,
  resolveMethod,
  valuePiece,
  type MethodArea,
  type PieceComponent,
  type PieceKind,
  type PieceOriginal,
  type PiecePrice,
  type ValuationMethod,
} from "./piece-valuation";
import {
  methodRolesOf,
  roleOfPrice,
  type PieceColumn,
  type UnmappedRole,
  type ValuationMethodRoles,
} from "./valuation-method-roles";
import {
  applyFaultReduction,
  applyValueModifier,
  markOlderEdition,
  valuateCandidateCopy,
  valuateCopy,
  valuatePiece,
  type CopyValuation,
  type ValueModifier,
} from "./valuation";
import {
  effectiveActsAsVariant,
  isUnknownVariantCopy,
  isUnknownVariantStamp,
  VARIANT_FLAG_SELECT,
} from "./variant-classification";
import { parsePriceCellInput } from "./catalog-price-mark";
import { roundAmount } from "./decimal-input";
import type { TypedPiecePrice } from "./piece-price-entry";
import type { StillValidRule } from "./still-valid-postage";

// Split out of the old `items.ts` so that **market** valuation can reuse it without the two modules
// importing each other: `market-values.ts` values a lot's lines with the very same rule a copy is
// valued by (#456), and `holdings/value-summaries.ts` in turn needs the market medians for its holdings total (#458).
// One shared module below both is what keeps that from being a cycle.
// ── Copy valuation (ADR-0007 §7) ────────────────────────────────────────────
// Assembles the inputs the pure `valuateCopy` needs (area primary catalog, own +
// descendant-variant prices, currency rates) and delegates the rule to `valuation.ts`.

/**
 * Minimal projection needed to value one thing from the catalog.
 *
 * Nothing here is copy-specific: it is a **stamp × condition × certificate × format**, of which a
 * physical copy is one instance and an auction lot's composition line (#353) is another. `id` is
 * only the key the result map is returned under, so a caller may key by whatever it holds.
 */
export interface ValuationRow {
  id: string;
  stampId: string;
  /** Null for a **piece** copy, which has no condition (#2383) and is valued by its method from the
   *  conditions it maps, never from this. A row that is not a piece and has none is unpriced. */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** The copy's physical format (#343); null is the single. */
  formatId: string | null;
  /** True when the copy links to a base stamp that has variants (variant unknown) — and, under an
   *  umbrella that can also be the main type, is not that main type (`isUnknownVariantCopy`, #2873). */
  unknownVariant: boolean;
  /**
   * Non-null exactly when the row is a **copy**: what decides whether it is a **piece** (#2359;
   * ADR-0076) — several stamps on it, or a format of kind *On cover* or *On piece* — and how one is
   * valued, its franking and its own method. A piece is valued by its method from its stamps' prices,
   * never from the leading stamp's cell of the grid.
   *
   * Required rather than optional, and that is the point: every caller has to say whether its row is
   * a copy — an omitted field would quietly value a cover at its leading stamp. A row that is not a
   * copy (an auction lot line, a trade receive line, a piece's own component) passes
   * `null`. Build it from a copy with {@link copyValuationOf}.
   */
  copy: PieceCopyInput | null;
  /**
   * The percentage this **copy's** faults take off its value (#1560), or null for none — and null for
   * every row that is not a copy. Required for `copy`'s reason: a copy reader that forgot it would
   * quietly value a faulty piece at the full figure. Build both from a copy with
   * {@link copyValuationOf}.
   */
  faultReductionPercent: number | null;
  /**
   * The modifier on this **copy's** catalogue value (#2357) — a percentage, an amount and a note — or
   * null for none and for every row that is not a copy. Applied before `faultReductionPercent`.
   * Required for `copy`'s reason; built from a copy by {@link copyValuationOf}.
   */
  valueModifier: ValueModifier | null;
  /**
   * The copy's **candidate set** (#1651, ADR-0065) — two or more stamps it might be — or null for an
   * ordinary copy and for every row that is not a copy. With a set, the copy is valued over its
   * candidates (`valuateCandidateCopy`) and `stampId` — the set's pointer — is not priced at all.
   * Required for `copy`'s reason; built from a copy by {@link copyValuationOf}.
   */
  candidateStampIds: readonly string[] | null;
}

// Pure, and so living in `carrier-value.ts` where the unit suite can reach them; re-exported so every
// copy reader takes the select and the builder from the module it takes `valuateItemRows` from.
export { PIECE_COPY_SELECT, pieceCopyOf, type PieceCopyInput } from "./carrier-value";

/** The columns {@link copyValuationOf} reads — spread into a copy's `select`: whether it is a piece
 *  and how one is valued (#2359), what the copy's modifier adjusts (#2357) and what its faults take
 *  off (#1560). A column added here is added to the SQL of {@link readCopiesToValue} too. */
export const COPY_VALUATION_SELECT = {
  ...PIECE_COPY_SELECT,
  faultReductionPercent: true,
  valueModifierPercent: true,
  valueModifierAmount: true,
  valueModifierNote: true,
  candidates: { select: { stampId: true } },
  // Whether the copy is its umbrella's main type (#2873) — which every copy reader needs beside these
  // to say whether the copy is an unknown variant (`isUnknownVariantCopy`).
  asMainType: true,
} as const;

/** The two copy-only fields of a {@link ValuationRow}, read off a copy selected with
 *  {@link COPY_VALUATION_SELECT}. Spread into the row, so a copy reader states both in one place. */
export function copyValuationOf(
  row: Parameters<typeof pieceCopyOf>[0] & {
    faultReductionPercent: number | null;
    valueModifierPercent: number | null;
    /** A Prisma `Decimal` as read, or anything else that prints as a number. */
    valueModifierAmount: { toString(): string } | null;
    valueModifierNote: string | null;
    candidates: readonly { stampId: string }[];
  }
): Pick<
  ValuationRow,
  "copy" | "faultReductionPercent" | "valueModifier" | "candidateStampIds"
> {
  return {
    copy: pieceCopyOf(row),
    faultReductionPercent: row.faultReductionPercent,
    valueModifier: valueModifierOf(row),
    candidateStampIds: row.candidates.length > 1 ? row.candidates.map((c) => c.stampId) : null,
  };
}

/** A copy's {@link ValueModifier} read off its three columns (#2357), or null when it has none. */
export function valueModifierOf(row: {
  valueModifierPercent: number | null;
  valueModifierAmount: { toString(): string } | null;
  valueModifierNote: string | null;
}): ValueModifier | null {
  if (row.valueModifierPercent === null && row.valueModifierAmount === null) return null;
  return {
    percent: row.valueModifierPercent,
    amount:
      row.valueModifierAmount === null
        ? null
        : Number(row.valueModifierAmount.toString()).toFixed(2),
    note: row.valueModifierNote,
  };
}

// A valuation of a large document or a whole collection reads thousands of stamps and tens of
// thousands of prices, and taking each off the wire as a row of its own was most of the processor time
// it cost, in the one process that answers everybody (#3759). So the two reads below have the database
// hand their rows over as one JSON text, which costs a tenth of that to read.

/** What valuing a copy asks of a stamp besides its prices. */
interface StampBasics {
  id: string;
  /** Which descendants are **fully identified** (#617) is a fact about the tree's shape: a node with
   *  variant children of its own is an umbrella too (ADR-0010 §3), so it is not expected to carry a
   *  price. The whole subtree is in the same read, so the parent edges are enough to tell. */
  parentId: string | null;
  /** Catalogue order, which breaks a tie between two equally cheap candidates (#1651). */
  primaryCatalogSortKey: string | null;
  actsAsVariantOverride: boolean | null;
  subtypeActsAsVariant: boolean | null;
  canBeMainType: boolean;
  /** Its primary area, else its first. */
  areaId: string | null;
  /** The issue anchors a format multiplier (#343) — the narrowest anchor a catalog prints one against.
   *  A stamp belongs to at most one issue in practice. */
  issueId: string | null;
}

async function readStamps(tx: DbTransaction, stampIds: readonly string[]): Promise<StampBasics[]> {
  const [{ stamps }] = await tx.$queryRaw<[{ stamps: StampBasics[] }]>`
    SELECT coalesce(json_agg(q), '[]'::json) AS "stamps"
    FROM (
      SELECT s."id", s."parentId", s."primaryCatalogSortKey", s."actsAsVariantOverride",
        t."actsAsVariant" AS "subtypeActsAsVariant", s."canBeMainType",
        (SELECT a."collectionAreaId" FROM "stamp_collection_area" a WHERE a."stampId" = s."id"
          ORDER BY a."isPrimary" DESC, a."collectionAreaId" LIMIT 1) AS "areaId",
        (SELECT m."issueId" FROM "issue_member" m WHERE m."stampId" = s."id"
          ORDER BY m."issueId" LIMIT 1) AS "issueId"
      FROM "stamp" s
      LEFT JOIN "stamp_subtype" t ON t."id" = s."subtypeId"
      WHERE s."id" = ANY(${stampIds})
    ) q
  `;
  return stamps;
}

/** What {@link isUnknownVariantCopy} asks of the stamp a copy is filed under. */
type UmbrellaFacts = Parameters<typeof isUnknownVariantCopy>[0];

/** {@link isUnknownVariantCopy} for a set of copies: a reader of very many asks here, which reads each
 *  stamp once and as one JSON text, instead of joining every copy to its stamp and that to its
 *  variants. */
export async function readUnknownVariants(
  tx: DbTransaction,
  copies: readonly { stampId: string }[]
): Promise<(copy: { stampId: string; asMainType: boolean }) => boolean> {
  const stampIds = [...new Set(copies.map((copy) => copy.stampId))];
  const [{ stamps }] = await tx.$queryRaw<[{ stamps: (UmbrellaFacts & { id: string })[] }]>`
    SELECT coalesce(json_agg(q), '[]'::json) AS "stamps"
    FROM (
      SELECT s."id", s."canBeMainType",
        (SELECT coalesce(json_agg(json_build_object(
            'actsAsVariantOverride', c."actsAsVariantOverride",
            'subtype', CASE WHEN t."id" IS NOT NULL
              THEN json_build_object('actsAsVariant', t."actsAsVariant") END)), '[]'::json)
          FROM "stamp" c LEFT JOIN "stamp_subtype" t ON t."id" = c."subtypeId"
          WHERE c."parentId" = s."id") AS "variants"
      FROM "stamp" s
      WHERE s."id" = ANY(${stampIds})
    ) q
  `;
  const byId = new Map(stamps.map((s) => [s.id, s]));
  return (copy) => {
    const stamp = byId.get(copy.stampId);
    return stamp !== undefined && isUnknownVariantCopy(stamp, copy.asMainType);
  };
}

/** One stamp's prices as {@link readPrices} reads them: `[edition, condition, certificate, format,
 *  price, mark, currency]` each. The format is there because a copy is valued against prices of *its
 *  own* (ADR-0020): without it a block's price would stand in for a single's. */
type PriceTuple = [string, string, string | null, string | null, number | null, string | null, string];

/** The prices and the unsettled prices (#2873) of a stamp: the same columns in two tables. */
const PRICE_TABLES = {
  own: Prisma.sql`"stamp_catalog_price"`,
  unsettled: Prisma.sql`"stamp_unsettled_price"`,
} as const;

/** The prices a valuation can use: of each stamp, those in the conditions named, or in every one. */
type WantedPrices = ReadonlyMap<string, ReadonlySet<string> | "every condition">;

/**
 * {@link WantedPrices} of a set of copies (#3772). A copy is valued at its own condition and no other,
 * so a stamp held in one condition needs the prices of that one. A **piece** reads the conditions its
 * method maps (#2375), so `pieceStampIds` are read in all of them.
 *
 * `stampsOf` names every stamp that a copy's figure can come from.
 */
function wantedPrices(
  copies: readonly ValuationRow[],
  stampsOf: (copy: ValuationRow) => Iterable<string>,
  pieceStampIds: Iterable<string>
): WantedPrices {
  const wanted = new Map<string, Set<string> | "every condition">();
  for (const stampId of pieceStampIds) wanted.set(stampId, "every condition");
  for (const copy of copies) {
    if (copy.conditionId === null) continue;
    for (const stampId of stampsOf(copy)) {
      const conditions = wanted.get(stampId);
      if (conditions === undefined) wanted.set(stampId, new Set([copy.conditionId]));
      else if (conditions !== "every condition") conditions.add(copy.conditionId);
    }
  }
  return wanted;
}

/**
 * The prices of many stamps in the catalogues they are read in, by stamp.
 *
 * The edition is looked up here rather than joined to every price. A price is a `numeric(10,2)`, which
 * a double states exactly as `Number()` reads it.
 */
async function readPrices(
  tx: DbTransaction,
  table: keyof typeof PRICE_TABLES,
  wanted: WantedPrices,
  editions: ReadonlyMap<string, RawCatalogPrice["catalogEdition"]>
): Promise<Map<string, RawCatalogPrice[]>> {
  if (wanted.size === 0 || editions.size === 0) return new Map();
  // A stamp and a condition each, the condition null where every one is wanted.
  const pairs = [...wanted].flatMap(([stampId, conditions]): [string, string | null][] =>
    conditions === "every condition" ? [[stampId, null]] : [...conditions].map((id) => [stampId, id])
  );
  const rows = await tx.$queryRaw<{ stampId: string; prices: PriceTuple[] }[]>`
    SELECT p."stampId", json_agg(json_build_array(p."catalogEditionId", p."conditionId",
      p."certificateStatusId", p."formatId", p."price"::float8, p."mark", p."currency")) AS "prices"
    FROM unnest(${pairs.map(([stampId]) => stampId)}::text[], ${pairs.map(([, id]) => id)}::text[])
      AS w("stampId", "conditionId")
    JOIN ${PRICE_TABLES[table]} p ON p."stampId" = w."stampId"
      AND (w."conditionId" IS NULL OR p."conditionId" = w."conditionId")
    WHERE p."catalogEditionId" = ANY(${[...editions.keys()]})
    GROUP BY p."stampId"
  `;
  return new Map(
    rows.map((row) => [
      row.stampId,
      row.prices.map(
        ([editionId, conditionId, certificateStatusId, formatId, price, mark, currency]) => ({
          price,
          mark,
          currency,
          conditionId,
          certificateStatusId,
          formatId,
          catalogEdition: editions.get(editionId)!,
        })
      ),
    ])
  );
}

/** Which book each area is read in, when it is not the area's own primary catalog.
 *
 * The one thing a caller may swap out, and only because a trade's **agreed** catalog is a real
 * second answer rather than an override of the first (#638; ADR-0039 §7): the collector's own
 * valuation is always the area's primary catalog with no override of any kind, or the trade screen
 * would quote a different figure for a stamp than the copies list does. Everything else about the
 * rule — the rollup, the format factors, the edition selection, the strict certificate match — is
 * the same rule, which is exactly why this is a map handed in rather than a second valuator.
 *
 * `areaId → catalogNameId | null`; see `buildVendorCatalogMap`. */
export interface ValuationCatalogOverride {
  catalogNameByArea: Map<string, string | null>;
}

/**
 * A piece's stamp prices **typed but not saved** (#2368), valued as though they were on file — so the
 * value and its arithmetic follow the collector's typing before anything is written. Each lands where
 * the save would put it: the stamp's main catalogue at its latest edition, in the condition its
 * column is read from (#2375), single, no certificate. A figure that does not parse is not read.
 */
export type TypedCatalogPrices = readonly TypedPiecePrice[];

/** Value a set of {@link ValuationRow}s. Loads the stamp prices, area primary catalogs, descendant
 * variant prices, format factors and currency rates **once** for the whole set, then applies the
 * pure `valuateCopy` rule — which is why every caller batches rather than valuing row by row.
 * Caller must have already asserted collection ownership. Returns id → valuation.
 *
 * Exported for the auction lot composition (#353), whose lines are the same shape at a null
 * certificate: re-deriving the unknown-variant rollup and the format factors there would be two
 * copies of ADR-0020 and #238 to keep in step. */
export async function valuateItemRows(
  collectionId: string,
  inputRows: ValuationRow[],
  override?: ValuationCatalogOverride,
  typed?: TypedCatalogPrices
): Promise<Map<string, CopyValuation>> {
  if (inputRows.length === 0) return new Map();
  const {
    rows,
    baseCurrency,
    latestYearByName,
    kindOf,
    pieceIds,
    entriesByItem,
    descendantsByStamp,
    pricesByStamp,
    unsettledByStamp,
    primaryCatalogByStamp,
    areaByStamp,
    issueByStamp,
    sortKeyByStamp,
    isVariantByStamp,
    umbrellaStampIds,
    currencies,
    factorLookup,
    methods,
    stillValidFor,
  } = await collectionDb(collectionId).$transaction((tx) =>
    readForValuation(tx, collectionId, inputRows, override, typed)
  );

  // Outside the transaction: a stale table is fetched from the bank first.
  const rates = await safeRateMap(collectionId, baseCurrency, currencies);

  const result = new Map<string, CopyValuation>();
  for (const r of rows) {
    // A copy's modifier adjusts whichever figure it has (#2357), and then its faults lower it
    // (#1560) — in that order, applied here and nowhere else so that no reader can skip either.
    const modified = applyValueModifier(valuateRow(r), r.valueModifier, baseCurrency, rates);
    result.set(r.id, markOlderEdition(applyFaultReduction(modified, r.faultReductionPercent), latestYearByName));
  }
  return result;

  function valuateRow(r: ValuationRow): CopyValuation {
    if (pieceIds.has(r.id)) return valuateWholePiece(r);
    if (r.candidateStampIds && r.candidateStampIds.length > 1) {
      // Each candidate valued as a copy of it would be — its own area's catalogue, its own issue's
      // format factor, its own variants when it is an umbrella — then the lowest of them (#1651).
      const ordered = [...r.candidateStampIds].sort((a, b) => {
        const ka = sortKeyByStamp.get(a) ?? null;
        const kb = sortKeyByStamp.get(b) ?? null;
        if (ka === kb) return a < b ? -1 : a > b ? 1 : 0;
        if (ka === null) return 1;
        if (kb === null) return -1;
        return ka < kb ? -1 : 1;
      });
      return valuateCandidateCopy(
        ordered.map((stampId) => ({
          stampId,
          valuation: valuateAt(r, stampId, umbrellaStampIds.has(stampId)),
          identified: !umbrellaStampIds.has(stampId),
        })),
        baseCurrency,
        rates
      );
    }
    return valuateAt(r, r.stampId, r.unknownVariant);
  }

  /**
   * A piece by its method (#2359; `piece-valuation.ts`): each stamp on it read in the conditions the
   * method maps (#2375) — its used price at the entry's own format and as a single, and its prices on
   * cover and on piece at the single — no certificate, in the collection currency, then the rule. The
   * copy's own condition steers nothing. The method comes from the most expensive stamp's area, that
   * stamp found by the used price in the condition the **collection's** method maps as used (the
   * collector's call: the method cannot be known before it is chosen).
   */
  function valuateWholePiece(r: ValuationRow): CopyValuation {
    const copy = r.copy!;
    const kind = kindOf(r.formatId);
    const { roles, columns: columnOf } = methods!;
    const entries = entriesByItem.get(copy.itemId) ?? [];
    let uncertain = false;
    const at = (
      stampId: string,
      unknownVariant: boolean,
      formatId: string | null,
      conditionId: string,
      stillValid: StillValidRule | null = null
    ): CopyValuation => {
      const v = valuateAt(
        { ...r, conditionId, certificateStatusId: null, formatId, unknownVariant },
        stampId,
        unknownVariant,
        stillValid
      );
      if (v.uncertain && !v.unpriced) uncertain = true;
      return v;
    };

    const defaultUsed = roles[methods!.collection].used;
    const probe = entries.map((e) => {
      const unknownVariant = isUnknownVariantStamp(e.stamp);
      const single = { ...r, conditionId: defaultUsed ?? "", certificateStatusId: null, formatId: null };
      return {
        stampId: e.stampId,
        usedSingle: defaultUsed
          ? valuateAt({ ...single, unknownVariant }, e.stampId, unknownVariant).baseAmount
          : null,
      };
    });
    const top = mostExpensiveStamp(probe);
    const topArea = top ? (areaByStamp.get(top) ?? null) : null;
    const resolved = resolveMethod(copy.method, methods!.areas, topArea, methods!.collection);
    const method = resolved.method;
    const mapping = roles[method];

    const unmapped: UnmappedRole[] = [];
    const unmappedPrices = new Set<PiecePrice>();
    const columns: Partial<Record<PiecePrice, PieceColumn>> = {};
    const conditionOf = (price: PiecePrice): string | null => {
      const role = roleOfPrice(method, price);
      return role ? (mapping[role] ?? null) : null;
    };
    for (const price of PIECE_PRICES) {
      const role = roleOfPrice(method, price);
      if (!role) continue;
      const conditionId = mapping[role];
      const column = conditionId ? columnOf.get(conditionId) : undefined;
      if (column) columns[price] = column;
      else unmappedPrices.add(price);
    }
    // Michel's rule (#2358), the Michel method's own: it reads the conditions mapped as used and
    // never hinged, and with either unmapped it gives nothing — and says which.
    const usedId = mapping.used;
    const neverHingedId = mapping.never_hinged;
    const rule: StillValidRule | null =
      method === "michel" && usedId && neverHingedId
        ? { usedConditionId: usedId, neverHingedConditionId: neverHingedId }
        : null;
    let ruleWanted = false;

    const components: PieceComponent[] = entries.map((e) => {
      const unknown = isUnknownVariantStamp(e.stamp);
      const derived: PiecePrice[] = [];
      const originals: Partial<Record<PiecePrice, PieceOriginal>> = {};
      // A figure converted from the catalogue's currency keeps its original for the arithmetic (#2388).
      const keep = (p: PiecePrice, v: CopyValuation): number | null => {
        if (v.baseAmount !== null && v.amount !== null && v.currency !== null && v.currency !== baseCurrency) {
          originals[p] = { amount: Number(v.amount), currency: v.currency };
        }
        return v.baseAmount;
      };
      const price = (p: PiecePrice): number | null => {
        const conditionId = conditionOf(p);
        if (!conditionId) return null;
        const v = at(e.stampId, unknown, null, conditionId);
        if (!v.unpriced || v.mark) return keep(p, v);
        const ruled =
          method === "michel" &&
          p !== "on_piece" &&
          p !== "used" &&
          stillValidFor!(areaByStamp.get(e.stampId) ?? null, issueByStamp.get(e.stampId) ?? null);
        if (!ruled) return null;
        if (!rule) {
          ruleWanted = true;
          return null;
        }
        const byRule = at(e.stampId, unknown, null, rule.usedConditionId, rule);
        if (byRule.baseAmount !== null) derived.push(p);
        return keep(p, byRule);
      };
      return {
        id: e.id,
        stampId: e.stampId,
        quantity: e.quantity,
        multiple: e.formatId !== null,
        used: usedId ? keep("used", at(e.stampId, unknown, e.formatId, usedId)) : null,
        usedSingle:
          usedId && e.formatId !== null ? at(e.stampId, unknown, null, usedId).baseAmount : null,
        coverEf: price("cover_ef"),
        coverMef: price("cover_mef"),
        coverMif: price("cover_mif"),
        onPiece: price("on_piece"),
        ...(derived.length ? { derived } : {}),
        ...(Object.keys(originals).length ? { originals } : {}),
      };
    });
    for (const c of components) if (!c.multiple) c.usedSingle = c.used;

    const result = valuePiece({
      kind,
      franking: copy.franking,
      method,
      components,
      unmapped: unmappedPrices,
    });
    for (const price of result.unmapped) {
      const role = roleOfPrice(method, price);
      if (role && !unmapped.some((u) => u.role === role)) unmapped.push({ method, role });
    }
    // The rule was wanted for a stamp it could not price: name the role it lacks.
    if (ruleWanted) {
      for (const role of ["used", "never_hinged"] as const) {
        if (!mapping[role] && !unmapped.some((u) => u.role === role)) unmapped.push({ method, role });
      }
    }
    return valuatePiece(
      result,
      {
        method,
        methodSource: resolved.source,
        inherited: inheritedMethod(methods!.areas, topArea, methods!.collection),
        franking: copy.franking,
        kind,
        components,
        unmapped,
        columns,
      },
      uncertain,
      baseCurrency
    );
  }

  /** `r`'s condition, certificate and format, valued as a copy of `stampId` — by Michel's rule for a
   *  stamp still valid for postage when `stillValid` is given (#2358). */
  function valuateAt(
    r: ValuationRow,
    stampId: string,
    unknownVariant: boolean,
    stillValid: StillValidRule | null = null
  ): CopyValuation {
    const descendants = unknownVariant
      ? [...(descendantsByStamp.get(stampId) ?? new Set<string>())].filter(
          (id) => isVariantByStamp.get(id) ?? false
        )
      : null;
    const formatId = r.formatId;
    const areaId = areaByStamp.get(stampId) ?? null;
    const issueId = issueByStamp.get(stampId) ?? null;
    // No condition names no price (#2383): only a piece has none, and a piece is not valued here.
    const conditionId = r.conditionId ?? "";
    return valuateCopy({
      conditionId,
      certificateStatusId: r.certificateStatusId,
      formatId,
      // Resolved against the copy's *own* stamp — a variant child's price, when the rollup uses
      // one, is scaled by the same rule, since it shares the umbrella's issue and area.
      formatFactor: factorLookup(formatId, areaId, issueId, conditionId),
      stillValid,
      unknownVariant,
      primaryCatalogNameId: primaryCatalogByStamp.get(stampId) ?? null,
      ownPrices: pricesByStamp.get(stampId) ?? [],
      // Tagged with the variant each array belongs to (#616), so the rollup's answer names the
      // stamp it took its figure from.
      // An umbrella that can also be the main type (#2873): its own prices are the main type's, and an
      // unknown-variant copy reads its unsettled price first. Only the stamp's own flag decides —
      // whether *this copy* is the main type was settled by the caller, in `unknownVariant`.
      mainType:
        unknownVariant && unsettledByStamp.has(stampId)
          ? { stampId, unsettledPrices: unsettledByStamp.get(stampId)! }
          : undefined,
      variantPrices: descendants
        ? descendants.map((id) => ({
            stampId: id,
            prices: pricesByStamp.get(id) ?? [],
            // A leaf of the variant tree is fully identified; a node with variants of its own is
            // still an umbrella, whose value is the lowest of its children rather than a price of
            // its own (#617).
            identified: !umbrellaStampIds.has(id),
          }))
        : undefined,
      baseCurrency,
      rates,
    });
  }
}

/** Everything {@link valuateItemRows} asks the database, in the caller's one transaction. */
async function readForValuation(
  tx: DbTransaction,
  collectionId: string,
  inputRows: ValuationRow[],
  override: ValuationCatalogOverride | undefined,
  typed: TypedCatalogPrices | undefined
) {
  const primaryCatalogByArea =
    override?.catalogNameByArea ?? (await buildEffectivePrimaryCatalogMap(collectionId, tx));
  const baseCurrency = await getCollectionBaseCurrency(collectionId, tx);
  const latestYearByName = await getLatestEditionYearByName(collectionId, tx);

  // The format dictionary's kinds (#2359): which formats make a copy a piece.
  const formats = await tx.stampFormat.findMany({
    where: { collectionId, pieceKind: { not: null } },
    select: { id: true, pieceKind: true },
  });
  const pieceKindByFormat = new Map<string, PieceKind>();
  for (const f of formats) if (isPieceKind(f.pieceKind)) pieceKindByFormat.set(f.id, f.pieceKind);
  const kindOf = (formatId: string | null) =>
    formatId ? (pieceKindByFormat.get(formatId) ?? null) : null;

  // A format of a kind has no prices of its own (#2359), so a lot line or a trade line in it
  // is valued as a piece of its one stamp (#2375, the collector's call): by its area's method or the
  // collection's, rate-correct, from the conditions the method maps.
  const rows = inputRows.map((r) =>
    r.copy === null && kindOf(r.formatId) !== null
      ? {
          ...r,
          copy: {
            itemId: r.id,
            stampCount: 1,
            franking: DEFAULT_FRANKING,
            method: null,
            draftEntries: [{ stampId: r.stampId, quantity: 1, formatId: null }],
          },
        }
      : r
  );

  // A piece is valued by its method from its stamps' prices (#2359), never as its leading stamp —
  // so its own `stampId` is not priced, its entries are.
  const pieceRows = rows.filter(
    (r) => r.copy !== null && isPiece(r.copy.stampCount, kindOf(r.formatId))
  );
  const pieceIds = new Set(pieceRows.map((r) => r.id));
  const catalogRows = rows.filter((r) => !pieceIds.has(r.id));
  const storedPieces = pieceRows.filter((r) => !r.copy!.draftEntries);
  const draftPieces = pieceRows.filter((r) => r.copy!.draftEntries);
  const storedEntries = storedPieces.length
    ? await tx.itemStamp.findMany({
        where: { itemId: { in: storedPieces.map((r) => r.copy!.itemId) } },
        orderBy: [{ itemId: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          itemId: true,
          stampId: true,
          quantity: true,
          formatId: true,
          stamp: { select: { variants: { select: VARIANT_FLAG_SELECT } } },
        },
      })
    : [];
  // A piece not yet written (#2353) brings its entries; only whether each stamp is an umbrella is
  // read, so the preview values them exactly as the copy will be.
  const draftStamps = draftPieces.length
    ? await tx.stamp.findMany({
        where: {
          collectionId,
          id: { in: draftPieces.flatMap((r) => r.copy!.draftEntries!.map((e) => e.stampId)) },
        },
        select: { id: true, variants: { select: VARIANT_FLAG_SELECT } },
      })
    : [];
  const draftStampById = new Map(draftStamps.map((s) => [s.id, s]));
  const entries = [
    ...storedEntries,
    ...draftPieces.flatMap((r) =>
      r.copy!.draftEntries!.flatMap((e, i) => {
        const stamp = draftStampById.get(e.stampId);
        // A stamp outside the collection is not valued — the preview's input is the client's.
        return stamp
          ? [{ id: `${r.copy!.itemId}:${i}`, itemId: r.copy!.itemId, ...e, stamp }]
          : [];
      })
    ),
  ];
  const entriesByItem = new Map<string, typeof entries>();
  for (const e of entries) {
    const list = entriesByItem.get(e.itemId);
    if (list) list.push(e);
    else entriesByItem.set(e.itemId, [e]);
  }

  // A copy with a candidate set (#1651) is valued over its candidates, any of which may be an umbrella
  // itself — so their descendants are read too, and which of them is an umbrella is told by the tree.
  const candidateIds = new Set(catalogRows.flatMap((r) => r.candidateStampIds ?? []));
  const unknownStampIds = new Set([
    ...catalogRows.filter((r) => r.unknownVariant && !r.candidateStampIds).map((r) => r.stampId),
    ...entries.filter((e) => isUnknownVariantStamp(e.stamp)).map((e) => e.stampId),
  ]);
  const descendantsByStamp = await buildDescendantMap(
    collectionId,
    new Set([...unknownStampIds, ...candidateIds]),
    tx
  );

  // Every stamp whose prices/area we must load: the copies' own stamps, the stamps on every piece,
  // the descendant variants of any unknown-variant one, and the candidates of any set.
  const stampIds = new Set<string>(candidateIds);
  for (const r of catalogRows) stampIds.add(r.stampId);
  for (const e of entries) stampIds.add(e.stampId);
  for (const set of descendantsByStamp.values()) {
    for (const id of set) stampIds.add(id);
  }

  const stamps = await readStamps(tx, [...stampIds]);
  const factorLookup = await makeFormatFactorLookup(collectionId, tx);
  const methods = pieceRows.length ? await loadValuationMethods(collectionId, tx) : null;
  // The Michel method works a still-valid stamp's missing cover price out by Michel's rule (#2358).
  const stillValidFor = pieceRows.length ? await makeStillValidLookup(collectionId, tx) : null;

  const primaryCatalogByStamp = new Map<string, string | null>();
  const areaByStamp = new Map<string, string | null>();
  const issueByStamp = new Map<string, string | null>();
  const sortKeyByStamp = new Map<string, string | null>();
  // Which descendants count as variants (ADR-0010 §3): only variant-kind children
  // feed the lowest-child price; distinct-entry descendants are excluded.
  const isVariantByStamp = new Map<string, boolean>();
  /** Stamps that have a variant-kind child of their own — the ones no price is expected of (#617). */
  const umbrellaStampIds = new Set<string>();
  for (const s of stamps) {
    const isVariant = effectiveActsAsVariant(s.actsAsVariantOverride, s.subtypeActsAsVariant);
    isVariantByStamp.set(s.id, isVariant);
    if (s.parentId && isVariant) umbrellaStampIds.add(s.parentId);
    primaryCatalogByStamp.set(
      s.id,
      s.areaId ? (primaryCatalogByArea.get(s.areaId) ?? null) : null
    );
    areaByStamp.set(s.id, s.areaId);
    issueByStamp.set(s.id, s.issueId);
    sortKeyByStamp.set(s.id, s.primaryCatalogSortKey);
  }

  // Only the catalogue a stamp's area is read in ever answers, so only those catalogues' editions.
  const editions = await tx.catalogEdition.findMany({
    where: {
      catalogNameId: { in: [...new Set(primaryCatalogByStamp.values())].filter((id) => id !== null) },
    },
    select: { id: true, year: true, catalogNameId: true },
  });
  const editionById = new Map(
    editions.map(({ id, year, catalogNameId }) => [id, { year, catalogNameId }])
  );
  const withDescendants = (stampId: string) => [stampId, ...(descendantsByStamp.get(stampId) ?? [])];
  const wanted = wantedPrices(
    catalogRows,
    (row) => (row.candidateStampIds ?? [row.stampId]).flatMap(withDescendants),
    entries.flatMap((entry) => withDescendants(entry.stampId))
  );
  const own = await readPrices(tx, "own", wanted, editionById);
  const pricesByStamp = new Map(stamps.map((s) => [s.id, own.get(s.id) ?? []]));
  // What a copy still unsettled under an umbrella that can also be the main type is worth (#2873) —
  // read only for such an umbrella and absent for the rest; `canBeMainType` arrives with the variant
  // flags.
  const mainTypeIds = stamps.filter((s) => s.canBeMainType).map((s) => s.id);
  const wantedUnsettled = new Map(
    mainTypeIds.flatMap((id) => (wanted.has(id) ? [[id, wanted.get(id)!] as const] : []))
  );
  const unsettled = await readPrices(tx, "unsettled", wantedUnsettled, editionById);
  const unsettledByStamp = new Map(mainTypeIds.map((id) => [id, unsettled.get(id) ?? []]));
  const currencies = [
    ...new Set([...own.values(), ...unsettled.values()].flat().map((p) => p.currency)),
  ];

  if (typed && typed.length > 0) {
    await applyTypedPrices(tx, typed, { pricesByStamp, primaryCatalogByStamp, currencies });
  }

  return {
    rows,
    baseCurrency,
    latestYearByName,
    kindOf,
    pieceIds,
    entriesByItem,
    descendantsByStamp,
    pricesByStamp,
    unsettledByStamp,
    primaryCatalogByStamp,
    areaByStamp,
    issueByStamp,
    sortKeyByStamp,
    isVariantByStamp,
    umbrellaStampIds,
    currencies,
    factorLookup,
    methods,
    stillValidFor,
  };
}

/** Put the typed prices in place of what is on file at their keys ({@link TypedCatalogPrices}). */
async function applyTypedPrices(
  tx: DbTransaction,
  prices: TypedCatalogPrices,
  {
    pricesByStamp,
    primaryCatalogByStamp,
    currencies,
  }: {
    pricesByStamp: Map<string, RawCatalogPrice[]>;
    primaryCatalogByStamp: ReadonlyMap<string, string | null>;
    currencies: string[];
  }
): Promise<void> {
  const catalogIds = new Set<string>();
  for (const p of prices) {
    const id = primaryCatalogByStamp.get(p.stampId);
    if (id) catalogIds.add(id);
  }
  const catalogs = await tx.catalogName.findMany({
    where: { id: { in: [...catalogIds] } },
    select: {
      id: true,
      currency: true,
      catalogEditions: { select: { year: true }, orderBy: { year: "desc" }, take: 1 },
    },
  });
  const catalogById = new Map(catalogs.map((c) => [c.id, c]));
  for (const p of prices) {
    const own = pricesByStamp.get(p.stampId);
    const catalogNameId = primaryCatalogByStamp.get(p.stampId);
    const catalog = catalogNameId ? catalogById.get(catalogNameId) : undefined;
    const year = catalog?.catalogEditions[0]?.year;
    const cell = parsePriceCellInput(p.amount);
    if (!own || !catalog || year === undefined) continue;
    if (cell.kind !== "amount" && cell.kind !== "mark") continue;
    const sameKey = (q: RawCatalogPrice) =>
      q.catalogEdition.catalogNameId === catalog.id &&
      q.catalogEdition.year === year &&
      q.conditionId === p.conditionId &&
      q.certificateStatusId === null &&
      q.formatId === null;
    pricesByStamp.set(p.stampId, [
      ...own.filter((q) => !sameKey(q)),
      {
        price: cell.kind === "amount" ? new Prisma.Decimal(roundAmount(cell.amount)) : null,
        mark: cell.kind === "mark" ? cell.mark : null,
        currency: catalog.currency,
        conditionId: p.conditionId,
        certificateStatusId: null,
        formatId: null,
        catalogEdition: { year, catalogNameId: catalog.id },
      },
    ]);
    currencies.push(catalog.currency);
  }
}

/** The collection's valuation method and every area's own (#2359), for {@link resolveMethod}, and
 *  which condition plays each role of each method (#2375) with how each mapped one is named. */
async function loadValuationMethods(
  collectionId: string,
  tx: DbTransaction
): Promise<{
  collection: ValuationMethod;
  areas: Map<string, MethodArea>;
  roles: ValuationMethodRoles;
  columns: Map<string, PieceColumn>;
}> {
  const collection = await tx.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { valuationMethod: true },
  });
  const areas = await tx.collectionArea.findMany({
    where: { collectionId },
    select: { id: true, parentId: true, valuationMethod: true, name: true },
  });
  const roleRows = await tx.valuationMethodRole.findMany({
    where: { collectionId },
    select: {
      method: true,
      role: true,
      conditionId: true,
      condition: { select: { abbreviation: true, symbol: true } },
    },
  });
  return {
    collection: isValuationMethod(collection.valuationMethod)
      ? collection.valuationMethod
      : DEFAULT_VALUATION_METHOD,
    areas: new Map(areas.map((a) => [a.id, a])),
    roles: methodRolesOf(roleRows),
    columns: new Map(
      roleRows.map((r) => [
        r.conditionId,
        { conditionId: r.conditionId, abbreviation: r.condition.abbreviation, symbol: r.condition.symbol },
      ])
    ),
  };
}

/** A copy as {@link readCopiesToValue} reads it: what values it, and where it stands on its lot. */
type CopyToValue = Parameters<typeof copyValuationOf>[0] & {
  id: string;
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
  asMainType: boolean;
  lotId: string | null;
  deliveryState: string;
};

/** The collection's copies that `scope` picks, a condition on `item` as `i`, as what values them. A lot
 *  can hold thousands, so they come as one JSON text, for the reason given above `readStamps`. */
async function readCopiesToValue(
  collectionId: string,
  scope: Prisma.Sql
): Promise<{ copies: CopyToValue[]; toValue: ValuationRow[] }> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    const [{ copies }] = await tx.$queryRaw<[{ copies: CopyToValue[] }]>`
      SELECT coalesce(json_agg(q), '[]'::json) AS "copies"
      FROM (
        SELECT i."id", i."stampId", i."conditionId", i."certificateStatusId", i."formatId",
          i."asMainType", i."lotId", i."deliveryState", i."stampCount", i."franking",
          i."valuationMethod", i."faultReductionPercent", i."valueModifierPercent",
          i."valueModifierAmount", i."valueModifierNote",
          (SELECT coalesce(json_agg(json_build_object('stampId', c."stampId")), '[]'::json)
            FROM "item_candidate" c WHERE c."itemId" = i."id") AS "candidates"
        FROM "item" i
        WHERE ${scope} AND i."collectionId" = ${collectionId}
      ) q
    `;
    const isUnknownVariant = await readUnknownVariants(tx, copies);
    const toValue = copies.map((copy): ValuationRow => ({
      id: copy.id,
      stampId: copy.stampId,
      conditionId: copy.conditionId,
      certificateStatusId: copy.certificateStatusId,
      formatId: copy.formatId,
      unknownVariant: isUnknownVariant(copy),
      ...copyValuationOf(copy),
    }));
    return { copies, toValue };
  });
}

/** Value a set of copies by id, resolving each copy's condition, certificate, and
 * unknown-variant flag from the database, then applying the same primary-catalog
 * price-for-condition×certificate rule the Copies screen uses. Returned as id →
 * valuation; ids not found are simply absent. The lot-close flow (#121) reads
 * `baseAmount` off each valuation as the allocation weight (ADR-0009 §3.3). Caller
 * must have already asserted collection ownership. */
export async function valuateItemsByIds(
  collectionId: string,
  itemIds: string[]
): Promise<Map<string, CopyValuation>> {
  if (itemIds.length === 0) return new Map();
  const { toValue } = await readCopiesToValue(collectionId, Prisma.sql`i."id" = ANY(${itemIds})`);
  return valuateItemRows(collectionId, toValue);
}

/** A copy of a lot with its delivery state and what it is worth. */
export interface ValuedLotItem {
  id: string;
  deliveryState: string;
  value: CopyValuation;
}

/** Every copy of these lots, by lot, valued as {@link valuateItemsByIds} values it. Caller must have
 *  already asserted collection ownership. */
export async function valuateLotItems(
  collectionId: string,
  lotIds: string[]
): Promise<Map<string, ValuedLotItem[]>> {
  const { copies, toValue } = await readCopiesToValue(
    collectionId,
    Prisma.sql`i."lotId" = ANY(${lotIds})`
  );
  const values = await valuateItemRows(collectionId, toValue);
  const byLot = new Map<string, ValuedLotItem[]>(lotIds.map((id) => [id, []]));
  for (const { id, lotId, deliveryState } of copies) {
    byLot.get(lotId!)!.push({ id, deliveryState, value: values.get(id)! });
  }
  return byLot;
}
