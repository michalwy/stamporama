import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type Db } from "../db";
import { LEASE_TIMES, msSince, now, type LeaseStore } from "./lease-keeper";
import { processId } from "./process-id";

// Leases in the database (#3450; ADR-0094 decision 6): one row per name, saying who holds it, in which
// term, and until when. The table is the installation's own and belongs to no collection. What a
// holder does with a lease is `lease-keeper.ts`.
//
// **The clock is the database's**, for taking and for renewing, so processes whose clocks disagree
// still agree on who holds it. **One statement decides**: an insert that finds the row updates it only
// if its time is up, so of two processes asking at once one gets it.
//
// The holder counts from before it asked and the database from when the question arrived, so by the
// holder's own count its time always ends first.
//
// **The background work has one that its processes hold together** (`backgroundWorkLease`; #3533, ADR-0097
// decision 7), which keeps out a version that must not work beside them. Who does which piece of it is
// said by leases of their own: a claim for each job (`shared-queue.ts`), and one for each pass (`dueLeaseStore`).

/**
 * The lease on background work: queues, periodic passes and one-time passes (`jobs.ts`). A version from
 * before the work was shared holds it alone, under a process's id, and puts every running job back in its
 * queue when it gets it.
 */
export const BACKGROUND_WORK_LEASE = "background-work";

/**
 * Part of the name under which the processes that share the work hold its lease, so processes of two
 * generations keep each other out: the new ones wait until the last old one has stopped. **Raise it with
 * a change after which this version and the one before must not work at the same time**: one that moves a
 * queue or a pass from one lease to another, that names claims differently, or that changes when a
 * running job is known to be nobody's. Most changes are none of these, and then both versions work.
 */
export const SHARING_GENERATION = 7;

/** The part of the client a lease needs, so a test can hold one from a second client. */
type LeaseDb = Pick<Db, "$queryRaw" | "$executeRaw">;

/** A process's way to it. A test names its own, and stands for a process or a generation. */
export function backgroundWorkLease(
  name = BACKGROUND_WORK_LEASE,
  {
    process = processId(),
    generation = SHARING_GENERATION,
    lastsMs = LEASE_TIMES.lastsMs,
  }: { process?: string; generation?: number; lastsMs?: number } = {}
): LeaseStore {
  return sharedLeaseStore(name, { process, holder: `shared:${generation}`, lastsMs });
}

/** The rows that say which processes hold a shared lease begin with this. */
const processesOf = (name: string) => `${name}/process/`;

/** How many processes share the background work now. One that was killed counts until its half minute is over. */
export async function countProcessesAtWork(name = BACKGROUND_WORK_LEASE): Promise<number> {
  const [{ processes }] = await prisma.$queryRaw<{ processes: number }[]>`
    SELECT count(*)::int AS "processes" FROM "lease"
    WHERE starts_with("name", ${processesOf(name)}) AND "endsAt" > now()`;
  return processes;
}

/**
 * A lease that several processes hold together, under one name of a holder. Each has a row beside it
 * that says it is there, under `<name>/process/`, and the last one to give it back ends it.
 *
 * Its term grows when it was free, and stays while somebody holds it: a process that joins the others
 * takes nothing from them.
 */
function sharedLeaseStore(
  name: string,
  { process, holder, lastsMs }: { process: string; holder: string; lastsMs: number }
): LeaseStore {
  const present = processesOf(name);
  const mine = present + process;
  return {
    async take() {
      const [current] = await prisma.$queryRaw<{ free: boolean; leftMs: number }[]>`
        SELECT "endsAt" <= now() OR "holder" = ${holder} AS "free",
               (EXTRACT(EPOCH FROM "endsAt" - now()) * 1000)::double precision AS "leftMs"
        FROM "lease" WHERE "name" = ${name}`;
      if (current && !current.free) return { heldForMs: current.leftMs };
      // First that it is there and then the lease: one that stops in between sees it and leaves the
      // lease be, or has ended the lease before it is taken here.
      await prisma.$executeRaw`
        INSERT INTO "lease" ("name", "holder", "term", "endsAt")
        VALUES (${mine}, ${holder}, 1, now() + ${lastsMs}::double precision * interval '1 millisecond')
        ON CONFLICT ("name") DO UPDATE SET "holder" = EXCLUDED."holder", "endsAt" = EXCLUDED."endsAt"`;
      const [taken] = await prisma.$queryRaw<{ term: number }[]>`
        INSERT INTO "lease" AS l ("name", "holder", "term", "endsAt")
        VALUES (${name}, ${holder}, 1, now() + ${lastsMs}::double precision * interval '1 millisecond')
        ON CONFLICT ("name") DO UPDATE SET
          "holder" = EXCLUDED."holder",
          "term"   = CASE WHEN l."endsAt" > now() THEN l."term" ELSE l."term" + 1 END,
          "endsAt" = EXCLUDED."endsAt"
        WHERE l."endsAt" <= now() OR l."holder" = EXCLUDED."holder"
        RETURNING l."term"`;
      if (!taken) return { heldForMs: lastsMs };
      // Processes that were killed said nothing as they went.
      await prisma.$executeRaw`
        DELETE FROM "lease" WHERE starts_with("name", ${present}) AND "endsAt" < now() - interval '1 day'`;
      return taken;
    },

    async renew(term) {
      const renewed = await prisma.$executeRaw`
        UPDATE "lease" SET "endsAt" = now() + ${lastsMs}::double precision * interval '1 millisecond'
        WHERE "holder" = ${holder}
          AND ("name" = ${mine} OR ("name" = ${name} AND "term" = ${term} AND "endsAt" > now()))`;
      return renewed === 2;
    },

    async giveBack(term) {
      // The lease's row is locked first, and the others are looked for in a statement after that one:
      // each statement sees what was committed before it began, so of two that stop at once the second
      // finds nobody and ends the lease.
      await prisma.$transaction([
        prisma.$queryRaw`SELECT 1 AS "locked" FROM "lease" WHERE "name" = ${name} FOR UPDATE`,
        prisma.$executeRaw`DELETE FROM "lease" WHERE "name" = ${mine}`,
        prisma.$executeRaw`
          UPDATE "lease" SET "endsAt" = now()
          WHERE "name" = ${name} AND "holder" = ${holder} AND "term" = ${term} AND "endsAt" > now()
            AND NOT EXISTS (
              SELECT 1 FROM "lease" AS other
              WHERE starts_with(other."name", ${present}) AND other."holder" = ${holder} AND other."endsAt" > now()
            )`,
      ]);
    },
  };
}

