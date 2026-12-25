// The background job registry (#3314; ADR-0018, ADR-0092).
//
// Every piece of background work the app process runs is one of three shapes, and each shape is
// written once, here:
//
// - a **periodic job** (`periodicJob`): once in so long for the installation, by whichever process asks
//   first when it is due. `periodicJobForEach` makes one for each of several things, such as the connected
//   accounts, side by side;
// - a **queue worker** (`queueWorker`): takes jobs from a table (ADR-0018). It puts the queue in order,
//   then polls; `kick` has it looked at at once, here and in the other processes, so work queued by a
//   request starts now rather than on the next poll. It runs up to `concurrency` jobs at a time, one by
//   default. All but one are made by `sharedQueue` (`shared-queue.ts`), which claims each job by itself;
// - a **boot job** (`bootJob`): once, when a process begins to work — a backfill a SQL migration cannot
//   write. The jobs after it wait for it, or it is left running beside them.
//
// **Every job says who waits for it** (#3623; ADR-0100): its class (`job-classes.ts`), or the classes a
// queue's jobs may have. A queue takes the higher ones first. Passes, one-time jobs and queues do not wait for
// each other, so between them the class orders nothing; it says how long the work may be put off.
//
// **Every process that works does all of it** (#3538; ADR-0097): none is the one that has the work. What
// must not run beside itself has a lease or a claim of its own: a pass, `pass/<id>` (`when-due.ts`), a
// queued job (`shared-queue.ts`). One lease they hold together, which keeps out versions that must not
// work beside them (ADR-0097 decision 7). A process starts the list when it gains that, and pauses it
// when it is lost, so *at start* above means then, and not the start of the process. Gaining, renewing
// and losing it is `lease-keeper.ts`.
//
// A lease does not promise that a job runs once: a process can stand still, lose it and finish anyway, so
// a job must stay safe to repeat, beside itself too. A periodic job that is about the process it runs in
// and not about the installation says `everyProcess`: it runs in each by its own timer, without a lease.
//
// `src/instrumentation-node.ts` lists the jobs and hands the list to `startBackgroundJobs`. A job's
// own module defines the job when other code needs a handle on it (a worker's `kick`); otherwise the
// list defines it inline. Every run of every job passes through `runGuarded` below, which times it
// and hands the run to the recorder `setJobRunRecorder` installed (#3315): the process sets one that
// writes `background_job_run`; with none set (the unit suite) nothing is recorded.
//
// **One setting turns background work off in a process**: with `STAMPORAMA_BACKGROUND_JOBS=off` it
// never asks for a lease, so a process that only serves requests leaves the queues to the ones that work
// them. Unset, or `on`, it works.
//
// **A `kick` reaches every process that works** (#3454; ADR-0094 decision 7): it looks at the queue here,
// if this process works, and sends the queue's id to the others, which listen (`wakeups.ts`). A wake that
// is lost costs the wait for the poll.
//
// **The process stops them cleanly** (#3447; ADR-0094 decision 4): `stopBackgroundJobs` clears every
// timer, claims nothing more, gives what is in hand a limited time, puts a queue job that did not
// finish back in its queue and gives the lease back. It is a courtesy: a killed process does none of
// it, and its claims, which end by themselves, are what recovers its jobs.
//
// State lives on `globalThis`, keyed by the job's id, like the Prisma and storage clients: a plain
// module-level object resets on every `next dev` hot reload, which would leave the old timers
// running and stack a second set beside them. Starting a job twice is therefore a no-op.
//
// Pure on purpose — what it imports imports nothing of the app — so the unit suite can drive it with
// fake work and mocked timers.

import { keepLease, LEASE_TIMES, type LeaseKeeper, type LeaseStore, type LeaseTimes, type LeaseWords } from "./lease-keeper";
import { outsideRequest } from "./outside-request";
import type { JobClass } from "./job-classes";
import type { QueueLine, QueueLoad } from "./turns";
import { errorText } from "./error-text";
import { logError, logInfo, logWarning } from "./server-log";

/** What a job is, as the registry and its timing (#3315) see it. */
interface JobBase {
  /** Unique across the registry, stable: the key its state and timing are kept under. */
  readonly id: string;
  /** The tag its log lines carry, `[tag] …`. Several jobs may share one. */
  readonly tag: string;
  /** Start the job in this process. Idempotent until the work is paused. Never rejects. */
  start(): Promise<void>;
}

export interface PeriodicJob extends JobBase {
  readonly kind: "periodic";
  readonly class: JobClass;
  readonly firstRunAfterMs: number;
  readonly everyMs: number;
  /** Whether it runs in every process, by its own timer and whatever the setting says. */
  readonly everyProcess: boolean;
}

