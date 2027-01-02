// Reading a stamp's perforation from its scan (#3805): the gauge of its four sides and whether the
// corners fall on the hole grid, with nobody marking anything.
//
// Pure — no `sharp`, no Prisma — so every refusal below is a unit test over a drawn stamp. The pixels
// come from `scan-perforation-read.ts`; what the sides add up to, and how it is said, is
// `tile-perforation.ts`.
//
// ## What it is for
//
// The collector's bar (2027-01-02): tell a 10 from a 13 the moment a tile is opened. Close variants,
// 10½ against 10¾, stay with measuring by hand. So a side is **refused rather than guessed**: a figure
// nobody asked for and that is wrong costs more than one that is missing.
//
// ## The method
//
// 1. **The background is dark**, or nothing is read. A scanner's lid or a black card puts black in the
//    holes, and the edge between it and the paper is what everything below stands on. On a light
//    background there is no such edge, and the answer is {@link PerforationSides} `null`.
// 2. **How deep the background reaches** in from each side, at every step along it, in millimetres:
//    shallow at a tooth, deep at a hole.
// 3. **The side itself** is a straight line fitted through those depths, so a stamp lying askew is read
//    along its own edge and not along the picture's.
// 4. **The gauge** is the strongest period of what is left, between {@link MIN_READ_GAUGE} and
//    {@link MAX_READ_GAUGE}, and then a straight line through the hole centres against their number.
//    The second step is what makes it accurate: one period is a few pixels, twenty of them are not.
// 5. **The corners.** A comb or a harrow strikes two sides at once, so each side's last hole sits one
//    step from the corner; a line machine strikes each side on its own and the corner falls anywhere.
//    How far the eight side-ends are from the grid is the whole difference. Comb and harrow look the
//    same on one stamp and are never told apart.
//
// The thresholds are from the owner's own copies, 393 perforated and 44 imperforate ones whose
// catalogue value is known: both axes within ¼ of it on 88%, within ½ on 97%, no gauge given to an
// imperforate one. Between 200 and 600 dpi the answers are the same.
//
// ## The scale is stated
//
// Everything is measured in millimetres at the scale handed in, and nothing here looks for one
// (`scan-measure.ts` says why). A reading keeps the scale it was taken at, because the gauge is
// proportional to it: a later calibration corrects the figure without the picture.

import { GAUGE_REFERENCE_MM } from "./scan-measure";

/** A picture's pixels, row by row, as `sharp`'s raw output hands them over. */
export interface RasterPicture {
  readonly data: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
  /** Values per pixel; the first three are the colour, or the first alone on a grey picture. */
  readonly channels: number;
}

/**
 * One side: its gauge with the error of the fit, or why there is none. **`straight`** is an edge with no
 * teeth, which is a fact about it; **`unread`** is teeth nobody could count — torn, cut off, blunt.
 */
export type SideReading = { readonly gauge: number; readonly error: number } | "straight" | "unread";

export const SIDES = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof SIDES)[number];

/** What a picture's four sides read, before anything is concluded from them. */
export interface PerforationSides {
  readonly sides: Readonly<Record<Side, SideReading>>;
  /** How far the corners are from the hole grid on average, in steps of it: 0 is on it, ½ is as far
   * as it goes. `null` unless all four sides were read. */
  readonly corners: number | null;
}

/** The gauges a side is read for. Stamps run from about 7 to 16; wider would only add mistakes. */
export const MIN_READ_GAUGE = 7.5;
export const MAX_READ_GAUGE = 18;

/** The range searched, a little wider, so a period outside the range is found and refused instead of
 * being mistaken for its nearest neighbour inside. */
const SEARCH_FROM = 7;
const SEARCH_TO = 19;
const SEARCH_STEP = 0.1;

/** A pixel below this is background. */
const DARK = 80;
/** The share of the picture's outermost ring that has to be background, or nothing is read. */
const MIN_DARK_SHARE = 0.12;
/** How far from the corners a side is read, in millimetres: the corner teeth are often damaged. */
const CORNER_MARGIN_MM = 0.6;
/** A side shorter than this has too few teeth to read. */
const MIN_SIDE_MM = 5;
/** Below this depth between teeth and holes, an unread side has no teeth. */
const STRAIGHT_BELOW_MM = 0.2;
/** The grid's corner lies this far inside the corner of the tooth tips, in millimetres: the paper
 * tears a little outside the line through the centres of the holes. */
