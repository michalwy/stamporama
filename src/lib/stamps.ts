import "server-only";
import { goalFilterStampIds } from "./collecting-goal-filter";
import { speakingGoalScopes, stampInGoalScopeWhere } from "./collecting-goal-facet-where";
import type { GoalFilter } from "./collecting-goal-mark-rules";
import { searchTextFilter } from "./search-fields";
import { foldedSearchFilter, foldedSearchMatches, nameSearchClauses } from "./search-fold";
import {
  assertIssueFormatInCollection,
  STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
  stampIssueFormatLabel,
  type StampIssueFormatDisplayRow,
} from "./stamp-issue-formats";
import type { Decimal } from "@prisma/client/runtime/client";
import {
  catalogPriceMarkInput,
  catalogPriceMarkOf,
  type CatalogPriceMark,
} from "./catalog-price-mark";
import {
  SCANNING_PROFILE_SELECT,
  stampSizeProfileWrite,
  toScanningProfileView,
} from "./scanning-profiles";
import { profileLabel } from "./scanning-profile";
import { prisma, type DbTransaction } from "./db";
import type { AreaFacet } from "./area-facets";
import {
  catalogKeyMatches,
  catalogMatchKey,
  catalogNumberRuns,
  formatCatalogNumber,
  stripCatalogVendor,
} from "./catalog-number";
import {
  type MoneyDisplay,
  type RawCatalogPrice,
  buildEffectiveAreaCatalogMap,
  buildEffectivePrimaryCatalogMap,
  pickFormatCatalogPrice,
  getLatestEditionYearByName,
  safeRateMap,
  applyConversion,
  baseValueOf,
  averageOf,
  getCollectionBaseCurrency,
  resolveDisplayConditionId,
} from "./pricing";
import {
  childIsVariant,
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "./variant-classification";
import { buildAreaPrefixNodes, effectivePrefixFor } from "./area-prefix";
import { loadIssuePrefixMap } from "./issue-prefix";
import {
  deletePhotoBytesForStamp,
  sortPhotos,
  type PhotoSummary,
} from "./photos";
import { compareCatalogSortKeys } from "./catalog-sort-key";
import { recomputeStampSortKeys } from "./catalog-sort-key-recompute";
import { makeFormatFactorLookup, makeFormatFactorResolver } from "./format-pricing";
import { orderTagSummaries, TAG_SUMMARY_SELECT, type TagSummary } from "./tags";
import { tagFilterWhere, type TagFilterMode } from "./tag-filter";
import {
  loadStampCopyCounts,
  NO_COPIES,
  type StampCopyCountMaps,
  type StampCopyCounts,
} from "./copy-counts";
import { putStampOnChecklists, syncChecklistsToIssueOrder } from "./checklists";
import { asChecklistKind, shownChecklists, type ChecklistKind } from "./checklist-kind";
import { settleUmbrellaPrices, wouldActAsVariant } from "./umbrella-prices";
import { refreshCandidateCopiesTx } from "./item-candidates";
import type { UmbrellaPricesPolicy, UmbrellaWithOwnPrices } from "./umbrella-prices-question";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";
import {
  STAMP_ATTRIBUTE_DISPLAY_SELECT,
  STAMP_SIZE_SELECT,
  stampSizeFields,
  stampAttributeLabels,
  type StampAttributeDisplayRow,
} from "./stamp-attributes";
import {
  pickStampAttributeWrites,
  type StampAttributeInput,
  type StampAttributeLabels,
} from "./stamp-attribute-kinds";
import type { StampSizeFields } from "./stamp-size";
import type { StampIssueFormatLabel } from "./stamp-issue-format-defaults";
import { roundAmount } from "./decimal-input";
import { parseStampNoSearch } from "./quick-jump";
import type { StampSearchField } from "./stamp-search-fields";
import type { Prisma } from "@/generated/prisma/client";
import { issueFormatStampWhere } from "./issue-format-filter";
import { catalogVendorSearched, catalogVendorWhere } from "./catalog-search-scope";

/** The stamp's translatable fields (#296). Kept beside the domain module so the action parsing the
 * submitted `<field>:<lang>` inputs and the form rendering them cannot drift apart. */
export const STAMP_TRANSLATION_FIELDS = ["name"] as const;

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function resolveStampCollection(stampId: string): Promise<string> {
  const stamp = await prisma.stamp.findUnique({
    where: { id: stampId },
    select: { collectionId: true },
  });
  if (!stamp) throw new Error("Stamp not found.");
  return stamp.collectionId;
}

/**
 * Per-language `name` rows for a stamp (#296). Runs on the caller's transaction client — both the
 * edit path here and `addStampToIssue` already wrap their writes in one. Shared blank / delete /
 * untouched rules live in {@link syncEntityTranslations}.
 */
export async function syncStampTranslations(
  tx: DbTransaction,
  stampId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const name = fields.name ?? null;
      await tx.stampTranslation.upsert({
        where: { stampId_language: { stampId, language } },
        create: { stampId, language, name },
        update: { name },
      });
    },
    remove: async (language) => {
      await tx.stampTranslation.deleteMany({ where: { stampId, language } });
    },
  });
}

/** A stamp's stored per-language names (#296), for seeding the edit dialog's translation fields.
 * Owner-scoped through {@link resolveStampCollection} + {@link assertCollectionOwner}. */
export async function getStampTranslations(
  ownerId: string,
  stampId: string
): Promise<Record<string, string>> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.stampTranslation.findMany({
    where: { stampId },
    select: { language: true, name: true },
  });
  return translationsByLanguage(rows, (t) => t.name);
}

export interface StampCatalogNumberData {
  catalogVendorId: string;
  number: string;
}

export interface StampVariantData {
  id: string;
  collectionId: string;
  parentId: string | null;
  name: string | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  createdAt: Date;
  catalogNumbers: StampCatalogNumberData[];
}

export interface StampData extends StampVariantData {
  variants: StampVariantData[];
}

const VARIANT_SELECT = {
  id: true,
  collectionId: true,
  parentId: true,
  name: true,
  issuedDay: true,
  issuedMonth: true,
  issuedYear: true,
  createdAt: true,
  catalogNumbers: {
    select: { catalogVendorId: true, number: true },
  },
} as const;

const STAMP_SELECT = {
  ...VARIANT_SELECT,
  variants: { select: VARIANT_SELECT },
} as const;

export async function createStamp(
  ownerId: string,
  collectionId: string,
  data: { name?: string; issuedDay?: number; issuedMonth?: number; issuedYear?: number }
): Promise<StampData> {
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.create({
    data: {
      collectionId,
      name: data.name ?? null,
      issuedDay: data.issuedDay ?? null,
      issuedMonth: data.issuedMonth ?? null,
      issuedYear: data.issuedYear ?? null,
    },
    select: { ...STAMP_SELECT, variants: { select: STAMP_SELECT } },
  });
  return stamp;
}

export async function createVariant(
  ownerId: string,
  parentId: string,
  data: { name?: string; issuedDay?: number; issuedMonth?: number; issuedYear?: number }
): Promise<StampData> {
  const collectionId = await resolveStampCollection(parentId);
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.create({
    data: {
      collectionId,
      parentId,
      name: data.name ?? null,
      issuedDay: data.issuedDay ?? null,
      issuedMonth: data.issuedMonth ?? null,
      issuedYear: data.issuedYear ?? null,
    },
    select: { ...STAMP_SELECT, variants: { select: STAMP_SELECT } },
  });
  return stamp;
}

export async function updateStamp(
  ownerId: string,
  stampId: string,
  data: { name?: string | null; issuedDay?: number | null; issuedMonth?: number | null; issuedYear?: number | null }
): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.stamp.update({ where: { id: stampId }, data });
}

/**
 * Clear the way for a stamp to be deleted: remove the copies that are copies *of* it, then refuse if
 * any piece still **carries** it (ADR-0044 §3).
 *
 * This *is* the ADR's `Restrict` on `ItemStamp.stampId`, enforced here rather than by the constraint.
 * It cannot be a constraint: PostgreSQL checks a RESTRICT immediately, before the referential actions
 * queued beside it have run, so it fired on the entry of every perfectly ordinary copy — whose own
 * cascade was about to remove it anyway — and made a whole collection undeletable. The migration that
 * introduces the table carries the measurement.
 *
 * The `deleteMany` is therefore load-bearing twice over: it is the deletion the cascade used to do,
 * and it is what leaves the check below looking only at the case worth refusing — an entry on
 * **another** piece, a cover whose leading stamp is a different one and which the collector still
 * owns. Deleting the catalogue position out from under that piece would quietly rewrite what it is,
 * so the collector is told which copy to edit first instead.
 */
async function clearStampFromCopiesTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  stampId: string
): Promise<void> {
  // A stamp named as one of a copy's possible identities (#1651) is refused for the reason a carried
  // one is: deleting it would quietly rewrite what that copy might be. Asked before the copies *of*
  // the stamp are removed, since a set's pointer is one of the stamps it names.
  const candidate = await tx.itemCandidate.findFirst({
    where: { stampId },
    select: { item: { select: { itemNo: true } } },
  });
  if (candidate) {
    throw new Error(
      `This stamp is one of the possible variants of copy #${candidate.item.itemNo}. Settle or narrow that copy before deleting the stamp.`
    );
  }
  await tx.item.deleteMany({ where: { stampId } });
  const carried = await tx.itemStamp.findFirst({
    where: { stampId },
    select: { item: { select: { itemNo: true } } },
  });
  if (carried) {
    throw new Error(
      `This stamp is one of the stamps on copy #${carried.item.itemNo}. Take it off that copy before deleting the stamp.`
    );
  }
}

async function deleteStampTreeTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  stampId: string,
  deletedIds: string[]
): Promise<void> {
  const children = await tx.stamp.findMany({
    where: { parentId: stampId },
    select: { id: true },
  });
  for (const child of children) {
    await deleteStampTreeTx(tx, child.id, deletedIds);
  }
  await clearStampFromCopiesTx(tx, stampId);
  await tx.stamp.delete({ where: { id: stampId } });
  deletedIds.push(stampId);
}

export async function deleteStamp(
  ownerId: string,
  stampId: string,
  mode: "cascade" | "reparent" = "cascade"
): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);

  // Ids of every stamp actually removed, so their photo bytes are cleaned up post-commit
  // (Prisma cascade drops the `Photo` rows, but not the stored files — #137). Reparent removes
  // only the target; cascade removes the whole subtree.
  const deletedIds: string[] = [];

  if (mode === "reparent") {
    await prisma.$transaction(async (tx) => {
      const stamp = await tx.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { parentId: true },
      });
      await tx.stamp.updateMany({
        where: { parentId: stampId },
        data: { parentId: stamp.parentId },
      });
      const issues = await tx.issueMember.findMany({ where: { stampId }, select: { issueId: true } });
      await clearStampFromCopiesTx(tx, stampId);
      await tx.stamp.delete({ where: { id: stampId } });
      deletedIds.push(stampId);
      // The children moved up a level, which can join or split the variant trees a candidate set
      // spans (#1651).
      await refreshCandidateCopiesTx(tx, collectionId);
      // ...and changes how the issue's tree reads down the page, which a checklist following the
      // issue reads too (#2208).
      await syncChecklistsToIssueOrder(tx, issues.map((m) => m.issueId));
    });
  } else {
    await prisma.$transaction(async (tx) => {
      await deleteStampTreeTx(tx, stampId, deletedIds);
    });
  }

  await Promise.all(deletedIds.map((id) => deletePhotoBytesForStamp(id)));
}

export async function getStampChildCount(
  ownerId: string,
  stampId: string
): Promise<number> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.stamp.count({ where: { parentId: stampId } });
}

export interface StampSubtypeAssignment {
  parentId: string | null;
  subtypeId: string | null;
  actsAsVariantOverride: boolean | null;
  /** On Colnect as its parent item (#3053) — prefilled on a child's edit form. */
  colnectAsParent: boolean;
}

/** The subtype classification of a single stamp, for prefilling the edit form. */
export async function getStampSubtypeAssignment(
  ownerId: string,
  stampId: string
): Promise<StampSubtypeAssignment> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: { parentId: true, subtypeId: true, actsAsVariantOverride: true, colnectAsParent: true },
  });
}

/** One stamp's number in one catalogue, or null when it carries none there (#722) — what a
 *  variant range is written against when its suffixes are typed on their own. */
export async function getStampCatalogNumber(
  ownerId: string,
  collectionId: string,
  stampId: string,
  catalogVendorId: string
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.stampCatalogNumber.findFirst({
    where: { stampId, catalogVendorId, stamp: { collectionId } },
    select: { number: true },
  });
  return row?.number ?? null;
}

export async function getStamp(
  ownerId: string,
  stampId: string
): Promise<StampData> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: { ...STAMP_SELECT, variants: { select: STAMP_SELECT } },
  });
  return stamp;
}

export async function listStamps(
  ownerId: string,
  collectionId: string,
  filters?: { collectionAreaId?: string }
): Promise<StampData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.stamp.findMany({
    where: {
      collectionId,
      parentId: null,
      ...(filters?.collectionAreaId
        ? { stampAreaLinks: { some: { collectionAreaId: filters.collectionAreaId } } }
        : {}),
    },
    select: { ...STAMP_SELECT, variants: { select: STAMP_SELECT } },
    orderBy: { createdAt: "asc" },
  });
}

// ── Paginated queries (used by API routes) ─────────────────────────────────

export interface StampIssueMembership {
  issueId: string;
  issueName: string | null;
  issueYear: number | null;
  /** **Every** checklist of this membership's issue (#531), each flagged with whether this stamp
   *  is on it. All of them rather than only the ones it is on, because the stamp form's picker has
   *  to offer the boxes it is *not* ticked for. None ticked = an optional extra of the issue,
   *  which is what `requiredForCompleteness = false` used to say. */
  checklists: { id: string; name: string; kind: ChecklistKind; on: boolean }[];
}

