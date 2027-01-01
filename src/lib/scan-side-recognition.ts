/**
 * Which side of the stamps a scan shows — front, back, or not sure (#3778).
 *
 * **No AI, and nothing leaves the browser.** A stamp's back is nearly uniform paper: gum, a hinge, a
 * faint show-through. Its front is printed. So each piece on the scan is asked how much of it departs
 * from its own commonest colour, how much of that departure is colour rather than shade, and how
 * densely light and dark alternate; the scan answers as its pieces do.
 *
 * It reads the small picture the *Fronts and backs* list makes of each chosen file (`scan-preview.ts`,
 * 640 pixels on the longest edge), not the scan: a crowded card puts a stamp at about 60 pixels there,
 * and that is the size the limits below were fitted at.
 *
 * **Measured against the paper each piece has, never against white.** Backs are cream, tan, grey and,
 * on coloured paper, bright yellow; a cover's back is whatever its envelope is. The background is
 * elected from the border ring as `scan-detect.ts` elects it, in its simplest form, because nothing
 * here needs a box: a stamp that comes apart into two regions votes twice for the same side.
 *
 * **Being unsure is an answer.** A piece between the two limits votes for neither, and a scan whose
 * pieces do not agree, or on which none is found, is `unsure`: the list marks it, and its place in the
 * order says what it is taken for meanwhile (`alternating-scan-pairs.ts`).
 *
 * Known limit: the picture side of a **picture postcard** is printed all over and looks like a front.
 * A single-colour one is told from a stamp by its size where the scanner's resolution is known; a
 * coloured one is not.
 *
 * Pure — no DOM, no React: pixels in, a word out.
 */

export type RecognisedSide = "front" | "back" | "unsure";

/** What a canvas's `getImageData` hands back: RGBA, row by row. */
export interface ScanPixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** What is measured of one piece. Shares are of its pixels away from its edge. */
export interface PieceMeasure {
  /** Share of the piece that departs from its commonest colour, in shade or in colour. */
  printed: number;
  /** Share whose *colour* departs from it — ink on paper, not shadow or show-through. */
  coloured: number;
  /** How much lightness changes from one point to the next: print is dense, paper is calm. */
  detail: number;
  /** Lightness of the commonest colour, 0–100. */
  lightness: number;
  /** The piece's longest side, in pixels of the picture measured. */
  longEdge: number;
}

/** How far a channel has to be from the background to belong to a piece — `scan-detect.ts`'s floor. */
const FOREGROUND_DISTANCE = 52;
/** The ring the background is read from, as a share of the shorter edge. */
const BORDER_RING = 0.015;
/** Regions smaller than this are dust, a slip's edge or a crease, not a piece. */
const MIN_PIECE_PIXELS = 400;
/** How far inside a piece its pixels are read: perforations and the shadow under them are neither. */
const EDGE_INSET = 3;
const MIN_INNER_PIXELS = 150;
/** Lab distance from the commonest colour at which a pixel counts as printed, and as coloured. */
const PRINTED_DISTANCE = 15;
const COLOURED_DISTANCE = 20;

/** At least this much printed is a front; at most {@link BLANK_SHARE} is a back. */
const PRINTED_SHARE = 0.2;
const BLANK_SHARE = 0.05;
/** This much ink of another colour is a front however little of the piece it covers: a stamp on a
 * cover is a few hundredths of the envelope. */
const COLOURED_SHARE = 0.015;
/** As much colour as a back may show: a hinge, a pencil mark, an expert's stamp. */
const BACK_COLOURED_SHARE = 0.006;
const DENSE_DETAIL = 12;
const CALM_DETAIL = 9;
/** Above this a piece with no colour of its own is not called a back: a stamp printed in grey on grey
 * paper is as even as a back, and only its lines give it away. */
const BACK_DETAIL = 10;
/** Below this the piece has no second colour at all. */
const ONE_COLOUR_SHARE = 0.004;
/** Writing on a light sheet is dense without being a stamp; the same on dark paper is an overprint. */
const LIGHT_PAPER = 75;
/** A piece longer than this is a cover, a postcard or a sheet, never a single stamp. */
const LARGE_PIECE_MM = 90;

/** Share of the pieces that must have voted, and of the votes that must agree. */
const MIN_VOTED = 0.5;
const MIN_AGREEMENT = 0.7;

/** What one piece says. `mmPerPixel` is the scale of the picture measured, when it is known. */
export function pieceSide(piece: PieceMeasure, mmPerPixel: number | null): RecognisedSide {
  const { printed, coloured, detail, lightness, longEdge } = piece;
  const length = mmPerPixel == null ? null : longEdge * mmPerPixel;
  const large = length != null && length > LARGE_PIECE_MM;
  if (printed >= PRINTED_SHARE) {
    return coloured < ONE_COLOUR_SHARE && (large || detail < CALM_DETAIL) ? "unsure" : "front";
  }
  if (coloured >= COLOURED_SHARE) {
    // A patch of colour on calm paper is the stamp on a cover, but on a piece no larger than a stamp
    // it is a hinge or a strip of old album on its back.
    const stampSized = length != null && !large;
    return stampSized && detail < CALM_DETAIL ? "unsure" : "front";
  }
  if (printed >= BLANK_SHARE) {
    return detail >= DENSE_DETAIL && lightness <= LIGHT_PAPER ? "front" : "unsure";
  }
  return coloured <= BACK_COLOURED_SHARE && detail < BACK_DETAIL ? "back" : "unsure";
}

