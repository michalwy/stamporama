// The role the policies bind (#3462, ADR-0095 decision 7).
//
// The app still connects as the owner of the tables, whom no policy binds, so a test that wants to
// see a policy work connects as a role like the one the app will have: it reads and writes rows, owns
// nothing and changes no table. The rights are the ones the step that makes the app's role will give
// (#3474), and one of them is easy to miss: **the right to connect to the database**. PostgreSQL gives
// it to everybody until an installation takes it back, so it is taken back here and given by name.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";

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
  const role = `${database}_app`;
  const name = quote(role);
  const password = randomBytes(16).toString("hex");
  await owner.query(`create role ${name} login password '${password}' nosuperuser nobypassrls nocreatedb nocreaterole`);
  await owner.query(`revoke connect on database ${quote(database)} from public`);
  await owner.query(`grant connect on database ${quote(database)} to ${name}`);
  await owner.query(`grant usage on schema public to ${name}`);
  await owner.query(`grant select, insert, update, delete on all tables in schema public to ${name}`);
  // The history of the migrations is read by the address that says whether the app is ready.
  const history = await owner.query("select to_regclass('public._prisma_migrations') is not null as there");
  if (history.rows[0].there) await owner.query(`revoke insert, update, delete on "_prisma_migrations" from ${name}`);

  const url = new URL(databaseUrl);
  url.username = role;
  url.password = password;
  return {
    name,
    url: url.toString(),
    async drop(server) {
      await server.query(`drop role if exists ${name}`);
    },
  };
}

export interface MigratedDatabase {
  /** A superuser's, for fixtures. */
  readonly client: Client;
  readonly role: RestrictedRole;
  drop(): Promise<void>;
}

/**
 * A database as an installation has it: made for an account that is **no superuser** and brought up to
 * date by `prisma migrate deploy` as that account, with the restricted role beside it.
 */
export async function createMigratedDatabase(name: string): Promise<MigratedDatabase> {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL is not set: run this through `pnpm test:integration`.");
  const database = `isolation_${name}_${process.pid}_${Date.now()}`;
  const account = quote(`${database}_owner`);
  const password = randomBytes(16).toString("hex");
  const server = new Client({ connectionString: base });
  await server.connect();
  await server.query(`create role ${account} login password '${password}' nosuperuser nobypassrls nocreatedb nocreaterole`);
  await server.query(`create database ${quote(database)} owner ${account}`);

  const url = new URL(base);
  url.pathname = `/${database}`;
  const asAccount = new URL(url);
  asAccount.username = `${database}_owner`;
  asAccount.password = password;
  await promisify(execFile)(process.execPath, [path.join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: asAccount.toString() },
  });

  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  const role = await createRestrictedRole(client, url.toString());
  return {
    client,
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
