// Loaded before a test file that `restricted-run.ts` runs again (#3463): everything that goes through
// one of the app's handles runs as the restricted role, and the rest as the superuser it connects as.
//
// A handle's transaction begins by saying whom it acts for (`src/lib/db-handles.ts`). That statement is
// given one thing more to set: the role, which ends with the transaction as the setting does. So the
// test's own fixtures, and modules that still use `prisma`, work as they always do, and the code under
// test meets the policies and has the rights the app's own role will have.
//
// The client patched is the one Prisma's driver adapter uses, which need not be the tests' own copy.
import { createRequire } from "node:module";
import type { Client as PgClient } from "pg";
import { BOUND, ROLE_VARIABLE } from "./restricted-run";

const FIRST_STATEMENT = "SELECT set_config($1, $2, true), set_config('jit', 'off', true)";

const role = process.env[ROLE_VARIABLE];
if (!role) throw new Error(`${ROLE_VARIABLE} is not set: this file is loaded by restricted-run.ts.`);

const adapter = createRequire(import.meta.url).resolve("@prisma/adapter-pg");
const { Client } = createRequire(adapter)("pg") as { Client: { prototype: PgClient } };
const query = Client.prototype.query as (...args: unknown[]) => unknown;
let bound = 0;

Client.prototype.query = function (this: PgClient, first: unknown, ...rest: unknown[]) {
  const statement = first as { text?: string; values?: unknown[] };
  if (statement?.text !== FIRST_STATEMENT) return query.call(this, first, ...rest);
  bound += 1;
  const text = `${FIRST_STATEMENT}, set_config('role', '${role}', true)`;
  return query.call(this, { ...statement, text }, ...rest);
} as PgClient["query"];

process.on("exit", () => console.log(`${BOUND}${bound}`));