const TIPS_BEYOND_HOLES_MM = 0.22;

/** The value at a share of the way through the sorted list. */
function quantile(values: ArrayLike<number>, share: number): number {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length === 0) return NaN;
  const at = Math.round(share * (sorted.length - 1));
  return sorted[Math.min(sorted.length - 1, Math.max(0, at))];
}

/** How light each pixel is, as its strongest colour: coloured paper is then as light as white, and
 * only the background stays dark. */
function lightness(picture: RasterPicture): Uint8Array {
  const { data, width, height, channels } = picture;
  const out = new Uint8Array(width * height);
  const colours = channels >= 3 ? 3 : 1;
  for (let i = 0, j = 0; i < out.length; i++, j += channels) {
    let value = data[j];
    for (let c = 1; c < colours; c++) if (data[j + c] > value) value = data[j + c];
    out[i] = value;
  }
  return out;
}

/** The lightness that parts the background from the paper, or null with no dark background. */
function paperThreshold(light: Uint8Array, width: number, height: number, perMm: number): number | null {
  const ring = Math.max(2, Math.round(0.15 * perMm));
  const dark: number[] = [];
  let sampled = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (x >= ring && y >= ring && x < width - ring && y < height - ring) continue;
      sampled++;
      const value = light[y * width + x];
      if (value < DARK) dark.push(value);
    }
  }
  if (sampled === 0 || dark.length / sampled < MIN_DARK_SHARE) return null;
  const inner: number[] = [];
  for (let y = Math.round(height * 0.1); y < height * 0.9; y += 5) {
    for (let x = Math.round(width * 0.1); x < width * 0.9; x += 5) inner.push(light[y * width + x]);
  }
  const background = quantile(dark, 0.5);
  const paper = quantile(inner, 0.85);
  return background + (paper - background) * 0.45;
}

/** One side's edge: how deep the background reaches at each pixel along it, and the line of the side. */
interface Edge {
  readonly horizontal: boolean;
  /** Pixels per millimetre along the side. */
  readonly perMm: number;
  /** Depth in millimetres, one per pixel along the side. */
  readonly depth: Float64Array;
  /** The side as `depth = at + slope · position`, both in millimetres. */
  readonly at: number;
  readonly slope: number;
  /** From that line to the tooth tips, and from the tips to the bottoms of the holes. */
  readonly tips: number;
  readonly amplitude: number;
}

/** Where the paper starts, seen from one side at every pixel along it. A speck of dust is not paper:
 * a run of light pixels has to hold for about a tenth of a millimetre. */
function edgeDepths(
  light: (along: number, deep: number) => number,
  length: number,
  across: number,
  deepPerMm: number,
  threshold: number
): Float64Array {
  const needed = Math.max(2, Math.round(0.12 * deepPerMm));
  const limit = Math.round(across * 0.45);
  const depth = new Float64Array(length);
  for (let along = 0; along < length; along++) {
    let run = 0;
    let deep = 0;
    for (; deep < limit; deep++) {
      if (light(along, deep) > threshold) {
        if (++run >= needed) break;
      } else run = 0;
    }
    let edge = deep - needed + 1;
    if (deep >= limit) edge = limit;
    else if (edge > 0) {
      // Between two pixels the edge is where the lightness crosses the threshold.
      const before = light(along, edge - 1);
      const after = light(along, edge);
      if (after > before) edge -= (after - threshold) / (after - before);
    }
    depth[along] = edge / deepPerMm;
  }
  return depth;
}

/** A straight line through the points, leaving out what lies far off it: a torn corner, a missing
 * tooth. Null with too little left. */
