// A tile's perforation (#3805): what its picture read, what the collector says instead, and how the
// two become the one value every screen and the agent API state.
//
// Pure — no `sharp`, no Prisma. The reading itself is `scan-perforation.ts`; it is stored as it was
// read, side by side, and everything concluded from it is worked out here on every read. So a rule
// below can change without reading a single picture again.
//
// ## Two columns, and which one wins
//
// `ScanTile.frontPerforation` is the app's reading of the front picture, replaced whenever that picture
// is. `ScanTile.perforationCorrection` is the collector's own word, in the form a catalogue prints
// (`perforation.ts` reads it), and it wins: the app reads again on a turn and never touches it.
//
// Both belong to the **tile** and end with it. Nothing is written to a stamp or to the copy the tile
// becomes: what the stamp is perforated is the catalogue's to say.

import { formatGaugeStep, MM_PER_INCH, type ScanScale } from "./scan-measure";
import { parsePerforation, swapPerforationAxes, type Perforation } from "./perforation";
import { SIDES, type PerforationSides, type Side, type SideReading } from "./scan-perforation";
import { scaleForTurn } from "./scanning-profile";
import { asQuarterTurn } from "./tile-turn";

/** What is stored of one reading: the sides, and the scale it was taken at. */
export interface StoredPerforation {
  /** The stated scale in the picture's own frame, in dots per inch of the scan. */
  readonly dpi: ScanScale;
  /** The four sides, or null when nothing could be read: no dark background, or a picture too coarse. */
  readonly sides: PerforationSides["sides"] | null;
  readonly corners: number | null;
}

/** One pair of opposite sides. `sure` is both sides read and agreeing. */
export type AxisPerforation =
  | { readonly kind: "gauge"; readonly gauge: number; readonly sure: boolean }
  | { readonly kind: "straight" }
  | { readonly kind: "unread" };

/** How the sheet was perforated, as far as one stamp can tell: a comb and a harrow leave the same
 * corners. */
export type ReadPerforationType = "comb_or_harrow" | "line";

export type TilePerforation =
  /** No figure to show: the scan has no stated scale, or the picture has not been read yet at the one it
   * has. */
  | { readonly kind: "unmeasured"; readonly reason: "no_scale" | "not_read" }
  /** The picture was read and says nothing usable. */
  | { readonly kind: "unreadable" }
  /** No teeth on any side. `sure` is all four seen straight. */
  | { readonly kind: "imperforate"; readonly sure: boolean }
  | {
      readonly kind: "gauge";
      readonly horizontal: AxisPerforation;
      readonly vertical: AxisPerforation;
      readonly type: ReadPerforationType | null;
    }
  /** The collector's own word, and what it says. */
  | { readonly kind: "corrected"; readonly text: string; readonly value: Perforation };

/** Two opposite sides further apart than this do not belong to one perforation, or one was misread:
 * then neither is believed. */
const OPPOSITE_SIDES_AGREE = 0.3;

/** Corners nearer the hole grid than this are a comb's or a harrow's; further off than the second are a
 * line machine's. Between the two it is not said. On the owner's copies about 98% of the combs and
 * harrows are under the first figure, and about 5% of the line-perforated stamps are too: a line
 * machine's corner falls on the grid by chance now and then. */
const COMB_CORNERS_BELOW = 0.13;
const LINE_CORNERS_ABOVE = 0.18;

/** A scale this far from the one a reading was taken at is another scale, not a better figure for the
 * same one. A calibration moves it by 3% at most (`MAX_CALIBRATION_DEVIATION`). */
const MAX_RESCALE = 0.05;

/** From this difference on one axis, two stamps have different perforations (the owner, 2027-01-02:
 * *from ½*). */
export const DIFFERENT_FROM = 0.5;

/** A difference between two readings, in the quarter steps a perforation is quoted in. Two stamps that
 * truly are ½ apart read 0.45 apart as often as 0.55, so the difference is rounded before it is
 * judged. */
export function gaugeDifference(a: number, b: number): number {
  return Math.round(Math.abs(a - b) * 4) / 4;
}

// ── Stored ────────────────────────────────────────────────────────────────────────────────────────

const round = (value: number) => Math.round(value * 1000) / 1000;

