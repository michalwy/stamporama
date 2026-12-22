// Whose job is next in a shared queue (#3534; ADR-0097 decision 4). People take turns, not jobs: whoever
// has one job waiting is behind at most one job of each other person, however long the others' queues are.
//
// Pure on purpose: `shared-queue.ts` reads what is waiting and in hand, and this puts it in order.

/** A collection that has a job waiting. */
export interface Waiting {
  collectionId: string;
  /** Since when the first of its jobs waits. */
  since: Date;
  /** Somebody asked for the first of them and looks on, so it goes before what waits by itself. */
  asked: boolean;
}

/** A collection as the queue sees it: its owner, and how many of its jobs are in hand in all processes. */
export interface Hands {
  collectionId: string;
  person: string;
  inHand: number;
}

/** Whom this process has served, and when: a number that grows with each job it takes. Kept in memory, so
 * a restart costs somebody one turn. */
export type Served = ReadonlyMap<string, number>;

/**
 * The waiting collections, in the order in which their jobs should be taken:
 *
 * 1. what somebody asked for, before what waits by itself;
 * 2. the person with the fewest jobs of this queue in hand, and of those the one this process has served
 *    least recently;
 * 3. within a person, their collections by the same two rules;
 * 4. the job that has waited longest.
 *
 * A collection that `hands` does not name is gone, and so is its job.
 */
export function inTurn<W extends Waiting>(waiting: readonly W[], hands: readonly Hands[], served: Served): (W & Hands)[] {
  const byCollection = new Map(hands.map((row) => [row.collectionId, row]));
  const ofPerson = new Map<string, number>();
  for (const { person, inHand } of hands) ofPerson.set(person, (ofPerson.get(person) ?? 0) + inHand);
  const rank = (row: W & Hands) => [
    row.asked ? 0 : 1,
    ofPerson.get(row.person) ?? 0,
    served.get(row.person) ?? 0,
    row.inHand,
    served.get(row.collectionId) ?? 0,
    row.since.getTime(),
  ];
  return waiting
    .flatMap((row) => {
      const known = byCollection.get(row.collectionId);
      return known ? [{ ...row, ...known }] : [];
    })
    .map((row) => ({ row, rank: rank(row) }))
    .sort((a, b) => {
      const at = a.rank.findIndex((value, i) => value !== b.rank[i]);
      return at < 0 ? 0 : a.rank[at] - b.rank[at];
    })
    .map(({ row }) => row);
}
