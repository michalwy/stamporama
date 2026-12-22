import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { refreshCandidateCopiesTx } from "./item-candidates";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";

/** The subtype's translatable fields (#338). One column — a subtype has no abbreviation. */
export const SUBTYPE_TRANSLATION_FIELDS = ["name"] as const;

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Refuse a subtype that is not one of the caller's own collection. */
async function assertSubtype(ownerId: string, collectionId: string, subtypeId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const subtype = await collectionDb(collectionId).stampSubtype.findFirst({
    where: { id: subtypeId, collectionId },
    select: { id: true },
  });
  if (!subtype) throw new Error("Stamp subtype not found.");
}

export interface StampSubtypeData {
  id: string;
  /** Default-language name (#338); {@link nameByLanguage} overrides it per language. */
  name: string;
  /** Per-language overrides of {@link name} (#338), keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear. */
  nameByLanguage: Record<string, string>;
  actsAsVariant: boolean;
  isDefault: boolean;
  sortOrder: number;
}

/**
 * Default stamp subtypes seeded into every new collection, in display order.
 * See ADR-0010 (#127). Users can add, rename, reorder, and delete these afterwards.
 *
 * `actsAsVariant` is the behavioural switch: a child stamp of an `actsAsVariant`
 * subtype makes its parent an unknown-variant umbrella (lowest-child valuation,
 * any-variant completeness); a non-variant subtype leaves the parent untouched.
 * Exactly one row is `isDefault` — the type assigned to newly created children and
 * the backfill target for existing children.
 *
 * This list is REPLICATED BY HAND in migration SQL, and by now in more than one file:
 * `20260719100000_add_stamp_subtype` seeds the first nine and
 * `20260911100000_forgery_subtype` appends `Forgery`. The array and the union of those
 * seeds must stay in sync — `tests/integration/subtypes-domain.test.ts` checks that they
 * do, since nothing else can see a migration drift apart from the list it was copied from.
 *
 * A row appended here reaches a **new** collection through {@link seedDefaultSubtypes},
 * which derives `sortOrder` from the array index. Existing collections are the migration's
 * job, and the two paths have to agree about the number they land on.
 */
export const DEFAULT_STAMP_SUBTYPES: ReadonlyArray<{
  name: string;
  actsAsVariant: boolean;
  isDefault: boolean;
}> = [
  { name: "Variant", actsAsVariant: true, isDefault: true },
  { name: "Colour variety", actsAsVariant: true, isDefault: false },
  { name: "Perforation variety", actsAsVariant: true, isDefault: false },
  { name: "Paper variety", actsAsVariant: true, isDefault: false },
  { name: "Watermark variety", actsAsVariant: true, isDefault: false },
  { name: "Print variety", actsAsVariant: true, isDefault: false },
  { name: "Error", actsAsVariant: false, isDefault: false },
  { name: "Plate flaw", actsAsVariant: false, isDefault: false },
  { name: "Overprint", actsAsVariant: false, isDefault: false },
  // A forgery is a child of the stamp it imitates, and a distinct entry rather than a
  // variant (ADR-0049 §1, #1000): owning one completes no series and it is not the lowest
  // child price of the genuine stamp. `actsAsVariant: false` is also what keeps a
  // forgery's photo off the genuine stamp — `photos.ts` breaks the promotion walk on
  // `!childIsVariant(current)` (#347, #368). It is an ordinary editable dictionary row and
  // deliberately not a system sentinel: the collector may rename or delete it, and nothing
  // in the app keys on this name.
  { name: "Forgery", actsAsVariant: false, isDefault: false },
];

/**
 * Seeds the default subtype set for a freshly created collection. Runs inside the
 * collection-creation transaction, so it receives the transactional client. Mirrors
 * `seedDefaultConditions`.
 */
export async function seedDefaultSubtypes(
  collectionId: string,
  tx: DbTransaction
): Promise<void> {
  await tx.stampSubtype.createMany({
    data: DEFAULT_STAMP_SUBTYPES.map((s, i) => ({
      collectionId,
      name: s.name,
      actsAsVariant: s.actsAsVariant,
      isDefault: s.isDefault,
      sortOrder: i,
    })),
  });
}

/** The collection's default subtype id, or null if none is set. */
export async function getDefaultSubtypeId(
  collectionId: string
): Promise<string | null> {
  const def = await collectionDb(collectionId).stampSubtype.findFirst({
    where: { collectionId, isDefault: true },
    select: { id: true },
  });
  return def?.id ?? null;
}

export async function getStampSubtypes(
  ownerId: string,
  collectionId: string
): Promise<StampSubtypeData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).stampSubtype.findMany({
    where: { collectionId },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      actsAsVariant: true,
      isDefault: true,
      sortOrder: true,
      translations: { select: { language: true, name: true } },
    },
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    nameByLanguage: translationsByLanguage(s.translations, (t) => t.name),
    actsAsVariant: s.actsAsVariant,
    isDefault: s.isDefault,
    sortOrder: s.sortOrder,
  }));
}