export interface QueueWorker<T = unknown> extends JobBase {
  readonly kind: "queue";
  readonly classes: readonly JobClass[];
  readonly pollEveryMs: number;
  readonly concurrency: number;
  /** Have the queue drained now rather than on the next poll, here and in the other processes that work.
   * Fire-and-forget. */
  kick(): void;
  /** Drain it here, if this process does the work. Does nothing before the worker has started, which
   * drains the queue itself. */
  drain(): void;
  /** Put one claimed job back in its queue: what a stop does with a job that did not finish (#3447). */
  giveBack(job: T): Promise<void>;
  /** How many jobs wait in its queue now (#3315), or null when the worker cannot say. */
  queueDepth(): Promise<number | null>;
  /** How much of it another process could start now (#3540), or null when the worker cannot say. */
  load(): Promise<QueueLoad | null>;
  /** The first `atMost` jobs that wait and that are put off, and how many there are (#3636), or null when
   * the worker cannot say. */
  line(atMost: number): Promise<QueueLine | null>;
}

export interface BootJob extends JobBase {
  readonly kind: "boot";
  readonly class: JobClass;
  /** Whether the jobs after it in the list wait for it. The start of the process never does. */
  readonly wait: boolean;
}

export type BackgroundJob = PeriodicJob | QueueWorker | BootJob;

/**
 * What a run may answer besides returning or throwing (#3315): a queue job that records its own
 * failure on its row and returns, rather than throw, says here that it failed, so its timing counts
 * the run as failed. Returning nothing is success. It hands over **the error it caught, never a text made
 * of it**: what of an error may be recorded is decided in one place (#3667). In words of its own it is a
 * `LoggableError`.
 */
export type JobOutcome = { failedBy: unknown } | void;

// ── Timing (#3315) ──

/** One run of one job, as the registry hands it to the recorder. */
export interface JobRunRecord {
  job: string;
  kind: BackgroundJob["kind"];
  startedAt: Date;
  durationMs: number;
  outcome: "ok" | "failed";
  /** What of the error may be kept (`errorText`), as in the log: nothing that somebody typed (#3667). Null when
   *  the run went well. */
  error: string | null;
}

export type JobRunRecorder = (run: JobRunRecord) => Promise<void>;

const globalForRecorder = globalThis as unknown as { backgroundJobRecorder?: JobRunRecorder | null };

/** Install what records each run, or null for nothing. The process installs one before its jobs start. */
export function setJobRunRecorder(recorder: JobRunRecorder | null): void {
  globalForRecorder.backgroundJobRecorder = recorder;
}

// ── What runs now (#3636) ──

/** What a queue says of a job it has taken. */
export interface TakenJob {
  class: JobClass;
  /** When it was asked for; null where the queue does not keep it. */
  queuedAt: Date | null;
  /** Which attempt this is, from 1. */
  attempt: number;
}

/** A run of a job that has not ended. */
export interface RunNow extends TakenJob {
  job: string;
  kind: BackgroundJob["kind"];
  startedAt: Date;
}

/** Every run this process has in hand, but for the passes that say they are `unrecorded`. */
export function runsHere(): RunNow[] {
  return [...inHand()].flatMap(({ run }) => run ?? []);
}

/** Which run of what it is, for the record and for `runsHere`. */
type RunOf = Omit<RunNow, "startedAt">;

/** A run that stands in no queue. */
const passOf = (kind: "periodic" | "boot", { id, class: jobClass }: { id: string; class: JobClass }): RunOf => ({
  job: id,
  kind,
  class: jobClass,
  queuedAt: null,
  attempt: 1,
});

// ── The setting ──

export const BACKGROUND_JOBS_ENV = "STAMPORAMA_BACKGROUND_JOBS";

/**
 * Does this process run background work? Only `off` says no: unset, empty and `on` say yes, and so
 * does anything else — with a warning from `startBackgroundJobs` — because a typo must not quietly
 * stop the mail and the photo queues.
 */
export function backgroundJobsSetting(
  env: Readonly<Record<string, string | undefined>> = process.env
): { enabled: boolean; unrecognised: string | null } {
  const raw = (env[BACKGROUND_JOBS_ENV] ?? "").trim().toLowerCase();
  if (raw === "off") return { enabled: false, unrecognised: null };
  if (raw === "" || raw === "on") return { enabled: true, unrecognised: null };
  return { enabled: true, unrecognised: env[BACKGROUND_JOBS_ENV] ?? null };
}

function backgroundJobsEnabled(): boolean {
  return backgroundJobsSetting().enabled;
}

// ── What the processes share ──

