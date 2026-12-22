// Whose job is next in a shared queue (#3534; ADR-0097 decision 4). People take turns, not jobs: whoever
// has one job waiting is behind at most one job of each other person, however long the others' queues are.
// And how much of what waits could start at once, if there were a process for it (#3540, decision 10).
//
// Pure on purpose: `shared-queue.ts` reads what is waiting and in hand, and this puts it in order and
// counts it.

/** Jobs of one collection that could start now, if there is room for them. */
export interface Waiting {
  collectionId: string;
  /** Somebody asked for them and looks on, so they go before what waits by itself. A collection has a row
   * for these and one for the others. */
  asked: boolean;
  /** How many there are. */
  jobs: number;
  /** Since when the first of them could start: it was queued then, or became due. */
  since: Date;
}

/** What several groups of jobs come to, for a queue whose query cannot add them up itself. */
export function together(groups: readonly Waiting[]): Waiting[] {
  const rows = new Map<string, Waiting>();
  for (const group of groups) {
    const key = `${group.collectionId}/${group.asked}`;
    const row = rows.get(key);
    if (!row) rows.set(key, { ...group });
    else {
      row.jobs += group.jobs;
      if (group.since < row.since) row.since = group.since;
    }
  }
  return [...rows.values()];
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

/** How many jobs at a time; `asked` are more, only for what somebody asked for and looks on. */
export interface Places {
  any: number;
  asked?: number;
}

export interface Lane extends Places {
  /** Whose jobs share it: a collection's, unless it says the installation's. */
  of?: "installation";
}

/** How many jobs there are places for, of those somebody asked for or of the others. */
export const most = (places: Places, asked: boolean) => places.any + (asked ? (places.asked ?? 0) : 0);

/** A queue at one moment, in all processes together. */
export interface QueueLoad {
  /** Jobs another process could start now. Whatever would find its lane full is not among them. */
  waiting: number;
  /** Since when the first of them could start; null when there is none. */
  since: Date | null;
  /** Jobs that are being done. */
  inHand: number;
}

/**
 * What another process could take of the waiting jobs, by the rules by which it would take them: those
 * somebody asked for first, and no more of a lane than there is room for.
 */
export function loadOf(waiting: readonly Waiting[], hands: readonly Hands[], lane: Lane): QueueLoad {
  const laneOf = (collectionId: string) => (lane.of === "installation" ? "" : collectionId);
  const known = new Set(hands.map((row) => row.collectionId));
  const inLane = new Map<string, number>();
  let inHand = 0;
  for (const row of hands) {
    const key = laneOf(row.collectionId);
    inLane.set(key, (inLane.get(key) ?? 0) + row.inHand);
    inHand += row.inHand;
  }
  const load: QueueLoad = { waiting: 0, since: null, inHand };
  for (const asked of [true, false]) {
    // Seen before any of this kind is added: the first to start may be any of them.
    const before = new Map(inLane);
    for (const row of waiting) {
      const key = laneOf(row.collectionId);
      if (row.asked !== asked || !known.has(row.collectionId) || before.get(key)! >= most(lane, asked)) continue;
      if (!load.since || row.since < load.since) load.since = row.since;
      const starts = Math.min(row.jobs, Math.max(0, most(lane, asked) - inLane.get(key)!));
      inLane.set(key, inLane.get(key)! + starts);
      load.waiting += starts;
    }
  }
  return load;
}
