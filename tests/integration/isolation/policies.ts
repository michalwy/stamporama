// Does the database keep one collection's rows from another? (#3462, ADR-0095 decisions 1 to 4.)
//
// Two questions, and both take their tables from the database, so a table nobody thought of is asked
// about too:
//
// - `coverageProblems` — has every table a policy, or a place on one of the lists of
//   `tests/fixtures/table-isolation.ts`?
// - `tableProblems` — does a table's policy *work*? A role the policies bind reads it and writes to
//   it, acting for one collection, for a person, for a task and for nobody.
//
// The second one never reads what a policy says. A policy that is there and lets everything through
// looks right to the first question and fails the second.
import type { Client } from "pg";
import {
  COMMANDS_WITHOUT_A_POLICY,
  INSTALLATION_TABLES,
  TABLES_OF_THE_ADMINISTRATION,
  type Command,
} from "../../fixtures/table-isolation";
import type { World } from "./world";

const COMMANDS: readonly Command[] = ["SELECT", "INSERT", "UPDATE", "DELETE"];
const HOW = "docs/agents/platform-prisma.md, Acting for one collection";

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Run `work` in a transaction that leaves nothing behind. */
export async function rolledBack<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query("begin");
  try {
    return await work();
  } finally {
    await client.query("rollback");
  }
}

// ── Has every table a policy? ──

export interface Lists {
  readonly installation: readonly string[];
  readonly without: Readonly<Record<string, Partial<Record<Command, string>>>>;
}

const LISTS: Lists = {
  installation: Object.keys(INSTALLATION_TABLES),
  without: COMMANDS_WITHOUT_A_POLICY,
};

/** Everything that is not PostgreSQL's own. A table outside `public` is named with its schema. */
const OURS = `n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'`;
const NAME = `case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end`;

/** A setting asked for in a sub-select of its own, as PostgreSQL writes it down: once per statement (#3565). */
const ASKED_ONCE = /\( SELECT current_setting\('[\w.]+'::text, true\) AS current_setting\)/g;

/** What is wrong with the protection of the database's tables, a sentence each. */
export async function coverageProblems(client: Client, lists: Lists = LISTS): Promise<string[]> {
  const tables = await client.query<{ name: string; enabled: boolean; commands: string[] | null; roles: string[] | null }>(`
    select ${NAME} as name, c.relrowsecurity as enabled,
           (select array_agg(distinct p.cmd) from pg_policies p
             where p.schemaname = n.nspname and p.tablename = c.relname and p.permissive = 'PERMISSIVE') as commands,
           (select array_agg(distinct role::text) from pg_policies p, unnest(p.roles) role
             where p.schemaname = n.nspname and p.tablename = c.relname and role <> 'public') as roles
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'f') and ${OURS} order by 1`);
  const problems: string[] = [];
  const listed = new Map(lists.installation.map((table) => [table, "INSTALLATION_TABLES"] as const));
  for (const { name, enabled, commands, roles } of tables.rows) {
    const list = listed.get(name);
    if (!commands) {
      if (!list) {
        problems.push(
          `${name} has no policy and is on no list: the migration that adds it gives it one, or its place and reason in INSTALLATION_TABLES (${HOW})`
        );
      } else if (enabled) problems.push(`${name} has row-level security and no policy, so nobody but its owner reaches it`);
      continue;
    }
    if (list) problems.push(`${name} has a policy: take it off ${list}`);
    if (!enabled) problems.push(`${name} has a policy that binds nobody: ALTER TABLE ${quote(name)} ENABLE ROW LEVEL SECURITY`);
    if (roles) problems.push(`${name} has a policy for ${roles.join(", ")}: a policy names no role, because an installation chooses the names`);
    for (const command of COMMANDS) {
      const covered = commands.includes("ALL") || commands.includes(command);
      const reason = lists.without[name]?.[command];
      if (!covered && !reason) problems.push(`${name} has no policy for ${command}, and COMMANDS_WITHOUT_A_POLICY does not say why`);
      if (covered && reason) problems.push(`${name} has a policy for ${command}: take that off COMMANDS_WITHOUT_A_POLICY`);
    }
  }

  // One that calls `current_setting` in the open lets the same rows through, and makes a long list slow.
  const policies = await client.query<{ name: string; policy: string; says: string }>(`
    select ${NAME} as name, p.policyname as policy, concat_ws(' ', p.qual, p.with_check) as says
    from pg_policies p join pg_namespace n on n.nspname = p.schemaname join pg_class c on c.relnamespace = n.oid and c.relname = p.tablename
    where ${OURS} order by 1, 2`);
  for (const { name, policy, says } of policies.rows) {
    if (says.replaceAll(ASKED_ONCE, "").includes("current_setting")) {
      problems.push(`${name} has a policy ${policy} that asks for every row whom the transaction acts for: (SELECT current_setting('…', true)) asks once (${HOW})`);
    }
  }

  const there = new Set(tables.rows.map(({ name }) => name));
  for (const [name, list] of [...listed, ...Object.keys(lists.without).map((table) => [table, "COMMANDS_WITHOUT_A_POLICY"] as const)]) {
    if (!there.has(name)) problems.push(`${name} is no table of the database: take it off ${list}`);
  }

  // What reads past every policy, because it reads as its owner.
  const past = await client.query<{ name: string }>(`
    select ${NAME} as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where ${OURS} and (c.relkind = 'm' or c.relkind = 'v' and not coalesce(c.reloptions::text ~ 'security_invoker=(true|on|1)', false))
    union all
    select p.proname || '()' from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${OURS} and p.prosecdef
    order by 1`);
  for (const { name } of past.rows) {
    problems.push(`${name} reads as its owner, whom no policy binds: a view needs security_invoker, a function SECURITY INVOKER`);
  }
  return problems;
}

