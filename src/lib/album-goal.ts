import "server-only";
import { collectionDb } from "./db-handles";
import {
  albumAreaForGoal,
  albumGathersChecklist,
  albumSourceKinds,
  goalCoversArea,
  type AlbumGoalChecklist,
  type AlbumGoalSource,
} from "./album-goal-rules";
import { areaSubtreeIds } from "./areas";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";
import {
  resolveGoalScope,
  scopeAreaIds,
  type GoalScopeLine,
  type ScopeStamp,
} from "./collecting-goal-scope-rules";
import { GOAL_SELECT, goalScope } from "./collecting-goals";
import { COUNTING_CHECKLIST_MEMBER, COUNTS_TOWARDS_SERIES_STAMP } from "./issue-format-series";

// Where an album's contents come from (#3261) — the Prisma side of `album-goal-rules.ts`.
//
// An album gathers from **a collecting goal** — the checklists naming a stamp of the goal, inside
// the album's years, of the kinds the album counts — or, with no goal, from **its area's subtree**
// exactly as every album did before. Both are answered here as one list of candidates, so the
// *Gather new checklists* button, the count it shows and the *outside the goal* mark cannot disagree.
//
// Nothing is stored and nothing is ever removed: an album only gains entries, on the collector's
// own press of the button (`gatherAlbumEntries`, `albums.ts`).

/** The album columns that say where its contents come from. */
export const ALBUM_SOURCE_SELECT = {
  collectionId: true,
  collectionAreaId: true,
  goalId: true,
  yearFrom: true,
  yearTo: true,
  countStandard: true,
  countSpecialised: true,
} as const;

export interface AlbumSourceRow {
  collectionId: string;
  collectionAreaId: string;
  goalId: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  countStandard: boolean | null;
  countSpecialised: boolean | null;
}

/** The album's own choice of checklist kinds as the rules read it; null is *as the goal*. */
export function albumOwnKinds(
  row: Pick<AlbumSourceRow, "countStandard" | "countSpecialised">
): ChecklistKind[] | null {
  // Both flags are null together (CHECK): the album has no choice of its own.
  if (row.countStandard === null || row.countSpecialised === null) return null;
  return [
    ...(row.countStandard ? (["standard"] as const) : []),
    ...(row.countSpecialised ? (["specialised"] as const) : []),
  ];
}

/** A checklist the album would gather, with what catalog order sorts it by. */
export interface AlbumCandidate {
  id: string;
  sortOrder: number;
  issue: { year: number | null; primaryCatalogSortKey: string | null } | null;
}

const CANDIDATE_SELECT = {
  id: true,
  sortOrder: true,
  issue: { select: { year: true, primaryCatalogSortKey: true } },
} as const;

/** A goal as an album reads it: who it is, and its lines for a summary. */
export interface AlbumGoal {
  id: string;
  name: string;
  /** The kinds of checklist the goal counts; a line may state its own. */
  checklistKinds: ChecklistKind[];
  lines: GoalScopeLine[];
}

/** The goals of a collection as albums read them, each resolved against the area tree. Two queries;
 *  paused goals included — pausing a goal changes nothing about an album. */
