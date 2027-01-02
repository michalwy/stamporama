// What the collector is told about a lot (#3815; ADR-0089 §18): which of its stamps are wanted, which are
// better than the copy held, which need a look, which are not needed — and whether the price asked is worth
// it. Pure: the goals' answers and the values come in, the AI is not asked about any of it.
//
// **A photo leaves things open**, and this is where that is said instead of guessed away. The watermark, the
// gum and mostly the shade are not on it, so a stamp has *alternatives* — the variants under it, the stamps
// it cannot be told from — and a grade *as seen*. Where every alternative gives one answer, that is the
// answer; where they do not, the stamp is to be **checked**, and the reason says what to check.

import type { GoalLineReading } from "../collecting-goal-line-rules";
import { loudestLineReading } from "../collecting-goal-line-rules";

export const LOT_GROUPS = ["wanted", "better", "check", "no"] as const;
export type LotGroup = (typeof LOT_GROUPS)[number];

export const LOT_GROUP_LABEL: Record<LotGroup, string> = {
  wanted: "Wanted",
  better: "Better than yours",
  check: "Check",
  no: "Not needed",
};

export const POSTMARKS = ["seen", "none", "unclear"] as const;
export type Postmark = (typeof POSTMARKS)[number];

// ── The grade as seen ────────────────────────────────────────────────────────────────────────────

/** A condition of the collection with what it says of the piece (`expect…`, #3425). */
export interface ConditionSeen {
  id: string;
  expectPostmark: string;
  expectPerfin: string;
  expectOnPiece: string;
}

/**
 * The conditions a stamp on the photo may be in: the one the collector chose for the lot, or those its
 * postmark allows. A perfin and a piece on cover are left out, because a lot of loose stamps is not full of
 * them; never leaves nothing.
 */
export function conditionsAsSeen(
  conditions: readonly ConditionSeen[],
  chosen: string | null,
  postmark: Postmark
): string[] {
  if (chosen !== null) return [chosen];
  const ordinary = conditions.filter(
    (c) => c.expectPerfin !== "present" && c.expectOnPiece !== "piece" && c.expectOnPiece !== "cover"
  );
  const all = ordinary.length > 0 ? ordinary : conditions;
  const against = postmark === "seen" ? "none" : postmark === "none" ? "present" : null;
  const fitting = all.filter((c) => c.expectPostmark !== against);
  return (fitting.length > 0 ? fitting : all).map((c) => c.id);
}

// ── What the stamp may be ────────────────────────────────────────────────────────────────────────

/** The catalogue's variant tree around the stamps of a lot. */
export interface VariantTree {
  /** The stamp each is a variant of, where it is one. */
  variantOf: ReadonlyMap<string, string>;
  /** A stamp's variants, one level down. */
  variants: ReadonlyMap<string, readonly string[]>;
  /** Stamps with variants that can also be the main type themselves (#2873). */
  mainTypes: ReadonlySet<string>;
}

/** The variants under a stamp that have none themselves; the stamp itself where it has none, or can be one
 *  beside them. */
function finest(stampId: string, tree: VariantTree, depth = 0): string[] {
  const under = depth < 10 ? (tree.variants.get(stampId) ?? []) : [];
  if (under.length === 0) return [stampId];
  return [...(tree.mainTypes.has(stampId) ? [stampId] : []), ...under.flatMap((id) => finest(id, tree, depth + 1))];
}

/** Whether one is the other, or stands above it. */
function sameOrAbove(a: string, b: string, tree: VariantTree): boolean {
  for (const [from, to] of [[a, b], [b, a]]) {
    let at: string | undefined = from;
    for (let depth = 0; at !== undefined && depth < 10; depth += 1) {
      if (at === to) return true;
      at = tree.variantOf.get(at);
    }
  }
  return false;
}

/**
 * Every stamp the one on the photo may be: the variants under the one it is taken for, and under each
 * stamp it cannot be told from. What the collector chose by hand stands alone, with its own variants.
 */
export function alternativesOf(
  entry: { stampId: string; chosenByHand: boolean; candidateIds: readonly string[] },
  tree: VariantTree
): string[] {
  const from = entry.chosenByHand ? [entry.stampId] : [entry.stampId, ...entry.candidateIds];
  return [...new Set(from.flatMap((id) => finest(id, tree)))];
}

