/**
 * How the backs of a stack were scanned, read off the scans themselves (#3786).
 *
 * **No AI, and nothing leaves the browser.** Turning a whole card over mirrors where each stamp lies,
 * left to right or top to bottom; turning every stamp where it lies does not (`back-turnover.ts`). So
 * the pieces found on the front (`scan-piece-boxes.ts`) are laid over those found on the back in each of
 * the three ways, and the way in which pieces of the same size fall on each other is the answer. What is
 * printed on a stamp plays no part: only where the pieces are and how large.
 *
 * **Only a difference that matters is looked for.** Two covers one above the other pair the same way
 * whether each was turned in place or the whole sheet was turned left to right, so such a card says
 * nothing between those two, and it does not have to. A top-to-bottom turn always matters, because its
 * backs are cut upside down.
 *
 * **A card that fits two ways equally well says so**: even rows of equal stamps, a single row, one piece.
 * The stack is scanned one way, so the cards that do tell answer for those that do not; where none
 * tells, or those that tell disagree, the answer is null and the setting is left alone.
 *
 * Pure — no DOM, no React: boxes in, a word out.
 */

import { BACK_TURNOVERS, type BackTurnover } from "./back-turnover";
import { pairByPosition, type Box, type SheetSize } from "./scan-boxes";

/** One scan as it is read here: its size and the pieces on it, in its own original pixels. */
export interface ScannedSide extends SheetSize {
  boxes: readonly Box[];
}

/** The two scans of one card. Both are of one scale, as two sides from one scanner are. */
export interface ScannedCard {
  front: ScannedSide;
  back: ScannedSide;
}

/** How well a card's back lies on its front each way: 0 is exactly, {@link NO_PARTNER} not at all. */
export type TurnoverFit = Record<BackTurnover, number>;

// Distances are in short sides of the card's middling piece, which needs no scanner resolution.
/** How far a piece may lie from its partner. A card turned whole keeps its stamps where they were; one
 * turned stamp by stamp does not put them back exactly. */
const SPREAD: Record<BackTurnover, number> = {
  in_place: 0.12,
  card_left_right: 0.06,
  card_top_bottom: 0.06,
};
/** How far two measurements of one piece differ, as a share of its size. */
const SIZE_SPREAD = 0.04;
/** What a piece that falls on nothing of its size scores. */
const NO_PARTNER = -6;
/** The looser spread the two sides are first brought together with. */
const FIRST_SPREAD = 0.25;
/** The most a card may be tilted between its two scans, in radians. */
const MAX_TILT = 0.05;
/** Front pieces tried as the one that fixes where the back lies. */
const ANCHORS = 12;
/** More pieces than this is not a card of stamps but a scan read wrong. */
const MAX_PIECES = 120;

/** How much better one way has to fit than another before a card says so. */
const CLEAR_LEAD = 0.5;
/** Below this the two scans are not of one card, and the card says nothing. */
const MIN_FIT = -4;
/** The share of the cards telling two ways apart that must agree. */
const MIN_AGREEMENT = 0.8;

/**
 * How the backs of these cards were scanned, or null when the scans do not tell. `current` is the
 * setting as it stands, kept where another way would come to the same cards.
 */
export function recogniseBackTurnover(
  cards: readonly ScannedCard[],
  current: BackTurnover
): BackTurnover | null {
  const read = cards.flatMap((card) => {
    const fit = fitTurnovers(card);
    if (!fit || Math.max(...Object.values(fit)) < MIN_FIT) return [];
    // Ways that come to the same pairs are one answer, and it is as good as the better of them.
    const alike = pairAlike(card);
    if (alike) fit.in_place = fit.card_left_right = Math.max(fit.in_place, fit.card_left_right);
    return [{ alike, fit }];
  });
  /** Whether enough cards speak for `way` over `other`. */
  const beats = (way: BackTurnover, other: BackTurnover): boolean => {
    const leads = read.map(({ fit }) => fit[way] - fit[other]);
    const forWay = leads.filter((lead) => lead >= CLEAR_LEAD).length;
    const forOther = leads.filter((lead) => lead <= -CLEAR_LEAD).length;
    return forWay > 0 && forWay >= MIN_AGREEMENT * (forWay + forOther);
  };
  /** Whether it makes no difference on any card which of the two is said. */
  const same = (way: BackTurnover, other: BackTurnover): boolean =>
    way !== "card_top_bottom" && other !== "card_top_bottom" && read.every(({ alike }) => alike);
  const ways = [current, ...BACK_TURNOVERS.filter((way) => way !== current)];
  return (
    ways.find((way) =>
      BACK_TURNOVERS.every((other) => other === way || beats(way, other) || same(way, other))
    ) ?? null
  );
}

/** Whether stamps turned in place and a card turned left to right put the same backs on the same fronts.
 * Top to bottom is never like either: its backs are cut the other way up. */
function pairAlike({ front, back }: ScannedCard): boolean {
  // Different counts are left to the collector to pair, and what they say of the turn still counts.
  if (front.boxes.length !== back.boxes.length) return false;
  const [inPlace, leftRight] = (["in_place", "card_left_right"] as const).map((way) =>
    pairByPosition(front.boxes, front, back.boxes, back, way)
      .pairs.map((p) => `${p.frontIndex}:${p.backIndex}`)
      .join()
  );
  return inPlace === leftRight;
}

