// A database of the isolation suite's own (#3461), and the journal that makes it cheap to hold.
//
// The other integration files share one database, and a file there counts only its own rows
// (`platform-test-performance.md`, #2199). This suite asks more than that: that a call wrote **no**
// row that names the other account's collection, in any table, wanted or not. Reading every table
// after every one of several thousand calls is slow, so each file of the suite works in a database
// of its own, made from the repository's migrations, where a trigger on every table notes each row
// written. After a call the journal is the whole answer to "what did it write", and played backwards
// it puts the database back as it was.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { AS_OWNER_SETTING } from "../../../src/lib/platform/app-role";
import { createWithCascadesInOrder } from "./cascade-order";
import { OWNER_VARIABLE } from "./owner-variable";
import { createRestrictedRole, type RestrictedRole } from "./restricted-role";

const MIGRATIONS = path.join(process.cwd(), "prisma", "migrations");

/** One row written since the journal was last cleared. */
export interface JournalEntry {
  readonly table: string;
  readonly op: "INSERT" | "UPDATE" | "DELETE";
  /** The row as JSON text: before the write, and after it. */
  readonly before: string | null;
  readonly after: string | null;
}

export interface IsolationDatabase {
  readonly client: Client;
  /** Read what was written since the last call to `undo` or `forget`. */
  journal(): Promise<JournalEntry[]>;
  /** Put every journalled row back as it was, and clear the journal. */
  undo(): Promise<void>;
  /** Clear the journal and keep the rows. */
  forget(): Promise<void>;
  drop(): Promise<void>;
}

const JOURNAL_SQL = `
create schema isolation;
create table isolation.journal (seq bigserial primary key, tbl text not null, op text not null, old_row jsonb, new_row jsonb);

create function isolation.note() returns trigger language plpgsql as $$
begin
  insert into isolation.journal (tbl, op, old_row, new_row) values (
    tg_table_name, tg_op,
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end
  );
  return null;
end $$;

-- Backwards, with triggers and foreign keys resting: the rows go back exactly as they were, so what
-- held before the call holds again, and nothing on the way there needs to.
create function isolation.undo() returns void language plpgsql as $$
declare
  j record;
  matches text;
begin
  set local session_replication_role = replica;
  for j in select * from isolation.journal order by seq desc loop
    if j.new_row is not null then
      select string_agg(format('t.%1$I = r.%1$I', a.attname), ' and ') into matches
      from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = format('public.%I', j.tbl)::regclass and i.indisprimary;
      execute format('delete from public.%1$I t using jsonb_populate_record(null::public.%1$I, $1) r where %2$s', j.tbl, matches)
        using j.new_row;
    end if;
    if j.old_row is not null then
      execute format('insert into public.%1$I select * from jsonb_populate_record(null::public.%1$I, $1)', j.tbl) using j.old_row;
    end if;
  end loop;
  truncate isolation.journal;
end $$;

do $$
declare t record;
begin
  for t in select relname from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and relname <> '_prisma_migrations' loop
    execute format('create trigger zz_isolation_note after insert or update or delete on public.%I for each row execute function isolation.note()', t.relname);
  end loop;
end $$;
`;

/** The rights a statement of the restricted role needs for its rows to be noted. */
const noteAs = (role: string) => `
grant usage on schema isolation to ${role};
grant insert on isolation.journal to ${role};
grant usage on sequence isolation.journal_seq_seq to ${role};`;

/** Create the database, point `DATABASE_URL` at it, and journal every table unless told not to. Call
 *  it before anything that opens the app's own client is imported. Where the app is to connect as the
 *  restricted role (`restricted-run.ts`), the database has one, and the app finds it. */
export async function createIsolationDatabase(name: string, { journal = true } = {}): Promise<IsolationDatabase> {
  const restricted = process.env[OWNER_VARIABLE];
  const base = restricted ?? process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL is not set: run this through `pnpm test:integration`.");
  const database = `isolation_${name}_${process.pid}_${Date.now()}`;
  const server = new Client({ connectionString: base });
  await server.connect();
  const url = new URL(base);
  url.pathname = `/${database}`;
  process.env.DATABASE_URL = url.toString();
  const migrations = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  await createWithCascadesInOrder(server, database, url.toString(), async () => {
    await server.query(`create database ${database}`);
    const migrating = new Client({ connectionString: url.toString() });
    await migrating.connect();
    for (const migration of migrations) {
      await migrating.query(readFileSync(path.join(MIGRATIONS, migration, "migration.sql"), "utf8"));
    }
    await migrating.end();
  });
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  if (journal) await client.query(JOURNAL_SQL);
  // Made without `migrate`, so the app would wait for that to come and make the role.
  if (!restricted) process.env[AS_OWNER_SETTING] = "on";
  let role: RestrictedRole | undefined;
  if (restricted) {
    role = await createRestrictedRole(client, url.toString());
    if (journal) await client.query(noteAs(role.name));
    process.env[OWNER_VARIABLE] = url.toString();
  }

  return {
    client,
    async journal() {
      const { rows } = await client.query(
        "select tbl, op, old_row::text as before, new_row::text as after from isolation.journal order by seq"
      );
      return rows.map((row) => ({ table: row.tbl, op: row.op, before: row.before, after: row.after }));
    },
    async undo() {
      await client.query("select isolation.undo()");
    },
    async forget() {
      await client.query("truncate isolation.journal");
    },
    async drop() {
      await client.end();
      await server.query(`drop database if exists ${database} with (force)`);
      await role?.drop(server);
      await server.end();
    },
  };
}