/**
 * Do a pass if it is due and nobody is at it (`when-due.ts`): done here, or not for so long yet. Once in
 * `everyMs`; with 0, whenever nobody else is at it.
 */
export type WhenDue = (
  id: string,
  everyMs: number,
  work: () => Promise<unknown>
) => Promise<"done" | { heldForMs: number }>;

// ── Waking the others (#3454) ──

/** How processes that share the queues reach each other. Any of it may fail, and a wake may be lost. */
export interface Wakeups {
  /** Say that a queue has work, to whoever listens. */
  send(queue: string): Promise<void>;
  /**
   * Hear of it until the answer is called: `woken` gets the queue's id, or null when wakes may have
   * been missed and every queue is worth a look.
   */
  listen(woken: (queue: string | null) => void): () => void;
}

// ── State ──

/** Something in hand that a stop waits for: a run of a job, or a claim on its way to being one. */
interface InHand {
  done: Promise<unknown>;
  /** Puts its job back in the queue; absent for what has no queue to go back to. */
  giveBack?: () => Promise<void>;
  tag: string;
  /** Absent for a claim. */
  run?: RunNow;
}

interface JobState {
  /** A periodic pass in flight, or how many queue jobs are. */
  running: number;
  started: boolean;
  /** How often it was started, so that what an earlier start left waiting knows that it is over. */
  starts: number;
  /** A queue was put in order. Claiming sooner could have the job put back mid-run. */
  inOrder: boolean;
  /** A queue was asked to look while every slot was taken, and no claim has begun since. */
  askedAgain: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

const globalForJobs = globalThis as unknown as {
  backgroundJobs?: Map<string, JobState>;
  backgroundJobsInHand?: Set<InHand>;
  backgroundJobsStopping?: boolean;
  /** The lease the processes that work hold together. Without one, as in the unit suite, this one works alone. */
  backgroundJobsLease?: LeaseKeeper;
  /** How it asks for a pass; without it, a pass is due by this process's own timer. */
  backgroundJobsWhenDue?: WhenDue;
  /** The times of its leases, where they are not the app's: a test's. */
  backgroundJobsTimes?: LeaseTimes;
  backgroundJobsQueues?: Map<string, QueueWorker>;
  backgroundJobsWakeups?: Wakeups;
  /** Set while this process listens for others' wakes. */
  backgroundJobsStopListening?: () => void;
};

function stopping(): boolean {
  return globalForJobs.backgroundJobsStopping === true;
}

function holdsLease(): boolean {
  return globalForJobs.backgroundJobsLease?.held() ?? true;
}

/** May this process claim a job or begin a pass? Asked right before each, not once per timer: a
 * process that stood still for a minute finds its timers due and its lease gone. */
function working(): boolean {
  return !stopping() && holdsLease();
}

function inHand(): Set<InHand> {
  return (globalForJobs.backgroundJobsInHand ??= new Set());
}

/** Let a stop wait for `done`, which never rejects, and give its job back if it runs out of time. */
function hold(entry: InHand): void {
  inHand().add(entry);
  void entry.done.finally(() => inHand().delete(entry));
}

function stateOf(id: string): JobState {
  if (!globalForJobs.backgroundJobs) globalForJobs.backgroundJobs = new Map();
  let state = globalForJobs.backgroundJobs.get(id);
  if (!state) {
    state = { running: 0, started: false, starts: 0, inOrder: false, askedAgain: false, timers: [] };
    globalForJobs.backgroundJobs.set(id, state);
  }
  return state;
}

/** `unref` so a timer never keeps the process alive on its own (e.g. during graceful shutdown). */
function unref<T extends ReturnType<typeof setTimeout>>(timer: T): T {
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

/**
 * Run one unit of a job's work and log a failure under its tag. Never rejects. The one place every
 * run passes through, so it is where the job's timing (start, duration, outcome, error) goes
 * (#3315): a run of a job — `timed` names it — is handed to the recorder once it ends. The work
 * around a job (putting a queue in order, its poll) is not a run and is not timed. A recorder
 * that fails is logged and the job carries on: timing must never stop the work it measures.
 */
function runGuarded(
  tag: string,
  failure: string,
  work: () => Promise<JobOutcome | unknown>,
  timed?: RunOf,
  giveBack?: () => Promise<void>
): Promise<void> {
  const startedAt = new Date();
  const done = runAndRecord(tag, failure, work, startedAt, timed);
  if (timed) hold({ done, giveBack, tag, run: { ...timed, startedAt } });
  return done;
}

async function runAndRecord(
  tag: string,
  failure: string,
  work: () => Promise<JobOutcome | unknown>,
  startedAt: Date,
  timed?: RunOf
): Promise<void> {
  const started = performance.now();
  let outcome: "ok" | "failed" = "ok";
  let error: string | null = null;
  try {
    // A queue is woken from a request, which this work is no part of (`outside-request.ts`).
    const answer = await outsideRequest(work);
    if (answer && typeof answer === "object" && "failedBy" in answer) {
      outcome = "failed";
      error = errorText(answer.failedBy);
    }
  } catch (err) {
    outcome = "failed";
    error = errorText(err);
    logError(`[${tag}] ${failure}`, err);
  }
  const recorder = globalForRecorder.backgroundJobRecorder;
  if (!timed || !recorder) return;
  const durationMs = Math.max(0, Math.round(performance.now() - started));
  try {
    await recorder({ job: timed.job, kind: timed.kind, startedAt, durationMs, outcome, error });
  } catch (err) {
    logError(`[jobs] recording a run of ${timed.job} failed`, err);
  }
}

/**
 * The work of a pass that was just found to be due. The stop may have begun while the question was on its
 * way, and does not wait for what begins after it: then the pass is left alone, taken as it is, and its
 * lease ends once this process is gone, which leaves it to another.
 */
const unlessStopping = (run: () => Promise<void>) => () => (stopping() ? new Promise<void>(() => {}) : run());

// ── Periodic jobs ──

/**
 * How soon a process asks again when it could not ask, or a pass of its own is still going: as long as a
 * lease lasts, half a minute. In a test whose leases are short it is short with them (#3605).
 */
const askAgainMs = () => globalForJobs.backgroundJobsTimes?.lastsMs ?? LEASE_TIMES.lastsMs;

export function periodicJob(spec: {
  id: string;
  tag: string;
  /** Who waits for what it does. */
  class: JobClass;
  /** How long after its start a process first asks, so that not all passes begin at once. */
  firstRunAfterMs: number;
  /** A pass is due this long after the last one began, whichever process made it. */
  everyMs: number;
  /** What the error log says after the tag when a pass throws, e.g. "sweep failed". */
  failure: string;
  /** A line said once when the job starts, e.g. the retention period it works to. */
  announce?: () => string;
  /**
   * Run in every process, by its own timer and with background work off too: for a job about the
   * process it runs in, such as the files on its own disk (#3450).
   */
  everyProcess?: boolean;
  /**
   * A pass of a moment, every few seconds, that says what the others do (#3636): it leaves no run on record,
   * is not among `runsHere`, and a stop does not wait for it.
   */
  unrecorded?: boolean;
  run: () => Promise<JobOutcome>;
}): PeriodicJob {
  const everyProcess = spec.everyProcess ?? false;
  const run = () => runGuarded(spec.tag, spec.failure, spec.run, spec.unrecorded ? undefined : passOf("periodic", spec));

  /** A pass by this process's own timer. */
  const tick = async () => {
    const state = stateOf(spec.id);
    if (state.running > 0 || stopping()) return;
    state.running = 1;
    try {
      await run();
    } finally {
      state.running = 0;
    }
  };

  /** Make a pass if it is due, and answer how soon to ask again: after one was made at once, since only
   * the lease knows when the next is due. */
  const ask = async (whenDue: WhenDue): Promise<number> => {
    const state = stateOf(spec.id);
    if (state.running > 0 || !working()) return askAgainMs();
    state.running = 1;
    try {
      const answer = await whenDue(spec.id, spec.everyMs, unlessStopping(run));
      return answer === "done" ? 0 : Math.min(answer.heldForMs, spec.everyMs);
    } catch (err) {
      logError(`[${spec.tag}] asking whether ${spec.id} is due failed; asking again`, err);
      return askAgainMs();
    } finally {
      state.running = 0;
    }
  };
  return {
    kind: "periodic",
    id: spec.id,
    tag: spec.tag,
    class: spec.class,
    firstRunAfterMs: spec.firstRunAfterMs,
    everyMs: spec.everyMs,
    everyProcess,
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      if (spec.announce) logInfo(`[${spec.tag}] ${spec.announce()}`);
      const whenDue = everyProcess ? undefined : globalForJobs.backgroundJobsWhenDue;
      if (!whenDue) {
        state.timers.push(
          unref(setTimeout(() => void tick(), spec.firstRunAfterMs)),
          unref(setInterval(() => void tick(), spec.everyMs))
        );
        return;
      }
      const thisStart = (state.starts += 1);
      const askAfter = (ms: number) => {
        if (stopping() || !state.started || state.starts !== thisStart) return;
        state.timers = [unref(setTimeout(() => void ask(whenDue).then(askAfter), ms))];
      };
      askAfter(spec.firstRunAfterMs);
    },
  };
}

/**
 * A pass that is made for each of several things that have nothing to do with each other, such as the
 * connected accounts (#3539; ADR-0097 decision 6). Each is due by itself, as `pass/<id>/<one>`. A process
 * sees to `atOnce` of them at a time, the longest due first, so one that takes long holds up nobody else.
 */
export interface EachSpec {
  id: string;
  tag: string;
  /** Who waits for what it does. */
  class: JobClass;
  firstRunAfterMs: number;
  /** Each is due this long after its last pass began, and as often the list of them is read again. */
  everyMs: number;
  failure: string;
  atOnce: number;
  /** What there is a pass for now. */
  each: () => Promise<readonly string[]>;
  /** One pass for one of them, which may be gone by now. It is one run in the timing. */
  run: (one: string) => Promise<JobOutcome>;
}

export function periodicJobForEach(spec: EachSpec): PeriodicJob {
  const passFor = (one: string) => () =>
    runGuarded(spec.tag, spec.failure, () => spec.run(one), passOf("periodic", spec));

  return {
    kind: "periodic",
    id: spec.id,
    tag: spec.tag,
    class: spec.class,
    firstRunAfterMs: spec.firstRunAfterMs,
    everyMs: spec.everyMs,
    everyProcess: false,
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      const thisStart = (state.starts += 1);
      const over = () => stopping() || !state.started || state.starts !== thisStart;
      const whenDue = globalForJobs.backgroundJobsWhenDue ?? alwaysDue;

      let listed = new Set<string>();
      /** Those that are asked about again and again. One that is no longer listed is dropped at its turn. */
      const followed = new Set<string>();
      /** Due as far as this process knows, and waiting for a place. */
      const waiting: string[] = [];

      const after = (ms: number, then: () => void) => {
        if (over()) return;
        const timer = unref(
          setTimeout(() => {
            state.timers = state.timers.filter((other) => other !== timer);
            then();
          }, ms)
        );
        state.timers.push(timer);
      };

      const begin = () => {
        while (!over() && state.running < spec.atOnce && waiting.length > 0) void ask(waiting.shift()!);
      };

      const ask = async (one: string) => {
        state.running += 1;
        let againInMs = askAgainMs();
        try {
          if (working()) {
            const answer = await whenDue(`${spec.id}/${one}`, spec.everyMs, unlessStopping(passFor(one)));
            againInMs = answer === "done" ? 0 : Math.min(answer.heldForMs, spec.everyMs);
          }
        } catch (err) {
          logError(`[${spec.tag}] asking whether ${spec.id} is due failed; asking again`, err);
        } finally {
          state.running -= 1;
        }
        after(againInMs, () => {
          if (listed.has(one)) waiting.push(one);
          else followed.delete(one);
          begin();
        });
        begin();
      };

      const list = async () => {
        let againInMs = spec.everyMs;
        try {
          listed = new Set(await spec.each());
        } catch (err) {
          logError(`[${spec.tag}] listing what ${spec.id} is for failed; trying again`, err);
          againInMs = Math.min(askAgainMs(), spec.everyMs);
        }
        for (const one of listed) {
          if (followed.has(one)) continue;
          followed.add(one);
          waiting.push(one);
        }
        after(againInMs, () => void list());
        begin();
      };

      after(spec.firstRunAfterMs, () => void list());
    },
  };
}

