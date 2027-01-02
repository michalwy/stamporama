import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import type { Prisma } from "@/generated/prisma/client";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";
import {
  STAMP_ATTRIBUTE_KINDS,
  type StampAttributeKind,
  type StampAttributeLabels,
} from "./stamp-attribute-kinds";
import { normalizeColnectAttribute } from "./colnect-attributes";
import { formatSizeMm, type StampSizeFields } from "./stamp-size";
import { NotFoundError } from "./platform/not-found";

// The four stamp-attribute dictionaries (#71/#72). Each is `StampSubtype`'s shape with the
// behaviour stripped — no `actsAsVariant`, no `isDefault` — so one module serves all four and
// dispatches over the kind: the lifecycle (append at the end, rename, reorder, delete refused
// while a stamp references the row, per-language names) is the same for a colour as for a paper,
// and only the Prisma delegate differs. Nothing is seeded into a new collection: unlike a
// condition there is no "usual colour", a stamp that states none simply has none.

/** The one translatable column (#72) — none of the four has an abbreviation. */
export const STAMP_ATTRIBUTE_TRANSLATION_FIELDS = ["name"] as const;

/**
 * What every read model selects to draw a stamp's attributes (#736/#737): the two printed strings,
 * and the four dictionary rows by name rather than by id. Selected as a fragment so the stamp list,
 * the issue tree and anything reaching for them later ask for the same six columns — and so a fifth
 * dictionary is one entry here rather than a hunt through the funnels.
 */
export const STAMP_ATTRIBUTE_DISPLAY_SELECT = {
  denomination: true,
  perforation: true,
  inscriptions: true,
  color: { select: { name: true } },
  watermark: { select: { name: true } },
  paper: { select: { name: true } },
  printing: { select: { name: true } },
} as const;

/** The size columns (#763), a fragment of their own rather than part of the six above: they are
 * numbers where those are names, they are drawn as one figure rather than as two rows, and a read
 * model that has no use for a box should not have to carry them. */
export const STAMP_SIZE_SELECT = { widthMm: true, heightMm: true } as const;

/** A selected stamp's size as the screens want it — `Decimal` turned into the plain numbers every
 * pure rule and every layout in the app is written against. */
export function stampSizeFields(row: {
  widthMm: Prisma.Decimal | null;
  heightMm: Prisma.Decimal | null;
}): StampSizeFields {
  return {
    widthMm: row.widthMm === null ? null : row.widthMm.toNumber(),
    heightMm: row.heightMm === null ? null : row.heightMm.toNumber(),
  };
}

/** The shape {@link STAMP_ATTRIBUTE_DISPLAY_SELECT} returns. */
export interface StampAttributeDisplayRow {
  denomination: string | null;
  perforation: string | null;
  /** Optional: a read model that selects the six without it still types (#3265). */
  inscriptions?: string | null;
  color: { name: string } | null;
  watermark: { name: string } | null;
  paper: { name: string } | null;
  printing: { name: string } | null;
}

/** A selected stamp's attributes as the screens want them (mirrors `subtypeLabel`). The default
 * language's name is what a list and a detail card read; the per-language names are listing text
 * and belong to the listing tokens (#738), not here. */
export function stampAttributeLabels(row: StampAttributeDisplayRow): StampAttributeLabels {
  return {
    denomination: row.denomination,
    perforation: row.perforation,
    inscriptions: row.inscriptions ?? null,
    color: row.color?.name ?? null,
    watermark: row.watermark?.name ?? null,
    paper: row.paper?.name ?? null,
    printing: row.printing?.name ?? null,
  };
}

/** The six values as stored — ids, not names — for seeding the stamp form's own fields (#736). */
export interface StampAttributeValues {
  denomination: string | null;
  perforation: string | null;
  /** What is printed on the stamp (#3265). */
  inscriptions: string | null;
  colorId: string | null;
  watermarkId: string | null;
  paperId: string | null;
  printingId: string | null;
  /** The issue format (#2439), or null for an ordinary stamp. */
  issueFormatId: string | null;
  /** The size (#763) as the field shows it — `21.5`, not `21.5000` — because the form's own state
   * is text and a number that round-trips through the input as a different string would look to
   * the collector like an edit they did not make. */
  widthMm: string | null;
  heightMm: string | null;
}

