// What the app's own database role may do, asked of the server (#3474, #3475; ADR-0095 decision 7). The
// migration step asks after it has made the role, and the app before it connects as it, so both say the
// same of one role.
//
// Every statement here only reads, and only the catalogues. No password is in a statement or in an answer.
import { Client, escapeIdentifier, escapeLiteral } from "pg";

/** What the app does to rows. */
export const RIGHTS = ["SELECT", "INSERT", "UPDATE", "DELETE"];
/** Prisma's history of the migrations. The app reads it and never writes it. */
export const HISTORY = "_prisma_migrations";

/** What `pnpm migrate` calls the connection it keeps open for as long as it works. */
export const MIGRATING = "stamporama migrate";

const name = escapeIdentifier;
const several = (names: string[]) =>
  names.slice(0, 3).map(name).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");

/** An error's own words, and nothing else of it: other fields can hold the address. */
export function wordsOf(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  return error.message || code || error.name;
}

/** One connection outside any pool, for `work`. */
export async function connected<T>(url: string, work: (client: Client) => Promise<T>, calledAs?: string): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000, application_name: calledAs });
  // A connection lost while nothing is asked of it shows at the next question.
  client.on("error", () => {});
  try {
    await client.connect();
    return await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

export async function column<T>(client: Client, sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await client.query<unknown[]>({ text: sql, values: params, rowMode: "array" });
  return rows.map((row) => row[0] as T);
}

/** Why the policies would not bind this role, why it could change the schema, or whose it is instead: words
 *  that go after its name. Null when nothing is wrong with it. */
export async function whyUnfit(client: Client, role: string, oid: number): Promise<string | null> {
  // Being a member is as good as being it: a member can take the other role's place.
  const powers: [column: string, words: string][] = [
    ["rolsuper", "is a superuser"],
    ["rolbypassrls", "is not bound by row-level security (BYPASSRLS)"],
    ["rolcreaterole", "may create roles"],
    ["rolcreatedb", "may create databases"],
    ["rolreplication", "may replicate the server"],
  ];
  for (const [power, words] of powers) {
    const [holder] = await column<string>(
      client,
      `SELECT rolname FROM pg_roles WHERE ${power} AND pg_has_role($1::oid, oid, 'MEMBER') ORDER BY oid <> $1::oid LIMIT 1`,
      [oid],
    );
    if (holder !== undefined) return holder === role ? words : `is a member of ${name(holder)}, which ${words}`;
  }
  const [owned] = await column<string>(
    client,
    `SELECT relname FROM pg_class WHERE relkind IN ('r', 'p', 'v', 'm', 'f') AND pg_has_role($1::oid, relowner, 'MEMBER') LIMIT 1`,
    [oid],
  );
  if (owned !== undefined) return `owns tables (${name(owned)}), whose policies do not bind their owner`;

  const [elsewhere] = await column<string>(
    client,
    `SELECT d.datname FROM pg_shdepend s
     JOIN pg_database d ON d.oid = CASE WHEN s.classid = 'pg_database'::regclass THEN s.objid ELSE s.dbid END
     WHERE s.refclassid = 'pg_authid'::regclass AND s.refobjid = $1::oid AND d.datname <> current_database() LIMIT 1`,
    [oid],
  );
  return elsewhere === undefined ? null : `is already used by another database of this server (${name(elsewhere)})`;
}

export interface RoleFindings {
  /** Why the app could not work as the role, or would not be bound by the policies. */
  wrong: string | null;
  /** What it may do beyond reading and writing rows, and how to take that back. */
  tooMuch: string | null;
}

/** Asked on a connection of the role's own: has it what the app needs in `tables`, and what else? */
export async function findingsOf(client: Client, role: string, tables: readonly { oid: number }[]): Promise<RoleFindings> {
  const wrong = (what: string): RoleFindings => ({ wrong: what, tooMuch: null });
  const [who] = await column<string>(client, `SELECT current_user`);
  if (who !== role) return wrong(`the server says it is ${name(who!)}.`);

  const oids = tables.map((table) => table.oid);
  const which = (condition: string) =>
    column<string>(client, `SELECT relname FROM pg_class WHERE oid = ANY ($1::oid[]) AND (${condition}) ORDER BY relname`, [oids]);
  const history = `relname = ${escapeLiteral(HISTORY)}`;
  const has = (right: string) => `has_table_privilege(oid, '${right}')`;

  const lacks = await which(`NOT ${has("SELECT")} OR (NOT ${history} AND NOT (${RIGHTS.map(has).join(" AND ")}))`);
  if (lacks.length > 0) return wrong(`rows cannot be read and written in ${several(lacks)}.`);
  await client.query(`SELECT 1 FROM public.${name(HISTORY)} LIMIT 1`);
  const unbound = await which(`relrowsecurity AND NOT row_security_active(oid)`);
  if (unbound.length > 0) return wrong(`the policies do not hold in ${several(unbound)}.`);

  const beyond = (tooMuch: string): RoleFindings => ({ wrong: null, tooMuch });
  const more = await which(`${has("TRUNCATE, REFERENCES, TRIGGER")} OR (${history} AND ${has("INSERT, UPDATE, DELETE")})`);
  if (more.length > 0) {
    return beyond(
      `more than reading and writing rows is allowed in ${several(more)}. Take back what was given to it, to a role it is a member of, or to PUBLIC.`,
    );
  }
  if ((await column<boolean>(client, `SELECT has_schema_privilege('public', 'CREATE')`))[0]) {
    return beyond(
      "tables can be created. A database that comes from PostgreSQL 14 or older allows that to everybody; as the schema's owner or a superuser: REVOKE CREATE ON SCHEMA public FROM PUBLIC;",
    );
  }
  if ((await column<boolean>(client, `SELECT has_database_privilege(current_database(), 'CREATE')`))[0]) {
    return beyond("schemas can be created. Take back its CREATE on the database.");
  }
  return { wrong: null, tooMuch: null };
}
