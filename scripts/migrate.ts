import "dotenv/config";
import { spawnSync } from "node:child_process";
import { connected, MIGRATING, wordsOf } from "../src/lib/platform/app-role-check";
import { prepareAppRole } from "./migrate/app-role";
import { DATABASE_WITHIN_MS, waitForDatabase } from "./migrate/wait-for-database";

/**
 * `pnpm migrate` (#3448, ADR-0094 decision 1): brings the database to this version and exits, with an
 * error when a migration fails. It is run once before the new version starts, while the old one still
 * serves; the server itself never migrates. Then it makes and checks the app's own database role (#3474).
 *
 * The script starts it with `node --import tsx` and without tsx's cache, as it does every command meant
 * for an installation: `tsx` itself writes to `/tmp`, which a read-only container does not have (#3459).
 */
async function main(): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[migrate] DATABASE_URL is not set.");
    return 1;
  }
  const reason = await waitForDatabase(url, {
    onWaiting: (why) =>
      console.log(`[migrate] the database does not answer yet (${why}); waiting up to ${DATABASE_WITHIN_MS / 1000} s`),
  });
  if (reason) {
    console.error(`[migrate] the database did not answer within ${DATABASE_WITHIN_MS / 1000} s (${reason}). Nothing was changed.`);
    return 1;
  }
  // One connection stays open until the role is there too, so that a copy of the app that is started
  // meanwhile can see that it has to wait (`database-connection.ts`, #3475).
  return connected(url, migrate, MIGRATING);
}

async function migrate(): Promise<number> {
  // From `node_modules/.bin`, which `pnpm` and `node --run` both put on the PATH.
  const { status, error } = spawnSync("prisma", ["migrate", "deploy"], { stdio: "inherit" });
  if (error) console.error(`[migrate] ${error.message}`);
  if (status !== 0) {
    console.error("[migrate] failed: the database is not at this version, so this version must not start.");
    return 1;
  }
  console.log("[migrate] the database is at this version");

  const { outcome, lines, stops } = await prepareAppRole(process.env);
  const say = outcome === "ready" ? console.log : console.warn;
  for (const line of lines) say(`[migrate] ${line}`);
  if (!stops) return 0;
  console.error("[migrate] failed: the database is at this version, but the role chosen for the app cannot be used.");
  return 1;
}

void main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`[migrate] ${wordsOf(error)}`);
    process.exitCode = 1;
  },
);