export interface StampListItem {
  id: string;
  /** The stamp's short number (#1574), taken by `st` in the quick-jump box. */
  stampNo: number;
  collectionId: string;
  parentId: string | null;
  subtypeId: string | null;
  /** The stamp's subtype for display (#340), or null for a base stamp. */
  subtype: SubtypeLabel | null;
  actsAsVariantOverride: boolean | null;
  name: string | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  createdAt: string;
  catalogNumbers: StampCatalogNumberData[];
  /** Colnect Marketplace item-ID (#247), or null when unset. */
  colnectId: string | null;
  /** On Colnect as its parent item (#3053). */
  colnectAsParent: boolean;
  areaId: string | null;
  issues: StampIssueMembership[];
  mainCatalogPrice: MoneyDisplay | null;
  /** True when the displayed main price is on a non-latest edition of its catalog name. */
  mainCatalogPriceStale: boolean;
  /** True when the displayed main price was **derived** from the single's by a format multiplier
   *  rather than recorded for the displayed format (#343) — an estimate, not a catalog figure. */
  mainCatalogPriceDerived: boolean;
  /** Set instead of a price when the catalogue gives none on purpose (#1615). */
  mainCatalogPriceMark: CatalogPriceMark | null;
  /** Catalog-level photos (#137), ordered front, back, then extras by sortOrder. Metadata only —
   * the collection-scoped serving route addresses variant bytes by photo id. */
  photos: PhotoSummary[];
  /** Copies held of this stamp (#348), counted for this stamp exactly — a variant's copies are
   *  its own, never rolled into its parent's badge. */
  copies: StampCopyCounts;
  /** Copies held under this stamp's variant-kind descendants (#528), at any depth — reported
   *  beside {@link copies}, never added to it. Broken down by disposition the same way, so the
   *  badge can say what those copies are held for and not only how many there are. */
  variantCopies: StampCopyCounts;
  /** Copies that might be this stamp — one of several candidates across variant trees (#1651) —
   *  counted apart from both figures above. */
  possibleCopies: number;
  /** The collector's own labels on this stamp (#152), in the dictionary's own alphabetical order.
   *  Empty is the normal case. Nothing is inherited: a tag on the parent stamp or on the issue is
   *  not reported here. */
  tags: TagSummary[];
  /** The stamp's six catalogue attributes (#736/#737), dictionary references already resolved to
   *  their names. Every value is null on a stamp that states none, which is the normal case. */
  attributes: StampAttributeLabels;
  /** Which of `name`, `denomination`, `color`, `inscriptions` an accepted AI catalogue-fill
   *  proposal wrote and the collector has not edited since (#3265) — marked ✦ AI where shown. */
  aiFilledFields: string[];
  /** The form the stamp was issued in (#2439) — souvenir sheet, booklet pane… — or null for an
   *  ordinary stamp, which is the normal case. */
  issueFormat: StampIssueFormatLabel | null;
  /** What the stamp states about its physical size (#763), in millimetres — its own figures only.
   *  Nothing is resolved through the checklist here: a list and a detail page report what the
   *  record holds, and the borrowed figure belongs to the surfaces that draw boxes with it. */
  size: StampSizeFields;
  /** What the size was measured with (#1443) — the profile's own sentence, *Epson V600, 1200 dpi
   *  (calibrated)* — or null for a size typed, applied, saved before profiles, or absent. */
  sizeMeasuredWith: string | null;
}

export interface PaginatedStampsResult {
  items: StampListItem[];
  nextCursor: string | null;
}

const STAMP_LIST_SELECT = {
  id: true,
  stampNo: true,
  collectionId: true,
  parentId: true,
  subtypeId: true,
  // Name + default-ness for the row's subtype chip (#340).
  subtype: { select: { name: true, isDefault: true } },
  actsAsVariantOverride: true,
  name: true,
  issuedDay: true,
  issuedMonth: true,
  issuedYear: true,
  createdAt: true,
  colnectId: true,
  colnectAsParent: true,
  catalogNumbers: { select: { catalogVendorId: true, number: true } },
  catalogPrices: {
    select: {
      price: true,
      mark: true,
      currency: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      catalogEdition: { select: { year: true, catalogNameId: true } },
    },
  },
  stampAreaLinks: {
    select: { collectionAreaId: true, isPrimary: true },
  },
  issueMemberships: {
    select: {
      issueId: true,
      // The issue's own checklists, so the row can say which sets claim this stamp (#531). Paired
      // with `checklistEntries` below, which says which of them it is actually on.
      issue: {
        select: {
          name: true,
          year: true,
          // Every kind; the specialised ones are dropped in the mapper unless switched on (#1617).
          checklists: { select: { id: true, name: true, kind: true } },
        },
      },
    },
  },
  checklistEntries: { select: { checklistId: true } },
  photos: { select: { id: true, role: true, title: true, sortOrder: true } },
  // The collector's own labels (#152) — this stamp's own rows and nothing else: a tag on its
  // parent, on one of its variants or on its issue is not on this stamp.
  tags: TAG_SUMMARY_SELECT,
  ...STAMP_ATTRIBUTE_DISPLAY_SELECT,
  aiFilledFields: true,
  ...STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
  ...STAMP_SIZE_SELECT,
  sizeScanningProfile: { select: SCANNING_PROFILE_SELECT },
} as const;

function toStampListItem(
  stamp: {
    id: string;
    stampNo: number;
    collectionId: string;
    parentId: string | null;
    subtypeId: string | null;
    subtype: { name: string; isDefault: boolean } | null;
    actsAsVariantOverride: boolean | null;
    name: string | null;
    aiFilledFields: string[];
    issuedDay: number | null;
    issuedMonth: number | null;
    issuedYear: number | null;
    createdAt: Date;
    colnectId: string | null;
    colnectAsParent: boolean;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    catalogPrices: RawCatalogPrice[];
    stampAreaLinks: { collectionAreaId: string; isPrimary: boolean }[];
    issueMemberships: {
      issueId: string;
      issue: {
        name: string | null;
        year: number | null;
        checklists: { id: string; name: string; kind: string }[];
      };
    }[];
    checklistEntries: { checklistId: string }[];
    photos: { id: string; role: string | null; title: string | null; sortOrder: number }[];
    tags: { tag: { id: string; name: string; color: string | null } }[];
  } & StampAttributeDisplayRow & StampIssueFormatDisplayRow & {
      widthMm: Prisma.Decimal | null;
      heightMm: Prisma.Decimal | null;
      sizeScanningProfile: Parameters<typeof toScanningProfileView>[0] | null;
    },
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  latestYearByName: Map<string, number>,
  displayConditionId: string | null,
  displayFormatId: string | null,
  factorFor: (areaId: string | null, issueId: string | null) => number | null,
  copyCounts: StampCopyCountMaps,
  /** Whether a membership lists its issue's specialised checklists too (#1617). */
  includeSpecialised: boolean
): StampListItem {
  const primaryLink = stamp.stampAreaLinks.find((l) => l.isPrimary);
  const areaId = primaryLink?.collectionAreaId ?? stamp.stampAreaLinks[0]?.collectionAreaId ?? null;
  const primaryNameId = areaId ? (primaryCatalogByArea.get(areaId) ?? null) : null;
  const onChecklist = new Set(stamp.checklistEntries.map((e) => e.checklistId));
  // A format's price is explicit or derived (#343): the recorded row for the format wins, else the
  // single's price × the multiplier resolved for this stamp's area and issue.
  const {
    picked: main,
    mark: mainCatalogPriceMark,
    derived: mainCatalogPriceDerived,
  } = pickFormatCatalogPrice(
    stamp.catalogPrices,
    primaryNameId,
    displayConditionId,
    null,
    displayFormatId,
    factorFor(areaId, stamp.issueMemberships[0]?.issueId ?? null)
  );
  const mainCatalogPriceStale = main
    ? (latestYearByName.get(main.catalogNameId) ?? main.editionYear) > main.editionYear
    : false;
  return {
    id: stamp.id,
    stampNo: stamp.stampNo,
    collectionId: stamp.collectionId,
    parentId: stamp.parentId,
    subtypeId: stamp.subtypeId,
    subtype: subtypeLabel(stamp),
    actsAsVariantOverride: stamp.actsAsVariantOverride,
    name: stamp.name,
    issuedDay: stamp.issuedDay,
    issuedMonth: stamp.issuedMonth,
    issuedYear: stamp.issuedYear,
    createdAt: stamp.createdAt.toISOString(),
    colnectId: stamp.colnectId,
    colnectAsParent: stamp.colnectAsParent,
    catalogNumbers: stamp.catalogNumbers,
    areaId,
    issues: stamp.issueMemberships
      .map((m) => ({
        issueId: m.issueId,
        issueName: m.issue.name,
        issueYear: m.issue.year,
        // Each membership answers for its own issue: a stamp on two issues is on each one's
        // checklists separately, exactly as the old per-membership boolean was.
        checklists: shownChecklists(m.issue.checklists, includeSpecialised).map((c) => ({
          id: c.id,
          name: c.name,
          kind: asChecklistKind(c.kind),
          on: onChecklist.has(c.id),
        })),
      }))
      // Sorted so `issues[0]` is a **rule** and not whatever Postgres handed back. Several readers
      // already call it *the first membership* and act on it — the stamp edit dialog picks the
      // checklists it edits from it (#531), the Variants card writes its tree against it (#630) —
      // and a stamp on two issues would otherwise have those two disagree between page loads. The
      // earliest issue reads as first, a year-less one last, and the id settles a tie. Sorted here
      // rather than in the select because `STAMP_LIST_SELECT` is `as const` and Prisma's `orderBy`
      // will not take a readonly array.
      .sort(
        (a, b) =>
          (a.issueYear ?? Infinity) - (b.issueYear ?? Infinity) ||
          a.issueId.localeCompare(b.issueId)
      ),
    // convertedAmount filled by buildStampListItems after rates are fetched
    mainCatalogPrice: main
      ? { amount: main.amount.toFixed(2), currency: main.currency, convertedAmount: null, baseCurrency }
      : null,
    mainCatalogPriceStale,
    mainCatalogPriceDerived,
    mainCatalogPriceMark,
    photos: stamp.photos
      .map((p) => ({
        id: p.id,
        // Stamps use the single `main` slot (#137); keep any known slot role, else it's an extra.
        role: (p.role === "main" || p.role === "front" || p.role === "back"
          ? p.role
          : null) as "front" | "back" | "main" | null,
        title: p.title,
        sortOrder: p.sortOrder,
      }))
      .sort(sortPhotos),
    copies: copyCounts.direct.get(stamp.id) ?? NO_COPIES,
    variantCopies: copyCounts.variant.get(stamp.id) ?? NO_COPIES,
    possibleCopies: copyCounts.possible.get(stamp.id) ?? 0,
    tags: orderTagSummaries(stamp.tags),
    attributes: stampAttributeLabels(stamp),
    aiFilledFields: stamp.aiFilledFields,
    issueFormat: stampIssueFormatLabel(stamp),
    size: stampSizeFields(stamp),
    sizeMeasuredWith: stamp.sizeScanningProfile
      ? profileLabel(toScanningProfileView(stamp.sizeScanningProfile))
      : null,
  };
}

/** Map stamps to list items and attach base-currency conversions in one batched rate fetch. */
async function buildStampListItems(
  stamps: Parameters<typeof toStampListItem>[0][],
  collectionId: string,
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  displayConditionId: string | null,
  displayFormatId: string | null,
  includeSpecialised: boolean
): Promise<StampListItem[]> {
  const [latestYearByName, factorFor, copyCounts] = await Promise.all([
    getLatestEditionYearByName(collectionId),
    makeFormatFactorResolver(collectionId, displayFormatId, displayConditionId),
    // Only the page's stamps (#348) — this funnel is reached with the rows already sliced.
    loadStampCopyCounts(collectionId, stamps.map((s) => s.id)),
  ]);
  const items = stamps.map((s) =>
    toStampListItem(
      s,
      primaryCatalogByArea,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      displayFormatId,
      factorFor,
      copyCounts,
      includeSpecialised
    )
  );
  const currencies = items
    .map((i) => i.mainCatalogPrice?.currency)
    .filter((c): c is string => !!c);
  const rates = await safeRateMap(collectionId, baseCurrency, currencies);
  for (const it of items) {
    const mp = it.mainCatalogPrice;
    if (mp) {
      mp.convertedAmount = applyConversion(Number(mp.amount), mp.currency, baseCurrency, rates);
    }
  }
  return items;
}

export type StampSortBy = "issueDate" | "catalogNumber" | "name" | "issueName";

/**
 * `Stamp` fragment: a child stamp **acting as a variant** (ADR-0010 §3) — its override when set, else
 * its subtype's flag; an unclassified child is not one. `childIsVariant` in the database's words, so a
 * stamp with `variants: { some: … }` is exactly an `isUnknownVariantStamp` umbrella (#3103).
 */
export const STAMP_CHILD_ACTS_AS_VARIANT = {
  OR: [{ actsAsVariantOverride: true }, { actsAsVariantOverride: null, subtype: { actsAsVariant: true } }],
} satisfies Prisma.StampWhereInput;

