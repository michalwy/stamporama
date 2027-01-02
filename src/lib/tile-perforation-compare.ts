// What tiles' perforations say beside each other, and beside a stamp they could be (#3806).
//
// Pure, as `tile-perforation.ts` is. Two questions, both asked while identifying:
//
// - **Do the ticked tiles have different perforations?** Ticking tiles says they are one stamp, and two
//   perforations are the commonest way of that being wrong. From ½ on the same axis they differ (the
//   owner, 2027-01-02); ¼ is ordinary measuring noise.
// - **Does a candidate's stated perforation fit?** As a gauge measured by hand is asked (#740): it marks
//   a row, and never picks, hides or reorders one.
//
// A value the app is not sure of takes part in neither by what it is unsure of. A wrong warning costs
// more than a missing one here: it sends the collector to measure a piece that was fine.

import { formatGaugeStep } from "./scan-measure";
import { parsePerforation, PERFORATION_TOLERANCE, type PerforationMatch } from "./perforation";
import {
  DIFFERENT_FROM,
  gaugeDifference,
  isRoughPerforation,
  perforationText,
  type AxisPerforation,
  type TilePerforation,
} from "./tile-perforation";

// ── Tile against tile ─────────────────────────────────────────────────────────────────────────────

type Axis = number | "straight";
type Comparable = { readonly kind: "imperf" } | { readonly kind: "gauge"; readonly axes: readonly [Axis, Axis] };

/** A value as it is compared, or null for one that is not: rough, unreadable or not measured. */
function comparable(perforation: TilePerforation): Comparable | null {
  if (isRoughPerforation(perforation)) return null;
  switch (perforation.kind) {
    case "corrected":
      return perforation.value.kind === "imperf"
        ? { kind: "imperf" }
        : { kind: "gauge", axes: [perforation.value.horizontal, perforation.value.vertical] };
    case "imperforate":
      return { kind: "imperf" };
    case "gauge": {
      const axis = (a: AxisPerforation): Axis => (a.kind === "gauge" ? a.gauge : "straight");
      return { kind: "gauge", axes: [axis(perforation.horizontal), axis(perforation.vertical)] };
    }
    default:
      return null;
  }
}

function axesDiffer(a: Axis, b: Axis): boolean {
  if (a === "straight" || b === "straight") return a !== b;
  return gaugeDifference(a, b) >= DIFFERENT_FROM;
}

function differ(a: Comparable, b: Comparable): boolean {
  if (a.kind === "imperf" || b.kind === "imperf") return a.kind !== b.kind;
  return axesDiffer(a.axes[0], b.axes[0]) || axesDiffer(a.axes[1], b.axes[1]);
}

/** Tiles whose perforations do not differ, and the one value that stands for them. */
export interface PerforationGroup {
  readonly tileIds: readonly string[];
  /** `14 × 14`, `about 11¼`, `imperforate`. */
  readonly text: string;
}

interface Member {
  readonly id: string;
  readonly perforation: TilePerforation;
  readonly value: Comparable;
}

/** What a group reads: its tiles' own text when they all say the same, otherwise their mean. */
function groupText(members: readonly Member[]): string {
  if (members[0].value.kind === "imperf") return "imperforate";
  const texts = new Set(members.map((m) => perforationText(m.perforation, "×")));
  if (texts.size === 1) return [...texts][0] as string;
  const mean = (i: 0 | 1): string => {
    const gauges = members.flatMap((m) => {
      const axis = m.value.kind === "gauge" ? m.value.axes[i] : "straight";
      return axis === "straight" ? [] : [axis];
    });
    return gauges.length === 0 ? "imperf" : formatGaugeStep(gauges.reduce((sum, g) => sum + g, 0) / gauges.length);
  };
  const [horizontal, vertical] = [mean(0), mean(1)];
  return `about ${horizontal === vertical ? horizontal : `${horizontal} × ${vertical}`}`;
}

/**
 * The perforations among some tiles, in the order the tiles are given. **More than one group is the
 * warning.** A tile joins the first group none of whose tiles it differs from, so two tiles that differ
 * are never in one group, and without such a pair there is one group. Tiles with nothing to compare are
 * in none.
 */
export function perforationGroups(
  tiles: readonly { readonly id: string; readonly perforation: TilePerforation | null | undefined }[]
): PerforationGroup[] {
  const groups: Member[][] = [];
  for (const { id, perforation } of tiles) {
    const value = perforation ? comparable(perforation) : null;
    if (!perforation || !value) continue;
    const member = { id, perforation, value };
    const home = groups.find((group) => group.every((other) => !differ(other.value, value)));
    if (home) home.push(member);
    else groups.push([member]);
  }
  return groups.map((members) => ({ tileIds: members.map((m) => m.id), text: groupText(members) }));
}

