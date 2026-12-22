import "server-only";
import { prisma, type Db } from "../db";
import { LEASE_TIMES, type LeaseStore } from "./lease-keeper";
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

/** The lease on queues, periodic passes and one-time passes (`jobs.ts`). */
export const BACKGROUND_WORK_LEASE = "background-work";

/** The part of the client a lease needs, so a test can hold one from a second client. */
type LeaseDb = Pick<Db, "$queryRaw" | "$executeRaw">;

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