// ── One stamp ────────────────────────────────────────────────────────────────────────────────────

/** Why a stamp is where it is, where the goal alone does not say it. */
export type LotReason =
  /** The catalogue has the country and nothing that fits. */
  | { kind: "not_recognised" }
  /** The catalogue has stamps like it, and nothing says which of them it is. */
  | { kind: "several"; stampIds: string[] }
  /** The AI was not sure what it read. */
  | { kind: "unsure"; doubt: string | null }
  /** Wanted in some of the grades it may be in, and not in others. */
  | { kind: "condition"; conditionIds: string[] }
  /** Wanted as some of the stamps it may be, and not as others. */
  | { kind: "variant"; stampIds: string[] }
  /** The collection has no such country. */
  | { kind: "not_collected" }
  /** The lot has this stamp already, counted once as wanted. */
  | { kind: "second_copy"; of: string };

export interface StampVerdict {
  group: LotGroup;
  reason: LotReason | null;
  /** The goal's reading the group rests on: what fills or betters, else the loudest. */
  reading: GoalLineReading | null;
  /** The condition and the stamp that reading is of. */
  readingOf: { stampId: string; conditionId: string } | null;
}

const groupOf = (reading: GoalLineReading | null): Exclude<LotGroup, "check"> =>
  reading?.verdict === "fills" ? "wanted" : reading?.verdict === "better" ? "better" : "no";

/** What a stamp that is taken for one of the catalogue's is to the collector. */
export function judgeStamp(
  entry: { sure: boolean; doubt: string | null; chosenByHand: boolean },
  alternatives: readonly string[],
  conditionIds: readonly string[],
  readingsOf: (stampId: string, conditionId: string) => readonly GoalLineReading[]
): StampVerdict {
  const cells = alternatives.flatMap((stampId) =>
    conditionIds.map((conditionId) => {
      const reading = loudestLineReading(readingsOf(stampId, conditionId));
      return { stampId, conditionId, reading, group: groupOf(reading) };
    })
  );
  const good = cells.filter((c) => c.group !== "no");
  const shown = good.find((c) => c.group === "wanted") ?? good[0] ?? cells[0];
  const answer = (group: LotGroup, reason: LotReason | null): StampVerdict => ({
    group,
    reason,
    reading: shown?.reading ?? null,
    readingOf: shown ? { stampId: shown.stampId, conditionId: shown.conditionId } : null,
  });
  if (!entry.sure && !entry.chosenByHand) return answer("check", { kind: "unsure", doubt: entry.doubt });
  if (good.length === 0) return answer("no", null);
  if (good.length === cells.length) return answer(shown.group, null);
  // Said by the grade where that is all it depends on; otherwise by which stamp it is.
  const everyStamp = conditionIds.filter((id) => cells.every((c) => c.conditionId !== id || c.group !== "no"));
  const someStamp = new Set(good.map((c) => c.conditionId));
  return everyStamp.length === someStamp.size
    ? answer("check", { kind: "condition", conditionIds: everyStamp })
    : answer("check", { kind: "variant", stampIds: [...new Set(good.map((c) => c.stampId))] });
}

const MAX_NAMED = 3;

/** `a`, `a or b`, `a, b or c`, and how many more there are. */
function oneOf(names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMED);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} or ${more} more`;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} or ${shown[shown.length - 1]}`;
}

/** The reason in words. */
export function lotReasonText(
  reason: LotReason,
  names: { condition: (id: string) => string; stamp: (id: string) => string }
): string {
  switch (reason.kind) {
    case "not_recognised":
      return "Not found in your catalogue";
    case "several":
      return `May be ${oneOf(reason.stampIds.map(names.stamp))}`;
    case "unsure":
      return reason.doubt ? `Not read for sure: ${reason.doubt}` : "Not read for sure";
    case "condition":
      return `Wanted only as ${oneOf(reason.conditionIds.map(names.condition))}`;
    case "variant":
      return `Wanted only as ${oneOf(reason.stampIds.map(names.stamp))}`;
    case "not_collected":
      return "Not an area you have in your catalogue";
    case "second_copy":
      return "A second copy in this lot";
  }
}

// ── The same stamp again ─────────────────────────────────────────────────────────────────────────