/** For a process with nobody to share with, as in the unit suite: due whenever it asks. */
const alwaysDue: WhenDue = async (_id, everyMs, work) => {
  await work();
  return { heldForMs: everyMs };
};

// ── Queue workers ──

export function queueWorker<T>(spec: {
  id: string;
  tag: string;
  /** What classes its jobs may have. */
  classes: readonly JobClass[];
  pollEveryMs: number;
  /** Jobs at a time; 1 unless the work is mostly waiting on someone else. */
  concurrency?: number;
  /** Put the queue in order before the first job is taken from it. Others may be taking jobs meanwhile. */
  putInOrder?: () => Promise<void>;
  /**
   * Put one claimed job back in the queue, because this process is stopping before the job is done
   * (#3447), and only if it is still this process's and not done: it may have finished in the meantime.
   */
  giveBack: (job: T) => Promise<void>;
  /**
   * Take the next job off the queue, or null when there is none. Other processes ask at the same time.
   * `running` is how many of this worker's jobs are in flight here, so a worker can keep a slot for one
   * kind of job.
   */
  claim: (running: number) => Promise<T | null>;
  /**
   * Do one claimed job and record its outcome. A throw is logged, and the worker carries on. A job
   * that records its own failure answers `{ failed }` so its timing counts it (#3315).
   */
  run: (job: T) => Promise<JobOutcome>;
  /** What is known of a job it took (#3636). Without it, a job is of the queue's first class. */
  taken?: (job: T) => TakenJob;
  /** How many jobs wait in the queue now, for the timing table (#3315). */
  queueDepth?: () => Promise<number>;
  /** How much another process could start now, and how much is in hand (#3540). Every queue of the app
   * says so. */
  load?: () => Promise<QueueLoad>;
  /** The first jobs that wait and that are put off (#3636). Every queue of the app says so too. */
  line?: (atMost: number) => Promise<QueueLine>;
  /** Called on every poll before the queue is drained (not on a kick): work the poll also owns. */
  onPoll?: () => Promise<void>;
}): QueueWorker<T> {
  const concurrency = spec.concurrency ?? 1;
  const taken = spec.taken ?? (() => ({ class: spec.classes[0], queuedAt: null, attempt: 1 }));

  /** Put a job back that this process will not do, for the others, which are waiting for no poll. */
  const handBack = async (job: T): Promise<void> => {
    await spec.giveBack(job);
    await wakeOthers(spec.id);
  };

  /** Do a job. Where one is kept waiting by another, it can begin now; this process looks for it by
   * itself, unless it is on its way out. */
  const runClaimed = async (job: T): Promise<JobOutcome> => {
    try {
      return await spec.run(job);
    } finally {
      if (!working()) await wakeOthers(spec.id);
    }
  };

  /** Claim the next job; one that arrives after the stop began, or once the lease is gone, goes
   * straight back. */
  const claimWhileWorking = async (running: number): Promise<T | null> => {
    const job = await spec.claim(running);
    if (job === null || working()) return job;
    await handBack(job);
    return null;
  };

  /** Fill the free slots with claimed jobs; each slot takes the next job when its own is done. */
  const drain = async (): Promise<void> => {
    const state = stateOf(spec.id);
    // A claim under way may have looked before the job this is about was there, and come back with
    // nothing: it then looks once more, or the job would wait for the poll (#3462).
    if (state.running >= concurrency) state.askedAgain = true;
    while (state.running < concurrency && state.inOrder && working()) {
      state.askedAgain = false;
      const running = state.running;
      state.running += 1;
      let job: T | null;
      try {
        const claiming = claimWhileWorking(running);
        hold({ done: claiming.catch(() => {}), tag: spec.tag });
        job = await claiming;
      } catch (err) {
        // Claiming itself failed (a database hiccup): the next poll retries.
        state.running -= 1;
        logError(`[${spec.tag}] worker pass failed`, err);
        return;
      }
      if (job === null) {
        state.running -= 1;
        if (state.askedAgain) continue;
        return;
      }
      const claimed = job;
      const timed: RunOf = { job: spec.id, kind: "queue", ...taken(claimed) };
      void runGuarded(spec.tag, "job failed", () => runClaimed(claimed), timed, () => handBack(claimed)).finally(() => {
        state.running -= 1;
        void drain();
      });
    }
  };

  const poll = async (): Promise<void> => {
    if (!working()) return;
    if (spec.onPoll) await runGuarded(spec.tag, "poll failed", spec.onPoll);
    await drain();
  };

  const worker: QueueWorker<T> = {
    kind: "queue",
    id: spec.id,
    tag: spec.tag,
    classes: spec.classes,
    pollEveryMs: spec.pollEveryMs,
    concurrency,
    kick() {
      if (backgroundJobsEnabled()) void drain();
      void wakeOthers(spec.id);
    },
    drain: () => void drain(),
    giveBack: (job) => spec.giveBack(job),
    async queueDepth() {
      return spec.queueDepth ? spec.queueDepth() : null;
    },
    async load() {
      return spec.load ? spec.load() : null;
    },
    async line(atMost) {
      return spec.line ? spec.line(atMost) : null;
    },
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      if (spec.putInOrder) await runGuarded(spec.tag, "putting the queue in order failed", spec.putInOrder);
      if (!working()) return;
      state.inOrder = true;
      state.timers.push(unref(setInterval(() => void poll(), spec.pollEveryMs)));
      void poll();
    },
  };
  return worker;
}

