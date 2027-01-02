import "server-only";
import { collectionDb } from "../../db-handles";
import { readPhotoForAgent, type StoredPhotoRef } from "../../agent-pictures";
import { sortPhotos, normalizeRole } from "../../photos";
import { ScanValidationError } from "../../scan-sheets";
import { addTileCandidate, removeTileCandidate, setTilePerforation } from "../../scan-tiles";
import { perforationOfTile } from "../../tile-perforation";
import { checkBatchSize, countStatuses, refused, type BatchRefusal } from "../batch";
import { invalidRequest, notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import { optionalBoolean, optionalInteger, optionalString, requiredString, stringList } from "../params";
import {
  DEFAULT_STAMP_IMAGE_EDGE,
  DEFAULT_TILE_IMAGE_EDGE,
  MAX_AGENT_IMAGE_EDGE,
  MAX_CANDIDATES_PER_CALL,
  MAX_SHORTLIST_CHECKS,
  MAX_SHORTLIST_LENGTH,
  MAX_STAMP_IMAGES,
  MAX_STAMP_IMAGE_EDGE,
  MIN_STAMP_IMAGE_EDGE,
  MIN_TILE_IMAGE_EDGE,
  SHORTLIST_CHECK_EXAMPLE,
  TILE_SIDES,
  TILE_STATE_FILTERS,
  agentPerforation,
  agentTileState,
  dbStatesFor,
  isOpenDbState,
  missingParents,
  parseShortlistEntry,
  pictureEdge,
  profileRowScale,
  scoreShortlist,
  scoreTotals,
  tileBoxMm,
  variantRoots,
  type AgentPerforation,
  type TileScale,
  type TileSide,
} from "../scan-tile-reads";
import { ImageAnswer, type Operation, type OperationContext, type ParameterSpec } from "../types";
import { loadStampLabels, resolveStampRefs, resolveStampRefsEach, type StampLabel } from "./stamp-refs";

// The tiles cut from card scans, for the assistant (#3158; the owner, 2026-12-13). It reads them —
// with the picture, so a model in a chat can look at one — and keeps a tile's **shortlist** (#607,
// *It could be*), which the collector turns into an identification with one click. It never
// identifies: no copy is created, assigned, discarded, set aside or put back from here, and a tile is
// not a copy, so the copy-touching boundary (*What is deliberately absent*) is not crossed.
//
// `check_tile_shortlists` is the accuracy pilot's: the assistant shortlists tiles the collector has
// already identified, without being told what they became, and the app counts how often the right
// stamp was on the list.
//
// The pictures travel as bytes, the one place on `OPERATIONS` that does (`agent-pictures.ts`).

const TILE_ID_PARAMETER: ParameterSpec = {
  name: "tile_id",
  in: "path",
  type: "string",
  required: true,
  description: "The tile, as `list_scan_tiles` reports it.",
};

const STAMP_REFS_DESCRIPTION =
  "Stamps by short number (`st 123`), id, or a catalogue number naming exactly one stamp (`Mi 301`), best first.";

/** The tile a call is about: one of this collection's, with what every answer reads off it. */
async function loadTile(context: OperationContext, tileId: string) {
  const tile = await collectionDb(context.collectionId).scanTile.findFirst({
    where: { id: tileId, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
    select: {
      id: true,
      state: true,
      itemId: true,
      frontSheetId: true,
      backSheetId: true,
      frontW: true,
      frontH: true,
      backW: true,
      backH: true,
      frontTurn: true,
      backTurn: true,
      frontPerforation: true,
      perforationCorrection: true,
    },
  });
  if (!tile) {
    throw notFound(`No tile with id "${tileId}" is in this collection. Use \`list_scan_tiles\` to find the right id.`);
  }
  return tile;
}

/** The scale each sheet named measures at — its scanning profile, else the collection's default. */
async function sheetScales(context: OperationContext, sheetIds: readonly string[]): Promise<Map<string, TileScale | null>> {
  const ids = [...new Set(sheetIds)];
  if (ids.length === 0) return new Map();
  const PROFILE = { select: { nominalDpi: true, calibratedDpiX: true, calibratedDpiY: true } } as const;
  const [sheets, collection] = await Promise.all([
    collectionDb(context.collectionId).scanSheet.findMany({
      where: { id: { in: ids }, collectionId: context.collectionId },
      select: { id: true, scanningProfile: PROFILE },
    }),
    collectionDb(context.collectionId).collection.findUnique({ where: { id: context.collectionId }, select: { defaultScanningProfile: PROFILE } }),
  ]);
  const fallback = profileRowScale(collection?.defaultScanningProfile);
  return new Map(sheets.map((sheet) => [sheet.id, profileRowScale(sheet.scanningProfile) ?? fallback]));
}

/** A tile's perforation (#3805) as one field of an answer, or nothing where there is none to state. */
function perforationField(
  tile: Parameters<typeof perforationOfTile>[0],
  frontScale: TileScale | null | undefined
): { perforation?: AgentPerforation } {
  const perforation = agentPerforation(perforationOfTile(tile, frontScale));
  return perforation ? { perforation } : {};
}

/** A stamp as these answers name it. */
function stampAnswer(stampId: string, labels: ReadonlyMap<string, StampLabel>) {
  const label = labels.get(stampId);
  return {
    stampId,
    ...(label
      ? {
          stampNo: label.stampNo,
          ...(label.catalogNumbers.length > 0 ? { catalogNumbers: label.catalogNumbers } : {}),
          ...(label.name ? { name: label.name } : {}),
        }
      : {}),
  };
}

/** A tile's shortlist as it stands, in the order it was built. */
async function readShortlist(context: OperationContext, tileId: string) {
  const rows = await collectionDb(context.collectionId).scanTileCandidate.findMany({
    where: { tileId },
    select: { stampId: true },
    orderBy: { createdAt: "asc" },
  });
  const labels = await loadStampLabels(context, rows.map((row) => row.stampId));
  return rows.map((row) => stampAnswer(row.stampId, labels));
}

/** A `ScanValidationError` — the screen's own refusal — as this surface speaks. */
async function asScanWrite<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ScanValidationError) throw invalidRequest(error.message);
    throw error;
  }
}

