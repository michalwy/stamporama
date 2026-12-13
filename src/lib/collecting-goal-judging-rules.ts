// How a copy is judged in a collecting goal (#3124; ADR-0087 §7, §9) — the pure rules. No Prisma,
// no I/O.
//
// **Two steps, in this order.** First the certificate requirement, at the catalogue value of the
// stamp in the copy's own condition (`collecting-goal-certificate-rules.ts`); then the condition
// tier on the goal's preset (`condition-preset-rules.ts`). A copy that meets the requirement always
// beats one that does not, and within each of the two groups the tier decides.
//
// Everything here is derived from the copy as it stands and the goal as it stands: nothing is
// stored, so an edit to a preset, a ladder or a copy changes the answer at once.

import {
  certificateRequirement,
  type CertStepRow,
  type CertificateRequirement,
} from "./collecting-goal-certificate-rules";
import { conditionTier, isGoodEnough, type PresetRanking } from "./condition-preset-rules";

/** The standard a goal holds a copy to. */
export interface GoalStandard {
  /** The goal's condition priorities; null is *collected, no condition preference*. */
  preset: PresetRanking | null;
  /** The goal's certificate ladder; empty asks for nothing. */
  ladder: readonly CertStepRow[];
}

/** What the judging reads off one copy. */
export interface GoalCopy {
  /** Null only for a piece, which the counted copies leave out (`NOT_PIECE`). */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** ADR-0020: null is a single, and it is a format like any other here. */
  formatId: string | null;
  /** The copy's *keep this one* marker (`Item.keepThisOne`). */
  keepThisOne: boolean;
  /**
   * What a threshold is compared with: the catalogue value of the copy's stamp in the copy's
   * condition, without a certificate, as a single, in the collection's base currency — or null when
   * the stamp has no such value.
   */
  value: number | null;
  /** The copy is an undecided one of several stamps (#1651, an in-tree candidate set). It is counted
   *  as Completeness counts it, and it is never compared. */
  candidateSet?: boolean;
}

/** How one copy stands in a goal. */
export type CopyStanding = "fine" | "below_line" | "without_certificate";

/** What a position of a goal reads. */
export type PositionStatus = "missing" | CopyStanding;

export const POSITION_STATUSES: readonly PositionStatus[] = [
  "missing",
  "without_certificate",
  "below_line",
  "fine",
] as const;

export const POSITION_STATUS_LABEL: Record<PositionStatus, string> = {
  missing: "Missing",
  without_certificate: "Without the required certificate",
  below_line: "Below the line",
  fine: "Fine",
};

/** One copy judged against a goal's standard. */
export interface CopyJudgement {
  /**
   * Whether the copy fills its position in this goal. A copy whose condition the goal's preset does
   * not list does not — the goal says nothing about that condition, so the position reads as if the
   * copy were not there — unless the copy is marked *keep this one*.
   */
  counts: boolean;
  /** The goal has a preset and the copy's condition is not on it. */
  offList: boolean;
  /** The condition's tier on the preset, 0 the highest; null off the list or with no preset. */
  tier: number | null;
  /** The condition is on the list, below the *good enough* line. */
  belowLine: boolean;
  /** What the ladder asks of this copy, and whether it answers. */
  certificate: CertificateRequirement;
  /** A certificate is required and the copy does not have one that meets it. *Not checked* is not
   *  this: an unknown value is stated, never counted against the copy. */
  lacksCertificate: boolean;
  /** The copy is marked *keep this one*: it reads *fine*, gets no replacement proposal and no
   *  *To certify* entry — in every goal. */
  kept: boolean;
  /** How the copy stands, or null when it does not count. */
  standing: CopyStanding | null;
}

/**
 * Judge one copy: the certificate step first, then the tier.
 *
 * - *without the required certificate* — a certificate is required at the copy's value and the copy
 *   has none that meets it. It still counts; it loses to every copy that meets the requirement.
 * - *below the line* — the requirement is met (or there is none, or it could not be checked) and
 *   the condition is below the preset's *good enough* line: held, looking for better.
 * - *fine* — otherwise; and always for a copy marked *keep this one*.
 */
export function judgeCopy(standard: GoalStandard, copy: GoalCopy): CopyJudgement {
  const { preset } = standard;
  const certificate = certificateRequirement(
    standard.ladder,
    copy.value,
    copy.certificateStatusId
  );
  const lacksCertificate = certificate.kind === "required" && !certificate.met;
  const conditionId = copy.conditionId;
  const tier = preset !== null && conditionId !== null ? conditionTier(preset, conditionId) : null;
  const offList = preset !== null && tier === null;
  const belowLine =
    preset !== null && conditionId !== null && isGoodEnough(preset, conditionId) === false;
  const kept = copy.keepThisOne;
  const counts = kept || !offList;

  let standing: CopyStanding | null = null;
  if (counts) {
    if (kept) standing = "fine";
    else if (lacksCertificate) standing = "without_certificate";
    else if (belowLine) standing = "below_line";
    else standing = "fine";
  }
  return { counts, offList, tier, belowLine, certificate, lacksCertificate, kept, standing };
}

