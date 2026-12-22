import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import {
  checkPresetName,
  cleanListView,
  comparePresetNames,
  parseListView,
  parseRefs,
  referencedIds,
  refLabelKey,
  type ListKey,
  type ListView,
  type ListViewRefKind,
  type RefLabels,
} from "./list-views";

// Filter presets (#2487) — the database half. The view itself, and every rule about what it holds,
// is `list-views.ts`; this file stores it per collection and per list, and answers one question the
// browser cannot: which of the records a preset names are still in the collection.
//
// **The labels.** A preset naming a record deleted since applies without it and says so — and the
// record is gone, so its name has to have been kept: `labels` holds, at every save and update, the
// name each referenced record had then.

export class ListPresetNameTakenError extends Error {
  constructor() {
    super("A preset with this name already exists on this list.");
  }
}

export class ListPresetInvalidNameError extends Error {}

export interface ListPresetData {
  id: string;
  name: string;
  /** The view with every record that no longer exists taken out — what applying lays down. */
  view: ListView;
  /** A line per record taken out, for the note applying shows. */
  dropped: string[];
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Refuses a preset that is not one of the caller's own collection. */
async function assertPreset(ownerId: string, collectionId: string, presetId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const preset = await collectionDb(collectionId).listPreset.findFirst({
    where: { id: presetId, collectionId },
    select: { id: true },
  });
  if (!preset) throw new Error("Preset not found or access denied.");
}

/** An issue or a stamp can be nameless; the note then says only what kind of record went. */
type Named = { id: string; name: string | null };

/** The records of one kind among `ids` that still count — by id, with their names. */
async function lookUp(
  tx: DbTransaction,
  collectionId: string,
  kind: ListViewRefKind,
  ids: string[]
): Promise<Named[]> {
  const where = { collectionId, id: { in: ids } };
  const select = { id: true, name: true } as const;
  switch (kind) {
    case "area":
      return tx.collectionArea.findMany({ where, select });
    case "tag":
      return tx.tag.findMany({ where, select });
    case "platform":
      return tx.platform.findMany({ where, select });
    case "offerPlatform":
      // A switched-off platform leaves the pickers (#1955), and the filters asking about offers on a
      // platform ignore it — so a preset naming one would narrow by nothing the list honours.
      return tx.platform.findMany({ where: { ...where, enabled: true }, select });
    case "condition":
      return tx.stampCondition.findMany({ where, select });
    case "format":
      return tx.stampFormat.findMany({ where, select });
    case "subtype":
      return tx.stampSubtype.findMany({ where, select });
    case "issueFormat":
      return tx.stampIssueFormat.findMany({ where, select });
    case "color":
      return tx.stampColor.findMany({ where, select });
    case "watermark":
      return tx.stampWatermark.findMany({ where, select });
    case "paper":
      return tx.stampPaper.findMany({ where, select });
    case "printing":
      return tx.stampPrinting.findMany({ where, select });
    case "certificateStatus":
      return tx.certificateStatus.findMany({ where, select });
    case "fault":
      return tx.fault.findMany({ where, select });
    case "location":
      return tx.location.findMany({ where, select });
    case "contact":
      return tx.contact.findMany({ where, select });
    case "issue":
      return tx.issue.findMany({ where, select });
    case "stamp":
      return tx.stamp.findMany({ where, select });
    case "facebookGroup":
      return tx.facebookGroup.findMany({ where: { ...where, archivedAt: null }, select });
    case "supply":
      return tx.packingSupply.findMany({ where, select });
  }
}

async function lookUpAll(
  collectionId: string,
  wanted: Map<ListViewRefKind, Set<string>>
): Promise<Map<ListViewRefKind, Map<string, string | null>>> {
  const found = new Map<ListViewRefKind, Map<string, string | null>>();
  if (wanted.size === 0) return found;
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [kind, ids] of wanted) {
      const rows = await lookUp(tx, collectionId, kind, [...ids]);
      found.set(kind, new Map(rows.map((r) => [r.id, r.name])));
    }
  });
  return found;
}

