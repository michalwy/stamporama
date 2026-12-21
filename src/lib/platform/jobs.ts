// The background job registry (#3314; ADR-0018, ADR-0092).
//
// Every piece of background work the app process runs is one of three shapes, and each shape is
// written once, here:
//
// - a **periodic job** (`periodicJob`): once a while after boot, then on its own interval. A pass
//   never overlaps itself: a tick that finds the previous pass still running does nothing;
// - a **queue worker** (`queueWorker`): drains a database-queued job table (ADR-0018). At start it
//   requeues what a previous process left mid-run, then polls; `kick` drains at once, so work
//   queued by a request starts now rather than on the next poll. It runs up to `concurrency` jobs
//   at a time, one by default;
// - a **boot job** (`bootJob`): once, when the process starts — a backfill a SQL migration cannot
//   write. Awaited, or left running in the background.
//
// `src/instrumentation-node.ts` lists the jobs and hands the list to `startBackgroundJobs`. A job's
// own module defines the job when other code needs a handle on it (a worker's `kick`); otherwise the
// list defines it inline. Every run of every job passes through `runGuarded` below, which times it
// and hands the run to the recorder `setJobRunRecorder` installed (#3315): the process sets one that
// writes `background_job_run`; with none set (the unit suite) nothing is recorded.
//
// **One setting turns background work off in a process**: `STAMPORAMA_BACKGROUND_JOBS=off` starts
// nothing and makes every `kick` a no-op, so a process that only serves requests leaves the queues
// to the process that works them. Unset, or `on`, is today's behaviour: everything runs here.
//
// **The process stops them cleanly** (#3447; ADR-0094 decision 4): `stopBackgroundJobs` clears every
// timer, claims nothing more, gives what is in hand a limited time and puts a queue job that did not
// finish back in its queue. It is a courtesy: a killed process does none of it, and the requeue at
// start is still what recovers its jobs.
//
// State lives on `globalThis`, keyed by the job's id, like the Prisma and storage clients: a plain
// module-level object resets on every `next dev` hot reload, which would leave the old timers
// running and stack a second set beside them. Starting a job twice is therefore a no-op.
//
// Pure on purpose — no imports — so the unit suite can drive it with fake work and mocked timers.

/** What a job is, as the registry and its timing (#3315) see it. */
interface JobBase {
  /** Unique across the registry, stable: the key its state and timing are kept under. */
  readonly id: string;
  /** The tag its log lines carry, `[tag] …`. Several jobs may share one. */
  readonly tag: string;
  /** Start the job in this process. Idempotent. Never rejects. */
  start(): Promise<void>;
}

export interface PeriodicJob extends JobBase {
  readonly kind: "periodic";
  readonly firstRunAfterMs: number;
  readonly everyMs: number;
}

export interface QueueWorker<T = unknown> extends JobBase {
  readonly kind: "queue";
  readonly pollEveryMs: number;
  readonly concurrency: number;
  /** Drain now rather than on the next poll. Fire-and-forget; does nothing with background work off. */
  kick(): void;
  /** Put one claimed job back in its queue: what a stop does with a job that did not finish (#3447). */
  giveBack(job: T): Promise<void>;
  /** How many jobs wait in its queue now (#3315), or null when the worker cannot say. */
  queueDepth(): Promise<number | null>;
}

export interface BootJob extends JobBase {
  readonly kind: "boot";
  /** Whether boot waits for it. */
  readonly wait: boolean;
}

export type BackgroundJob = PeriodicJob | QueueWorker | BootJob;

/**
 * What a run may answer besides returning or throwing (#3315): a queue job that records its own
 * failure on its row and returns, rather than throw, says here that it failed, so its timing counts
 * the run as failed. Returning nothing is success.
 */
export type JobOutcome = { failed: string } | void;

// ── Timing (#3315) ──

/** One run of one job, as the registry hands it to the recorder. */
export interface JobRunRecord {
  job: string;
  kind: BackgroundJob["kind"];
  startedAt: Date;
  durationMs: number;
  outcome: "ok" | "failed";
  /** The error's message, or what the run said when it answered `{ failed }`; null when it went well. */
  error: string | null;
}

export type JobRunRecorder = (run: JobRunRecord) => Promise<void>;

const globalForRecorder = globalThis as unknown as { backgroundJobRecorder?: JobRunRecorder | null };

/** Install what records each run, or null for nothing. The process installs one before its jobs start. */
export function setJobRunRecorder(recorder: JobRunRecorder | null): void {
  globalForRecorder.backgroundJobRecorder = recorder;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message || err.name : String(err);
}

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

// ── State ──

/** Something in hand that a stop waits for: a run of a job, or a claim on its way to being one. */
interface InHand {
  done: Promise<unknown>;
  /** Puts its job back in the queue; absent for what has no queue to go back to. */
  giveBack?: () => Promise<void>;
  tag: string;
}