/**
 * One stamp's stored attribute values, fetched **by id** the way the subtype assignment and the
 * photos are (#736) — so no caller's row shape has to carry six more fields just to open the edit
 * dialog over it. A stamp that is not the collection's is not found.
 */
export async function getStampAttributeValues(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<StampAttributeValues> {
  await assertCollectionOwner(ownerId, collectionId);
  const stamp = await collectionDb(collectionId).stamp.findFirst({
    where: { id: stampId, collectionId },
    select: {
      denomination: true,
      perforation: true,
      inscriptions: true,
      colorId: true,
      watermarkId: true,
      paperId: true,
      printingId: true,
      issueFormatId: true,
      ...STAMP_SIZE_SELECT,
    },
  });
  if (!stamp) throw new NotFoundError("Stamp not found.");
  const size = stampSizeFields(stamp);
  return {
    denomination: stamp.denomination,
    perforation: stamp.perforation,
    inscriptions: stamp.inscriptions,
    colorId: stamp.colorId,
    watermarkId: stamp.watermarkId,
    paperId: stamp.paperId,
    printingId: stamp.printingId,
    issueFormatId: stamp.issueFormatId,
    widthMm: size.widthMm === null ? null : formatSizeMm(size.widthMm),
    heightMm: size.heightMm === null ? null : formatSizeMm(size.heightMm),
  };
}

export interface StampAttributeData {
  id: string;
  /** Default-language name; {@link nameByLanguage} overrides it per language. */
  name: string;
  /** Per-language overrides of {@link name}, keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear. */
  nameByLanguage: Record<string, string>;
  /** What Colnect prints for this value (#739), or null while nothing is mapped — the fourth of the
   * Settings → Colnect translations, and what lets a catalogue page fill this attribute. */
  colnectValue: string | null;
  sortOrder: number;
}

/** Every dictionary of the collection at once — what the Settings tab and a stamp form read. */
export type StampAttributeLists = Record<StampAttributeKind, StampAttributeData[]>;

interface AttributeRow {
  id: string;
  name: string;
  colnectValue: string | null;
  sortOrder: number;
  translations: { language: string; name: string | null }[];
}

/** The per-kind Prisma calls, and nothing else: every rule lives in the functions below. Each is
 * given the collection's handle, or a transaction of it, as `db`. */
interface AttributeStore {
  list(db: DbTransaction, collectionId: string): Promise<AttributeRow[]>;
  find(db: DbTransaction, id: string): Promise<{ collectionId: string } | null>;
  ids(db: DbTransaction, collectionId: string): Promise<{ id: string }[]>;
  lastSortOrder(db: DbTransaction, collectionId: string): Promise<number | null>;
  create(db: DbTransaction, data: { collectionId: string; name: string; sortOrder: number }): Promise<{ id: string }>;
  rename(db: DbTransaction, id: string, name: string): Promise<unknown>;
  setSortOrder(db: DbTransaction, id: string, sortOrder: number): Promise<unknown>;
  remove(db: DbTransaction, id: string): Promise<unknown>;
  /** How many stamps reference the row — the count behind a refused delete. */
  stampsUsing(db: DbTransaction, id: string): Promise<number>;
  /** What Colnect calls this row (#739). Blank is stored as null: unmapped and cleared are one
   * state, the rule every other optional text in the app follows. */
  setColnectValue(db: DbTransaction, id: string, colnectValue: string | null): Promise<unknown>;
  /** The rows of one collection with their mapped values, for the uniqueness check below. */
  mapped(db: DbTransaction, collectionId: string): Promise<{ id: string; colnectValue: string | null }[]>;
  upsertTranslation(db: DbTransaction, id: string, language: string, name: string | null): Promise<unknown>;
  removeTranslation(db: DbTransaction, id: string, language: string): Promise<unknown>;
}

const LIST_SELECT = {
  id: true,
  name: true,
  colnectValue: true,
  sortOrder: true,
  translations: { select: { language: true, name: true } },
} as const;

const STORES: Readonly<Record<StampAttributeKind, AttributeStore>> = {
  color: {
    list: (db, collectionId) =>
      db.stampColor.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: LIST_SELECT }),
    find: (db, id) => db.stampColor.findUnique({ where: { id }, select: { collectionId: true } }),
    ids: (db, collectionId) => db.stampColor.findMany({ where: { collectionId }, select: { id: true } }),
    lastSortOrder: async (db, collectionId) =>
      (await db.stampColor.findFirst({ where: { collectionId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } }))?.sortOrder ?? null,
    create: (db, data) => db.stampColor.create({ data, select: { id: true } }),
    rename: (db, id, name) => db.stampColor.update({ where: { id }, data: { name } }),
    setSortOrder: (db, id, sortOrder) => db.stampColor.update({ where: { id }, data: { sortOrder } }),
    remove: (db, id) => db.stampColor.delete({ where: { id } }),
    stampsUsing: (db, id) => db.stamp.count({ where: { colorId: id } }),
    setColnectValue: (db, id, colnectValue) =>
      db.stampColor.update({ where: { id }, data: { colnectValue } }),
    mapped: (db, collectionId) =>
      db.stampColor.findMany({
        where: { collectionId },
        select: { id: true, colnectValue: true },
      }),
    upsertTranslation: (db, stampColorId, language, name) =>
      db.stampColorTranslation.upsert({
        where: { stampColorId_language: { stampColorId, language } },
        create: { stampColorId, language, name },
        update: { name },
      }),
    removeTranslation: (db, stampColorId, language) =>
      db.stampColorTranslation.deleteMany({ where: { stampColorId, language } }),
  },
  watermark: {
    list: (db, collectionId) =>
      db.stampWatermark.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: LIST_SELECT }),
    find: (db, id) => db.stampWatermark.findUnique({ where: { id }, select: { collectionId: true } }),
    ids: (db, collectionId) => db.stampWatermark.findMany({ where: { collectionId }, select: { id: true } }),
    lastSortOrder: async (db, collectionId) =>
      (await db.stampWatermark.findFirst({ where: { collectionId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } }))?.sortOrder ?? null,
    create: (db, data) => db.stampWatermark.create({ data, select: { id: true } }),
    rename: (db, id, name) => db.stampWatermark.update({ where: { id }, data: { name } }),
    setSortOrder: (db, id, sortOrder) => db.stampWatermark.update({ where: { id }, data: { sortOrder } }),
    remove: (db, id) => db.stampWatermark.delete({ where: { id } }),
    stampsUsing: (db, id) => db.stamp.count({ where: { watermarkId: id } }),
    setColnectValue: (db, id, colnectValue) =>
      db.stampWatermark.update({ where: { id }, data: { colnectValue } }),
    mapped: (db, collectionId) =>
      db.stampWatermark.findMany({
        where: { collectionId },
        select: { id: true, colnectValue: true },
      }),
    upsertTranslation: (db, stampWatermarkId, language, name) =>
      db.stampWatermarkTranslation.upsert({
        where: { stampWatermarkId_language: { stampWatermarkId, language } },
        create: { stampWatermarkId, language, name },
        update: { name },
      }),
    removeTranslation: (db, stampWatermarkId, language) =>
      db.stampWatermarkTranslation.deleteMany({ where: { stampWatermarkId, language } }),
  },
  paper: {
    list: (db, collectionId) =>
      db.stampPaper.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: LIST_SELECT }),
    find: (db, id) => db.stampPaper.findUnique({ where: { id }, select: { collectionId: true } }),
    ids: (db, collectionId) => db.stampPaper.findMany({ where: { collectionId }, select: { id: true } }),
    lastSortOrder: async (db, collectionId) =>
      (await db.stampPaper.findFirst({ where: { collectionId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } }))?.sortOrder ?? null,
    create: (db, data) => db.stampPaper.create({ data, select: { id: true } }),
    rename: (db, id, name) => db.stampPaper.update({ where: { id }, data: { name } }),
    setSortOrder: (db, id, sortOrder) => db.stampPaper.update({ where: { id }, data: { sortOrder } }),
    remove: (db, id) => db.stampPaper.delete({ where: { id } }),
    stampsUsing: (db, id) => db.stamp.count({ where: { paperId: id } }),
    setColnectValue: (db, id, colnectValue) =>
      db.stampPaper.update({ where: { id }, data: { colnectValue } }),
    mapped: (db, collectionId) =>
      db.stampPaper.findMany({
        where: { collectionId },
        select: { id: true, colnectValue: true },
      }),
    upsertTranslation: (db, stampPaperId, language, name) =>
      db.stampPaperTranslation.upsert({
        where: { stampPaperId_language: { stampPaperId, language } },
        create: { stampPaperId, language, name },
        update: { name },
      }),
    removeTranslation: (db, stampPaperId, language) =>
      db.stampPaperTranslation.deleteMany({ where: { stampPaperId, language } }),
  },
  printing: {
    list: (db, collectionId) =>
      db.stampPrinting.findMany({ where: { collectionId }, orderBy: { sortOrder: "asc" }, select: LIST_SELECT }),
    find: (db, id) => db.stampPrinting.findUnique({ where: { id }, select: { collectionId: true } }),
    ids: (db, collectionId) => db.stampPrinting.findMany({ where: { collectionId }, select: { id: true } }),
    lastSortOrder: async (db, collectionId) =>
      (await db.stampPrinting.findFirst({ where: { collectionId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } }))?.sortOrder ?? null,
    create: (db, data) => db.stampPrinting.create({ data, select: { id: true } }),
    rename: (db, id, name) => db.stampPrinting.update({ where: { id }, data: { name } }),
    setSortOrder: (db, id, sortOrder) => db.stampPrinting.update({ where: { id }, data: { sortOrder } }),
    remove: (db, id) => db.stampPrinting.delete({ where: { id } }),
    stampsUsing: (db, id) => db.stamp.count({ where: { printingId: id } }),
    setColnectValue: (db, id, colnectValue) =>
      db.stampPrinting.update({ where: { id }, data: { colnectValue } }),
    mapped: (db, collectionId) =>
      db.stampPrinting.findMany({
        where: { collectionId },
        select: { id: true, colnectValue: true },
      }),
    upsertTranslation: (db, stampPrintingId, language, name) =>
      db.stampPrintingTranslation.upsert({
        where: { stampPrintingId_language: { stampPrintingId, language } },
        create: { stampPrintingId, language, name },
        update: { name },
      }),
    removeTranslation: (db, stampPrintingId, language) =>
      db.stampPrintingTranslation.deleteMany({ where: { stampPrintingId, language } }),
  },
};

