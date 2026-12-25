import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type Db } from "./db";
import { rateLimitDigest, rateLimitVerdict, type RateLimitResult } from "./rate-limit";
import { logError } from "./platform/server-log";

// Counting a rate limit, in the database (#3449; ADR-0094 §9). What the limits are for, and what a
// count means, is `rate-limit.ts`.
//
// It used to be a map in the process's memory. Two copies of the app then allowed twice as much, and
// a restart forgot every count.
//
// **One statement decides**: the insert and the update of `ON CONFLICT` are one atomic step, so many
// requests at once, from one process or several, are let through exactly as often as the limit says.
// **The clock is the database's**, so copies whose clocks disagree still share one window.

/** The part of the client counting needs, so a test can count from a second one. */
type CountingDb = Pick<Db, "$queryRaw" | "$executeRaw">;

/** A window as the database's clock sees it. */
type WindowState = { count: number; remainingMs: number };

/** How many ended windows one sweep deletes at most, so no request ever pays for a long backlog. */
const SWEEP_LIMIT = 1000;

/** Set apart by `resetRateLimits`; empty in the app, which has one set of counts. */
let countedApart = "";

/** The stored form of `key`, as this process counts it. */
export function storedRateLimitKey(key: string): string {
  return rateLimitDigest(countedApart + key);
}

/**
 * Count one hit against `key` and say whether it is allowed.
 *
 * `key` should name **what is being protected and who is knocking**, in that order — the caller
 * composes it, because only the caller knows which of the two matters. The share page keys on the
 * client address so that one partner refreshing does not lock out another.
 *
 * **A hit that cannot be counted is allowed**, and the failure logged: a limiter must not be what
 * takes a page down.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  db: CountingDb = prisma
): Promise<RateLimitResult> {
  let hit: WindowState;
  try {
    [hit] = await db.$queryRaw<[WindowState]>`
      INSERT INTO "rate_limit_window" AS w ("key", "count", "endsAt")
      VALUES (${storedRateLimitKey(key)}, 1, now() + ${windowMs}::double precision * interval '1 millisecond')
      ON CONFLICT ("key") DO UPDATE SET
        "count"  = CASE WHEN w."endsAt" <= now() THEN 1 ELSE w."count" + 1 END,
        "endsAt" = CASE WHEN w."endsAt" <= now() THEN EXCLUDED."endsAt" ELSE w."endsAt" END
      RETURNING w."count", (EXTRACT(EPOCH FROM w."endsAt" - now()) * 1000)::double precision AS "remainingMs"`;
  } catch (error) {
    logError("[rate-limit] a request could not be counted, and was let through", error);
    return { ok: true, retryAfter: 0 };
  }
  // A first hit is a window beginning, which is when the ended ones go: often enough that the table
  // holds little more than the clients of the last few minutes, and never on the busy path.
  if (hit.count === 1) await sweepEndedWindows(db);
  return rateLimitVerdict(hit.count, limit, hit.remainingMs);
}

/**
 * Whether `key` has a hit left, **without counting one**. For a caller that learns only later whether
 * this request is one to count: it asks here first, and calls {@link rateLimit} once it knows.
 *
 * Requests in flight at the same moment all read the count before any of them adds to it, so a burst
 * can pass this by as many as run at once. `rateLimit` still counts every one of them.
 */
export async function rateLimitLeft(
  key: string,
  limit: number,
  db: CountingDb = prisma
): Promise<RateLimitResult> {
  try {
    const [running] = await db.$queryRaw<WindowState[]>`
      SELECT "count", (EXTRACT(EPOCH FROM "endsAt" - now()) * 1000)::double precision AS "remainingMs"
      FROM "rate_limit_window" WHERE "key" = ${storedRateLimitKey(key)} AND "endsAt" > now()`;
    if (!running) return { ok: true, retryAfter: 0 };
    return rateLimitVerdict(running.count + 1, limit, running.remainingMs);
  } catch (error) {
    logError("[rate-limit] a count could not be read, and the request was let through", error);
    return { ok: true, retryAfter: 0 };
  }
}

/**
 * Delete windows that have ended. `SKIP LOCKED` leaves alone any that another request is counting in
 * or another sweep is deleting, so two sweeps never wait for each other.
 */
async function sweepEndedWindows(db: CountingDb): Promise<void> {
  try {
    await db.$executeRaw`
      DELETE FROM "rate_limit_window" WHERE "key" IN (
        SELECT "key" FROM "rate_limit_window" WHERE "endsAt" <= now()
        LIMIT ${SWEEP_LIMIT} FOR UPDATE SKIP LOCKED
      )`;
  } catch (error) {
    logError("[rate-limit] ended windows could not be deleted", error);
  }
}

/**
 * Start every count of this process again, apart from everybody else's. **For tests**, which share one
 * database with every other test file running at that moment and must not inherit each other's
 * counts — nor delete them.
 */
export function resetRateLimits(): void {
  countedApart = `${randomUUID()}:`;
}
