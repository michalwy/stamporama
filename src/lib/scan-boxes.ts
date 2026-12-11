// Geometry for scan sheet ingest (#566, ADR-0033): the boxes a card scan is cut into, the order
// they are read in, the two edits that change how many there are, and the front/back pairing.
//
// Pure — no Prisma, no `sharp`, no DOM. The review editor, the commit path and the unit tests all
// work through this module, which is what keeps "where did this box come from" a question nothing
// downstream has to ask. #566 draws boxes by hand; #574 proposes them from the image and hands the
// very same shapes to the very same functions.
//
// Coordinates are **original-sheet pixels** throughout, integers, origin top-left. Not fractions:
// `sharp.extract` wants pixels, and a fraction round-tripped through a float is how a crop ends up
// one pixel short of the perforation.

/** An axis-aligned crop region on a sheet, in that sheet's original pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The dimensions a box is expressed against. */
export interface SheetSize {
  width: number;
  height: number;
}

/** Smallest crop worth cutting, in pixels on the original. Below this a box is a slip of the mouse,
 * not a stamp — the editor drops it rather than creating a tile nobody drew. Deliberately a floor
 * on the *drawing* gesture and not a stamp-size rule: what counts as too small to be a stamp is a
 * detection question and belongs to #574. */
export const MIN_BOX_EDGE_PX = 8;

/**
 * A box clamped into its sheet and rounded to whole pixels, with the corners in either order —
 * dragging up-and-left is as ordinary a gesture as dragging down-and-right, and only the caller
 * that produced the drag should ever have to know which happened.
 *
 * Returns null when what is left has an edge under {@link MIN_BOX_EDGE_PX}, including the case
 * where the whole box fell outside the sheet.
 */
