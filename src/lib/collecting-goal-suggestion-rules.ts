import type { CertificateRequirement, LadderStep } from "./collecting-goal-certificate-rules";
import {
  bestCopy,
  compareCopies,
  judgeCopy,
  ranksAbove,
  type GoalCopy,
  type GoalStandard,
} from "./collecting-goal-judging-rules";
import { formatClassKey, sameFormatClass, type FormatId } from "./collecting-goal-format-rules";

// What the collecting goals make of the stock already held (#3127; ADR-0087 §9) — pure functions
// over the rules of #3124, for one position of one goal at a time. Nothing here is stored: a
// suggestion is derived on every read and is gone once the pair is recorded, the copy moved, or the
// held copy marked *keep this one*.

/** Where a copy in hand stands for a position. */
export type CopyPlace =
  /** Marked *In collection*: it fills the position. */
  | "collection"
  /** Held outside the collection — for sale, for trade or undecided. */
  | "stock"
  /** In the collection, and already the old side of an open replacement pair: on its way out. */
  | "being_replaced";

/** A copy in hand that answers a position of a goal. */
export interface PlacedCopy extends GoalCopy {
  itemId: string;
  itemNo: number;
  /** The copy's own stamp — a pair is recorded between two copies of one stamp (ADR-0070). */
  stampId: string;
  place: CopyPlace;
}

/** A copy in stock that should take the place of one in the collection. */
export interface ReplaceSuggestion<T extends PlacedCopy = PlacedCopy> {
  /** The copy in stock. */
  newCopy: T;
  /** The copy in the collection it is better than. */
  oldCopy: T;
  /** What makes it better: its tier, or — in the same tier — the certificate requirement the held
   *  one lacks. */
  by: "certificate" | "tier";
}

export interface PositionSuggestions<T extends PlacedCopy = PlacedCopy> {
  replace: ReplaceSuggestion<T>[];
  /** The position is held only outside the collection: the best such copy, to be moved there. */
  toCollection: T | null;
}

/** `a` before `b` when it stands better in the goal — the goal's one ranking (`ranksAbove`): the
 *  tier, then the certificate step within a tier (#3145), then the order given (the oldest first).
 *  The *keep this one* marker is not read: it does not make a copy better. Formats are not told
 *  apart here — any of them fills a position. */
function standsBefore(standard: GoalStandard, a: GoalCopy, b: GoalCopy): boolean {
  return ranksAbove(
    judgeCopy(standard, { ...a, keepThisOne: false }),
    judgeCopy(standard, { ...b, keepThisOne: false })
  );
}

/** The first of `copies` no other stands before. */
function bestOf<T extends GoalCopy>(standard: GoalStandard, copies: readonly T[]): T | null {
  let best: T | null = null;
  for (const copy of copies) {
    if (best === null || standsBefore(standard, copy, best)) best = copy;
  }
  return best;
}

/**
 * **What one position of a goal suggests about the stock.**
 *
 * - **Replace**: per format — per format row, where the goal has rows (#3173) — the best copy in
 *   the collection is compared with the copies of the **same stamp** and the same format (row) held
 *   outside it; when one ranks above it, the best of those
 *   is suggested as its replacement. Never against a copy marked *keep this one*, never a copy with
 *   a candidate set or a condition off the goal's list, and never when the swap would stand worse
 *   or uncomparable in another goal the old copy serves (`othersOf`).
 * - **To collection**: nothing in the collection fills the position (and nothing is on its way
 *   out of it), while a copy that would count is held outside — the best of those, whatever its
 *   format.
 *
 * `copies` in the order ties are broken in (the oldest first).
 */
