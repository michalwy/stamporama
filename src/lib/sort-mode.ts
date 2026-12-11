// Sort mode (#3024): putting the order's to-sort copies away **one at a time**.
//
// Pure — no Prisma, no DOM — so the dialog, the server read and the unit tests share one reading of
// the three things the mode decides: the order the copies come up in, where on its card a copy lies,
// and the session (the pile being packed, what was skipped, what *Back* undoes).
//
// Nothing here writes. The pile is filed by the existing bulk Store write; until then it is only
// state, kept in the browser per order (the owner, 2026-12-11).

import { readingRows, type Box } from "./scan-boxes";

/** The two orders the owner asked for (2026-12-11): the cards as they lie — card, then tile — or the
 *  order the copies were identified in. */
export type SortModeOrder = "card" | "identification";

export const SORT_MODE_ORDERS: readonly { key: SortModeOrder; label: string; hint: string }[] = [
  {
    key: "card",
    label: "Card scans",
    hint: "Card by card, each in the order its tiles are numbered",
  },
  {
    key: "identification",
    label: "Identification",
    hint: "In the order the copies were identified (added)",
  },
];

export function parseSortModeOrder(value: unknown): SortModeOrder {
  return value === "identification" ? "identification" : "card";
}

/** Where a queued copy came from — the part of `ItemScanOrigin` the order and the map read. */
export interface SortQueueScan {
  tilePurchaseId: string;
  batchNo: number;
  tilePosition: number;
  tileId: string;
}

export interface SortQueueEntry {
  id: string;
  scan: SortQueueScan | null;
}

/** A card's key in the queue's card list: the order its tiles are on, and its batch number. */
export function sortCardKey(purchaseId: string, batchNo: number): string {
  return `${purchaseId}:${batchNo}`;
}

/**
 * The queue in the order asked for. The entries arrive in **identification** order (the order the
 * copies were added — the sort screen's own *Order added*), so that order is the input as it stands.
 * *Card scans* orders by card, then by tile; this order's own cards first, then a card of another
 * order (a copy attached here keeps the card it was identified off); copies with no tile last, in
 * identification order. Stable, so equal keys keep the order they came in.
 */
export function orderSortQueue<T extends SortQueueEntry>(
  entries: readonly T[],
  order: SortModeOrder,
  purchaseId: string
): T[] {
  if (order === "identification") return [...entries];
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const sa = a.entry.scan;
      const sb = b.entry.scan;
      if (!sa || !sb) return (sa ? 0 : 1) - (sb ? 0 : 1) || a.index - b.index;
      const ha = sa.tilePurchaseId === purchaseId ? 0 : 1;
      const hb = sb.tilePurchaseId === purchaseId ? 0 : 1;
      return (
        ha - hb ||
        (sa.tilePurchaseId < sb.tilePurchaseId ? -1 : sa.tilePurchaseId > sb.tilePurchaseId ? 1 : 0) ||
        sa.batchNo - sb.batchNo ||
        sa.tilePosition - sb.tilePosition ||
        a.index - b.index
      );
    })
    .map((e) => e.entry);
}

// ── The card map ──────────────────────────────────────────────────────────────────────────────

/** One tile of a card, as the map draws it. */
export interface SortCardTile {
  id: string;
  position: number;
  /** The front box, or the back box on a back-only tile, in the sheet's original pixels. Null when
   *  the tile has neither (it cannot be placed on the map). */
  box: Box | null;
  /** The copy the tile became, or null. A copy in the queue is drawn by the session's state. */
  itemId: string | null;
  /** For a tile whose copy is **not** in the queue: `stored` when it became a copy that is now put
   *  away (delivered), `other` for everything else — still to identify, parked, discarded, or a copy
   *  this filter does not walk. */
  status: "stored" | "other";
}

/** A card scan, as Sort mode's map needs it: its size and its tiles. No picture — the map is drawn
 *  from the boxes, so it still works after the sheet itself is purged (#578). */
export interface SortCard {
  key: string;
  purchaseId: string;
  batchNo: number;
  label: string | null;
  /** The sheet's original size, the boxes' coordinate space. */
  width: number;
  height: number;
  tiles: SortCardTile[];
}

/** Where a tile lies on its card: its row (strip), counted from 1 at the top, and its place in that
 *  row, counted from 1 at the left. Read through the same bands as the tile numbering
 *  (`readingRows`), so *row 4* is the strip the numbers themselves follow. */
export interface TilePlace {
  row: number;
  rows: number;
  column: number;
  columns: number;
}

