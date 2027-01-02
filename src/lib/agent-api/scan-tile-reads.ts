// The pure half of the scan-tile operations (#3158): how a tile's state is spelled to an agent, the
// size of its cut box in millimetres, and how a blind shortlist is scored against the stamp the tile
// was identified as.
//
// The operations exist so the assistant can suggest what an unidentified tile **could be** — the
// tile's own shortlist (#607), which the collector turns into an identification with a click — and so
// the collector can first measure how often its suggestions would have been right, on tiles already
// identified. The scoring is here, in code, so the pilot's figure is the app's count and not the
// model's arithmetic.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import { asQuarterTurn, isSideways } from "../tile-turn";
import { scanPixelsToMm } from "../scan-measure";
import {
  isRoughPerforation,
  perforationText,
  type AxisPerforation,
  type ReadPerforationType,
  type TilePerforation,
} from "../tile-perforation";
import { invalidRequest } from "./errors";

/** The database's tile states (`ScanTile.state`). */
export type ScanTileDbState = "unidentified" | "parked" | "consumed" | "discarded";

/**
 * A tile's state as an agent reads it — the screen's words, not the column's: a `parked` tile is one
 * the collector *set aside*, a `consumed` one became a copy.
 */
export const AGENT_TILE_STATES = {
  unidentified: "waiting",
  parked: "set_aside",
  consumed: "identified",
  discarded: "discarded",
} as const satisfies Record<ScanTileDbState, string>;

export type AgentTileState = (typeof AGENT_TILE_STATES)[ScanTileDbState];

/** The `state` filter of `list_scan_tiles`: one agent state, every open one (the default), or any. */
export const TILE_STATE_FILTERS = ["open", "waiting", "set_aside", "identified", "discarded", "any"] as const;

export type TileStateFilter = (typeof TILE_STATE_FILTERS)[number];

/** The database states a filter reaches, or `null` for every state. */
export function dbStatesFor(filter: string): readonly ScanTileDbState[] | null {
  switch (filter) {
    case "open":
      return ["unidentified", "parked"];
    case "waiting":
      return ["unidentified"];
    case "set_aside":
      return ["parked"];
    case "identified":
      return ["consumed"];
    case "discarded":
      return ["discarded"];
    case "any":
      return null;
    default:
      throw invalidRequest(`"${filter}" is not a tile state filter.`, TILE_STATE_FILTERS);
  }
}

/** The agent's word for a stored state; an unknown one (none exists) passes through as it is. */
export function agentTileState(state: string): string {
  return (AGENT_TILE_STATES as Record<string, string>)[state] ?? state;
}

/** Whether a stored state is one the shortlist can still be written on (`OPEN_TILE_STATES`). */
export function isOpenDbState(state: string): boolean {
  return state === "unidentified" || state === "parked";
}

/** The two sides of a tile. */
export const TILE_SIDES = ["front", "back"] as const;

export type TileSide = (typeof TILE_SIDES)[number];

/** A scale in dots per inch per axis of the scan, as a scanning profile states it. */
export interface TileScale {
  readonly x: number;
  readonly y: number;
}

/**
 * The cut box's size in millimetres, as the piece stands the right way up: the box addresses the
 * **sheet**, so a side turned a quarter swaps width and height. One decimal — the box is the cut, a
 * margin around the stamp, so a finer figure would claim a precision the box does not have. `null`
 * when the scan has no scale or the box no size.
 */
export function tileBoxMm(
  box: { readonly w: number | null; readonly h: number | null },
  turn: number | null | undefined,
  scale: TileScale | null
): { width: number; height: number } | null {
  if (!scale || box.w === null || box.h === null || box.w <= 0 || box.h <= 0) return null;
  const across = scanPixelsToMm(box.w, scale.x);
  const down = scanPixelsToMm(box.h, scale.y);
  if (!(across > 0) || !(down > 0)) return null;
  const sideways = isSideways(asQuarterTurn(turn ?? 0));
  const round = (mm: number) => Math.round(mm * 10) / 10;
  return sideways ? { width: round(down), height: round(across) } : { width: round(across), height: round(down) };
}

/** The scale a profile row states: its calibration where it has one, else its nominal dpi. */
export function profileRowScale(
  profile: { nominalDpi: number; calibratedDpiX: unknown; calibratedDpiY: unknown } | null | undefined
): TileScale | null {
  if (!profile) return null;
  const x = Number(profile.calibratedDpiX ?? NaN);
  const y = Number(profile.calibratedDpiY ?? NaN);
  if (x > 0 && y > 0) return { x, y };
  return profile.nominalDpi > 0 ? { x: profile.nominalDpi, y: profile.nominalDpi } : null;
}

