// The background job registry (#3314; ADR-0018, ADR-0092).
//
// Every piece of background work the app process runs is one of three shapes, and each shape is
// written once, here:
//
// - a **periodic job** (`periodicJob`): once a while after boot, then on its own interval. A pass
//   never overlaps itself: a tick that finds the previous pass still running does nothing;
// - a **queue worker** (`queueWorker`): drains a database-queued job table (ADR-0018). At start it
//   requeues what a previous process left mid-run, then polls; `kick` has it drained at once,
//   here or in the process that does the work, so work queued by a request starts now rather than on
//   the next poll. It runs up to `concurrency` jobs at a time, one by default;
// - a **boot job** (`bootJob`): once, when the work starts — a backfill a SQL migration cannot
//   write. The jobs after it wait for it, or it is left running beside them.
//
// **Two leases decide who works** (#3450, #3533; ADR-0094 decision 6, ADR-0097 decision 7). The
// *shared* one is held together by all processes that work, and keeps out versions that must not work
// beside them. The *single* one is held by one of those. Gaining, renewing and losing a lease is
// `lease-keeper.ts`. A job in the list belongs to one of the two:
//
// - a **shared queue** (`shared` on a queue worker, made by `sharedQueue` in `shared-queue.ts`; #3534) is
//   worked by every process that holds the shared lease, and claims each of its jobs on its own;
// - **everything else** is worked by the holder of the single lease, which starts it when it gains the
//   lease and pauses it when the lease is lost. That is when a `running` row of such a queue is known to
//   be nobody's. These jobs move to the first kind, one at a time (ADR-0097, *In steps*).
//
// So *at start* above means *when the job's lease is gained*, and not the start of a process.
//
// A lease does not promise that a job runs once: a process can stand still, lose it and finish anyway, so
// a job must stay safe to repeat, beside itself too. A periodic job that is about the process it runs in
// and not about the installation says `everyProcess`, and runs outside the leases.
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
// **A process that does not work a queue wakes the one that does** (#3454; ADR-0094 decision 7): its
// `kick` sends the queue's id. Every process that holds the shared lease listens (`wakeups.ts`), and
// looks at the queue if it works it. The `kick` of the one that works a queue alone sends nothing; that
// of a shared queue looks here and tells the others. A wake that is lost costs the wait for the poll.
//
// **The process stops them cleanly** (#3447; ADR-0094 decision 4): `stopBackgroundJobs` clears every
// timer, claims nothing more, gives what is in hand a limited time, puts a queue job that did not
// finish back in its queue and gives the leases back. It is a courtesy: a killed process does none of
// it, and the requeue when the single lease is next gained is still what recovers its jobs.
//
// State lives on `globalThis`, keyed by the job's id, like the Prisma and storage clients: a plain
// module-level object resets on every `next dev` hot reload, which would leave the old timers
// running and stack a second set beside them. Starting a job twice is therefore a no-op.
//
// Pure on purpose — it imports only the lease keeper, which imports nothing — so the unit suite can
// drive it with fake work and mocked timers.

import { keepLease, type LeaseKeeper, type LeaseStore, type LeaseTimes, type LeaseWords } from "./lease-keeper";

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
  readonly firstRunAfterMs: number;
  readonly everyMs: number;
  /** Whether it runs in every process, outside the lease and whatever the setting says. */
  readonly everyProcess: boolean;
}

export interface QueueWorker<T = unknown> extends JobBase {
  readonly kind: "queue";
  readonly pollEveryMs: number;
  readonly concurrency: number;
  /** Worked by every process that shares the work, not by one of them (#3534). */
  readonly shared: boolean;
  /** Have the queue drained now rather than on the next poll, by whichever process does the work.
   * Fire-and-forget. */
  kick(): void;
  /** Drain it here, if this process does the work. Does nothing before the worker has started, which
   * drains the queue itself. */
  drain(): void;
  /** Put one claimed job back in its queue: what a stop does with a job that did not finish (#3447). */
  giveBack(job: T): Promise<void>;
  /** How many jobs wait in its queue now (#3315), or null when the worker cannot say. */
  queueDepth(): Promise<number | null>;
}

export interface BootJob extends JobBase {
  readonly kind: "boot";
  /** Whether the jobs after it in the list wait for it. The start of the process never does. */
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

// ── Waking the process that does the work (#3454) ──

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
  /** A job of a shared queue, which has a claim of its own. */
  shared: boolean;
}

