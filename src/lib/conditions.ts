import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { isTagColor, type TagColor } from "./tag-colors";
import {
  cleanExpectations,
  expectationColumns,
  expectationsFromColumns,
  type ConditionExpectations,
} from "./condition-traits";
import {
  CONDITION_RECORD_KINDS,
  COPY_CONDITION_WHERE,
  conditionRecordUsesText,
  type ConditionRecordUse,
} from "./condition-price-only";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";

/** The condition's translatable fields (#294), in the order the translations dialog renders them. */
export const CONDITION_TRANSLATION_FIELDS = ["name", "abbreviation"] as const;

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertConditionInCollection(collectionId: string, conditionId: string): Promise<void> {
  const condition = await collectionDb(collectionId).stampCondition.findFirst({
    where: { id: conditionId, collectionId },
    select: { id: true },
  });
  if (!condition) throw new Error("Stamp condition not found.");
}

export interface StampConditionData {
  id: string;
  /** Default-language name (#294); {@link nameByLanguage} overrides it per language. */
  name: string;
  /** Default-language abbreviation; {@link abbreviationByLanguage} overrides it per language. */
  abbreviation: string;
  /** Per-language overrides of {@link name} (#294), keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear. */
  nameByLanguage: Record<string, string>;
  /** Per-language overrides of {@link abbreviation} (#294). Falls back independently of the name —
   * a language often translates `Mint Never Hinged` but keeps `MNH`. */
  abbreviationByLanguage: Record<string, string>;
  /** The catalogue symbol (#1739) — `**`, `*` — or null when the collector has not set one. The same
   * in every language, so it has no per-language overrides. */
  symbol: string | null;
  sortOrder: number;
  /** The chip colour (#728), or null for the neutral chip. A palette key from
   * {@link TAG_COLORS}; anything else stored reads as null rather than reaching a `var()`. */
  color: TagColor | null;
  /** A price column only (#2374): on every price surface, in no picker that sets a copy's or a
   *  record's condition. */
  priceOnly: boolean;
  /** What the condition says about the piece, for the AI's condition mark check (#3425). */
  expectations: ConditionExpectations;
  /** The expectations are as *✦ Fill from names* proposed them. */
  expectFromNames: boolean;
}

/**
 * Default conditions seeded into every new collection, in display order.
 * See #93. Users can add, edit, reorder, and delete these afterwards.
 */
export const DEFAULT_CONDITIONS: ReadonlyArray<{
  name: string;
  abbreviation: string;
  color: TagColor;
}> = [
  // Colours (#728) so a fresh collection is already legible: the mint grades run warm through
  // green / teal / amber, the used ones cool through blue / violet, and FDC — a cover rather than
  // a stamp — sits apart in orange. The migration backfills existing collections to match.
  { name: "Mint Never Hinged", abbreviation: "MNH", color: "green" },
  { name: "Mint Hinged", abbreviation: "MH", color: "teal" },
  { name: "Mint No Gum", abbreviation: "MNG", color: "amber" },
  { name: "Used", abbreviation: "U", color: "blue" },
  { name: "Cancelled to Order", abbreviation: "CTO", color: "violet" },
  { name: "First Day Cover", abbreviation: "FDC", color: "orange" },
];

/**
 * Seeds the default condition set for a freshly created collection. Runs inside
 * the collection-creation transaction, so it receives the transactional client.
 */
export async function seedDefaultConditions(
  collectionId: string,
  tx: DbTransaction
): Promise<void> {
  await tx.stampCondition.createMany({
    data: DEFAULT_CONDITIONS.map((c, i) => ({
      collectionId,
      name: c.name,
      abbreviation: c.abbreviation,
      color: c.color,
      sortOrder: i,
    })),
  });
}

/**
 * The collection's conditions in their order. Those a copy can be in only, unless `withPriceOnly` —
 * then the price columns only (#2374) keep their places among them: what a **price** surface asks for
 * (the price grids, the lists' *Price for* switcher, the multipliers, filling one condition from
 * another, the agent API's price tools, Settings → Conditions), and nothing else.
 */
