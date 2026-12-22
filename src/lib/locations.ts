import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { buildLocationPath } from "./location-path";
import {
  buildLocationCode,
  locationCodeProblem,
  locationCodeSibling,
  normalizeLocationCode,
  suggestLocationCode,
} from "./location-code";
import {
  foldLocationRefCounts,
  highestLocationRef,
  nextLocationRef,
  type LocationRefSchemeInfo,
  type LocationRefUsage,
} from "./location-ref";
import {
  currentStockbookRef,
  firstFreeStockbookRef,
  refPrefixProblem,
  refSchemeShapeProblem,
} from "./ref-scheme";

// The shape of a location's ref usage is declared beside the ordering and the counter that build
// it (`location-ref.ts`), because the two dialogs that read it are client code and this module is
// `server-only`. Re-exported here so callers keep asking the module that answers the question.
export type { LocationRefInUse, LocationRefSchemeInfo, LocationRefUsage } from "./location-ref";

// Server-side CRUD for storage locations (`Location`), collection-scoped (#56).
// Adjacency-list hierarchy mirroring `CollectionArea` (see areas.ts): grouping-only
// nodes have `assignable = false`, leaf storage that can hold copies has
// `assignable = true`. A copy (`Item`) references at most one assignable location.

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

async function assertLocationInCollection(collectionId: string, locationId: string): Promise<void> {
  const location = await collectionDb(collectionId).location.findFirst({
    where: { id: locationId, collectionId },
    select: { id: true },
  });
  if (!location) throw new Error("Location not found.");
}

export interface LocationData {
  id: string;
  name: string;
  /** This level's code (#2235), as typed. */
  code: string;
  /** The full code: the levels' codes from the top down joined with dots (`A.B.1`, #2235). */
  fullCode: string;
  parentId: string | null;
  description: string | null;
  assignable: boolean;
  /** The stockbook scheme its refs are numbered by (#2928), or null for the running counter. */
  refSchemeId: string | null;
  /** The prefix its stockbook refs carry (`K1` in `K1-3-5`); optional (#2940). */
  refPrefix: string | null;
  /** Its own stockbook numbers (#2940), set instead of a scheme; null otherwise. */
  refStripsPerPage: number | null;
  refCardCount: number | null;
  /** Copies directly assigned to this location (not counting descendants). */
  itemCount: number;
  childCount: number;
}

export async function getLocations(
  ownerId: string,
  collectionId: string
): Promise<LocationData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const locations = await collectionDb(collectionId).location.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      code: true,
      parentId: true,
      description: true,
      assignable: true,
      refSchemeId: true,
      refPrefix: true,
      refStripsPerPage: true,
      refCardCount: true,
      _count: { select: { items: true, children: true } },
    },
  });
  return locations.map((l) => ({
    id: l.id,
    name: l.name,
    code: l.code,
    fullCode: buildLocationCode(locations, l.id) ?? l.code,
    parentId: l.parentId,
    description: l.description,
    assignable: l.assignable,
    refSchemeId: l.refSchemeId,
    refPrefix: l.refPrefix,
    refStripsPerPage: l.refStripsPerPage,
    refCardCount: l.refCardCount,
    itemCount: l._count.items,
    childCount: l._count.children,
  }));
}

/**
 * What refs a location already holds, which card its counter is at, and the next free one
 * (#565/#629).
 *
 * Read whole rather than asked one ref at a time: a location has as many refs as it has cards in
 * it, not as many as it has copies, so the whole set is small — and holding it client-side is what
 * lets the file dialog answer *"`A147` already holds 12 copies"* the instant a ref is typed,
 * without a round trip per keystroke. Blank and null refs are folded away here for the same reason
 * {@link listItemLocationGroups} folds them: "nothing is written on these" is one answer, and the
 * database cannot merge the two into it.
 */
