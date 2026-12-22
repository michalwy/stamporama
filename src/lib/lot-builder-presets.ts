import "server-only";
import { collectionDb } from "./db-handles";
import {
  LOT_RECIPE_KEYS,
  type LotRecipe,
} from "./lot-builder-criteria";
import type { DuplicatePolicy, SeriesPreference } from "./lot-builder-rules";
import { isOfferListingType } from "./offer-rules";

// Saved bulk-lot builder criteria (#773) — the database half.
//
// A preset is a **recipe**: how a lot of this kind is picked, with nothing about which lot. The
// vocabulary is `LotRecipe` in `lot-builder-criteria.ts` and the table's columns are that type
// spelled out; the reasoning for what is *not* in it — the area, the subtree scope, the seed, the
// pins, the rejections — and for the platform being in it (#1688) lives there and in the schema, not
// repeated here.
//
// Read **live** and never copied onto anything: what a preset produces is a query string, and the
// offer that query string commits records its own copies. So there is no in-use check and no
// snapshot — an edited preset simply builds the next lot differently, which is what editing it
// means.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertPreset(collectionId: string, presetId: string): Promise<void> {
  const preset = await collectionDb(collectionId).lotBuilderPreset.findFirst({
    where: { id: presetId, collectionId },
    select: { id: true },
  });
  if (!preset) throw new Error("Lot preset not found.");
}

/** What stands beside the ids of the two format axes: a copy, and a stamp, with no format. */
const NO_FORMAT = ["single", "stamp"];

/**
 * Refuse a recipe naming a condition, format, platform or group that is not the collection's. One that
 * a preset of the collection already names is let through: a condition or a platform deleted since is
 * kept as it was saved, and said where the preset is loaded (#1688). Deleted or another collection's is
 * not told apart: acting for one collection, neither is there to be seen (ADR-0095).
 */
async function assertRecipeCollection(
  collectionId: string,
  columns: ReturnType<typeof toColumns>
): Promise<void> {
  const db = collectionDb(collectionId);
  const among = (ids: readonly (string | null)[]) => ({
    where: { id: { in: ids.filter((id): id is string => !!id) }, collectionId },
    select: { id: true },
  });
  const [saved, ...here] = await Promise.all([
    db.lotBuilderPreset.findMany({
      where: { collectionId },
      select: { conditionIds: true, formatIds: true, issueFormatIds: true, platformId: true, facebookGroupId: true },
    }),
    db.stampCondition.findMany(among(columns.conditionIds)),
    db.stampFormat.findMany(among(columns.formatIds)),
    db.stampIssueFormat.findMany(among(columns.issueFormatIds)),
    db.platform.findMany(among([columns.platformId])),
    db.facebookGroup.findMany(among([columns.facebookGroupId])),
  ]);
  const idsOf = (row: (typeof saved)[number]) => [
    ...row.conditionIds,
    ...row.formatIds,
    ...row.issueFormatIds,
    row.platformId,
    row.facebookGroupId,
  ];
  const known = new Set([...NO_FORMAT, ...here.flat().map((row) => row.id), ...saved.flatMap(idsOf)]);
  if (idsOf(columns).some((id) => id && !known.has(id))) {
    throw new Error("These criteria name something that is not in this collection.");
  }
}

export interface LotBuilderPresetData {
  id: string;
  name: string;
  recipe: LotRecipe;
}

/** The columns, as Prisma hands them back. `Decimal` on the money axes, so they come out as objects
 *  and have to be turned into the plain numbers the criteria are made of. */
const SELECT = {
  id: true,
  name: true,
  yearFrom: true,
  yearTo: true,
  conditionIds: true,
  formatIds: true,
  issueFormatIds: true,
  maxCatalogValue: true,
  countMin: true,
  countMax: true,
  valueMin: true,
  valueMax: true,
  series: true,
  duplicates: true,
  maxPerStamp: true,
  nameTemplate: true,
  descriptionTemplate: true,
  platformId: true,
  listingType: true,
  facebookGroupId: true,
} as const;

type PresetRow = {
  id: string;
  name: string;
  yearFrom: number | null;
  yearTo: number | null;
  conditionIds: string[];
  formatIds: string[];
  issueFormatIds: string[];
  maxCatalogValue: { toString(): string } | null;
  countMin: number | null;
  countMax: number | null;
  valueMin: { toString(): string } | null;
  valueMax: { toString(): string } | null;
  series: string;
  duplicates: string;
  maxPerStamp: number | null;
  nameTemplate: string | null;
  descriptionTemplate: string | null;
  platformId: string | null;
  listingType: string | null;
  facebookGroupId: string | null;
};