export function tilePlace(card: SortCard, tileId: string): TilePlace | null {
  const placed = card.tiles.filter((t): t is SortCardTile & { box: Box } => t.box !== null);
  const rows = readingRows(placed.map((t) => t.box));
  for (let r = 0; r < rows.length; r++) {
    const c = rows[r].findIndex((i) => placed[i].id === tileId);
    if (c >= 0) return { row: r + 1, rows: rows.length, column: c + 1, columns: rows[r].length };
  }
  return null;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** *row 4, 1st from the left* — the line under the card's name. The last in a row of more than
 *  two reads from the right, which is where the eye finds it. */
export function describeTilePlace(place: TilePlace): string {
  const { row, column, columns } = place;
  const where =
    columns > 2 && column === columns ? "last on the right" : `${ordinal(column)} from the left`;
  return `row ${row}, ${where}`;
}

// ── The session ───────────────────────────────────────────────────────────────────────────────

/** One step *Back* can undo. */
export interface SortStep {
  kind: "place" | "skip";
  id: string;
}

/**
 * What a round of Sort mode has done so far. Ids only: the copies themselves come from the queue
 * read, and an id the queue no longer holds (stored, or changed elsewhere) is dropped by
 * {@link reconcileSortSession}.
 */
export interface SortSession {
  /** Placed on the strip being packed, in the order placed. What Store files. */
  pile: string[];
  /** Passed over this round; they come back once everything else is through (the owner,
   *  2026-12-11). */
  skipped: string[];
  /** The steps *Back* undoes, latest last. */
  history: SortStep[];
  /** The copy taken out of turn (a tile clicked on the map, a copy taken back off the pile), or
   *  null to follow the queue. */
  current: string | null;
}

export const EMPTY_SORT_SESSION: SortSession = { pile: [], skipped: [], history: [], current: null };

/** The copies still to come this round, in queue order: neither in the pile nor skipped. */
export function pendingSortIds(queue: readonly string[], s: SortSession): string[] {
  const done = new Set([...s.pile, ...s.skipped]);
  return queue.filter((id) => !done.has(id));
}

/** The copy on screen: the one taken out of turn if it is still pending, else the next in turn.
 *  Null once nothing is pending — the round is over, or only skipped copies are left. */
export function currentSortId(queue: readonly string[], s: SortSession): string | null {
  const pending = pendingSortIds(queue, s);
  if (s.current && pending.includes(s.current)) return s.current;
  return pending[0] ?? null;
}

/** *Placed — next*: the copy on screen goes onto the pile. */
export function placeCurrent(queue: readonly string[], s: SortSession): SortSession {
  const id = currentSortId(queue, s);
  if (!id) return s;
  return { ...s, pile: [...s.pile, id], history: [...s.history, { kind: "place", id }], current: null };
}

/** *Skip*: the copy on screen waits until the end of the round. Nothing is written. */
export function skipCurrent(queue: readonly string[], s: SortSession): SortSession {
  const id = currentSortId(queue, s);
  if (!id) return s;
  return {
    ...s,
    skipped: [...s.skipped, id],
    history: [...s.history, { kind: "skip", id }],
    current: null,
  };
}

/** *Back*: the last *Placed* or *Skip* is undone and that copy is on screen again. */
export function stepBack(s: SortSession): SortSession {
  const last = s.history[s.history.length - 1];
  if (!last) return s;
  return {
    pile: s.pile.filter((id) => id !== last.id),
    skipped: s.skipped.filter((id) => id !== last.id),
    history: s.history.slice(0, -1),
    current: last.id,
  };
}

/** Take a copy next, out of turn — a tile clicked on the map, or one taken back off the pile. */
export function takeSortId(queue: readonly string[], s: SortSession, id: string): SortSession {
  if (!queue.includes(id)) return s;
  return {
    pile: s.pile.filter((p) => p !== id),
    skipped: s.skipped.filter((p) => p !== id),
    history: s.history.filter((h) => h.id !== id),
    current: id,
  };
}

/** Take a copy off the pile without making it current: it goes back to its turn. */
export function unpileSortId(s: SortSession, id: string): SortSession {
  return {
    ...s,
    pile: s.pile.filter((p) => p !== id),
    history: s.history.filter((h) => h.id !== id),
  };
}

/** *Go through the skipped*: the round's skipped copies are pending again, in queue order. */
export function revisitSkipped(s: SortSession): SortSession {
  const skipped = new Set(s.skipped);
  return {
    ...s,
    skipped: [],
    history: s.history.filter((h) => !(h.kind === "skip" && skipped.has(h.id))),
    current: null,
  };
}

/** After a Store: the filed copies leave the pile and the history; skipped ones stay skipped. */
export function afterSortStore(s: SortSession, storedIds: readonly string[]): SortSession {
  const stored = new Set(storedIds);
  return {
    ...s,
    pile: s.pile.filter((id) => !stored.has(id)),
    history: s.history.filter((h) => !stored.has(h.id)),
    current: s.current && stored.has(s.current) ? null : s.current,
  };
}

/** Drop every id the queue no longer holds — a copy stored, or edited out of the filter, elsewhere. */
export function reconcileSortSession(queue: readonly string[], s: SortSession): SortSession {
  const inQueue = new Set(queue);
  const pile = s.pile.filter((id) => inQueue.has(id));
  const skipped = s.skipped.filter((id) => inQueue.has(id));
  const history = s.history.filter((h) => inQueue.has(h.id));
  const current = s.current && inQueue.has(s.current) ? s.current : null;
  if (
    pile.length === s.pile.length &&
    skipped.length === s.skipped.length &&
    history.length === s.history.length &&
    current === s.current
  ) {
    return s;
  }
  return { pile, skipped, history, current };
}

/** What the browser keeps per order: the session and the order chosen (the owner, 2026-12-11). */
export interface StoredSortMode {
  order: SortModeOrder;
  session: SortSession;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Read back what {@link StoredSortMode} wrote — tolerant of a missing, older or hand-edited entry,
 *  which reads as a fresh round in card order. */
export function parseStoredSortMode(raw: string | null): StoredSortMode {
  if (!raw) return { order: "card", session: EMPTY_SORT_SESSION };
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const s = (v.session ?? {}) as Record<string, unknown>;
    const history = Array.isArray(s.history)
      ? s.history.filter(
          (h): h is SortStep =>
            !!h &&
            typeof h === "object" &&
            ((h as SortStep).kind === "place" || (h as SortStep).kind === "skip") &&
            typeof (h as SortStep).id === "string"
        )
      : [];
    return {
      order: parseSortModeOrder(v.order),
      session: {
        pile: stringArray(s.pile),
        skipped: stringArray(s.skipped),
        history,
        current: typeof s.current === "string" ? s.current : null,
      },
    };
  } catch {
    return { order: "card", session: EMPTY_SORT_SESSION };
  }
}