export async function getLocationRefUsage(
  ownerId: string,
  collectionId: string,
  locationId: string
): Promise<LocationRefUsage> {
  await assertCollectionOwner(ownerId, collectionId);
  const location = await collectionDb(collectionId).location.findUnique({
    where: { id: locationId },
    select: {
      collectionId: true,
      refPrefix: true,
      refStripsPerPage: true,
      refCardCount: true,
      refScheme: { select: { name: true, stripsPerPage: true, cardCount: true } },
    },
  });
  if (!location || location.collectionId !== collectionId) {
    throw new Error("Location not found or access denied.");
  }

  const grouped = await collectionDb(collectionId).item.groupBy({
    by: ["locationRef"],
    where: { collectionId, locationId, NOT: { locationRef: null } },
    _count: { id: true },
  });
  const refs = foldLocationRefCounts(
    grouped.map((g) => ({ ref: g.locationRef, count: g._count.id }))
  );

  const scheme = locationRefSchemeInfo(location);
  if (scheme) {
    // A stockbook (#2928): the strip being packed is the one **last filed into**, and the next ref
    // is the first strip that holds nothing now — a strip emptied by a sale is free again, so the
    // history that keeps a box's numbers from being reused is not read here.
    const recent = await collectionDb(collectionId).itemLocationMove.findMany({
      where: { collectionId, toLocationId: locationId, NOT: { toRef: null } },
      orderBy: { movedAt: "desc" },
      take: RECENT_FILINGS_READ,
      select: { toRef: true },
    });
    return {
      refs,
      highest: currentStockbookRef(scheme, recent.map((m) => m.toRef)),
      suggestion: firstFreeStockbookRef(scheme, refs.map((r) => r.ref)),
      scheme,
    };
  }

  // Every ref a copy was ever filed under here (#2278), from the location's history (#2277): a
  // card emptied by packing still had its number, and it is not handed out twice.
  const everWritten = await collectionDb(collectionId).itemLocationMove.findMany({
    where: { collectionId, toLocationId: locationId, NOT: { toRef: null } },
    distinct: ["toRef"],
    select: { toRef: true },
  });
  const written = [...refs.map((r) => r.ref), ...everWritten.map((m) => m.toRef)];
  return {
    refs,
    highest: highestLocationRef(written),
    suggestion: nextLocationRef(written),
    scheme: null,
  };
}

/** How many of a stockbook's latest filings are read to find the strip being packed: the latest one
 * that reads as a strip of the scheme is the answer, so a handful covers a ref or two typed by hand
 * in another shape. */
const RECENT_FILINGS_READ = 20;

/** A location's stockbook numbering, or null for the running counter (#2928): a saved scheme, or
 * the location's own numbers (#2940). The prefix may be empty (#2940). */
export function locationRefSchemeInfo(location: {
  refPrefix: string | null;
  refStripsPerPage?: number | null;
  refCardCount?: number | null;
  refScheme: { name: string; stripsPerPage: number; cardCount: number | null } | null;
}): LocationRefSchemeInfo | null {
  const prefix = location.refPrefix?.trim() ?? "";
  if (location.refScheme) {
    return {
      name: location.refScheme.name,
      prefix,
      stripsPerPage: location.refScheme.stripsPerPage,
      cardCount: location.refScheme.cardCount,
    };
  }
  if (location.refStripsPerPage != null) {
    return {
      name: null,
      prefix,
      stripsPerPage: location.refStripsPerPage,
      cardCount: location.refCardCount ?? null,
    };
  }
  return null;
}

/**
 * The level code a location is saved with (#2235): the one the collector typed, trimmed and
 * checked, or — when none was given at all — the first free one its own name suggests among the
 * siblings it will have. Blank is refused: every level has a code. A code a sibling holds is refused
 * by the sibling's path, so the collector knows which one to change instead.
 */
