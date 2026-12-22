import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { assertAlbumFrameOrnament } from "./album-ornament-store";
import { copyName } from "./template-copy-name";
import {
  asAlbumBorderStyle,
  asAlbumBoxBorderStyle,
  asAlbumLabelPosition,
  asAlbumTitlePlacement,
  asAlbumFooterPlacement,
  asAlbumVerticalPlacement,
  albumRenderPreset,
  type AlbumRenderPreset,
  type AlbumTemplateInput,
} from "./album-template-rules";

// The collection's album templates (#766) — `ref-card-templates.ts`'s shape, with
// `collage-templates.ts`'s seeding semantics.
//
// **Seeded, never referenced** (#308). Choosing a template on an album copies its values onto the
// album (#767); no album points back here. So a template stays freely deletable, there is no in-use
// check to make, and editing one changes nothing that has already been planned — which is the whole
// point, because the thing already planned may be in a binder with stamps glued to it.
//
// The values themselves are `AlbumRenderPreset` from the pure rules module. This file only moves
// them; every decision about what is a valid preset lives there.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** The row, of this collection, with the collection the caller's own. */
async function assertTemplateOwner(ownerId: string, collectionId: string, templateId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const found = await collectionDb(collectionId).albumTemplate.count({
    where: { id: templateId, collectionId },
  });
  if (found === 0) throw new Error("Album template not found.");
}

/** Raised on `@@unique([collectionId, name])` — its own error rather than the generic "please try
 *  again" a constraint violation otherwise becomes (`RefCardTemplateNameTakenError`'s rule, #569).
 *  A template is picked by name when an album seeds from it, so two of one name is a dictionary
 *  nobody can read. */
export class AlbumTemplateNameTakenError extends Error {
  constructor(name: string) {
    super(`An album template called "${name}" already exists.`);
    this.name = "AlbumTemplateNameTakenError";
  }
}

export interface AlbumTemplateData extends AlbumRenderPreset {
  id: string;
  name: string;
}

const TEMPLATE_SELECT = {
  id: true,
  name: true,
  pageWidthMm: true,
  pageHeightMm: true,
  marginTopMm: true,
  marginRightMm: true,
  marginBottomMm: true,
  marginLeftMm: true,
  blocksPerBand: true,
  blockGapMm: true,
  borderStyle: true,
  borderWidthMm: true,
  borderInsetMm: true,
  borderGapMm: true,
  frameOrnament: true,
  frameOrnamentSizeMm: true,
  verticalPlacement: true,
  titlePlacement: true,
  titleFrameGapMm: true,
  footerPlacement: true,
  footerOffsetMm: true,
  footerFrameGapMm: true,
  boxGapXMm: true,
  boxGapYMm: true,
  headingSpaceAboveMm: true,
  headingSpaceBelowMm: true,
  labelGapMm: true,
  titleSpaceAboveMm: true,
  titleSpaceBelowMm: true,
  chapterSpaceAboveMm: true,
  chapterSpaceBelowMm: true,
  subheadingSpaceAboveMm: true,
  subheadingSpaceBelowMm: true,
  verticalClearanceMm: true,
  horizontalMarginMm: true,
  titleFace: true,
  titleSizePt: true,
  printTitle: true,
  chapterFace: true,
  chapterSizePt: true,
  headingFace: true,
  headingSizePt: true,
  subheadingFace: true,
  subheadingSizePt: true,
  labelFace: true,
  labelSizePt: true,
  footerFace: true,
  footerSizePt: true,
  boxBorderStyle: true,
  boxBorderWidthMm: true,
  labelPosition: true,
  printPhotos: true,
  photoOpacityPercent: true,
  chapterTemplate: true,
  checklistTemplate: true,
  boxLabelTemplate: true,
  footerTemplate: true,
} satisfies Prisma.AlbumTemplateSelect;

type TemplateRow = Prisma.AlbumTemplateGetPayload<{ select: typeof TEMPLATE_SELECT }>;