function robustLine(xs: readonly number[], ys: readonly number[]): { at: number; slope: number } | null {
  let keep = xs.map((_, i) => i);
  let at = 0;
  let slope = 0;
  for (let round = 0; round < 6; round++) {
    const n = keep.length;
    if (n < 20) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const i of keep) {
      sx += xs[i];
      sy += ys[i];
      sxx += xs[i] * xs[i];
      sxy += xs[i] * ys[i];
    }
    slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    at = (sy - slope * sx) / n;
    const limit = round < 2 ? 1.5 : 0.9;
    keep = [];
    for (let i = 0; i < xs.length; i++) if (Math.abs(ys[i] - at - slope * xs[i]) < limit) keep.push(i);
  }
  return { at, slope };
}

function edgeOf(horizontal: boolean, perMm: number, depth: Float64Array): Edge | null {
  const n = depth.length;
  // The line starts from the points near the middle depth, so one torn corner does not tilt it.
  const middle = quantile(depth, 0.5);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = Math.round(n * 0.12); i < n * 0.88; i++) {
    if (Math.abs(depth[i] - middle) >= 2.5) continue;
    xs.push(i / perMm);
    ys.push(depth[i]);
  }
  const line = robustLine(xs, ys);
  if (!line) return null;
  const off: number[] = [];
  for (let i = Math.round(n * 0.1); i < n * 0.9; i++) {
    const d = depth[i] - line.at - (line.slope * i) / perMm;
    if (Math.abs(d) < 1.2) off.push(d);
  }
  return {
    horizontal,
    perMm,
    depth,
    ...line,
    tips: quantile(off, 0.12),
    amplitude: quantile(off, 0.9) - quantile(off, 0.1),
  };
}

/** Where a neighbouring side's tooth tips cross this one, in millimetres along it. */
function cornerAt(
  own: Edge,
  neighbour: Edge,
  far: boolean,
  size: number,
  otherSize: number,
  ownIsFar: boolean
): number {
  let along = far ? size : 0;
  for (let round = 0; round < 4; round++) {
    const depth = own.at + own.tips + own.slope * along;
    const across = ownIsFar ? otherSize - depth : depth;
    const inset = neighbour.at + neighbour.tips + neighbour.slope * across;
    along = far ? size - inset : inset;
  }
  return along;
}

/** The strength and phase of one period in the signal: a single windowed Fourier bin. */
function bin(signal: Float64Array, window: Float64Array, perSample: number): { size: number; phase: number } {
  // The angle grows by the same step each sample, so it is turned on and not computed again.
  const stepCos = Math.cos(perSample);
  const stepSin = Math.sin(perSample);
  let cos = 1, sin = 0, re = 0, im = 0, weight = 0;
  for (let i = 0; i < signal.length; i++) {
    const v = signal[i] * window[i];
    re += v * cos;
    im += v * sin;
    weight += window[i];
    const next = cos * stepCos - sin * stepSin;
    sin = sin * stepCos + cos * stepSin;
    cos = next;
  }
  return { size: (2 * Math.hypot(re, im)) / weight, phase: Math.atan2(im, re) };
}

/** A side as it was fitted, with what the corner test needs of it. */
interface SideFit {
  readonly reading: SideReading;
  /** The two ends' places on the hole grid, in steps, and the length of a step. */
  readonly grid: { readonly start: number; readonly end: number; readonly pitch: number } | null;
}

