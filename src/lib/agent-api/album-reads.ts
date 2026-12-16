// What the album reads answer with, and the projections that build it (#3264).
//
// **Pure, and structurally typed** (`agent-api.md`, *The module layout is the Prisma-free split*):
// plain rows in, plain objects out. The handlers beside it (`operations/albums.ts`) read each figure
// from the function the album's own screen reads it from — the gathering behind *Gather new
// checklists (N)* and the *outside the goal* marks, the plan behind the Sheets tab, the read behind
// **Chapters…** — and this file only says which of those facts an agent is told and how they are
// spelled.
//
// **Reads only.** Creating an album, linking it to a goal, gathering and changing chapters all move
// pages that may go onto paper, and stay on the screen (#3264; no owner decision opens them).

import { compact } from "./collection-reads";

// ── An album among a goal's albums, in the vocabulary ────────────────────────

/** An album made from a collecting goal, as the vocabulary names it on the goal. */
export interface AgentGoalAlbum {
  readonly id: string;
  readonly name: string;
  /** The album's own years inside the goal — what makes one goal several volumes. Absent where the
   *  album takes every year of the goal. */
  readonly yearFrom?: number;
  readonly yearTo?: number;
}

/** An album on a goal as its row states it. */
export interface GoalAlbumFacts {
  readonly id: string;
  readonly name: string;
  readonly goalId: string;
  readonly yearFrom: number | null;
  readonly yearTo: number | null;
}

/**
 * Volumes in the order of their years — the order the goal page's Albums card lists them in
 * (`readGoalAlbumRows`): an album with no first year leads, then by first year, last year and name.
 */
export function compareGoalAlbums(
  a: Pick<GoalAlbumFacts, "name" | "yearFrom" | "yearTo">,
  b: Pick<GoalAlbumFacts, "name" | "yearFrom" | "yearTo">
): number {
  return (
    (a.yearFrom ?? Number.MIN_SAFE_INTEGER) - (b.yearFrom ?? Number.MIN_SAFE_INTEGER) ||
    (a.yearTo ?? Number.MAX_SAFE_INTEGER) - (b.yearTo ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name)
  );
}

/** Each goal's albums by goal id, each list in {@link compareGoalAlbums} order. A goal no album is
 *  made from has no entry. */
export function goalAlbumsByGoal(albums: readonly GoalAlbumFacts[]): Map<string, AgentGoalAlbum[]> {
  const byGoal = new Map<string, GoalAlbumFacts[]>();
  for (const album of albums) {
    byGoal.set(album.goalId, [...(byGoal.get(album.goalId) ?? []), album]);
  }
  return new Map(
    [...byGoal].map(([goalId, rows]) => [
      goalId,
      [...rows].sort(compareGoalAlbums).map((album) =>
        compact({
          id: album.id,
          name: album.name,
          yearFrom: album.yearFrom ?? undefined,
          yearTo: album.yearTo ?? undefined,
        })
      ),
    ])
  );
}

// ── list_albums ──────────────────────────────────────────────────────────────

/** One chapter of an album: an area, or several merged (#3262). */
export interface AgentAlbumChapter {
  /** The chapter's areas by name, in the order they were put together. */
  readonly areas: readonly string[];
  /** The same areas by id — an area's name is not unique across the tree. */
  readonly areaIds: readonly string[];
  /** The prefix the chapter's sheets are named under (`DE-EL` in `DE-EL 1-16`). Absent where its
   *  area states none. */
  readonly prefix?: string;
  /** Whether the chapter opens with a title page. */
  readonly titlePage: boolean;
  /** How many of the album's checklists fall in the chapter. */
  readonly entries: number;
  /** The span of years of what it holds: `1940–1944`. Absent for a chapter with no year. */
  readonly years?: string;
}

