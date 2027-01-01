import type { RecognisedSide } from "./scan-side-recognition";

/**
 * Fronts and backs scanned together, paired into cards (#2163, #3778) — the pure half of *Add card
 * scans* in its *Fronts and backs* form.
 *
 * The collector scans a stack front, back, front, back, with cards among them scanned on the front
 * only, and the scanner names the files in that order. **The order is the file names'** (settled with
 * the collector on 2026-10-25), sorted the way a person reads them — `scan 2` before `scan 10` — since
 * a scanner numbering its files without leading zeros is the ordinary case.
 *
 * **Which side each scan shows is recognised** (`scan-side-recognition.ts`, settled with the owner on
 * 2027-01-01), so a front with no back after it stands alone without anyone saying so. What is not
 * recognised is taken from its place in the order: a front, then its back. A stack in which nothing is
 * recognised therefore pairs strictly in turn, as every stack did before #3778.
 *
 * **The cards are derived, never stored**: an order of files, what was recognised, and what the
 * collector said. What they said beats what was recognised, and is about the files it names only, so a
 * correction leaves the recognised cards around it where they are.
 */

export interface ScanPair<T> {
  front: T;
  back: T | null;
}

export type ScanSide = "front" | "back";

/** The order of the files and everything the collector has said about them. */
export interface PairingState<T> {
  order: readonly T[];
  /** The side the collector gave a file, over whatever was recognised. */
  said: ReadonlyMap<T, ScanSide>;
  /** Fronts said to have no back. */
  noBack: ReadonlySet<T>;
}

/**
 * Why a card should be looked at: the app is not sure which side one of its scans shows, its two scans
 * came the other way round from the rest of the stack, or a back stands with no front.
 */
export type CardCheck = "unsure" | "other-way" | "no-front";

