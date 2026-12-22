// A module's own tests, run again as the role the policies bind (#3463, ADR-0095 decision 8).
//
// The suite runs as the owner of the tables, whom no policy binds, so it does not notice a function
// that forgot to say whom it acts for, reads through the wrong handle, or writes a row its collection
// may not have. `runsAsTheRestrictedRole` runs the test files that cover a moved module once more, each
// in a process of its own, on a database made by the migrations, with every handle's transaction in the
// hands of the restricted role (`bind-handles.ts`). The files themselves are not changed for it.
import { execFile } from "node:child_process";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { createMigratedDatabase, type MigratedDatabase } from "./restricted-role";

export const ROLE_VARIABLE = "STAMPORAMA_TEST_HANDLE_ROLE";
/** What a run prints last, before the number of transactions that were the role's. */
export const BOUND = "transactions as the restricted role: ";

const HERE = path.join(process.cwd(), "tests/integration");

interface Run {
  readonly passed: boolean;
  readonly output: string;
  /** How many transactions were the restricted role's. */
  readonly bound: number;
}

function run(file: string, database: MigratedDatabase): Promise<Run> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: database.url,
    [ROLE_VARIABLE]: database.role.name.replaceAll('"', ""),
  };
  // Set by the runner this process belongs to; with it the file would report to nobody.
  delete env.NODE_TEST_CONTEXT;
  const loaded = [...process.execArgv, "--import", pathToFileURL(path.join(HERE, "isolation/bind-handles.ts")).href];
  return new Promise((resolve) => {
    execFile(process.execPath, [...loaded, path.join(HERE, file)], { env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const bound = Number(stdout.split(BOUND)[1]?.trim() ?? 0);
      resolve({ passed: error === null, output: `${stdout}\n${stderr}`, bound });
    });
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

    // Says what the others rest on: which statements are the role's, and that the policies bind them.
    it("runs what goes through a handle as the role, and nothing else", async () => {
      const { passed, output, bound } = await run("isolation/bound-handles.ts", database);
      assert.ok(passed && bound > 0, output);
    });

    for (const file of files) {
      it(file, async () => {
        const { passed, output, bound } = await run(file, database);
        assert.ok(passed, output);
        assert.ok(bound > 0, `nothing in ${file} went through a handle, so running it again says nothing`);
      });
    }
  });
}
