import { compareCatalogSortKeys } from "./catalog-sort-key";
import { packingRowComparator, type PackingOrderFields, type PackingRowOrder } from "./packing-list";

// Packing mode (#3718): a sale packed at the computer, one copy at a time, onto cards. The order the
// copies come in, what the round has skipped, and what is on screen next — pure, so the screen and its
// tests read one rule. What is *packed* is not kept here: that is the sale's, on the server.
//
// The owner, 2026-12-28: the order is asked at the start and can be changed midway; *Keep lots
// together* keeps every sold set whole under any order; skipped copies come back after the other sold
// ones; the free extras are last.

// ── The order ─────────────────────────────────────────────────────────────────────────────────

export type PackingModeOrder = "location" | "area" | "series" | "issueDate" | "itemNo";

export const PACKING_MODE_ORDERS: readonly { key: PackingModeOrder; label: string }[] = [
  { key: "location", label: "Location" },
  { key: "area", label: "Area + catalogue no." },
  { key: "series", label: "Series" },
  { key: "issueDate", label: "Issue date" },
  { key: "itemNo", label: "Copy no." },
];

/** How a sale is walked: what the copies are ordered by, and whether a sold set stays whole. */
export interface PackingWalk {
  order: PackingModeOrder;
  lotsTogether: boolean;
}

export const DEFAULT_PACKING_WALK: PackingWalk = { order: "location", lotsTogether: false };

const LOTS_SUFFIX = "+lots";

/** The walk as `Sale.packingOrder` keeps it: `location`, or `location+lots`. */
export function formatPackingWalk(walk: PackingWalk): string {
  return walk.lotsTogether ? `${walk.order}${LOTS_SUFFIX}` : walk.order;
}

/** Read it back; null for anything that names no walk, a sale never packed this way included. */
export function parsePackingWalk(value: string | null | undefined): PackingWalk | null {
  if (!value) return null;
  const lotsTogether = value.endsWith(LOTS_SUFFIX);
  const order = lotsTogether ? value.slice(0, -LOTS_SUFFIX.length) : value;
  const known = PACKING_MODE_ORDERS.find((o) => o.key === order);
  return known ? { order: known.key, lotsTogether } : null;
}

/** What a copy is ordered by. */
export interface PackingWalkFields extends PackingOrderFields {
  /** The sold set it left in. */
  lineId: string;
  freeExtra: boolean;
  /** Its area's place in the area tree, read top to bottom; null without one. */
  areaRank: number | null;
  /** Its stamp's main catalogue number as it sorts (`1500` < `1500a` < `1501`). */
  catalogSortKey: string | null;
}

const ROW_ORDER: Record<Exclude<PackingModeOrder, "area">, PackingRowOrder> = {
  location: "ref",
  series: "series",
  issueDate: "issueDate",
  itemNo: "itemNo",
};

/** Area first, in the area tree's order, then the main catalogue number read naturally — Sort mode's
 *  *Catalogue number* (#3295). A copy with no area, or no number, comes last. */
function compareByArea(a: PackingWalkFields, b: PackingWalkFields): number {
  return (
    (a.areaRank ?? Number.MAX_SAFE_INTEGER) - (b.areaRank ?? Number.MAX_SAFE_INTEGER) ||
    compareCatalogSortKeys(a.catalogSortKey, b.catalogSortKey) ||
    a.itemNo - b.itemNo
  );
}

/**
 * A sale's copies in the order they are packed: the sold ones as `walk` says, then the free extras,
 * ordered the same way. With *Keep lots together* a sold set's copies come one after another, the set
 * placed by its first copy.
 */
export function orderPackingWalk<T extends PackingWalkFields>(copies: readonly T[], walk: PackingWalk): T[] {
  const compare = walk.order === "area" ? compareByArea : packingRowComparator(ROW_ORDER[walk.order]);
  const sorted = [...copies].sort((a, b) => compare(a, b) || a.itemNo - b.itemNo);
  const sold = sorted.filter((c) => !c.freeExtra);
  const extras = sorted.filter((c) => c.freeExtra);
  if (!walk.lotsTogether) return [...sold, ...extras];
  const lots = new Map<string, T[]>();
  for (const copy of sold) {
    const lot = lots.get(copy.lineId);
    if (lot) lot.push(copy);
    else lots.set(copy.lineId, [copy]);
  }
  return [...[...lots.values()].flat(), ...extras];
}