/** The six choice columns come back as `string`; everything else is already its own type. */
function toData(row: TemplateRow): AlbumTemplateData {
  return {
    ...row,
    borderStyle: asAlbumBorderStyle(row.borderStyle),
    boxBorderStyle: asAlbumBoxBorderStyle(row.boxBorderStyle),
    labelPosition: asAlbumLabelPosition(row.labelPosition),
    verticalPlacement: asAlbumVerticalPlacement(row.verticalPlacement),
    titlePlacement: asAlbumTitlePlacement(row.titlePlacement),
    footerPlacement: asAlbumFooterPlacement(row.footerPlacement),
  };
}

/** The collection's templates, ordered by name — the collage and ref-card templates' order, and for
 *  the same reason: a handful of named presets, picked by name. */
export async function getAlbumTemplates(
  ownerId: string,
  collectionId: string
): Promise<AlbumTemplateData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).albumTemplate.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: TEMPLATE_SELECT,
  });
  return rows.map(toData);
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new AlbumTemplateNameTakenError(name);
  }
  throw err;
}

/** One template of the collection, or null when it is not one of its — the Settings page's preview
 *  of a stored template (#1474), which is planned from the row rather than from a form. */
export async function getAlbumTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string
): Promise<AlbumTemplateData | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await collectionDb(collectionId).albumTemplate.findFirst({
    where: { id: templateId, collectionId },
    select: TEMPLATE_SELECT,
  });
  return row ? toData(row) : null;
}

/** Creates a template and answers its id, so the page that made it can select it (#1474). */
export async function createAlbumTemplate(
  ownerId: string,
  collectionId: string,
  data: AlbumTemplateInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertAlbumFrameOrnament(collectionId, data.frameOrnament);
  try {
    const created = await collectionDb(collectionId).albumTemplate.create({
      data: { collectionId, ...data },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    rethrowNameClash(err, data.name);
  }
}

/** A copy of a template under the first free *(copy)* name, answering the copy's id (#1474). Every
 *  value is carried over as stored — the ornament included, which is the collection's own and so
 *  still valid — and nothing links the two afterwards, the same rule an album's copy lives under. */
export async function duplicateAlbumTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string
): Promise<string> {
  await assertTemplateOwner(ownerId, collectionId, templateId);
  const source = await collectionDb(collectionId).albumTemplate.findUniqueOrThrow({
    where: { id: templateId, collectionId },
    select: TEMPLATE_SELECT,
  });
  const siblings = await collectionDb(collectionId).albumTemplate.findMany({
    where: { collectionId },
    select: { name: true },
  });
  const copy = copyName(source.name, siblings.map((t) => t.name));
  try {
    const created = await collectionDb(collectionId).albumTemplate.create({
      // The preset alone, through the one list of what a preset holds (#766) — never the row's own
      // id or timestamps.
      data: { collectionId, name: copy, ...albumRenderPreset(toData(source)) },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    rethrowNameClash(err, copy);
  }
}

/** Updates a template. Nothing that was seeded from it changes — an album carries its own copy of
 *  these values (#767), which is the rule this whole model exists under. */
export async function updateAlbumTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string,
  data: AlbumTemplateInput
): Promise<void> {
  await assertTemplateOwner(ownerId, collectionId, templateId);
  await assertAlbumFrameOrnament(collectionId, data.frameOrnament);
  try {
    await collectionDb(collectionId).albumTemplate.update({
      where: { id: templateId, collectionId },
      data,
    });
  } catch (err) {
    rethrowNameClash(err, data.name);
  }
}

/** Deletes a template. No in-use check, because nothing is ever in use: an album holds a copy, not
 *  a reference. */
export async function deleteAlbumTemplate(
  ownerId: string,
  collectionId: string,
  templateId: string
): Promise<void> {
  await assertTemplateOwner(ownerId, collectionId, templateId);
  await collectionDb(collectionId).albumTemplate.delete({
    where: { id: templateId, collectionId },
  });
}
