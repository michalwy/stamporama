import "server-only";
import { collectionDb } from "./db-handles";
import type { CollageTemplateInput } from "./collage-template-rules";
import { copyName } from "./template-copy-name";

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

async function assertTemplate(collectionId: string, templateId: string): Promise<void> {
  const template = await collectionDb(collectionId).collageTemplate.findFirst({
    where: { id: templateId, collectionId },
    select: { id: true },
  });
  if (!template) throw new Error("Collage template not found.");
}

export interface CollageTemplateData {
  id: string;
  name: string;
  /** `fixed` | `auto` (#413) — how `rows` / `columns` are read. */
  gridMode: string;
  /** `landscape` | `portrait` | `square` (#1699) — the shape `auto` aims at. */
  gridShape: string;
  /** Whether a cell holds a stamp's front and back side by side (#694). */
  pairSides: boolean;
  rows: number;
  columns: number;
  gapPercent: number;
  background: string;
  labelPercent: number;
}

/** The collection's collage templates (#307), ordered by name. */
export async function getCollageTemplates(
  ownerId: string,
  collectionId: string
): Promise<CollageTemplateData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).collageTemplate.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      gridMode: true,
      gridShape: true,
      pairSides: true,
      rows: true,
      columns: true,
      gapPercent: true,
      background: true,
      labelPercent: true,
    },
  });
}

/** Creates a template and answers its id, so the page that made it can select it (#1477). */
export async function createCollageTemplate(
  ownerId: string,
  collectionId: string,
  data: CollageTemplateInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const created = await collectionDb(collectionId).collageTemplate.create({
    data: { collectionId, ...data },
    select: { id: true },
  });
  return created.id;
}

/** A copy of a template under the first free *(copy)* name, answering the copy's id (#1477) — the
 *  album templates' Duplicate (#1474), for the shape the two pages share. Every value is carried
 *  over; nothing links the two afterwards, and no platform's default moves to the copy. */
export async function duplicateCollageTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertTemplate(collectionId, templateId);
  const source = await collectionDb(collectionId).collageTemplate.findUniqueOrThrow({
    where: { id: templateId, collectionId },
    select: {
      name: true,
      gridMode: true,
      gridShape: true,
      pairSides: true,
      rows: true,
      columns: true,
      gapPercent: true,
      background: true,
      labelPercent: true,
    },
  });
  const siblings = await collectionDb(collectionId).collageTemplate.findMany({
    where: { collectionId },
    select: { name: true },
  });
  const created = await collectionDb(collectionId).collageTemplate.create({
    data: { ...source, collectionId, name: copyName(source.name, siblings.map((t) => t.name)) },
    select: { id: true },
  });
  return created.id;
}

export async function updateCollageTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string,
  data: CollageTemplateInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertTemplate(collectionId, templateId);
  await collectionDb(collectionId).collageTemplate.update({ where: { id: templateId, collectionId }, data });
}

/**
 * Deletes a template. No offer references it: a template seeds its numbers onto an offer (#308)
 * rather than being pointed at, so deleting one cannot affect offers already prepared and there is
 * no in-use check to make. A platform pointing at it as its default (`Contact.defaultCollageTemplateId`)
 * is `onDelete: SetNull` — it simply loses its default and new offers start without collage numbers.
 */
export async function deleteCollageTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertTemplate(collectionId, templateId);
  await collectionDb(collectionId).collageTemplate.delete({ where: { id: templateId, collectionId } });
}