// ── The round ─────────────────────────────────────────────────────────────────────────────────

/** Where a copy stands at the packing table. */
export type PackingState = "todo" | "packed" | "missing" | "damaged";

export interface PackingRoundCopy {
  id: string;
  freeExtra: boolean;
  state: PackingState;
}

/** One step *Back* undoes. */
export interface PackingStep {
  kind: "packed" | "missing" | "damaged" | "skipped";
  id: string;
}

/** What this browser remembers of the round. The packed, missing and damaged copies are the sale's own
 *  and are read from the server. */
export interface PackingSession {
  skipped: string[];
  /** Latest last. */
  history: PackingStep[];
  /** A copy taken out of turn, or null to follow the order. */
  current: string | null;
  /** The skipped were left behind: on to the free extras, or to the end. */
  leave: "extras" | "end" | null;
}

export const EMPTY_PACKING_SESSION: PackingSession = { skipped: [], history: [], current: null, leave: null };

/** What the mode shows now. */
export type PackingRound =
  | { kind: "copy"; id: string }
  /** Only skipped copies are left before `extras` free extras, or before the end. */
  | { kind: "skipped"; count: number; extras: number }
  /** Nothing left to show; `left` skipped copies stay to pack. */
  | { kind: "done"; left: number };

/** What comes now: the copy taken out of turn, else the next sold copy; then the skipped are offered;
 *  then the free extras; then the end. `copies` is every copy of the sale, in walk order. */
export function packingRound(copies: readonly PackingRoundCopy[], session: PackingSession): PackingRound {
  const skipped = new Set(session.skipped);
  const todo = copies.filter((c) => c.state === "todo");
  if (session.current && todo.some((c) => c.id === session.current)) return { kind: "copy", id: session.current };
  const pending = todo.filter((c) => !skipped.has(c.id));
  const put = todo.filter((c) => skipped.has(c.id));
  const sold = pending.find((c) => !c.freeExtra);
  if (sold) return { kind: "copy", id: sold.id };
  // A free extra passed over does not hold the others back: only sold copies are asked about first.
  if (session.leave === null && pending.length > 0 && put.some((c) => !c.freeExtra)) {
    return { kind: "skipped", count: put.length, extras: pending.length };
  }
  if (pending.length > 0) return { kind: "copy", id: pending[0].id };
  if (put.length > 0 && session.leave !== "end") return { kind: "skipped", count: put.length, extras: 0 };
  return { kind: "done", left: put.length };
}

/** A copy was packed, or found missing or damaged: it leaves the skipped, and *Back* can undo it. */
export function settlePackingCopy(
  s: PackingSession,
  id: string,
  kind: Exclude<PackingStep["kind"], "skipped">
): PackingSession {
  return {
    ...s,
    skipped: s.skipped.filter((x) => x !== id),
    history: [...s.history.filter((h) => h.id !== id), { kind, id }],
    current: null,
  };
}

/** *Skip*: the copy waits until the other sold copies are through. */
export function skipPackingCopy(s: PackingSession, id: string): PackingSession {
  return {
    skipped: [...s.skipped.filter((x) => x !== id), id],
    history: [...s.history.filter((h) => h.id !== id), { kind: "skipped", id }],
    current: null,
    // One more was put off after the skipped were left behind, so they are offered once more.
    leave: s.leave === "end" ? null : s.leave,
  };
}

/** Show a copy now, out of turn: one of its lot, one taken off a card, or the one *Back* undid. */
export function takePackingCopy(s: PackingSession, id: string): PackingSession {
  return {
    ...s,
    skipped: s.skipped.filter((x) => x !== id),
    history: s.history.filter((h) => h.id !== id),
    current: id,
  };
}

