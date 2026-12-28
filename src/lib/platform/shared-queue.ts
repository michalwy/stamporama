import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "../db";
import { CLOSED_TOO, ClosedError, collectionDb, instanceTaskDb, unlessClosed } from "../db-handles";
import { claimKeeper, type ClaimKeeper, type HeldClaim } from "./claim-keeper";
import { LoggableError } from "./error-text";
import { queueWorker, type JobOutcome, type QueueWorker, type TakenJob } from "./jobs";
import { LEASE_TIMES, now, type LeaseTimes } from "./lease-keeper";
import { processId } from "./process-id";
import { classOf, type JobClass } from "./job-classes";
import {
  firstInLine,
  hasRoom,
  inTurn,
  loadOf,
  most,
  type Hands,
  type InLine,
  type InQueue,
  type Lane,
  type Places,
  type QueueLine,
  type Taken,
  type Waiting,
} from "./turns";
import { logError, logInfo } from "./server-log";

// A queue that every working process takes jobs from (#3534; ADR-0097 decisions 1 to 5 and 8).
//
// The registry (`jobs.ts`) runs it like any other queue: it asks for a job, runs it, gives it back at a
// stop. What this file adds is that several processes ask at once:
//
// - **a claim per job**, a row of `lease` called `job/<queue>/<collection>/<job>`, written in the
//   transaction that marks the job as running and deleted after its outcome is written. So no job runs
//   without one, and one whose claim has ended was left by a process that is gone: any process puts it
//   back in its queue. Each claim has a holder of its own, so whatever is conditional on it is
//   conditional on this very claim. Its `term` counts how often the job was taken since it last ended
//   properly;
// - **lanes**, for what must not run beside each other: at most so many jobs of a collection, or of the
//   installation, in hand in all processes, counted in the claim's transaction, under a lock that is tried and never
//   waited for. A job keeps its place when its claim ends, until it is back in its queue (#3535): the next one of
//   the lane never overtakes it. A queue without one gives whoever is alone every process there is (#3724);
// - **classes and turns** (`job-classes.ts`, `turns.ts`): whose job is next. The holder of a claim ends in
//   its job's class, which is how a lane knows what its places are taken by.
//
// **A closed collection's jobs wait** (#3485): none is found or taken. One that is running when its
// collection is closed fails at its next question to the database, and goes back in the queue like one
// whose process died; the bookkeeping of claims reaches closed collections too, so that such a claim
// never stands in a lane, and never keeps the others from being put back.
//
// A claim does not promise that a job runs once: a process can stand still past its end and finish
// anyway. What a job writes at its end is therefore conditional on its row still being the one that was
// claimed, here as everywhere.

/** Which jobs a queue looks at: a test's own, in a database it shares with other tests. */
export interface Narrowing {
  collectionId?: { in: string[] };
}

/** What is to be taken: a job of this class and of no other. A queue whose jobs are all of one class need
 * not look at it. */
export interface Taking {
  class: JobClass;
  now: Date;
}

/** A job marked as running. */
export interface RunningJob {
  job: string;
  collectionId: string;
}

/** What a job that is taken says beside itself, for the picture of what runs (#3636). */
export interface Asked {
  /** When it was asked for. */
  queuedAt: Date;
  /** How often it has been tried, this time counted, where its table keeps that. */
  attempts?: number;
}

