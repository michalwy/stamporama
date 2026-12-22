import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type DbTransaction } from "./db";
import type { DelcampePassReport, DelcampePassState } from "./delcampe-category-catalog-rules";
import { kickQueue } from "./platform/jobs";
import { type HeldLease, LEASE_TIMES, takeLease } from "./platform/lease-keeper";
import { leaseStore } from "./platform/leases";
import type { QueueLoad } from "./platform/turns";

// One pass over Delcampe's category pages at a time, for the whole installation (#3453; ADR-0094
// decisions 6 and 8): the daily one, the one *Read it now* asks for and the one
// `pnpm delcampe:categories` makes may each be in a process of their own, and two walks of the same
// site at once is exactly the traffic the pacing exists to avoid.
//
// **The lease `delcampe-categories` is all there is to know about passes**, so its row's `holder` says
// more than who has it:
//
//   - `asked` — a pass was asked for and nobody makes it yet. The lease is free, so whoever begins a
//     pass next makes the one that was asked for;
//   - an id, while the lease lasts — that pass is running. A pass has an id of its own, not its
//     process's: two in one process are two;
//   - an id after that — the pass was cut off, by a kill for example. It is not begun again by itself:
//     how often Delcampe is read stays with the daily pass and the collector;
//   - `brought {…}` — the last pass is over, and this is what it brought.

const LEASE = "delcampe-categories";
const ASKED = "asked";
const BROUGHT = "brought ";

/** The worker's id in the job registry (`delcampe-category-worker.ts`). */
export const DELCAMPE_CATEGORY_WORKER = "delcampe-category-worker";

export class DelcampePassCutOffError extends Error {
  constructor() {
    super("The read of Delcampe's category list was cut off; the list is as it was.");
    this.name = "DelcampePassCutOffError";
  }
}

export interface DelcampePass extends HeldLease {
  /** End the pass and keep what it brought, in the transaction that writes its rows. Throws, which
   * undoes them, when its time was up: another pass may have begun. */
  finish(db: Pick<DbTransaction, "$executeRaw">, report: DelcampePassReport): Promise<void>;
  /** Give it up and ask for it again, for whichever process takes it next. */
  askAgain(): Promise<void>;
}

/** Begin a pass, or answer null while one runs. `onlyIfAsked` begins only one that was asked for. */
export async function beginDelcampePass({ onlyIfAsked = false } = {}): Promise<DelcampePass | null> {
  const id = randomUUID();
  const store = leaseStore(LEASE, { holder: id });
  const lease = await takeLease(onlyIfAsked ? { ...store, take: () => takeAsked(id) } : store);
  if (!lease) return null;
  const end = (db: Pick<DbTransaction, "$executeRaw">, says: string) => db.$executeRaw`
    UPDATE "lease" SET "holder" = ${says}, "endsAt" = now()
    WHERE "name" = ${LEASE} AND "holder" = ${id} AND "endsAt" > now()`;
  return {
    held: lease.held,
    release: lease.release,
    async finish(db, report) {
      if ((await end(db, BROUGHT + JSON.stringify(report))) === 0) throw new DelcampePassCutOffError();
    },
    async askAgain() {
      await end(prisma, ASKED);
      await lease.release();
    },
  };
}

/** The lease, for a pass that was asked for and by one statement: of two workers one makes it. */
async function takeAsked(id: string): Promise<{ term: number } | { heldForMs: number }> {
  const [taken] = await prisma.$queryRaw<{ term: number }[]>`
    UPDATE "lease" SET
      "holder" = ${id},
      "term"   = "term" + 1,
      "endsAt" = now() + ${LEASE_TIMES.lastsMs}::double precision * interval '1 millisecond'
    WHERE "name" = ${LEASE} AND "holder" = ${ASKED}
    RETURNING "term"`;
  return taken ?? { heldForMs: 0 };
}

/** Ask for a pass, which one of the processes that do background work makes. While one runs, that is the
 * one asked for. */
export async function askForDelcampePass(): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "lease" AS l ("name", "holder", "term", "endsAt") VALUES (${LEASE}, ${ASKED}, 0, now())
    ON CONFLICT ("name") DO UPDATE SET "holder" = ${ASKED} WHERE l."endsAt" <= now()`;
  kickQueue(DELCAMPE_CATEGORY_WORKER);
}

/** The queue of one: a pass that was asked for and waits, or one that somebody makes, asked for or not. */
export async function delcampePassLoad(): Promise<QueueLoad> {
  const [row] = await prisma.$queryRaw<{ asked: boolean; lasts: boolean; endsAt: Date }[]>`
    SELECT "holder" = ${ASKED} AS "asked", "endsAt" > now() AS "lasts", "endsAt" FROM "lease" WHERE "name" = ${LEASE}`;
  if (row?.asked) return { waiting: 1, since: row.endsAt, inHand: 0 };
  return { waiting: 0, since: null, inHand: row?.lasts ? 1 : 0 };
}

/** What there is to say about passes: whether one runs, and what the last one brought. */
export async function delcampePassState(): Promise<DelcampePassState> {
  const [row] = await prisma.$queryRaw<{ holder: string; lasts: boolean }[]>`
    SELECT "holder", "endsAt" > now() AS "lasts" FROM "lease" WHERE "name" = ${LEASE}`;
  if (!row) return { state: "none" };
  if (row.holder === ASKED) return { state: "asked" };
  if (row.lasts) return { state: "running" };
  if (!row.holder.startsWith(BROUGHT)) return { state: "cut-off" };
  return { state: "done", report: JSON.parse(row.holder.slice(BROUGHT.length)) as DelcampePassReport };
}