export function positionSuggestions<T extends PlacedCopy>(input: {
  standard: GoalStandard;
  copies: readonly T[];
  /** The standards of the **other** goals in which a copy answers a position — asked of the copy
   *  in the collection, the one a swap would take out. */
  othersOf?: (oldCopy: T) => readonly GoalStandard[];
}): PositionSuggestions<T> {
  const { standard } = input;
  const held = input.copies.filter((c) => c.place === "collection");
  const counts = (copy: T) => !copy.candidateSet && judgeCopy(standard, { ...copy, keepThisOne: false }).counts;
  const stock = input.copies.filter((c) => c.place === "stock" && counts(c));

  // A kept copy fills the position whatever its condition; otherwise only one on the list does.
  const filled = held.some((c) => judgeCopy(standard, c).counts);
  if (!filled) {
    const leaving = input.copies.some((c) => c.place === "being_replaced");
    return { replace: [], toCollection: leaving ? null : bestOf(standard, stock) };
  }

  const replace: ReplaceSuggestion<T>[] = [];
  const formats = standard.formats ?? null;
  const classes = new Map<string, FormatId>();
  for (const c of stock) {
    const key = formatClassKey(formats, c.formatId);
    if (key !== undefined && !classes.has(key)) classes.set(key, c.formatId);
  }
  for (const formatId of classes.values()) {
    const { best } = bestCopy(standard, held, formatId);
    if (!best || best.keepThisOne) continue;
    const better = stock.filter(
      (c) =>
        sameFormatClass(formats, c.formatId, formatId) &&
        c.stampId === best.stampId &&
        compareCopies(standard, c, best).result === "better"
    );
    const candidate = bestOf(standard, better);
    if (!candidate) continue;
    const worsens = (input.othersOf?.(best) ?? []).some((other) => {
      const result = compareCopies(other, candidate, best).result;
      return result === "worse" || result === "not_comparable";
    });
    if (worsens) continue;
    const comparison = compareCopies(standard, candidate, best);
    replace.push({
      newCopy: candidate,
      oldCopy: best,
      by: comparison.result === "better" ? comparison.by : "tier",
    });
  }
  return { replace, toCollection: null };
}

/**
 * **The copies a goal ranks best among several of one stamp** — the hint on a stack of duplicates
 * (#3127). Those no other copy stands before, **only when some copy stands below them**: where the
 * goal tells none apart (no preset, the same tier, the same certificate standing) it has nothing to
 * say and the answer is empty. Copies with a candidate set or a condition off the goal's list are
 * not ranked.
 */
export function rankedBest<T extends GoalCopy>(standard: GoalStandard, copies: readonly T[]): T[] {
  const ranked = copies.filter(
    (c) => !c.candidateSet && !judgeCopy(standard, { ...c, keepThisOne: false }).offList
  );
  const top = ranked.filter((c) => !ranked.some((other) => standsBefore(standard, other, c)));
  return top.length < ranked.length ? top : [];
}

/** What *To certify* says of one copy in the collection. */
export type CertifyReading =
  /** Nothing to do: no ladder, under every threshold, the requirement met, or *keep this one*. */
  | { kind: "none" }
  /** The copy's value reaches `step` and its certificate — if any — does not meet it. */
  | { kind: "to_certify"; step: LadderStep; acceptedStatusIds: string[] }
  /** The stamp has no catalogue value in the copy's condition: the requirement cannot be checked. */
  | { kind: "not_checked" };

/**
 * **Whether a copy in the collection belongs on *To certify*** in a goal: its value reaches a step
 * of the goal's ladder and its certificate does not meet it — a status of a higher step does, one
 * off the ladder does not. A copy marked *keep this one* is never listed, and one with no price is
 * *not checked*, counted apart.
 */
export function certifyReading(standard: GoalStandard, copy: GoalCopy): CertifyReading {
  if (copy.keepThisOne) return { kind: "none" };
  const requirement: CertificateRequirement = judgeCopy(standard, copy).certificate;
  if (requirement.kind === "not_checked") return { kind: "not_checked" };
  if (requirement.kind === "required" && !requirement.met) {
    return {
      kind: "to_certify",
      step: requirement.step,
      acceptedStatusIds: requirement.acceptedStatusIds,
    };
  }
  return { kind: "none" };
}