/** Read one side between its two corners. */
function readSide(edge: Edge, from: number, to: number): SideFit {
  const nothing: SideFit = {
    reading: edge.amplitude < STRAIGHT_BELOW_MM ? "straight" : "unread",
    grid: null,
  };
  const { perMm, depth } = edge;
  const lo = from + CORNER_MARGIN_MM;
  const hi = to - CORNER_MARGIN_MM;
  const first = Math.max(0, Math.ceil(lo * perMm));
  const last = Math.min(depth.length - 1, Math.floor(hi * perMm));
  const n = last - first + 1;
  if (n < 40 || to - from < MIN_SIDE_MM) return nothing;

  // How far each point is inside the line of the tooth tips: 0 at a tooth, up to a hole's depth.
  const signal = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const along = (first + i) / perMm;
    const inside = depth[first + i] - edge.at - edge.slope * along - edge.tips;
    signal[i] = Math.max(-0.1, Math.min(1.1, inside));
    mean += signal[i];
  }
  mean /= n;
  const centred = signal.map((v) => v - mean);
  const spread = Math.sqrt(centred.reduce((sum, v) => sum + v * v, 0) / n);
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
  const at = (gauge: number) => bin(centred, window, (2 * Math.PI * gauge) / GAUGE_REFERENCE_MM / perMm);

  let best = 0;
  let gauge = 0;
  for (let g = SEARCH_FROM; g <= SEARCH_TO; g += SEARCH_STEP) {
    const { size } = at(g);
    if (size > best) [best, gauge] = [size, g];
  }
  // Every second tooth shorter makes half the gauge strong too, and then that is the true period.
  if (gauge / 2 >= SEARCH_FROM) {
    const half = at(gauge / 2).size;
    if (half > best * 0.6) [best, gauge] = [half, gauge / 2];
  }
  for (let step = SEARCH_STEP / 2; step > 0.001; step /= 2) {
    for (const g of [gauge - step, gauge + step]) {
      const { size } = at(g);
      if (size > best) [best, gauge] = [size, g];
    }
  }
  if (!(gauge > 0)) return nothing;

  const pitch = GAUGE_REFERENCE_MM / gauge;
  const holes = holeCentres(signal, first / perMm, perMm, lo, hi, pitch, at(gauge).phase);
  const fit = fitHoles(holes);
  if (!fit) return nothing;

  const strength = best / (spread * Math.SQRT2 || 1);
  // Along a tilted side the picture's own axis is a little shorter than the side.
  const along = fit.pitch / Math.cos(Math.atan(edge.slope));
  const read = GAUGE_REFERENCE_MM / along;
  const expected = Math.round((hi - lo) / pitch);
  const reliable =
    fit.count >= 5 &&
    fit.count >= 0.65 * expected &&
    strength >= 0.55 &&
    fit.scatter < 0.16 &&
    edge.amplitude > 0.25 &&
    read >= MIN_READ_GAUGE &&
    read <= MAX_READ_GAUGE;
  if (!reliable) return nothing;
  return {
    reading: { gauge: read, error: (read * fit.pitchError) / fit.pitch },
    grid: { start: (from - fit.at) / fit.pitch, end: (to - fit.at) / fit.pitch, pitch: fit.pitch },
  };
}

interface Hole {
  /** Its number along the side. */
  readonly index: number;
  /** Its centre, in millimetres along the side. */
  readonly centre: number;
}

/** The centre of each hole the period predicts, found where the background is deepest around it. */
function holeCentres(
  signal: Float64Array,
  start: number,
  perMm: number,
  lo: number,
  hi: number,
  pitch: number,
  phase: number
): Hole[] {
  const valueAt = (along: number): number | null => {
    const i = (along - start) * perMm;
    const k = Math.floor(i);
    if (k < 0 || k >= signal.length - 1) return null;
    return signal[k] + (signal[k + 1] - signal[k]) * (i - k);
  };
  let first = start + (phase / (2 * Math.PI)) * pitch;
  while (first - pitch > lo - 0.3) first -= pitch;
  const holes: Hole[] = [];
  const reach = 0.42 * pitch;
  for (let index = 0, expected = first; expected < hi + 0.3; index++, expected += pitch) {
    let centre = expected;
    let found = false;
    let deepest = 0;
    for (let round = 0; round < 4; round++) {
      let moment = 0, mass = 0, seen = 0, asked = 0;
      deepest = 0;
      for (let d = -reach; d <= reach; d += 1 / perMm) {
        asked++;
        const value = valueAt(centre + d);
        if (value === null) continue;
        seen++;
        if (value > deepest) deepest = value;
        const over = Math.max(0, value - 0.12);
        moment += over * d;
        mass += over;
      }
      // A hole the side ends in is not a whole one, and its centre would be wrong.
      found = seen >= asked * 0.95 && mass > 0;
      if (!found) break;
      centre += moment / mass;
    }
    if (found && deepest > 0.22 && Math.abs(centre - expected) < 0.45 * pitch) holes.push({ index, centre });
  }
  return holes;
}

interface HoleFit {
  readonly at: number;
  readonly pitch: number;
  readonly pitchError: number;
  readonly scatter: number;
  readonly count: number;
}