export interface StampListFilterOpts {
  /** List the memberships' specialised checklists too (#1617). Off by default. */
  includeSpecialised?: boolean;
  areaIds?: string[];
  offset?: number;
  pageSize?: number;
  search?: string;
  /** The fields {@link search} matches, when the collector has narrowed it (#2240); absent is every
   * field. Only the Stamps list's box sends it. */
  searchFields?: StampSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The vendor a typed prefix named (`Mi 200`, #146) — it wins over {@link catalogScope}. */
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice,
   *  for both the catalogue box and the search box's *Catalogue number* field. Absent is every one. */
  catalogScope?: string[];
  issueId?: string;
  /** Restrict to a single year. A number matches `stamp.issuedYear`; `"none"`
   *  matches stamps with no issued year. Omitted means no year filter. */
  year?: number | "none";
  /** Restrict to a span of years, both ends included (#2258) — either end may be left open. A
   *  stamp with no issued year is outside every span. */
  yearFrom?: number;
  yearTo?: number;
  sortBy?: StampSortBy;
  sortDir?: "asc" | "desc";
  /** Condition whose price fills the list price column. When omitted, defaults
   *  to the collection's first condition by sortOrder. */
  displayConditionId?: string | null;
  /** Physical format whose price fills the list price column (#343). Null / omitted is the
   *  single — the default, and the only value a collection with no formats can have. */
  displayFormatId?: string | null;
  /** Catalogue-attribute narrowing (#737), one set per dictionary. Empty or omitted is *every
   *  value* — the absence of a filter, never "stamps that state none", which is the same reading
   *  every `MultiSelectFilter` on this app has. Denomination and perforation have no set of their
   *  own: they are free text and are matched by {@link StampListFilterOpts.search} (#71 §6). */
  colorIds?: string[];
  watermarkIds?: string[];
  paperIds?: string[];
  printingIds?: string[];
  /** The stamp's issue format (#2440): any of these, `ORDINARY_STAMP_ISSUE_FORMAT` matching the
   *  stamps with none. Empty or omitted is every one. */
  issueFormatIds?: string[];
  /** Narrow to the stamps carrying these tags (#1182), under `tagMode`'s reading — *any of them* by
   *  default, *all of them* on request. Empty or omitted is *every tag*. The stamp's **own** tags:
   *  nothing is inherited, so a variant matches on what is hung on the variant and never on its
   *  parent's labels or its issue's (ADR-0010's rule, one feature over). */
  tagIds?: string[];
  tagMode?: TagFilterMode;
  /** The stamp's Colnect item-ID (#247), for the agent API's `list_stamps` (#3042): `none` is the
   *  stamps carrying none, `any` those carrying one, `equals` the stamp carrying that one. Omitted is
   *  no narrowing. No screen sends it. */
  colnectId?: { readonly kind: "none" } | { readonly kind: "any" } | { readonly kind: "equals"; readonly id: string };
  /** Whether the stamp has variants of its own (#3103), for the agent API's `list_stamps`: `true` is
   *  the umbrellas — a stamp with a child acting as a variant, `isUnknownVariantStamp`'s rule
   *  ({@link STAMP_CHILD_ACTS_AS_VARIANT}) — and `false` every other stamp. Omitted is no narrowing.
   *  No screen sends it. */
  hasVariants?: boolean;
  /** The Goal filter (#3128): only the stamps that are positions of this goal reading this status.
   *  Resolved inside each read (`goalFilterStampIds`), so the list and both facet rails agree. */
  goal?: GoalFilter;
  /** The stamps {@link goal} keeps — set by the reads themselves, never by a caller. */
  goalStampIds?: string[];
}


/** The filters with the Goal filter (#3128) resolved to the stamps it keeps; untouched without one. */
async function withGoalStamps<T extends Pick<StampListFilterOpts, "goal" | "goalStampIds">>(
  collectionId: string,
  opts: T
): Promise<T> {
  if (!opts.goal) return opts;
  return { ...opts, goalStampIds: await goalFilterStampIds(collectionId, opts.goal) };
}

/** Build the Prisma `where` for the stamp list from the active filters.
 *  Reused by the paginated list and the year-facet aggregation; the latter
 *  omits `opts.year` so the year counts stay stable while a year is selected. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildStampListWhere(collectionId: string, opts: StampListFilterOpts): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const conditions: any[] = [];

  if (opts.areaIds && opts.areaIds.length > 0) {
    conditions.push({ stampAreaLinks: { some: { collectionAreaId: { in: opts.areaIds } } } });
  }

  if (opts.issueId) {
    conditions.push({ issueMemberships: { some: { issueId: opts.issueId } } });
  }

  if (opts.goalStampIds) {
    conditions.push({ id: { in: opts.goalStampIds } });
  }

  if (opts.search) {
    const s = opts.search;
    // The fields the collector ticked beside the Stamps list's box (#2240); absent is every one.
    // Never empty: the control keeps one field ticked and the parser reads none as every field.
    const ticked = opts.searchFields ? new Set(opts.searchFields) : null;
    const on = (field: StampSearchField) => !ticked || ticked.has(field);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: any[] = [];
    // Contained in a field, or — typed in double quotes (#2545) — equal to it.
    const text = searchTextFilter(s, opts.searchExact);
    // A name is also matched folded (#3274) — case, diacritics and punctuation aside, in the row's
    // own name or any of its translations — beside the plain match, never instead of it.
    if (on("stampName")) {
      or.push(...nameSearchClauses(text, s, opts.searchExact));
      // What is printed on the stamp (#3265) is found where its name is.
      or.push({ inscriptions: text });
    }
    if (on("issueName"))
      or.push({ issueMemberships: { some: { issue: { OR: nameSearchClauses(text, s, opts.searchExact) } } } });
    if (on("catalogNumber"))
      or.push({
        catalogNumbers: {
          some: {
            number: text,
            ...catalogVendorWhere(null, opts.catalogScope),
          },
        },
      });
    // The two free-text attributes (#71 §6, #737): they get no filter control of their own, so
    // the search box is how `11½` or `10 gr` is asked for.
    if (on("denomination")) or.push({ denomination: text });
    if (on("perforation")) or.push({ perforation: text });
    conditions.push({ OR: or });
  }

  // The four dictionary attributes (#737). Each set narrows independently and they combine with
  // AND, because a collector asking for "carmine, on thin paper" means both.
  for (const [field, ids] of [
    ["colorId", opts.colorIds],
    ["watermarkId", opts.watermarkIds],
    ["paperId", opts.paperIds],
    ["printingId", opts.printingIds],
  ] as const) {
    if (ids && ids.length > 0) conditions.push({ [field]: { in: ids } });
  }

  // The issue format (#2440) — the fifth catalogue set, null being a tickable value (an ordinary
  // stamp), so it can be an `OR` and goes in the AND list.
  const issueFormats = issueFormatStampWhere(opts.issueFormatIds);
  if (issueFormats) conditions.push(issueFormats);

  // Catalog filter (#146): a number is matched in the vendor its typed prefix named, else in the
  // ticked catalogues (#2529), else in every one. A vendor without a number does not filter.
  if (opts.catalogNumber) {
    conditions.push({
      catalogNumbers: {
        some: {
          number: opts.catalogNumber,
          ...catalogVendorWhere(opts.catalogVendorId, opts.catalogScope),
        },
      },
    });
  }

  if (opts.year !== undefined) {
    conditions.push({ issuedYear: opts.year === "none" ? null : opts.year });
  }

  if (opts.yearFrom !== undefined || opts.yearTo !== undefined) {
    conditions.push({
      issuedYear: {
        ...(opts.yearFrom !== undefined ? { gte: opts.yearFrom } : {}),
        ...(opts.yearTo !== undefined ? { lte: opts.yearTo } : {}),
      },
    });
  }

  // The collector's own labels (#1182) — `buildIssueListWhere`'s clause exactly, one level down, and
  // in the `AND` list for the same reason: under *all* it is itself an `AND`.
  const tags = tagFilterWhere(opts);
  if (tags) conditions.push(tags);

  if (opts.colnectId) {
    const c = opts.colnectId;
    conditions.push({
      colnectId: c.kind === "none" ? null : c.kind === "any" ? { not: null } : c.id,
    });
  }

  if (opts.hasVariants !== undefined) {
    conditions.push({
      variants: opts.hasVariants ? { some: STAMP_CHILD_ACTS_AS_VARIANT } : { none: STAMP_CHILD_ACTS_AS_VARIANT },
    });
  }

  return {
    collectionId,
    ...(conditions.length === 1 ? conditions[0] : conditions.length > 1 ? { AND: conditions } : {}),
  };
}

export interface StampYearFacet {
  /** null represents the "No year" bucket. */
  year: number | null;
  count: number;
  /** Of `count`, the stamps inside a speaking collecting goal's scope (#3169); absent while no
   *  goal speaks. */
  goalCount?: number;
}

/** Distinct issued years present in the stamp list for the given filters (year
 *  filter itself is ignored), each with a count. Sorted ascending, null
 *  ("No year") last (#703). */
export async function listStampYearFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<StampListFilterOpts, "year" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId">
): Promise<StampYearFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts));
  const [groups, scopes] = await Promise.all([
    prisma.stamp.groupBy({
      by: ["issuedYear"],
      where,
      _count: { _all: true },
    }),
    speakingGoalScopes(collectionId, opts.goal?.goalId),
  ]);
  // The rows of each year inside a speaking goal's scope (#3169) — only while one speaks.
  const inGoals =
    scopes.length === 0
      ? null
      : new Map(
          (
            await prisma.stamp.groupBy({
              by: ["issuedYear"],
              where: { AND: [where, stampInGoalScopeWhere(scopes)] },
              _count: { _all: true },
            })
          ).map((g) => [g.issuedYear, g._count._all] as const)
        );
  return groups
    .map((g) => ({
      year: g.issuedYear,
      count: g._count._all,
      ...(inGoals ? { goalCount: inGoals.get(g.issuedYear) ?? 0 } : {}),
    }))
    .sort((a, b) => {
      // Oldest first (#703): the facet is a timeline of the collection, and a collector scanning it
      // for a period reads it the way the album is arranged. "No year" stays last either way — it is
      // not a point on that line.
      if (a.year === null) return 1;
      if (b.year === null) return -1;
      return a.year - b.year;
    });
}

/**
 * Rows per area for the area rail's counts (#843), each area's **own** stamps — the roll-up onto
 * parents is the client's (`rollUpAreaCounts`), which is where the subtree scope (#385) lives.
 *
 * `areaIds` is deliberately not an option: a facet is counted against every filter except its own
 * dimension, the mirror of {@link listStampYearFacets} dropping `year`. With no year selected the
 * two are `groupBy`s over one `where`, so an area's count is the sum of the years drawn under it.
 *
 * Counted over the **link** rows, not the stamps: a stamp may be filed in more than one area
 * (#675's `stampAreaLinks`), and each of those areas would show it, so each of those areas counts
 * it. The rail's numbers therefore need not add up to the size of the list, and should not — that
 * is the same stamp seen from two places, not two stamps.
 */
export async function listStampAreaFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<
    StampListFilterOpts,
    "areaIds" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId"
  >
): Promise<AreaFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const groups = await prisma.stampCollectionArea.groupBy({
    by: ["collectionAreaId"],
    where: { stamp: buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts)) },
    _count: { _all: true },
  });
  return groups.map((g) => ({ areaId: g.collectionAreaId, count: g._count._all }));
}

export async function listStampsPaginated(
  ownerId: string,
  collectionId: string,
  opts: StampListFilterOpts
): Promise<PaginatedStampsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = opts.pageSize ?? 50;
  const offset = opts.offset ?? 0;
  const dir = opts.sortDir ?? "asc";
  const sortBy = opts.sortBy ?? "issueDate";
  const [primaryCatalogByArea, baseCurrency, displayConditionId] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    getCollectionBaseCurrency(collectionId),
    resolveDisplayConditionId(collectionId, opts.displayConditionId),
  ]);
  // Null is the single (ADR-0020) — no resolution step, unlike the condition, because there is no
  // "first format" row to fall back to.
  const displayFormatId = opts.displayFormatId ?? null;

  const where = buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts));

  // The primary catalog number is the implicit secondary (tiebreaker) sort key everywhere (#181),
  // served by the denormalized `primaryCatalogSortKey` column (ADR-0014). Number-less rows sort
  // last (NULLS LAST); the date components keep their prior default null ordering.
  const tieBreak = { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } as const;

  // The `issueName` sort orders by the stamp's issue, which lives across the to-many
  // `issueMemberships` relation Prisma can't `orderBy`; resolve it in memory. The stored sort key
  // still supplies the tiebreaker, so no catalog-number re-parsing is needed.
  if (sortBy === "issueName") {
    const rows = await prisma.stamp.findMany({
      where,
      select: {
        id: true,
        name: true,
        primaryCatalogSortKey: true,
        issueMemberships: { select: { issue: { select: { name: true } } }, take: 1 },
      },
    });
    const s = dir === "desc" ? -1 : 1;
    const issueNameOf = (r: (typeof rows)[number]) => r.issueMemberships[0]?.issue.name ?? "";
    rows.sort((a, b) => {
      const primary = s * issueNameOf(a).localeCompare(issueNameOf(b));
      if (primary !== 0) return primary;
      // Tiebreaker: primary catalog number ascending, nulls last.
      const byCatalog = compareCatalogSortKeys(a.primaryCatalogSortKey, b.primaryCatalogSortKey);
      if (byCatalog !== 0) return byCatalog;
      const n = (a.name ?? "").localeCompare(b.name ?? "");
      if (n !== 0) return n;
      return a.id.localeCompare(b.id);
    });
    const pageRows = rows.slice(offset, offset + pageSize + 1);
    const hasMore = pageRows.length > pageSize;
    const finalIds = (hasMore ? pageRows.slice(0, pageSize) : pageRows).map((r) => r.id);
    const stamps = await prisma.stamp.findMany({
      where: { id: { in: finalIds } },
      select: STAMP_LIST_SELECT,
    });
    const idOrder = new Map(finalIds.map((id, i) => [id, i]));
    stamps.sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0));
    const items = await buildStampListItems(
      stamps,
      collectionId,
      primaryCatalogByArea,
      baseCurrency,
      displayConditionId,
      displayFormatId,
      opts.includeSpecialised ?? false
    );
    return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
  }

  const orderBy =
    sortBy === "name"
      ? [{ name: dir }, tieBreak, { id: "asc" as const }]
      : sortBy === "catalogNumber"
        ? [
            { primaryCatalogSortKey: { sort: dir, nulls: "last" } } as const,
            { name: "asc" as const },
            { id: "asc" as const },
          ]
        : [
            { issuedYear: dir },
            { issuedMonth: dir },
            { issuedDay: dir },
            tieBreak,
            { id: "asc" as const },
          ];

  const stamps = await prisma.stamp.findMany({
    where,
    orderBy,
    select: STAMP_LIST_SELECT,
    take: pageSize + 1,
    skip: offset,
  });
  const hasMore = stamps.length > pageSize;
  const items = await buildStampListItems(
    hasMore ? stamps.slice(0, pageSize) : stamps,
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    displayFormatId,
    opts.includeSpecialised ?? false
  );
  const nextCursor = hasMore ? String(offset + pageSize) : null;
  return { items, nextCursor };
}

/** How many stamps the Stamps list's filters match — the agent API's `list_stamps` total (#2445),
 *  through the list's own `where`, so the count and the rows under it cannot disagree. */
export async function countStamps(
  ownerId: string,
  collectionId: string,
  opts: StampListFilterOpts
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.stamp.count({ where: buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts)) });
}