/** Refuse a row that is not one of the caller's own collection. */
async function assertAttribute(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await STORES[kind].find(collectionDb(collectionId), attributeId);
  if (row?.collectionId !== collectionId) throw new NotFoundError("Stamp attribute not found.");
}

function toData(row: AttributeRow): StampAttributeData {
  return {
    id: row.id,
    name: row.name,
    nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
    colnectValue: row.colnectValue,
    sortOrder: row.sortOrder,
  };
}

/** One dictionary, in display order. */
export async function getStampAttributes(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind
): Promise<StampAttributeData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return (await STORES[kind].list(collectionDb(collectionId), collectionId)).map(toData);
}

/** All four dictionaries, in display order — one owner check, four reads in one transaction. */
export async function getStampAttributeLists(
  ownerId: string,
  collectionId: string
): Promise<StampAttributeLists> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).$transaction(async (tx) => {
    const lists: Partial<StampAttributeLists> = {};
    for (const kind of STAMP_ATTRIBUTE_KINDS) {
      lists[kind] = (await STORES[kind].list(tx, collectionId)).map(toData);
    }
    return lists as StampAttributeLists;
  });
}

/** Whether the dictionary still has this row, and has it in this collection. */
export async function stampAttributeExists(collectionId: string, kind: StampAttributeKind, attributeId: string): Promise<boolean> {
  return (await STORES[kind].find(collectionDb(collectionId), attributeId))?.collectionId === collectionId;
}

