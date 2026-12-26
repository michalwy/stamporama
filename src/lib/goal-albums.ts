import "server-only";
import { collectionDb } from "./db-handles";
import { readGoalAlbumRows, type GoalAlbumRow } from "./album-goal";
import { albumPlanOverview, planAlbum } from "./album-plan";
import { goalFilterPositions } from "./collecting-goal-reads";
import { NotFoundError } from "./platform/not-found";

// The **Albums** card of a goal's page (#3263): the albums made from the goal, what each is waiting
// for, and the goal's stamps that are in none of them.
//
// Every figure is another screen's, read by that screen's own rule, so the card cannot disagree
// with where it links: an album's *waiting* and *outside* are `albumGathersChecklist`'s (its own
// *Gather new checklists (N)* and *outside the goal* marks), its sheets are its own plan's, and the
// stamps in no album are the Goal filter's positions with `noAlbum` — the very list the link opens.
//
// Two reads, because they cost differently. The rows and counts take a fixed number of queries
// whatever the number of albums. **The sheets are each album's own plan** — a live sheet is a
// derivation and exists nowhere else (ADR-0045 §3) — so they are planned per album, and asked for
// apart so the card does not wait on them.

/** The goal, of this collection, with the collection the caller's own. */
async function assertGoalOwner(ownerId: string, collectionId: string, goalId: string): Promise<void> {
  const goal = await collectionDb(collectionId).collectingGoal.findUnique({
    where: { id: goalId, collectionId },
    select: { collection: { select: { ownerId: true } } },
  });
  if (!goal) throw new NotFoundError("Collecting goal not found.");
  if (goal.collection.ownerId !== ownerId) throw new NotFoundError("Collection not found or access denied.");
}

/** What the goal page's Albums card shows before any sheet is planned. */
export interface GoalAlbums {
  albums: GoalAlbumRow[];
  /**
   * The goal's positions — stamps, each once whatever format rows keep it — that **no album made
   * from the goal names**: the gap between its volumes. Zero while the goal has no album, when the
   * card says that instead.
   */
  stampsInNoAlbum: number;
}

/** The albums made from a goal and the goal's stamps in none of them. A paused goal answers like
 *  any other: pausing changes nothing about an album. */
export async function getGoalAlbums(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<GoalAlbums> {
  await assertGoalOwner(ownerId, collectionId, goalId);
  const albums = (await readGoalAlbumRows(collectionId, goalId)) ?? [];
  if (albums.length === 0) return { albums, stampsInNoAlbum: 0 };
  const positions = await goalFilterPositions(collectionId, { goalId, status: "any", noAlbum: true });
  return { albums, stampsInNoAlbum: new Set(positions.map((p) => p.stampId)).size };
}

/** An album's sheets as its own screen counts them: all of them, and those on paper. */
export interface GoalAlbumSheets {
  sheets: number;
  printed: number;
}

/**
 * The sheets of every album made from a goal, by album id — **each album's own plan**, reduced the
 * way its screen's summary strip reduces it (`albumPlanOverview`), so *38 · 31 printed* here is
 * *38 sheets, 31 printed* there. Planned per album: nothing but a plan knows how many live sheets
 * there are.
 */
export async function getGoalAlbumSheets(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<Record<string, GoalAlbumSheets>> {
  await assertGoalOwner(ownerId, collectionId, goalId);
  const albums = await collectionDb(collectionId).album.findMany({
    where: { collectionId, goalId },
    select: { id: true },
  });
  const planned = await Promise.all(
    albums.map(async ({ id }) => [id, await getAlbumSheetCounts(ownerId, collectionId, id)] as const)
  );
  return Object.fromEntries(planned);
}

/**
 * One album's sheets as its own screen counts them — its plan, reduced as the summary strip reduces
 * it. The one count behind the goal page's card and the assistant's `list_albums` (#3264), so
 * neither can disagree with the album.
 */
export async function getAlbumSheetCounts(
  ownerId: string,
  collectionId: string,
  albumId: string
): Promise<GoalAlbumSheets> {
  const plan = await planAlbum(ownerId, collectionId, albumId);
  const pages = plan ? albumPlanOverview(plan).pages : [];
  return { sheets: pages.length, printed: pages.filter((page) => page.printedPageId !== null).length };
}
