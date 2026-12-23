// Which migrations this build ships, and which of them the database has not had (#3447, #3475). An old
// version runs on the new schema during an update, so what a build does not know is not asked about.
import { readdir } from "node:fs/promises";
import path from "node:path";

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

/** Answers the `name` of each migration that has run. */
export const APPLIED_MIGRATIONS = `
  SELECT "migration_name" AS "name" FROM "_prisma_migrations"
  WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`;

/** What the log says of a database that `applied` leaves short of `shipped`, or null when it is not. */
export function whatIsMissing(shipped: readonly string[], applied: readonly { name: string }[]): string | null {
  const there = new Set(applied.map((row) => row.name));
  const missing = shipped.filter((name) => !there.has(name));
  return missing.length === 0 ? null : `the database lacks ${missing.length} migration(s), ${missing[0]} first`;
}