/** The even spacing that fits the holes best, leaving out those that do not belong to it. */
function fitHoles(holes: readonly Hole[]): HoleFit | null {
  let kept = holes;
  let at = 0;
  let pitch = 0;
  let scatter = 0;
  for (let round = 0; round < 5 && kept.length >= 4; round++) {
    const n = kept.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const { index, centre } of kept) {
      sx += index;
      sy += centre;
      sxx += index * index;
      sxy += index * centre;
    }
    pitch = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    at = (sy - pitch * sx) / n;
    const off = kept.map((h) => h.centre - at - pitch * h.index);
    scatter = Math.sqrt(off.reduce((sum, v) => sum + v * v, 0) / n);
    const limit = Math.max(0.06, 2.2 * scatter);
    const next = kept.filter((_, i) => Math.abs(off[i]) <= limit);
    if (next.length === n) break;
    kept = next;
  }
  if (kept.length < 4 || !(pitch > 0)) return null;
  const middle = kept.reduce((sum, h) => sum + h.index, 0) / kept.length;
  const span = Math.sqrt(kept.reduce((sum, h) => sum + (h.index - middle) ** 2, 0));
  return { at, pitch, pitchError: scatter / span, scatter, count: kept.length };
}

/** How far a place is from the nearest point of the grid, 0 to ½. */
function offGrid(place: number): number {
  return Math.abs(place - Math.round(place));
}

/**
 * Read a picture's four sides at a stated scale, in pixels per millimetre along each axis of the
 * picture. `null` when it has no dark background to read against.
 */
export function readPerforation(
  picture: RasterPicture,
  perMm: { readonly x: number; readonly y: number }
): PerforationSides | null {
  const { width, height } = picture;
  if (width < 40 || height < 40 || !(perMm.x > 0) || !(perMm.y > 0)) return null;
  const light = lightness(picture);
  const threshold = paperThreshold(light, width, height, perMm.x);
  if (threshold === null) return null;

  const seenFrom: Record<Side, (along: number, deep: number) => number> = {
    top: (along, deep) => light[deep * width + along],
    bottom: (along, deep) => light[(height - 1 - deep) * width + along],
    left: (along, deep) => light[along * width + deep],
    right: (along, deep) => light[along * width + width - 1 - deep],
  };
  const edges = Object.fromEntries(
    SIDES.map((side) => {
      const horizontal = side === "top" || side === "bottom";
      const [length, across] = horizontal ? [width, height] : [height, width];
      const [alongPerMm, deepPerMm] = horizontal ? [perMm.x, perMm.y] : [perMm.y, perMm.x];
      const depth = edgeDepths(seenFrom[side], length, across, deepPerMm, threshold);
      return [side, edgeOf(horizontal, alongPerMm, depth)];
    })
  ) as Record<Side, Edge | null>;

  const size = { x: width / perMm.x, y: height / perMm.y };
  const fits = Object.fromEntries(
    SIDES.map((side): [Side, SideFit] => {
      const edge = edges[side];
      const [before, after] = side === "top" || side === "bottom" ? [edges.left, edges.right] : [edges.top, edges.bottom];
      if (!edge || !before || !after) return [side, { reading: "unread", grid: null }];
      const [own, other] = edge.horizontal ? [size.x, size.y] : [size.y, size.x];
      const isFar = side === "bottom" || side === "right";
      return [
        side,
        readSide(edge, cornerAt(edge, before, false, own, other, isFar), cornerAt(edge, after, true, own, other, isFar)),
      ];
    })
  ) as Record<Side, SideFit>;

  let corners: number | null = 0;
  for (const side of SIDES) {
    const grid = fits[side].grid;
    if (!grid) {
      corners = null;
      break;
    }
    const inside = TIPS_BEYOND_HOLES_MM / grid.pitch;
    corners += (offGrid(grid.start + inside) + offGrid(grid.end - inside)) / 8;
  }
  return {
    sides: {
      top: fits.top.reading,
      right: fits.right.reading,
      bottom: fits.bottom.reading,
      left: fits.left.reading,
    },
    corners,
  };
}
