import "server-only";
import { prisma } from "./db";
import type { CertStepRow } from "./collecting-goal-certificate-rules";
import {
  getGoalMarks,
  getGoalsCoveringStamps,
  getGoalThresholdReadings,
  thresholdKey,
  type StampGoalMark,
} from "./collecting-goal-reads";

// What the collecting goals say about a stamp on the phone (#3129, ADR-0072) — the reads. **The
// desk's own, nothing of the phone's**: a status is the goal mark's (`getGoalMarks`, #3128), the
// value a threshold is compared with is the reader behind the *Set condition* field
// (`getGoalThresholdReadings`, #3124; older-edition fallback #3207). The words are pure, in `phone-goal-view.ts`.

/** A goal's ladder and the stamp's value per priced condition — the certificate rule before buying. */
export interface PhoneGoalRule {
  goalId: string;
  ladder: CertStepRow[];
  /** `edition`: the older edition a value was read on (#3207); absent on the latest. */
  values: { conditionId: string; value: number; edition?: number }[];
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

/** What {@link getStampGoalSayings} answers for one stamp. */
export interface StampGoalSaying {
  /** The desk's goal marks for the stamp, in the goals' own order. */
  marks: StampGoalMark[];
  /** One per goal in {@link marks} that has a ladder. */
  rules: PhoneGoalRule[];
}

/**
 * **The goals' say about each of the stamps asked, with the certificate rule's values** — batched:
 * the desk's marks for all of them, and, for each goal with a certificate ladder, what each stamp
 * is worth in every condition that has a price — a single without a certificate, in the
 * collection's base currency, the value the ladder is compared with. A stamp no active goal has a
 * position for is absent; with no goal the answer is empty and costs one query.
 *
 * Read by the phone's stamp screen (one stamp) and by the search endpoint the browser extension
 * reads (#3131; a page of hits).
 */
export async function getStampGoalSayings(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[]
): Promise<{ baseCurrency: string; byStamp: Record<string, StampGoalSaying> }> {
  if (stampIds.length === 0) return { baseCurrency: "", byStamp: {} };
  const { baseCurrency, byStamp } = await getGoalMarks(ownerId, collectionId, stampIds);
  const covered = Object.keys(byStamp).filter((id) => byStamp[id].length > 0);
  if (covered.length === 0) return { baseCurrency, byStamp: {} };

  const { goals } = await getGoalsCoveringStamps(ownerId, collectionId, covered);
  const ladders = new Map(
    goals.filter((g) => g.standard.ladder.length > 0).map((g) => [g.id, g.standard.ladder])
  );
  const asked = covered.filter((id) => byStamp[id].some((m) => ladders.has(m.goalId)));

  const valuesByStamp = new Map<string, { conditionId: string; value: number; edition?: number }[]>();
  if (asked.length > 0) {
    // Every condition a copy can be in, in the dictionary's order; a price column only is no copy's.
    const conditions = await prisma.stampCondition.findMany({
      where: { collectionId, priceOnly: false },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true },
    });
    const { values: priced, olderEditions } = await getGoalThresholdReadings(
      ownerId,
      collectionId,
      asked.flatMap((stampId) => conditions.map((c) => ({ stampId, conditionId: c.id })))
    );
    for (const stampId of asked) {
      valuesByStamp.set(
        stampId,
        conditions.flatMap((c) => {
          const key = thresholdKey(stampId, c.id);
          const value = priced.get(key);
          if (value === null || value === undefined) return [];
          const edition = olderEditions.get(key);
          return [edition === undefined ? { conditionId: c.id, value } : { conditionId: c.id, value, edition }];
        })
      );
    }
  }

  const out: Record<string, StampGoalSaying> = {};
  for (const stampId of covered) {
    const marks = byStamp[stampId];
    out[stampId] = {
      marks,
      // One rule per goal, however many format rows it has marks in (#3173).
      rules: [...new Set(marks.map((mark) => mark.goalId))].flatMap((goalId) => {
        const ladder = ladders.get(goalId);
        return ladder ? [{ goalId, ladder: [...ladder], values: valuesByStamp.get(stampId) ?? [] }] : [];
      }),
    };
  }
  return { baseCurrency, byStamp: out };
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
