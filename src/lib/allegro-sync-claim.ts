import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { SYNC_LOCK_TIMEOUT_MS } from "./allegro-sync-rules";
import {
  askForLease,
  LEASE_TIMES,
  type HeldLease,
  type LeaseStore,
  type LeaseTimes,
} from "./platform/lease-keeper";

/**
 * Whose turn it is to read a collection's Allegro account (#467, #3539): one reads at a time, be it the
 * sync, the event poll or *Sync now*, in whichever process. The claim is `running` and `startedAt` on the
 * collection's `allegro_sync_state`, and **it ends {@link SYNC_LOCK_TIMEOUT_MS} after `startedAt`**, in
 * every version of the app.
 *
 * It is renewed for as long as the reading goes on, and what is left of it is then only as long as a
 * lease (`platform/lease-keeper.ts`), so a process that died is noticed within half a minute. The row has
 * no column for that: `startedAt` is written as far back as leaves the claim just that long. It is by the
 * database's clock, so processes whose clocks disagree still agree on whose turn it is.
 */
function claimStore(collectionId: string, lastsMs: number): LeaseStore {
  /** `startedAt` as this claim last wrote it, in milliseconds. */
  let mine = 0;

  const ms = (n: number) => Prisma.sql`${n}::double precision * interval '1 millisecond'`;
  // `startedAt` is a timestamp without a zone, which Prisma writes and reads as UTC.
  const clock = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
  const leavingLastsMs = Prisma.sql`${clock} - ${ms(SYNC_LOCK_TIMEOUT_MS - lastsMs)}`;
  const inMs = Prisma.sql`(EXTRACT(EPOCH FROM "startedAt") * 1000)::double precision`;
  // Not only `mine` itself: a renewal whose answer was lost has moved it. Somebody else's claim, taken
  // after this one had ended, is always later than that by the whole of `lastsMs`.
  const isMine = () =>
    Prisma.sql`"collectionId" = ${collectionId} AND "running" AND ${inMs} >= ${mine} AND ${inMs} < ${mine + lastsMs}`;

  return {
    async take() {
      // Not an upsert: of two that find no row, the second would fail.
      await collectionDb(collectionId).allegroSyncState.createMany({ data: { collectionId }, skipDuplicates: true });
      const [taken] = await collectionDb(collectionId).$queryRaw<{ startedMs: number }[]>`
        UPDATE "allegro_sync_state" SET "running" = true, "startedAt" = ${leavingLastsMs}
        WHERE "collectionId" = ${collectionId}
          AND (NOT "running" OR "startedAt" IS NULL OR "startedAt" <= ${clock} - ${ms(SYNC_LOCK_TIMEOUT_MS)})
        RETURNING ${inMs} AS "startedMs"`;
      if (taken) {
        mine = taken.startedMs;
        return { term: 1 };
      }
      const [other] = await collectionDb(collectionId).$queryRaw<{ leftMs: number }[]>`
        SELECT (EXTRACT(EPOCH FROM "startedAt" + ${ms(SYNC_LOCK_TIMEOUT_MS)} - ${clock}) * 1000)::double precision AS "leftMs"
        FROM "allegro_sync_state" WHERE "collectionId" = ${collectionId} AND "running"`;
      return { heldForMs: Math.max(0, other?.leftMs ?? 0) };
    },

    async renew() {
      const [renewed] = await collectionDb(collectionId).$queryRaw<{ startedMs: number }[]>`
        UPDATE "allegro_sync_state" SET "startedAt" = ${leavingLastsMs}
        WHERE ${isMine()} RETURNING ${inMs} AS "startedMs"`;
      if (renewed) mine = renewed.startedMs;
      return renewed !== undefined;
    },

    async giveBack() {
      await collectionDb(collectionId).$executeRaw`UPDATE "allegro_sync_state" SET "running" = false WHERE ${isMine()}`;
    },
  };
}

/**
 * Claim the collection's account for one reading of it, or null while somebody else is at it.
 *
 * A claim about to end is waited for: whoever is at work renews it long before, so its process is gone.
 * It matters to a pass that takes over from a process that died, whose claim ends a moment after its
 * lease on the pass: turned away, the pass would not come round again for minutes.
 */
export async function claimAllegroAccount(
  collectionId: string,
  times: LeaseTimes = LEASE_TIMES
): Promise<HeldLease | null> {
  const store = claimStore(collectionId, times.lastsMs);
  let answer = await askForLease(store, times);
  if ("heldForMs" in answer && answer.heldForMs < times.renewEveryMs) {
    const { heldForMs } = answer;
    await new Promise((resolve) => setTimeout(resolve, heldForMs));
    answer = await askForLease(store, times);
  }
  return "held" in answer ? answer : null;
}

/** The reading was somebody else's by the time it came to its next step, and ends without a result. */
export class AllegroClaimLostError extends Error {
  constructor() {
    super("The Allegro sync was interrupted. Try again.");
    this.name = "AllegroClaimLostError";
  }
}