/**
 * One stamp enriched exactly as the flat Stamps list enriches a row — same headline price, same
 * copy counts, same photos. The stamp detail screen (#518) reads through this rather than through
 * {@link getStamp} so the page and the row it was opened from cannot describe one stamp
 * differently. The `getItemListItem` precedent (#241).
 */
export async function getStampListItem(
  ownerId: string,
  stampId: string,
  opts?: {
    displayConditionId?: string | null;
    displayFormatId?: string | null;
    /** List the memberships' specialised checklists too (#1617). Off by default. */
    includeSpecialised?: boolean;
  }
): Promise<StampListItem> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const [primaryCatalogByArea, baseCurrency, displayConditionId, stamp] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    getCollectionBaseCurrency(collectionId),
    resolveDisplayConditionId(collectionId, opts?.displayConditionId),
    prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: STAMP_LIST_SELECT }),
  ]);
  const [item] = await buildStampListItems(
    [stamp],
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    opts?.displayFormatId ?? null,
    opts?.includeSpecialised ?? false
  );
  return item;
}

/** Where in the tree this stamp sits among the variants beside it (#630) — `1` of `5`, one-based,
 *  read in the very order the card lists a parent's children in. */
export interface StampSiblingPosition {
  index: number;
  total: number;
}

/** A stamp's place in the variant tree (#54): the base it hangs under, and the variants under it. */
export interface StampRelatives {
  parent: StampListItem | null;
  children: StampListItem[];
  /** This stamp's place among its siblings, or null when it hangs under no base stamp. */
  position: StampSiblingPosition | null;
  /**
   * The issue the Variants card writes against (#630): the stamp's **first** issue membership,
   * null when it belongs to none. Sibling order and issue membership are both per-issue facts
   * (`IssueMember.sortOrder`, #549), so a card that manages a tree has to settle on one issue —
   * the same first-membership rule the stamp edit dialog already edits checklists by. The card
   * *names* it rather than assuming it, so a stamp on two issues says which one is being changed.
   */
  treeIssueId: string | null;
  /**
   * Whether {@link children} are one **complete** sibling group of {@link treeIssueId} — the only
   * shape `reorderIssueMembers` accepts (#549). False when a variant belongs to some other issue
   * (or to none), where a drag here would send the server a partial group.
   */
  childrenOrderable: boolean;
}

/**
 * The parent and the direct children of a stamp, each enriched as a list row so the variant card
 * on the stamp detail screen (#518) reads like the issue tree it mirrors. One level in each
 * direction: the card manages *this* stamp's own level, and a whole subtree drawn on a detail page
 * is the issue screen's job (#519).
 *
 * Order is the tree's own, not the catalogue's: `IssueMember.sortOrder` within {@link
 * StampRelatives.treeIssueId} where the stamp is a member, then the denormalized catalog sort key
 * (ADR-0014) — the variant price grid's rule exactly (#618), so the two surfaces list one tree the
 * same way round and a drag here shows up there.
 */
export async function getStampRelatives(
  ownerId: string,
  stampId: string,
  opts?: {
    displayConditionId?: string | null;
    displayFormatId?: string | null;
    includeSpecialised?: boolean;
  }
): Promise<StampRelatives> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const self = await prisma.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: {
      parentId: true,
      // The first membership, on `toStampListItem`'s own rule — earliest issue, id to settle a
      // tie — so the issue this card writes against is the one the header's Issues card leads with.
      issueMemberships: {
        select: { issueId: true, issue: { select: { year: true } } },
      },
    },
  });
  const treeIssueId =
    [...self.issueMemberships].sort(
      (a, b) =>
        (a.issue.year ?? Infinity) - (b.issue.year ?? Infinity) ||
        a.issueId.localeCompare(b.issueId)
    )[0]?.issueId ?? null;

  const [primaryCatalogByArea, baseCurrency, displayConditionId, rows, memberOrder] =
    await Promise.all([
      buildEffectivePrimaryCatalogMap(collectionId),
      getCollectionBaseCurrency(collectionId),
      resolveDisplayConditionId(collectionId, opts?.displayConditionId),
      prisma.stamp.findMany({
        where: {
          collectionId,
          OR: [
            { parentId: stampId },
            ...(self.parentId ? [{ id: self.parentId }, { parentId: self.parentId }] : []),
          ],
        },
        orderBy: [{ primaryCatalogSortKey: { sort: "asc", nulls: "last" } }, { name: "asc" }],
        select: STAMP_LIST_SELECT,
      }),
      // Only the tree issue's positions are read: they are the order this card draws and the order
      // a drag from it writes back.
      treeIssueId
        ? prisma.issueMember.findMany({
            where: { issueId: treeIssueId },
            select: { stampId: true, sortOrder: true },
          })
        : Promise.resolve([]),
    ]);

  const items = await buildStampListItems(
    rows,
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    opts?.displayFormatId ?? null,
    opts?.includeSpecialised ?? false
  );
  const sortOrderByStamp = new Map(memberOrder.map((m) => [m.stampId, m.sortOrder]));
  /** The catalogue order the query returned, used as the tiebreak — and as the whole answer for a
   *  group the tree issue does not order. A stable sort keeps it under equal keys. */
  const catalogRank = new Map(items.map((i, rank) => [i.id, rank]));
  const inTreeOrder = (group: StampListItem[]): StampListItem[] =>
    [...group].sort((a, b) => {
      const sa = sortOrderByStamp.get(a.id);
      const sb = sortOrderByStamp.get(b.id);
      if (sa !== undefined && sb !== undefined && sa !== sb) return sa - sb;
      // A member always precedes a non-member: the manual order is the one the collector set.
      if ((sa === undefined) !== (sb === undefined)) return sa === undefined ? 1 : -1;
      return (catalogRank.get(a.id) ?? 0) - (catalogRank.get(b.id) ?? 0);
    });

  const children = inTreeOrder(items.filter((i) => i.parentId === stampId));
  const siblings = self.parentId
    ? inTreeOrder(items.filter((i) => i.parentId === self.parentId))
    : [];
  const selfIndex = siblings.findIndex((i) => i.id === stampId);

  return {
    parent: items.find((i) => i.id === self.parentId) ?? null,
    children,
    // The stamp is one of its parent's children, so it is in `siblings` by construction; the
    // guard is for a tree that changed under the read, not for an ordinary miss.
    position:
      self.parentId && selfIndex >= 0
        ? { index: selfIndex + 1, total: siblings.length }
        : null,
    treeIssueId,
    childrenOrderable:
      !!treeIssueId && children.length > 1 && children.every((c) => sortOrderByStamp.has(c.id)),
  };
}

// ── Stamp picker search (inventory item dialog, #104) ──────────────────────

/** One suggestion row for the inventory stamp/variant picker, carrying enough
 * identity to disambiguate a stamp: catalog labels, name, year, area, and the
 * issue it belongs to. A base stamp with variants is selectable as the
 * "unknown variant" (ADR-0007 §2); `isVariant` marks an identified variant. */
export interface StampSearchItem {
  stampId: string;
  parentId: string | null;
  isVariant: boolean;
  /** True for a base stamp that has variants — selecting it means the specific
   * variant is unknown (ADR-0007 §2). */
  hasVariants: boolean;
  name: string | null;
  issuedYear: number | null;
  areaId: string | null;
  areaName: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  /** Formatted catalog labels, e.g. ["Mi·PL 200"]. */
  catalogNumbers: string[];
  /** The stamp's subtype for display (#340), or null for a base stamp. */
  subtype: SubtypeLabel | null;
  /** The stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
}

/** How many stamps a picker search returns — exported for a screen that says when it is full. */
export const PICKER_LIMIT = 20;

/**
 * The substrings to recall stamps by from a picker query, matched against the stored catalog
 * `number` — which has to contain **all** of them.
 *
 * Digits are the sharpest handle and the common case, taken one **run** at a time: `"Mi PL 200"` →
 * `["200"]`, `"Mi PL BL30 B4"` → `["30", "4"]`. Per run rather than all the digits at once because a
 * number carrying two of them concatenates to something no stored value contains (`"304"` against a
 * filed `"BL30 B4"`), so the stamp was never recalled however it was typed (#435).
 *
 * A run keeps the letters written straight after it ({@link catalogNumberRuns}), which is what makes
 * a **variant** reachable: `"Fi PL 7cII"` → `["7cII"]` rather than `["7"]`. The candidate net is
 * capped, and a low bare digit run is shared by thousands of numbers in a real collection — so a net
 * woven on `"7"` alone comes back full of other stamps and the one asked for is never in it.
 * Matched case-insensitively, so a stamp filed as `7cii` answers to the `7cII` a collector types.
 *
 * A query with **no digits at all** would otherwise never reach the catalog branch, which loses
 * digit-free numbering — Michel's Roman local issues, e.g. `Mi·RU-BW IIIA`. For those the handle is
 * the query's last whitespace-separated token (`"Mi RU-BW IIIA"` → `"IIIA"`, `"IIIA"` → `"IIIA"`),
 * matched case-insensitively so a stamp filed as `IIIa` is still recalled. An ordinary word query
 * ("eagle") simply lands on this branch and matches no number — recall may over-match freely, since
 * the precision pass below is what decides.
 *
 * The whitespace split is what the vendor/prefix are shed by, so — unlike the numeric case — a
 * *fully concatenated* digit-free query ("MiRU-BWIIIA") is not recalled: there is no digit run to
 * cut on, and stripping a vendor abbreviation here would need the collection's vendors before the
 * query is built. Typing the parts apart, or the bare number, finds the stamp.
 */
function catalogRecallToken(text: string): { values: string[]; insensitive: boolean } | null {
  const runs = catalogNumberRuns(text);
  if (runs.length > 0) return { values: runs, insensitive: true };
  const last = text.trim().split(/\s+/).at(-1) ?? "";
  return last ? { values: [last], insensitive: true } : null;
}

/**
 * Search a collection's stamps for the inventory picker autocomplete (#104).
 *
 * The database query is a broad *recall* net — name / issue-name substring, a
 * catalog-number `contains` (see {@link catalogRecallToken}), and a copy `locationRef`
 * substring (#303) — and the JS pass is *precision*: a candidate survives only if the
 * query matches its name/issue text, one of its copies' location refs, or, via
 * {@link catalogKeyMatches}, its normalized catalog keys (vendor abbreviation + effective
 * area prefix + number). That normalization is what lets `Mi PL200`, `MiPL200`, and `200`
 * all resolve to the same stamp. Returns ≤20 rows, catalog matches first, then by newest
 * issue year.
 *
 * A stamp's **short number** (#1574) written as a search reads it — `#901`, or `st 901` — finds that
 * stamp too (#2004, {@link parseStampNoSearch}), *in addition to* whatever the text matches, and
 * leads the list: it names one stamp exactly. A bare `901` stays a catalogue number.
 */
export async function searchStampsForPicker(
  ownerId: string,
  collectionId: string,
  query: string,
  opts: {
    /** The catalogues a number is searched in (#2529) — the collector's shared choice, which the
     *  pickers send; absent is every one (the phone's search, #2004, sends none). */
    catalogScope?: string[];
  } = {}
): Promise<StampSearchItem[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const text = query.trim();
  if (!text) return [];
  const catalogToken = catalogRecallToken(text);
  const stampNo = parseStampNoSearch(text);
  // A typed vendor prefix wins over the ticked catalogues (#146), so it is resolved before the net
  // is cast — and only when there is a choice to win over.
  const scope = opts.catalogScope;
  const prefixVendorId = scope
    ? stripCatalogVendor(
        text,
        await prisma.catalogVendor.findMany({
          where: { collectionId },
          select: { id: true, abbreviation: true },
        })
      ).vendorId
    : null;

  const plainName = { contains: text, mode: "insensitive" };
  // A name is also matched folded (#3274): `lodz` finds *Łódź*, in the name or a translation.
  const folded = foldedSearchFilter(text);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const or: any[] = [
    ...nameSearchClauses(plainName, text),
    { issueMemberships: { some: { issue: { OR: nameSearchClauses(plainName, text) } } } },
  ];
  if (catalogToken) {
    or.push({
      catalogNumbers: {
        // Every run has to be inside the *same* stored number, so they are ANDed on one `some` —
        // a number in a catalogue the search reads (#2529).
        some: {
          ...catalogVendorWhere(prefixVendorId, scope),
          AND: catalogToken.values.map((value) => ({
            number: catalogToken.insensitive
              ? { contains: value, mode: "insensitive" }
              : { contains: value },
          })),
        },
      },
    });
  }
  // A stamp is also reachable by where one of its copies is filed (#303), so the shelf
  // reference on a piece in hand finds the stamp it belongs to.
  const locationRefWhere = { locationRef: { contains: text, mode: "insensitive" as const } };
  or.push({ items: { some: locationRefWhere } });

  const candidateSelect = {
    id: true,
    stampNo: true,
    parentId: true,
    name: true,
    issuedYear: true,
    catalogNumbers: { select: { catalogVendorId: true, number: true } },
    stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
    issueMemberships: {
      select: {
        issueId: true,
        issue: {
          select: {
            name: true,
            year: true,
            // A translation of the issue whose folded name matches (#3274).
            translations: {
              where: folded ? { searchName: folded } : { issueId: { in: [] } },
              select: { language: true },
              take: 1,
            },
          },
        },
      },
      take: 1,
    },
    variants: { select: VARIANT_FLAG_SELECT },
    // The candidate's own subtype, for the result row's chip (#340) — `variants` above carries
    // the children's, which answers a different question (is this an umbrella?).
    subtype: { select: { name: true, isDefault: true } },
    issueFormatId: true,
    // Pre-filtered to the matching copies only, so its presence *is* the location hit.
    items: { where: locationRefWhere, select: { id: true }, take: 1 },
    // Likewise a translation whose folded name matches (#3274) — the name hit in another language.
    translations: { where: folded ? { searchName: folded } : { stampId: { in: [] } }, select: { language: true }, take: 1 },
  } as const;

  const [recalled, numbered, vendors, areaRows, issuePrefixes] = await Promise.all([
    prisma.stamp.findMany({
      where: { collectionId, OR: or },
      select: candidateSelect,
      // Cap recall generously; precision + ranking narrow to PICKER_LIMIT below.
      take: 200,
    }),
    // The stamp the short number names (#2004), read on its own rather than added to the net
    // above: `#901` also recalls every catalogue number containing 901, and the capped net could
    // come back full without the one stamp the number names.
    stampNo !== null
      ? prisma.stamp.findUnique({
          where: { collectionId_stampNo: { collectionId, stampNo } },
          select: candidateSelect,
        })
      : Promise.resolve(null),
    prisma.catalogVendor.findMany({
      where: { collectionId },
      select: { id: true, abbreviation: true },
    }),
    prisma.collectionArea.findMany({
      where: { collectionId },
      select: {
        id: true,
        name: true,
        parentId: true,
        catalogPrefix: true,
        catalogPrefixJoined: true,
        collectionAreaVendors: { select: { catalogVendorId: true, areaPrefix: true, prefixJoined: true } },
      },
    }),
    // Per-issue prefix overrides (#377) — part of the picker's *match key*, not only its labels, so
    // a stamp under a sub-catalog is found by the number the collector actually reads on it.
    loadIssuePrefixMap(collectionId),
  ]);

  const candidates =
    numbered && !recalled.some((s) => s.id === numbered.id) ? [numbered, ...recalled] : recalled;

  const vendorAbbr = new Map(vendors.map((v) => [v.id, v.abbreviation]));
  const areaNames = new Map(areaRows.map((a) => [a.id, a.name]));
  const areaNodes = buildAreaPrefixNodes(areaRows);

  interface Scored {
    item: StampSearchItem;
    exactNumber: boolean;
    exactCatalog: boolean;
  }
  const scored: Scored[] = [];

  for (const s of candidates) {
    const primaryLink = s.stampAreaLinks.find((l) => l.isPrimary) ?? s.stampAreaLinks[0];
    const areaId = primaryLink?.collectionAreaId ?? null;

    const membershipIssueId = s.issueMemberships[0]?.issueId ?? null;
    const labels: string[] = [];
    const keys: string[] = [];
    for (const cn of s.catalogNumbers) {
      const abbr = vendorAbbr.get(cn.catalogVendorId) ?? "";
      const prefix = effectivePrefixFor(
        areaId,
        cn.catalogVendorId,
        areaNodes,
        membershipIssueId,
        issuePrefixes
      );
      labels.push(formatCatalogNumber(abbr, prefix?.prefix, cn.number, prefix?.joined ?? false));
      // Every number is drawn; only one in a catalogue the search reads can match (#2529).
      if (catalogVendorSearched(cn.catalogVendorId, prefixVendorId, scope)) {
        keys.push(catalogMatchKey(abbr, prefix?.prefix, cn.number));
      }
    }

    const membership = s.issueMemberships[0];
    const lower = text.toLowerCase();
    const nameHit =
      (!!s.name && (s.name.toLowerCase().includes(lower) || foldedSearchMatches(s.name, text))) ||
      s.translations.length > 0;
    const issueName = membership?.issue.name ?? null;
    const issueHit =
      (!!issueName && (issueName.toLowerCase().includes(lower) || foldedSearchMatches(issueName, text))) ||
      (membership?.issue.translations.length ?? 0) > 0;
    const catalogHit = catalogKeyMatches(text, keys);
    const locationHit = s.items.length > 0;
    const numberHit = stampNo !== null && s.stampNo === stampNo;

    if (!nameHit && !issueHit && !catalogHit && !locationHit && !numberHit) continue;

    scored.push({
      // The stamp's own number names exactly one stamp; a catalog-number match is the next most
      // specific intent. Both rank ahead of the rest.
      exactNumber: numberHit,
      exactCatalog: catalogHit,
      item: {
        stampId: s.id,
        parentId: s.parentId,
        isVariant: s.parentId !== null,
        hasVariants: isUnknownVariantStamp(s),
        name: s.name,
        issuedYear: s.issuedYear,
        areaId,
        areaName: areaId ? (areaNames.get(areaId) ?? null) : null,
        issueId: membership?.issueId ?? null,
        issueName,
        issueYear: membership?.issue.year ?? null,
        catalogNumbers: labels,
        subtype: subtypeLabel(s),
        issueFormatId: s.issueFormatId,
      },
    });
  }

  scored.sort((a, b) => {
    if (a.exactNumber !== b.exactNumber) return a.exactNumber ? -1 : 1;
    if (a.exactCatalog !== b.exactCatalog) return a.exactCatalog ? -1 : 1;
    return (b.item.issueYear ?? 0) - (a.item.issueYear ?? 0);
  });

  return scored.slice(0, PICKER_LIMIT).map((x) => x.item);
}

// ── Mutations ──────────────────────────────────────────────────────────────

export interface CatalogPriceInput {
  catalogEditionId: string;
  conditionId: string;
  certificateStatusId: string | null;
  /** Physical format; null or absent = single, so a caller that predates formats stays valid.
   *  An explicit row here always wins over a value derived from a multiplier. */
  formatId?: string | null;
  /** The amount, or — with {@link mark} set — null (#1615). */
  price: string | null;
  /** The catalogue gives no price here: the cell is recorded as a mark rather than left empty. */
  mark?: CatalogPriceMark | null;
  currency: string;
}

/** Whether the stamp hangs under a parent — the only kind *on Colnect as its parent item* means
 *  anything on (#3053). */
async function hasParent(tx: DbTransaction, stampId: string): Promise<boolean> {
  const row = await tx.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { parentId: true } });
  return row.parentId !== null;
}