/**
 * Kick a queue by its worker's id, for what queues the work and may not import the module that does
 * it. Does nothing in a process that was never handed its list of jobs: a script, or a test.
 */
export function kickQueue(id: string): void {
  globalForJobs.backgroundJobsQueues?.get(id)?.kick();
}

/** Tell the other processes that a queue has work. Never rejects. */
async function wakeOthers(id: string): Promise<void> {
  try {
    await globalForJobs.backgroundJobsWakeups?.send(id);
  } catch (err) {
    logWarning(`[jobs] waking the processes that work ${id} failed; their polls find the work`, err);
  }
}

// ── Boot jobs ──

/** How often a process looks whether a one-time pass is another's no more. */
const TURN_AGAIN_MS = 2_000;

/**
 * Do a one-time pass in turn with the other processes that begin to work (ADR-0097 decision 6): one that
 * finds it taken waits, and then does it too, which is one query when nothing is missing any more.
 */
async function inTurn(spec: { id: string; tag: string }, whenDue: WhenDue, run: () => Promise<void>): Promise<void> {
  while (working()) {
    let waitMs = TURN_AGAIN_MS;
    try {
      const answer = await whenDue(spec.id, 0, unlessStopping(run));
      if (answer === "done") return;
      waitMs = Math.min(waitMs, answer.heldForMs);
    } catch (err) {
      logError(`[${spec.tag}] asking for ${spec.id} failed; asking again`, err);
    }
    await new Promise<void>((resolve) => unref(setTimeout(resolve, waitMs)));
  }
}