/** *Go through the skipped*: they are to come again, in walk order. */
export function revisitSkippedPacking(s: PackingSession): PackingSession {
  return { skipped: [], history: s.history.filter((h) => h.kind !== "skipped"), current: null, leave: null };
}

/** Leave the skipped behind: on to the free extras, or to the end. */
export function leaveSkippedPacking(s: PackingSession, to: "extras" | "end"): PackingSession {
  return { ...s, current: null, leave: to };
}

/** Drop what is no longer so — a copy packed, unpacked or taken off the sale elsewhere. Returns the
 *  same object when nothing changed. */
export function reconcilePackingSession(copies: readonly PackingRoundCopy[], s: PackingSession): PackingSession {
  const state = new Map(copies.map((c) => [c.id, c.state]));
  const skipped = s.skipped.filter((id) => state.get(id) === "todo");
  const left = new Set(skipped);
  const history = s.history.filter((h) => (h.kind === "skipped" ? left.has(h.id) : state.get(h.id) === h.kind));
  const current = s.current && state.get(s.current) === "todo" ? s.current : null;
  if (skipped.length === s.skipped.length && history.length === s.history.length && current === s.current) return s;
  return { ...s, skipped, history, current };
}

/** Read a stored session back; anything malformed starts a fresh one. */
export function parsePackingSession(raw: string | null): PackingSession {
  if (!raw) return EMPTY_PACKING_SESSION;
  try {
    const v = JSON.parse(raw) as Partial<PackingSession> | null;
    if (!v || typeof v !== "object") return EMPTY_PACKING_SESSION;
    const isId = (x: unknown): x is string => typeof x === "string";
    return {
      skipped: Array.isArray(v.skipped) ? v.skipped.filter(isId) : [],
      history: Array.isArray(v.history)
        ? v.history.filter(
            (h) => h && isId(h.id) && ["packed", "missing", "damaged", "skipped"].includes(h.kind)
          )
        : [],
      current: isId(v.current) ? v.current : null,
      leave: v.leave === "extras" || v.leave === "end" ? v.leave : null,
    };
  } catch {
    return EMPTY_PACKING_SESSION;
  }
}

// ── The locations ─────────────────────────────────────────────────────────────────────────────

/** A copy of the round with where it is taken from. */
export interface PackingPlacedCopy extends PackingRoundCopy, PackingOrderFields {
  locationId: string | null;
  /** The location's code. */
  location: string | null;
}

/** How many copies are still to come from one location (#3733). */
export interface PackingLocationCount {
  /** Null for the copies filed nowhere. */
  id: string | null;
  code: string | null;
  path: string | null;
  count: number;
  /** Of `count`: put off with *Skip*. */
  skipped: number;
  /** Of `count`: free extras, which come last; a skipped one is among the skipped. */
  extras: number;
}

/**
 * What is **not packed yet**, by location, in shelf order and the unfiled last (#3733): which stockbooks
 * to bring, and whether the one in hand can go back. A skipped copy still has to come from its
 * stockbook, so it counts; a missing or damaged one does not.
 */
export function countPackingLocations(
  copies: readonly PackingPlacedCopy[],
  skipped: readonly string[]
): PackingLocationCount[] {
  const put = new Set(skipped);
  const counts = new Map<string | null, PackingLocationCount>();
  const todo = copies.filter((c) => c.state === "todo").sort(packingRowComparator("ref"));
  for (const c of todo) {
    let at = counts.get(c.locationId);
    if (!at) {
      at = { id: c.locationId, code: c.location, path: c.locationPath, count: 0, skipped: 0, extras: 0 };
      counts.set(c.locationId, at);
    }
    at.count++;
    if (put.has(c.id)) at.skipped++;
    else if (c.freeExtra) at.extras++;
  }
  return [...counts.values()];
}

