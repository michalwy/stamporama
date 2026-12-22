import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { buildLocationPath } from "./location-path";
import { refSchemeShapeProblem } from "./ref-scheme";

// The collection's stockbook ref numbering schemes (#2928) — `ref-card-templates.ts`'s shape, with
// one difference that runs through the module: a scheme is **referenced**, not read once and
// forgotten. A location points at the scheme it numbers by, so editing one changes what every such
// location suggests next (the owner's decision, 2026-12-09) and a scheme in use cannot be deleted.
// Nothing already written changes on either: refs live on the copies.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertSchemeInCollection(collectionId: string, schemeId: string): Promise<void> {
  const scheme = await collectionDb(collectionId).refScheme.findFirst({
    where: { id: schemeId, collectionId },
    select: { id: true },
  });
  if (!scheme) throw new Error("Ref scheme not found.");
}

/** Raised on `@@unique([collectionId, name])`: a location picks a scheme by name, so two of one name
 * is a list nobody can choose from (`RefCardTemplateNameTakenError`'s rule, #569). */
export class RefSchemeNameTakenError extends Error {
  constructor(name: string) {
    super(`A ref scheme called "${name}" already exists.`);
    this.name = "RefSchemeNameTakenError";
  }
}

/** Raised when deleting a scheme some location still numbers by; names them, so the collector knows
 * which to switch first. */
export class RefSchemeInUseError extends Error {
  constructor(paths: string[]) {
    super(
      `This scheme is used by ${paths.length === 1 ? "a location" : `${paths.length} locations`}: ${paths.join(", ")}. Switch ${
        paths.length === 1 ? "it" : "them"
      } to another numbering first.`
    );
    this.name = "RefSchemeInUseError";
  }
}

export interface RefSchemeInput {
  name: string;
  stripsPerPage: number;
  cardCount: number | null;
}

/** A location numbering by a scheme, as the Settings page lists it. */
export interface RefSchemeUser {
  id: string;
  path: string;
  prefix: string;
}

export interface RefSchemeData extends RefSchemeInput {
  id: string;
  /** The locations numbering by it, in path order. */
  usedBy: RefSchemeUser[];
}

function check(data: RefSchemeInput): RefSchemeInput {
  const name = data.name.trim();
  if (!name) throw new Error("A scheme needs a name.");
  const problem = refSchemeShapeProblem(data);
  if (problem) throw new Error(problem);
  return { name, stripsPerPage: data.stripsPerPage, cardCount: data.cardCount };
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new RefSchemeNameTakenError(name);
  }
  throw err;
}

/** The collection's schemes, by name, each with the locations using it. */
export async function getRefSchemes(ownerId: string, collectionId: string): Promise<RefSchemeData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const [schemes, locations] = await Promise.all([
    collectionDb(collectionId).refScheme.findMany({
      where: { collectionId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, stripsPerPage: true, cardCount: true },
    }),
    collectionDb(collectionId).location.findMany({
      where: { collectionId },
      select: { id: true, name: true, parentId: true, refSchemeId: true, refPrefix: true },
    }),
  ]);
  return schemes.map((s) => ({
    ...s,
    usedBy: locations
      .filter((l) => l.refSchemeId === s.id)
      .map((l) => ({ id: l.id, path: buildLocationPath(locations, l.id) ?? l.name, prefix: l.refPrefix ?? "" }))
      .sort((a, b) => a.path.localeCompare(b.path)),
  }));
}

/** Returns the new scheme's id, which the Settings page selects. */
export async function createRefScheme(
  ownerId: string,
  collectionId: string,
  data: RefSchemeInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const clean = check(data);
  try {
    const created = await collectionDb(collectionId).refScheme.create({
      data: { collectionId, ...clean },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    rethrowNameClash(err, clean.name);
  }
}

/** Renames a scheme and replaces its numbers. Every location using it suggests by the new numbers
 * from now on; refs already written stay as they are. */
export async function updateRefScheme(
  ownerId: string,
  collectionId: string,
  schemeId: string,
  data: RefSchemeInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertSchemeInCollection(collectionId, schemeId);
  const clean = check(data);
  try {
    await collectionDb(collectionId).refScheme.update({ where: { id: schemeId }, data: clean });
  } catch (err) {
    rethrowNameClash(err, clean.name);
  }
}

/** Deletes a scheme no location uses; refuses, naming them, while any does. */
export async function deleteRefScheme(
  ownerId: string,
  collectionId: string,
  schemeId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertSchemeInCollection(collectionId, schemeId);
  const locations = await collectionDb(collectionId).location.findMany({
    where: { collectionId },
    select: { id: true, name: true, parentId: true, refSchemeId: true },
  });
  const users = locations.filter((l) => l.refSchemeId === schemeId);
  if (users.length > 0) {
    throw new RefSchemeInUseError(
      users.map((l) => buildLocationPath(locations, l.id) ?? l.name).sort()
    );
  }
  await collectionDb(collectionId).refScheme.delete({ where: { id: schemeId } });
}