/** How well the back lies on the front each way, or null when there is nothing to compare. */
export function fitTurnovers({ front, back }: ScannedCard): TurnoverFit | null {
  const count = Math.max(front.boxes.length, back.boxes.length);
  if (front.boxes.length === 0 || back.boxes.length === 0 || count > MAX_PIECES) return null;
  const edges = [...front.boxes, ...back.boxes].map((b) => Math.min(b.w, b.h)).sort((a, b) => a - b);
  const unit = edges[Math.floor(edges.length / 2)];
  if (!(unit > 0)) return null;
  const to = back.boxes.map((b) => spotOf(b, unit, "in_place"));
  const fit = (way: BackTurnover) =>
    bestFit(front.boxes.map((b) => spotOf(b, unit, way)), to, SPREAD[way]);
  return {
    in_place: fit("in_place"),
    card_left_right: fit("card_left_right"),
    card_top_bottom: fit("card_top_bottom"),
  };
}

/** A piece's centre and size. */
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a front piece lies once its card is turned over, but for where the card was then laid. */
function spotOf(b: Box, unit: number, way: BackTurnover): Spot {
  const x = (b.x + b.w / 2) / unit;
  const y = (b.y + b.h / 2) / unit;
  return {
    x: way === "card_left_right" ? -x : x,
    y: way === "card_top_bottom" ? -y : y,
    w: b.w / unit,
    h: b.h / unit,
  };
}

/** How one side is moved onto the other: a shift, and the little a card is tilted between two scans. */
interface Move {
  dx: number;
  dy: number;
  tilt: number;
}

/** The score of the best way to lay `from` over `to`. */
function bestFit(from: readonly Spot[], to: readonly Spot[], spread: number): number {
  const sizes = from.map((f) =>
    to.map((t) => {
      const dw = Math.log(f.w / t.w) / SIZE_SPREAD;
      const dh = Math.log(f.h / t.h) / SIZE_SPREAD;
      return -(dw * dw + dh * dh) / 2;
    })
  );
  // Put one front on each back of its size in turn, and keep the shift that brings most others along.
  let move: Move | null = null;
  let best = -Infinity;
  const step = Math.ceil(from.length / ANCHORS);
  for (let i = 0; i < from.length; i += step) {
    for (let j = 0; j < to.length; j++) {
      if (sizes[i][j] <= NO_PARTNER) continue;
      const tried: Move = { dx: to[j].x - from[i].x, dy: to[j].y - from[i].y, tilt: 0 };
      const { score } = lay(from, to, sizes, tried, FIRST_SPREAD);
      if (score > best) {
        best = score;
        move = tried;
      }
    }
  }
  if (!move) return NO_PARTNER;
  for (const s of [FIRST_SPREAD, FIRST_SPREAD, (FIRST_SPREAD + spread) / 2, spread, spread]) {
    move = moveOnto(from, to, lay(from, to, sizes, move, s).partners) ?? move;
  }
  return lay(from, to, sizes, move, spread).score;
}

/** Lay `from` over `to`: each back takes the front that suits it best, a front going to one back only. */
function lay(
  from: readonly Spot[],
  to: readonly Spot[],
  sizes: readonly (readonly number[])[],
  { dx, dy, tilt }: Move,
  spread: number
): { score: number; partners: number[] } {
  const partners = to.map(() => -1);
  const taken = new Map<number, { back: number; score: number }>();
  for (let j = 0; j < to.length; j++) {
    let score = NO_PARTNER;
    let front = -1;
    for (let i = 0; i < from.length; i++) {
      if (sizes[i][j] <= score) continue;
      const ex = from[i].x - tilt * from[i].y + dx - to[j].x;
      const ey = from[i].y + tilt * from[i].x + dy - to[j].y;
      const s = sizes[i][j] - (ex * ex + ey * ey) / (2 * spread * spread);
      if (s > score) {
        score = s;
        front = i;
      }
    }
    if (front < 0) continue;
    const other = taken.get(front);
    if (other && other.score >= score) continue;
    if (other) partners[other.back] = -1;
    taken.set(front, { back: j, score });
    partners[j] = front;
  }
  const pieces = Math.max(from.length, to.length);
  let sum = (pieces - taken.size) * NO_PARTNER;
  for (const { score } of taken.values()) sum += score;
  return { score: sum / pieces, partners };
}

/** The move that brings each front closest to its back, by least squares. */
function moveOnto(
  from: readonly Spot[],
  to: readonly Spot[],
  partners: readonly number[]
): Move | null {
  const pairs = partners.flatMap((i, j) => (i < 0 ? [] : [{ f: from[i], t: to[j] }]));
  if (pairs.length === 0) return null;
  const mean = (of: (p: { f: Spot; t: Spot }) => number) =>
    pairs.reduce((sum, p) => sum + of(p), 0) / pairs.length;
  const fx = mean((p) => p.f.x);
  const fy = mean((p) => p.f.y);
  const tx = mean((p) => p.t.x);
  const ty = mean((p) => p.t.y);
  let turning = 0;
  let reach = 0;
  for (const { f, t } of pairs) {
    const x = f.x - fx;
    const y = f.y - fy;
    turning += x * (t.y - ty - y) - y * (t.x - tx - x);
    reach += x * x + y * y;
  }
  const tilt = reach > 0 ? Math.max(-MAX_TILT, Math.min(MAX_TILT, turning / reach)) : 0;
  return { dx: tx - fx + tilt * fy, dy: ty - fy - tilt * fx, tilt };
}
