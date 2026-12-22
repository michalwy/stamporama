import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";
import { isPieceKind, type PieceKind } from "./piece-valuation";
import { ConditionRequiredError, settleCopyConditionsTx } from "./item-condition";

// The physical-format dictionary — pairs, blocks, strips. Same shape and lifecycle as
// `conditions.ts`: seeded on collection creation, then fully the collector's to edit.
//
// There is no "single" row and none is seeded. A null `formatId` **means single**, exactly as a
// null `certificateStatusId` means "no certificate" (ADR-0006 §2), so the list here holds only
// the multiples.
//
// A format may say what a copy in it **is** (#2359): on cover or on piece (`pieceKind`). Such a copy
// is valued by its piece's method from the conditions the method maps (#2375), so the format has no
// prices of its own and is left off the price surfaces.

/** A format a copy can be in: this collection's. */
export async function assertCopyFormatInCollection(collectionId: string, formatId: string): Promise<void> {
  const format = await collectionDb(collectionId).stampFormat.findFirst({
    where: { id: formatId, collectionId },
    select: { id: true },
  });
  if (!format) throw new Error("Format not found in this collection.");
}

/** The format's translatable fields (#344), in the order the form shows them. Two columns, like a
 * condition's — and they fall back independently, because a language commonly translates the name
 * and leaves the abbreviation alone. */
export const FORMAT_TRANSLATION_FIELDS = ["name", "abbreviation"] as const;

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

/** Refuse a format that is not one of the caller's own collection. */
async function assertFormat(ownerId: string, collectionId: string, formatId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const format = await collectionDb(collectionId).stampFormat.findFirst({
    where: { id: formatId, collectionId },
    select: { id: true },
  });
  if (!format) throw new Error("Stamp format not found.");
}

export interface StampFormatData {
  id: string;
  /** Default-language name (#344); {@link nameByLanguage} overrides it per language. */
  name: string;
  /** Default-language abbreviation (#344). */
  abbreviation: string;
  /** Per-language overrides of {@link name} (#344), keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear. */
  nameByLanguage: Record<string, string>;
  /** Per-language overrides of {@link abbreviation} (#344). Independent of {@link nameByLanguage}. */
  abbreviationByLanguage: Record<string, string>;
  sortOrder: number;
  /** What a copy in this format is (#2359): on cover, on piece, or neither. A format with a kind has
   *  no prices of its own and is left off every price surface. */
  pieceKind: PieceKind | null;
}

/**
 * Default formats seeded into every new collection, in display order. Kept in sync with the
 * backfill in `20260727090000_stamp_format_multiples`. Users can add, edit, reorder and delete
 * these afterwards — the vocabulary a collector needs depends entirely on what they collect.
 */
export const DEFAULT_FORMATS: ReadonlyArray<{
  name: string;
  abbreviation: string;
}> = [
  { name: "Horizontal pair", abbreviation: "HPair" },
  { name: "Vertical pair", abbreviation: "VPair" },
  { name: "Strip of 3", abbreviation: "Str3" },
  { name: "Block of 4", abbreviation: "Blk4" },
  { name: "Corner block of 4", abbreviation: "CB4" },
  { name: "Margin copy", abbreviation: "Marg" },
];

/**
 * Seeds the default format set for a freshly created collection. Runs inside the
 * collection-creation transaction, so it receives the transactional client.
 */
export async function seedDefaultFormats(
  collectionId: string,
  tx: DbTransaction
): Promise<void> {
  await tx.stampFormat.createMany({
    data: DEFAULT_FORMATS.map((f, i) => ({
      collectionId,
      name: f.name,
      abbreviation: f.abbreviation,
      sortOrder: i,
    })),
  });
}

/**
 * The collection's formats. With `forPrices` — what a **price** surface asks for (the price grids, the
 * lists' price switcher, the multipliers, the agent API's price tools) — the formats of a kind are
 * left out (#2359): a cover's or a fragment's value is its method's, read from the conditions the
 * method maps (#2375), never a tab of its own.
 */
export async function getStampFormats(
  ownerId: string,
  collectionId: string,
  options: { forPrices?: boolean } = {}
): Promise<StampFormatData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).stampFormat.findMany({
    where: { collectionId, ...(options.forPrices ? { pieceKind: null } : {}) },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      abbreviation: true,
      sortOrder: true,
      pieceKind: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  });
  return rows.map((f) => ({
    id: f.id,
    name: f.name,
    abbreviation: f.abbreviation,
    nameByLanguage: translationsByLanguage(f.translations, (t) => t.name),
    abbreviationByLanguage: translationsByLanguage(f.translations, (t) => t.abbreviation),
    sortOrder: f.sortOrder,
    pieceKind: isPieceKind(f.pieceKind) ? f.pieceKind : null,
  }));
}

