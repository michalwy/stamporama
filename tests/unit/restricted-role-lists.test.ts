import { it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// **Every integration test runs twice** (#3473, ADR-0095 decision 8): as the owner of the tables, and with
// the app's code connected as the role the policies bind. The second run is made by the lists of
// `tests/integration/restricted-role-*.test.ts`, and this is what holds them to every file there is.

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../integration");

/** The files that run once, and why. */
const RUNS_ONCE: Readonly<Record<string, string>> = {
  "app-role.test.ts": "makes the app's role itself, in installations of its own",
  "collection-of-child-rows.test.ts": "tries the triggers alone, on a database made for it",
  "database-handles.test.ts": "connects as a restricted role itself, on a database made for it",
  "deletion-order.test.ts": "deletes as both roles itself, on a database made for it",
  "load-failed-screens.test.ts": "draws screens over a made-up read and asks no database",
  "gcs-storage.test.ts": "talks to a storage server and to no database",
  "s3-storage.test.ts": "talks to a storage server and to no database",
  "platform-entity-migration.test.ts": "runs a migration, which is the owner's to do",
  "proposals-migration.test.ts": "runs a migration, which is the owner's to do",
  "retire-card-scans-migration.test.ts": "runs a migration, which is the owner's to do",
  "storage-cache.test.ts": "keeps files on a disk and asks no database",
  "table-isolation.test.ts": "tries the policies alone, as both roles",
};

it("runs every integration test as the restricted role as well, once, or says why not", () => {
  const files = readdirSync(DIR).filter((name) => name.endsWith(".test.ts"));
  const lists = files.filter((name) => name.startsWith("restricted-role-"));
  const listed = lists.flatMap((name) => [...readFileSync(path.join(DIR, name), "utf8").matchAll(/^ {2}"([\w.-]+\.test\.ts)",$/gm)].map((match) => match[1]!));
  assert.ok(listed.length > 500, `read ${listed.length} names`);
  const twice = listed.filter((name, i) => listed.indexOf(name) !== i || name in RUNS_ONCE);
  assert.deepEqual(twice, [], "each is on one list");
  const there = new Set(files);
  assert.deepEqual([...listed, ...Object.keys(RUNS_ONCE)].filter((name) => !there.has(name)), [], "these are no files of tests/integration/");
  const known = new Set([...listed, ...lists, ...Object.keys(RUNS_ONCE)]);
  assert.deepEqual(
    files.filter((name) => !known.has(name)),
    [],
    "name these in a runsAsTheRestrictedRole of tests/integration/restricted-role-*.test.ts (docs/agents/platform-prisma.md, Acting for one collection)"
  );
});