export function leaseStore(
  name: string,
  {
    holder = processId(),
    lastsMs = LEASE_TIMES.lastsMs,
    db = prisma,
  }: { holder?: string; lastsMs?: number; db?: LeaseDb } = {}
): LeaseStore {
  return {
    async take() {
      // Read first: a process that waits looks every two seconds, and should not write as often.
      const [current] = await db.$queryRaw<{ free: boolean; leftMs: number }[]>`
        SELECT "endsAt" <= now() OR "holder" = ${holder} AS "free",
               (EXTRACT(EPOCH FROM "endsAt" - now()) * 1000)::double precision AS "leftMs"
        FROM "lease" WHERE "name" = ${name}`;
      if (current && !current.free) return { heldForMs: current.leftMs };
      // Its own lease is taken anew rather than waited for: an answer that was lost on the way leaves
      // a holder that does not know it is one. The term grows, so nothing of the old one still counts.
      const [taken] = await db.$queryRaw<{ term: number }[]>`
        INSERT INTO "lease" AS l ("name", "holder", "term", "endsAt")
        VALUES (${name}, ${holder}, 1, now() + ${lastsMs}::double precision * interval '1 millisecond')
        ON CONFLICT ("name") DO UPDATE SET
          "holder" = EXCLUDED."holder",
          "term"   = l."term" + 1,
          "endsAt" = EXCLUDED."endsAt"
        WHERE l."endsAt" <= now() OR l."holder" = EXCLUDED."holder"
        RETURNING l."term"`;
      // Somebody else was quicker, and has all of it ahead.
      return taken ?? { heldForMs: lastsMs };
    },

    async renew(term) {
      const renewed = await db.$executeRaw`
        UPDATE "lease" SET "endsAt" = now() + ${lastsMs}::double precision * interval '1 millisecond'
        WHERE "name" = ${name} AND "holder" = ${holder} AND "term" = ${term} AND "endsAt" > now()`;
      return renewed === 1;
    },

    async giveBack(term) {
      await db.$executeRaw`
        UPDATE "lease" SET "endsAt" = now()
        WHERE "name" = ${name} AND "holder" = ${holder} AND "term" = ${term} AND "endsAt" > now()`;
    },
  };
}

/**
 * The lease on work that is due once in `everyMs` (`when-due.ts`). Given back, it does not end now but
 * when the work is **next due**, counted from when this store was made; work that took longer than that
 * passes over the turns it took. With 0 it ends now. One that ended while the work went on, as in a
 * process that stood still, is moved all the same if nobody has taken it since: the work is done.
 */
export function dueLeaseStore(name: string, everyMs: number, lastsMs = LEASE_TIMES.lastsMs): LeaseStore {
  const begun = now();
  // Not the process's own name, under which it would get the lease again before the work is due.
  const holder = `${processId()}/${randomUUID()}`;
  return {
    ...leaseStore(name, { holder, lastsMs }),
    async giveBack(term) {
      const leftMs = everyMs === 0 ? 0 : everyMs - (msSince(begun) % everyMs);
      await prisma.$executeRaw`
        UPDATE "lease" SET "endsAt" = now() + ${leftMs}::double precision * interval '1 millisecond'
        WHERE "name" = ${name} AND "holder" = ${holder} AND "term" = ${term}`;
    },
  };
}