/**
 * Flag — or unflag — **every variant** of one umbrella as *on Colnect as its parent item* at once
 * (#3053, the owner's decision of 2026-12-12): the catalogue splits the stamp where Colnect has only
 * the one item. The direct children of `umbrellaId` that act as variants are written; a deeper
 * variant is flagged on its own parent, and a child that is no variant (a plate flaw, a forgery) is
 * left alone — it is not this stamp on Colnect. Answers how many were written.
 */
export async function setVariantsColnectAsParent(
  ownerId: string,
  umbrellaId: string,
  value: boolean
): Promise<{ updated: number }> {
  const collectionId = await resolveStampCollection(umbrellaId);
  await assertCollectionOwner(ownerId, collectionId);
  const umbrella = await prisma.stamp.findUniqueOrThrow({
    where: { id: umbrellaId },
    select: { variants: { select: { id: true, ...VARIANT_FLAG_SELECT } } },
  });
  const ids = umbrella.variants.filter((v) => childIsVariant(v)).map((v) => v.id);
  if (ids.length === 0) return { updated: 0 };
  const result = await prisma.stamp.updateMany({
    where: { id: { in: ids }, collectionId },
    data: { colnectAsParent: value },
  });
  return { updated: result.count };
}

/**
 * Flag (or unflag) one stamp as listed on Colnect **as its parent item** (#3053), from the offer's
 * Items window (#3058) — the per-stamp half of the bulk toggle above. Refused on a stamp with no
 * parent: it has nothing to be listed as.
 */
export async function setStampColnectAsParent(ownerId: string, stampId: string, value: boolean): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { parentId: true } });
  if (value && stamp.parentId === null) {
    throw new Error("This stamp has no parent to be listed on Colnect as.");
  }
  await prisma.stamp.update({ where: { id: stampId }, data: { colnectAsParent: value } });
}


export async function updateStampWithCatalog(
  ownerId: string,
  stampId: string,
  data: {
    name?: string | null;
    issuedDay?: number | null;
    issuedMonth?: number | null;
    issuedYear?: number | null;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    catalogPrices?: CatalogPriceInput[];
    // Colnect item-ID (#247). `undefined` leaves the stored value untouched (callers whose
    // form doesn't render the field); a string sets it; `null`/"" clears it.
    colnectId?: string | null;
    /** Per-language `name` overrides (#296), keyed by ISO 639-1 code then field key. Omitted
     * (undefined) by callers whose form doesn't render them, leaving every row untouched. */
    translations?: TranslationValueMap;
    /** Which checklists of {@link checklistIssueId} the stamp should be on afterwards (#531).
     *  `undefined` leaves every membership untouched — callers whose form does not render the
     *  field. Requires `checklistIssueId`: a checklist edit is always about one issue's goals. */
    checklistIds?: string[];
    /** The issue whose checklists {@link checklistIds} names. */
    checklistIssueId?: string | null;
    /** Whether the form offered the issue's specialised checklists (#1617). Without them, the
     *  stamp's places on those are left as they are — the form could not see them. */
    checklistsIncludeSpecialised?: boolean;
    // Child-only subtype classification (ADR-0010). `undefined` leaves the current
    // value untouched; for a child, `subtypeId: null` falls back to the collection
    // default. Top-level stamps are always forced back to null on both fields.
    subtypeId?: string | null;
    actsAsVariantOverride?: boolean | null;
    /** Whether the stamp, as an umbrella, can also be the main type (#2873). `undefined` leaves it
     *  untouched — callers whose form does not render it. */
    canBeMainType?: boolean;
    /** On Colnect as its parent item (#3053). `undefined` leaves it untouched — callers whose form
     *  does not render it. Stored as given on a child; a top-level stamp is always off. */
    colnectAsParent?: boolean;
    /** What becomes of the parent's own catalogue prices when this edit makes the stamp its first
     *  variant (#1573) — see {@link settleUmbrellaPrices}. Omitted, they are kept, as before. */
    umbrellaPrices?: UmbrellaPricesPolicy;
  } & StampAttributeInput
): Promise<{ umbrellas: UmbrellaWithOwnPrices[] }> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  await assertIssueFormatInCollection(collectionId, data.issueFormatId);
  // The parent this edit made an umbrella while it carried prices of its own, as the policy left
  // them (#1573) — told to a caller with no dialog to ask in, as `addVariantRangeToStamp` tells it.
  let umbrellas: UmbrellaWithOwnPrices[] = [];
  await prisma.$transaction(async (tx) => {
    const managesSubtype =
      data.subtypeId !== undefined || data.actsAsVariantOverride !== undefined;
    const subtypeData: { subtypeId?: string | null; actsAsVariantOverride?: boolean | null } = {};
    if (managesSubtype) {
      const current = await tx.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { parentId: true, subtypeId: true, actsAsVariantOverride: true },
      });
      if (current.parentId === null) {
        // Top-level stamps are never classified.
        subtypeData.subtypeId = null;
        subtypeData.actsAsVariantOverride = null;
      } else {
        if (data.subtypeId !== undefined) {
          let sid = data.subtypeId;
          if (sid) {
            const sub = await tx.stampSubtype.findFirst({
              where: { id: sid, collectionId },
              select: { id: true },
            });
            if (!sub) throw new Error("Subtype not found in this collection.");
          } else {
            const def = await tx.stampSubtype.findFirst({
              where: { collectionId, isDefault: true },
              select: { id: true },
            });
            sid = def?.id ?? null;
          }
          subtypeData.subtypeId = sid;
        }
        if (data.actsAsVariantOverride !== undefined) {
          subtypeData.actsAsVariantOverride = data.actsAsVariantOverride;
        }
        // A child that becomes a variant by this edit may make its parent an umbrella, whose own
        // prices would then override the value rolled up from its variants (#1573).
        const wasVariant = await wouldActAsVariant(tx, current.subtypeId, current.actsAsVariantOverride);
        const isVariant = await wouldActAsVariant(
          tx,
          subtypeData.subtypeId !== undefined ? subtypeData.subtypeId : current.subtypeId,
          subtypeData.actsAsVariantOverride !== undefined
            ? subtypeData.actsAsVariantOverride
            : current.actsAsVariantOverride
        );
        if (!wasVariant && isVariant) {
          umbrellas = await settleUmbrellaPrices(tx, collectionId, [current.parentId], data.umbrellaPrices ?? "keep");
        }
      }
    }
    await tx.stamp.update({
      where: { id: stampId },
      data: {
        name: data.name ?? null,
        issuedDay: data.issuedDay ?? null,
        issuedMonth: data.issuedMonth ?? null,
        issuedYear: data.issuedYear ?? null,
        // Omit when undefined so callers that don't manage the field leave it untouched;
        // a blank string clears it to null.
        ...(data.colnectId !== undefined ? { colnectId: data.colnectId || null } : {}),
        // Turning it on or off changes no copy (#2873; the owner, 2026-12-07): the copies already
        // filed under the umbrella keep what they say, which for every one of them is *unsettled*.
        ...(data.canBeMainType !== undefined ? { canBeMainType: data.canBeMainType } : {}),
        // Set by hand per variant (#3053, the owner's decision of 2026-12-12); never inferred.
        ...(data.colnectAsParent !== undefined
          ? { colnectAsParent: data.colnectAsParent && (await hasParent(tx, stampId)) }
          : {}),
        // The six catalogue attributes (#736) and the issue format (#2439), on the same rule: a key
        // absent from `data` is a field the caller's form did not render, and its stored value is
        // not touched.
        ...pickStampAttributeWrites(data),
        // What the size was measured with (#1443) — recorded, kept or cleared with the size.
        ...(await stampSizeProfileWrite(tx, collectionId, stampId, data)),
        ...subtypeData,
      },
    });
    // A stamp that starts or stops acting as a variant joins or splits variant trees, which moves
    // the counts of any copy whose candidate set spans them (#1651).
    if (managesSubtype) await refreshCandidateCopiesTx(tx, collectionId);
    await syncStampTranslations(tx, stampId, data.translations);
    if (data.checklistIds !== undefined && data.checklistIssueId) {
      await putStampOnChecklists(
        tx,
        collectionId,
        data.checklistIssueId,
        stampId,
        data.checklistIds,
        data.checklistsIncludeSpecialised ?? false
      );
    }
    await tx.stampCatalogNumber.deleteMany({ where: { stampId } });
    if (data.catalogNumbers.length > 0) {
      await tx.stampCatalogNumber.createMany({
        data: data.catalogNumbers.map((cn) => ({
          stampId,
          catalogVendorId: cn.catalogVendorId,
          number: cn.number,
        })),
        skipDuplicates: true,
      });
    }
    if (data.catalogPrices !== undefined) {
      await tx.stampCatalogPrice.deleteMany({ where: { stampId } });
      if (data.catalogPrices.length > 0) {
        await tx.stampCatalogPrice.createMany({
          data: data.catalogPrices.map((cp) => ({
            stampId,
            catalogEditionId: cp.catalogEditionId,
            conditionId: cp.conditionId,
            certificateStatusId: cp.certificateStatusId,
            formatId: cp.formatId ?? null,
            price: cp.mark ? null : cp.price,
            mark: cp.mark ?? null,
            currency: cp.currency,
          })),
          skipDuplicates: true,
        });
      }
    }
  });
  // Catalog numbers may have changed → refresh the denormalized sort key (#181).
  await recomputeStampSortKeys(collectionId, [stampId]);
  return { umbrellas };
}