/** The names the referenced records have now — kept with the preset for the note. */
async function labelsFor(
  collectionId: string,
  view: ListView,
  refs: Record<string, ListViewRefKind>
): Promise<RefLabels> {
  const found = await lookUpAll(collectionId, referencedIds(view, refs));
  const labels: RefLabels = {};
  for (const [kind, names] of found) {
    for (const [id, name] of names) if (name) labels[refLabelKey(kind, id)] = name;
  }
  return labels;
}

function nameOrThrow(raw: string): string {
  const checked = checkPresetName(raw);
  if ("error" in checked) throw new ListPresetInvalidNameError(checked.error);
  return checked.name;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** One list's presets, by name, each with what applying it would drop. */
export async function listListPresets(
  ownerId: string,
  collectionId: string,
  list: ListKey
): Promise<ListPresetData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).listPreset.findMany({
    where: { collectionId, list },
    select: { id: true, name: true, view: true, refs: true, labels: true },
  });
  const parsed = rows.map((r) => ({
    id: r.id,
    name: r.name,
    view: parseListView(r.view),
    refs: parseRefs(r.refs),
    labels: (r.labels && typeof r.labels === "object" ? r.labels : {}) as RefLabels,
  }));
  const wanted = new Map<ListViewRefKind, Set<string>>();
  for (const p of parsed) {
    for (const [kind, ids] of referencedIds(p.view, p.refs)) {
      let set = wanted.get(kind);
      if (!set) wanted.set(kind, (set = new Set()));
      for (const id of ids) set.add(id);
    }
  }
  const found = await lookUpAll(collectionId, wanted);
  return parsed
    .map((p) => {
      const { view, dropped } = cleanListView(
        p.view,
        p.refs,
        (kind, id) => found.get(kind)?.has(id) ?? false,
        p.labels
      );
      return { id: p.id, name: p.name, view, dropped };
    })
    .sort((a, b) => comparePresetNames(a.name, b.name));
}

/** Saves the view as a new preset on the list. */
export async function createListPreset(
  ownerId: string,
  collectionId: string,
  list: ListKey,
  data: { name: string; view: unknown; refs: unknown }
): Promise<{ id: string }> {
  await assertCollectionOwner(ownerId, collectionId);
  const name = nameOrThrow(data.name);
  const view = parseListView(data.view);
  const refs = parseRefs(data.refs);
  const labels = await labelsFor(collectionId, view, refs);
  try {
    return await collectionDb(collectionId).listPreset.create({
      data: {
        collectionId,
        list,
        name,
        view: view as unknown as Prisma.InputJsonValue,
        refs,
        labels,
      },
      select: { id: true },
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new ListPresetNameTakenError();
    throw err;
  }
}

/** Overwrites a preset's view with the one on screen (*Update*). */
export async function updateListPresetView(
  ownerId: string,
  collectionId: string,
  presetId: string,
  data: { view: unknown; refs: unknown }
): Promise<void> {
  await assertPreset(ownerId, collectionId, presetId);
  const view = parseListView(data.view);
  const refs = parseRefs(data.refs);
  const labels = await labelsFor(collectionId, view, refs);
  await collectionDb(collectionId).listPreset.update({
    where: { id: presetId },
    data: { view: view as unknown as Prisma.InputJsonValue, refs, labels },
  });
}

export async function renameListPreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  rawName: string
): Promise<void> {
  await assertPreset(ownerId, collectionId, presetId);
  const name = nameOrThrow(rawName);
  try {
    await collectionDb(collectionId).listPreset.update({ where: { id: presetId }, data: { name } });
  } catch (err) {
    if (isUniqueViolation(err)) throw new ListPresetNameTakenError();
    throw err;
  }
}

export async function deleteListPreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<void> {
  await assertPreset(ownerId, collectionId, presetId);
  await collectionDb(collectionId).listPreset.delete({ where: { id: presetId } });
}