// ── Perforation (#3805) ───────────────────────────────────────────────────────────────────────────

/** How far an agent may rely on a perforation: read off both sides of each axis, read in part, looked
 * for and not found, or the collector's own word. */
export type AgentPerforationStatus = "read" | "rough" | "unreadable" | "corrected";

export interface AgentPerforation {
  status: AgentPerforationStatus;
  /** As a catalogue prints it, horizontal first; `?` for an axis that could not be read. */
  value?: string;
  /** Teeth per 2 cm as measured, two decimals, for a value the app read. */
  horizontal?: number;
  vertical?: number;
  /** Comb and harrow cannot be told apart from one stamp. Absent where the corners do not say. */
  type?: ReadPerforationType;
}

/** A tile's perforation as an agent reads it, or null when there is none to state: no stated scale, or
 * not read yet. */
export function agentPerforation(perforation: TilePerforation): AgentPerforation | null {
  if (perforation.kind === "unmeasured") return null;
  const value = perforationText(perforation);
  if (value === null) return { status: "unreadable" };
  if (perforation.kind === "corrected") return { status: "corrected", value };
  const status = isRoughPerforation(perforation) ? "rough" : "read";
  if (perforation.kind !== "gauge") return { status, value };
  const measured = (axis: AxisPerforation) => (axis.kind === "gauge" ? Math.round(axis.gauge * 100) / 100 : null);
  const horizontal = measured(perforation.horizontal);
  const vertical = measured(perforation.vertical);
  return {
    status,
    value,
    ...(horizontal !== null ? { horizontal } : {}),
    ...(vertical !== null ? { vertical } : {}),
    ...(perforation.type ? { type: perforation.type } : {}),
  };
}

// ── Pictures ──────────────────────────────────────────────────────────────────────────────────────

/** The longest edge a tile picture is handed over at, unless the call asks otherwise. ~1,300 image
 *  tokens at 1000 px: enough to read a denomination and an inscription. */
export const DEFAULT_TILE_IMAGE_EDGE = 1000;
/** The longest edge a model is shown without being scaled down on its side anyway. */
export const MAX_AGENT_IMAGE_EDGE = 1568;
export const MIN_TILE_IMAGE_EDGE = 200;

/** A candidate stamp's picture is for comparing with a tile, so it is small by default. */
export const DEFAULT_STAMP_IMAGE_EDGE = 400;
export const MAX_STAMP_IMAGE_EDGE = 800;
export const MIN_STAMP_IMAGE_EDGE = 100;
/** Stamps one `get_stamp_images` call shows: a tile's shortlist and a few more. */
export const MAX_STAMP_IMAGES = 8;

/** A requested longest edge, defaulted and held inside its bounds (refused outside them). */
export function pictureEdge(requested: number | null, bounds: { min: number; max: number; fallback: number }): number {
  if (requested === null) return bounds.fallback;
  if (requested < bounds.min || requested > bounds.max) {
    throw invalidRequest(`"max_edge" must be between ${bounds.min} and ${bounds.max} pixels.`);
  }
  return requested;
}

// ── The shortlist ─────────────────────────────────────────────────────────────────────────────────

/** Stamps one `add_tile_candidates` or `remove_tile_candidates` call names. */
export const MAX_CANDIDATES_PER_CALL = 10;

// ── Scoring a blind shortlist (the pilot) ─────────────────────────────────────────────────────────

/** Entries one `check_tile_shortlists` call scores. */
export const MAX_SHORTLIST_CHECKS = 50;
/** Stamps one entry may list; ranks past it would not be a shortlist. */
export const MAX_SHORTLIST_LENGTH = 10;
/** The ranks the totals count up to. */
export const SCORE_RANKS = [1, 3, 5] as const;

export const SHORTLIST_CHECK_EXAMPLE = "`tile_id=<tile id>; stamps=st 120, st 118, Mi 301`";