/** A stamp of the lot as the counting reads it, in the order the photos and their stamps stand. */
export interface CountedEntry {
  id: string;
  photoId: string;
  stampId: string | null;
  postmark: Postmark;
  countedApart: boolean;
}

/** A cancelled one and an uncancelled one. */
const contradict = (a: Postmark, b: Postmark) => a !== b && a !== "unclear" && b !== "unclear";

/**
 * Which stamps are another photo's stamp seen again — a page and its close-up, a pile taken twice —
 * and of which. Two on **one** photo are two; on two photos they count once unless the collector says
 * otherwise. A cancelled one and an uncancelled one are never the same piece.
 */
export function seenAgain(entries: readonly CountedEntry[], tree: VariantTree): Map<string, string> {
  const counted: CountedEntry[] = [];
  const again = new Map<string, string>();
  const taken = new Map<string, Set<string>>();
  for (const entry of entries) {
    const here = taken.get(entry.photoId) ?? new Set<string>();
    taken.set(entry.photoId, here);
    const first =
      entry.stampId === null || entry.countedApart
        ? undefined
        : counted.find(
            (c) =>
              c.photoId !== entry.photoId &&
              c.stampId !== null &&
              !here.has(c.id) &&
              !contradict(c.postmark, entry.postmark) &&
              sameOrAbove(c.stampId, entry.stampId!, tree)
          );
    if (first) {
      here.add(first.id);
      again.set(entry.id, first.id);
    } else counted.push(entry);
  }
  return again;
}

/**
 * A goal asks for one copy, so the second of a stamp in the same lot is not wanted too. Takes the verdicts in
 * the lot's order and answers those that change.
 */
export function secondCopies(
  entries: readonly { id: string; stampId: string | null; verdict: StampVerdict }[]
): Map<string, StampVerdict> {
  const first = new Map<string, string>();
  const out = new Map<string, StampVerdict>();
  for (const { id, stampId, verdict } of entries) {
    if (stampId === null || (verdict.group !== "wanted" && verdict.group !== "better")) continue;
    const of = first.get(stampId);
    if (of === undefined) first.set(stampId, id);
    else out.set(id, { ...verdict, group: "no", reason: { kind: "second_copy", of } });
  }
  return out;
}

// ── The price ────────────────────────────────────────────────────────────────────────────────────

/** A figure from–to: one grade or one variant decides where in it the stamps are. */
export interface ValueRange {
  low: number;
  high: number;
}

export interface LotFigures {
  /** What the wanted and the better ones are worth; null where none of them has a value. */
  needed: ValueRange | null;
  /** What every stamp of the lot that was recognised is worth. */
  whole: ValueRange | null;
  /** The most the collector's own band would pay for the whole lot. */
  walkAway: ValueRange | null;
}

export const LOT_PRICE_VERDICTS = ["collection", "with_rest", "stretch", "too_dear", "unknown"] as const;
export type LotPriceVerdict = (typeof LOT_PRICE_VERDICTS)[number];

/**
 * Whether the price asked is worth it (the owner, 2027-01-02, chose both figures): covered by what the
 * collection needs, only with the rest used or sold, above the value but under the walk-away figure, or too
 * dear. The low end speaks first; `atBest` says the answer holds only at the upper end.
 */
export function judgePrice(asked: number, figures: LotFigures): { verdict: LotPriceVerdict; atBest: boolean } {
  const { needed, whole, walkAway } = figures;
  if (!whole) return { verdict: "unknown", atBest: false };
  for (const end of ["low", "high"] as const) {
    const atBest = end === "high";
    if (needed && asked <= needed[end]) return { verdict: "collection", atBest };
    if (asked <= whole[end]) return { verdict: "with_rest", atBest };
  }
  if (walkAway && asked <= walkAway.high) return { verdict: "stretch", atBest: asked > walkAway.low };
  return { verdict: "too_dear", atBest: false };
}

/** The verdict in one sentence. */
export function lotPriceText(verdict: LotPriceVerdict, atBest: boolean): string {
  const sentence: Record<LotPriceVerdict, string> = {
    collection: "Worth it for what you need alone",
    with_rest: "Worth it only if you use or sell the rest",
    stretch: "Above what the stamps are worth, still under your walk-away figure",
    too_dear: "Too dear",
    unknown: "No values to compare the price with",
  };
  return `${sentence[verdict]}${atBest ? ", if the stamps are the better grade or variant" : ""}.`;
}
