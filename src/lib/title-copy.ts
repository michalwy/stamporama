import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type {
  TitleTemplateCopy,
  TitleCatalogNumber,
  TitleFallback,
} from "./offer-title-template";
import type { TranslatableEntity } from "./translations";
import { collectionDb } from "./db-handles";
import { getCollectionAreas } from "./areas";
import { loadIssuePrefixMap } from "./issue-prefix";
import {
  buildAreaVendorMaps,
  buildAreaTitleEntries,
  catalogLabel,
  type AreaTitleEntry,
  type AreaVendorMaps,
} from "./area-vendor";
import { normalizeLanguage } from "./languages";
import { resolveTranslationWithFallback } from "./translations";
import { compactCatalogNumbers } from "./offer-title-template";
import { childIsVariant, VARIANT_FLAG_SELECT } from "./variant-classification";
import { compareCatalogSortKeys } from "./catalog-sort-key";
import { isMultiStampCount } from "./multi-stamp";
import { isAcrossTrees } from "./candidate-set-predicates";

// Shared server-side normalisation from an inventory `Item` row to the pure `TitleTemplateCopy`
// shape the title-template engine (#210) consumes. Used both when generating offer / set titles
// (`offers/listing-texts.ts`) and when previewing a template against a sample copy (`title-samples.ts`). Keeping
// the Prisma `select`, the per-area catalog resolution, and the mapping in one place means the two
// paths resolve every token — including the parameterised `{catalog}` — identically.

/** One stamp-attribute dictionary row as a listing text needs it (#738): the id so a missing
 * translation can name the row it goes on (#299), the default-language name, and the rows to
 * resolve the listing's own language from. The same three every other translated entity here
 * selects — stated once because four of them want it. */
const ATTRIBUTE_SELECT = {
  id: true,
  name: true,
  translations: { select: { language: true, name: true } },
} as const;

/** The **stamp** half of {@link TITLE_COPY_SELECT}, named so a caller with no copy at all can select
 * it on its own. An album page (#767) is a plan for catalogue slots, most of which nobody owns yet,
 * so its texts resolve over a stamp rather than over an `Item` — through this same select and the
 * same mapper, because two paths that resolve `{catalog}` separately are two paths that will
 * eventually resolve it differently. */
export const TITLE_COPY_STAMP_SELECT = {
  // Entity ids ride along so a fallback can name the row a missing translation goes on (#299).
  id: true,
  // An umbrella that can also be the main type (#2873): a copy filed as the main type is no
  // unknown variant, so `{#unknownVariant}` stays silent for it.
  canBeMainType: true,
  name: true,
  issuedYear: true,
  // The catalogue's own issue date behind `{issueDate}` (#766) — the year above is already
  // selected for `{year}`; these two are what turn it into `22 VII`.
  issuedDay: true,
  issuedMonth: true,
  translations: { select: { language: true, name: true } },
  // The subtype behind `{subtype}` (#339). `isDefault` rides along because the default subtype
  // renders as nothing — see `toTitleCopy`.
  subtype: {
    select: {
      id: true,
      name: true,
      isDefault: true,
      translations: { select: { language: true, name: true } },
    },
  },
  catalogNumbers: {
    select: { catalogVendorId: true, number: true, catalogVendor: { select: { abbreviation: true } } },
  },
  stampAreaLinks: {
    select: { isPrimary: true, collectionAreaId: true, collectionArea: { select: { name: true } } },
  },
  issueMemberships: {
    select: {
      issue: {
        select: {
          id: true,
          name: true,
          year: true,
          translations: { select: { language: true, name: true } },
        },
      },
    },
    take: 1,
  },
  // What the catalogue states the stamp is (#71/#738). The two printed attributes are columns;
  // the four dictionary ones are rows with translations of their own, selected exactly as the
  // subtype's are — one handful of rows per stamp, and the language is picked in `toTitleCopy`.
  denomination: true,
  perforation: true,
  color: { select: ATTRIBUTE_SELECT },
  watermark: { select: ATTRIBUTE_SELECT },
  paper: { select: ATTRIBUTE_SELECT },
  printing: { select: ATTRIBUTE_SELECT },
  // The form the stamp was issued in (#2439), behind `{issueFormat}` / `{issueFormatAbbr}` (#2442):
  // name and abbreviation with their translations, a format's shape.
  issueFormat: {
    select: {
      id: true,
      name: true,
      abbreviation: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  },
  // The stamp's **direct** children, behind `{#unknownVariant}` and `{variants}` (#619): whether
  // any of them acts as a variant is what makes this copy an unidentified umbrella (ADR-0010 §3),
  // and their numbers are what the listing text says the piece might be. Direct children only —
  // *which of these is it* is the question the collector could not answer, and a flattened deep
  // tree names variants nobody was choosing between. The denormalized catalog sort key (ADR-0014)
  // and the id ride along because the text this feeds is **stored**: an order left to the database
  // would rewrite a description on nothing but a re-read, so `toTitleCopy` pins one.
  variants: {
    select: {
      id: true,
      name: true,
      primaryCatalogSortKey: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      ...VARIANT_FLAG_SELECT,
    },
  },
} as const;

/** The order a carrier's stamps are named in — `item-stamps.ts`' own: the collector's `sortOrder`, with
 * the id keeping it total so two reads of a stored text cannot name them differently. Typed rather
 * than written inline because `TITLE_COPY_SELECT` is `as const`, which Prisma refuses as an order. */
const CARRIED_STAMP_ORDER: Prisma.ItemStampOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { id: "asc" },
];