export async function getStampConditions(
  ownerId: string,
  collectionId: string,
  options: { withPriceOnly?: boolean } = {}
): Promise<StampConditionData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).stampCondition.findMany({
    where: { collectionId, ...(options.withPriceOnly ? {} : COPY_CONDITION_WHERE) },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      abbreviation: true,
      symbol: true,
      color: true,
      priceOnly: true,
      sortOrder: true,
      expectPostmark: true,
      expectOnPiece: true,
      expectPerfin: true,
      expectGum: true,
      expectHinge: true,
      expectFromNames: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    abbreviation: c.abbreviation,
    nameByLanguage: translationsByLanguage(c.translations, (t) => t.name),
    abbreviationByLanguage: translationsByLanguage(c.translations, (t) => t.abbreviation),
    symbol: c.symbol,
    sortOrder: c.sortOrder,
    color: isTagColor(c.color) ? c.color : null,
    priceOnly: c.priceOnly,
    expectations: expectationsFromColumns(c),
    expectFromNames: c.expectFromNames,
  }));
}

/** Per-language `name` / `abbreviation` rows for a condition (#294). Shared rules — blank clears the
 * field, an all-blank language drops the row, unlisted languages are untouched — live in
 * {@link syncEntityTranslations}. */
async function syncConditionTranslations(
  collectionId: string,
  stampConditionId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
      await collectionDb(collectionId).stampConditionTranslation.upsert({
        where: { stampConditionId_language: { stampConditionId, language } },
        create: { stampConditionId, language, ...data },
        update: data,
      });
    },
    remove: async (language) => {
      await collectionDb(collectionId).stampConditionTranslation.deleteMany({
        where: { stampConditionId, language },
      });
    },
  });
}

