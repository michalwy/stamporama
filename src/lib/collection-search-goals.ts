import "server-only";
import { collectionDb } from "./db-handles";
import type { PositionStatus } from "./collecting-goal-judging-rules";
import type { CollectionSearchResult, CollectionSearchStamp } from "./collection-search";
import { generatedAmount, roundAmount } from "./decimal-input";
import { formatItemNo } from "./item-number";
import { getStampGoalSayings } from "./goals/stamp-goal-sayings";
import { stampGoalSections } from "./goals/stamp-goal-words";

// What the collecting goals say about the stamps a search found (#3131) — carried by the search
// endpoint the browser extension's **Find in Stamporama** window reads, so the window can lead with
// the stamps a goal is still looking for.
//
// **Nothing is decided here, and nothing in the extension.** The statuses are the desk's goal marks
// (`getGoalMarks`, #3128) and the certificate rule is read at the goal's own values (#3124) —
// one batched read for the page of hits — and the sentences are the phone stamp screen's
// (`stampGoalSections`, #3129), written here on the instance. The extension draws what it is sent:
// an extension older than this field ignores it, and one newer than an instance without it shows
// no goal rows.

/** One goal's say about a found stamp, in words — ids are dropped at the boundary. */
export interface CollectionSearchGoal {
  goalName: string;
  /** *missing*, *below_line*, *without_certificate* or *fine* — the window lists the first three. */
  status: PositionStatus;
  /** The status in words: *Missing*, *Held, looking for better*, … */
  headline: string;
  /** What is held and what would be better: `You hold U, #123.`, `Better would be: MNH, MH.` */
  lines: string[];
  /** The goal's certificate requirement at the stamp's value, a line per condition that has a
   *  price; empty when the goal asks for none. */
  certificate: string[];
}

/** The search's answer as the endpoint sends it: every stamp with what the goals say of it —
 *  an empty list when no goal covers the stamp. */
export type CollectionSearchAnswer = Omit<CollectionSearchResult, "stamps"> & {
  stamps: (CollectionSearchStamp & { goals: CollectionSearchGoal[] })[];
};

/**
 * The goals' say for each of the stamps given, by stamp id. A stamp no active goal has a position
 * for is absent; with no goal the map is empty after one query, and the dictionaries are not read.
 */
export async function loadSearchStampGoals(
  ownerId: string,
  collectionId: string,
  stampIds: readonly string[]
): Promise<Map<string, CollectionSearchGoal[]>> {
  const out = new Map<string, CollectionSearchGoal[]>();
  const { baseCurrency, byStamp } = await getStampGoalSayings(ownerId, collectionId, stampIds);
  const covered = Object.keys(byStamp);
  if (covered.length === 0) return out;

  const [conditions, statuses] = await Promise.all([
    collectionDb(collectionId).stampCondition.findMany({ where: { collectionId }, select: { id: true, name: true, abbreviation: true } }),
    collectionDb(collectionId).certificateStatus.findMany({ where: { collectionId }, select: { id: true, name: true } }),
  ]);
  const conditionById = new Map(conditions.map((c) => [c.id, c.abbreviation || c.name]));
  const statusById = new Map(statuses.map((s) => [s.id, s.name]));
  const names = {
    condition: (id: string) => conditionById.get(id) ?? "—",
    certificateStatus: (id: string) => statusById.get(id) ?? "—",
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${baseCurrency}`,
    itemNo: formatItemNo,
  };
  for (const stampId of covered) {
    const { marks, rules } = byStamp[stampId];
    out.set(
      stampId,
      stampGoalSections(marks, rules, names).map((section) => ({
        // A goal collecting by format speaks once per row (#3173); the row rides on the name, so an
        // extension that knows no rows still tells them apart.
        goalName: section.rowName ? `${section.goalName} · ${section.rowName}` : section.goalName,
        status: section.status,
        headline: section.headline,
        lines: section.lines,
        certificate: section.certificateLines,
      }))
    );
  }
  return out;
}