/** Per-language rows for a format (#344). Shared rules — blank clears the field, an all-blank
 * language drops the row, unlisted languages are untouched — live in
 * {@link syncEntityTranslations}. The two columns are upserted together, which is what makes each
 * fall back on its own. */
async function syncFormatTranslations(
  tx: DbTransaction,
  stampFormatId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
      await tx.stampFormatTranslation.upsert({
        where: { stampFormatId_language: { stampFormatId, language } },
        create: { stampFormatId, language, ...data },
        update: data,
      });
    },
    remove: async (language) => {
      await tx.stampFormatTranslation.deleteMany({ where: { stampFormatId, language } });
    },
  });
}

export async function createStampFormat(
  ownerId: string,
  collectionId: string,
  data: {
    name: string;
    abbreviation: string;
    pieceKind?: PieceKind | null;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const last = await tx.stampFormat.findFirst({
      where: { collectionId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const created = await tx.stampFormat.create({
      data: {
        collectionId,
        name: data.name,
        abbreviation: data.abbreviation,
        sortOrder: last ? last.sortOrder + 1 : 0,
        pieceKind: data.pieceKind ?? null,
      },
      select: { id: true },
    });
    await syncFormatTranslations(tx, created.id, data.translations);
  });
}

export async function updateStampFormat(
  ownerId: string,
  collectionId: string,
  formatId: string,
  data: {
    name: string;
    abbreviation: string;
    /** Absent leaves the kind alone. */
    pieceKind?: PieceKind | null;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertFormat(ownerId, collectionId, formatId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.stampFormat.update({
      where: { id: formatId },
      data: {
        name: data.name,
        abbreviation: data.abbreviation,
        ...(data.pieceKind !== undefined ? { pieceKind: data.pieceKind } : {}),
      },
    });
    await syncFormatTranslations(tx, formatId, data.translations);
    if (data.pieceKind === undefined) return;
    // A kind makes every copy in the format a piece, whose condition goes; taking it away would leave
    // its one-stamp copies loose stamps with none, which is refused — they are moved to another
    // format first, where the copy's Edit dialog asks for one (#2383).
    const copies = await tx.item.findMany({ where: { formatId }, select: { id: true } });
    try {
      await settleCopyConditionsTx(
        tx,
        copies.map((copy) => copy.id)
      );
    } catch (error) {
      if (!(error instanceof ConditionRequiredError)) throw error;
      throw new Error(
        "Copies in this format carry one stamp and have no condition. Move them to another format first, " +
          "giving each a condition, then take the kind away."
      );
    }
  });
}

/**
 * Whether a format is referenced by a catalog price or a recorded copy, and therefore cannot be
 * deleted. All three FKs are `onDelete: Restrict`; this check surfaces a friendly error before the
 * constraint fires. Factor rows are deliberately **not** counted — they cascade, because a factor
 * is a rule *about* the format with no meaning once it is gone, unlike a price or a copy.
 *
 * The third is a **component** of a multi-stamp copy (ADR-0044 §5) — "a block of four, on this
 * cover" — which is a use of the format exactly as a copy's own is, and reached through a different
 * column only because a carrier says two things about format at once.
 */
export async function isFormatInUse(collectionId: string, formatId: string): Promise<boolean> {
  return collectionDb(collectionId).$transaction(
    async (tx) =>
      (await tx.stampCatalogPrice.count({ where: { formatId } })) > 0 ||
      // An umbrella's unsettled prices (#2873) are catalogue prices too.
      (await tx.stampUnsettledPrice.count({ where: { formatId } })) > 0 ||
      (await tx.item.count({ where: { formatId } })) > 0 ||
      (await tx.itemStamp.count({ where: { formatId } })) > 0 ||
      // A format a collecting goal collects (#3173): deleting it would leave a format row that no
      // copy can fill, so the goal is edited first.
      (await tx.collectingGoalFormat.count({ where: { formatId } })) > 0
  );
}

export class FormatInUseError extends Error {
  constructor() {
    super("Format is in use by catalog prices, copies or collecting goals.");
    this.name = "FormatInUseError";
  }
}

export async function deleteStampFormat(
  ownerId: string,
  collectionId: string,
  formatId: string
): Promise<void> {
  await assertFormat(ownerId, collectionId, formatId);
  if (await isFormatInUse(collectionId, formatId)) {
    throw new FormatInUseError();
  }
  await collectionDb(collectionId).stampFormat.delete({ where: { id: formatId } });
}

/**
 * Persists a new display order. `orderedIds` must contain exactly the collection's format ids.
 * Rewrites `sortOrder` to match array position.
 */
export async function reorderStampFormats(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).stampFormat.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((f) => f.id));
  if (
    orderedIds.length !== existingIds.size ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's formats.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.stampFormat.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