export async function createStampCondition(
  ownerId: string,
  collectionId: string,
  data: {
    name: string;
    abbreviation: string;
    /** The catalogue symbol (#1739); blank is none. */
    symbol?: string | null;
    color?: TagColor | null;
    /** A price column only (#2374). */
    priceOnly?: boolean;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const last = await collectionDb(collectionId).stampCondition.findFirst({
    where: { collectionId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const sortOrder = last ? last.sortOrder + 1 : 0;
  const created = await collectionDb(collectionId).stampCondition.create({
    data: {
      collectionId,
      name: data.name,
      abbreviation: data.abbreviation,
      symbol: data.symbol?.trim() || null,
      color: data.color ?? null,
      priceOnly: data.priceOnly ?? false,
      sortOrder,
    },
    select: { id: true },
  });
  await syncConditionTranslations(collectionId, created.id, data.translations);
}

export async function updateStampCondition(
  ownerId: string,
  collectionId: string,
  conditionId: string,
  data: {
    name: string;
    abbreviation: string;
    /** The catalogue symbol (#1739); blank is none. */
    symbol?: string | null;
    color?: TagColor | null;
    /** A price column only (#2374): absent leaves it. Marking one that anything uses is refused with
     *  a {@link ConditionUsedByRecordsError}. */
    priceOnly?: boolean;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertConditionInCollection(collectionId, conditionId);
  if (data.priceOnly) {
    const uses = await conditionRecordUses(collectionId, conditionId);
    if (uses.length > 0) throw new ConditionUsedByRecordsError(uses);
  }
  await collectionDb(collectionId).stampCondition.update({
    where: { id: conditionId },
    data: {
      name: data.name,
      abbreviation: data.abbreviation,
      // Absent leaves the symbol as it is; blank clears it (#1739).
      ...(data.symbol !== undefined ? { symbol: data.symbol?.trim() || null } : {}),
      color: data.color ?? null,
      ...(data.priceOnly !== undefined ? { priceOnly: data.priceOnly } : {}),
    },
  });
  await syncConditionTranslations(collectionId, conditionId, data.translations);
}

/**
 * Whether a condition is referenced by any catalog price and therefore cannot
 * be deleted. The database also enforces this via an onDelete: Restrict FK;
 * this check surfaces a friendly error before we hit that constraint.
 */
export async function isConditionInUse(collectionId: string, conditionId: string): Promise<boolean> {
  // An umbrella's unsettled prices (#2873) are catalogue prices too.
  const [count, unsettled] = await Promise.all([
    collectionDb(collectionId).stampCatalogPrice.count({ where: { conditionId } }),
    collectionDb(collectionId).stampUnsettledPrice.count({ where: { conditionId } }),
  ]);
  return count + unsettled > 0;
}

export async function deleteStampCondition(
  ownerId: string,
  collectionId: string,
  conditionId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertConditionInCollection(collectionId, conditionId);
  if (await isConditionInUse(collectionId, conditionId)) {
    throw new ConditionInUseError();
  }
  await collectionDb(collectionId).stampCondition.delete({ where: { id: conditionId } });
}

/**
 * What, besides prices, is in this condition (#2374) — each kind of record with how many, in the words
 * the refusal to make it a price column only shows. Catalogue prices and multipliers are not here:
 * they are what a price column is for.
 */
export async function conditionRecordUses(
  collectionId: string,
  conditionId: string
): Promise<ConditionRecordUse[]> {
  const where = { conditionId };
  // One transaction, one count after another: eleven at once would each want a connection.
  const counts = await collectionDb(collectionId).$transaction(async (tx) => [
    await tx.item.count({ where }),
    await tx.tradeLine.count({ where }),
    await tx.tradeSection.count({ where: { defaultConditionId: conditionId } }),
    await tx.auctionLotLine.count({ where }),
    await tx.auctionLotLineCondition.count({ where }),
    await tx.offerListedVariant.count({ where }),
    await tx.priceObservation.count({ where }),
    await tx.scanTile.count({ where: { markConditionId: conditionId } }),
    await tx.colnectConditionMapping.count({ where: { stampConditionId: conditionId } }),
    await tx.platformCategoryLesson.count({ where }),
    // A preset ranks copies' conditions (#3124), so a price column only is never on one.
    await tx.conditionPresetEntry.count({ where }),
  ]);
  return CONDITION_RECORD_KINDS.map(([, kind], i) => ({ kind, count: counts[i] })).filter((u) => u.count > 0);
}

/** The refusal to make a condition in use a price column only (#2374), saying what uses it. */
export class ConditionUsedByRecordsError extends Error {
  constructor(readonly uses: ConditionRecordUse[]) {
    super(conditionRecordUsesText(uses));
    this.name = "ConditionUsedByRecordsError";
  }
}

export class ConditionInUseError extends Error {
  constructor() {
    super("Condition is in use by catalog prices.");
    this.name = "ConditionInUseError";
  }
}

/**
 * Persists a new display order. `orderedIds` must contain exactly the collection's
 * condition ids. Rewrites `sortOrder` to match array position.
 */
/**
 * Save what conditions say about the piece (#3425; ADR-0089 §17) — the Settings → Conditions table,
 * filled by hand or from *✦ Fill from names*. Every row must be one of the collection's conditions a
 * copy can be in; each expectation is cleaned (anything unknown is `any`). `fromNames` marks a row
 * saved exactly as the AI proposed it.
 */
export async function saveConditionExpectations(
  ownerId: string,
  collectionId: string,
  rows: readonly { id: string; expectations: Partial<ConditionExpectations>; fromNames: boolean }[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  if (rows.length === 0) return;
  const ids = [...new Set(rows.map((r) => r.id))];
  const found = await collectionDb(collectionId).stampCondition.count({ where: { id: { in: ids }, collectionId, ...COPY_CONDITION_WHERE } });
  if (found !== ids.length) throw new Error("Stamp condition not found.");
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const r of rows) {
      await tx.stampCondition.update({
        where: { id: r.id },
        data: { ...expectationColumns(cleanExpectations(r.expectations)), expectFromNames: r.fromNames === true },
      });
    }
  });
}

export async function reorderStampConditions(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).stampCondition.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((c) => c.id));
  if (
    orderedIds.length !== existingIds.size ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's conditions.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.stampCondition.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