/** Per-language `name` rows for a subtype (#338). Shared rules — blank clears the field, an
 * all-blank language drops the row, unlisted languages are untouched — live in
 * {@link syncEntityTranslations}. */
async function syncSubtypeTranslations(
  tx: DbTransaction,
  stampSubtypeId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const name = fields.name ?? null;
      await tx.stampSubtypeTranslation.upsert({
        where: { stampSubtypeId_language: { stampSubtypeId, language } },
        create: { stampSubtypeId, language, name },
        update: { name },
      });
    },
    remove: async (language) => {
      await tx.stampSubtypeTranslation.deleteMany({ where: { stampSubtypeId, language } });
    },
  });
}

export async function createStampSubtype(
  ownerId: string,
  collectionId: string,
  data: { name: string; actsAsVariant: boolean; translations?: TranslationValueMap }
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).$transaction(async (tx) => {
    const last = await tx.stampSubtype.findFirst({
      where: { collectionId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const sortOrder = last ? last.sortOrder + 1 : 0;
    // New subtypes are never the default; the collection already has one. The
    // default is (re)assigned explicitly via setDefaultSubtype (radio semantics).
    const created = await tx.stampSubtype.create({
      data: {
        collectionId,
        name: data.name,
        actsAsVariant: data.actsAsVariant,
        isDefault: false,
        sortOrder,
      },
      select: { id: true },
    });
    await syncSubtypeTranslations(tx, created.id, data.translations);
    return created.id;
  });
}

/** Renames a subtype, and rewrites its per-language names (#338). */
export async function updateStampSubtype(
  ownerId: string,
  collectionId: string,
  subtypeId: string,
  data: { name: string; translations?: TranslationValueMap }
): Promise<void> {
  await assertSubtype(ownerId, collectionId, subtypeId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.stampSubtype.update({
      where: { id: subtypeId },
      data: { name: data.name },
    });
    await syncSubtypeTranslations(tx, subtypeId, data.translations);
  });
}

/** Flips the behavioural `actsAsVariant` switch on a single subtype. */
export async function setSubtypeActsAsVariant(
  ownerId: string,
  collectionId: string,
  subtypeId: string,
  actsAsVariant: boolean
): Promise<void> {
  await assertSubtype(ownerId, collectionId, subtypeId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.stampSubtype.update({
      where: { id: subtypeId },
      data: { actsAsVariant },
    });
    // Every stamp of this subtype starts or stops acting as a variant, which joins or splits the
    // variant trees a copy's candidate set spans (#1651).
    await refreshCandidateCopiesTx(tx, collectionId);
  });
}

/**
 * Makes `subtypeId` the collection's default (radio semantics): clears the
 * previous default and sets the new one in one transaction. The two statements
 * never leave two defaults visible at once, so the partial unique index holds.
 */
export async function setDefaultSubtype(
  ownerId: string,
  collectionId: string,
  subtypeId: string
): Promise<void> {
  await assertSubtype(ownerId, collectionId, subtypeId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.stampSubtype.updateMany({
      where: { collectionId, isDefault: true },
      data: { isDefault: false },
    });
    await tx.stampSubtype.update({
      where: { id: subtypeId },
      data: { isDefault: true },
    });
  });
}

/**
 * Whether a subtype is referenced by any stamp and therefore cannot be deleted.
 * The database also enforces this via an onDelete: Restrict FK; this check
 * surfaces a friendly error before we hit that constraint.
 */
export async function isSubtypeInUse(collectionId: string, subtypeId: string): Promise<boolean> {
  const count = await collectionDb(collectionId).stamp.count({ where: { subtypeId } });
  return count > 0;
}

export async function deleteStampSubtype(
  ownerId: string,
  collectionId: string,
  subtypeId: string
): Promise<void> {
  await assertSubtype(ownerId, collectionId, subtypeId);
  const subtype = await collectionDb(collectionId).stampSubtype.findUnique({
    where: { id: subtypeId },
    select: { isDefault: true },
  });
  if (!subtype) throw new Error("Stamp subtype not found.");
  // The default must always exist; promote another subtype to default first.
  // (This also covers the last-remaining subtype, which is necessarily the default.)
  if (subtype.isDefault) throw new SubtypeIsDefaultError();
  if (await isSubtypeInUse(collectionId, subtypeId)) throw new SubtypeInUseError();
  await collectionDb(collectionId).stampSubtype.delete({ where: { id: subtypeId } });
}

export class SubtypeInUseError extends Error {
  constructor() {
    super("Subtype is in use by stamps.");
    this.name = "SubtypeInUseError";
  }
}

export class SubtypeIsDefaultError extends Error {
  constructor() {
    super("Subtype is the collection default.");
    this.name = "SubtypeIsDefaultError";
  }
}

/**
 * Persists a new display order. `orderedIds` must contain exactly the
 * collection's subtype ids. Rewrites `sortOrder` to match array position.
 */
export async function reorderStampSubtypes(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).stampSubtype.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((s) => s.id));
  if (
    orderedIds.length !== existingIds.size ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's subtypes.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.stampSubtype.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