/** Whether a stamp is an umbrella, and whether it can also be the main type (#2873) — what the stamp
 *  form needs to offer the option, which only an umbrella has. */
export async function getStampMainTypeOption(
  ownerId: string,
  stampId: string
): Promise<{ isUmbrella: boolean; canBeMainType: boolean }> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await prisma.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: { canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } },
  });
  return { isUmbrella: isUnknownVariantStamp(stamp), canBeMainType: stamp.canBeMainType };
}

/** A recorded cell as an input shows it: the amount at 2 dp, or a mark as it is typed (`-`, `?`). */
export function priceCellInput(row: { price: Prisma.Decimal | null; mark: string | null }): string {
  const mark = catalogPriceMarkOf(row.mark);
  if (mark) return catalogPriceMarkInput(mark);
  return row.price === null ? "" : row.price.toFixed(2);
}

/** The two columns a write sets for a figure or a mark — always both, so a cell turned from one into
 *  the other never trips the price-or-mark CHECK (#1615). */
export function priceCellWrite(value: number | CatalogPriceMark): {
  price: string | null;
  mark: CatalogPriceMark | null;
} {
  return typeof value === "number"
    ? { price: roundAmount(value), mark: null }
    : { price: null, mark: value };
}

/** One already-recorded catalog price shown for reference in the quick editor, so the user
 * can price a new (condition × certificate × edition) consistently with what's on file. */
export interface QuickCatalogPriceReference {
  /** The catalogue this price is in, so the dialog can offer to copy it onto that catalogue's
   * latest edition (#3068). */
  catalogNameId: string;
  catalogLabel: string;
  editionYear: number;
  conditionAbbreviation: string;
  certificateStatusName: string | null;
  /** Abbreviation of the format this price is for (#343), or null for the single. */
  formatAbbreviation: string | null;
  /** The amount as a 2-dp string, or a mark's typed form (`-`, `?`) when {@link mark} is set. */
  price: string;
  /** The catalogue gives no price here (#1615). */
  mark: CatalogPriceMark | null;
  currency: string;
  /** True for the exact target the field writes to (primary catalog's latest edition ×
   * this condition × this certificate, at the **single**) — the value the amount field prefills
   * from. Never a format row: the quick editor does not write those. */
  isTarget: boolean;
  /** Filed under the same condition × certificate as the dialog's subject, at the single — the only
   * rows whose figure can be copied into one of its inputs, which write exactly those axes (#3068). */
  sameAxes: boolean;
  /** On an older edition than the newest of its catalogue in the collection (#3070) — marked
   *  *Older-edition price*, as the stamps list marks a stamp's. */
  olderEdition: boolean;
}

/** One catalog the quick-price editor can write to: the latest edition of a catalog active
 * on the stamp's primary area (plus the effective primary catalog), the currency the value
 * lands in, and the amount already recorded there for this condition × certificate so the
 * field can prefill. `isPrimary` marks the stamp's effective primary catalog (#170). */
export interface QuickCatalogTarget {
  catalogNameId: string;
  catalogLabel: string;
  vendorAbbreviation: string;
  editionYear: number;
  currency: string;
  amount: string | null;
  isPrimary: boolean;
  /** An **explicit** price already recorded on this edition for the format the caller is showing,
   * when that format is not the single. It is what the copy on screen is actually worth, and it is
   * also the one case where nothing this dialog writes changes that figure: an explicit format row
   * outranks the derivation (`pickFormatCatalogPrice`), and only the stamp's Prices tab can edit it.
   * Null when there is none — the format's value then derives from the single being typed here. */
  formatAmount: string | null;
  /** The newest price on file in this catalogue for the same condition × certificate at the single,
   * on an **earlier** edition than the one the field writes (#3068) — what the dialog's table shows
   * beside the input, so last year's figure is read on the row it is typed against. Null when none. */
  previousEdition: {
    editionYear: number;
    price: string;
    mark: CatalogPriceMark | null;
    currency: string;
  } | null;
}

/** Context for the quick catalog-price editor: every catalog the value can land in (one row
 * per vendor active on the stamp's area, primary flagged), and read-only context (area + any
 * other recorded prices) so the user can price confidently without leaving the dialog
 * (#147, #170). */
export interface QuickCatalogPriceContext {
  /** Catalogs the editor exposes an input for, primary first. Empty when the stamp's area
   * has no catalog with an edition yet. */
  catalogs: QuickCatalogTarget[];
  /** Area whose effective primary catalog the value resolves through, for orientation. */
  areaName: string | null;
  /** Every recorded price for this stamp across editions/conditions/certificates, newest
   * edition first, for reference. Empty when nothing is on file yet. */
  otherPrices: QuickCatalogPriceReference[];
  /**
   * The format the caller is *showing*, when it is not the single — read-only orientation, never a
   * write target (#343).
   *
   * The quick editor always writes the single's row, because that is what a catalogue quotes: a
   * multiple's value is the single's price times this multiplier, which is exactly how a copy in
   * that format is valued when it has no explicit row of its own. So the dialog can say what the
   * figure being typed means for the copy on screen without pretending to price it.
   *
   * `factor` is null when no factor row applies — nothing derives there, and a copy in that format
   * stays unpriced until either a factor or an explicit price exists.
   */
  displayFormat: { formatId: string; abbreviation: string; factor: number | null } | null;
  /**
   * True when the stamp has variants of its own — an umbrella (ADR-0010 §3), whose value is the
   * lowest of theirs (#238). The rule is `isUnknownVariantStamp`, the one the variant price grid
   * locks a row on (#627), so a surface that asks here and a grid opened afterwards agree about
   * which stamp is an umbrella. Scan-tile identification reads it to offer that grid in place of
   * one figure for the umbrella itself (#1317).
   */
  isUmbrella: boolean;
}

/** Resolve the catalogs the quick-price editor can write to for a stamp: every catalog **effective**
 * on the stamp's primary area (#675 — its own books, or the nearest ancestor's where it attaches
 * none), unioned with the area's effective primary catalog, keeping only
 * catalogs that have at least one edition (a price needs an edition to land on). Latest edition
 * per catalog, primary first, then by vendor/catalog name. Throws if the stamp isn't linked to
 * an area. Returns the internal target shape (with `editionId` for price matching); the public
 * `QuickCatalogTarget` drops `editionId` and adds the recorded `amount`. */
async function resolveAreaCatalogTargets(
  collectionId: string,
  stampId: string
): Promise<
  Array<{
    catalogNameId: string;
    catalogLabel: string;
    vendorAbbreviation: string;
    editionId: string;
    editionYear: number;
    currency: string;
    isPrimary: boolean;
  }>
> {
  const stamp = await prisma.stamp.findUnique({
    where: { id: stampId },
    select: { stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } } },
  });
  const link = stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  const areaId = link?.collectionAreaId ?? null;
  if (!areaId) {
    throw new Error("This stamp isn't linked to an area, so it has no catalog.");
  }
  const [primaryByArea, booksByArea] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    buildEffectiveAreaCatalogMap(collectionId),
  ]);
  const primaryCatalogNameId = primaryByArea.get(areaId) ?? null;
  const candidateIds = new Set<string>(booksByArea.get(areaId) ?? []);
  if (primaryCatalogNameId) candidateIds.add(primaryCatalogNameId);
  if (candidateIds.size === 0) return [];

  const catalogs = await prisma.catalogName.findMany({
    where: { id: { in: [...candidateIds] } },
    select: {
      id: true,
      name: true,
      currency: true,
      vendor: { select: { abbreviation: true } },
      catalogEditions: { select: { id: true, year: true }, orderBy: { year: "desc" }, take: 1 },
    },
  });

  return catalogs
    .flatMap((c) => {
      const edition = c.catalogEditions[0];
      if (!edition) return [];
      return [
        {
          catalogNameId: c.id,
          catalogLabel: c.name,
          vendorAbbreviation: c.vendor.abbreviation,
          editionId: edition.id,
          editionYear: edition.year,
          currency: c.currency,
          isPrimary: c.id === primaryCatalogNameId,
        },
      ];
    })
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return (
        a.vendorAbbreviation.localeCompare(b.vendorAbbreviation) ||
        a.catalogLabel.localeCompare(b.catalogLabel)
      );
    });
}

export async function getQuickCatalogPriceContext(
  ownerId: string,
  stampId: string,
  conditionId: string,
  certificateStatusId: string | null,
  /**
   * The format the caller is *showing* (#343) — a list's format switcher, or a copy's own format.
   * It never moves the row being read: the quick editor prices the **single**, and this only
   * decides what the dialog can say the typed figure works out at for the copy on screen. Null when
   * the caller is showing singles, which is most of them.
   */
  displayFormatId: string | null = null
): Promise<QuickCatalogPriceContext> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const certId = certificateStatusId ?? null;
  const [targets, latestYearByName] = await Promise.all([
    resolveAreaCatalogTargets(collectionId, stampId),
    getLatestEditionYearByName(collectionId),
  ]);

  const prices = await prisma.stampCatalogPrice.findMany({
    where: { stampId },
    select: {
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      price: true,
      mark: true,
      currency: true,
      condition: { select: { abbreviation: true } },
      certificateStatus: { select: { name: true } },
      format: { select: { abbreviation: true } },
      catalogEdition: {
        select: { year: true, catalogNameId: true, catalogName: { select: { name: true } } },
      },
    },
    orderBy: { catalogEdition: { year: "desc" } },
  });

  // The row every input reads from and writes to: the **single**, always. Not the format the caller
  // happens to be showing — a catalogue quotes singles, and a multiple's value is that figure times
  // the format's factor, so writing the shown format's row here would file a single's quotation as
  // the multiple's own price and stop the factor from ever applying. A price that genuinely deviates
  // from the derivation is an explicit row, entered on the stamp's Prices tab, which is the only
  // place with the grid to see what it is deviating from.
  const amountFor = (editionId: string, formatId: string | null) => {
    const existing = prices.find(
      (p) =>
        p.catalogEditionId === editionId &&
        p.conditionId === conditionId &&
        p.certificateStatusId === certId &&
        p.formatId === formatId
    );
    return existing ? priceCellInput(existing) : null;
  };
  const targetEditionIds = new Set(targets.map((t) => t.editionId));
  // `prices` is newest edition first, so the first match is the latest earlier edition.
  const previousEditionFor = (catalogNameId: string, editionId: string, editionYear: number) => {
    const p = prices.find(
      (r) =>
        r.catalogEdition.catalogNameId === catalogNameId &&
        r.catalogEditionId !== editionId &&
        r.catalogEdition.year < editionYear &&
        r.conditionId === conditionId &&
        r.certificateStatusId === certId &&
        r.formatId === null
    );
    return p
      ? {
          editionYear: p.catalogEdition.year,
          price: priceCellInput(p),
          mark: catalogPriceMarkOf(p.mark),
          currency: p.currency,
        }
      : null;
  };

  const areaName = await resolvePrimaryAreaName(stampId);
  const variantFlags = await prisma.stamp.findUnique({
    where: { id: stampId },
    select: { variants: { select: VARIANT_FLAG_SELECT } },
  });

  return {
    isUmbrella: variantFlags ? isUnknownVariantStamp(variantFlags) : false,
    catalogs: targets.map((t) => ({
      catalogNameId: t.catalogNameId,
      catalogLabel: t.catalogLabel,
      vendorAbbreviation: t.vendorAbbreviation,
      editionYear: t.editionYear,
      currency: t.currency,
      amount: amountFor(t.editionId, null),
      isPrimary: t.isPrimary,
      formatAmount: displayFormatId ? amountFor(t.editionId, displayFormatId) : null,
      previousEdition: previousEditionFor(t.catalogNameId, t.editionId, t.editionYear),
    })),
    areaName,
    otherPrices: prices.map((p) => ({
      catalogNameId: p.catalogEdition.catalogNameId,
      catalogLabel: p.catalogEdition.catalogName.name,
      editionYear: p.catalogEdition.year,
      conditionAbbreviation: p.condition.abbreviation,
      certificateStatusName: p.certificateStatus?.name ?? null,
      formatAbbreviation: p.format?.abbreviation ?? null,
      price: priceCellInput(p),
      mark: catalogPriceMarkOf(p.mark),
      currency: p.currency,
      // A recorded price is a "target" (the value an input prefills from) when it sits on one
      // of the editable editions for this condition × certificate, at the single.
      isTarget:
        targetEditionIds.has(p.catalogEditionId) &&
        p.conditionId === conditionId &&
        p.certificateStatusId === certId &&
        p.formatId === null,
      sameAxes: p.conditionId === conditionId && p.certificateStatusId === certId && p.formatId === null,
      olderEdition:
        (latestYearByName.get(p.catalogEdition.catalogNameId) ?? p.catalogEdition.year) > p.catalogEdition.year,
    })),
    displayFormat: await resolveDisplayFormat(collectionId, stampId, conditionId, displayFormatId),
  };
}

/** The shown format's name and the multiplier that derives its value from the single's, for the
 * read-only line the quick editor draws (#343). Null for the single, and for a format id that is
 * not this collection's — the dialog then simply says nothing about formats. */
async function resolveDisplayFormat(
  collectionId: string,
  stampId: string,
  conditionId: string,
  displayFormatId: string | null
): Promise<QuickCatalogPriceContext["displayFormat"]> {
  if (!displayFormatId) return null;
  const format = await prisma.stampFormat.findFirst({
    where: { id: displayFormatId, collectionId },
    select: { id: true, abbreviation: true },
  });
  if (!format) return null;
  const [stamp, lookup] = await Promise.all([
    prisma.stamp.findUnique({
      where: { id: stampId },
      select: {
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: { select: { issueId: true }, take: 1 },
      },
    }),
    makeFormatFactorLookup(collectionId),
  ]);
  // The **primary** area link, the one `areaPathIds` resolves a factor against everywhere else.
  const link = stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  return {
    formatId: format.id,
    abbreviation: format.abbreviation,
    factor: lookup(
      format.id,
      link?.collectionAreaId ?? null,
      stamp?.issueMemberships[0]?.issueId ?? null,
      conditionId
    ),
  };
}