interface JobState {
  /** A periodic pass in flight, or how many queue jobs are. */
  running: number;
  started: boolean;
  /** A queue worker's requeue is behind it. Claiming sooner would have the job put back mid-run. */
  requeued: boolean;
  /** A queue was asked to look while every slot was taken, and no claim has begun since. */
  askedAgain: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

const globalForJobs = globalThis as unknown as {
  backgroundJobs?: Map<string, JobState>;
  backgroundJobsInHand?: Set<InHand>;
  backgroundJobsStopping?: boolean;
  /** The lease of every process that works. Without one, as in the unit suite, this process works alone. */
  backgroundJobsShared?: LeaseKeeper;
  /** The lease of the one that does what is not shared; asked for once the shared one is held. */
  backgroundJobsSingle?: LeaseKeeper;
  backgroundJobsQueues?: Map<string, QueueWorker>;
  backgroundJobsWakeups?: Wakeups;
  /** Set while this process listens for others' wakes. */
  backgroundJobsStopListening?: () => void;
};

function stopping(): boolean {
  return globalForJobs.backgroundJobsStopping === true;
}

/** Does this process hold the lease its jobs of that kind belong to? */
function holdsLease(shared: boolean): boolean {
  const all = globalForJobs.backgroundJobsShared;
  if (!all) return true;
  return shared ? all.held() : (globalForJobs.backgroundJobsSingle?.held() ?? false);
}

/** May this process claim a job or begin a pass? Asked right before each, not once per timer: a
 * process that stood still for a minute finds its timers due and its lease gone. */
function working(shared: boolean): boolean {
  return !stopping() && holdsLease(shared);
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
    state = { running: 0, started: false, requeued: false, askedAgain: false, timers: [] };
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
  { giveBack, shared = false }: { giveBack?: () => Promise<void>; shared?: boolean } = {}
): Promise<void> {
  const done = runAndRecord(tag, failure, work, timed);
  if (timed) hold({ done, giveBack, tag, shared });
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
  /**
   * Run in every process, outside the lease and with background work off too: for a job about the
   * process it runs in, such as the files on its own disk (#3450).
   */
  everyProcess?: boolean;
  run: () => Promise<JobOutcome>;
}): PeriodicJob {
  const everyProcess = spec.everyProcess ?? false;
  const tick = async () => {
    const state = stateOf(spec.id);
    if (state.running > 0 || !(everyProcess ? !stopping() : working(false))) return;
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
    everyProcess,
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
  /** Worked by every process that shares the work. Only `sharedQueue` says so: it is what claims jobs
   * one by one. */
  shared?: boolean;
  /** Put back in the queue what a previous process left mid-run; says what it did. Run at start,
   * which is when the lease was gained; unless the queue is shared, no other process is at work. */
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
}): QueueWorker<T> {
  const concurrency = spec.concurrency ?? 1;
  const shared = spec.shared ?? false;

  /** Claim the next job; one that arrives after the stop began, or once the lease is gone, goes
   * straight back: left as it is, it would say *running* until the lease changes hands again. */
  const claimWhileWorking = async (running: number): Promise<T | null> => {
    const job = await spec.claim(running);
    if (job === null || working(shared)) return job;
    await spec.giveBack(job);
    return null;
  };

  /** Fill the free slots with claimed jobs; each slot takes the next job when its own is done. */
  const drain = async (): Promise<void> => {
    const state = stateOf(spec.id);
    // A claim under way may have looked before the job this is about was there, and come back with
    // nothing: it then looks once more, or the job would wait for the poll (#3462).
    if (state.running >= concurrency) state.askedAgain = true;
    while (state.running < concurrency && state.requeued && working(shared)) {
      state.askedAgain = false;
      const running = state.running;
      state.running += 1;
      let job: T | null;
      try {
        const claiming = claimWhileWorking(running);
        hold({ done: claiming.catch(() => {}), tag: spec.tag, shared });
        job = await claiming;
      } catch (err) {
        // Claiming itself failed (a database hiccup): the next poll retries.
        state.running -= 1;
        console.error(`[${spec.tag}] worker pass failed`, err);
        return;
      }
      if (job === null) {
        state.running -= 1;
        if (state.askedAgain) continue;
        return;
      }
      const claimed = job;
      const giveBack = () => spec.giveBack(claimed);
      void runGuarded(spec.tag, "job failed", () => spec.run(claimed), { id: spec.id, kind: "queue" }, { giveBack, shared }).finally(
        () => {
          state.running -= 1;
          void drain();
        }
      );
    }
  };

  const poll = async (): Promise<void> => {
    if (!working(shared)) return;
    if (spec.onPoll) await runGuarded(spec.tag, "poll failed", spec.onPoll);
    await drain();
  };

  const worker: QueueWorker<T> = {
    kind: "queue",
    id: spec.id,
    tag: spec.tag,
    pollEveryMs: spec.pollEveryMs,
    concurrency,
    shared,
    kick() {
      const mine = backgroundJobsEnabled() && holdsLease(shared);
      if (mine) void drain();
      // While it stops, the one that works a queue alone leaves it to the next, which drains it as it
      // starts. A shared queue is the others' too, and one of them may have a place free.
      if (!mine || shared) wakeOthers(spec.id);
    },
    drain: () => void drain(),
    giveBack: (job) => spec.giveBack(job),
    async queueDepth() {
      return spec.queueDepth ? spec.queueDepth() : null;
    },
    async start() {
      const state = stateOf(spec.id);
      if (state.started) return;
      state.started = true;
      await runGuarded(spec.tag, "requeue at start failed", spec.requeueStalled);
      if (!working(shared)) return;
      state.requeued = true;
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

/** Tell the other processes that a queue has work. Fire-and-forget. */
function wakeOthers(id: string): void {
  globalForJobs.backgroundJobsWakeups?.send(id).catch((err) => {
    console.warn(`[jobs] waking the processes that work ${id} failed; their polls find the work`, err);
  });
}

// ── Boot jobs ──

export function bootJob(spec: {
  id: string;
  tag: string;
  failure: string;
  /** Whether the jobs after it wait for it; a job that reads pictures does not hold them up. */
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

/** Start the jobs in order: a boot job that waits and a queue worker's requeue are awaited before the
 * next one starts. */
async function startInOrder(jobs: readonly BackgroundJob[], shared: boolean): Promise<void> {
  for (const job of jobs) {
    if (!working(shared)) return;
    await job.start();
  }
}

/** Listen for work other processes queue, for as long as this one shares the work. */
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
    state.requeued = false;
  }
}

/**
 * How long a process that lost the single lease waits for what it has in hand before it asks for the lease
 * again. Gaining it puts every job left running back in its queue, this process's own among them, and
 * a job ended by then is not done twice. Past the wait it asks all the same: one job that hangs must
 * not keep the only process from its background work.
 */
const IN_HAND_AFTER_LOSS_MS = 60_000;

/** Resolves once nothing is in hand of what one process works. A job of a shared queue has a claim of its
 * own, and nobody puts it back for want of a lease. */
async function nothingInHand(): Promise<void> {
  for (;;) {
    const held = [...inHand()].filter((entry) => !entry.shared);
    if (held.length === 0) return;
    await Promise.allSettled(held.map((entry) => entry.done));
  }
}

const SHARED_WORDS: LeaseWords = {
  lease: "the shared lease on background work",
  othersAre: "another version's",
  gained: "this process shares the background work",
};

const SINGLE_WORDS: LeaseWords = {
  lease: "the lease on background work that is not shared",
  othersAre: "another process's",
  gained: "this process does the background work that is not shared",
};

/**
 * Start this process's background work. The jobs that belong to every process start at once. The shared
 * queues start when this process gains the shared lease, and the rest when it gains the single one too,
 * again each time it does, and they are paused while it lacks it; neither is asked for before
 * `leases.ready` has said yes. The call does not wait for that, so a process serves requests before it
 * works, and without ever working. While it holds the shared lease it listens to `leases.wakeups`, and
 * work it queues for others is sent there. With no `leases` this process works alone, and the call waits
 * for the list to be started.
 *
 * With background work off only the jobs of every process start, and it says so.
 */
export async function startBackgroundJobs(
  jobs: readonly BackgroundJob[],
  leases?: {
    shared: LeaseStore;
    single: LeaseStore;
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
  globalForJobs.backgroundJobsWakeups = leases?.wakeups;
  const ofEveryProcess = (job: BackgroundJob) => job.kind === "periodic" && job.everyProcess;
  for (const job of jobs.filter(ofEveryProcess)) await job.start();
  const leased = jobs.filter((job) => !ofEveryProcess(job));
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
  if (!leases) return startInOrder(leased, false);
  if (globalForJobs.backgroundJobsShared) return;
  const { times } = leases;
  const isShared = (job: BackgroundJob) => job.kind === "queue" && job.shared;
  const sharedQueues = leased.filter(isShared);
  const singles = leased.filter((job) => !isShared(job));
  let starting: Promise<void> = Promise.resolve();
  const shared = keepLease({
    store: leases.shared,
    words: SHARED_WORDS,
    ready: leases.ready,
    times,
    gained() {
      startListening();
      starting = startInOrder(sharedQueues, true);
      // From the first time on it is asked for whenever the shared one is held.
      globalForJobs.backgroundJobsSingle ??= keepSingleLease(leases.single, shared, singles, times);
    },
    async lost() {
      stopListening();
      pause(sharedQueues);
      await within(IN_HAND_AFTER_LOSS_MS, starting);
      pause(sharedQueues);
    },
  });
  globalForJobs.backgroundJobsShared = shared;
}

/** Hold the lease of the one process that works `jobs`, and work them while it is held. */
function keepSingleLease(
  store: LeaseStore,
  under: LeaseKeeper,
  jobs: readonly BackgroundJob[],
  times?: LeaseTimes
): LeaseKeeper {
  let starting: Promise<void> = Promise.resolve();
  return keepLease({
    store,
    words: SINGLE_WORDS,
    under,
    times,
    gained() {
      starting = startInOrder(jobs, false);
    },
    async lost() {
      pause(jobs);
      // The start may be waiting for a boot job or a requeue; it starts nothing more once it sees
      // the loss.
      await within(IN_HAND_AFTER_LOSS_MS, starting.then(nothingInHand));
      pause(jobs);
    },
  });
}

// ── Stopping ──

/** How long giving jobs back may take: with the database away, the requeue when the single lease is
 * next gained does it. */
const GIVE_BACK_WITHIN_MS = 3_000;

/** How long giving the leases back may take; not given back, they end by themselves. */
const LEASES_BACK_WITHIN_MS = 2_000;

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
 * the wait. A queue job still running then goes back to its queue. Last, the leases are given back, so
 * another process takes over at once (#3450), of an older version too if no other shares the work
 * (#3533). Never rejects.
 */
export async function stopBackgroundJobs(limitMs: number): Promise<{ finished: number; givenBack: number }> {
  globalForJobs.backgroundJobsStopping = true;
  stopListening();
  for (const state of globalForJobs.backgroundJobs?.values() ?? []) {
    for (const timer of state.timers) clearTimeout(timer);
    state.timers = [];
  }
  const answer = await finishOrGiveBack(limitMs);
  // Renewed until here, so nobody else took over what was still in hand.
  const { backgroundJobsShared: shared, backgroundJobsSingle: single } = globalForJobs;
  await within(LEASES_BACK_WITHIN_MS, Promise.all([shared?.stop(), single?.stop()]));
  return answer;
}

async function finishOrGiveBack(limitMs: number): Promise<{ finished: number; givenBack: number }> {
  const held = [...inHand()];
  if (held.length === 0) return { finished: 0, givenBack: 0 };
  console.log(`[jobs] stopping: ${held.length} in hand, up to ${Math.round(limitMs / 1000)} s to finish`);
  await within(limitMs, Promise.allSettled(held.map((entry) => entry.done)));

  const unfinished = held.filter((entry) => inHand().has(entry));
  let givenBack = 0;
  await within(
    GIVE_BACK_WITHIN_MS,
    Promise.all(
      unfinished.map(async ({ giveBack, tag, shared }) => {
        // Without the single lease its jobs are not this process's to give: another may have them in hand
        // by now. A job of a shared queue goes back on its own claim, whoever holds what.
        if (!giveBack || !(shared || holdsLease(false))) return;
        try {
          await giveBack();
          givenBack += 1;
        } catch (err) {
          console.error(`[${tag}] giving a job back failed; the next requeue recovers it`, err);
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
  stopListening();
  void globalForJobs.backgroundJobsShared?.stop();
  void globalForJobs.backgroundJobsSingle?.stop();
  globalForJobs.backgroundJobsShared = undefined;
  globalForJobs.backgroundJobsSingle = undefined;
  globalForJobs.backgroundJobsQueues = undefined;
  globalForJobs.backgroundJobsWakeups = undefined;
  globalForJobs.backgroundJobs = new Map();
  globalForJobs.backgroundJobsInHand = new Set();
  globalForJobs.backgroundJobsStopping = false;
  globalForRecorder.backgroundJobRecorder = null;
}
