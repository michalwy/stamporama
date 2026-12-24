// Who waits for a job (#3623; ADR-0100). Every job of the registry (`jobs.ts`) has a class, and a queue
// takes the jobs of a higher one first (`turns.ts`).
//
// Pure on purpose: the registry and the unit suite read it.

/** Highest first:
 *
 * - `interactive`: a person looks at the screen until it is done;
 * - `soon`: a person wants what it makes, but does not look at the screen for it;
 * - `background`: nobody waits;
 * - `housekeeping`: nobody would miss it for a day.
 *
 * Who waits for *this* job decides, not what kind it is: one offer's images are `interactive` when somebody
 * pressed Generate on that offer and `soon` when they asked for two hundred. */
export const JOB_CLASSES = ["interactive", "soon", "background", "housekeeping"] as const;
export type JobClass = (typeof JOB_CLASSES)[number];

/** The class in a queue's `priority` column, higher first. The gaps leave room; the AI reads of tiles had
 * the first three numbers before there were classes. */
export const PRIORITY_OF: Readonly<Record<JobClass, number>> = {
  interactive: 10,
  soon: 5,
  background: 0,
  housekeeping: -5,
};

/** The class a `priority` stands for. */
export const classOf = (priority: number): JobClass =>
  JOB_CLASSES.find((jobClass) => priority >= PRIORITY_OF[jobClass]) ?? "housekeeping";

/** Rows of a class, as a filter on the column: whatever `classOf` says is of it. */
export function priorityWithin(jobClass: JobClass): { gte?: number; lt?: number } {
  const above = JOB_CLASSES[JOB_CLASSES.indexOf(jobClass) - 1];
  return {
    ...(jobClass === "housekeeping" ? {} : { gte: PRIORITY_OF[jobClass] }),
    ...(above ? { lt: PRIORITY_OF[above] } : {}),
  };
}

/** Rows below a class, for raising those that wait to it. A job's class never falls while it waits. */
export const priorityBelow = (jobClass: JobClass): { lt: number } => ({ lt: PRIORITY_OF[jobClass] });

/** What a press that asks for so many jobs is: nobody watches a long list being worked through. */
export const classOfPressFor = (jobs: number): JobClass => (jobs === 1 ? "interactive" : "soon");

const MINUTE = 60_000;

/** For how long higher classes may hold back the next job of a class. Nothing is above `interactive`. */
export const HELD_BACK_AT_MOST_MS: Readonly<Record<JobClass, number>> = {
  interactive: Infinity,
  soon: 10 * MINUTE,
  background: 60 * MINUTE,
  housekeeping: 24 * 60 * MINUTE,
};

/** Has a job waited so long that it is raised? At half of what it may wait: the rest is for the jobs that
 * are still being done then, and for the other classes that were raised with it. */
export const isOverdue = (jobClass: JobClass, since: Date, now: Date): boolean =>
  now.getTime() - since.getTime() >= HELD_BACK_AT_MOST_MS[jobClass] / 2;