export function bootJob(spec: {
  id: string;
  tag: string;
  /** Who waits for what it does. */
  class: JobClass;
  failure: string;
  /** Whether the jobs after it wait for it; a job that reads pictures does not hold them up. */
  wait: boolean;
  run: () => Promise<JobOutcome>;
}): BootJob {
  return {
    kind: "boot",
    id: spec.id,
    tag: spec.tag,
    class: spec.class,
    wait: spec.wait,
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      const run = () => runGuarded(spec.tag, spec.failure, spec.run, passOf("boot", spec));
      const whenDue = globalForJobs.backgroundJobsWhenDue;
      const done = whenDue ? inTurn(spec, whenDue, run) : run();
      if (spec.wait) await done;
    },
  };
}

// ── The registry ──

/** Start the jobs in order: a boot job that is waited for, and a queue being put in order, come before
 * whatever starts after them. */
async function startInOrder(jobs: readonly BackgroundJob[]): Promise<void> {
  for (const job of jobs) {
    if (!working()) return;
    await job.start();
  }
}

/** Listen for work other processes queue, for as long as this one works. */
function startListening(): void {
  stopListening();
  globalForJobs.backgroundJobsStopListening = globalForJobs.backgroundJobsWakeups?.listen((id) => {
    const queues = globalForJobs.backgroundJobsQueues;
    // `drain` and not `kick`: a wake is never passed on, or one that came late would go round for ever.
    if (id === null) for (const worker of queues?.values() ?? []) worker.drain();
    else queues?.get(id)?.drain();
  });
}