export function normalizeBox(
  raw: { x: number; y: number; w: number; h: number },
  sheet: SheetSize
): Box | null {
  const x0 = Math.min(raw.x, raw.x + raw.w);
  const y0 = Math.min(raw.y, raw.y + raw.h);
  const x1 = Math.max(raw.x, raw.x + raw.w);
  const y1 = Math.max(raw.y, raw.y + raw.h);

  const left = Math.round(clamp(x0, 0, sheet.width));
  const top = Math.round(clamp(y0, 0, sheet.height));
  const right = Math.round(clamp(x1, 0, sheet.width));
  const bottom = Math.round(clamp(y1, 0, sheet.height));

  const w = right - left;
  const h = bottom - top;
  if (w < MIN_BOX_EDGE_PX || h < MIN_BOX_EDGE_PX) return null;
  return { x: left, y: top, w, h };
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

/** A box's centre. For a rectangle this *is* its centroid, which is what pairing compares: the
 * distinction only matters for a non-rectangular region, and by the time a region reaches this
 * module it has already been reduced to its bounding box — a crop is a rectangle whatever the
 * stamp's shape. #574 may compute a true centroid over the mask; it would land here as the same
 * pair of numbers. */
export function boxCenter(b: Box): { x: number; y: number } {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function boxArea(b: Box): number {
  return b.w * b.h;
}

/** Whether two boxes overlap at all. Not a rule — nothing here forbids overlapping crops, since
 * two stamps mounted with an overlapping selvedge really do share pixels — but the editor uses it
 * to decide which box a click landed in. */
export function boxesIntersect(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Whether `inner` lies wholly inside `outer`. */
export function boxContains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

// ── Reading order ─────────────────────────────────────────────────────────────────────────────

/**
 * Reading order: the strips of the card top to bottom, each strip left to right (#1925).
 *
 * A row is a **band of the card**, and a box belongs to the band it shares — it overlaps the band
 * vertically by at least half the shorter of the two — not to the one whose top edge happens to be
 * close. Stamps in a stockbook strip sit level at the bottom, so a tall one's top reaches well
 * above its neighbours'; grouped by top edge it came out as a row of its own, numbered before the
 * whole strip it stands in, and the numbers stopped following the card.
 *
 * Bands are founded by the **shortest** boxes first. A short stamp says plainly where a strip is;
 * a tall stamp or a block is then placed in the band it shares, and when it reaches into two it
 * goes to the one holding most of it, ties to the upper. Two strips of short stamps share less
 * than half a stamp's height and stay two rows.
 *
 * A band is measured by its **founding** box, never by everything it has gathered: a row of gently
 * descending stamps would otherwise grow a whole row's height and absorb the next one.
 *
 * Returns the indices of `boxes` in reading order, so a caller can carry whatever it has hanging
 * off each box along with it.
 */
export function readingOrder(boxes: readonly Box[]): number[] {
  return readingRows(boxes).flat();
}

/**
 * The same reading as {@link readingOrder}, kept as its **rows**: the strips of the card top to
 * bottom, each a list of indices of `boxes` left to right. What Sort mode (#3024) names a tile's place
 * by — *row 4, 1st from the left* — so the row it says is the band the numbering itself used.
 */
export function readingRows(boxes: readonly Box[]): number[][] {
  if (boxes.length === 0) return [];

  // Every tie resolves by position, then by index: two boxes alike in everything that is compared
  // must not come out in an order that depends on how the array happened to be built.
  const shortestFirst = boxes
    .map((b, i) => ({ b, i }))
    .sort((p, q) => p.b.h - q.b.h || p.b.y - q.b.y || p.b.x - q.b.x || p.i - q.i);

  const bands: { founder: Box; members: { b: Box; i: number }[] }[] = [];
  for (const entry of shortestFirst) {
    let home: (typeof bands)[number] | null = null;
    let homeOverlap = 0;
    for (const band of bands) {
      const overlap = verticalOverlap(entry.b, band.founder);
      if (overlap < SHARED_BAND_FACTOR * Math.min(entry.b.h, band.founder.h)) continue;
      // Most of it wins; on a tie the upper band.
      if (
        home === null ||
        overlap > homeOverlap ||
        (overlap === homeOverlap && band.founder.y < home.founder.y)
      ) {
        home = band;
        homeOverlap = overlap;
      }
    }
    if (home) home.members.push(entry);
    else bands.push({ founder: entry.b, members: [entry] });
  }

  return bands
    .sort(
      (p, q) =>
        p.founder.y - q.founder.y ||
        p.founder.y + p.founder.h - (q.founder.y + q.founder.h) ||
        p.founder.x - q.founder.x
    )
    .map((band) =>
      band.members.sort((p, q) => p.b.x - q.b.x || p.b.y - q.b.y || p.i - q.i).map((e) => e.i)
    );
}

/** Half the shorter piece's height. Wide enough that a row laid slightly crooked stays one row,
 * narrow enough that two strips of definitives do not merge. */
const SHARED_BAND_FACTOR = 0.5;

function verticalOverlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
}

// ── The two edits that change the count ───────────────────────────────────────────────────────

/**
 * Split one box in two at `at`, an absolute coordinate on `axis`. `vertical` cuts left/right at an
 * x; `horizontal` cuts top/bottom at a y.
 *
 * Returns null when the cut would leave either half under {@link MIN_BOX_EDGE_PX} — including a
 * cut outside the box entirely. Refusing is right: the alternative is silently producing a sliver
 * the collector then has to notice and delete.
 */
export function splitBox(
  box: Box,
  axis: "vertical" | "horizontal",
  at: number
): [Box, Box] | null {
  const cut = Math.round(at);
  if (axis === "vertical") {
    const leftW = cut - box.x;
    const rightW = box.x + box.w - cut;
    if (leftW < MIN_BOX_EDGE_PX || rightW < MIN_BOX_EDGE_PX) return null;
    return [
      { x: box.x, y: box.y, w: leftW, h: box.h },
      { x: cut, y: box.y, w: rightW, h: box.h },
    ];
  }
  const topH = cut - box.y;
  const bottomH = box.y + box.h - cut;
  if (topH < MIN_BOX_EDGE_PX || bottomH < MIN_BOX_EDGE_PX) return null;
  return [
    { x: box.x, y: box.y, w: box.w, h: topH },
    { x: box.x, y: cut, w: box.w, h: bottomH },
  ];
}

/**
 * Merge boxes into the one that contains them all.
 *
 * The bounding box, not the union of the pixels: a crop is a rectangle, so two halves of a stamp
 * that were detected apart become the rectangle that holds both — which is the stamp. It follows
 * that merging two boxes far apart takes everything between them too, and that is the collector's
 * to see: the merged box is drawn before it is committed like every other.
 */
export function mergeBoxes(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// ── Front/back pairing ────────────────────────────────────────────────────────────────────────

/** One matched front/back pair, by index into the arrays handed to {@link pairByPosition}. */
export interface BoxPair {
  frontIndex: number;
  backIndex: number;
}

/** Which of the two paths a back sheet took. `positional` is the fast path of a card turned over
 * in place; `manual` is every back left to the collector to drop onto its tile. */
export type PairingMode = "positional" | "manual";

export interface PairingResult {
  mode: PairingMode;
  pairs: BoxPair[];
  /** Front boxes that found no mutual back — the tiles that will have no back image. */
  frontUnmatched: number[];
  /** Back boxes that found no mutual front — each becomes a back-only tile, to be dragged onto a
   * front tile by hand. */
  backUnmatched: number[];
}

/**
 * How the backs were made, as far as pairing is concerned (#1555): turned over where they lie, or the
 * whole card turned over about its vertical or its horizontal axis. The same three answers as
 * `BackTurnover`, restated here so this module stays free of imports.
 */
export type PairingMirror = "in_place" | "card_left_right" | "card_top_bottom";

/**
 * Pair a back sheet's boxes to a front sheet's **by position**, not by index.
 *
 * Each stamp turned over **in place** and the card scanned again puts a front region and its back
 * on the same spot. That is what makes position the right key, and in that case there is **no
 * mirroring** — mirroring would break the correspondence turning in place guarantees.
 *
 * A **whole card** turned over (#1555) mirrors the positions instead: across the card's vertical
 * axis when it was turned left to right, across its horizontal axis when it was turned top to
 * bottom. The mirror is taken **about the card, not the scan's edges** — each side's centres are
 * measured against the extent of that side's own boxes — because a card is rarely laid in the middle
 * of the glass and is moved between the two scans; mirroring about the scan would carry every
 * off-centre millimetre over to the other side twice.
 *
 * Index matching is what this deliberately is not: an ordering can differ between two scans over
 * one stamp nudged while turning, or one region drawn differently, and tile *n* to tile *n* would
 * pair the wrong two stamps in silence.
 *
 * The match must be **mutual** — nearest back to a front *and* nearest front to that back. That
 * mutuality is the whole guard, and there is deliberately no distance cap beside it: a cap is one
 * more constant to be wrong about. What is left over is reported, not forced.
 *
 * **Equal counts are the precondition, not a detail of the report** (#647). Mutuality was expected
 * to carry the sparse case on its own — backs scanned for only some of the stamps — and it does not:
 * with a subset on the second card the missing stamps' neighbours become each other's nearest, the
 * match is mutual, and most backs land one square off. Nothing downstream can catch that. A wrong
 * back is worse than no back — it is the picture the copy keeps, and it is silent, where an absent
 * one is visible on the strip — so a mismatch pairs **nothing** and every back becomes a back-only
 * tile for the collector to drop onto its own front.
 *
 * Counts are a weak signal for "the same card turned over", and deliberately so: it is the one
 * signal that is cheap, exact and impossible to be subtly wrong about, and being turned away from
 * the fast path costs a drag per stamp while being wrongly admitted to it costs a mis-paired card
 * nobody notices.
 *
 * Turned in place, centres are compared in **fractional sheet coordinates**, so a back scanned at a
 * slightly different size or crop than its front still lines up. Turned whole, they are compared in
 * fractions of the card's extent, for the same reason and the one above.
 */
export function pairByPosition(
  front: readonly Box[],
  frontSheet: SheetSize,
  back: readonly Box[],
  backSheet: SheetSize,
  mirror: PairingMirror = "in_place"
): PairingResult {
  if (front.length !== back.length) {
    return {
      mode: "manual",
      pairs: [],
      frontUnmatched: front.map((_, i) => i),
      backUnmatched: back.map((_, i) => i),
    };
  }

  const frontPts =
    mirror === "in_place"
      ? front.map((b) => fractionalCenter(b, frontSheet))
      : extentCenters(front);
  const backPts =
    mirror === "in_place"
      ? back.map((b) => fractionalCenter(b, backSheet))
      : extentCenters(back).map((p) =>
          mirror === "card_left_right" ? { x: 1 - p.x, y: p.y } : { x: p.x, y: 1 - p.y }
        );

  const nearestBackOf = frontPts.map((p) => nearestIndex(p, backPts));
  const nearestFrontOf = backPts.map((p) => nearestIndex(p, frontPts));

  const pairs: BoxPair[] = [];
  const pairedBack = new Set<number>();
  for (let f = 0; f < frontPts.length; f++) {
    const b = nearestBackOf[f];
    if (b !== null && nearestFrontOf[b] === f) {
      pairs.push({ frontIndex: f, backIndex: b });
      pairedBack.add(b);
    }
  }

  const paired = new Set(pairs.map((p) => p.frontIndex));
  return {
    mode: "positional",
    pairs,
    frontUnmatched: front.map((_, i) => i).filter((i) => !paired.has(i)),
    backUnmatched: back.map((_, i) => i).filter((i) => !pairedBack.has(i)),
  };
}

function fractionalCenter(b: Box, sheet: SheetSize): { x: number; y: number } {
  const c = boxCenter(b);
  return {
    x: sheet.width > 0 ? c.x / sheet.width : 0,
    y: sheet.height > 0 ? c.y / sheet.height : 0,
  };
}

/**
 * Each box's centre as a fraction of the extent the boxes cover together — the card, as far as the
 * scan shows it. The extent of the **boxes**, not of their centres: a single column of stamps has
 * centres a few pixels apart across, and stretching those few pixels to the whole unit would turn
 * noise into distance. An axis with no extent (one box) puts every centre in the middle.
 */
function extentCenters(boxes: readonly Box[]): { x: number; y: number }[] {
  const extent = mergeBoxes(boxes);
  if (!extent) return [];
  return boxes.map((b) => {
    const c = boxCenter(b);
    return {
      x: extent.w > 0 ? (c.x - extent.x) / extent.w : 0.5,
      y: extent.h > 0 ? (c.y - extent.y) / extent.h : 0.5,
    };
  });
}

/** Index of the nearest point, or null when there are none. Squared distance — the ordering is the
 * same and the square root buys nothing. Ties take the lower index so the result is stable. */
function nearestIndex(
  p: { x: number; y: number },
  candidates: readonly { x: number; y: number }[]
): number | null {
  let best: number | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i++) {
    const dx = candidates[i].x - p.x;
    const dy = candidates[i].y - p.y;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