/** Name of the stamp's primary (or first) area, for read-only orientation in the quick
 * catalog-price editor. Null when the stamp isn't linked to any area. */
async function resolvePrimaryAreaName(stampId: string): Promise<string | null> {
  const stamp = await prisma.stamp.findUnique({
    where: { id: stampId },
    select: {
      stampAreaLinks: {
        select: { isPrimary: true, collectionArea: { select: { name: true } } },
      },
    },
  });
  const link =
    stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  return link?.collectionArea.name ?? null;
}

/** One subject of the bulk quick-price grid (#720): the key a catalog value is recorded against,
 *  minus the catalog itself. The same key {@link getQuickCatalogPriceContext} answers for one row. */
export interface BulkQuickPriceSubject {
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
}

/** One **column** of that grid: a catalog somewhere in the subjects' areas, at its latest edition —
 *  which is the edition {@link quickSetCatalogPrices} writes to, so the figure read back and the
 *  figure written are the same row. */
export interface BulkQuickPriceCatalog {
  catalogNameId: string;
  catalogLabel: string;
  vendorAbbreviation: string;
  /** The edition the column's values land on — the catalogue's latest. */
  editionId: string;
  editionYear: number;
  currency: string;
}

/** One **row**: the subject as asked for, the catalogs that actually apply to its stamp, and what is
 *  on file for it at the single. */
export interface BulkQuickPriceRow {
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
  /** The columns this row has an input in — the catalogs effective on its stamp's own area. A
   *  column outside it is not a catalog this value could be recorded in, so the cell is not an
   *  input at all. */
  catalogNameIds: string[];
  /** The effective primary catalog of that area, where it is one of the above — the field the
   *  per-row dialog focuses first, and the one the closing checks read. */
  primaryCatalogNameId: string | null;
  /** The single's recorded amount per catalog (2-dp strings), for the catalogs that have one. */
  amounts: Record<string, string>;
  /** The area those catalogs came from, for orientation on a grid spanning several. */
  areaName: string | null;
  /** What else is on file beside the row's primary field (#3213) — only where the read was asked
   *  for it (`onFile`). */
  onFile?: BulkValuesOnFile;
}

/**
 * What is on file for one row **beside the figure its primary field holds** (#3213): the summary of
 * the one-row read's reference panel (`otherPrices`, `previousEdition`) that a row of many has room
 * for. The list itself stays the one-row read's.
 */
export interface BulkValuesOnFile {
  /** `QuickCatalogTarget.previousEdition` for the row's primary catalogue: its newest earlier
   *  edition's price on the same condition × certificate, at the single. */
  previousEdition: QuickCatalogTarget["previousEdition"];
  /** How many recorded prices the stamp has — any catalogue, edition, condition, certificate and
   *  format — without the one the primary field itself holds: what *All values on file* lists. */
  count: number;
}

/**
 * The quick catalog-price editor's context for **many** subjects at once (#720) — the offer-wide
 * grid's read, where {@link getQuickCatalogPriceContext} is the per-row dialog's.
 *
 * It is the bulk shape of that read and not a second rule: the same catalogs (every book effective
 * on the stamp's own area, #675, unioned with the area's effective primary), the same latest
 * edition per catalog, and the same single-only row — a catalogue quotes singles, and the grid
 * writes through `quickSetCatalogPrices` exactly as the one-row dialog does.
 *
 * The two things it does *not* carry are the one-row dialog's reference panels — every other
 * recorded price, and the shown format's derivation. A grid of thirty rows has no room for either,
 * and both are one click away on the row's own `+ CV`. With `onFile` it carries the **summary** of
 * the first (#3213) — the primary catalogue's previous edition and how many values are on file —
 * for a caller that shows a line of it per row and reads the list itself when it is opened.
 *
 * Columns are the **union** across the rows, because a komplet spans areas and a column per row's
 * area would be a grid nobody could scan; a row simply has no input under a catalog its own area
 * does not carry. They are ordered primary-first — a catalog primary for *some* row's area — then
 * by vendor and name, the per-row dialog's own order.
 */
export async function getBulkQuickCatalogPriceContext(
  ownerId: string,
  subjects: BulkQuickPriceSubject[],
  options: { onFile?: boolean } = {}
): Promise<{ catalogs: BulkQuickPriceCatalog[]; rows: BulkQuickPriceRow[] }> {
  if (subjects.length === 0) return { catalogs: [], rows: [] };
  const stampIds = [...new Set(subjects.map((s) => s.stampId))];

  const stamps = await prisma.stamp.findMany({
    where: { id: { in: stampIds } },
    select: {
      id: true,
      collectionId: true,
      stampAreaLinks: {
        select: { collectionAreaId: true, isPrimary: true, collectionArea: { select: { name: true } } },
      },
    },
  });
  if (stamps.length === 0) throw new Error("Stamp not found.");
  const collectionId = stamps[0].collectionId;
  // One collection per grid: the caller is a single offer, and a mixed list would be one
  // authorization check standing for two collections.
  if (stamps.some((s) => s.collectionId !== collectionId)) {
    throw new Error("These stamps are not all in one collection.");
  }
  await assertCollectionOwner(ownerId, collectionId);

  /** The stamp's primary (or only) area link — the one every other read resolves catalogs on. */
  const linkOf = (stampId: string) => {
    const stamp = stamps.find((s) => s.id === stampId);
    return stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0] ?? null;
  };

  const [primaryByArea, booksByArea] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    buildEffectiveAreaCatalogMap(collectionId),
  ]);

  /** Per area, the catalogs the grid may write to there — `resolveAreaCatalogTargets`' own set. */
  const candidatesByArea = new Map<string, Set<string>>();
  for (const stampId of stampIds) {
    const areaId = linkOf(stampId)?.collectionAreaId ?? null;
    if (!areaId || candidatesByArea.has(areaId)) continue;
    const ids = new Set<string>(booksByArea.get(areaId) ?? []);
    const primary = primaryByArea.get(areaId);
    if (primary) ids.add(primary);
    candidatesByArea.set(areaId, ids);
  }

  const allCandidateIds = [...new Set([...candidatesByArea.values()].flatMap((s) => [...s]))];
  if (allCandidateIds.length === 0) return { catalogs: [], rows: [] };

  const catalogRows = await prisma.catalogName.findMany({
    where: { id: { in: allCandidateIds } },
    select: {
      id: true,
      name: true,
      currency: true,
      vendor: { select: { abbreviation: true } },
      catalogEditions: { select: { id: true, year: true }, orderBy: { year: "desc" }, take: 1 },
    },
  });
  /** Only a catalog with an edition can hold a price, exactly as the per-row read has it. */
  const withEdition = catalogRows.flatMap((c) => {
    const edition = c.catalogEditions[0];
    return edition
      ? [
          {
            catalogNameId: c.id,
            catalogLabel: c.name,
            vendorAbbreviation: c.vendor.abbreviation,
            editionId: edition.id,
            editionYear: edition.year,
            currency: c.currency,
          },
        ]
      : [];
  });
  const editionOf = new Map(withEdition.map((c) => [c.catalogNameId, c.editionId]));
  const primaryIds = new Set(
    [...candidatesByArea.keys()].flatMap((areaId) => {
      const primary = primaryByArea.get(areaId);
      return primary && editionOf.has(primary) ? [primary] : [];
    })
  );

  const catalogs: BulkQuickPriceCatalog[] = withEdition
    .map((c) => ({
      catalogNameId: c.catalogNameId,
      catalogLabel: c.catalogLabel,
      vendorAbbreviation: c.vendorAbbreviation,
      editionId: c.editionId,
      editionYear: c.editionYear,
      currency: c.currency,
    }))
    .sort((a, b) => {
      const ap = primaryIds.has(a.catalogNameId) ? 0 : 1;
      const bp = primaryIds.has(b.catalogNameId) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return (
        a.vendorAbbreviation.localeCompare(b.vendorAbbreviation) ||
        a.catalogLabel.localeCompare(b.catalogLabel)
      );
    });

  // The single's rows only (`formatId: null`), on the editions the grid writes to: what a catalogue
  // quotes, and the one row `quickSetCatalogPrices` ever touches.
  const prices = await prisma.stampCatalogPrice.findMany({
    where: {
      stampId: { in: stampIds },
      catalogEditionId: { in: [...editionOf.values()] },
      formatId: null,
    },
    select: {
      stampId: true,
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      price: true,
      mark: true,
    },
  });
  const priceKey = (
    stampId: string,
    editionId: string,
    conditionId: string,
    certId: string | null
  ) => `${stampId}~${editionId}~${conditionId}~${certId ?? ""}`;
  const priceByKey = new Map(
    prices.map((p) => [
      priceKey(p.stampId, p.catalogEditionId, p.conditionId, p.certificateStatusId),
      priceCellInput(p),
    ])
  );

  const rows: BulkQuickPriceRow[] = subjects.map((subject) => {
    const link = linkOf(subject.stampId);
    const areaId = link?.collectionAreaId ?? null;
    const applicable = areaId ? (candidatesByArea.get(areaId) ?? new Set<string>()) : new Set<string>();
    const catalogNameIds = catalogs
      .map((c) => c.catalogNameId)
      .filter((id) => applicable.has(id));
    const amounts: Record<string, string> = {};
    for (const catalogNameId of catalogNameIds) {
      const editionId = editionOf.get(catalogNameId);
      if (!editionId) continue;
      const amount = priceByKey.get(
        priceKey(subject.stampId, editionId, subject.conditionId, subject.certificateStatusId ?? null)
      );
      if (amount != null) amounts[catalogNameId] = amount;
    }
    const primary = areaId ? (primaryByArea.get(areaId) ?? null) : null;
    return {
      stampId: subject.stampId,
      conditionId: subject.conditionId,
      certificateStatusId: subject.certificateStatusId ?? null,
      catalogNameIds,
      primaryCatalogNameId: primary && catalogNameIds.includes(primary) ? primary : null,
      amounts,
      areaName: link?.collectionArea.name ?? null,
    };
  });

  if (!options.onFile) return { catalogs, rows };

  // Every recorded price of the stamps — any edition, condition, certificate and format: the rows
  // the one-row read lists as `otherPrices`, read once for all of them and summarized per row by
  // that read's own rules. Newest edition first, so the first match is the latest earlier edition.
  const onFile = await prisma.stampCatalogPrice.findMany({
    where: { stampId: { in: stampIds } },
    select: {
      stampId: true,
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      price: true,
      mark: true,
      currency: true,
      catalogEdition: { select: { year: true, catalogNameId: true } },
    },
    orderBy: { catalogEdition: { year: "desc" } },
  });
  const onFileByStamp = new Map<string, typeof onFile>();
  for (const p of onFile) {
    const list = onFileByStamp.get(p.stampId);
    if (list) list.push(p);
    else onFileByStamp.set(p.stampId, [p]);
  }
  const editionYearOf = new Map(withEdition.map((c) => [c.catalogNameId, c.editionYear]));

  return {
    catalogs,
    rows: rows.map((row) => {
      const own = onFileByStamp.get(row.stampId) ?? [];
      const primary = row.primaryCatalogNameId;
      const editionId = primary ? editionOf.get(primary) : undefined;
      const editionYear = primary ? editionYearOf.get(primary) : undefined;
      // No primary catalogue: no field, so nothing of the stamp's is "in the field".
      if (!primary || !editionId || editionYear === undefined) {
        return { ...row, onFile: { previousEdition: null, count: own.length } };
      }
      const sameAxes = (p: (typeof onFile)[number]) =>
        p.conditionId === row.conditionId &&
        p.certificateStatusId === row.certificateStatusId &&
        p.formatId === null;
      const previous = own.find(
        (p) =>
          p.catalogEdition.catalogNameId === primary &&
          p.catalogEditionId !== editionId &&
          p.catalogEdition.year < editionYear &&
          sameAxes(p)
      );
      // The figure the field holds is not listed under it (`splitValuesOnFile`).
      const inField = own.filter((p) => p.catalogEditionId === editionId && sameAxes(p)).length;
      return {
        ...row,
        onFile: {
          previousEdition: previous
            ? {
                editionYear: previous.catalogEdition.year,
                price: priceCellInput(previous),
                mark: catalogPriceMarkOf(previous.mark),
                currency: previous.currency,
              }
            : null,
          count: own.length - inField,
        },
      };
    }),
  };
}

/** One catalog value to set from the quick-price editor: a raw amount for a specific catalog
 * (by `catalogNameId`), which resolves to that catalog's latest edition and currency. */
export interface QuickCatalogPriceEntry {
  catalogNameId: string;
  /** A figure, or a mark saying the catalogue gives none (#1615). */
  amount: number | CatalogPriceMark;
}

/**
 * Quickly set (or overwrite) catalog values for a stamp at `conditionId × certificateStatusId`
 * from the quick-add dialog: each entry lands on the latest edition of its catalog, in that
 * catalog's currency (#170). Catalogs must belong to the collection; each is written on the
 * latest edition (ADR-0006). Used by the lot intake / offer-set screens to price a copy inline
 * without opening the full stamp editor (#121, #164).
 *
 * **Always the single**, and there is deliberately no parameter for a format. A quick price is a
 * figure read straight off a paper catalogue, and a catalogue quotes singles: a multiple's value is
 * that figure times the resolved `StampFormatFactor` (`pickFormatCatalogPrice`). Writing the
 * displayed format's row instead would file a single's quotation as the multiple's own price *and*
 * suppress the factor for good, from a dialog whose collector never asked for either. A multiple
 * whose real price deviates from the derivation gets an explicit row on the stamp's Prices tab —
 * the one screen that shows what it is deviating from.
 */