function stopListening(): void {
  globalForJobs.backgroundJobsStopListening?.();
  globalForJobs.backgroundJobsStopListening = undefined;
}

/** Clear the jobs' timers, so that they can be started afresh. What is in hand carries on. */
function pause(jobs: readonly BackgroundJob[]): void {
  for (const { id } of jobs) {
    const state = stateOf(id);
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
    state.started = false;
    state.inOrder = false;
  }
}

/**
 * How long a process that lost the lease waits for its start to end before it asks again. The start may be
 * waiting for a one-time pass, and starts nothing more once it sees the loss.
 */
const START_ENDS_WITHIN_MS = 60_000;

const WORDS: LeaseWords = {
  lease: "the lease on background work",
  othersAre: "another version's",
  gained: "this process does background work",
};

/**
 * Start this process's background work. The jobs that belong to every process start at once. The rest
 * start when this process gains the lease that the working processes hold together, again each time it
 * does, and are paused while it lacks it; it is not asked for before `sharing.ready` has said yes. The
 * call does not wait for that, so a process serves requests before it works, and without ever working.
 * While it holds the lease it listens to `sharing.wakeups`, and work it queues is told to the others there.
 * With no `sharing` this process works alone, and the call waits for the list to be started.
 *
 * With background work off only the jobs of every process start, and it says so.
 */