/** A candidate set in catalogue order (#1651), the id keeping it total for a stored text's sake. */
const CANDIDATE_ORDER: Prisma.ItemCandidateOrderByWithRelationInput[] = [
  { stamp: { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } },
  { stampId: "asc" },
];

/** A copy's faults in the dictionary's order (#1559) — `getFaults`' own order, the name breaking a tie. */
const FAULT_ORDER: Prisma.ItemFaultOrderByWithRelationInput[] = [
  { fault: { sortOrder: "asc" } },
  { fault: { name: "asc" } },
];

/** Copy fields the title template resolves over: stamp name / **all** catalog numbers (with vendor
 * abbreviation, for `{catalog:Mi…}`) / year / condition / certificate / primary area + its id (to
 * resolve per-area catalog prefixes and the primary vendor) / issue. */
// Translation rows come along unfiltered rather than scoped to the target language: the select is a
// static const shared by every caller, and an entity carries at most one row per language the
// collection's platforms list in — a handful, against the one row per language *per item* a dynamic
// select would save. `toTitleCopy` picks the language.
export const TITLE_COPY_SELECT = {
  id: true,
  // The internal copy number behind `{itemNo}` (#268).
  itemNo: true,
  // Filed as the main type of an umbrella that can be one (#2873) — read with the stamp's flag.
  asMainType: true,
  stamp: { select: TITLE_COPY_STAMP_SELECT },
  condition: {
    select: {
      id: true,
      name: true,
      abbreviation: true,
      // The catalogue symbol behind `{conditionSymbol}` (#1739) — one value in every language.
      symbol: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  },
  certificateStatus: {
    select: {
      id: true,
      name: true,
      abbreviation: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  },
  // The copy's physical format behind `{format}` / `{formatAbbr}` (#345). Null for a single, which
  // is most copies — a null relation, not a row to suppress.
  format: {
    select: {
      id: true,
      name: true,
      abbreviation: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  },
  location: { select: { name: true } },
  locationRef: true,
  // The copy's faults behind `{faults}` / `{#faultyCopy}` (#1559), in the dictionary's own order —
  // the order the collector checks a stamp in, and the one every other surface lists them in.
  faults: {
    orderBy: FAULT_ORDER,
    select: { fault: { select: ATTRIBUTE_SELECT } },
  },
  // Every stamp the copy carries, behind `{catalog}` on a **multi-stamp copy** (ADR-0044 §8, #749).
  // Only what a catalog number is resolved from — the numbers, the primary area and the first issue,
  // in the very shapes the leading stamp's are selected in above, so a stamp named on a cover reads
  // exactly as it does on a copy of its own. `stampCount` decides whether they are read at all; the
  // order is `CARRIED_STAMP_ORDER`.
  stampCount: true,
  stamps: {
    orderBy: CARRIED_STAMP_ORDER,
    select: {
      stamp: {
        select: {
          catalogNumbers: TITLE_COPY_STAMP_SELECT.catalogNumbers,
          stampAreaLinks: { select: { isPrimary: true, collectionAreaId: true } },
          issueMemberships: { select: { issue: { select: { id: true } } }, take: 1 },
        },
      },
    },
  },
  // The stamps the copy **might be** (#1651, ADR-0065), behind `{#unknownVariant}` and `{variants}`
  // as an umbrella's variants are — and behind `{catalog}` when they lie in several variant trees,
  // where the copy's own stamp is merely the first of them. Resolved like a carried stamp.
  candidateTrees: true,
  candidates: {
    orderBy: CANDIDATE_ORDER,
    select: {
      stamp: {
        select: {
          name: true,
          catalogNumbers: TITLE_COPY_STAMP_SELECT.catalogNumbers,
          stampAreaLinks: { select: { isPrimary: true, collectionAreaId: true } },
          issueMemberships: { select: { issue: { select: { id: true } } }, take: 1 },
        },
      },
    },
  },
} as const;

/** A translation row for a single-`name` entity (stamp, issue). */
type NameTranslation = { language: string; name: string | null };
/** A translation row for the name + abbreviation entities (condition, certificate status). */
type LabelTranslation = { language: string; name: string | null; abbreviation: string | null };
/** One of the stamp's four dictionary attributes as {@link ATTRIBUTE_SELECT} fetches it (#738) — and
 * a copy's fault (#1559), which is the same shape: an id, a default-language name, its translations. */
type AttributeRow = { id: string; name: string; translations: NameTranslation[] };

/** The stamp half of {@link TitleCopyRow}, as {@link TITLE_COPY_STAMP_SELECT} fetches it. Named so
 * that a caller with no owned copy — an album page (#767) — can hand one to {@link toTitleCopy}. */
export type TitleCopyStampRow = {
  id: string;
  /** The umbrella can also be the main type (#2873). Absent reads as false. */
  canBeMainType?: boolean;
  name: string | null;
  issuedYear: number | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  translations: NameTranslation[];
  subtype: {
    id: string;
    name: string;
    isDefault: boolean;
    translations: NameTranslation[];
  } | null;
  catalogNumbers: { catalogVendorId: string; number: string; catalogVendor: { abbreviation: string } }[];
  stampAreaLinks: { isPrimary: boolean; collectionAreaId: string; collectionArea: { name: string } }[];
  issueMemberships: {
    issue: { id: string; name: string | null; year: number | null; translations: NameTranslation[] };
  }[];
  denomination: string | null;
  perforation: string | null;
  color: AttributeRow | null;
  watermark: AttributeRow | null;
  paper: AttributeRow | null;
  printing: AttributeRow | null;
  issueFormat: {
    id: string;
    name: string;
    abbreviation: string;
    translations: LabelTranslation[];
  } | null;
  variants: {
    id: string;
    name: string | null;
    primaryCatalogSortKey: string | null;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    actsAsVariantOverride: boolean | null;
    subtype: { actsAsVariant: boolean; name: string; isDefault: boolean } | null;
  }[];
};

export type TitleCopyRow = {
  id: string;
  /** Internal copy number (#268) behind `{itemNo}`. Null where there is no copy: a sample copy, or
   *  an album box, which is a catalogue slot and not something anybody owns yet. */
  itemNo: number | null;
  /** The copy is filed as its umbrella's main type (#2873); absent where there is no copy. */
  asMainType?: boolean;
  stamp: TitleCopyStampRow;
  condition: {
    id: string;
    name: string;
    abbreviation: string;
    symbol: string | null;
    translations: LabelTranslation[];
  } | null;
  certificateStatus: {
    id: string;
    name: string;
    abbreviation: string;
    translations: LabelTranslation[];
  } | null;
  format: {
    id: string;
    name: string;
    abbreviation: string;
    translations: LabelTranslation[];
  } | null;
  location: { name: string } | null;
  locationRef: string | null;
  /** The copy's faults (#1559), dictionary order. Empty where there is no copy — an album box. */
  faults: { fault: AttributeRow }[];
  /** The summed quantity of the stamps the copy carries (ADR-0044 §4). 1 for an ordinary copy — and
   *  for an album box, which is one catalogue slot and carries nothing else. */
  stampCount: number;
  /** Every stamp the copy carries, in `sortOrder` (#749). Read only while `stampCount` makes the
   *  copy a carrier, so a row that is not a copy passes an empty list. */
  stamps: { stamp: CatalogIdentityRow }[];
  /** How many variant trees the copy's candidate set spans (#1651) — 0 without one, and for a row
   *  that is not a copy. */
  candidateTrees: number;
  /** The stamps the copy might be (#1651), in catalogue order; empty for an ordinary copy and for a
   *  row that is not a copy. */
  candidates: { stamp: CatalogIdentityRow & { name: string | null } }[];
};

/** What one stamp's catalog numbers are resolved from: the numbers themselves, the area whose
 * prefixes and primary vendor apply, and the issue that may override a prefix (#377). The leading
 * stamp's full row satisfies it, and so does each entry of a carrier. */
type CatalogIdentityRow = {
  catalogNumbers: TitleCopyStampRow["catalogNumbers"];
  stampAreaLinks: readonly { isPrimary: boolean; collectionAreaId: string }[];
  issueMemberships: readonly { issue: { id: string } }[];
};

/** One stamp's catalog numbers as `{catalog}` renders them: each with its per-area prefix, and the
 * area's primary vendor first (drives the default selection and a stable render order), the rest in
 * their recorded order. The area is the stamp's primary link, else its first. */
function titleCatalogNumbers(stamp: CatalogIdentityRow, maps: AreaVendorMaps): TitleCatalogNumber[] {
  const areas = stamp.stampAreaLinks;
  const areaId = (areas.find((a) => a.isPrimary) ?? areas[0])?.collectionAreaId ?? null;
  // The issue may override its area's catalog prefix (#377), so the vendor lookup is resolved from
  // the pair, not from the area alone.
  const vendorMap = maps.vendorMapFor(areaId, stamp.issueMemberships[0]?.issue.id ?? null);
  const primaryVendorId = areaId ? (maps.primaryVendorByArea.get(areaId) ?? null) : null;
  const numbers: TitleCatalogNumber[] = stamp.catalogNumbers.map((cn) => {
    const entry = vendorMap.get(cn.catalogVendorId);
    return {
      vendorId: cn.catalogVendorId,
      // Prefer the area-vendor entry's abbreviation; fall back to the vendor relation.
      vendorAbbr: entry?.vendorAbbreviation ?? cn.catalogVendor.abbreviation,
      areaPrefix: entry?.prefix ?? null,
      areaPrefixJoined: entry?.prefixJoined ?? false,
      number: cn.number,
      isPrimary: cn.catalogVendorId === primaryVendorId,
    };
  });
  numbers.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  return numbers;
}

/** Normalise a fetched `Item` row (selected with {@link TITLE_COPY_SELECT}) into the pure
 * `TitleTemplateCopy` the engine renders, using the collection's area-vendor `maps` to resolve each
 * catalog number's per-area prefix and which vendor is the copy's area primary. Picks the primary
 * area (else the first).
 *
 * `language` is the platform's listing language (#293). Stamp name (#296), issue name (#295) and
 * the condition / certificate status name + abbreviation (#294) each resolve to their translation
 * for it, **field by field**, falling back to the entity's default-language column — so a Polish
 * listing can translate `Mint Never Hinged` while keeping `MNH`. `{area}` resolves earlier, in
 * `areaTitleById`, because its fallback also walks the area roll-up chain.
 *
 * Every field that ends up rendering **untranslated** text is also listed in the copy's `fallbacks`
 * (#298) — the preview marks those tokens, generation itself is unaffected. */
export function toTitleCopy(
  row: TitleCopyRow,
  maps: AreaVendorMaps,
  areaTitleById: ReadonlyMap<string, AreaTitleEntry>,
  language: string | null = null
): TitleTemplateCopy {
  const areas = row.stamp.stampAreaLinks;
  const primaryLink = areas.find((a) => a.isPrimary) ?? areas[0];
  const areaId = primaryLink?.collectionAreaId ?? null;
  const issue = row.stamp.issueMemberships[0]?.issue ?? null;
  const subtype = row.stamp.subtype;
  // The area shown in the title rolls up per its `titleName` config (#210); falls back to the leaf
  // area's own name when nothing is configured up the chain.
  const areaEntry = areaId ? areaTitleById.get(areaId) : undefined;
  const areaTitle = areaId ? (areaEntry?.title ?? primaryLink?.collectionArea.name ?? null) : null;

  const catalogNumbers = titleCatalogNumbers(row.stamp, maps);
  // A carrier's `{catalog}` names every stamp on it rather than the one `Item.stampId` happens to
  // point at (ADR-0044 §8, #749), each through the same resolution as the leading stamp above. An
  // ordinary copy leaves the field absent — its one stamp *is* `catalogNumbers` — and so does a
  // carrier somehow read with no entries, which falls back to the leading stamp rather than to
  // nothing.
  // A copy whose candidates lie in several variant trees (#1651) has no shared stamp to name, so its
  // `{catalog}` names each candidate, as a carrier's names each stamp; `{variants}` says they are
  // alternatives.
  const carriedCatalogNumbers =
    isMultiStampCount(row.stampCount) && row.stamps.length > 0
      ? row.stamps.map((entry) => titleCatalogNumbers(entry.stamp, maps))
      : isAcrossTrees(row.candidateTrees) && row.candidates.length > 1
        ? row.candidates.map((entry) => titleCatalogNumbers(entry.stamp, maps))
        : null;

  // What the piece might be, when its variant was never identified (#619). Only children that
  // actually *act* as variants count (ADR-0010 §3) — a distinct-entry child is another stamp, not
  // another reading of this one — and each is named through `catalogLabel`, the shared rule every
  // other surface names a stamp's number by, so the range reads in one notation with the copy's own
  // `{catalog}`. They are resolved against the **umbrella's** area and issue rather than their own:
  // a variant hangs under its parent, and the range only collapses (`865a-c`) while every member is
  // written under one prefix. A child recording neither number nor name is left out entirely — the
  // placeholder `catalogLabel` would return says nothing to a buyer.
  // A copy filed as its umbrella's main type (#2873) is identified: it is the umbrella itself.
  const filedAsMainType = row.stamp.canBeMainType === true && row.asMainType === true;
  const variantChildren = filedAsMainType ? [] : row.stamp.variants.filter(childIsVariant);
  const variantLabels = [...variantChildren]
    // Catalog order, with an id tiebreak — the same pairing an offer's own copy order falls back to
    // (#306), and for the reason #429 added one: rows sharing a key must not swap places between two
    // reads of a text that is written to the database.
    .sort(
      (a, b) =>
        compareCatalogSortKeys(a.primaryCatalogSortKey, b.primaryCatalogSortKey) ||
        a.id.localeCompare(b.id)
    )
    .filter((v) => v.catalogNumbers.length > 0 || v.name)
    .map((v) =>
      catalogLabel(
        { areaId, issueId: issue?.id ?? null, catalogNumbers: v.catalogNumbers, name: v.name },
        maps
      )
    );
  // #150's collapsing, through the one implementation of it — `123a,123b,123c,123d` is `123a-d` on
  // every other surface and has to be here too.
  // A copy identified as one of several candidates (#1651) names the candidates instead: they are
  // exactly what it might be, each under its own area and issue, since they may lie in several.
  const candidateLabels = row.candidates.length > 1
    ? row.candidates
        .filter((c) => c.stamp.catalogNumbers.length > 0 || c.stamp.name)
        .map((c) => {
          const links = c.stamp.stampAreaLinks;
          return catalogLabel(
            {
              areaId: (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null,
              issueId: c.stamp.issueMemberships[0]?.issue.id ?? null,
              catalogNumbers: c.stamp.catalogNumbers,
              name: c.stamp.name,
            },
            maps
          );
        })
    : null;
  const shownLabels = candidateLabels ?? variantLabels;
  const variants = shownLabels.length > 0 ? compactCatalogNumbers(shownLabels) || null : null;

  // Each translatable field resolves *and* reports whether it fell back; `fallbacks` collects the
  // ones that did, keyed by the `TitleTemplateCopy` field the token renders from and carrying the
  // entity row a missing translation would be written on (#299).
  const fallbacks: TitleFallback[] = [];
  const resolve = <T extends { language: string }>(
    field: string,
    entity: { type: TranslatableEntity; id: string; field: string },
    rows: readonly T[] | undefined,
    pick: (row: T) => string | null | undefined,
    fallback: string | null
  ): string | null => {
    const { value, fellBack } = resolveTranslationWithFallback(rows, language, pick, fallback);
    if (fellBack && value) {
      fallbacks.push({
        field,
        entityType: entity.type,
        entityId: entity.id,
        entityField: entity.field,
        defaultValue: value,
      });
    }
    return value;
  };

  /** One dictionary attribute, resolved and reported like every other translated entity — the four
   * differ only in which `TranslatableEntity` a gap is written on, so they are one function rather
   * than four spellings of `resolve`. */
  const attribute = (
    kind: "color" | "watermark" | "paper" | "printing",
    entity: { id: string; name: string; translations: NameTranslation[] } | null
  ): string | null =>
    entity
      ? resolve(
          kind,
          { type: kind, id: entity.id, field: "name" },
          entity.translations,
          (t: NameTranslation) => t.name,
          entity.name
        )
      : null;

  const copy: TitleTemplateCopy = {
    name: resolve(
      "name",
      { type: "stamp", id: row.stamp.id, field: "name" },
      row.stamp.translations,
      (t: NameTranslation) => t.name,
      row.stamp.name
    ),
    catalogNumbers,
    ...(carriedCatalogNumbers ? { carriedCatalogNumbers } : {}),
    year: row.stamp.issuedYear,
    // No year, no date: a month without one is not something any caller could order or print.
    issuedDate:
      row.stamp.issuedYear === null
        ? null
        : {
            year: row.stamp.issuedYear,
            month: row.stamp.issuedMonth,
            day: row.stamp.issuedDay,
          },
    // Null where the row is not a copy at all (#767): an album box is a catalogue slot, and a slot
    // has no condition until something is in it. `ALBUM_BOX_LABEL_TOKENS` leaves `{condition}` out
    // for that reason, and this is what keeps a collector who types it anyway from getting a
    // condition nobody recorded.
    condition: row.condition
      ? resolve(
          "condition",
          { type: "condition", id: row.condition.id, field: "name" },
          row.condition.translations,
          (t: LabelTranslation) => t.name,
          row.condition.name
        )
      : null,
    conditionAbbr: row.condition
      ? resolve(
          "conditionAbbr",
          { type: "condition", id: row.condition.id, field: "abbreviation" },
          row.condition.translations,
          (t: LabelTranslation) => t.abbreviation,
          row.condition.abbreviation
        )
      : null,
    // Not resolved through a language (#1739): a symbol is the same everywhere, so it never falls back
    // and never reports a gap — an unset one is simply empty, which the preview flags on its own.
    conditionSymbol: row.condition?.symbol?.trim() || null,
    certificate: row.certificateStatus
      ? resolve(
          "certificate",
          { type: "certificateStatus", id: row.certificateStatus.id, field: "name" },
          row.certificateStatus.translations,
          (t: LabelTranslation) => t.name,
          row.certificateStatus.name
        )
      : null,
    certificateAbbr: row.certificateStatus
      ? resolve(
          "certificateAbbr",
          { type: "certificateStatus", id: row.certificateStatus.id, field: "abbreviation" },
          row.certificateStatus.translations,
          (t: LabelTranslation) => t.abbreviation,
          row.certificateStatus.abbreviation
        )
      : null,
    // A single has no format row at all, so both tokens resolve null and the tidy pass removes
    // whatever separator was gluing them in (#345). Unlike the subtype there is no "default" row to
    // suppress here: null *is* the unmarked case (ADR-0020).
    format: row.format
      ? resolve(
          "format",
          { type: "format", id: row.format.id, field: "name" },
          row.format.translations,
          (t: LabelTranslation) => t.name,
          row.format.name
        )
      : null,
    formatAbbr: row.format
      ? resolve(
          "formatAbbr",
          { type: "format", id: row.format.id, field: "abbreviation" },
          row.format.translations,
          (t: LabelTranslation) => t.abbreviation,
          row.format.abbreviation
        )
      : null,
    area: areaTitle,
    // The copy's own area's symbol (#1740), never rolled up and never resolved through a language:
    // an unset one is simply empty, which the preview flags by the area's own name.
    areaSymbol: areaEntry?.symbol ?? null,
    areaName: areaId ? (primaryLink?.collectionArea.name ?? null) : null,
    location: row.location?.name ?? null,
    ref: row.locationRef ?? null,
    // A fact about the stamp, so it is resolved wherever a copy is normalised (#619) — an umbrella
    // is an umbrella on a marketplace that lists against no catalogue at all. What the listing
    // *stands under* is not: `listedAs` is left null here and filled in by the offer's own text
    // generation, which is the only caller that knows the platform and can pay for #616's rollup.
    unknownVariant: variantChildren.length > 0 || row.candidates.length > 1,
    variants,
    listedAs: null,
    // Not translatable and not an entity — plain digits, so it never joins the fallback machinery.
    itemNo: row.itemNo,
    issueName: issue
      ? resolve(
          "issueName",
          { type: "issue", id: issue.id, field: "name" },
          issue.translations,
          (t: NameTranslation) => t.name,
          issue.name
        )
      : null,
    issueYear: issue?.year ?? null,
    // The **default** subtype is the unmarked case and renders nothing (#339): a listing should not
    // read "Mercury Variant" for every ordinary variant. It is skipped before `resolve` rather than
    // blanked after, so a missing translation on it is never reported as a gap to fill — there is no
    // token output to translate. A base stamp has no subtype row at all.
    subtype:
      subtype && !subtype.isDefault
        ? resolve(
            "subtype",
            { type: "subtype", id: subtype.id, field: "name" },
            subtype.translations,
            (t: NameTranslation) => t.name,
            subtype.name
          )
        : null,
    // What the catalogue states the stamp is (#738). The two printed ones travel verbatim — `10 gr`
    // and `11½` are read the same in every language, which is why #72 stored them as text rather
    // than as dictionaries in the first place. The four dictionary ones resolve exactly as the
    // subtype does, and there is no default row to suppress: a stamp that states no colour has a
    // null relation, which is the unmarked case (ADR-0020's rule, arrived at again).
    denomination: row.stamp.denomination,
    perforation: row.stamp.perforation,
    color: attribute("color", row.stamp.color),
    watermark: attribute("watermark", row.stamp.watermark),
    paper: attribute("paper", row.stamp.paper),
    printing: attribute("printing", row.stamp.printing),
    // The issue format (#2442), resolved as the copy's own format is, name and abbreviation falling
    // back independently. No row is an ordinary stamp, and both tokens then render nothing (#1692).
    issueFormat: row.stamp.issueFormat
      ? resolve(
          "issueFormat",
          { type: "issueFormat", id: row.stamp.issueFormat.id, field: "name" },
          row.stamp.issueFormat.translations,
          (t: LabelTranslation) => t.name,
          row.stamp.issueFormat.name
        )
      : null,
    issueFormatAbbr: row.stamp.issueFormat
      ? resolve(
          "issueFormatAbbr",
          { type: "issueFormat", id: row.stamp.issueFormat.id, field: "abbreviation" },
          row.stamp.issueFormat.translations,
          (t: LabelTranslation) => t.abbreviation,
          row.stamp.issueFormat.abbreviation
        )
      : null,
    // Each fault resolved and reported on its own (#1559): one untranslated fault among three is one
    // gap, on that fault's row. A copy without any leaves the field absent rather than empty, the
    // shape every hand-built copy already has.
    ...(row.faults.length > 0
      ? {
          faults: row.faults.flatMap(({ fault }) => {
            const name = resolve(
              "faults",
              { type: "fault", id: fault.id, field: "name" },
              fault.translations,
              (t: NameTranslation) => t.name,
              fault.name
            );
            return name ? [name] : [];
          }),
        }
      : {}),
  };
  // `{area}` is resolved by the roll-up walk rather than `resolve`, so it reports separately — and
  // against the area the winning name came from, which may be an ancestor of the copy's own (#299).
  if (areaTitle && areaEntry?.fellBack) {
    fallbacks.push({
      field: "area",
      entityType: "area",
      entityId: areaEntry.sourceAreaId,
      entityField: "titleName",
      defaultValue: areaTitle,
    });
  }
  return fallbacks.length > 0 ? { ...copy, fallbacks } : copy;
}

/** Build a row→`TitleTemplateCopy` mapper for a collection, loading its area-vendor maps once (they
 * resolve per-area catalog prefixes and primary vendors with ancestor inheritance). Owner-scoped via
 * {@link getCollectionAreas}. Callers fetch their own rows with {@link TITLE_COPY_SELECT} and map.
 *
 * `language` (#293) is the listing language of the platform the title is generated for — an ISO
 * 639-1 code, or null for the default language. Entity text resolves to that language where a
 * translation exists and falls back to the default value otherwise; the fallback is silent in the
 * generated title and reported per copy for the preview to flag (#298). Every translatable token
 * honours it: `{area}` (#293), `{condition}` / `{conditionAbbr}` / `{certificate}` /
 * `{certificateAbbr}` (#294), `{issueName}` (#295), `{name}` (#296), `{subtype}` (#338/#339),
 * `{format}` / `{formatAbbr}` (#344/#345), `{issueFormat}` / `{issueFormatAbbr}` (#2442) and the four dictionary attributes `{color}` /
 * `{watermark}` / `{paper}` / `{printing}` (#738).
 *
 * A language equal to the collection's own `defaultLanguage` is the same thing as no language —
 * entity columns are already written in it and carry no translation rows — so it is normalised to
 * null. Without that, a platform listing in the default language would resolve identically but
 * report *every* token as a fallback. */
export async function makeTitleCopyMapper(
  ownerId: string,
  collectionId: string,
  language: string | null = null
): Promise<(row: TitleCopyRow) => TitleTemplateCopy> {
  const [areas, issuePrefixes, collection] = await Promise.all([
    getCollectionAreas(ownerId, collectionId),
    loadIssuePrefixMap(collectionId),
    collectionDb(collectionId).collection.findUnique({
      where: { id: collectionId },
      select: { defaultLanguage: true },
    }),
  ]);
  const code = normalizeLanguage(language);
  const effective = code && code !== normalizeLanguage(collection?.defaultLanguage) ? code : null;
  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  const areaTitleById = buildAreaTitleEntries(areas, effective);
  return (row) => toTitleCopy(row, maps, areaTitleById, effective);
}