/** A reading as the column keeps it: three decimals, which is far below its error. */
export function storedPerforation(dpi: ScanScale, read: PerforationSides | null): StoredPerforation {
  const side = (reading: SideReading): SideReading =>
    typeof reading === "string" ? reading : { gauge: round(reading.gauge), error: round(reading.error) };
  return {
    dpi: { x: dpi.x, y: dpi.y },
    sides: read
      ? {
          top: side(read.sides.top),
          right: side(read.sides.right),
          bottom: side(read.sides.bottom),
          left: side(read.sides.left),
        }
      : null,
    corners: read && read.corners !== null ? round(read.corners) : null,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isPositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

function parseSide(value: unknown): SideReading | null {
  if (value === "straight" || value === "unread") return value;
  if (!isRecord(value) || !isPositive(value.gauge) || typeof value.error !== "number") return null;
  return { gauge: value.gauge, error: value.error };
}

/** The column's value as a reading, or null for none — and for anything this version does not know,
 * which reads as *not read yet* and not as an error. */
export function parseStoredPerforation(value: unknown): StoredPerforation | null {
  if (!isRecord(value) || !isRecord(value.dpi)) return null;
  const { x, y } = value.dpi;
  if (!isPositive(x) || !isPositive(y)) return null;
  const dpi = { x, y };
  if (value.sides === null) return { dpi, sides: null, corners: null };
  if (!isRecord(value.sides)) return null;
  const sides = {} as Record<Side, SideReading>;
  for (const side of SIDES) {
    const parsed = parseSide(value.sides[side]);
    if (parsed === null) return null;
    sides[side] = parsed;
  }
  return { dpi, sides, corners: typeof value.corners === "number" ? value.corners : null };
}

/** Whether a reading taken at one scale still stands at another, corrected in proportion. Past that the
 * picture has to be read again: every distance in the reading was measured with the wrong ruler. */
export function readingStands(reading: StoredPerforation, scale: ScanScale): boolean {
  return (
    Math.abs(scale.x / reading.dpi.x - 1) <= MAX_RESCALE && Math.abs(scale.y / reading.dpi.y - 1) <= MAX_RESCALE
  );
}

// ── Concluded ─────────────────────────────────────────────────────────────────────────────────────

/** What two opposite sides say together. */
function axisOf(a: SideReading, b: SideReading, rescale: number): AxisPerforation {
  const first = typeof a === "string" ? null : a;
  const second = typeof b === "string" ? null : b;
  if (first && second) {
    if (Math.abs(first.gauge - second.gauge) > OPPOSITE_SIDES_AGREE) return { kind: "unread" };
    // The better fitted side counts for more, and none is believed past a fiftieth.
    const weight = (side: { error: number }) => 1 / Math.max(0.02, side.error) ** 2;
    const [wa, wb] = [weight(first), weight(second)];
    return { kind: "gauge", gauge: ((first.gauge * wa + second.gauge * wb) / (wa + wb)) * rescale, sure: true };
  }
  const only = first ?? second;
  if (only) return { kind: "gauge", gauge: only.gauge * rescale, sure: false };
  return a === "straight" && b === "straight" ? { kind: "straight" } : { kind: "unread" };
}

function typeOf(corners: number | null): ReadPerforationType | null {
  if (corners === null) return null;
  if (corners <= COMB_CORNERS_BELOW) return "comb_or_harrow";
  return corners >= LINE_CORNERS_ABOVE ? "line" : null;
}

/**
 * The perforation a tile shows.
 *
 * `scale` is the scan's stated scale **now**, in the picture's own frame (`scaleForTurn`): the gauge is
 * proportional to it, so a calibration made after the reading corrects the figure here. Without one
 * there is no figure, whatever is stored (#598).
 */
export function tilePerforation(
  reading: StoredPerforation | null,
  correction: string | null,
  scale: ScanScale | null
): TilePerforation {
  const value = parsePerforation(correction);
  if (correction && value) return { kind: "corrected", text: correction, value };
  if (!scale) return { kind: "unmeasured", reason: "no_scale" };
  if (!reading || !readingStands(reading, scale)) return { kind: "unmeasured", reason: "not_read" };
  if (!reading.sides) return { kind: "unreadable" };

  const { top, right, bottom, left } = reading.sides;
  const all = [top, right, bottom, left];
  // One side torn or touched by its neighbour leaves three, which is still no perforation.
  const straight = all.filter((side) => side === "straight").length;
  if (straight >= 3 && all.every((side) => typeof side === "string")) {
    return { kind: "imperforate", sure: straight === 4 };
  }
  const horizontal = axisOf(top, bottom, scale.x / reading.dpi.x);
  const vertical = axisOf(left, right, scale.y / reading.dpi.y);
  if (horizontal.kind !== "gauge" && vertical.kind !== "gauge") return { kind: "unreadable" };
  return { kind: "gauge", horizontal, vertical, type: typeOf(reading.corners) };
}

/** The same from a tile's own columns and the scale of the sheet its front was cut from, which is the
 * scanner's and not the turned picture's. */
export function perforationOfTile(
  tile: {
    readonly frontPerforation: unknown;
    readonly perforationCorrection: string | null;
    readonly frontTurn: number | null;
  },
  sheetScale: ScanScale | null | undefined
): TilePerforation {
  return tilePerforation(
    parseStoredPerforation(tile.frontPerforation),
    tile.perforationCorrection,
    sheetScale ? scaleForTurn(sheetScale, asQuarterTurn(tile.frontTurn)) : null
  );
}

// ── Said ──────────────────────────────────────────────────────────────────────────────────────────

/** One axis as printed: `12½`, `imperf`, or `?`. */
function axisText(axis: AxisPerforation): string {
  if (axis.kind === "gauge") return formatGaugeStep(axis.gauge);
  return axis.kind === "straight" ? "imperf" : "?";
}

/** Whether a value is the app's and not certain: it is shown with *about* and never compared. */
export function isRoughPerforation(perforation: TilePerforation): boolean {
  if (perforation.kind === "imperforate") return !perforation.sure;
  if (perforation.kind !== "gauge") return false;
  return [perforation.horizontal, perforation.vertical].some((axis) => (axis.kind === "gauge" ? !axis.sure : axis.kind === "unread"));
}

/**
 * The value in the words a catalogue uses, horizontal first: `14 x 14`, `12½ x ?`, `imperf`, or the
 * collector's own text. Null when there is none. A screen passes `×` for the sign between the two.
 */
export function perforationText(perforation: TilePerforation, times: "x" | "×" = "x"): string | null {
  switch (perforation.kind) {
    case "corrected":
      return perforation.text;
    case "imperforate":
      return "imperf";
    case "gauge":
      return `${axisText(perforation.horizontal)} ${times} ${axisText(perforation.vertical)}`;
    default:
      return null;
  }
}

/** A tile's perforation as the identify screens say it (#3806). */
export interface PerforationWords {
  /** The large line: the value, or that there is none. */
  readonly value: string;
  /** How far to rely on it, which decides its colour. */
  readonly tone: "sure" | "rough" | "none";
  /** How the sheet was perforated, as far as the corners tell. */
  readonly type: string | null;
  /** Where the value comes from, or why there is none. */
  readonly detail: string;
}

export function perforationWords(perforation: TilePerforation): PerforationWords {
  switch (perforation.kind) {
    case "unmeasured":
      return {
        value: "Not measured",
        tone: "none",
        type: null,
        detail: perforation.reason === "no_scale" ? "the scan has no known resolution" : "the scan has not been read yet",
      };
    case "unreadable":
      return { value: "Could not be read", tone: "none", type: null, detail: "no two sides of the piece read clearly" };
    case "corrected":
      return {
        value: perforation.value.kind === "imperf" ? "Imperforate" : perforation.text,
        tone: "sure",
        type: null,
        detail: "corrected by hand",
      };
    case "imperforate":
      return perforation.sure
        ? { value: "Imperforate", tone: "sure", type: null, detail: "four straight edges" }
        : { value: "Probably imperforate", tone: "rough", type: null, detail: "three straight edges, one not readable" };
    case "gauge": {
      const text = perforationText(perforation, "×") as string;
      const rough = isRoughPerforation(perforation);
      const figure = (axis: AxisPerforation) =>
        axis.kind === "gauge" ? axis.gauge.toFixed(1) : axis.kind === "straight" ? "straight" : "?";
      return {
        value: rough ? `about ${text}` : text,
        tone: rough ? "rough" : "sure",
        type:
          perforation.type === null ? null : perforation.type === "line" ? "line" : "comb or harrow",
        detail: rough
          ? "not every side could be read"
          : `read from the scan: ${figure(perforation.horizontal)} × ${figure(perforation.vertical)}`,
      };
    }
  }
}

/** The same in one line, for a row that names several things of its tile: `Perforation 14 × 14, comb or
 * harrow`. Null where the scan was not measured, which a row does not stop to say. */
export function perforationLine(perforation: TilePerforation): string | null {
  const words = perforationWords(perforation);
  switch (perforation.kind) {
    case "unmeasured":
      return null;
    case "unreadable":
      return "Perforation could not be read";
    default:
      if (/imperforate$/i.test(words.value)) return words.value;
      return `Perforation ${words.value}${words.type ? `, ${words.type}` : ""}`;
  }
}

// ── The correction ────────────────────────────────────────────────────────────────────────────────

/** Longest a correction may be: a printed perforation, not a note. */
export const MAX_PERFORATION_CORRECTION = 40;

/** What a correction that cannot be read is answered with. */
export const PERFORATION_CORRECTION_HINT =
  "Write the perforation as a catalogue does: 11½, 11½ x 12, comb 11½ x 11, or imperf.";

/** A correction as typed, tidied, or null when it is not a perforation this app can read. */
export function parsePerforationCorrection(text: string): string | null {
  const value = text.trim().replace(/\s+/g, " ");
  if (value.length > MAX_PERFORATION_CORRECTION || parsePerforation(value) === null) return null;
  return value;
}

/** The correction of a picture turned by a quarter: what ran across it now runs down, so the two
 * figures change places. A half turn leaves it as it was typed. */
export function turnedCorrection(correction: string | null, sideways: boolean): string | null {
  return correction !== null && sideways ? swapPerforationAxes(correction) : correction;
}

// ── A stated scale, in pixels ─────────────────────────────────────────────────────────────────────

/** Pixels per millimetre along one axis of a picture that shows `scanPixels` of the scan in
 * `pixels` of its own. */
export function picturePixelsPerMm(dpi: number, pixels: number, scanPixels: number): number {
  return (dpi * pixels) / (scanPixels * MM_PER_INCH);
}