/** One entry of `check_tile_shortlists`, read: the tile and its stamp references, best first. */
export function parseShortlistEntry(
  entry: string
): { ok: true; tileId: string; stamps: string[] } | { ok: false; reason: string } {
  const fields = new Map<string, string>();
  for (const part of entry.split(";")) {
    if (part.trim() === "") continue;
    const eq = part.indexOf("=");
    const name = eq < 0 ? "" : part.slice(0, eq).trim().toLocaleLowerCase();
    const value = eq < 0 ? "" : part.slice(eq + 1).trim();
    if (name !== "tile_id" && name !== "stamps") {
      return { ok: false, reason: `"${part.trim()}" is not \`tile_id=…\` or \`stamps=…\`. Write it as ${SHORTLIST_CHECK_EXAMPLE}.` };
    }
    if (fields.has(name)) return { ok: false, reason: `The entry names "${name}" twice.` };
    fields.set(name, value);
  }
  const tileId = fields.get("tile_id") ?? "";
  if (tileId === "") return { ok: false, reason: `The entry has no tile_id. Write it as ${SHORTLIST_CHECK_EXAMPLE}.` };
  const stamps = (fields.get("stamps") ?? "")
    .split(",")
    .map((ref) => ref.trim())
    .filter((ref) => ref !== "");
  if (stamps.length === 0) {
    return { ok: false, reason: `The entry lists no stamps. Write it as ${SHORTLIST_CHECK_EXAMPLE}.` };
  }
  if (stamps.length > MAX_SHORTLIST_LENGTH) {
    return { ok: false, reason: `The entry lists ${stamps.length} stamps; a shortlist is at most ${MAX_SHORTLIST_LENGTH}.` };
  }
  return { ok: true, tileId, stamps };
}

/**
 * Where the right answer came in one shortlist, 1-based, or `null` when it is not on it:
 *
 * - `exactRank` — the first listed stamp that **is** what the tile became (the copy's stamp, or one
 *   of its candidate set, #1651);
 * - `treeRank` — the first listed stamp in the **same variant tree** as it. A picture rarely settles
 *   a variant (perforation, watermark, shade), and the collector's own tools decide that step, so
 *   this is the figure that says whether the suggestion found the right stamp.
 *
 * A stamp listed twice counts at its first place; the ranks are over the list as sent.
 */
export function scoreShortlist(
  listed: readonly string[],
  answer: ReadonlySet<string>,
  rootOf: (stampId: string) => string
): { exactRank: number | null; treeRank: number | null } {
  const answerRoots = new Set([...answer].map(rootOf));
  const exact = listed.findIndex((id) => answer.has(id));
  const tree = listed.findIndex((id) => answerRoots.has(rootOf(id)));
  return { exactRank: exact < 0 ? null : exact + 1, treeRank: tree < 0 ? null : tree + 1 };
}

/** How many scored shortlists had the answer within each of {@link SCORE_RANKS}, and the share. */
export interface ScoreTotals {
  readonly scored: number;
  readonly exact: Readonly<Record<`top${(typeof SCORE_RANKS)[number]}`, { count: number; percent: number }>>;
  readonly tree: Readonly<Record<`top${(typeof SCORE_RANKS)[number]}`, { count: number; percent: number }>>;
}

export function scoreTotals(ranks: readonly { exactRank: number | null; treeRank: number | null }[]): ScoreTotals {
  const scored = ranks.length;
  const within = (pick: (r: { exactRank: number | null; treeRank: number | null }) => number | null) =>
    Object.fromEntries(
      SCORE_RANKS.map((top) => {
        const count = ranks.filter((r) => {
          const rank = pick(r);
          return rank !== null && rank <= top;
        }).length;
        const percent = scored === 0 ? 0 : Math.round((count / scored) * 1000) / 10;
        return [`top${top}`, { count, percent }];
      })
    ) as ScoreTotals["exact"];
  return { scored, exact: within((r) => r.exactRank), tree: within((r) => r.treeRank) };
}

/**
 * The root of each stamp's variant tree, from the parent links loaded so far: a stamp whose parent
 * is not in `parentOf` is taken as its own root's child at that point — the caller loads every
 * ancestor first ({@link missingParents}).
 */
export function variantRoots(parentOf: ReadonlyMap<string, string | null>): (stampId: string) => string {
  const memo = new Map<string, string>();
  return (stampId) => {
    const cached = memo.get(stampId);
    if (cached) return cached;
    let current = stampId;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      const parent = parentOf.get(current);
      if (!parent) break;
      current = parent;
    }
    memo.set(stampId, current);
    return current;
  };
}

/** The parents named in `parentOf` that it does not itself carry yet — the next round to load. */
export function missingParents(parentOf: ReadonlyMap<string, string | null>): string[] {
  const out = new Set<string>();
  for (const parent of parentOf.values()) if (parent && !parentOf.has(parent)) out.add(parent);
  return [...out];
}
