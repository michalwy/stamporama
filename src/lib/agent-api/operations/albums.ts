import "server-only";
import { collectionDb } from "../../db-handles";
import { getAlbumChapters } from "../../album-chapter-edits";
import { getAlbumGathering, getAlbums } from "../../albums";
import { getAlbumSheetCounts } from "../../goal-albums";
import { albumRow } from "../album-reads";
import type { AgentAlbum } from "../album-reads";
import { listResponse, parseListWindow } from "../list";
import type { ListResponse } from "../list";
import { optionalString } from "../params";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { INCLUDE_SPECIALISED_PARAMETER, includeSpecialisedParam } from "./checklist-type-params";
import { resolveGoal } from "./goals";

// The albums, read (#3264; ADR-0045 as amended by #3261 and #3262) — which albums a goal has, how
// each is divided into chapters, and what each is waiting for.
//
// **No rule here.** Every figure is the album's own screen's, read by that screen's function, so the
// assistant and the screen cannot disagree:
//
// | `list_albums` says | read by | which is |
// | --- | --- | --- |
// | the albums, their source, `entries` | `getAlbums` | the Albums list |
// | `chapters`, `entriesInNoChapter` | `getAlbumChapters` | the album's **Chapters…** |
// | `waitingToGather`, `outsideGoal` | `getAlbumGathering` | *Gather new checklists (N)* and the *outside the goal* marks |
// | `liveSheets`, `printedSheets` | `getAlbumSheetCounts` | the album's plan, as its summary strip counts it |
//
// **Reads only, and by absence** (`tests/unit/agent-api-operation-boundary.test.ts`): creating an
// album, linking one to a goal, gathering and changing chapters each move pages that may go onto
// paper, and stay on the screen.
//
// **One album costs a plan.** A live sheet is a derivation and exists nowhere but in a plan
// (ADR-0045 §3), so the sheets of each album on the page are planned — one after another, not all at
// once: a plan is the heaviest read the app has, and a page of twenty-five at once would be
// twenty-five of them racing for the same connections.

export async function readAlbums(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentAlbum>> {
  const window = parseListWindow(params);
  const includeSpecialised = includeSpecialisedParam(params);
  const goalRef = optionalString(params, "goal");

  let albums = await getAlbums(context.ownerId, context.collectionId);
  if (goalRef !== null) {
    // A collection with no goals answers an empty list, as the goal reads do (#3132).
    const goal = await resolveGoal(context, goalRef);
    albums = goal ? albums.filter((album) => album.goal?.id === goal.id) : [];
  }
  const page = albums.slice(window.offset, window.offset + window.limit);
  if (page.length === 0) return listResponse([], albums.length, window);

  const areas = await collectionDb(context.collectionId).collectionArea.findMany({
    where: { collectionId: context.collectionId },
    select: { id: true, name: true },
  });
  const areaNames = new Map(areas.map((area) => [area.id, area.name]));

  const items: AgentAlbum[] = [];
  for (const album of page) {
    const [chapters, gathering, sheets] = await Promise.all([
      getAlbumChapters(context.ownerId, context.collectionId, album.id),
      getAlbumGathering(context.ownerId, context.collectionId, album.id, includeSpecialised),
      getAlbumSheetCounts(context.ownerId, context.collectionId, album.id),
    ]);
    items.push(
      albumRow(
        {
          id: album.id,
          name: album.name,
          language: album.language,
          goal: album.goal,
          yearFrom: album.yearFrom,
          yearTo: album.yearTo,
          areaId: album.collectionAreaId,
          areaName: album.areaName,
          entries: album.entryCount,
          chapters: chapters?.chapters ?? [],
          outsideChapters: chapters?.outside ?? 0,
          sheets: sheets.sheets,
          printed: sheets.printed,
          waiting: gathering?.waiting ?? 0,
          outside: gathering?.outsideEntryIds.length ?? 0,
        },
        areaNames
      )
    );
  }
  return listResponse(items, albums.length, window);
}

export const listAlbumsOperation: Operation = {
  name: "list_albums",
  method: "GET",
  path: "/albums",
  description:
    "The collection's albums — the printed album pages the collector plans, not storage locations — each with where its contents come from, how it is divided into chapters and what it is waiting for. An album takes its checklists from a collecting goal (`source: \"goal\"`, with the album's own years where one goal is several volumes) or, where no goal is set on it, from one area (`source: \"area\"`). This is the operation for `which albums does this goal have`, `what is this album still waiting to gather` and `how much of it is printed`. It only reads: making an album, linking one to a goal, gathering checklists and changing chapters are done on the album's screen, because each moves pages that may already be on paper.",
  writes: false,
  parameters: [
    {
      name: "goal",
      in: "query",
      type: "string",
      required: false,
      description:
        "Only the albums made from this goal — its name or id from `collectingGoals` in `get_collection_vocabulary`. A paused goal answers too. Left out, every album is listed, in the order the Albums screen lists them.",
    },
    {
      ...INCLUDE_SPECIALISED_PARAMETER,
      description:
        "true to count specialised checklists too in `waitingToGather` of an album with no goal — the Entries tab's *Show specialised checklists* switch. An album on a goal counts the kinds its goal, or the album itself, states, and does not read this.",
    },
  ],
  result: {
    kind: "list",
    description:
      "Albums: `albumId`, `name`, `language`, `source` with `goal` and `goalId` (and the album's own `yearFrom` / `yearTo` inside the goal, absent where it takes every year) or `area` and `areaId`; `chapters` in the order they print, each with its `areas` (and `areaIds`), the `prefix` its sheets are named under, `titlePage`, `entries` and `years` — an album never divided is one chapter of its own area with no title page; `entriesInNoChapter` where some checklists fall in none; `entries`, the checklists in the album; `liveSheets` and `printedSheets`; `waitingToGather`, the checklists it would gather and does not hold yet; and, on an album made from a goal, `outsideGoal`, the entries it holds that the goal no longer names — kept until the collector removes them.",
  },
  handler: async (context, params) => readAlbums(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const albumsOperations: readonly Operation[] = [
  listAlbumsOperation,
];