/**
 * Say what Colnect prints for one dictionary row (#739) — the Settings → Colnect mapping, written
 * one select at a time exactly as the condition mapping is (#404).
 *
 * Blank clears it, so *unmapped* and *cleared* are one state. Two rows of one dictionary may not
 * claim the same Colnect word — the fill would then depend on which row the database happened to
 * hand back — and the check is made **here** as well as by the unique index, because a collision is
 * an ordinary thing for a collector to type and deserves a sentence rather than a constraint error.
 * It compares the way the fill does (trimmed, whitespace collapsed, case-insensitive), so a mapping
 * the database would accept but the lookup could not tell apart is refused too.
 */
export async function setStampAttributeColnectValue(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string,
  colnectValue: string
): Promise<void> {
  await assertAttribute(ownerId, collectionId, kind, attributeId);
  const value = colnectValue.trim();
  if (value) {
    const key = normalizeColnectAttribute(value);
    const clash = (await STORES[kind].mapped(collectionDb(collectionId), collectionId)).find(
      (r) => r.id !== attributeId && normalizeColnectAttribute(r.colnectValue) === key
    );
    if (clash) throw new Error("Another value in this list is already mapped to that Colnect word.");
  }
  await STORES[kind].setColnectValue(collectionDb(collectionId), attributeId, value || null);
}