/** One album, as `list_albums` states it. */
export interface AgentAlbum {
  readonly albumId: string;
  readonly name: string;
  /** The language the album prints in. */
  readonly language: string;
  /** Where its contents come from: a collecting `goal`, or one `area` for an album no goal is set
   *  on (never linked for the collector). */
  readonly source: "goal" | "area";
  /** With `source: "goal"`: the goal, as `collectingGoals` in the vocabulary names it. */
  readonly goalId?: string;
  readonly goal?: string;
  /** The album's own years inside the goal; absent where it takes every year of the goal. */
  readonly yearFrom?: number;
  readonly yearTo?: number;
  /** With `source: "area"`: the area it gathers from, with everything under it. */
  readonly areaId?: string;
  readonly area?: string;
  /** The album's chapters in the order they print. An album never divided is one chapter of its
   *  own area, with no title page. */
  readonly chapters: readonly AgentAlbumChapter[];
  /** Checklists whose area is not one of the chapters' — they print after the last chapter. Absent
   *  when there are none. */
  readonly entriesInNoChapter?: number;
  /** The checklists in the album. */
  readonly entries: number;
  /** Sheets not on paper yet, re-planned as the album changes. */
  readonly liveSheets: number;
  /** Sheets marked printed: cards in the binder. */
  readonly printedSheets: number;
  /** Checklists the album would gather and does not hold yet — its *Gather new checklists (N)*. */
  readonly waitingToGather: number;
  /** With `source: "goal"`: entries the album would not gather today — marked *outside the goal*,
   *  kept until the collector removes them. */
  readonly outsideGoal?: number;
}

/** A chapter as the album's own **Chapters…** read states it. */
export interface AlbumChapterFacts {
  readonly areaIds: readonly string[];
  readonly prefix: string | null;
  readonly titlePage: boolean;
  readonly entries: number;
  readonly years: string;
}

/** Everything `list_albums` says about one album, each fact from the screen that shows it. */
export interface AlbumFacts {
  readonly id: string;
  readonly name: string;
  readonly language: string;
  readonly goal: { readonly id: string; readonly name: string } | null;
  readonly yearFrom: number | null;
  readonly yearTo: number | null;
  readonly areaId: string;
  readonly areaName: string;
  readonly entries: number;
  readonly chapters: readonly AlbumChapterFacts[];
  /** Entries no chapter holds. */
  readonly outsideChapters: number;
  /** Every sheet of the album's plan, and those of them on paper. */
  readonly sheets: number;
  readonly printed: number;
  /** Checklists waiting to be gathered. */
  readonly waiting: number;
  /** Entries outside the goal; read only for an album on a goal. */
  readonly outside: number;
}

/**
 * One album. The source is stated once and carries only its own fields: a goal with the album's
 * years, or the area. `outsideGoal` is a goal album's alone — an album gathering from an area has
 * no goal to be outside of — and is stated at zero, which is an answer.
 */
export function albumRow(facts: AlbumFacts, areaNames: ReadonlyMap<string, string>): AgentAlbum {
  const onGoal = facts.goal !== null;
  return compact({
    albumId: facts.id,
    name: facts.name,
    language: facts.language,
    source: onGoal ? ("goal" as const) : ("area" as const),
    goalId: facts.goal?.id,
    goal: facts.goal?.name,
    yearFrom: onGoal ? (facts.yearFrom ?? undefined) : undefined,
    yearTo: onGoal ? (facts.yearTo ?? undefined) : undefined,
    areaId: onGoal ? undefined : facts.areaId,
    area: onGoal ? undefined : facts.areaName,
    chapters: facts.chapters.map((chapter) =>
      compact({
        areas: chapter.areaIds.map((id) => areaNames.get(id) ?? id),
        areaIds: [...chapter.areaIds],
        prefix: chapter.prefix ?? undefined,
        titlePage: chapter.titlePage,
        entries: chapter.entries,
        years: chapter.years,
      })
    ),
    entriesInNoChapter: facts.outsideChapters > 0 ? facts.outsideChapters : undefined,
    entries: facts.entries,
    liveSheets: facts.sheets - facts.printed,
    printedSheets: facts.printed,
    waitingToGather: facts.waiting,
    outsideGoal: onGoal ? facts.outside : undefined,
  });
}