// ── list_scan_tiles ───────────────────────────────────────────────────────────────────────────────

export const listScanTilesOperation: Operation = {
  name: "list_scan_tiles",
  method: "GET",
  path: "/scan-tiles",
  description:
    "List the tiles cut from card scans — one piece each, waiting to be identified, set aside, identified (it became a copy) or discarded. By default the open ones (waiting and set aside) of the whole collection; narrow with `purchase_id` and `batch`. Each row gives the tile's place (purchase, batch = card, position), which sides were scanned, the cut box's size in millimetres when the scan has a scale (the box is the cut around the stamp, so a little larger than the stamp), the perforation measured off its front picture or corrected by the collector, the condition marked on it, its note, and its shortlist (`candidates`, the screen's *It could be*; a row the in-app AI suggestions put there says `suggestedByAi` and its `likelihood`). Look at a tile with get_scan_tile_image; put stamps on its shortlist with add_tile_candidates. An identified tile's answer is given only with `with_answers=true` — leave it off while making blind shortlists for an accuracy check (check_tile_shortlists).",
  writes: false,
  parameters: [
    {
      name: "purchase_id",
      in: "query",
      type: "string",
      required: false,
      description: "Only this purchase's tiles (or an opening balance's), by id from `list_purchases`.",
    },
    {
      name: "batch",
      in: "query",
      type: "integer",
      required: false,
      description: "Only this card (batch number) of the purchase. Needs `purchase_id`.",
    },
    {
      name: "state",
      in: "query",
      type: "string",
      required: false,
      description:
        "`open` (default) — waiting and set aside; `waiting`; `set_aside`; `identified`; `discarded`; `any`.",
      values: TILE_STATE_FILTERS,
    },
    {
      name: "with_answers",
      in: "query",
      type: "boolean",
      required: false,
      description: "true adds, on an identified tile, the copy it became and that copy's stamp (`identifiedAs`).",
    },
  ],
  result: {
    kind: "list",
    description:
      "One row per tile, purchases newest first, then by card and position. `state` is waiting, set_aside, identified or discarded; `sides` the scanned sides; `boxMm` absent without a scale. `perforation` — `value` as a catalogue prints it, horizontal first; `status` read, rough (one side only, so not to be relied on), unreadable or corrected (the collector's own word); `type` comb_or_harrow or line where the corners tell — is absent without a scale or before it is measured. It is a rough measurement: it tells a 10 from a 13, not 10½ from 10¾.",
  },
  handler: async (context, params) => {
    const purchaseId = optionalString(params, "purchase_id");
    const batch = optionalInteger(params, "batch");
    if (batch !== null && purchaseId === null) {
      throw invalidRequest('"batch" needs "purchase_id": a card number is counted within its purchase.');
    }
    if (purchaseId !== null) {
      const purchase = await collectionDb(context.collectionId).purchase.findFirst({
        where: { id: purchaseId, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
        select: { id: true },
      });
      if (!purchase) {
        throw notFound(`No purchase with id "${purchaseId}" is in this collection. Use \`list_purchases\` to find the right id.`);
      }
    }
    const states = dbStatesFor(optionalString(params, "state") ?? "open");
    const withAnswers = optionalBoolean(params, "with_answers") ?? false;
    const window = parseListWindow(params);

    const where = {
      collectionId: context.collectionId,
      collection: { ownerId: context.ownerId },
      ...(purchaseId !== null ? { purchaseId } : {}),
      ...(batch !== null ? { batchNo: batch } : {}),
      ...(states !== null ? { state: { in: [...states] } } : {}),
    };
    const [total, tiles] = await Promise.all([
      collectionDb(context.collectionId).scanTile.count({ where }),
      collectionDb(context.collectionId).scanTile.findMany({
        where,
        orderBy: [{ purchase: { purchaseNo: "desc" } }, { purchaseId: "asc" }, { batchNo: "asc" }, { position: "asc" }],
        skip: window.offset,
        take: window.limit,
        select: {
          id: true,
          purchaseId: true,
          purchase: { select: { purchaseNo: true } },
          batchNo: true,
          position: true,
          state: true,
          note: true,
          itemId: true,
          frontSheetId: true,
          backSheetId: true,
          frontW: true,
          frontH: true,
          backW: true,
          backH: true,
          frontTurn: true,
          backTurn: true,
          frontPerforation: true,
          perforationCorrection: true,
          markCondition: { select: { name: true } },
          candidates: {
            select: { stampId: true, source: true, likelihood: true },
            orderBy: [{ rank: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
          },
          item: { select: { id: true, itemNo: true, stampId: true } },
        },
      }),
    ]);

    const scales = await sheetScales(
      context,
      tiles.flatMap((tile) => [tile.frontSheetId, tile.backSheetId].filter((id): id is string => id !== null))
    );
    const labels = await loadStampLabels(context, [
      ...tiles.flatMap((tile) => tile.candidates.map((c) => c.stampId)),
      ...(withAnswers ? tiles.flatMap((tile) => (tile.item ? [tile.item.stampId] : [])) : []),
    ]);

    const rows = tiles.map((tile) => {
      const sides = [...(tile.frontSheetId ? ["front"] : []), ...(tile.backSheetId ? ["back"] : [])];
      const boxMm = tile.frontSheetId
        ? tileBoxMm({ w: tile.frontW, h: tile.frontH }, tile.frontTurn, scales.get(tile.frontSheetId) ?? null)
        : tile.backSheetId
          ? tileBoxMm({ w: tile.backW, h: tile.backH }, tile.backTurn, scales.get(tile.backSheetId) ?? null)
          : null;
      return {
        id: tile.id,
        purchaseId: tile.purchaseId,
        purchaseNo: tile.purchase.purchaseNo,
        batch: tile.batchNo,
        position: tile.position,
        state: agentTileState(tile.state),
        sides,
        ...(boxMm ? { boxMm } : {}),
        ...perforationField(tile, tile.frontSheetId ? scales.get(tile.frontSheetId) : null),
        ...(tile.markCondition ? { markedCondition: tile.markCondition.name } : {}),
        ...(tile.note ? { note: tile.note } : {}),
        ...(tile.candidates.length > 0
          ? {
              candidates: tile.candidates.map((c) => ({
                ...stampAnswer(c.stampId, labels),
                // A row the in-app AI read put there (#3181), with how likely it judged it.
                ...(c.source === "ai" ? { suggestedByAi: true, ...(c.likelihood ? { likelihood: c.likelihood } : {}) } : {}),
              })),
            }
          : {}),
        ...(withAnswers && tile.state === "consumed" && tile.item
          ? { identifiedAs: { copyId: tile.item.id, copyNo: tile.item.itemNo, ...stampAnswer(tile.item.stampId, labels) } }
          : {}),
      };
    });
    return listResponse(rows, total, window);
  },
};

// ── get_scan_tile_image ───────────────────────────────────────────────────────────────────────────

const PHOTO_SELECT = {
  id: true,
  role: true,
  sortOrder: true,
  scanSheetId: true,
  storageBackend: true,
  storageKey: true,
  mime: true,
  width: true,
  height: true,
} as const;

export const getScanTileImageOperation: Operation = {
  name: "get_scan_tile_image",
  method: "GET",
  path: "/scan-tiles/{tile_id}/image",
  description:
    "Look at one side of a scan tile: answers the picture itself, after a line describing it, reduced to `max_edge` pixels on its longest edge (1000 by default). Works on an identified tile too — its picture moved onto the copy it became — which is what an accuracy check reads. Read what a picture can tell (country, denomination, inscriptions, design, colour, overprint), take the perforation from `perforation`, which the app measured, and leave watermark and shade to the collector's tools.",
  writes: false,
  parameters: [
    TILE_ID_PARAMETER,
    {
      name: "side",
      in: "query",
      type: "string",
      required: false,
      description: "`front` (default) or `back`.",
      values: TILE_SIDES,
    },
    {
      name: "max_edge",
      in: "query",
      type: "integer",
      required: false,
      description: `The longest edge in pixels, ${MIN_TILE_IMAGE_EDGE}–${MAX_AGENT_IMAGE_EDGE}; 1000 when omitted. A smaller picture costs less context.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The picture, and beside it the tile's id, the side, the picture's size in pixels, whether it was reduced, the cut box in millimetres when the scan has a scale, and the `perforation` as `list_scan_tiles` states it.",
  },
  handler: async (context, params) => {
    const tileId = requiredString(params, "tile_id");
    const side = (optionalString(params, "side") ?? "front") as TileSide;
    if (!(TILE_SIDES as readonly string[]).includes(side)) {
      throw invalidRequest(`"${side}" is not a side.`, TILE_SIDES);
    }
    const edge = pictureEdge(optionalInteger(params, "max_edge"), {
      min: MIN_TILE_IMAGE_EDGE,
      max: MAX_AGENT_IMAGE_EDGE,
      fallback: DEFAULT_TILE_IMAGE_EDGE,
    });
    const tile = await loadTile(context, tileId);
    const sheetId = side === "front" ? tile.frontSheetId : tile.backSheetId;
    if (sheetId === null) throw invalidRequest(`This tile has no ${side} picture.`, TILE_SIDES.filter((s) => s !== side));

    // On the tile while it is one; on the copy once it became one — the same `Photo` row moved owner
    // (#567), still naming the sheet it was cut from (#1915).
    if (tile.state === "consumed" && tile.itemId === null) {
      throw notFound("The copy this tile became has been deleted, and its pictures with it.");
    }
    const photos = await collectionDb(context.collectionId).photo.findMany({
      where: tile.state === "consumed" ? { itemId: tile.itemId, scanSheetId: sheetId } : { tileId: tile.id },
      select: PHOTO_SELECT,
    });
    const photo =
      photos.find((p) => p.role === side) ??
      photos
        .filter((p) => p.scanSheetId === sheetId)
        .map((p) => ({ ...p, role: normalizeRole(p.role) }))
        .sort(sortPhotos)[0];
    if (!photo) {
      throw notFound(
        tile.state === "consumed"
          ? `The ${side} picture of this tile is no longer on the copy it became.`
          : `This tile's ${side} picture is missing.`
      );
    }
    const picture = await readPhotoForAgent(photo as StoredPhotoRef, edge);
    const scales = await sheetScales(context, [sheetId, ...(tile.frontSheetId ? [tile.frontSheetId] : [])]);
    const scale = scales.get(sheetId) ?? null;
    const frontScale = tile.frontSheetId ? scales.get(tile.frontSheetId) : null;
    const boxMm =
      side === "front"
        ? tileBoxMm({ w: tile.frontW, h: tile.frontH }, tile.frontTurn, scale)
        : tileBoxMm({ w: tile.backW, h: tile.backH }, tile.backTurn, scale);
    return new ImageAnswer(
      {
        tileId: tile.id,
        state: agentTileState(tile.state),
        side,
        widthPx: picture.widthPx,
        heightPx: picture.heightPx,
        reduced: picture.reduced,
        ...(boxMm ? { boxMm } : {}),
        ...perforationField(tile, frontScale),
      },
      [{ mimeType: picture.mimeType, data: picture.bytes.toString("base64") }]
    );
  },
};

// ── get_stamp_images ──────────────────────────────────────────────────────────────────────────────

export const getStampImagesOperation: Operation = {
  name: "get_stamp_images",
  method: "GET",
  path: "/stamp-images",
  description: `Look at the main picture of up to ${MAX_STAMP_IMAGES} catalogue stamps, to compare a scan tile with the stamps it could be. Answers the pictures themselves, each after a line naming its stamp, reduced to \`max_edge\` pixels (400 by default). A stamp with no picture is named in the description and has none.`,
  writes: false,
  parameters: [
    {
      name: "stamps",
      in: "query",
      type: "string[]",
      required: true,
      description: `${STAMP_REFS_DESCRIPTION} At most ${MAX_STAMP_IMAGES}.`,
    },
    {
      name: "max_edge",
      in: "query",
      type: "integer",
      required: false,
      description: `The longest edge in pixels, ${MIN_STAMP_IMAGE_EDGE}–${MAX_STAMP_IMAGE_EDGE}; 400 when omitted.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`stamps`: each stamp named (short number, catalogue numbers, name) with `picture` true or false; then the pictures, in that order.",
  },
  handler: async (context, params) => {
    const refs = stringList(params, "stamps");
    if (refs.length > MAX_STAMP_IMAGES) {
      throw invalidRequest(`"stamps" names ${refs.length} stamps; one call shows at most ${MAX_STAMP_IMAGES}.`);
    }
    const edge = pictureEdge(optionalInteger(params, "max_edge"), {
      min: MIN_STAMP_IMAGE_EDGE,
      max: MAX_STAMP_IMAGE_EDGE,
      fallback: DEFAULT_STAMP_IMAGE_EDGE,
    });
    const stampIds = await resolveStampRefs(context, refs, "stamps");
    const [labels, photos] = await Promise.all([
      loadStampLabels(context, stampIds),
      collectionDb(context.collectionId).photo.findMany({ where: { stampId: { in: stampIds } }, select: { ...PHOTO_SELECT, stampId: true } }),
    ]);
    const stamps: Record<string, unknown>[] = [];
    const pictures: { mimeType: string; data: string; label: string }[] = [];
    for (const stampId of stampIds) {
      const answer = stampAnswer(stampId, labels);
      const main = photos
        .filter((p) => p.stampId === stampId)
        .map((p) => ({ ...p, role: normalizeRole(p.role) }))
        .sort(sortPhotos)[0];
      stamps.push({ ...answer, picture: main !== undefined });
      if (!main) continue;
      const picture = await readPhotoForAgent(main as StoredPhotoRef, edge);
      const label = labels.get(stampId);
      pictures.push({
        mimeType: picture.mimeType,
        data: picture.bytes.toString("base64"),
        label: [label ? `st ${label.stampNo}` : stampId, ...(label?.catalogNumbers ?? []), label?.name ?? ""]
          .filter((part) => part !== "")
          .join(" · "),
      });
    }
    return new ImageAnswer({ stamps }, pictures);
  },
};

// ── add_tile_candidates / remove_tile_candidates ──────────────────────────────────────────────────

const CANDIDATE_STAMPS_PARAMETER = (verb: string): ParameterSpec => ({
  name: "stamps",
  in: verb === "add" ? "body" : "query",
  type: "string[]",
  required: true,
  description: `${STAMP_REFS_DESCRIPTION} At most ${MAX_CANDIDATES_PER_CALL}.`,
});

/** The open tile a shortlist write is about, and the stamps it names. */
async function shortlistWrite(context: OperationContext, params: Parameters<Operation["handler"]>[1]) {
  const tileId = requiredString(params, "tile_id");
  const refs = stringList(params, "stamps");
  if (refs.length > MAX_CANDIDATES_PER_CALL) {
    throw invalidRequest(`"stamps" names ${refs.length} stamps; one call takes at most ${MAX_CANDIDATES_PER_CALL}.`);
  }
  const tile = await loadTile(context, tileId);
  if (!isOpenDbState(tile.state)) {
    throw invalidRequest(
      tile.state === "consumed"
        ? "That tile has already been identified; its shortlist is gone with the question."
        : "That tile was discarded. The collector puts it back before it is identified."
    );
  }
  return { tileId, stampIds: await resolveStampRefs(context, refs, "stamps") };
}

export const addTileCandidatesOperation: Operation = {
  name: "add_tile_candidates",
  method: "POST",
  path: "/scan-tiles/{tile_id}/candidates",
  description:
    "Put stamps on a scan tile's shortlist — the screen's *It could be*, which the collector identifies the tile from with one click. Name only stamps of this collection the picture could be, best first; this never identifies the tile. Only on an open tile (waiting or set aside). A stamp already on the list stays where it is.",
  writes: true,
  parameters: [TILE_ID_PARAMETER, CANDIDATE_STAMPS_PARAMETER("add")],
  result: { kind: "object", description: "The tile's id and its shortlist as it now stands (`candidates`), in the order it was built." },
  handler: async (context, params) => {
    const { tileId, stampIds } = await shortlistWrite(context, params);
    await asScanWrite(async () => {
      // One stamp at a time, in the order named, so the list reads back best first.
      for (const stampId of stampIds) await addTileCandidate(context.ownerId, context.collectionId, [tileId], stampId);
    });
    return { tileId, candidates: await readShortlist(context, tileId) };
  },
};

export const removeTileCandidatesOperation: Operation = {
  name: "remove_tile_candidates",
  method: "DELETE",
  path: "/scan-tiles/{tile_id}/candidates",
  description:
    "Take stamps off a scan tile's shortlist (*It could be*). A stamp not on it is no error. Only on an open tile.",
  writes: true,
  parameters: [TILE_ID_PARAMETER, CANDIDATE_STAMPS_PARAMETER("remove")],
  result: { kind: "object", description: "The tile's id and its shortlist as it now stands (`candidates`)." },
  handler: async (context, params) => {
    const { tileId, stampIds } = await shortlistWrite(context, params);
    await asScanWrite(async () => {
      for (const stampId of stampIds) await removeTileCandidate(context.ownerId, context.collectionId, [tileId], stampId);
    });
    return { tileId, candidates: await readShortlist(context, tileId) };
  },
};

// ── set_tile_perforation (#3805) ──────────────────────────────────────────────────────────────────

export const setTilePerforationOperation: Operation = {
  name: "set_tile_perforation",
  method: "PATCH",
  path: "/scan-tiles/{tile_id}/perforation",
  description:
    "Correct the perforation the app measured off a scan tile's picture, or take the correction back. Do it on the collector's word, or with a measurement they gave: the app's own reading stays beneath and comes back with `clear`. Send `perforation` as a catalogue prints it, horizontal first (`11½`, `11½ x 12`, `comb 11½ x 11`, `imperf`), or `clear`. Only on an open tile (waiting or set aside). It changes no stamp and no copy.",
  writes: true,
  parameters: [
    TILE_ID_PARAMETER,
    {
      name: "perforation",
      in: "body",
      type: "string",
      required: false,
      description: "The perforation as a catalogue prints it, horizontal first.",
    },
    {
      name: "clear",
      in: "body",
      type: "boolean",
      required: false,
      description: "true takes the correction off, so the app's own reading shows again.",
    },
  ],
  result: {
    kind: "object",
    description: "The tile's id and its `perforation` as it now stands; absent when there is neither a correction nor a reading.",
  },
  handler: async (context, params) => {
    const tileId = requiredString(params, "tile_id");
    const perforation = optionalString(params, "perforation");
    const clear = optionalBoolean(params, "clear") === true;
    if (clear === (perforation !== null)) {
      throw invalidRequest('Send "perforation" to correct it or "clear": true to take the correction off, one of the two. Nothing was changed.');
    }
    await loadTile(context, tileId);
    await asScanWrite(() => setTilePerforation(context.ownerId, context.collectionId, tileId, perforation));
    const tile = await loadTile(context, tileId);
    const scales = await sheetScales(context, tile.frontSheetId ? [tile.frontSheetId] : []);
    return { tileId, ...perforationField(tile, tile.frontSheetId ? scales.get(tile.frontSheetId) : null) };
  },
};

// ── check_tile_shortlists ─────────────────────────────────────────────────────────────────────────

/** Every stamp's parent, up the tree, for the stamps named — loaded a generation at a time. */
async function loadParents(context: OperationContext, stampIds: readonly string[]): Promise<Map<string, string | null>> {
  const parentOf = new Map<string, string | null>();
  let next = [...new Set(stampIds)];
  // A variant tree is a handful of generations deep; the bound only stops a cycle the schema forbids.
  for (let depth = 0; next.length > 0 && depth < 20; depth++) {
    const rows = await collectionDb(context.collectionId).stamp.findMany({
      where: { id: { in: next }, collectionId: context.collectionId },
      select: { id: true, parentId: true },
    });
    for (const row of rows) parentOf.set(row.id, row.parentId);
    for (const id of next) if (!parentOf.has(id)) parentOf.set(id, null);
    next = missingParents(parentOf);
  }
  return parentOf;
}

export const checkTileShortlistsOperation: Operation = {
  name: "check_tile_shortlists",
  // POST although it writes nothing: an entry's stamps are comma-separated, and a query string reads a
  // comma as a list separator (`params.ts`).
  method: "POST",
  path: "/scan-tiles/shortlist-check",
  description: `Score shortlists made blind for tiles the collector has already identified — the accuracy check of tile suggestions. Each entry is ${SHORTLIST_CHECK_EXAMPLE}: the tile and the stamps you would have suggested, best first (at most ${MAX_SHORTLIST_LENGTH}). For each it answers where the right stamp came (\`exactRank\`) and where the first stamp of its variant tree came (\`treeRank\`; a picture rarely settles a variant), then reveals the answer; the totals count the lists with the answer in the top 1, 3 and 5. Make every shortlist before calling this, and do not read the answers first (\`list_scan_tiles\` without \`with_answers\`). Writes nothing.`,
  writes: false,
  parameters: [
    {
      name: "entries",
      in: "body",
      type: "string[]",
      required: true,
      description: `Up to ${MAX_SHORTLIST_CHECKS} entries, each ${SHORTLIST_CHECK_EXAMPLE}; stamps comma-separated, by short number, id or a catalogue number naming one stamp.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`results`: per entry, by `index`, `scored` with `exactRank` / `treeRank` (null when not on the list) and the `answer`, or `refused` with the reason. `totals`: `scored`, and for `exact` and `tree` the count and percent within the top 1, 3 and 5. `statuses` counts each.",
  },
  handler: async (context, params) => {
    const entries = stringList(params, "entries");
    checkBatchSize(entries, "entries", MAX_SHORTLIST_CHECKS, "entry", SHORTLIST_CHECK_EXAMPLE);

    const parsed = entries.map(parseShortlistEntry);
    const tileIds = [...new Set(parsed.flatMap((p) => (p.ok ? [p.tileId] : [])))];
    const tiles = await collectionDb(context.collectionId).scanTile.findMany({
      where: { id: { in: tileIds }, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
      select: {
        id: true,
        state: true,
        item: { select: { stampId: true, candidates: { select: { stampId: true } } } },
      },
    });
    const tileById = new Map(tiles.map((tile) => [tile.id, tile]));
    const refAnswers = await resolveStampRefsEach(context, parsed.flatMap((p) => (p.ok ? p.stamps : [])));

    type Scored = { index: number; status: "scored"; tileId: string; answerIds: string[]; listedIds: string[] };
    const prepared: (Scored | BatchRefusal)[] = parsed.map((entry, index) => {
      if (!entry.ok) return refused(index, entry.reason);
      const tile = tileById.get(entry.tileId);
      if (!tile) {
        return refused(index, `No tile with id "${entry.tileId}" is in this collection. Use \`list_scan_tiles\` with \`state=identified\`.`);
      }
      if (tile.state !== "consumed" || !tile.item) {
        return refused(index, `That tile is ${agentTileState(tile.state)}, not identified, so it has no answer to check against.`);
      }
      const listedIds: string[] = [];
      for (const ref of entry.stamps) {
        const answer = refAnswers.get(ref.trim());
        if (!answer || !("stampId" in answer)) {
          return refused(index, `"${ref}": ${answer && "reason" in answer ? answer.reason : "names no stamp."}`, answer && "accepted" in answer ? answer.accepted : undefined);
        }
        listedIds.push(answer.stampId);
      }
      const answerIds = [tile.item.stampId, ...tile.item.candidates.map((c) => c.stampId)];
      return { index, status: "scored", tileId: tile.id, answerIds, listedIds };
    });

    const scored = prepared.filter((row): row is Scored => row.status === "scored");
    const parentOf = await loadParents(context, scored.flatMap((row) => [...row.answerIds, ...row.listedIds]));
    const rootOf = variantRoots(parentOf);
    const labels = await loadStampLabels(context, [...new Set(scored.flatMap((row) => row.answerIds))]);

    const results = prepared.map((row) => {
      if (row.status !== "scored") return row;
      const ranks = scoreShortlist(row.listedIds, new Set(row.answerIds), rootOf);
      return {
        index: row.index,
        status: row.status,
        tileId: row.tileId,
        listed: row.listedIds.length,
        exactRank: ranks.exactRank,
        treeRank: ranks.treeRank,
        answer: stampAnswer(row.answerIds[0], labels),
        ...(row.answerIds.length > 1
          ? { answerCandidates: row.answerIds.slice(1).map((id) => stampAnswer(id, labels)) }
          : {}),
      };
    });
    return {
      results,
      totals: scoreTotals(results.flatMap((row) => ("exactRank" in row ? [row] : []))),
      statuses: countStatuses(results, ["scored", "refused"] as const),
    };
  },
};

/** This module's operations, in the order the registry lists them (#3304). */
export const scanTilesOperations: readonly Operation[] = [
  listScanTilesOperation,
  getScanTileImageOperation,
  getStampImagesOperation,
  addTileCandidatesOperation,
  removeTileCandidatesOperation,
  setTilePerforationOperation,
  checkTileShortlistsOperation,
];