/** The jobs of one table, by the queries that say what is waiting and move a job on. */
export interface JobsOf<T> {
  /** The jobs that could start now, by collection. Not what is not due yet, and not what waits for
   * something else: an autoscaler counts these (`load`). */
  waiting(only: Narrowing): Promise<Waiting[]>;
  /**
   * The query for every job that stands in the queue, for the picture of what comes next (#3636): a row each,
   * with the columns of `STANDING`. Those that are not `later` are the ones `waiting` counts. A job that was
   * asked for ahead of time is in it only once its time has come. **It names nothing else of a job**: `id` is
   * the one of `idOf`, and is not passed on.
   */
  standing(now: Date): Prisma.Sql | Promise<Prisma.Sql>;
  /**
   * Take the collection's next job of a class: mark it as running, on condition that it still waits, and answer
   * it. Null when there is none. Nobody else takes one of the collection's meanwhile.
   */
  take(tx: DbTransaction, collectionId: string, taking: Taking): Promise<(T & Asked) | null>;
  /** The job's id, which is the last part of its claim's name. */
  idOf(job: T): string;
  /** Does the job's row still say that this run of it goes on? */
  goesOn(job: T): Promise<boolean>;
  /** The jobs marked as running, claimed or not. */
  running(only: Narrowing): Promise<RunningJob[]>;
  /** Put a job that says it is running back in the queue. False when it does not say so any more. */
  putBack(tx: DbTransaction, job: string): Promise<boolean>;
  /** End a job that says it is running as failed, because it stopped every process that took it. */
  giveUp(tx: DbTransaction, job: string): Promise<boolean>;
  /** Do the job and record its outcome. `held` says whether it is still this process's; ask it before
   * whatever must not be done twice. */
  run(job: T, held: () => boolean): Promise<JobOutcome>;
  queueDepth(): Promise<number>;
}

export interface SharedQueueSpec<T> extends JobsOf<T> {
  id: string;
  tag: string;
  pollEveryMs: number;
  /** What classes its jobs may have. Which one a job has is its row's to say (`waiting`). */
  classes: readonly JobClass[];
  /** Jobs at a time in one process. */
  slots: Places;
  /** Jobs at a time in one collection, or in the whole installation, in all processes together. Without it,
   * as many as they have slots: what must not run beside what is then for `take` to see from the rows,
   * which say *running* until a dead process's job is put back. */
  lane?: Lane;
  onPoll?: () => Promise<void>;
}

/** The columns of `standing`:
 *
 * - `collectionId`, `id` and `priority`, the number of its class;
 * - `behind`: 0, or more for jobs that their collection's others of the class go before;
 * - `turn`: the time by which `take` orders them, before `id`;
 * - `queuedAt`, when it was asked for, and `since`, when it could start;
 * - `attempts`: how often it was tried, or null where the table does not count;
 * - `later`: it cannot start now, and `until`: when it can, or null when it waits for something else.
 */
const STANDING = Prisma.sql`"collectionId", "id", "priority", "behind", "turn", "queuedAt", "since", "attempts", "later", "until"`;

interface StandingRow {
  collectionId: string;
  priority: number;
  queuedAt: Date;
  since: Date;
  attempts: number;
  later: boolean;
  until: Date | null;
  all: number;
}

/** A job and the claim on it. */
interface Claimed<T> {
  job: T;
  name: string;
  claim: HeldClaim;
  taken: TakenJob;
}

/** Taken this often without ending, a job is given up: it stops whatever process takes it. */
const TAKEN_AT_MOST = 3;

/** What the holder of a claim is called once its job is back in the queue. The row stays, to count, until
 * the job is taken again. */
const RETURNED = "returned";

/** A claim is a few short statements; one that takes longer is given up, and the next poll tries again. */
const CLAIM_LIMITS = { maxWait: 10_000, timeout: 10_000 };
/** How long a claim waits for a row that somebody else has locked. */
const LOCK_WAIT_MS = 200;
/** How often a process comes back to a collection in which another was just taking a job. */
const TRIES = 5;
const TRY_AGAIN_AFTER_MS = 25;

const globalForQueues = globalThis as unknown as {
  sharedQueueClaims?: ClaimKeeper;
  sharedQueueTimes?: LeaseTimes;
  sharedQueueClaimNo?: number;
};

/** The times of this process's claims. For tests, and before the first of them. */
export function setClaimTimes(times: LeaseTimes): void {
  globalForQueues.sharedQueueTimes = times;
}

const times = () => globalForQueues.sharedQueueTimes ?? LEASE_TIMES;

const claims = () =>
  (globalForQueues.sharedQueueClaims ??= claimKeeper(async (holders, lastsMs) => {
    const renewed = await prisma.$queryRaw<{ holder: string }[]>`
      UPDATE "lease" SET "endsAt" = now() + ${lastsMs}::double precision * interval '1 millisecond'
      WHERE "holder" = ANY(${holders}) AND "endsAt" > now()
      RETURNING "holder"`;
    return renewed.map((row) => row.holder);
  }, times()));