async function loadAlbumGoals(
  collectionId: string,
  goalIds?: readonly string[]
): Promise<{ goal: AlbumGoal; scope: AlbumGoalSource["scope"]; areaId: string | null }[]> {
  const rows = await collectionDb(collectionId).collectingGoal.findMany({
    where: { collectionId, ...(goalIds ? { id: { in: [...goalIds] } } : {}) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: GOAL_SELECT,
  });
  if (rows.length === 0) return [];
  const areas = await collectionDb(collectionId).collectionArea.findMany({
    where: { collectionId },
    select: { id: true, parentId: true },
  });
  return rows.map((row) => {
    const scope = goalScope(row);
    return {
      goal: {
        id: row.id,
        name: row.name,
        checklistKinds: [...scope.checklistKinds],
        lines: [...scope.lines],
      },
      scope: resolveGoalScope(scope, areas),
      areaId: albumAreaForGoal(scope.lines, areas),
    };
  });
}

/** What an album on a goal gathers from — the goal's scope under the album's years and kinds. */
function sourceOf(
  scope: AlbumGoalSource["scope"],
  album: Pick<AlbumSourceRow, "yearFrom" | "yearTo" | "countStandard" | "countSpecialised">
): AlbumGoalSource {
  return {
    scope,
    yearFrom: album.yearFrom,
    yearTo: album.yearTo,
    checklistKinds: albumOwnKinds(album),
  };
}

/**
 * The checklists naming a stamp in the areas a goal's lines reach, of the kinds asked, each with
 * the stamps it names there — what `albumGathersChecklist` is asked about. One query: the counting
 * memberships; the years, the *except* lines and which kind applies to which stamp are the rules'
 * to say.
 */
async function loadGoalChecklists(
  collectionId: string,
  scope: AlbumGoalSource["scope"],
  kinds: readonly ChecklistKind[]
): Promise<Map<string, AlbumGoalChecklist>> {
  const checklists = new Map<string, { kind: ChecklistKind; stamps: ScopeStamp[] }>();
  const areaIds = scopeAreaIds(scope);
  if (kinds.length === 0 || areaIds.length === 0) return checklists;

  const memberships = await collectionDb(collectionId).checklistStamp.findMany({
    where: {
      checklist: { collectionId, kind: { in: [...kinds] } },
      stamp: {
        AND: [
          COUNTS_TOWARDS_SERIES_STAMP,
          { collectionId, stampAreaLinks: { some: { collectionAreaId: { in: areaIds } } } },
        ],
      },
    },
    select: {
      checklistId: true,
      checklist: { select: { kind: true } },
      stamp: {
        select: { issuedYear: true, stampAreaLinks: { select: { collectionAreaId: true } } },
      },
    },
  });

  for (const m of memberships) {
    let checklist = checklists.get(m.checklistId);
    if (!checklist) {
      checklist = { kind: asChecklistKind(m.checklist.kind), stamps: [] };
      checklists.set(m.checklistId, checklist);
    }
    checklist.stamps.push({
      areaIds: m.stamp.stampAreaLinks.map((l) => l.collectionAreaId),
      issuedYear: m.stamp.issuedYear,
    });
  }
  return checklists;
}

/** Of those checklists, the ones an album gathers under its own years and kinds. */
function gatheredIds(
  checklists: ReadonlyMap<string, AlbumGoalChecklist>,
  source: AlbumGoalSource
): string[] {
  return [...checklists]
    .filter(([, checklist]) => albumGathersChecklist(source, checklist))
    .map(([id]) => id);
}

/**
 * The checklists an album on a goal gathers. Two queries: the goal's checklists of the kinds worth
 * reading (`loadGoalChecklists`), then the gathered ones with what orders them.
 */
async function goalCandidates(collectionId: string, source: AlbumGoalSource): Promise<AlbumCandidate[]> {
  const checklists = await loadGoalChecklists(collectionId, source.scope, albumSourceKinds(source));
  const gathered = gatheredIds(checklists, source);
  if (gathered.length === 0) return [];
  return collectionDb(collectionId).checklist.findMany({
    where: { collectionId, id: { in: gathered } },
    select: CANDIDATE_SELECT,
  });
}

/**
 * The checklists an album with no goal gathers: those whose issue lies in its area's subtree —
 * every album's rule before #3261, unchanged. A checklist spanning issues has no area and is not
 * one; the per-browser *Show specialised checklists* switch decides whether specialised ones are.
 */
async function areaCandidates(
  collectionId: string,
  areaId: string,
  includeSpecialised: boolean
): Promise<AlbumCandidate[]> {
  const areaIds = await areaSubtreeIds(collectionId, areaId);
  return collectionDb(collectionId).checklist.findMany({
    where: {
      collectionId,
      issue: { collectionAreaId: { in: areaIds } },
      ...shownChecklistWhere(includeSpecialised),
    },
    select: CANDIDATE_SELECT,
  });
}

/**
 * **Every checklist the album would gather as it stands** — the ones it holds already included.
 *
 * `includeSpecialised` is the per-browser switch and is read **only for an album with no goal**: a
 * goal counts by the kinds stored on it, on its lines and on the album.
 */
export async function albumCandidates(
  album: AlbumSourceRow,
  includeSpecialised: boolean
): Promise<AlbumCandidate[]> {
  if (album.goalId === null) {
    return areaCandidates(album.collectionId, album.collectionAreaId, includeSpecialised);
  }
  const [loaded] = await loadAlbumGoals(album.collectionId, [album.goalId]);
  if (!loaded) return [];
  return goalCandidates(album.collectionId, sourceOf(loaded.scope, album));
}

/** Where one album's contents come from and what that leaves to do — what its screen shows. */
export interface AlbumGathering {
  /** The goal the album is on, or null for an album gathering from its area. */
  goal: AlbumGoal | null;
  /** The checklists the album would gather and does not hold yet — the button's count. */
  waiting: number;
  /** The entries the album would not gather today: the goal shrank, the years changed, or the
   *  entry was added by hand. Always empty with no goal. Never removed for the collector. */
  outsideEntryIds: string[];
}

/** {@link AlbumGathering} for an album the caller has already authorized. */
export async function readAlbumGathering(
  collectionId: string,
  albumId: string,
  includeSpecialised: boolean
): Promise<AlbumGathering | null> {
  const album = await collectionDb(collectionId).album.findUnique({
    where: { id: albumId, collectionId },
    select: ALBUM_SOURCE_SELECT,
  });
  if (!album) return null;
  const [entries, loaded] = await Promise.all([
    collectionDb(collectionId).albumEntry.findMany({ where: { albumId }, select: { id: true, checklistId: true } }),
    album.goalId ? loadAlbumGoals(album.collectionId, [album.goalId]) : [],
  ]);
  const goal = loaded[0] ?? null;
  const candidates =
    album.goalId === null
      ? await areaCandidates(album.collectionId, album.collectionAreaId, includeSpecialised)
      : goal
        ? await goalCandidates(album.collectionId, sourceOf(goal.scope, album))
        : [];
  const gathered = new Set(candidates.map((c) => c.id));
  const held = new Set(entries.map((e) => e.checklistId));
  return {
    goal: goal?.goal ?? null,
    waiting: candidates.filter((c) => !held.has(c.id)).length,
    outsideEntryIds: goal ? entries.filter((e) => !gathered.has(e.checklistId)).map((e) => e.id) : [],
  };
}

/** A goal as *New album* offers it: its lines, and the area an album on it would be made on. */
export interface AlbumGoalChoice extends AlbumGoal {
  /** The area a new album on this goal is made on (`albumAreaForGoal`); null for a goal with no
   *  line of its own, which an album cannot be made on. */
  areaId: string | null;
}

/** The collection's goals as the Albums screen offers them, in the goals' own order. */
export async function listAlbumGoalChoices(collectionId: string): Promise<AlbumGoalChoice[]> {
  const loaded = await loadAlbumGoals(collectionId);
  return loaded.map(({ goal, areaId }) => ({ ...goal, areaId }));
}

/** For each area asked, the goals covering it (`goalCoversArea`) — what *Link* offers an album still
 *  gathering from that area. In the goals' own order. */
export async function goalsCoveringAreas(
  collectionId: string,
  areaIds: readonly string[]
): Promise<Map<string, { id: string; name: string }[]>> {
  const out = new Map<string, { id: string; name: string }[]>();
  if (areaIds.length === 0) return out;
  const loaded = await loadAlbumGoals(collectionId);
  for (const areaId of new Set(areaIds)) {
    out.set(
      areaId,
      loaded
        .filter(({ scope }) => goalCoversArea(scope, areaId))
        .map(({ goal }) => ({ id: goal.id, name: goal.name }))
    );
  }
  return out;
}

/** Whether one goal of the collection covers an area — *Link*'s offer, established again on the
 *  server before it is taken. Null when the goal is not the collection's. */
export async function goalCoversAlbumArea(
  collectionId: string,
  goalId: string,
  areaId: string
): Promise<boolean | null> {
  const [loaded] = await loadAlbumGoals(collectionId, [goalId]);
  return loaded ? goalCoversArea(loaded.scope, areaId) : null;
}

/**
 * How many checklists an album on a goal would gather, under years and kinds not saved yet — the
 * figure *New album* shows before the album exists. Zero for a goal that is not the collection's.
 */
export async function countGoalAlbumChecklists(
  collectionId: string,
  goalId: string,
  years: { yearFrom: number | null; yearTo: number | null }
): Promise<number> {
  const [loaded] = await loadAlbumGoals(collectionId, [goalId]);
  if (!loaded) return 0;
  const candidates = await goalCandidates(
    collectionId,
    sourceOf(loaded.scope, { ...years, countStandard: null, countSpecialised: null })
  );
  return candidates.length;
}

/** One goal of the collection as *New album* reads it, or null when it is not the collection's. */
export async function getAlbumGoalChoice(
  collectionId: string,
  goalId: string
): Promise<AlbumGoalChoice | null> {
  const [loaded] = await loadAlbumGoals(collectionId, [goalId]);
  return loaded ? { ...loaded.goal, areaId: loaded.areaId } : null;
}

// ── The albums made from one goal (#3263) ────────────────────────────────────

/** One album on a goal as the goal's page lists it. Its figures are the album's own screen's:
 *  `waiting` is the count on *Gather new checklists (N)*, `outside` the entries marked *outside the
 *  goal* — both by the rule that gathers. */
export interface GoalAlbumRow {
  id: string;
  name: string;
  language: string;
  /** The album's own years inside the goal; both null is every year of the goal. */
  yearFrom: number | null;
  yearTo: number | null;
  entries: number;
  waiting: number;
  outside: number;
}

/**
 * **The albums made from a goal**, volumes in the order of their years, each with what it holds and
 * what it is waiting for. Null when the goal is not the collection's.
 *
 * **Five queries whatever the number of albums**: the goal and the area tree, its albums, their
 * entries, and the goal's checklists read once for every kind any of the albums counts — each
 * album's years and kinds are then applied in memory by `albumGathersChecklist`, the rule its own
 * screen gathers by, so a figure here is the figure there.
 */
export async function readGoalAlbumRows(
  collectionId: string,
  goalId: string
): Promise<GoalAlbumRow[] | null> {
  const [loaded] = await loadAlbumGoals(collectionId, [goalId]);
  if (!loaded) return null;
  const albums = await collectionDb(collectionId).album.findMany({
    where: { collectionId, goalId },
    orderBy: [{ yearFrom: { sort: "asc", nulls: "first" } }, { yearTo: "asc" }, { name: "asc" }],
    select: { id: true, name: true, language: true, ...ALBUM_SOURCE_SELECT },
  });
  if (albums.length === 0) return [];

  const sources = new Map(albums.map((album) => [album.id, sourceOf(loaded.scope, album)]));
  const kinds = new Set([...sources.values()].flatMap(albumSourceKinds));
  const [entries, checklists] = await Promise.all([
    collectionDb(collectionId).albumEntry.findMany({
      where: { albumId: { in: albums.map((album) => album.id) } },
      select: { albumId: true, checklistId: true },
    }),
    loadGoalChecklists(collectionId, loaded.scope, [...kinds]),
  ]);
  const heldBy = new Map<string, Set<string>>();
  for (const entry of entries) {
    const held = heldBy.get(entry.albumId);
    if (held) held.add(entry.checklistId);
    else heldBy.set(entry.albumId, new Set([entry.checklistId]));
  }

  return albums.map((album) => {
    const held = heldBy.get(album.id) ?? new Set<string>();
    const gathered = new Set(gatheredIds(checklists, sources.get(album.id)!));
    return {
      id: album.id,
      name: album.name,
      language: album.language,
      yearFrom: album.yearFrom,
      yearTo: album.yearTo,
      entries: held.size,
      waiting: [...gathered].filter((id) => !held.has(id)).length,
      outside: [...held].filter((id) => !gathered.has(id)).length,
    };
  });
}

/**
 * The stamps **some album made from the goal names** (#3263): the counting members of the
 * checklists those albums hold as entries. A position of the goal outside this set is in no album
 * of it — the gap between two volumes. One query.
 */
export async function goalAlbumStampIds(collectionId: string, goalId: string): Promise<Set<string>> {
  const rows = await collectionDb(collectionId).checklistStamp.findMany({
    where: {
      checklist: { collectionId, albumEntries: { some: { album: { collectionId, goalId } } } },
      ...COUNTING_CHECKLIST_MEMBER,
    },
    select: { stampId: true },
    distinct: ["stampId"],
  });
  return new Set(rows.map((row) => row.stampId));
}
