import "server-only";
import { getGoalMarks, type StampGoalMark } from "./collecting-goal-reads";
import { getStampGoalSayings, type GoalRule } from "./goals/stamp-goal-sayings";

// What the collecting goals say about a stamp on the phone (#3129, ADR-0072) — the phone's shapes of
// the desk's own reads. The general read is `goals/stamp-goal-sayings.ts` and the words
// `goals/stamp-goal-words.ts` (#3318); the row chip's words are `phone-goal-view.ts`.

export interface PhoneStampGoals {
  baseCurrency: string;
  /** The desk's goal marks for the stamp, in the goals' own order. */
  marks: StampGoalMark[];
  /** One per goal in {@link marks} that has a ladder. */
  rules: GoalRule[];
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
 * **The phone stamp screen's goals**: {@link getStampGoalSayings} for the one stamp. Null when no
 * active goal has a position for the stamp: the screen then has no goals section.
 */
export async function getPhoneStampGoals(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<PhoneStampGoals | null> {
  const { baseCurrency, byStamp } = await getStampGoalSayings(ownerId, collectionId, [stampId]);
  const one = byStamp[stampId];
  return one ? { baseCurrency, marks: one.marks, rules: one.rules } : null;
}