/**
 * The three calls the gap-fill path makes on one dictionary row (#299/#738), narrowed out of
 * {@link STORES}.
 *
 * Since #738 a listing text can print a stamp's colour, watermark, paper and printing method, so a
 * missing translation on one of those rows is reported in the title preview like every other — and
 * filled from the offer dialog, which is `entity-translations.ts`' job. It addresses these four
 * tables through the very delegates every other attribute write uses rather than restating them,
 * so a fifth dictionary stays one entry in one table here.
 */
export function stampAttributeTranslationStore(
  kind: StampAttributeKind
): Pick<AttributeStore, "find" | "upsertTranslation" | "removeTranslation"> {
  return STORES[kind];
}

/** Per-language `name` rows. Shared rules — blank clears the field, an all-blank language drops
 * the row, unlisted languages are untouched — live in {@link syncEntityTranslations}. */
async function syncAttributeTranslations(
  tx: DbTransaction,
  kind: StampAttributeKind,
  attributeId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  const store = STORES[kind];
  await syncEntityTranslations(values, {
    upsert: (language, fields) => store.upsertTranslation(tx, attributeId, language, fields.name ?? null).then(() => undefined),
    remove: (language) => store.removeTranslation(tx, attributeId, language).then(() => undefined),
  });
}

/** Appends a row to the dictionary: new rows land at the end, as in every other dictionary. */
export async function createStampAttribute(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  data: { name: string; translations?: TranslationValueMap }
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const store = STORES[kind];
  return collectionDb(collectionId).$transaction(async (tx) => {
    const last = await store.lastSortOrder(tx, collectionId);
    const created = await store.create(tx, {
      collectionId,
      name: data.name,
      sortOrder: last === null ? 0 : last + 1,
    });
    await syncAttributeTranslations(tx, kind, created.id, data.translations);
    return created.id;
  });
}

/** Renames a row, and rewrites its per-language names. */
export async function updateStampAttribute(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string,
  data: { name: string; translations?: TranslationValueMap }
): Promise<void> {
  await assertAttribute(ownerId, collectionId, kind, attributeId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await STORES[kind].rename(tx, attributeId, data.name);
    await syncAttributeTranslations(tx, kind, attributeId, data.translations);
  });
}

/**
 * Whether a stamp references the row and it therefore cannot be deleted. The database also
 * enforces this through the `onDelete: Restrict` FK; this check surfaces a friendly error before
 * the constraint fires.
 */
export async function isStampAttributeInUse(
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string
): Promise<boolean> {
  return (await STORES[kind].stampsUsing(collectionDb(collectionId), attributeId)) > 0;
}

export class StampAttributeInUseError extends Error {
  constructor() {
    super("Stamp attribute is in use by stamps.");
    this.name = "StampAttributeInUseError";
  }
}

export async function deleteStampAttribute(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string
): Promise<void> {
  await assertAttribute(ownerId, collectionId, kind, attributeId);
  if (await isStampAttributeInUse(collectionId, kind, attributeId)) {
    throw new StampAttributeInUseError();
  }
  await STORES[kind].remove(collectionDb(collectionId), attributeId);
}

/**
 * Persists a new display order. `orderedIds` must contain exactly the collection's rows of that
 * kind. Rewrites `sortOrder` to match array position.
 */
export async function reorderStampAttributes(
  ownerId: string,
  collectionId: string,
  kind: StampAttributeKind,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const store = STORES[kind];
  const existingIds = new Set((await store.ids(collectionDb(collectionId), collectionId)).map((r) => r.id));
  if (orderedIds.length !== existingIds.size || !orderedIds.every((id) => existingIds.has(id))) {
    throw new Error("Reorder list does not match the collection's rows.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) await store.setSortOrder(tx, id, i);
  });
}