/** What the pieces say together: one answer when most of them voted and most of those agree. */
export function sideOfPieces(votes: readonly RecognisedSide[]): RecognisedSide {
  const fronts = votes.filter((v) => v === "front").length;
  const backs = votes.filter((v) => v === "back").length;
  const voted = fronts + backs;
  if (voted === 0 || voted / votes.length < MIN_VOTED) return "unsure";
  if (fronts / voted >= MIN_AGREEMENT) return "front";
  if (backs / voted >= MIN_AGREEMENT) return "back";
  return "unsure";
}

/** Which side of its stamps a scan shows. */
export function recogniseScanSide(
  picture: ScanPixels,
  mmPerPixel: number | null = null
): RecognisedSide {
  return readScan(picture, mmPerPixel).side;
}

/** Which side a scan shows, and the part of the picture that is the card itself. */
export function readScan(
  picture: ScanPixels,
  mmPerPixel: number | null = null
): { side: RecognisedSide; card: Bounds } {
  const { pieces, card } = measureCard(picture);
  return { side: sideOfPieces(pieces.map((piece) => pieceSide(piece, mmPerPixel))), card };
}

/** Every piece found on the picture, measured. */
export function measurePieces(picture: ScanPixels): PieceMeasure[] {
  return measureCard(picture).pieces;
}

function measureCard(picture: ScanPixels): { pieces: PieceMeasure[]; card: Bounds } {
  const { width, height } = picture;
  const whole = { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
  if (width < 8 || height < 8) return { pieces: [], card: whole };
  const lab = toLab(picture);
  const regions = regionsIn(picture, whole);

  // A dark card with a light strip of scanner lid around it: the ring is the lid, and the card is one
  // region holding every stamp. Look again inside it, with the card's own edge as the ring.
  const largest = regions.reduce<Region | null>((a, r) => (!a || r.pixels.length > a.pixels.length ? r : a), null);
  if (largest && coversMost(largest, width, height)) {
    const shade = medianOf(lab.l, largest.pixels, 0, 100);
    if (shade < DARK_CARD) {
      const inset = Math.round(Math.min(width, height) * BORDER_RING) + 1;
      const inside = {
        x0: largest.x0 + inset,
        y0: largest.y0 + inset,
        x1: largest.x1 - inset,
        y1: largest.y1 - inset,
      };
      return { pieces: measureAll(regionsIn(picture, inside), lab, width, height), card: inside };
    }
  }
  return { pieces: measureAll(regions, lab, width, height), card: whole };
}

const DARK_CARD = 35;

/** A part of a picture, its last column and row included. */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Region extends Bounds {
  /** Indexes into the picture. */
  pixels: number[];
}

interface LabPlanes {
  l: Float32Array;
  a: Float32Array;
  b: Float32Array;
}

function coversMost(r: Bounds, width: number, height: number): boolean {
  return (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 0.5 * width * height;
}

/** The pixels of `bounds` that differ from its background, as its own edge ring shows it: 1 there and 0
 * everywhere else. Null when it is too small to have a ring. */
export function foregroundOf(picture: ScanPixels, bounds: Bounds): Uint8Array | null {
  const { data, width } = picture;
  const { x0, y0, x1, y1 } = bounds;
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  const ring = Math.max(2, Math.round(Math.min(x1 - x0, y1 - y0) * BORDER_RING));
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let ringPixels = 0;
  for (let y = y0; y <= y1; y++) {
    const edgeRow = y < y0 + ring || y > y1 - ring;
    for (let x = x0; x <= x1; x++) {
      if (!edgeRow && x >= x0 + ring && x <= x1 - ring) continue;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) counts[c][data[i + c]]++;
      ringPixels++;
    }
  }
  const [r, g, b] = counts.map((c) => medianBin(c, ringPixels));

  const mark = new Uint8Array(width * picture.height);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = y * width + x;
      const i = p * 4;
      const distance = Math.max(
        Math.abs(data[i] - r),
        Math.abs(data[i + 1] - g),
        Math.abs(data[i + 2] - b)
      );
      if (distance > FOREGROUND_DISTANCE) mark[p] = 1;
    }
  }
  return mark;
}

