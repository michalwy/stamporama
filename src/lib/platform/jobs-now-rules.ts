// The picture of what the background jobs do now (#3636; ADR-0101): its two shapes, as they stand in the table
// `background_jobs_now`, and how a page reads them. A program beside the app may read that table too, so a
// field is added and never changed.
//
// **Nothing here may say what a job is about** (the owner, 2026-12-24): no name of a person or a thing, no
// address, text, file name or error, no parameter, and no identifier of a job, a thing, a person or a
// collection. `tests/integration/jobs-now.test.ts` holds the table to these fields.
//
// Pure on purpose: no imports but types.

import type { JobClass } from "./job-classes";

/** How often it is renewed. */
export const JOBS_NOW_EVERY_MS = 10_000;

/** How many jobs of a queue are named one by one, of those that wait and of those that are put off. */
export const LISTED_OF_A_QUEUE = 10;

/** The source of the row that says what stands in the queues. Every other row is a process's. */
export const QUEUES = "queues";

/** Times are written as in `2026-12-24T22:16:00.000Z`. */
type Time = string;

/** What a process has in hand. */
export interface ProcessPicture {
  running: {
    job: string;
    kind: "queue" | "periodic" | "boot";
    class: JobClass;
    startedAt: Time;
    /** When it was asked for; null for a pass, and where the queue does not keep it. */
    queuedAt: Time | null;
    /** Which attempt this is, from 1. */
    attempt: number;
  }[];
}

/** A job that stands in a queue. */
export interface PictureOfJob {
  class: JobClass;
  queuedAt: Time;
  attempt: number;
}

/** What stands in the queues. */
export interface QueuesPicture {
  queues: {
    /** The queue's job. */
    job: string;
    /** How many could start as soon as a process has a place for them, and the first of them in the order in
     * which they are taken. */
    waiting: number;
    next: PictureOfJob[];
    /** How many cannot: put off after an attempt, `until` a time, or on hold until something else changes, and
     * then it is null. */
    later: number;
    putOff: (PictureOfJob & { until: Time | null })[];
  }[];
}

/** A row of the list a person reads. */
export interface JobNow {
  job: string;
  kind: "queue" | "periodic" | "boot";
  state: "running" | "waiting" | "later";
  /** 1 for the next one of its queue; null unless it waits. */
  place: number | null;
  class: JobClass;
  queuedAt: Date | null;
  startedAt: Date | null;
  until: Date | null;
  attempt: number;
}

export interface JobsNow {
  /** When it was read, by its oldest part; null when nothing has been read yet. */
  readAt: Date | null;
  /** Running ones first, the longest first, then the waiting by their place, then those put off. */
  jobs: JobNow[];
  /** How many there are of each, listed or not. */
  running: number;
  waiting: number;
  later: number;
}

const date = (time: Time | null) => (time === null ? null : new Date(time));
const CLASS_ORDER: readonly JobClass[] = ["interactive", "soon", "background", "housekeeping"];

/** One list of what the processes and the queues say. */
export function jobsNow(
  processes: readonly { readAt: Date; picture: ProcessPicture }[],
  queues: { readAt: Date; picture: QueuesPicture } | null
): JobsNow {
  const running = processes.flatMap(({ picture }) =>
    picture.running.map((run): JobNow => ({
      ...run,
      state: "running",
      place: null,
      queuedAt: date(run.queuedAt),
      startedAt: date(run.startedAt),
      until: null,
    }))
  );
  const standing = queues?.picture.queues ?? [];
  const waiting = standing.flatMap(({ job, next }) =>
    next.map((one, i): JobNow => ({
      ...one,
      job,
      kind: "queue",
      state: "waiting",
      place: i + 1,
      queuedAt: date(one.queuedAt),
      startedAt: null,
      until: null,
    }))
  );
  const later = standing.flatMap(({ job, putOff }) =>
    putOff.map((one): JobNow => ({
      ...one,
      job,
      kind: "queue",
      state: "later",
      place: null,
      queuedAt: date(one.queuedAt),
      startedAt: null,
      until: date(one.until),
    }))
  );
  const at = (time: Date | null) => time?.getTime() ?? Infinity;
  const byAge = (a: JobNow, b: JobNow) => at(a.queuedAt) - at(b.queuedAt) || a.job.localeCompare(b.job);
  running.sort((a, b) => at(a.startedAt) - at(b.startedAt) || a.job.localeCompare(b.job));
  waiting.sort((a, b) => a.place! - b.place! || CLASS_ORDER.indexOf(a.class) - CLASS_ORDER.indexOf(b.class) || byAge(a, b));
  later.sort((a, b) => (at(a.until) === at(b.until) ? byAge(a, b) : at(a.until) - at(b.until)));
  const readAt = queues && [queues, ...processes].reduce((oldest, row) => (row.readAt < oldest ? row.readAt : oldest), queues.readAt);
  return {
    readAt,
    jobs: [...running, ...waiting, ...later],
    running: running.length,
    waiting: standing.reduce((sum, queue) => sum + queue.waiting, 0),
    later: standing.reduce((sum, queue) => sum + queue.later, 0),
  };
}