/** One card of the list. A back that no front claims is a card with no `front`, and cannot be added. */
export interface ArrangedCard<T> {
  front: T | null;
  back: T | null;
  check: CardCheck | null;
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The files in the order they were scanned, as their names say. */
export function sortByFileName<T extends { name: string }>(files: readonly T[]): T[] {
  return [...files].sort((a, b) => byName.compare(a.name, b.name));
}

/** The list as it opens: the order, and nothing said yet. */
export function startPairing<T>(order: readonly T[]): PairingState<T> {
  return { order, said: new Map(), noBack: new Set() };
}

// What a reading of the order costs, so the cheapest one leaves the fewest backs without a front and
// then the fewest fronts without a back. A pair the other way round from the rest of the stack costs
// more than two fronts standing alone and less than a front and a back both standing alone: it is the
// last thing tried before giving up on the two.
const LONE_BACK = 4;
const LONE_FRONT = 2;
const OTHER_WAY = 5;

type Step = "front-back" | "back-front" | "front" | "back";

interface Reading {
  cost: number;
  steps: Step[];
}

/**
 * The cards an order of scans makes.
 *
 * A stack is scanned one way, front and then back or back and then front, so it is read both ways and
 * the better fit wins: front first wherever the two fit alike, which is strict alternation when
 * nothing is known.
 */
export function arrangeCards<T>(
  state: PairingState<T>,
  recognised: ReadonlyMap<T, RecognisedSide> = new Map()
): ArrangedCard<T>[] {
  const { order, said, noBack } = state;
  const sides = order.map(
    (f): RecognisedSide =>
      said.get(f) ?? (noBack.has(f) ? "front" : (recognised.get(f) ?? "unsure"))
  );
  const alone = order.map((f) => noBack.has(f));
  const frontFirst = readOrder(sides, alone, "front-back");
  const backFirst = readOrder(sides, alone, "back-front");
  const usual: Step = backFirst.cost < frontFirst.cost ? "back-front" : "front-back";
  const { steps } = usual === "back-front" ? backFirst : frontFirst;

  const cards: ArrangedCard<T>[] = [];
  for (let i = 0; i < order.length; ) {
    const step = steps[i];
    if (step === "front-back" || step === "back-front") {
      const [front, back] =
        step === "front-back" ? [order[i], order[i + 1]] : [order[i + 1], order[i]];
      const unsure = sides[i] === "unsure" || sides[i + 1] === "unsure";
      cards.push({ front, back, check: unsure ? "unsure" : step === usual ? null : "other-way" });
      i += 2;
    } else if (step === "front") {
      cards.push({ front: order[i], back: null, check: sides[i] === "unsure" ? "unsure" : null });
      i += 1;
    } else {
      cards.push({ front: null, back: order[i], check: "no-front" });
      i += 1;
    }
  }
  return cards;
}

/**
 * The cheapest reading of a stack scanned mostly the `usual` way round. Read from the end, keeping the
 * best layout of what follows each file; where two cost the same the earlier files are paired first.
 * A pair the other way round is only made of two scans whose sides are both known.
 */
function readOrder(
  sides: readonly RecognisedSide[],
  alone: readonly boolean[],
  usual: "front-back" | "back-front"
): Reading {
  const n = sides.length;
  const cost = new Array<number>(n + 1).fill(0);
  const steps = new Array<Step>(n);
  for (let i = n - 1; i >= 0; i--) {
    let best = Infinity;
    const offer = (step: Step, c: number) => {
      if (c < best) {
        best = c;
        steps[i] = step;
      }
    };
    if (i + 1 < n) {
      const known = sides[i] !== "unsure" && sides[i + 1] !== "unsure";
      const pair = (step: "front-back" | "back-front", front: number, back: number) => {
        if (sides[front] === "back" || sides[back] === "front" || alone[front]) return;
        if (step === usual) offer(step, cost[i + 2]);
        else if (known) offer(step, OTHER_WAY + cost[i + 2]);
      };
      if (usual === "front-back") {
        pair("front-back", i, i + 1);
        pair("back-front", i + 1, i);
      } else {
        pair("back-front", i + 1, i);
        pair("front-back", i, i + 1);
      }
    }
    if (sides[i] === "back") offer("back", LONE_BACK + cost[i + 1]);
    else offer("front", (alone[i] ? 0 : LONE_FRONT) + cost[i + 1]);
    cost[i] = best;
  }
  return { cost: cost[0], steps };
}

/** Whether the stack was read as scanned back first, which the list says above the cards. */
export function readsBackFirst<T>(state: PairingState<T>, cards: readonly ArrangedCard<T>[]): boolean {
  return cards.some(
    (c) =>
      c.front != null &&
      c.back != null &&
      c.check !== "other-way" &&
      state.order.indexOf(c.back) < state.order.indexOf(c.front)
  );
}

/** The cards that can be added: every one with a front. */
export function addableCards<T>(cards: readonly ArrangedCard<T>[]): ScanPair<T>[] {
  return cards.flatMap((c) => (c.front == null ? [] : [{ front: c.front, back: c.back }]));
}

/** The file after a card's front in the order — the one that becomes its back if it is said to have
 * one — or null when the front is the last. */
export function fileAfterFront<T>(state: PairingState<T>, card: ArrangedCard<T>): T | null {
  if (card.front == null) return null;
  const at = state.order.indexOf(card.front);
  return at >= 0 && at + 1 < state.order.length ? state.order[at + 1] : null;
}

/**
 * Say a card has no back, or take that back.
 *
 * The file that stood as its back is the next front, as it always was: a scan cannot be the back of
 * nothing. Taking the mark back makes the file after the front its back, whatever was recognised.
 */
export function toggleNoBack<T>(state: PairingState<T>, card: ArrangedCard<T>): PairingState<T> {
  const { front, back } = card;
  if (front == null) return state;
  const said = new Map(state.said);
  const noBack = new Set(state.noBack);
  if (back != null) {
    said.set(front, "front");
    said.set(back, "front");
    noBack.add(front);
    return { order: state.order, said, noBack };
  }
  const next = fileAfterFront(state, card);
  if (next == null) return state;
  said.set(front, "front");
  said.set(next, "back");
  noBack.delete(front);
  noBack.delete(next);
  return { order: state.order, said, noBack };
}

/** Exchange a card's front and back: for one scanned back first, or read the wrong way round. */
export function swapCard<T>(state: PairingState<T>, card: ArrangedCard<T>): PairingState<T> {
  if (card.front == null || card.back == null) return state;
  return settle(state, card.back, card.front);
}

/** Say a marked card is right as it stands, which takes the mark off it. */
export function confirmCard<T>(state: PairingState<T>, card: ArrangedCard<T>): PairingState<T> {
  if (card.front == null) return state;
  return settle(state, card.front, card.back);
}

/** Say that a back standing alone is a front after all. */
export function sayFront<T>(state: PairingState<T>, file: T): PairingState<T> {
  return { ...state, said: new Map(state.said).set(file, "front") };
}

/** Make `front` and `back` one card for good: front first in the order, and both sides said. */
function settle<T>(state: PairingState<T>, front: T, back: T | null): PairingState<T> {
  const said = new Map(state.said).set(front, "front");
  const noBack = new Set(state.noBack);
  if (back == null) {
    noBack.add(front);
    return { order: state.order, said, noBack };
  }
  said.set(back, "back");
  noBack.delete(front);
  noBack.delete(back);
  const order = [...state.order];
  const a = order.indexOf(front);
  const b = order.indexOf(back);
  if (a < 0 || b < 0) return state;
  order[Math.min(a, b)] = front;
  order[Math.max(a, b)] = back;
  return { order, said, noBack };
}

/**
 * Take files off the list before anything uploads (#3059): a whole card (its front and its back) or
 * one stray file. What was said about a removed file goes with it, and the files left are laid out
 * again: a back whose front is gone joins a front without one just before it, or stands alone.
 */
export function removeFiles<T>(state: PairingState<T>, files: readonly T[]): PairingState<T> {
  const gone = new Set(files);
  return {
    order: state.order.filter((f) => !gone.has(f)),
    said: new Map([...state.said].filter(([f]) => !gone.has(f))),
    noBack: new Set([...state.noBack].filter((f) => !gone.has(f))),
  };
}