export async function quickSetCatalogPrices(
  ownerId: string,
  stampId: string,
  conditionId: string,
  certificateStatusId: string | null,
  entries: QuickCatalogPriceEntry[]
): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  if (entries.length === 0) {
    throw new Error("Enter at least one catalog value.");
  }
  const cond = await prisma.stampCondition.findFirst({
    where: { id: conditionId, collectionId },
    select: { id: true },
  });
  if (!cond) throw new Error("Condition not found in this collection.");
  if (certificateStatusId) {
    const cert = await prisma.certificateStatus.findFirst({
      where: { id: certificateStatusId, collectionId },
      select: { id: true },
    });
    if (!cert) throw new Error("Certificate status not found in this collection.");
  }

  for (const entry of entries) {
    if (typeof entry.amount === "number" && (!Number.isFinite(entry.amount) || entry.amount < 0)) {
      throw new Error("Enter a valid non-negative amount.");
    }
    const catalog = await prisma.catalogName.findFirst({
      where: { id: entry.catalogNameId, vendor: { collectionId } },
      select: {
        currency: true,
        catalogEditions: { select: { id: true }, orderBy: { year: "desc" }, take: 1 },
      },
    });
    if (!catalog) throw new Error("Catalog not found in this collection.");
    const edition = catalog.catalogEditions[0];
    if (!edition) throw new Error("That catalog has no editions yet.");
    const value = priceCellWrite(entry.amount);
    // The (stamp, edition, condition, cert, format) uniqueness uses NULLS NOT DISTINCT, which
    // Prisma can't target in `upsert`; find-then-write instead.
    const existing = await prisma.stampCatalogPrice.findFirst({
      where: {
        stampId,
        catalogEditionId: edition.id,
        conditionId,
        certificateStatusId: certificateStatusId ?? null,
        formatId: null,
      },
      select: { id: true },
    });
    if (existing) {
      await prisma.stampCatalogPrice.update({
        where: { id: existing.id },
        data: { ...value, currency: catalog.currency },
      });
    } else {
      await prisma.stampCatalogPrice.create({
        data: {
          stampId,
          catalogEditionId: edition.id,
          conditionId,
          certificateStatusId: certificateStatusId ?? null,
          formatId: null,
          ...value,
          currency: catalog.currency,
        },
      });
    }
  }
}

export async function upsertStampCatalogNumber(
  ownerId: string,
  stampId: string,
  catalogVendorId: string,
  number: string
): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.stampCatalogNumber.upsert({
    where: { stampId_catalogVendorId: { stampId, catalogVendorId } },
    create: { stampId, catalogVendorId, number },
    update: { number },
  });
  await recomputeStampSortKeys(collectionId, [stampId]);
}

export async function deleteStampCatalogNumber(
  ownerId: string,
  stampId: string,
  catalogVendorId: string
): Promise<void> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.stampCatalogNumber.delete({
    where: { stampId_catalogVendorId: { stampId, catalogVendorId } },
  });
  await recomputeStampSortKeys(collectionId, [stampId]);
}

export interface StampCatalogPriceData {
  catalogEditionId: string;
  price: Decimal;
  currency: string;
}

export interface StampCatalogPriceDisplay {
  catalogEditionId: string;
  conditionId: string;
  /** Physical format this price is for; null = single. */
  formatId: string | null;
  conditionName: string;
  conditionAbbreviation: string;
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  certificateStatusAbbreviation: string | null;
  /** The amount at 2 dp, or a mark as it is typed (`-`, `?`) when {@link mark} is set. */
  price: string;
  /** The catalogue gives no price here (#1615). */
  mark: CatalogPriceMark | null;
  currency: string;
  /** Price converted to the collection base currency, or null when same currency / no rate / a mark. */
  convertedAmount: string | null;
  baseCurrency: string;
  editionYear: number;
  catalogNameId: string;
  catalogName: string;
  vendorAbbreviation: string;
  catalogNameCurrency: string;
}

export async function getStampCatalogPrices(
  ownerId: string,
  stampId: string
): Promise<StampCatalogPriceDisplay[]> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const prices = await prisma.stampCatalogPrice.findMany({
    where: { stampId },
    select: {
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      price: true,
      mark: true,
      currency: true,
      condition: { select: { name: true, abbreviation: true } },
      certificateStatus: { select: { name: true, abbreviation: true } },
      catalogEdition: {
        select: {
          year: true,
          catalogNameId: true,
          catalogName: {
            select: {
              name: true,
              currency: true,
              vendor: { select: { abbreviation: true } },
            },
          },
        },
      },
    },
    orderBy: { catalogEdition: { year: "desc" } },
  });

  const baseCurrency = await getCollectionBaseCurrency(collectionId);
  const rates = await safeRateMap(
    collectionId,
    baseCurrency,
    prices.map((p) => p.currency)
  );

  return prices.map((p) => ({
    catalogEditionId: p.catalogEditionId,
    conditionId: p.conditionId,
    conditionName: p.condition.name,
    conditionAbbreviation: p.condition.abbreviation,
    certificateStatusId: p.certificateStatusId,
    certificateStatusName: p.certificateStatus?.name ?? null,
    certificateStatusAbbreviation: p.certificateStatus?.abbreviation ?? null,
    formatId: p.formatId,
    price: priceCellInput(p),
    mark: catalogPriceMarkOf(p.mark),
    currency: p.currency,
    convertedAmount:
      p.price === null ? null : applyConversion(Number(p.price), p.currency, baseCurrency, rates),
    baseCurrency,
    editionYear: p.catalogEdition.year,
    catalogNameId: p.catalogEdition.catalogNameId,
    catalogName: p.catalogEdition.catalogName.name,
    vendorAbbreviation: p.catalogEdition.catalogName.vendor.abbreviation,
    catalogNameCurrency: p.catalogEdition.catalogName.currency,
  }));
}

/** Axes shared by every price/average cell so the dialog can lay them out as a matrix. */
interface StampCellAxes {
  conditionId: string;
  conditionName: string;
  conditionAbbreviation: string;
  conditionSortOrder: number;
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  certificateStatusAbbreviation: string | null;
  /** Certificate sort order; -1 for "None" so it always leads. */
  certificateSortOrder: number;
}

/** One averaged price across catalogs, for a (condition × certificate) intersection. */
export interface StampAverageCell extends StampCellAxes {
  /** Mean of the per-catalog prices in the collection base currency, 2 decimals; null when none convertible. */
  averageBase: string | null;
  baseCurrency: string;
  /** Catalogs that contributed to the average. */
  catalogCount: number;
  /** Catalogs that priced this intersection but whose currency could not be converted (excluded). */
  excludedNoRateCount: number;
}

/** One recorded price at a (condition × certificate) intersection of a single edition. */
export interface StampPriceCell extends StampCellAxes {
  /** The amount at 2 dp; empty when {@link mark} is set. */
  price: string;
  /** The catalogue gives no price here (#1615). */
  mark: CatalogPriceMark | null;
  currency: string;
  convertedAmount: string | null;
  baseCurrency: string;
}

/** One catalog edition — the collapsible unit in the dialog's catalog breakdown. */
export interface StampEditionGroup {
  catalogEditionId: string;
  editionYear: number;
  /** True for the newest edition (by year) of its catalog that has any price. */
  isNewest: boolean;
  catalogNameId: string;
  catalogName: string;
  vendorAbbreviation: string;
  catalogNameCurrency: string;
  cells: StampPriceCell[];
}

export interface StampPriceDetails {
  baseCurrency: string;
  /** Averages across catalogs, always in the collection base currency. */
  averageCells: StampAverageCell[];
  /** One entry per catalog edition, ordered by catalog name then newest year first. */
  editions: StampEditionGroup[];
}

/**
 * A stamp's recorded prices, shaped for the price-details dialog: the cross-catalog
 * average per (condition × certificate) plus the full per-edition breakdown. Averages
 * take, per catalog, the newest edition that prices a given combination, convert it to
 * the collection base currency, and mean those values; they are independent of the
 * dialog's latest/all toggle. Cells carry condition/certificate sort orders so the
 * dialog can render them as a conditions-as-rows × certificates-as-columns matrix.
 * See price-details dialog.
 */
export async function getStampPriceDetails(
  ownerId: string,
  stampId: string
): Promise<StampPriceDetails> {
  const collectionId = await resolveStampCollection(stampId);
  await assertCollectionOwner(ownerId, collectionId);
  const prices = await prisma.stampCatalogPrice.findMany({
    where: { stampId },
    select: {
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      price: true,
      mark: true,
      currency: true,
      condition: { select: { name: true, abbreviation: true, sortOrder: true } },
      certificateStatus: { select: { name: true, abbreviation: true, sortOrder: true } },
      catalogEdition: {
        select: {
          year: true,
          catalogNameId: true,
          catalogName: {
            select: {
              name: true,
              currency: true,
              vendor: { select: { abbreviation: true } },
            },
          },
        },
      },
    },
    orderBy: { catalogEdition: { year: "desc" } },
  });

  const baseCurrency = await getCollectionBaseCurrency(collectionId);
  const rates = await safeRateMap(
    collectionId,
    baseCurrency,
    prices.map((p) => p.currency)
  );

  const axesOf = (p: (typeof prices)[number]): StampCellAxes => ({
    conditionId: p.conditionId,
    conditionName: p.condition.name,
    conditionAbbreviation: p.condition.abbreviation,
    conditionSortOrder: p.condition.sortOrder,
    certificateStatusId: p.certificateStatusId,
    certificateStatusName: p.certificateStatus?.name ?? null,
    certificateStatusAbbreviation: p.certificateStatus?.abbreviation ?? null,
    certificateSortOrder: p.certificateStatus?.sortOrder ?? -1,
  });

  // ── Averages: per catalog, the newest edition pricing each (condition × cert). ──
  const bestPerCatalogCombo = new Map<string, (typeof prices)[number]>();
  for (const p of prices) {
    const key = `${p.catalogEdition.catalogNameId}~${p.conditionId}~${p.certificateStatusId ?? ""}`;
    const cur = bestPerCatalogCombo.get(key);
    if (!cur || p.catalogEdition.year > cur.catalogEdition.year) bestPerCatalogCombo.set(key, p);
  }
  const comboGroups = new Map<
    string,
    { sample: (typeof prices)[number]; values: number[]; excluded: number }
  >();
  for (const p of bestPerCatalogCombo.values()) {
    // A catalogue whose newest edition marks the cell (#1615) gives no figure to average.
    if (p.price === null) continue;
    const key = `${p.conditionId}~${p.certificateStatusId ?? ""}`;
    let g = comboGroups.get(key);
    if (!g) {
      g = { sample: p, values: [], excluded: 0 };
      comboGroups.set(key, g);
    }
    const bv = baseValueOf(Number(p.price), p.currency, baseCurrency, rates);
    if (bv == null) g.excluded += 1;
    else g.values.push(bv);
  }
  const averageCells: StampAverageCell[] = [...comboGroups.values()].map((g) => {
    const avg = averageOf(g.values);
    return {
      ...axesOf(g.sample),
      averageBase: avg == null ? null : avg.toFixed(2),
      baseCurrency,
      catalogCount: g.values.length,
      excludedNoRateCount: g.excluded,
    };
  });

  // ── Per-edition breakdown (each edition is a collapsible section). ──
  const edMap = new Map<string, StampEditionGroup>();
  for (const p of prices) {
    let ed = edMap.get(p.catalogEditionId);
    if (!ed) {
      ed = {
        catalogEditionId: p.catalogEditionId,
        editionYear: p.catalogEdition.year,
        isNewest: false,
        catalogNameId: p.catalogEdition.catalogNameId,
        catalogName: p.catalogEdition.catalogName.name,
        vendorAbbreviation: p.catalogEdition.catalogName.vendor.abbreviation,
        catalogNameCurrency: p.catalogEdition.catalogName.currency,
        cells: [],
      };
      edMap.set(p.catalogEditionId, ed);
    }
    ed.cells.push({
      ...axesOf(p),
      price: p.price === null ? "" : Number(p.price).toFixed(2),
      mark: catalogPriceMarkOf(p.mark),
      currency: p.currency,
      convertedAmount:
        p.price === null ? null : applyConversion(Number(p.price), p.currency, baseCurrency, rates),
      baseCurrency,
    });
  }
  const newestByCatalog = new Map<string, number>();
  for (const ed of edMap.values()) {
    const cur = newestByCatalog.get(ed.catalogNameId);
    if (cur === undefined || ed.editionYear > cur) newestByCatalog.set(ed.catalogNameId, ed.editionYear);
  }
  const editions = [...edMap.values()]
    .map((ed) => ({ ...ed, isNewest: ed.editionYear === newestByCatalog.get(ed.catalogNameId) }))
    .sort((a, b) => a.catalogName.localeCompare(b.catalogName) || b.editionYear - a.editionYear);

  return { baseCurrency, averageCells, editions };
}

export interface StaleCatalogPrice {
  stampId: string;
  catalogEditionId: string;
  price: Decimal;
  currency: string;
  editionYear: number;
  catalogNameId: string;
  latestEditionId: string;
  latestEditionYear: number;
}

export async function findStaleCatalogPrices(
  ownerId: string,
  collectionId: string
): Promise<StaleCatalogPrice[]> {
  await assertCollectionOwner(ownerId, collectionId);

  const prices = await prisma.stampCatalogPrice.findMany({
    // Prices only: a mark (#1615) has no figure to carry up to a newer edition.
    where: { stamp: { collectionId }, price: { not: null } },
    select: {
      stampId: true,
      catalogEditionId: true,
      price: true,
      currency: true,
      catalogEdition: {
        select: {
          year: true,
          catalogNameId: true,
          catalogName: {
            select: {
              catalogEditions: {
                select: { id: true, year: true },
                orderBy: { year: "desc" },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  const stale: StaleCatalogPrice[] = [];
  for (const p of prices) {
    const latest = p.catalogEdition.catalogName.catalogEditions[0];
    if (latest && latest.year > p.catalogEdition.year) {
      stale.push({
        stampId: p.stampId,
        catalogEditionId: p.catalogEditionId,
        price: p.price!,
        currency: p.currency,
        editionYear: p.catalogEdition.year,
        catalogNameId: p.catalogEdition.catalogNameId,
        latestEditionId: latest.id,
        latestEditionYear: latest.year,
      });
    }
  }
  return stale;
}