interface JobState {
  /** A periodic pass in flight, or how many queue jobs are. */
  running: number;
  started: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

const globalForJobs = globalThis as unknown as {
  backgroundJobs?: Map<string, JobState>;
  backgroundJobsInHand?: Set<InHand>;
  backgroundJobsStopping?: boolean;
};

function stopping(): boolean {
  return globalForJobs.backgroundJobsStopping === true;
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
    state = { running: 0, started: false, timers: [] };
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
 * around a job (a worker's requeue at start, its poll) is not a run and is not timed. A recorder
 * that fails is logged and the job carries on: timing must never stop the work it measures.
 */
function runGuarded(
  tag: string,
  failure: string,
  work: () => Promise<JobOutcome | unknown>,
  timed?: { id: string; kind: BackgroundJob["kind"] },
  giveBack?: () => Promise<void>
): Promise<void> {
  const done = runAndRecord(tag, failure, work, timed);
  if (timed) hold({ done, giveBack, tag });
  return done;
}

async function runAndRecord(
  tag: string,
  failure: string,
  work: () => Promise<JobOutcome | unknown>,
  timed?: { id: string; kind: BackgroundJob["kind"] }
): Promise<void> {
  const startedAt = new Date();
  const started = performance.now();
  let outcome: "ok" | "failed" = "ok";
  let error: string | null = null;
  try {
    const answer = await work();
    if (answer && typeof answer === "object" && "failed" in answer && typeof answer.failed === "string") {
      outcome = "failed";
      error = answer.failed;
    }
  } catch (err) {
    outcome = "failed";
    error = errorText(err);
    console.error(`[${tag}] ${failure}`, err);
  }
  const recorder = globalForRecorder.backgroundJobRecorder;
  if (!timed || !recorder) return;
  const durationMs = Math.max(0, Math.round(performance.now() - started));
  try {
    await recorder({ job: timed.id, kind: timed.kind, startedAt, durationMs, outcome, error });
  } catch (err) {
    console.error(`[jobs] recording a run of ${timed.id} failed`, err);
  }
}

// ── Periodic jobs ──

export function periodicJob(spec: {
  id: string;
  tag: string;
  firstRunAfterMs: number;
  everyMs: number;
  /** What the error log says after the tag when a pass throws, e.g. "sweep failed". */
  failure: string;
  /** A line said once when the job starts, e.g. the retention period it works to. */
  announce?: () => string;
  run: () => Promise<JobOutcome>;
}): PeriodicJob {
  const tick = async () => {
    const state = stateOf(spec.id);
    if (state.running > 0) return;
    state.running = 1;
    try {
      await runGuarded(spec.tag, spec.failure, spec.run, { id: spec.id, kind: "periodic" });
    } finally {
      state.running = 0;
    }
  };
  return {
    kind: "periodic",
    id: spec.id,
    tag: spec.tag,
    firstRunAfterMs: spec.firstRunAfterMs,
    everyMs: spec.everyMs,
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      if (spec.announce) console.log(`[${spec.tag}] ${spec.announce()}`);
      state.timers.push(
        unref(setTimeout(() => void tick(), spec.firstRunAfterMs)),
        unref(setInterval(() => void tick(), spec.everyMs))
      );
    },
  };
}

// ── Queue workers ──

export function queueWorker<T>(spec: {
  id: string;
  tag: string;
  pollEveryMs: number;
  /** Jobs at a time; 1 unless the work is mostly waiting on someone else. */
  concurrency?: number;
  /** Put back in the queue what a previous process left mid-run; says what it did. Run at start. */
  requeueStalled: () => Promise<void>;
  /**
   * Put one claimed job back in the queue, because this process is stopping before the job is done
   * (#3447). As `requeueStalled` puts it back, and only if the row still says it is running: it may
   * have finished in the meantime.
   */
  giveBack: (job: T) => Promise<void>;
  /**
   * Take the next job off the queue, or null when there is none. `running` is how many of this
   * worker's jobs are in flight, so a worker can keep a slot for one kind of job.
   */
  claim: (running: number) => Promise<T | null>;
  /**
   * Do one claimed job and record its outcome. A throw is logged, and the worker carries on. A job
   * that records its own failure answers `{ failed }` so its timing counts it (#3315).
   */
  run: (job: T) => Promise<JobOutcome>;
  /** How many jobs wait in the queue now, for the timing table (#3315). */
  queueDepth?: () => Promise<number>;
  /** Called on every poll before the queue is drained (not on a kick): work the poll also owns. */
  onPoll?: () => Promise<void>;
  /** Called once at start, after the requeue and before the first poll. */
  onStart?: (worker: QueueWorker) => void;
}): QueueWorker<T> {
  const concurrency = spec.concurrency ?? 1;

  /** Claim the next job; one that arrives after the stop began goes straight back. */
  const claimUnlessStopping = async (running: number): Promise<T | null> => {
    const job = await spec.claim(running);
    if (job === null || !stopping()) return job;
    await spec.giveBack(job);
    return null;
  };

  /** Fill the free slots with claimed jobs; each slot takes the next job when its own is done. */
  const drain = async (): Promise<void> => {
    const state = stateOf(spec.id);
    while (state.running < concurrency && !stopping()) {
      const running = state.running;
      state.running += 1;
      let job: T | null;
      try {
        const claiming = claimUnlessStopping(running);
        hold({ done: claiming.catch(() => {}), tag: spec.tag });
        job = await claiming;
      } catch (err) {
        // Claiming itself failed (a database hiccup): the next poll retries.
        state.running -= 1;
        console.error(`[${spec.tag}] worker pass failed`, err);
        return;
      }
      if (job === null) {
        state.running -= 1;
        return;
      }
      const claimed = job;
      void runGuarded(spec.tag, "job failed", () => spec.run(claimed), { id: spec.id, kind: "queue" }, () =>
        spec.giveBack(claimed)
      ).finally(() => {
        state.running -= 1;
        void drain();
      });
    }
  };

  const poll = async (): Promise<void> => {
    if (spec.onPoll) await runGuarded(spec.tag, "poll failed", spec.onPoll);
    await drain();
  };

  const worker: QueueWorker<T> = {
    kind: "queue",
    id: spec.id,
    tag: spec.tag,
    pollEveryMs: spec.pollEveryMs,
    concurrency,
    kick() {
      if (backgroundJobsEnabled()) void drain();
    },
    giveBack: (job) => spec.giveBack(job),
    async queueDepth() {
      return spec.queueDepth ? spec.queueDepth() : null;
    },
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      await runGuarded(spec.tag, "requeue at start failed", spec.requeueStalled);
      if (stopping()) return;
      spec.onStart?.(worker);
      state.timers.push(unref(setInterval(() => void poll(), spec.pollEveryMs)));
      void poll();
    },
  };
  return worker;
}

// ── Boot jobs ──

export function bootJob(spec: {
  id: string;
  tag: string;
  failure: string;
  /** Whether boot waits for it; a job that reads pictures does not hold boot up. */
  wait: boolean;
  run: () => Promise<JobOutcome>;
}): BootJob {
  return {
    kind: "boot",
    id: spec.id,
    tag: spec.tag,
    wait: spec.wait,
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      const done = runGuarded(spec.tag, spec.failure, spec.run, { id: spec.id, kind: "boot" });
      if (spec.wait) await done;
    },
  };
}