/** The connected regions that differ from the background of `bounds`. */
function regionsIn(picture: ScanPixels, bounds: Bounds): Region[] {
  const { width } = picture;
  // 0 outside or background, 1 waiting, 2 taken.
  const mark = foregroundOf(picture, bounds);
  if (!mark) return [];
  const regions: Region[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mark.length; start++) {
    if (mark[start] !== 1) continue;
    const region: Region = { pixels: [], x0: width, y0: picture.height, x1: 0, y1: 0 };
    mark[start] = 2;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      region.pixels.push(p);
      const x = p % width;
      const y = (p - x) / width;
      if (x < region.x0) region.x0 = x;
      if (x > region.x1) region.x1 = x;
      if (y < region.y0) region.y0 = y;
      if (y > region.y1) region.y1 = y;
      if (x > 0 && mark[p - 1] === 1) {
        mark[p - 1] = 2;
        stack.push(p - 1);
      }
      if (x < width - 1 && mark[p + 1] === 1) {
        mark[p + 1] = 2;
        stack.push(p + 1);
      }
      if (y > 0 && mark[p - width] === 1) {
        mark[p - width] = 2;
        stack.push(p - width);
      }
      if (y < picture.height - 1 && mark[p + width] === 1) {
        mark[p + width] = 2;
        stack.push(p + width);
      }
    }
    if (region.pixels.length >= MIN_PIECE_PIXELS) regions.push(region);
  }
  return regions;
}

function measureAll(regions: readonly Region[], lab: LabPlanes, width: number, height: number): PieceMeasure[] {
  const inRegion = new Uint8Array(width * height);
  const measures: PieceMeasure[] = [];
  for (const region of regions) {
    for (const p of region.pixels) inRegion[p] = 1;
    const measure = measureRegion(region, inRegion, lab, width, height);
    for (const p of region.pixels) inRegion[p] = 0;
    if (measure) measures.push(measure);
  }
  return measures;
}

function measureRegion(
  region: Region,
  inRegion: Uint8Array,
  lab: LabPlanes,
  width: number,
  height: number
): PieceMeasure | null {
  /** Whether the four points `step` away are all on the piece too. */
  const clear = (p: number, step: number) => {
    const x = p % width;
    const y = (p - x) / width;
    return (
      x >= step &&
      y >= step &&
      x + step < width &&
      y + step < height &&
      inRegion[p - step] === 1 &&
      inRegion[p + step] === 1 &&
      inRegion[p - step * width] === 1 &&
      inRegion[p + step * width] === 1
    );
  };
  const inner = region.pixels.filter((p) => clear(p, EDGE_INSET));
  if (inner.length < MIN_INNER_PIXELS) return null;

  const l = medianOf(lab.l, inner, 0, 100);
  const a = medianOf(lab.a, inner, -128, 128);
  const b = medianOf(lab.b, inner, -128, 128);
  const chroma = Math.hypot(a, b);
  // A piece filling the picture is read at the same number of points across as a small one, so the
  // limits on `detail` hold for both.
  const step = Math.max(1, Math.round(Math.sqrt(inner.length) / 50));

  let printed = 0;
  let coloured = 0;
  let change = 0;
  let changePoints = 0;
  for (const p of inner) {
    const dl = lab.l[p] - l;
    const da = lab.a[p] - a;
    const db = lab.b[p] - b;
    const colourDistance = da * da + db * db;
    if (dl * dl + colourDistance > PRINTED_DISTANCE ** 2) printed++;
    if (colourDistance > COLOURED_DISTANCE ** 2) {
      // The paper's own hue, only paler, is a hinge on coloured paper rather than ink.
      const own = Math.hypot(lab.a[p], lab.b[p]);
      const sameHue = lab.a[p] * a + lab.b[p] * b > 0.77 * own * chroma;
      if (own >= chroma || !sameHue) coloured++;
    }
    if (clear(p, step)) {
      change +=
        Math.abs(lab.l[p + step] - lab.l[p - step]) +
        Math.abs(lab.l[p + step * width] - lab.l[p - step * width]);
      changePoints++;
    }
  }
  return {
    printed: printed / inner.length,
    coloured: coloured / inner.length,
    detail: changePoints > 0 ? change / changePoints : 0,
    lightness: l,
    longEdge: Math.max(region.x1 - region.x0, region.y1 - region.y0) + 1,
  };
}

const MEDIAN_BINS = 512;

/** The median of `values` at `indexes`, to within a bin of the range — no sorting of a large piece. */
function medianOf(values: Float32Array, indexes: readonly number[], min: number, max: number): number {
  const counts = new Uint32Array(MEDIAN_BINS);
  const scale = MEDIAN_BINS / (max - min);
  for (const i of indexes) {
    const bin = Math.floor((values[i] - min) * scale);
    counts[Math.min(MEDIAN_BINS - 1, Math.max(0, bin))]++;
  }
  return min + (medianBin(counts, indexes.length) + 0.5) / scale;
}

function medianBin(counts: Uint32Array, total: number): number {
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i];
    if (seen * 2 > total) return i;
  }
  return 0;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** CIE Lab, where a distance means about as much in one colour as in another. */
function toLab({ data, width, height }: ScanPixels): LabPlanes {
  const n = width * height;
  const planes = { l: new Float32Array(n), a: new Float32Array(n), b: new Float32Array(n) };
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let p = 0; p < n; p++) {
    const r = LINEAR[data[p * 4]];
    const g = LINEAR[data[p * 4 + 1]];
    const b = LINEAR[data[p * 4 + 2]];
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    planes.l[p] = 116 * y - 16;
    planes.a[p] = 500 * (x - y);
    planes.b[p] = 200 * (y - z);
  }
  return planes;
}
