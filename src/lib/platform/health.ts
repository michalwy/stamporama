import "server-only";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { prisma, type Db } from "../db";

// Is this process ready to serve? (#3447; ADR-0094 decision 3.) Yes once the database answers and has
// every migration this build ships. A migration the build does not know does not count against it:
// during an update the old version runs on the new schema (decision 13). File storage is not asked,
// so a bucket that is slow for a minute does not take every copy out of service at once.

/** Shorter than the compose file's health check, so a database that hangs is answered, not waited out. */
const DATABASE_WITHIN_MS = 3_000;

let shippedOnce: Promise<string[]> | null = null;

/** The migrations in the image: the folders `prisma migrate deploy` applies. They never change under a
 * running build, so they are read once. */
export function shippedMigrations(): Promise<string[]> {
  shippedOnce ??= readShippedMigrations().catch((err) => {
    shippedOnce = null;
    throw err;
  });
  return shippedOnce;
}

async function readShippedMigrations(): Promise<string[]> {
  const entries = await readdir(path.join(process.cwd(), "prisma", "migrations"), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function missingMigrations(db: Pick<Db, "$queryRaw">, shipped: readonly string[]): Promise<string[]> {
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT "migration_name" AS "name" FROM "_prisma_migrations"
    WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`;
  const applied = new Set(rows.map((row) => row.name));
  return shipped.filter((name) => !applied.has(name));
}

export type Readiness = { ready: true } | { ready: false; reason: string };

/** Ask the database. The reason is for the log: the address says only yes or no. */
export async function checkReadiness({
  db = prisma,
  shipped,
  withinMs = DATABASE_WITHIN_MS,
}: { db?: Pick<Db, "$queryRaw">; shipped?: readonly string[]; withinMs?: number } = {}): Promise<Readiness> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${withinMs} ms`)), withinMs);
    });
    const missing = await Promise.race([missingMigrations(db, shipped ?? (await shippedMigrations())), late]);
    if (missing.length === 0) return { ready: true };
    return { ready: false, reason: `the database lacks ${missing.length} migration(s), ${missing[0]} first` };
  } catch (err) {
    return { ready: false, reason: `the database: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    clearTimeout(timer);
  }
}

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
      if (reason !== null && lastReason === null) console.warn(`[health] not ready: ${reason}`);
      if (reason === null && lastReason !== null) console.log("[health] ready again");
      lastReason = reason;
      return readiness.ready;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}