export async function startBackgroundJobs(
  jobs: readonly BackgroundJob[],
  sharing?: {
    lease: LeaseStore;
    whenDue: WhenDue;
    ready?: () => Promise<boolean>;
    times?: LeaseTimes;
    wakeups?: Wakeups;
  }
): Promise<void> {
  const ids = new Set<string>();
  for (const job of jobs) {
    if (ids.has(job.id)) throw new Error(`Two background jobs share the id "${job.id}".`);
    ids.add(job.id);
  }
  // Told to stop while it was still starting: a lease taken now would not be given back.
  if (stopping()) return;
  globalForJobs.backgroundJobsQueues = new Map(
    jobs.flatMap((job) => (job.kind === "queue" ? [[job.id, job] as const] : []))
  );
  globalForJobs.backgroundJobsWakeups = sharing?.wakeups;
  globalForJobs.backgroundJobsWhenDue = sharing?.whenDue;
  globalForJobs.backgroundJobsTimes = sharing?.times;
  const ofEveryProcess = (job: BackgroundJob) => job.kind === "periodic" && job.everyProcess;
  for (const job of jobs.filter(ofEveryProcess)) await job.start();
  const leased = jobs.filter((job) => !ofEveryProcess(job));
  const setting = backgroundJobsSetting();
  if (!setting.enabled) {
    logInfo(`[jobs] background work is off in this process (${BACKGROUND_JOBS_ENV}=off)`);
    return;
  }
  if (setting.unrecognised !== null) {
    logWarning(
      `[jobs] ${BACKGROUND_JOBS_ENV}=${setting.unrecognised} is neither "on" nor "off"; background work runs`
    );
  }
  if (!sharing) return startInOrder(leased);
  if (globalForJobs.backgroundJobsLease) return;
  let starting: Promise<void> = Promise.resolve();
  globalForJobs.backgroundJobsLease = keepLease({
    store: sharing.lease,
    words: WORDS,
    ready: sharing.ready,
    times: sharing.times,
    gained() {
      startListening();
      starting = startInOrder(leased);
    },
    async lost() {
      stopListening();
      pause(leased);
      await within(START_ENDS_WITHIN_MS, starting);
      pause(leased);
    },
  });
}

// ── Stopping ──

/** How long giving jobs back may take: with the database away, they go back when their claims have ended. */
const GIVE_BACK_WITHIN_MS = 3_000;

/** How long giving the lease back may take; not given back, it ends by itself. */
const LEASE_BACK_WITHIN_MS = 2_000;

/** Resolves true when `work` is done, false when `ms` have passed first. */
async function within(ms: number, work: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Not `unref`ed: this timer may be all that keeps the process up until its jobs are given back.
  const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
  try {
    return await Promise.race([work.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stop this process's background work (#3447; ADR-0094 decision 4). From the call on nothing new is
 * claimed and no pass begins. Whatever is in hand gets up to `limitMs` to finish, periodic passes
 * included: one cut off between a marketplace's answer and the row that records it costs more than
 * the wait. A queue job still running then goes back to its queue, where another process finds it at
 * once. Last, the lease is given back, so that another version need not wait for it (#3533). Never rejects.
 */
export async function stopBackgroundJobs(limitMs: number): Promise<{ finished: number; givenBack: number }> {
  globalForJobs.backgroundJobsStopping = true;
  stopListening();
  for (const state of globalForJobs.backgroundJobs?.values() ?? []) {
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
  }
  const answer = await finishOrGiveBack(limitMs);
  // Renewed until here, so no version that must not work beside this one began while something was in hand.
  await within(LEASE_BACK_WITHIN_MS, Promise.resolve(globalForJobs.backgroundJobsLease?.stop()));
  return answer;
}

async function finishOrGiveBack(limitMs: number): Promise<{ finished: number; givenBack: number }> {
  const held = [...inHand()];
  if (held.length === 0) return { finished: 0, givenBack: 0 };
  logInfo(`[jobs] stopping: ${held.length} in hand, up to ${Math.round(limitMs / 1000)} s to finish`);
  await within(limitMs, Promise.allSettled(held.map((entry) => entry.done)));

  const unfinished = held.filter((entry) => inHand().has(entry));
  let givenBack = 0;
  await within(
    GIVE_BACK_WITHIN_MS,
    Promise.all(
      unfinished.map(async ({ giveBack, tag }) => {
        if (!giveBack) return;
        try {
          await giveBack();
          givenBack += 1;
        } catch (err) {
          logError(`[${tag}] giving a job back failed; it goes back once its claim has ended`, err);
        }
      })
    )
  );
  const finished = held.length - unfinished.length;
  logInfo(`[jobs] stopped: ${finished} finished, ${givenBack} put back in the queue`);
  return { finished, givenBack };
}

/** Forget every job in this process and its timers, so the next test starts afresh. For tests only. */
export function stopBackgroundJobsForTests(): void {
  for (const state of globalForJobs.backgroundJobs?.values() ?? []) {
    for (const timer of state.timers) clearTimeout(timer);
  }
  stopListening();
  void globalForJobs.backgroundJobsLease?.stop();
  globalForJobs.backgroundJobsLease = undefined;
  globalForJobs.backgroundJobsWhenDue = undefined;
  globalForJobs.backgroundJobsTimes = undefined;
  globalForJobs.backgroundJobsQueues = undefined;
  globalForJobs.backgroundJobsWakeups = undefined;
  globalForJobs.backgroundJobs = new Map();
  globalForJobs.backgroundJobsInHand = new Set();
  globalForJobs.backgroundJobsStopping = false;
  globalForRecorder.backgroundJobRecorder = null;
}