/** Every table a policy is meant to guard, switched on or not. */
export async function guardedTables(client: Client): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(`
    select c.relname as name from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and (c.relrowsecurity or exists (select 1 from pg_policy p where p.polrelid = c.oid)) order by 1`);
  return rows.map(({ name }) => name);
}

// ── Does the policy work? ──

const SETTINGS = ["stamporama.collection_id", "stamporama.person_id", "stamporama.credential", "stamporama.task"] as const;

type Settings = Partial<Record<(typeof SETTINGS)[number], string>>;

/** Whom a transaction acts for, and which of a table's rows it may then read. */
interface Way {
  readonly label: string;
  /** The policy that lets it read anything at all. */
  readonly policy?: string;
  /** Policies of its own for what else it may do, in a table whose `policy` is for reading alone. What they let
   *  it do to the other's rows is asked as of any way; what to its own, `database-handles.test.ts` (#3639). */
  readonly besides?: readonly string[];
  readonly settings: Settings;
  /** Whether `shown` is right for a table that has the policy. */
  readonly right?: (shown: readonly string[], rows: Rows) => boolean;
  /** What it may write in a table that belongs to whoever runs the installation. */
  readonly writes?: readonly Command[];
}

/** A table's rows as JSON text, by whose they are. */
interface Rows {
  readonly own: readonly string[];
  readonly other: readonly string[];
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

/** The stored hashes in a row: the columns whose name says so. */
const hashesOf = (row: string): string[] =>
  Object.entries(JSON.parse(row) as Record<string, unknown>).flatMap(([name, value]) =>
    /hash$/i.test(name) && typeof value === "string" ? [value] : []
  );

const task = (name: string, more: Partial<Way> = {}): Way => ({
  label: `for the task ${name}`,
  policy: name,
  settings: { "stamporama.task": name },
  right: (shown, rows) => same(shown, [...rows.own, ...rows.other]),
  ...more,
});

/** Every way to act, `own` being the one who acts. */
function waysFor(own: World, rows: Rows): Way[] {
  const hash = rows.own.flatMap(hashesOf)[0] ?? "no row has a hash";
  return [
    { label: "with nothing set", settings: {} },
    // What a finished transaction leaves behind on its connection.
    { label: "with every setting empty", settings: Object.fromEntries(SETTINGS.map((name) => [name, ""])) },
    {
      label: "for a collection",
      policy: "collection_scope",
      settings: { "stamporama.collection_id": own.id("collection") },
      right: (shown, { own: owned }) => same(shown, owned),
    },
    {
      label: "for a person",
      policy: "person_scope",
      besides: ["person_adds", "person_changes"],
      settings: { "stamporama.person_id": own.userId },
      right: (shown, { own: owned }) => shown.length > 0 && shown.every((row) => owned.includes(row)),
    },
    {
      label: "for a secret",
      policy: "credential",
      settings: { "stamporama.credential": hash },
      right: (shown, { own: owned }) => same(shown, owned.filter((row) => hashesOf(row).includes(hash))),
    },
    task("background_work"),
    task("administration", { writes: ["INSERT", "UPDATE", "DELETE"] }),
    task("feedback", { writes: ["INSERT"], right: (shown) => shown.length === 0 }),
    { label: "for a task nobody named", settings: { "stamporama.task": "anything_else" } },
  ];
}

type Outcome = { readonly count: number } | { readonly refused: true } | { readonly error: string };

const say = (outcome: Outcome) =>
  "count" in outcome ? `${outcome.count} row(s)` : "refused" in outcome ? "refused by the policy" : `let past the policy: ${outcome.error}`;

/**
 * What is wrong with one table's policy, a sentence each. `client` is a superuser's, in a transaction
 * that is rolled back afterwards (`rolledBack`); `role` is one the policies bind.
 *
 * A row belongs to whoever's mark it carries: every row of the world has one (`world.ts`). That is
 * what makes this work for any table, one that belongs to a collection through its parent included.
 */
export async function tableProblems(client: Client, role: string, table: string, own: World, other: World): Promise<string[]> {
  const name = quote(table);
  const problems: string[] = [];
  // Foreign keys and triggers rest: a row is removed and put back below without its neighbours.
  await client.query("set local session_replication_role = replica");

  const { rows: found } = await client.query<{ row: string }>(`select to_jsonb(t)::text as row from ${name} t`);
  const all = found.map(({ row }) => row);
  const rows: Rows = {
    own: all.filter((row) => row.includes(own.mark) && !row.includes(other.mark)),
    other: all.filter((row) => row.includes(other.mark) && !row.includes(own.mark)),
  };
  if (rows.own.length === 0 || rows.other.length === 0 || rows.own.length + rows.other.length < all.length) {
    return [
      `${table}: the fixtures need a row for each of two collections and none that is anybody else's, and hold ` +
        `${rows.own.length}, ${rows.other.length} and ${all.length - rows.own.length - rows.other.length} (tests/integration/isolation/world.ts)`,
    ];
  }

  const { rows: columns } = await client.query<{ name: string }>(
    `select attname as name from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`,
    [`public.${name}`]
  );
  const list = columns.map((column) => quote(column.name)).join(", ");
  const given = `select ${list} from jsonb_populate_record(null::${name}, $1::jsonb)`;
  const insert = `insert into ${name} (${list}) ${given}`;
  // Without a WHERE on purpose. Once a statement reads a column, PostgreSQL holds the row it finds and
  // the row it leaves to the policy for reading as well, which hides that the one for writing is open.
  const overwrite = `update ${name} set (${list}) = (${given})`;
  const remove = `delete from ${name}`;
  const without = (gone: readonly string[]) => client.query(`delete from ${name} t where to_jsonb(t)::text = any($1)`, [gone]);

  const policies = await client.query<{ name: string }>("select polname as name from pg_policy where polrelid = $1::regclass", [`public.${name}`]);
  const has = new Set(policies.rows.map((policy) => policy.name));
  const ways = waysFor(own, rows);
  for (const policy of has) {
    if (!ways.some((way) => way.policy === policy || way.besides?.includes(policy))) {
      problems.push(`${table}: nothing here tries what its policy ${policy} lets through: add the way to waysFor (tests/integration/isolation/policies.ts)`);
    }
  }

  /** `sql` as the role, acting in `way`, with `gone` removed beforehand; then everything as before. */
  const attempt = async <T>(way: Way, gone: readonly string[], sql: string, params: unknown[], read: (rows: T[]) => void = () => {}): Promise<Outcome> => {
    await client.query("savepoint attempt");
    try {
      if (gone.length > 0) await without(gone);
      for (const [setting, value] of Object.entries(way.settings)) await client.query("select set_config($1, $2, true)", [setting, value]);
      await client.query(`set local role ${role}`);
      const result = await client.query(sql, params);
      read(result.rows as T[]);
      return { count: result.rowCount ?? 0 };
    } catch (error) {
      const { code, message } = error as Error & { code?: string };
      return code === "42501" && message.includes("row-level security") ? { refused: true } : { error: message };
    } finally {
      await client.query("rollback to savepoint attempt");
    }
  };

  for (const way of ways) {
    const open = way.policy !== undefined && has.has(way.policy);
    let shown: string[] = [];
    const reading = await attempt<{ row: string }>(way, [], `select to_jsonb(t)::text as row from ${name} t`, [], (read) => {
      shown = read.map(({ row }) => row);
    });
    if (!("count" in reading)) problems.push(`${table}, ${way.label}: reading fails: ${say(reading)}`);
    else if (open ? !way.right!(shown, rows) : shown.length > 0) {
      const theirs = shown.filter((row) => rows.other.includes(row)).length;
      problems.push(
        `${table}, ${way.label}: reads ${shown.length - theirs} of its own ${rows.own.length} row(s) and ${theirs} of the other's ${rows.other.length}`
      );
    }

    // Everything of the way's own is out of the way first, so whatever is written is the other's.
    const writes: [Command, string, readonly string[], string, unknown[]][] = [
      ["INSERT", "adds a row for the other", all, insert, [rows.other[0]]],
      ["UPDATE", "takes over or changes the other's rows", [...rows.own, ...rows.other.slice(1)], overwrite, [rows.own[0]]],
      ["DELETE", "deletes the other's rows", rows.own, remove, []],
    ];
    const may = open && table in TABLES_OF_THE_ADMINISTRATION ? (way.writes ?? []) : [];
    for (const [command, what, gone, sql, params] of writes) {
      const outcome = await attempt(way, gone, sql, params);
      if (may.includes(command)) {
        if (!("count" in outcome && outcome.count > 0)) problems.push(`${table}, ${way.label}: ${command} is meant to work: ${say(outcome)}`);
      } else if (!("refused" in outcome) && !("count" in outcome && outcome.count === 0)) problems.push(`${table}, ${way.label}: ${what}: ${say(outcome)}`);
    }
  }

  // A policy that lets nobody write would pass everything above.
  const acting = ways.find((way) => way.policy === (has.has("collection_scope") ? "collection_scope" : "person_scope"))!;
  if (!(table in TABLES_OF_THE_ADMINISTRATION)) {
    const closed = COMMANDS_WITHOUT_A_POLICY[table] ?? {};
    const rest = rows.own.slice(1);
    const moved = await attempt(acting, [...rows.other, ...rest], overwrite, [rows.other[0]]);
    if (!("refused" in moved) && !closed.UPDATE) problems.push(`${table}, ${acting.label}: moves a row of its own to the other: ${say(moved)}`);
    const controls: [Command, string, readonly string[], string, unknown[], number][] = [
      ["INSERT", "adds", all, insert, [rows.own[0]], 1],
      ["UPDATE", "changes", rest, overwrite, [rows.own[0]], 1],
      ["DELETE", "deletes", [], remove, [], rows.own.length],
    ];
    for (const [command, what, gone, sql, params, expected] of controls) {
      if (closed[command]) continue;
      const outcome = await attempt(acting, gone, sql, params);
      if (!("count" in outcome && outcome.count === expected)) {
        problems.push(`${table}, ${acting.label}: ${what} ${say(outcome)} of its own instead of ${expected}`);
      }
    }
  }
  return problems;
}