/** A stored `Decimal` as the criteria carry it: a plain finite number, or null. */
function decimal(value: { toString(): string } | null): number | null {
  if (value === null) return null;
  const parsed = Number(value.toString());
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * A stored preference as the rules read it. Anything outside the vocabulary reads as **neutral** —
 * the same fallback `parseLotBuilderRequest` applies to a stale link, and for the same reason: a
 * word the pick cannot act on is one the collector has not chosen.
 */
function series(raw: string): SeriesPreference {
  return raw === "preferComplete" || raw === "preferSingles" ? raw : "neutral";
}

function duplicates(raw: string): DuplicatePolicy {
  return raw === "preferDuplicates" ? raw : "neutral";
}

function toData(row: PresetRow): LotBuilderPresetData {
  return {
    id: row.id,
    name: row.name,
    recipe: {
      yearFrom: row.yearFrom,
      yearTo: row.yearTo,
      conditionIds: row.conditionIds,
      formatIds: row.formatIds,
      issueFormatIds: row.issueFormatIds,
      maxCatalogValue: decimal(row.maxCatalogValue),
      countMin: row.countMin,
      countMax: row.countMax,
      valueMin: decimal(row.valueMin),
      valueMax: decimal(row.valueMax),
      series: series(row.series),
      maxPerStamp: row.maxPerStamp,
      duplicates: duplicates(row.duplicates),
      nameTemplate: row.nameTemplate,
      descriptionTemplate: row.descriptionTemplate,
      // No platform is the empty id the criteria use for one, and takes the two choices that depend
      // on it with it — a type or a group with nothing to be the type or group *of* is not a choice.
      // A stale id is kept as it is: whether it still names a platform or an open group is judged
      // where the preset is loaded, which is where it has to be said (#1688).
      ...(row.platformId
        ? {
            platformId: row.platformId,
            listingType: isOfferListingType(row.listingType) ? row.listingType : null,
            facebookGroupId: row.facebookGroupId,
          }
        : { platformId: "", listingType: null, facebookGroupId: null }),
    },
  };
}

/** The recipe as columns. Written whole on every save, which is what makes an update mean *this is
 *  the preset now* rather than *merge this into whatever it used to say*. */
function toColumns(recipe: LotRecipe) {
  return {
    yearFrom: recipe.yearFrom,
    yearTo: recipe.yearTo,
    conditionIds: recipe.conditionIds,
    formatIds: recipe.formatIds,
    issueFormatIds: recipe.issueFormatIds,
    maxCatalogValue: recipe.maxCatalogValue,
    countMin: recipe.countMin,
    countMax: recipe.countMax,
    valueMin: recipe.valueMin,
    valueMax: recipe.valueMax,
    series: recipe.series,
    duplicates: recipe.duplicates,
    maxPerStamp: recipe.maxPerStamp,
    nameTemplate: recipe.nameTemplate,
    descriptionTemplate: recipe.descriptionTemplate,
    platformId: recipe.platformId || null,
    listingType: recipe.platformId ? recipe.listingType : null,
    facebookGroupId: recipe.platformId ? recipe.facebookGroupId : null,
  } satisfies Record<(typeof LOT_RECIPE_KEYS)[number], unknown>;
}

/** The collection's lot presets, ordered by name — the order the select draws them in. */
export async function getLotBuilderPresets(
  ownerId: string,
  collectionId: string
): Promise<LotBuilderPresetData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).lotBuilderPreset.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: SELECT,
  });
  return rows.map(toData);
}

export async function createLotBuilderPreset(
  ownerId: string,
  collectionId: string,
  name: string,
  recipe: LotRecipe
): Promise<LotBuilderPresetData> {
  await assertCollectionOwner(ownerId, collectionId);
  const columns = toColumns(recipe);
  await assertRecipeCollection(collectionId, columns);
  const row = await collectionDb(collectionId).lotBuilderPreset.create({
    data: { collectionId, name, ...columns },
    select: SELECT,
  });
  return toData(row);
}

/** Overwrite a preset with what is on screen. The name travels with it, so *Update* doubles as a
 *  rename and there is no second dialog for one text field. */
export async function updateLotBuilderPreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  name: string,
  recipe: LotRecipe
): Promise<LotBuilderPresetData> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPreset(collectionId, presetId);
  const columns = toColumns(recipe);
  await assertRecipeCollection(collectionId, columns);
  const row = await collectionDb(collectionId).lotBuilderPreset.update({
    where: { id: presetId, collectionId },
    data: { name, ...columns },
    select: SELECT,
  });
  return toData(row);
}

export async function deleteLotBuilderPreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPreset(collectionId, presetId);
  await collectionDb(collectionId).lotBuilderPreset.delete({ where: { id: presetId, collectionId } });
}