// ── The registry ──

/**
 * Start every job in the list, in order: a boot job that waits and a queue worker's requeue are
 * awaited before the next job starts. Does nothing, and says so, with background work off.
 */
export async function startBackgroundJobs(jobs: readonly BackgroundJob[]): Promise<void> {
  const ids = new Set<string>();
  for (const job of jobs) {
    if (ids.has(job.id)) throw new Error(`Two background jobs share the id "${job.id}".`);
    ids.add(job.id);
  }
  const setting = backgroundJobsSetting();
  if (!setting.enabled) {
    console.log(`[jobs] background work is off in this process (${BACKGROUND_JOBS_ENV}=off)`);
    return;
  }
  if (setting.unrecognised !== null) {
    console.warn(
      `[jobs] ${BACKGROUND_JOBS_ENV}=${setting.unrecognised} is neither "on" nor "off"; background work runs`
    );
  }
  for (const job of jobs) {
    if (stopping()) return;
    await job.start();
  }
}

// ── Stopping ──

/** How long giving jobs back may take: with the database away, the requeue at the next start does it. */
const GIVE_BACK_WITHIN_MS = 3_000;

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
 * the wait. A queue job still running then goes back to its queue. Never rejects.
 */
export async function stopBackgroundJobs(limitMs: number): Promise<{ finished: number; givenBack: number }> {
  globalForJobs.backgroundJobsStopping = true;
  for (const state of globalForJobs.backgroundJobs?.values() ?? []) {
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
  }
  const held = [...inHand()];
  if (held.length === 0) return { finished: 0, givenBack: 0 };
  console.log(`[jobs] stopping: ${held.length} in hand, up to ${Math.round(limitMs / 1000)} s to finish`);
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
          console.error(`[${tag}] giving a job back failed; the next start requeues it`, err);
        }
      })
    )
  );
  const finished = held.length - unfinished.length;
  console.log(`[jobs] stopped: ${finished} finished, ${givenBack} put back in the queue`);
  return { finished, givenBack };
}

/** Forget every job in this process and its timers, so the next test starts afresh. For tests only. */
export function stopBackgroundJobsForTests(): void {
  for (const state of globalForJobs.backgroundJobs?.values() ?? []) {
    for (const timer of state.timers) clearTimeout(timer);
  }
  globalForJobs.backgroundJobs = new Map();
  globalForJobs.backgroundJobsInHand = new Set();
  globalForJobs.backgroundJobsStopping = false;
  globalForRecorder.backgroundJobRecorder = null;
}