async function resolveLocationCode(
  collectionId: string,
  locationId: string | null,
  typed: string | undefined,
  parentId: string | null,
  name: string
): Promise<string> {
  const others = (
    await collectionDb(collectionId).location.findMany({
      where: { collectionId },
      select: { id: true, name: true, parentId: true, code: true },
    })
  ).filter((l) => l.id !== locationId);

  if (typed === undefined) {
    return suggestLocationCode(
      name,
      others.filter((l) => l.parentId === parentId).map((l) => l.code)
    );
  }
  const code = normalizeLocationCode(typed);
  const problem = locationCodeProblem(code);
  if (problem) throw new Error(problem);
  const holder = locationCodeSibling(others, parentId, code);
  if (holder) throw new Error(codeInUseMessage(code, others, holder.id));
  return code;
}

function codeInUseMessage(
  code: string,
  locations: readonly { id: string; name: string; parentId: string | null }[],
  holderId: string
): string {
  return `Code ${code} is already used by ${buildLocationPath(locations, holderId) ?? "another location"}.`;
}

/** A unique-index refusal on the code, lost to a write that landed between the check and the save,
 * told the same way the check would have told it. */
async function rethrowCodeClash(
  err: unknown,
  collectionId: string,
  locationId: string | null,
  parentId: string | null,
  code: string
): Promise<never> {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    const locations = await collectionDb(collectionId).location.findMany({
      where: { collectionId },
      select: { id: true, name: true, parentId: true, code: true },
    });
    const holder = locationCodeSibling(
      locations.filter((l) => l.id !== locationId),
      parentId,
      code
    );
    if (holder) throw new Error(codeInUseMessage(code, locations, holder.id));
  }
  throw err;
}

/** A location's stockbook numbering as a form or a tool states it: a saved scheme (#2928), or the
 * location's own numbers (#2940). The prefix may be blank. */
export type LocationRefNumberingInput = { refPrefix: string } & (
  | { refSchemeId: string }
  | { stripsPerPage: number; cardCount: number | null }
);

/** The columns a numbering choice writes: a scheme of this collection, or own numbers, each with its
 * optional prefix (blank is stored as null); all null for the running counter. */
async function resolveRefNumbering(
  collectionId: string,
  input: LocationRefNumberingInput | null
): Promise<{
  refSchemeId: string | null;
  refPrefix: string | null;
  refStripsPerPage: number | null;
  refCardCount: number | null;
}> {
  if (!input) return { refSchemeId: null, refPrefix: null, refStripsPerPage: null, refCardCount: null };
  const prefixProblem = refPrefixProblem(input.refPrefix);
  if (prefixProblem) throw new Error(prefixProblem);
  const refPrefix = input.refPrefix.trim() || null;
  if ("refSchemeId" in input) {
    const scheme = await collectionDb(collectionId).refScheme.findUnique({
      where: { id: input.refSchemeId },
      select: { collectionId: true },
    });
    if (!scheme || scheme.collectionId !== collectionId) throw new Error("Ref scheme not found.");
    return { refSchemeId: input.refSchemeId, refPrefix, refStripsPerPage: null, refCardCount: null };
  }
  const shapeProblem = refSchemeShapeProblem(input);
  if (shapeProblem) throw new Error(shapeProblem);
  return { refSchemeId: null, refPrefix, refStripsPerPage: input.stripsPerPage, refCardCount: input.cardCount };
}

export async function createLocation(
  ownerId: string,
  collectionId: string,
  data: {
    name: string;
    /** Absent: suggested from the name (#2235). Blank is refused. */
    code?: string;
    parentId?: string | null;
    description?: string | null;
    assignable?: boolean;
    /** Stockbook numbering (#2928): a scheme and the prefix, or null/absent for the counter. */
    refNumbering?: LocationRefNumberingInput | null;
  }
): Promise<{ id: string }> {
  await assertCollectionOwner(ownerId, collectionId);
  const numbering = await resolveRefNumbering(collectionId, data.refNumbering ?? null);
  if (data.parentId) {
    const parent = await collectionDb(collectionId).location.findUnique({
      where: { id: data.parentId },
      select: { collectionId: true },
    });
    if (!parent || parent.collectionId !== collectionId) {
      throw new Error("Parent location not found.");
    }
  }
  const code = await resolveLocationCode(
    collectionId,
    null,
    data.code,
    data.parentId ?? null,
    data.name
  );
  const created = await collectionDb(collectionId).location
    .create({
      data: {
        collectionId,
        name: data.name,
        code,
        parentId: data.parentId ?? null,
        description: data.description ?? null,
        assignable: data.assignable ?? true,
        ...numbering,
      },
      select: { id: true },
    })
    .catch((err: unknown) =>
      rethrowCodeClash(err, collectionId, null, data.parentId ?? null, code)
    );
  return { id: created.id };
}