/**
 * The copy handled just before `current` when it came from **another location** (#3733), else null: the
 * hand is still in that stockbook. A skipped one counts, since its stockbook was looked for too. After a
 * first step only; a round that begins has nothing to go on from by habit.
 */
export function packingMovedFrom<T extends PackingPlacedCopy>(
  copies: readonly T[],
  session: PackingSession,
  current: PackingPlacedCopy
): T | null {
  const last = session.history[session.history.length - 1];
  const before = last && copies.find((c) => c.id === last.id);
  return before && before.locationId !== current.locationId ? before : null;
}

// ── The queue ─────────────────────────────────────────────────────────────────────────────────

/** One copy of the queue, with what sets it off from the one before it. */
export interface PackingQueueEntry<T> {
  copy: T;
  skipped: boolean;
  /** From another location than the copy before it in the queue (#3733). */
  newLocation: boolean;
  /** Of another lot than the copy before it, or the first; the free extras are one. */
  newLot: boolean;
}

/**
 * Everything still to pack in the order it will come (#3735): the copy on screen, then what
 * {@link packingRound} shows as each is packed, the skipped where they are offered again.
 */
export function packingQueue<T extends PackingPlacedCopy & { lineId: string }>(
  copies: readonly T[],
  session: PackingSession
): PackingQueueEntry<T>[] {
  const round = packingRound(copies, session);
  const currentId = round.kind === "copy" ? round.id : null;
  const put = new Set(session.skipped);
  const todo = copies.filter((c) => c.state === "todo");
  const rest = todo.filter((c) => c.id !== currentId);
  const of = (skipped: boolean, extra: boolean) => rest.filter((c) => put.has(c.id) === skipped && c.freeExtra === extra);
  const skippedSold = of(true, false);
  // Sold copies that were skipped come before the free extras, unless they were left behind for them.
  const later =
    session.leave === null && skippedSold.length > 0
      ? [...skippedSold, ...rest.filter((c) => c.freeExtra)]
      : [...of(false, true), ...skippedSold, ...of(true, true)];
  const order = [...todo.filter((c) => c.id === currentId), ...of(false, false), ...later];
  const lot = (c: T) => (c.freeExtra ? null : c.lineId);
  return order.map((copy, i) => ({
    copy,
    skipped: put.has(copy.id),
    newLocation: i > 0 && order[i - 1].locationId !== copy.locationId,
    newLot: i === 0 || lot(order[i - 1]) !== lot(copy),
  }));
}

// ── The cards ─────────────────────────────────────────────────────────────────────────────────

/** The longest name a card takes: one heading on the packing list. */
export const PACKING_CARD_NAME_MAX = 80;

/** What a card is called until the collector names it: neutral, because the buyer reads it. */
export function packingCardName(cardNo: number): string {
  return `Card ${cardNo}`;
}

/** What a card can be: a packing supply, or — `id` null — a card that is none of the collector's
 *  supplies, one that came with a purchase and is used again. */
export interface PackingCardChoice {
  id: string | null;
  name: string;
  /** Units a new card can still take; null where nothing is taken from stock. */
  available: number | null;
}

export const OWN_CARD_LABEL = "Not from my supplies";

/**
 * What to offer for the next card: the supplies used for packing before, latest first, then *Not from
 * my supplies*, then every other supply. One with nothing left is left out — the parcel cannot be
 * packed onto it (#2229) — except `keep`, the supply of the card being changed.
 */
export function packingCardChoices(
  supplies: readonly { id: string; name: string; available: number }[],
  usedBefore: readonly string[],
  keep: string | null = null
): PackingCardChoice[] {
  const open = supplies.filter((s) => s.available > 0 || s.id === keep);
  const byId = new Map(open.map((s) => [s.id, s]));
  const used = [...new Set(usedBefore)].flatMap((id) => byId.get(id) ?? []);
  const usedIds = new Set(used.map((s) => s.id));
  return [...used, { id: null, name: OWN_CARD_LABEL, available: null }, ...open.filter((s) => !usedIds.has(s.id))].map(
    ({ id, name, available }) => ({ id, name, available })
  );
}
