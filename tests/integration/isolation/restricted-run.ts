// The integration suite, run again with the app's code connected as the role the policies bind (#3463,
// #3473; ADR-0095 decision 8).
//
// The suite runs as the owner of the tables, whom no policy binds, so it does not notice a function
// that forgot to say whom it acts for, reads through the wrong handle, or writes a row its collection
// may not have. `runsAsTheRestrictedRole` runs test files once more, each in a process of its own, on a
// database made by `pnpm migrate`. There the app finds the role and connects as it by itself, as in an
// installation (#3475), for everything, and the test makes and reads its rows as the owner of the tables,
// with a client of its own (`../owner-db.ts`).
// The files themselves are not changed for it.
// `tests/unit/restricted-role-lists.test.ts` holds the lists to every file there is.
import { execFile } from "node:child_process";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { OWNER_VARIABLE } from "./owner-variable";
import { createMigratedDatabase, type MigratedDatabase } from "./restricted-role";

const HERE = path.join(process.cwd(), "tests/integration");

interface Run {
  readonly passed: boolean;
  readonly output: string;
}

function run(file: string, database: MigratedDatabase): Promise<Run> {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: database.installationUrl, [OWNER_VARIABLE]: database.url };
  // Set by the runner this process belongs to; with it the file would report to nobody.
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    execFile(process.execPath, [...process.execArgv, path.join(HERE, file)], { env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ passed: error === null, output: `${stdout}\n${stderr}` })
    );
  });
}

/**
 * One test for each of `files` (names in `tests/integration/`). `subject` says whose tests they are, and
 * is part of the name of the database, so two files that call this do not meet.
 */
export function runsAsTheRestrictedRole(subject: string, files: readonly string[]): void {
  describe(`the tests of ${subject}, as the restricted role`, { concurrency: 2 }, () => {
    let database: MigratedDatabase;
    before(async () => {
      database = await createMigratedDatabase(subject.replaceAll(/\W+/g, "_"));
    });
    after(() => database?.drop());

    // Says what the others rest on: who the app connects as, and that the policies bind it.
    for (const file of ["isolation/who-connects.ts", ...files]) {
      it(file, async () => {
        const { passed, output } = await run(file, database);
        assert.ok(passed, output);
      });
    }
  });
}
