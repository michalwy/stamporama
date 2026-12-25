import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { externalProvider } from "../auth-source";
import { databaseConnection, prisma, type Db } from "../db";
import { sayWhoConnects } from "./database-connection";
import { errorText, LoggableError } from "./error-text";
import { APPLIED_MIGRATIONS, shippedMigrations, whatIsMissing } from "./migrations";
import { logInfo, logWarning } from "./server-log";

// Is this process ready to serve? (#3447; ADR-0094 decision 3.) Yes once the database answers and has
// every migration this build ships. A migration the build does not know does not count against it:
// during an update the old version runs on the new schema (decision 13). File storage is not asked,
// so a bucket that is slow for a minute does not take every copy out of service at once.
//
// An installation that takes its accounts from an external provider also needs the policies to bind this
// process (ADR-0096 decision 10). With accounts of its own that is only said in the log.

/** Shorter than the compose file's health check, so a database that hangs is answered, not waited out. */
const DATABASE_WITHIN_MS = 3_000;

const NOT_BOUND =
  "accounts come from an external provider, and the database's policies do not bind the app; the line at [database] says why";

export type Readiness = { ready: true } | { ready: false; reason: string };

/** Ask the database. The reason is for the log: the address says only yes or no. */
export async function checkReadiness({
  db = prisma,
  shipped,
  withinMs = DATABASE_WITHIN_MS,
  external = externalProvider() !== null,
  connection = databaseConnection,
}: {
  db?: Pick<Db, "$queryRaw">;
  shipped?: readonly string[];
  withinMs?: number;
  external?: boolean;
  connection?: () => Promise<{ bound: boolean }>;
} = {}): Promise<Readiness> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LoggableError(`no answer within ${withinMs} ms`)), withinMs);
    });
    const ships = shipped ?? (await shippedMigrations());
    const applied = await Promise.race([db.$queryRaw<{ name: string }[]>(Prisma.raw(APPLIED_MIGRATIONS)), late]);
    const reason = whatIsMissing(ships, applied);
    if (reason !== null) return { ready: false, reason };
    if (external && !(await connection()).bound) return { ready: false, reason: NOT_BOUND };
    return { ready: true };
  } catch (err) {
    return { ready: false, reason: `the database: ${errorText(err)}` };
  } finally {
    clearTimeout(timer);
  }
}

/** Say in the log as whom this process connects to the database, as soon as that is settled (#3475). */
export const sayDatabaseConnection = (): Promise<void> => sayWhoConnects(databaseConnection);

let asking: Promise<boolean> | null = null;
let lastReason: string | null = null;

/**
 * Is this process ready? Askers that come while one question is open share its answer: the address
 * needs no sign-in, so however often it is called it holds one database connection at most. A change
 * is logged once, not on every probe.
 */
export function isReady(): Promise<boolean> {
  asking ??= checkReadiness()
    .then((readiness) => {
      const reason = readiness.ready ? null : readiness.reason;
      if (reason !== null && lastReason === null) logWarning(`[health] not ready: ${reason}`);
      if (reason === null && lastReason !== null) logInfo("[health] ready again");
      lastReason = reason;
      return readiness.ready;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}
