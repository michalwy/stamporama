import "server-only";
import { prisma } from "./db";
import type { CertStepRow } from "./collecting-goal-certificate-rules";
import {
  getGoalMarks,
  getGoalsCoveringStamps,
  getGoalThresholdValues,
  thresholdKey,
  type StampGoalMark,
} from "./collecting-goal-reads";

// What the collecting goals say about a stamp on the phone (#3129, ADR-0072) — the reads. **The
// desk's own, nothing of the phone's**: a status is the goal mark's (`getGoalMarks`, #3128), the
// value a threshold is compared with is the reader behind the *Set condition* field
// (`getGoalThresholdValues`, #3124). The words are pure, in `phone-goal-view.ts`.

/** A goal's ladder and the stamp's value per priced condition — the certificate rule before buying. */
export interface PhoneGoalRule {
  goalId: string;
  ladder: CertStepRow[];
  values: { conditionId: string; value: number }[];
}

export interface PhoneStampGoals {
  baseCurrency: string;
  /** The desk's goal marks for the stamp, in the goals' own order. */
  marks: StampGoalMark[];
  /** One per goal in {@link marks} that has a ladder. */
  rules: PhoneGoalRule[];
}

/**
 * **The goals' say about each of the stamps on a phone page** — the search's hits, a browsed
 * issue's stamps — in one batched read. A stamp no active goal has a position for is absent; with
 * no goal the answer is empty and costs one query.
 */
export async function getPhoneGoalMarks(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[]
): Promise<Record<string, StampGoalMark[]>> {
  if (stampIds.length === 0) return {};
  return (await getGoalMarks(ownerId, collectionId, stampIds)).byStamp;
}

/**
 * **The phone stamp screen's goals**: the desk's marks for the stamp and, for each goal with a
 * certificate ladder, what the stamp is worth in every condition that has a price — a single
 * without a certificate, in the collection's base currency, the value the ladder is compared with.
 * Null when no active goal has a position for the stamp: the screen then has no goals section.
 */
export async function getPhoneStampGoals(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<PhoneStampGoals | null> {
  const { baseCurrency, byStamp } = await getGoalMarks(ownerId, collectionId, [stampId]);
  const marks = byStamp[stampId] ?? [];
  if (marks.length === 0) return null;

  const { goals } = await getGoalsCoveringStamps(ownerId, collectionId, [stampId]);
  const marked = new Set(marks.map((m) => m.goalId));
  const withLadder = goals.filter((g) => marked.has(g.id) && g.standard.ladder.length > 0);
  if (withLadder.length === 0) return { baseCurrency, marks, rules: [] };

  // Every condition a copy can be in, in the dictionary's order; a price column only is no copy's.
  const conditions = await prisma.stampCondition.findMany({
    where: { collectionId, priceOnly: false },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true },
  });
  const priced = await getGoalThresholdValues(
    ownerId,
    collectionId,
    conditions.map((c) => ({ stampId, conditionId: c.id }))
  );
  const values = conditions.flatMap((c) => {
    const value = priced.get(thresholdKey(stampId, c.id));
    return value === null || value === undefined ? [] : [{ conditionId: c.id, value }];
  });
  return {
    baseCurrency,
    marks,
    rules: withLadder.map((goal) => ({ goalId: goal.id, ladder: [...goal.standard.ladder], values })),
  };
}