/** A name no other claim has or will have. */
const newHolder = (jobClass: JobClass) =>
  `${processId()}/${(globalForQueues.sharedQueueClaimNo = (globalForQueues.sharedQueueClaimNo ?? 0) + 1)}/${jobClass}`;

/** Whether a claim is on a job that nobody waits for at the screen. One of a version that did not say
 * counts as such. */
const IS_LOW = Prisma.sql`"holder" NOT LIKE '%/interactive'`;

const inHandOf = (rows: readonly Hands[]) => rows.reduce((sum, { inHand }) => sum + inHand, 0);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** PostgreSQL's *lock_not_available*, however deep Prisma wraps it. */
function rowIsLocked(err: unknown): boolean {
  return err instanceof Error && /55P03|lock timeout/.test(`${err.message} ${JSON.stringify(err)}`);
}

export function sharedQueue<T>(spec: SharedQueueSpec<T>, only: Narrowing = {}): QueueWorker<Claimed<T>> {
  const lane: Lane = spec.lane ?? { any: Infinity };
  const ofQueue = `job/${spec.id}/`;
  const ofCollection = (collectionId: string) => `${ofQueue}${collectionId}/`;
  const ofLane = (collectionId: string) => (lane.of === "installation" ? ofQueue : ofCollection(collectionId));
  const looksIn = (collectionId: string) => !only.collectionId || only.collectionId.in.includes(collectionId);
  const collectionOf = (name: string) => name.split("/")[2];
  const jobOf = (name: string) => name.slice(ofCollection(collectionOf(name)).length);

  /** Whom this process has served: people and collections by their ids, each with the number of the turn. */
  const served = new Map<string, number>();
  let turn = 0;
  /** What it raised, for `inTurn`. */
  const raised = new Map<JobClass, number>();
  let justRaised = false;

  /** The claims this process holds on jobs that are not `interactive`, and how many it is asking for. */
  const lowHere = new Set<string>();
  let asking = 0;

  /** The collections that wait or have jobs in hand, whose they are, and how many. A closed one's still take
   * their place in the installation's lane. */
  async function hands(waiting: readonly Waiting[]): Promise<Hands[]> {
    const ids = waiting.map((row) => row.collectionId);
    return instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<Hands[]>`
      WITH held AS (
        SELECT split_part("name", '/', 3) AS id, count(*)::int AS n
        FROM "lease" WHERE starts_with("name", ${ofQueue}) AND "holder" <> ${RETURNED} GROUP BY 1
      )
      SELECT c."id" AS "collectionId", c."ownerId" AS "person", COALESCE(held.n, 0) AS "inHand"
      FROM "collection" c LEFT JOIN held ON held.id = c."id"
      WHERE c."id" = ANY(${ids}) OR held.id IS NOT NULL`;
  }

  /** Take a job of one collection, or say why there is none: its lane is full or it has no more, or
   * somebody else is taking one there at this moment, or has since `seen`, what its person was seen to have in
   * hand. Processes that look at the same moment see the same, and would all serve the same person (#3724). */
  async function takeIn(next: InLine, seen: readonly Hands[] | null): Promise<Claimed<T> | "none" | "busy"> {
    const { collectionId } = next;
    const beside = ofLane(collectionId);
    const { lastsMs } = times();
    const holder = newHolder(next.class);
    const asked = now();
    let taken: Omit<Claimed<T>, "claim"> | "none" | "busy";
    try {
      taken = await collectionDb(collectionId).$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<{ taken: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${beside}, 0)) AS "taken",
                 set_config('lock_timeout', ${`${LOCK_WAIT_MS}ms`}, true)`;
        if (!lock.taken) return "busy";
        const [{ theirs, ...inLane }] = await tx.$queryRaw<(Taken & { theirs: number })[]>`
          SELECT (count(*) FILTER (WHERE starts_with("name", ${beside})))::int AS "all",
                 (count(*) FILTER (WHERE starts_with("name", ${beside}) AND ${IS_LOW}))::int AS "low",
                 (count(*) FILTER (WHERE split_part("name", '/', 3) = ANY(${(seen ?? []).map((row) => row.collectionId)})))::int AS "theirs"
          FROM "lease" WHERE starts_with("name", ${ofQueue}) AND "holder" <> ${RETURNED}`;
        if (!hasRoom(lane, inLane, next)) return "none";
        if (seen && theirs > inHandOf(seen)) return "busy";
        const job = await spec.take(tx, collectionId, { class: next.class, now: new Date() });
        if (job === null) return "none";
        const name = ofCollection(collectionId) + spec.idOf(job);
        // A claim that still runs is one whose job was queued afresh in the middle of its run. That run
        // finds its row changed and writes nothing, and it did not die, so the count begins anew.
        const [{ term }] = await tx.$queryRaw<{ term: number }[]>`
          INSERT INTO "lease" AS l ("name", "holder", "term", "endsAt")
          VALUES (${name}, ${holder}, 1, now() + ${lastsMs}::double precision * interval '1 millisecond')
          ON CONFLICT ("name") DO UPDATE SET
            "holder" = EXCLUDED."holder",
            "term"   = CASE WHEN l."holder" = ${RETURNED} THEN l."term" + 1 ELSE 1 END,
            "endsAt" = EXCLUDED."endsAt"
          RETURNING l."term"`;
        return { job, name, taken: { class: next.class, queuedAt: job.queuedAt, attempt: job.attempts ?? term } };
      }, CLAIM_LIMITS);
    } catch (err) {
      if (rowIsLocked(err)) return "busy";
      // Closed since it was found.
      if (err instanceof ClosedError) return "none";
      throw err;
    }
    if (typeof taken === "string") return taken;
    if (next.class !== "interactive") lowHere.add(holder);
    return { ...taken, claim: claims().keep(holder, asked) };
  }

  /** `running` jobs are in hand here or being asked for, this one not counted. */
  async function claimNext(running: number): Promise<Claimed<T> | null> {
    asking += 1;
    try {
      return await lookFor(running);
    } finally {
      asking -= 1;
    }
  }

  async function lookFor(running: number): Promise<Claimed<T> | null> {
    // What is being asked for beside this may turn out to be anything, so it counts as low.
    const roomHere = (job: InLine) => hasRoom(spec.slots, { all: running, low: lowHere.size + asking - 1 }, job);
    for (let tries = 1; ; tries += 1) {
      const waiting = await spec.waiting(only);
      if (waiting.length === 0) return null;
      let busy = false;
      const holding = await hands(waiting);
      const raising = { justDid: justRaised, last: raised };
      const at = new Date();
      // How many of a lane's jobs are low is asked in the claim; here only what is full anyway is passed over.
      const mayStart = (job: InLine) =>
        roomHere(job) && hasRoom(lane, { all: lane.of === "installation" ? inHandOf(holding) : job.inHand, low: 0 }, job);
      const tried = new Set<string>();
      const nameOf = (job: InLine) => `${job.collectionId}/${job.class}`;
      const nobodyElseWaits = waiting.every(({ collectionId }) => collectionId === waiting[0].collectionId);
      for (;;) {
        const next = inTurn(waiting, holding, served, raising, at).find((job) => !tried.has(nameOf(job)) && mayStart(job));
        if (!next) break;
        tried.add(nameOf(next));
        // Whoever is alone is not passed over, and the last try takes what there is: better than an idle place.
        const isSure = nobodyElseWaits || tries === TRIES;
        const taken = await takeIn(next, isSure ? null : holding.filter(({ person }) => person === next.person));
        if (taken === "busy") {
          busy = true;
          // Somebody is taking one there, which counts when it is asked whose turn it is now.
          for (const row of holding) if (row.collectionId === next.collectionId) row.inHand += 1;
        } else if (taken !== "none") {
          turn += 1;
          served.set(next.person, turn).set(next.collectionId, turn);
          justRaised = next.raised;
          if (next.raised) raised.set(next.class, turn);
          return taken;
        }
      }
      if (!busy || tries === TRIES) return null;
      // Whoever was there takes one job and is gone. At different moments, so two do not meet for ever.
      await pause(TRY_AGAIN_AFTER_MS * (1 + Math.random()));
    }
  }

  /** The job has ended, or its run is over without an outcome: then its claim ends as a dead process's
   * does, and the job goes back, or is given up when that happens every time. */
  async function finish({ job, name, claim }: Omit<Claimed<T>, "taken">): Promise<void> {
    try {
      // Of a closed collection it cannot be asked, and then it has not ended: whatever ends it asks too.
      if ((await unlessClosed(() => spec.goesOn(job))) ?? true) {
        await prisma.$executeRaw`UPDATE "lease" SET "endsAt" = now() WHERE "name" = ${name} AND "holder" = ${claim.holder}`;
      } else {
        await prisma.$executeRaw`DELETE FROM "lease" WHERE "name" = ${name} AND "holder" = ${claim.holder}`;
      }
    } catch (err) {
      logError(`[${spec.tag}] ending the claim on ${name} failed; it ends by itself`, err);
    } finally {
      lowHere.delete(claim.holder);
      claim.drop();
    }
  }

  /** Put back what processes that are gone left running, and give up what stopped every one of them. */
  async function putBackEnded(): Promise<void> {
    const ended = await prisma.$queryRaw<{ name: string; holder: string; term: number }[]>`
      SELECT "name", "holder", "term" FROM "lease"
      WHERE starts_with("name", ${ofQueue}) AND "endsAt" <= now() AND "holder" <> ${RETURNED}
        AND "holder" <> ALL(${claims().holders()})`;
    for (const { name, holder, term } of ended) {
      if (!looksIn(collectionOf(name))) continue;
      const job = jobOf(name);
      const what = await collectionDb(collectionOf(name), CLOSED_TOO).$transaction(async (tx) => {
        // Conditional on the claim that was read, so of several processes one does it, and none to a job
        // that somebody has taken again since.
        const won = await tx.$executeRaw`
          UPDATE "lease" SET "holder" = ${RETURNED} WHERE "name" = ${name} AND "holder" = ${holder} AND "endsAt" <= now()`;
        if (won === 0) return null;
        if (term < TAKEN_AT_MOST && (await spec.putBack(tx, job))) return "put back";
        // Given up, or it had ended after all: nothing is left to count.
        const givenUp = term >= TAKEN_AT_MOST && (await spec.giveUp(tx, job));
        await tx.$executeRaw`DELETE FROM "lease" WHERE "name" = ${name}`;
        return givenUp ? "given up" : null;
      }, CLAIM_LIMITS);
      if (what === "put back") logInfo(`[${spec.tag}] ${job} is back in the queue: the process that had it is gone`);
      if (what === "given up") logError(`[${spec.tag}] ${job} is given up: it stopped ${term} processes`);
    }
  }

  /** Put back what runs without a claim. A version that writes none does not work beside this one
   * (`SHARING_GENERATION`), so it is gone. */
  async function putBackUnclaimed(): Promise<void> {
    for (const { job, collectionId } of await spec.running(only)) {
      const name = ofCollection(collectionId) + job;
      const back = await collectionDb(collectionId, CLOSED_TOO).$transaction(async (tx) => {
        if ((await claimOn(tx, name)) || !(await spec.putBack(tx, job))) return false;
        // A job and its claim are written together, so one that was taken in between has one by now.
        if (await claimOn(tx, name)) throw new Error(`${name} was taken in the meantime.`);
        return true;
      }, CLAIM_LIMITS);
      if (back) logInfo(`[${spec.tag}] ${job} is back in the queue: a version that claims nothing left it running`);
    }
  }

  const claimOn = async (tx: DbTransaction, name: string) => (await tx.lease.count({ where: { name } })) > 0;

  /** Forget claims of jobs that ended while they waited to be taken again. */
  const forgetReturned = () => prisma.$executeRaw`
    DELETE FROM "lease"
    WHERE starts_with("name", ${ofQueue}) AND "holder" = ${RETURNED} AND "endsAt" < now() - interval '1 day'`;

  /** The queue job by job (#3636). Which jobs come first is asked for each collection and class, as many as
   * are wanted of all; whose turn it is among them is then `firstInLine`'s to say. A closed collection's jobs are
   * left out, as they are not taken. */
  async function lineOf(atMost: number): Promise<QueueLine> {
    const at = new Date();
    const rows = await instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<StandingRow[]>`
      WITH "standing" AS (SELECT ${STANDING} FROM (${await spec.standing(at)}) AS "of_queue"),
      "ranked" AS (
        SELECT *, (count(*) OVER (PARTITION BY "later"))::int AS "all",
               row_number() OVER (
                 PARTITION BY "later", CASE WHEN NOT "later" THEN "collectionId" END, CASE WHEN NOT "later" THEN "priority" END
                 ORDER BY "until" NULLS LAST, "behind", "turn", "id"
               ) AS "nth"
        FROM "standing"
        WHERE "collectionId" NOT IN (SELECT "id" FROM "closed_collection")
          ${only.collectionId ? Prisma.sql`AND "collectionId" = ANY(${only.collectionId.in})` : Prisma.empty}
      )
      SELECT r."collectionId", r."priority", r."queuedAt", r."since", r."later", r."until", r."all",
             COALESCE(r."attempts", l."term", 0) AS "attempts"
      FROM "ranked" r
      LEFT JOIN "lease" l ON l."name" = ${ofQueue} || r."collectionId" || '/' || r."id" AND l."holder" = ${RETURNED}
      WHERE r."nth" <= ${atMost}
      ORDER BY r."until" NULLS LAST, r."behind", r."turn", r."id"`;
    const jobs = rows.map((row) => ({
      later: row.later,
      until: row.until,
      collectionId: row.collectionId,
      class: classOf(row.priority),
      queuedAt: row.queuedAt,
      since: row.since,
      attempt: row.attempts + 1,
    }));
    const waiting: InQueue[] = jobs.filter((job) => !job.later);
    const count = (later: boolean) => rows.find((row) => row.later === later)?.all ?? 0;
    const holding = await hands(waiting.map((job) => ({ ...job, jobs: 1 })));
    const said = ({ class: jobClass, queuedAt, attempt }: InQueue) => ({ class: jobClass, queuedAt, attempt });
    return {
      waiting: count(false),
      next: firstInLine(waiting, holding, atMost, at).map(said),
      later: count(true),
      putOff: jobs.filter((job) => job.later).map((job) => ({ ...said(job), until: job.until })),
    };
  }

  return queueWorker<Claimed<T>>({
    id: spec.id,
    tag: spec.tag,
    classes: spec.classes,
    pollEveryMs: spec.pollEveryMs,
    concurrency: most(spec.slots, "interactive"),
    async putInOrder() {
      await putBackEnded();
      await putBackUnclaimed();
      await forgetReturned();
    },
    claim: claimNext,
    taken: ({ taken }) => taken,
    async run({ job, name, claim }) {
      try {
        return await spec.run(job, claim.held);
      } catch (err) {
        if (!(err instanceof ClosedError)) throw err;
        logInfo(`[${spec.tag}] ${spec.idOf(job)} stopped: its collection has been closed`);
        return { failedBy: new LoggableError("Its collection has been closed.") };
      } finally {
        await finish({ job, name, claim });
      }
    },
    async giveBack({ job, name, claim }) {
      lowHere.delete(claim.holder);
      await collectionDb(collectionOf(name), CLOSED_TOO).$transaction(async (tx) => {
        const own = await tx.$executeRaw`DELETE FROM "lease" WHERE "name" = ${name} AND "holder" = ${claim.holder}`;
        if (own === 1) await spec.putBack(tx, spec.idOf(job));
      }, CLAIM_LIMITS);
      claim.drop();
    },
    queueDepth: () => spec.queueDepth(),
    async load() {
      const waiting = await spec.waiting(only);
      const holding = await hands(waiting);
      return loadOf(waiting, holding.filter((row) => looksIn(row.collectionId)), lane);
    },
    line: lineOf,
    async onPoll() {
      await putBackEnded();
      await spec.onPoll?.();
    },
  });
}