const STATUS_ORDER: Record<PositionStatus, number> = {
  missing: 0,
  without_certificate: 1,
  below_line: 2,
  fine: 3,
};

/**
 * What a position reads from the copies held for it: the standing of the **best** of them.
 *
 * *Missing* when none counts. Because a copy that meets the certificate requirement beats one that
 * does not, one copy below the line with the requirement met reads *below the line* even beside a
 * top-tier copy without its certificate — and the standings are ordered so that the best copy's is
 * simply the highest: *fine*, *below the line*, *without the required certificate*.
 *
 * The copies of every format are read together: a position is a stamp, and a stamp held as a block
 * is held. Which copy is *better* is a different question, and that one is asked within a format
 * ({@link compareCopies}).
 */
export function positionStatus(judgements: readonly CopyJudgement[]): PositionStatus {
  let best: PositionStatus = "missing";
  for (const judgement of judgements) {
    if (judgement.standing && STATUS_ORDER[judgement.standing] > STATUS_ORDER[best]) {
      best = judgement.standing;
    }
  }
  return best;
}

/** How one copy stands against another in a goal. */
export type CopyComparison =
  /** `by` is the step that decided: the certificate requirement, or the tier. */
  | { result: "better" | "worse"; by: "certificate" | "tier" }
  /** Of equal standing: the same group and the same tier (or the goal has no preset). */
  | { result: "same" }
  /** Not compared: different formats, a copy with a candidate set, or a condition off the list. */
  | { result: "not_comparable"; reason: "format" | "candidate_set" | "off_list" };

/**
 * How copy `a` stands against copy `b` in a goal.
 *
 * 1. Copies of **different formats are not compared** — a block is neither a better nor a worse
 *    single — and neither is a copy with a candidate set.
 * 2. With a preset, a copy whose condition is **off the list** is not compared.
 * 3. **The certificate step**: a copy that meets the requirement (or has none to meet, or whose
 *    requirement could not be checked) beats one that lacks a required certificate — whatever their
 *    tiers.
 * 4. **The tier**: within the same group the higher tier is better and the same tier is *same*. A
 *    stronger certificate at the same tier is still *same* — a remark for the screen, not a reason
 *    to replace. With no preset there is no tier, so two copies of one group are *same*.
 *
 * The *keep this one* marker is not read here — it does not make a copy better; see
 * {@link worthReplacing}.
 */
export function compareCopies(standard: GoalStandard, a: GoalCopy, b: GoalCopy): CopyComparison {
  if (a.formatId !== b.formatId) return { result: "not_comparable", reason: "format" };
  if (a.candidateSet || b.candidateSet) return { result: "not_comparable", reason: "candidate_set" };
  const judgedA = judgeCopy(standard, { ...a, keepThisOne: false });
  const judgedB = judgeCopy(standard, { ...b, keepThisOne: false });
  if (judgedA.offList || judgedB.offList) return { result: "not_comparable", reason: "off_list" };
  if (judgedA.lacksCertificate !== judgedB.lacksCertificate) {
    return { result: judgedA.lacksCertificate ? "worse" : "better", by: "certificate" };
  }
  if (judgedA.tier === null || judgedB.tier === null || judgedA.tier === judgedB.tier) {
    return { result: "same" };
  }
  return { result: judgedA.tier < judgedB.tier ? "better" : "worse", by: "tier" };
}

/**
 * Whether replacing the held copy with the incoming one is worth proposing: the incoming copy is
 * better, and the held one is not marked *keep this one*.
 */
export function worthReplacing(standard: GoalStandard, incoming: GoalCopy, held: GoalCopy): boolean {
  return !held.keepThisOne && compareCopies(standard, incoming, held).result === "better";
}

/**
 * The best of the copies of one format, and those of that format that could not be compared — off
 * the list, or with a candidate set — which a screen names rather than ranks.
 *
 * Among copies of equal standing the **first given** stays, so the caller's order (the oldest first,
 * say) is the tie-break and the answer does not move between two reads.
 */
export function bestCopy<T extends GoalCopy>(
  standard: GoalStandard,
  copies: readonly T[],
  formatId: string | null
): { best: T | null; notCompared: T[] } {
  let best: T | null = null;
  const notCompared: T[] = [];
  for (const copy of copies) {
    if (copy.formatId !== formatId) continue;
    if (copy.candidateSet || judgeCopy(standard, copy).offList) {
      notCompared.push(copy);
      continue;
    }
    if (best === null || compareCopies(standard, copy, best).result === "better") best = copy;
  }
  return { best, notCompared };
}
