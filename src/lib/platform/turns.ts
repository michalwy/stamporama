// Whose job is next in a shared queue (#3534; ADR-0097 decision 4). People take turns, not jobs: whoever
// has one job waiting is behind at most one job of each other person, however long the others' queues are.
// And how much of what waits could start at once, if there were a process for it (#3540, decision 10).
//
// Pure on purpose: `shared-queue.ts` reads what is waiting and in hand, and this puts it in order and
// counts it.
//
// Before whose job it is comes who waits for it (#3623; ADR-0100): a job of a higher class goes first, in
// everybody's queues, and one that higher classes have held back for long is raised.

import { JOB_CLASSES, isOverdue, type JobClass } from "./job-classes";

/** Jobs of one collection that could start now, if there is room for them. */
export interface Waiting {
  collectionId: string;
  /** Who waits for them. A collection has a row for each class it has jobs of. */
  class: JobClass;
  /** How many there are. */
  jobs: number;
  /** Since when the first of them could start: it was queued then, or became due. */
  since: Date;
}

/** What several groups of jobs come to, for a queue whose query cannot add them up itself. */
export function together(groups: readonly Waiting[]): Waiting[] {
  const rows = new Map<string, Waiting>();
  for (const group of groups) {
    const key = `${group.collectionId}/${group.class}`;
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

/** What this process remembers of the jobs it raised, in memory as `Served` is. */
export interface Raising {
  /** The last job it took was one, so the next is an ordinary one: raised jobs share the places with what
   * somebody waits for at the screen, and never take them all in a row. */
  justDid: boolean;
  /** When it last raised one of each class, by the numbers of `Served`. */
  last: ReadonlyMap<JobClass, number>;
}

/** Nothing raised yet, as when a process starts. */
export const NOTHING_RAISED: Raising = { justDid: false, last: new Map() };

/** Waiting jobs of a collection that is still there. */
export type InLine<W extends Waiting = Waiting> = W &
  Hands & {
    /** They have waited for longer than they should have to. */
    overdue: boolean;
    /** And now go before higher classes that wait as well. */
    raised: boolean;
  };

const rankOf = (jobClass: JobClass) => JOB_CLASSES.indexOf(jobClass);

/**
 * The waiting collections, in the order in which their jobs should be taken:
 *
 * 1. the highest class; but every other time a class whose jobs a higher one has held back for too long,
 *    and of several such classes the one this process has raised least recently;
 * 2. the person with the fewest jobs of this queue in hand, and of those the one this process has served
 *    least recently;
 * 3. within a person, their collections by the same two rules;
 * 4. the job that has waited longest.
 *
 * A collection that `hands` does not name is gone, and so is its job.
 */
export function inTurn<W extends Waiting>(
  waiting: readonly W[],
  hands: readonly Hands[],
  served: Served,
  raising: Raising,
  now: Date
): InLine<W>[] {
  const byCollection = new Map(hands.map((row) => [row.collectionId, row]));
  const ofPerson = new Map<string, number>();
  for (const { person, inHand } of hands) ofPerson.set(person, (ofPerson.get(person) ?? 0) + inHand);
  const here = waiting.flatMap((row) => {
    const known = byCollection.get(row.collectionId);
    return known ? [{ ...row, ...known }] : [];
  });
  const highest = Math.min(...here.map((row) => rankOf(row.class)));
  const rank = (row: InLine<W>) => [
    row.raised ? 0 : 1,
    row.raised ? (raising.last.get(row.class) ?? 0) : 0,
    rankOf(row.class),
    ofPerson.get(row.person) ?? 0,
    served.get(row.person) ?? 0,
    row.inHand,
    served.get(row.collectionId) ?? 0,
    row.since.getTime(),
  ];
  return here
    .map((row) => {
      const overdue = isOverdue(row.class, row.since, now);
      return { ...row, overdue, raised: overdue && !raising.justDid && rankOf(row.class) > highest };
    })
    .map((row) => ({ row, rank: rank(row) }))
    .sort((a, b) => {
      const at = a.rank.findIndex((value, i) => value !== b.rank[i]);
      return at < 0 ? 0 : a.rank[at] - b.rank[at];
    })
    .map(({ row }) => row);
}

/** How many jobs at a time; `interactive` are more, kept for what somebody waits for at the screen. */
export interface Places {
  any: number;
  interactive?: number;
}

export interface Lane extends Places {
  /** Whose jobs share it: a collection's, unless it says the installation's. */
  of?: "installation";
}

/** Jobs in the places of a process or a lane, and how many of them nobody waits for at the screen. */
export interface Taken {
  all: number;
  low: number;
}

/** How many jobs there are places for, of a class. */
export const most = (places: Places, jobClass: JobClass) =>
  places.any + (jobClass === "interactive" ? (places.interactive ?? 0) : 0);

/**
 * Is there a place for one more job? The kept ones are for `interactive` jobs, but one that is overdue
 * may have one while such jobs fill the others: with a stream of them no other place would ever come free. The low ones
 * never have more than `any` between them, so as many as are kept are never far from the next press.
 */
export function hasRoom(places: Places, taken: Taken, job: { class: JobClass; overdue: boolean }): boolean {
  if (job.class === "interactive") return taken.all < most(places, "interactive");
  return taken.low < places.any && taken.all < most(places, job.overdue ? "interactive" : job.class);
}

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
 * What another process could take of the waiting jobs, by the rules by which it would take them: the
 * highest class first, and no more of a lane than there is room for. That an overdue job may have a kept
 * place is left out: it is one job, and only while the lane is full of others.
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
  for (const jobClass of JOB_CLASSES) {
    // Seen before any of this class is added: the first to start may be any of them.
    const before = new Map(inLane);
    for (const row of waiting) {
      const key = laneOf(row.collectionId);
      if (row.class !== jobClass || !known.has(row.collectionId) || before.get(key)! >= most(lane, jobClass)) continue;
      if (!load.since || row.since < load.since) load.since = row.since;
      const starts = Math.min(row.jobs, Math.max(0, most(lane, jobClass) - inLane.get(key)!));
      inLane.set(key, inLane.get(key)! + starts);
      load.waiting += starts;
    }
  }
  return load;
}

// ── Who stands in the queue ──

/** A job that stands in a queue, as the picture of what runs and comes next has it (#3636; `jobs-now.ts`).
 * Nothing in it says which job it is, or whose. */
export interface StandingJob {
  class: JobClass;
  /** When it was asked for. */
  queuedAt: Date;
  /** Which attempt its next run is, from 1. */
  attempt: number;
}

/** One that cannot start now: put off after an attempt until a time, or on hold while it waits for something
 * else, which has no time. */
export interface PutOffJob extends StandingJob {
  until: Date | null;
}

/** A queue job by job: the first of each kind, and how many there are. */
export interface QueueLine {
  /** Jobs that could start as soon as a process has a place for them. */
  waiting: number;
  /** The first of them, in the order in which they are taken. */
  next: StandingJob[];
  later: number;
  putOff: PutOffJob[];
}

/** A waiting job, with what decides its turn. */
export interface InQueue extends StandingJob {
  collectionId: string;
  /** Since when it could start. */
  since: Date;
}

/**
 * The first `atMost` jobs in the order in which they will be taken if nothing new comes: `inTurn`, asked
 * again after each. `jobs` are in their collection's own order within a class. What a process remembers of
 * those it has served is its own, so this begins with nothing, and it takes every place as free again once a
 * job has been taken: with full lanes, or several processes, the real order can differ by a turn.
 */
export function firstInLine<J extends InQueue>(jobs: readonly J[], hands: readonly Hands[], atMost: number, now: Date): J[] {
  const groups = new Map<string, J[]>();
  for (const job of jobs) {
    const key = `${job.collectionId}/${job.class}`;
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }
  const holding = hands.map((row) => ({ ...row }));
  const served = new Map<string, number>();
  const last = new Map<JobClass, number>();
  let justDid = false;
  const line: J[] = [];
  while (line.length < atMost) {
    const waiting = [...groups].flatMap(([key, [first, ...rest]]) =>
      first
        ? [
            {
              key,
              collectionId: first.collectionId,
              class: first.class,
              jobs: rest.length + 1,
              since: rest.reduce((since, job) => (job.since < since ? job.since : since), first.since),
            },
          ]
        : []
    );
    const next: InLine<Waiting & { key: string }> | undefined = inTurn(waiting, holding, served, { justDid, last }, now)[0];
    if (!next) break;
    line.push(groups.get(next.key)!.shift()!);
    served.set(next.person, line.length).set(next.collectionId, line.length);
    holding.find((row) => row.collectionId === next.collectionId)!.inHand += 1;
    justDid = next.raised;
    if (next.raised) last.set(next.class, line.length);
  }
  return line;
}