/** The tiles standing out: every one outside the largest group, or all of them when no group is the
 * largest. Empty when the tiles do not differ. */
export function tilesStandingOut(groups: readonly PerforationGroup[]): Set<string> {
  if (groups.length < 2) return new Set();
  const largest = Math.max(...groups.map((g) => g.tileIds.length));
  const most = groups.filter((g) => g.tileIds.length === largest);
  const kept = most.length === 1 ? most[0] : null;
  return new Set(groups.flatMap((g) => (g === kept ? [] : g.tileIds)));
}

/** Tiles named before *and N more*, so a card of thirty is still one sentence. */
const NAMED_TILES = 5;

/** `#1 reads 14 × 14, #2 and #3 read about 11¼.` `nameOf` gives a tile the number its row shows. */
export function perforationGroupsText(
  groups: readonly PerforationGroup[],
  nameOf: (tileId: string) => string
): string {
  const named = (ids: readonly string[]) => {
    const names = ids.length > NAMED_TILES + 1 ? ids.slice(0, NAMED_TILES).map(nameOf) : ids.map(nameOf);
    const rest = ids.length - names.length;
    const all = rest > 0 ? [...names, `${rest} more`] : names;
    return all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
  };
  return `${groups
    .map((g) => `${named(g.tileIds)} ${g.tileIds.length === 1 ? "reads" : "read"} ${g.text}`)
    .join(", ")}.`;
}

// ── Tile against candidate ────────────────────────────────────────────────────────────────────────

/** From this difference a reading contradicts a printed gauge, in the steps of `gaugeDifference`. One
 * step past what fits says nothing: the reading is quick and rough, and ½ off is rarely the wrong
 * stamp. */
const CONTRADICTED_FROM = 0.75;

function axisMatches(measured: number, printed: number, exact: boolean): PerforationMatch {
  // The collector's own figure is held to what a gauge measured by hand is (#740).
  if (exact) return Math.abs(measured - printed) <= PERFORATION_TOLERANCE ? "fits" : "differs";
  const difference = gaugeDifference(measured, printed);
  if (difference <= PERFORATION_TOLERANCE) return "fits";
  return difference >= CONTRADICTED_FROM ? "differs" : "unknown";
}

/**
 * Whether a tile's perforation fits what a stamp states (#740's three answers).
 *
 * Only what is sure is compared, axis by axis: one that contradicts is enough, and otherwise every one
 * has to fit. A piece lying on its side on the card reads with its axes changed over, so a candidate is
 * contradicted only when it would be that way round too.
 */
export function tilePerforationMatches(
  perforation: TilePerforation | null | undefined,
  printed: string | null | undefined
): PerforationMatch {
  const stated = parsePerforation(printed);
  if (!perforation || !stated) return "unknown";
  const imperforate =
    (perforation.kind === "imperforate" && perforation.sure) ||
    (perforation.kind === "corrected" && perforation.value.kind === "imperf");
  if (imperforate) return stated.kind === "imperf" ? "fits" : "differs";

  let axes: readonly [number | null, number | null];
  if (perforation.kind === "corrected" && perforation.value.kind === "gauge") {
    axes = [perforation.value.horizontal, perforation.value.vertical];
  } else if (perforation.kind === "gauge") {
    const sure = (axis: AxisPerforation) => (axis.kind === "gauge" && axis.sure ? axis.gauge : null);
    axes = [sure(perforation.horizontal), sure(perforation.vertical)];
  } else {
    return "unknown";
  }
  if (axes[0] === null && axes[1] === null) return "unknown";
  if (stated.kind === "imperf") return "differs";

  const exact = perforation.kind === "corrected";
  const against = (horizontal: number, vertical: number): PerforationMatch => {
    const answers = [
      ...(axes[0] === null ? [] : [axisMatches(axes[0], horizontal, exact)]),
      ...(axes[1] === null ? [] : [axisMatches(axes[1], vertical, exact)]),
    ];
    if (answers.includes("differs")) return "differs";
    return answers.every((a) => a === "fits") ? "fits" : "unknown";
  };
  const upright = against(stated.horizontal, stated.vertical);
  if (upright !== "differs") return upright;
  return against(stated.vertical, stated.horizontal) === "differs" ? "differs" : "unknown";
}

/** The same for several tiles taken as one stamp: an answer only where every tile that has one gives
 * it. */
export function tilesPerforationMatches(
  perforations: readonly (TilePerforation | null | undefined)[],
  printed: string | null | undefined
): PerforationMatch {
  const answers = new Set(perforations.map((p) => tilePerforationMatches(p, printed)).filter((a) => a !== "unknown"));
  return answers.size === 1 ? [...answers][0] : "unknown";
}