export async function updateLocation(
  ownerId: string,
  collectionId: string,
  locationId: string,
  data: {
    name: string;
    /** Absent: the level's code is left as it is, and still has to be free among the siblings the
     * location is moved to (#2235). */
    code?: string;
    parentId?: string | null;
    description?: string | null;
    assignable?: boolean;
    /** Absent: left as it is. Null: back to the running counter. Nothing already written changes
     * either way (#2928) — only what is suggested next. */
    refNumbering?: LocationRefNumberingInput | null;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertLocationInCollection(collectionId, locationId);
  const numbering =
    data.refNumbering === undefined
      ? {}
      : await resolveRefNumbering(collectionId, data.refNumbering);

  if (data.parentId) {
    const parent = await collectionDb(collectionId).location.findUnique({
      where: { id: data.parentId },
      select: { collectionId: true },
    });
    if (!parent || parent.collectionId !== collectionId) {
      throw new Error("Parent location not found.");
    }
    // Reject cycles: walk up from the proposed parent; the location cannot be its
    // own ancestor.
    let currentId: string | null = data.parentId;
    let depth = 0;
    while (currentId !== null && depth < 50) {
      if (currentId === locationId) {
        throw new Error("Cannot set a location as its own ancestor.");
      }
      const current: { parentId: string | null } | null =
        await collectionDb(collectionId).location.findUnique({
          where: { id: currentId },
          select: { parentId: true },
        });
      currentId = current?.parentId ?? null;
      depth++;
    }
  }

  // Making a location non-assignable while copies are filed there would strand them
  // (only assignable locations are valid targets). Block it — detach the copies first.
  if (data.assignable === false) {
    const itemCount = await collectionDb(collectionId).item.count({ where: { locationId } });
    if (itemCount > 0) {
      throw new Error(
        "Cannot mark a location non-assignable while copies are stored in it. Move them first."
      );
    }
  }

  const parentId = data.parentId ?? null;
  const current = await collectionDb(collectionId).location.findUniqueOrThrow({
    where: { id: locationId },
    select: { code: true },
  });
  const code = await resolveLocationCode(
    collectionId,
    locationId,
    data.code ?? current.code,
    parentId,
    data.name
  );

  await collectionDb(collectionId).location
    .update({
      where: { id: locationId },
      data: {
        name: data.name,
        code,
        parentId,
        description: data.description ?? null,
        ...(data.assignable !== undefined ? { assignable: data.assignable } : {}),
        ...numbering,
      },
    })
    .catch((err: unknown) => rethrowCodeClash(err, collectionId, locationId, parentId, code));
}

export async function deleteLocation(
  ownerId: string,
  collectionId: string,
  locationId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertLocationInCollection(collectionId, locationId);

  const counts = await collectionDb(collectionId).location.findUniqueOrThrow({
    where: { id: locationId },
    select: { _count: { select: { children: true, items: true } } },
  });

  if (counts._count.children > 0) {
    throw new Error(
      "Cannot delete a location that has child locations. Move or delete them first."
    );
  }
  if (counts._count.items > 0) {
    throw new Error(
      "Cannot delete a location that has stored copies. Move them first."
    );
  }

  await collectionDb(collectionId).location.delete({ where: { id: locationId } });
}
