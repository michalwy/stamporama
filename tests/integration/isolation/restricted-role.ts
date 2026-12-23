// The role the policies bind (#3462, ADR-0095 decision 7).
//
// It is the app's own: it reads and writes rows, owns nothing and changes no table. In a database as an
// installation has it, `pnpm migrate` makes it (#3474). A database made from the migrations' SQL alone has no
// migrating role, and there it is made by hand with the same rights, and with the name and the password the
// app works out, so either way the app finds it by itself from the owner's `DATABASE_URL` (#3475).
// One right is easy to miss: **the right to connect to the database**. PostgreSQL gives it to everybody
// until an installation takes it back, so it is taken back here and given by name.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import { prepareAppRole } from "../../../scripts/migrate/app-role";
import { appRoleAccess } from "../../../src/lib/platform/app-role";
import { createWithCascadesInOrder } from "./cascade-order";

export interface RestrictedRole {
  /** Quoted, as SQL wants it. */
  readonly name: string;
  /** The connection string of `owner`'s database for this role. */
  readonly url: string;
  /** After its database is gone: a role that still holds a right cannot be dropped. */
  drop(server: Client): Promise<void>;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Make the role for the database `owner` is connected to, at `databaseUrl`. */
export async function createRestrictedRole(owner: Client, databaseUrl: string): Promise<RestrictedRole> {
  const { rows } = await owner.query<{ name: string }>("select current_database() as name");
  const database = rows[0]!.name;
  const { role, url, password } = appRoleAccess({ DATABASE_URL: databaseUrl });
  const name = quote(role);
  await owner.query(`create role ${name} login password '${password}' nosuperuser nobypassrls nocreatedb nocreaterole`);
  await owner.query(`revoke connect on database ${quote(database)} from public`);
  await owner.query(`grant connect on database ${quote(database)} to ${name}`);
  await owner.query(`grant usage on schema public to ${name}`);
  // The history of the migrations, which the app looks for before it connects as the role, and which says
  // whether it is ready. Only Prisma's own command writes one.
  await owner.query(`create table if not exists "_prisma_migrations" ("migration_name" text, "finished_at" timestamptz, "rolled_back_at" timestamptz)`);
  await owner.query(`grant select, insert, update, delete on all tables in schema public to ${name}`);
  await owner.query(`revoke insert, update, delete on "_prisma_migrations" from ${name}`);

  return {
    name,
    url,
    async drop(server) {
      await server.query(`drop role if exists ${name}`);
    },
  };
}

export interface MigratedDatabase {
  /** A superuser's, for fixtures. */
  readonly client: Client;
  /** The connection string of that superuser. */
  readonly url: string;
  /** The installation's `DATABASE_URL`: the owner's, from which the app works out its role. */
  readonly installationUrl: string;
  readonly role: RestrictedRole;
  drop(): Promise<void>;
}

/**
 * A database as an installation has it: made for an account that is **no superuser** and brought up to
 * date as that account by the two parts of `pnpm migrate`, the migrations and the app's own role.
 */
export async function createMigratedDatabase(name: string): Promise<MigratedDatabase> {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL is not set: run this through `pnpm test:integration`.");
  const database = `isolation_${name}_${process.pid}_${Date.now()}`;
  const account = quote(`${database}_owner`);
  const password = randomBytes(16).toString("hex");
  const server = new Client({ connectionString: base });
  await server.connect();
  await server.query(`create role ${account} login password '${password}' nosuperuser nobypassrls nocreatedb createrole`);
  const url = new URL(base);
  url.pathname = `/${database}`;
  const asAccount = new URL(url);
  asAccount.username = `${database}_owner`;
  asAccount.password = password;
  await createWithCascadesInOrder(server, quote(database), url.toString(), async () => {
    await server.query(`create database ${quote(database)} owner ${account}`);
    await server.query(`revoke connect on database ${quote(database)} from public`);
    await promisify(execFile)(process.execPath, [path.join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: asAccount.toString() },
    });
  });

  const env = { DATABASE_URL: asAccount.toString() };
  const { outcome, lines } = await prepareAppRole(env);
  if (outcome !== "ready") throw new Error(lines.join("\n"));
  const access = appRoleAccess(env);

  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  const role: RestrictedRole = {
    name: quote(access.role),
    url: access.url,
    async drop(server) {
      await server.query(`drop role if exists ${quote(access.role)}`);
    },
  };
  return {
    client,
    url: url.toString(),
    installationUrl: asAccount.toString(),
    role,
    async drop() {
      await client.end();
      await server.query(`drop database if exists ${quote(database)} with (force)`);
      await role.drop(server);
      await server.query(`drop role if exists ${account}`);
      await server.end();
    },
  };
}
