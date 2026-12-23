import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { prepareAppRole } from "../../scripts/migrate/app-role";
import { appRoleAccess } from "../../src/lib/platform/app-role";
import {
  AppRoleUnusableError,
  chooseDatabaseConnection,
  sayWhoConnects,
  type DatabaseConnection,
} from "../../src/lib/platform/database-connection";
import { MIGRATING } from "../../src/lib/platform/app-role-check";
import { shippedMigrations } from "../../src/lib/platform/migrations";
import { smokeImageTexts } from "../fixtures/smoke-image-texts";

// **The migration step makes and checks the app's own database role, and the app connects as it** (#3474,
// #3475; ADR-0095 decision 7).
//
// Each case is a small database made for an account that is no superuser: the step asks which tables there
// are, not what they are for. That the role is enough for the app itself is tried on the whole schema in
// `database-handles.test.ts`, whose role this step makes.

const BASE = process.env.DATABASE_URL!;
const RUN = `app_role_${process.pid}_${Date.now()}`;
const quote = (name: string) => `"${name}"`;

let server: Client;
let count = 0;
const databases: string[] = [];
const roles: string[] = [];

before(async () => {
  server = new Client({ connectionString: BASE });
  await server.connect();
});
after(async () => {
  for (const name of databases) await server.query(`drop database if exists ${quote(name)} with (force)`);
  for (const name of roles.reverse()) await server.query(`drop role if exists ${quote(name)}`);
  await server.end();
});

async function role(name: string, options: string): Promise<string> {
  await server.query(`create role ${quote(name)} ${options}`);
  roles.push(name);
  return name;
}

interface Installation {
  name: string;
  owner: string;
  url: string;
  app: string;
}

const PASSWORD = "the-owners-word";
const urlOf = (database: string, user: string, password: string) => {
  const url = new URL(BASE);
  url.pathname = `/${database}`;
  url.username = user;
  url.password = password;
  return url.toString();
};
/** The same server and database, as the suite's superuser or somebody else. */
async function as<T>(url: string, sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}
const asRoot = <T>(database: string, sql: string, params: unknown[] = []) => {
  const url = new URL(BASE);
  url.pathname = `/${database}`;
  return as<T>(url.toString(), sql, params);
};

async function installation(options = "createrole"): Promise<Installation> {
  const name = `${RUN}_${++count}`;
  const owner = await role(`${name}_owner`, `login password '${PASSWORD}' ${options}`);
  await server.query(`create database ${quote(name)} owner ${quote(owner)}`);
  databases.push(name);
  roles.push(`${name}_app`);
  const url = urlOf(name, owner, PASSWORD);
  await as(url, `
    create table "_prisma_migrations" (migration_name text);
    insert into "_prisma_migrations" values ('first');
    create table "Stamp" (id int, collection text);
    alter table "Stamp" enable row level security;
    create policy one on "Stamp" using (collection = 'mine');
    insert into "Stamp" values (1, 'mine'), (2, 'theirs');`);
  return { name, owner, url, app: `${name}_app` };
}

const step = (at: Installation, env: Record<string, string> = {}) => prepareAppRole({ DATABASE_URL: at.url, ...env });

/** Everything the catalogue says about the role's rights, with the version of each row: a write shows. */
const state = (at: Installation) =>
  asRoot(at.name, `
    select 'role' as what, oid::text as id, xmin::text, rolpassword as value from pg_authid where rolname = $1
    union all select 'table', relname::text, xmin::text, relacl::text from pg_class where relnamespace = 'public'::regnamespace
    union all select 'schema', nspname::text, xmin::text, nspacl::text from pg_namespace where nspname = 'public'
    union all select 'database', datname::text, xmin::text, datacl::text from pg_database where datname = $2
    union all select 'default', oid::text, xmin::text, defaclacl::text from pg_default_acl
    order by 1, 2`, [at.app, at.name]);

async function ready(at: Installation, env: Record<string, string> = {}): Promise<string> {
  const { outcome, lines } = await step(at, env);
  assert.equal(outcome, "ready", lines.join("\n"));
  const text = lines.join("\n");
  quiet(text, at, env);
  return text;
}
async function refused(at: Installation, says: RegExp, env: Record<string, string> = {}): Promise<void> {
  const { outcome, lines, stops } = await step(at, env);
  const text = lines.join("\n");
  assert.equal(outcome, "refused", text);
  assert.equal(stops, Object.keys(env).length > 0, "only a role the installation chose keeps it from updating");
  assert.match(text, says);
  quiet(text, at, env);
}
/** What the step says never holds a password. */
function quiet(text: string, at: Installation, env: Record<string, string>): void {
  const secrets = [at.url, env.DATABASE_URL, env.STAMPORAMA_APP_DATABASE_URL].flatMap((url) => (url ? [new URL(url).password] : []));
  const worked = appRoleAccess({ DATABASE_URL: at.url, ...env }).password;
  for (const secret of [...secrets, worked, "SCRAM-SHA-256"]) if (secret) assert.ok(!text.includes(secret), "a password in the log");
}

describe("the app's own role is made", () => {
  let at: Installation;
  let url: string;
  before(async () => {
    at = await installation();
    await server.query(`revoke connect on database ${quote(at.name)} from public`);
    assert.match(await ready(at), /^made the app's own database role/);
    url = appRoleAccess({ DATABASE_URL: at.url }).url;
  });

  it("reads and writes the rows the policies leave it, and nothing beyond", async () => {
    assert.deepEqual(await as(url, `select id from "Stamp"`), [{ id: 1 }]);
    await as(url, `insert into "Stamp" values (3, 'mine')`);
    await as(url, `update "Stamp" set id = 4 where id = 3`);
    await as(url, `delete from "Stamp" where id = 4`);
    assert.deepEqual(await as(url, `select migration_name from "_prisma_migrations"`), [{ migration_name: "first" }]);
    for (const statement of [
      `insert into "Stamp" values (5, 'theirs')`,
      `truncate "Stamp"`,
      `drop table "Stamp"`,
      `alter table "Stamp" disable row level security`,
      `create table made_up (id int)`,
      `create schema made_up`,
      `create role made_up`,
      `insert into "_prisma_migrations" values ('second')`,
      `delete from "_prisma_migrations"`,
    ]) {
      await assert.rejects(as(url, statement), /permission denied|must be owner|row-level security/, statement);
    }
  });

  it("a second run changes nothing", async () => {
    const before = await state(at);
    assert.match(await ready(at), /is there and has all it needs/);
    assert.deepEqual(await state(at), before);
  });

  it("reaches the tables of later migrations at once, and those another account made after the next run", async () => {
    await as(at.url, `create table later (id int)`);
    await as(url, `insert into later values (1)`);
    await as(url, `delete from later`);
    await assert.rejects(as(url, `truncate later`), /permission denied/);

    await asRoot(at.name, `create table others (id int); alter table others owner to ${quote(at.owner)}`);
    await assert.rejects(as(url, `select * from others`), /permission denied/);
    assert.match(await ready(at), /reading and writing the rows of 1 table\(s\)$/m);
    await as(url, `select * from others`);
  });

  it("may not write a history that a reset made anew", async () => {
    await as(at.url, `drop table "_prisma_migrations"; create table "_prisma_migrations" (migration_name text)`);
    await as(url, `delete from "_prisma_migrations"`);
    await ready(at);
    await assert.rejects(as(url, `delete from "_prisma_migrations"`), /permission denied/);
  });

  it("gets a new password when the owner's is another", async () => {
    const changed = { ...at, url: urlOf(at.name, at.owner, "a-new-word") };
    await server.query(`alter role ${quote(at.owner)} password 'a-new-word'`);
    assert.match(await ready(changed), /a new password/);
    await assert.rejects(as(url, `select 1`), /password authentication failed/);
    await as(appRoleAccess({ DATABASE_URL: changed.url }).url, `select 1`);
    assert.match(await ready(changed), /has all it needs/);
  });
});

// The smoke test of a built image reads these words, and runs only in a release (#3574).
describe("the app's own role, in the words the image's smoke test waits for", () => {
  it("made, there, unchanged and checked", async () => {
    const at = await installation();
    const words = smokeImageTexts();
    const text = (name: string) => words(name).replace("stamporama_app", at.app);
    const says = (said: string, ...names: string[]) => {
      for (const name of [...names, "role_right"]) assert.ok(said.includes(text(name)), `"${text(name)}" is not in:\n${said}`);
    };
    assert.equal(appRoleAccess({ DATABASE_URL: "postgresql://u:p@db:5432/stamporama" }).role, "stamporama_app");
    const first = await ready(at);
    says(first, "role_made");
    assert.ok(!first.includes(text("role_there")));
    says(await ready(at), "role_there", "role_unchanged");
  });
});

describe("the app's own role, two installations on one server", () => {
  it("each has its own, and neither reaches the other's rows", async () => {
    const [one, two] = [await installation(), await installation()];
    await ready(one);
    await ready(two);
    const [first, second] = [one, two].map((at) => appRoleAccess({ DATABASE_URL: at.url }));
    assert.notEqual(first!.password, second!.password);
    await assert.rejects(as(urlOf(two.name, first!.role, first!.password!), `select * from "Stamp"`), /permission denied/);
    // The second of them told to use the first one's.
    const before = await state(one);
    await refused(two, /is already used by another database of this server \("app_role_/, { STAMPORAMA_APP_DATABASE_ROLE: one.app });
    assert.deepEqual(await state(one), before);
  });

  it("runs at the same moment without a failure", async () => {
    const at = await installation();
    const said = await Promise.all([ready(at), ready(at), ready(at)]);
    assert.equal(said.filter((text) => /^made /.test(text)).length, 1);
  });
});

describe("an account that may not create roles", () => {
  it("is told how to have it made, and nothing changes", async () => {
    const at = await installation("");
    const before = await state(at);
    const { outcome, lines } = await step(at);
    assert.equal(outcome, "not made");
    assert.deepEqual(await step(at, { STAMPORAMA_APP_DATABASE_ROLE: at.app }), { outcome, lines, stops: false });
    assert.match(lines.join("\n"), new RegExp(`CREATE ROLE "${at.app}" LOGIN;`));
    assert.match(lines.join("\n"), /STAMPORAMA_APP_DATABASE_URL/);
    quiet(lines.join("\n"), at, {});
    assert.deepEqual(await state(at), before);
  });

  it("gives a role made by hand its rights, and leaves its password", async () => {
    const at = await installation("");
    const app = await role(`${at.name}_hand`, `login password 'by-hand'`);
    const env = { STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, app, "by-hand") };
    assert.match(await ready(at, env), /is there\. It was given/);
    assert.deepEqual(await as(env.STAMPORAMA_APP_DATABASE_URL, `select id from "Stamp"`), [{ id: 1 }]);
    assert.match(await ready(at, env), /has all it needs/);
    await refused(at, /password authentication failed/, { STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, app, "mistyped") });
    await as(env.STAMPORAMA_APP_DATABASE_URL, `select 1`);
    await refused(at, /does not exist/, { STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, `${app}_gone`, "by-hand") });
  });

  it("is told what only the database's owner can give", async () => {
    const at = await installation();
    const landlord = await role(`${at.name}_landlord`, "");
    await server.query(`alter database ${quote(at.name)} owner to ${quote(landlord)}`);
    await server.query(`grant connect on database ${quote(at.name)} to ${quote(at.owner)}`);
    assert.match(await ready(at), new RegExp(`may connect only because everybody may.*GRANT CONNECT ON DATABASE "${at.name}" TO "${at.app}";`));
    await server.query(`revoke connect on database ${quote(at.name)} from public`);
    await refused(at, new RegExp(`GRANT CONNECT ON DATABASE "${at.name}" TO "${at.app}";`));
    await server.query(`grant connect on database ${quote(at.name)} to ${quote(at.app)}`);
    await ready(at);
  });
});

describe("a role the app must not use is refused and left as it is", () => {
  let at: Installation;
  before(async () => {
    at = await installation("");
  });

  /** A role made by hand with `options`, then `prepared`, refused with `says`. */
  async function hand(kind: string, options: string, says: RegExp, prepared: (name: string) => string = () => "") {
    const name = await role(`${at.name}_${kind}`, `login password 'by-hand' ${options}`);
    const sql = prepared(quote(name));
    if (sql) await asRoot(at.name, sql);
    const before = await state({ ...at, app: name });
    await refused(at, says, { STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, name, "by-hand") });
    assert.deepEqual(await state({ ...at, app: name }), before);
  }

  it("a superuser", () => hand("super", "superuser", /" is a superuser/));
  it("one that row-level security does not bind", () => hand("bypass", "bypassrls", /" is not bound by row-level security/));
  it("one that may create roles", () => hand("maker", "createrole", /" may create roles/));
  it("one that owns a table", () => hand("holder", "", /owns tables \("owned"\)/, (name) => `create table owned (id int); alter table owned owner to ${name}`));
  it("a member of a role that is any of these", async () => {
    const boss = await role(`${at.name}_boss`, "bypassrls");
    await hand("member", "", /is a member of ".*_boss", which is not bound/, (name) => `grant ${quote(boss)} to ${name}`);
    await hand("deputy", "", /owns tables/, (name) => `grant ${quote(at.owner)} to ${name}`);
  });
  it("one that another database uses", async () => {
    const other = await installation();
    await hand("shared", "", /already used by another database/, (name) => `grant connect on database ${quote(other.name)} to ${name}`);
  });

  it("one of the same name that somebody else made", async () => {
    const mine = await installation();
    await server.query(`create role ${quote(mine.app)} login password 'for-reports'`);
    const before = await state(mine);
    await refused(mine, /was not made by this step/);
    assert.deepEqual(await state(mine), before);
  });

  it("one that may do more than its rows, when it is tried", async () => {
    const mine = await installation();
    await ready(mine);
    for (const [given, taken, says] of [
      [`grant truncate on "Stamp" to public`, `revoke truncate on "Stamp" from public`, /more than reading and writing rows is allowed in "Stamp"/],
      [`grant create on schema public to public`, `revoke create on schema public from public`, /tables can be created/],
      [`grant create on database ${quote(mine.name)} to public`, `revoke create on database ${quote(mine.name)} from public`, /schemas can be created/],
    ] as const) {
      await asRoot(mine.name, given);
      await refused(mine, says);
      await asRoot(mine.name, taken);
    }
    await ready(mine);
  });

  it("one that belongs to another database than the migrating role", async () => {
    const other = await installation();
    const name = await role(`${at.name}_astray`, `login password 'by-hand'`);
    await refused(at, /another database than the one DATABASE_URL names/, { STAMPORAMA_APP_DATABASE_URL: urlOf(other.name, name, "by-hand") });
  });
});

// As whom the app connects (#3475). What it can do as the role is tried by the rest of the suite, which
// runs again connected that way (`isolation/restricted-run.ts`).
describe("the app connects", () => {
  /** An installation whose database is at this version. */
  async function current(options?: string): Promise<Installation> {
    const at = await installation(options);
    await as(at.url, `alter table "_prisma_migrations" add finished_at timestamptz default now(), add rolled_back_at timestamptz`);
    await as(at.url, `insert into "_prisma_migrations" select unnest($1::text[])`, [await shippedMigrations()]);
    return at;
  }

  /** What the app settles on, and what is true of whoever it is there. */
  async function chosen(at: Installation, env: Record<string, string> = {}): Promise<DatabaseConnection & { who: string }> {
    const connection = await chooseDatabaseConnection(env, at.url);
    quiet(connection.said, at, env);
    const [{ who, rows }] = await as<{ who: string; rows: number }>(
      connection.url,
      `select current_user::text as who, (select count(*)::int from "Stamp") as rows`,
    );
    assert.equal(rows, connection.bound ? 1 : 2, "what it says of the policies is so");
    return { ...connection, who };
  }
  async function asTheOwner(at: Installation, says: RegExp, env: Record<string, string> = {}): Promise<void> {
    const { who, bound, said, warns } = await chosen(at, env);
    assert.deepEqual([who, bound, warns], [at.owner, false, true], said);
    assert.match(said, says);
    assert.match(said, /policies.* do not bind the app\.$/);
  }
  async function asNobody(at: Installation, says: RegExp, env: Record<string, string>): Promise<void> {
    await assert.rejects(chooseDatabaseConnection(env, at.url), (error: Error) => {
      assert.ok(error instanceof AppRoleUnusableError, String(error));
      assert.match(error.message, says);
      quiet(JSON.stringify(error, Object.getOwnPropertyNames(error)), at, env);
      return true;
    });
  }

  it("as its own role once the step has made it, and as the owner until then", async () => {
    const at = await current();
    await asTheOwner(at, new RegExp(`there is no role "${at.app}"\\. \`migrate\` makes it`));
    await ready(at);
    const { who, bound, said, warns } = await chosen(at);
    assert.deepEqual([who, bound, warns], [at.app, true, false]);
    assert.equal(said, `connected as the app's own role "${at.app}", whom the policies bind.`);
  });

  it("as the owner where the account may not create roles", async () => {
    const at = await current("");
    assert.equal((await step(at)).outcome, "not made");
    await asTheOwner(at, /there is no role/);
    // As the step, which lets such an update go on although the role was named.
    await asTheOwner(at, /there is no role/, { STAMPORAMA_APP_DATABASE_ROLE: at.app });
  });

  it("as the owner again when the installation goes back, whatever became of the role", async () => {
    const at = await current();
    const back = { STAMPORAMA_CONNECT_AS_OWNER: " On " };
    assert.match(await ready(at, back), /does not connect as it, because STAMPORAMA_CONNECT_AS_OWNER is on$/m);
    await asTheOwner(at, /STAMPORAMA_CONNECT_AS_OWNER is on/, back);
    for (const unclear of ["off", "", "onn"]) assert.equal((await chosen(at, { STAMPORAMA_CONNECT_AS_OWNER: unclear })).who, at.app);

    const broken = { ...back, STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, `${at.name}_gone`, "by-hand") };
    const { outcome, stops } = await step(at, broken);
    assert.deepEqual([outcome, stops], ["refused", false], "a role nothing connects as does not keep it from updating");
    await asTheOwner(at, /STAMPORAMA_CONNECT_AS_OWNER is on/, broken);
  });

  it("as the role in a connection string of its own, without knowing the owner's, or not at all", async () => {
    const at = await current("");
    const app = await role(`${at.name}_hand`, `login password 'by-hand'`);
    const env = { STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, app, "by-hand") };
    await asNobody(at, /cannot be used: rows cannot be read and written in/, env);
    await ready(at, env);
    assert.equal((await chosen(at, env)).who, app);
    assert.equal((await chooseDatabaseConnection(env, "postgresql://nobody@nowhere.invalid/none")).url, env.STAMPORAMA_APP_DATABASE_URL);

    await asNobody(at, /password authentication failed.*STAMPORAMA_APP_DATABASE_URL names it/, {
      STAMPORAMA_APP_DATABASE_URL: urlOf(at.name, app, "mistyped"),
    });
    await assert.rejects(chooseDatabaseConnection({ STAMPORAMA_APP_DATABASE_URL: "postgresql://:hush@db/stamps" }, at.url), (error: Error) => {
      assert.ok(error instanceof AppRoleUnusableError);
      return error.message === "STAMPORAMA_APP_DATABASE_URL names no user";
    });
  });

  it("as no role that the step refuses: as the owner, or not at all when the installation named it", async () => {
    const at = await current();
    await ready(at);
    const named = { STAMPORAMA_APP_DATABASE_ROLE: at.app };
    const boss = await role(`${at.name}_boss`, "bypassrls");
    for (const [given, taken, says] of [
      [`alter role ${quote(at.app)} bypassrls`, `alter role ${quote(at.app)} nobypassrls`, /is not bound by row-level security/],
      [`alter role ${quote(at.app)} createdb`, `alter role ${quote(at.app)} nocreatedb`, /may create databases/],
      [`grant ${quote(boss)} to ${quote(at.app)}`, `revoke ${quote(boss)} from ${quote(at.app)}`, /is a member of ".*_boss", which is not bound/],
      [`revoke update on "Stamp" from ${quote(at.app)}`, `grant update on "Stamp" to ${quote(at.app)}`, /rows cannot be read and written in "Stamp"/],
      [`alter role ${quote(at.app)} nologin`, `alter role ${quote(at.app)} login`, /not permitted to log in/],
    ] as const) {
      await asRoot(at.name, given);
      await asTheOwner(at, says);
      await asNobody(at, says, named);
      await asRoot(at.name, taken);
    }
    assert.equal((await chosen(at, named)).who, at.app);
  });

  it("as a role that may do more than it needs, which is still less than the owner, and says so", async () => {
    const at = await current();
    await ready(at);
    await asRoot(at.name, `grant create on schema public to public`);
    assert.match((await step(at)).lines.join("\n"), /The app connects as it all the same\.$/);
    for (const env of [{}, { STAMPORAMA_APP_DATABASE_ROLE: at.app }] as Record<string, string>[]) {
      const { who, warns, said } = await chosen(at, env);
      assert.deepEqual([who, warns], [at.app, true]);
      assert.match(said, /But tables can be created\. .*REVOKE CREATE ON SCHEMA public FROM PUBLIC;$/);
    }
  });

  it("as the owner while the role still has the password of the owner's old one", async () => {
    const at = await current();
    await ready(at);
    await server.query(`alter role ${quote(at.owner)} password 'a-new-word'`);
    const changed = { ...at, url: urlOf(at.name, at.owner, "a-new-word") };
    await asTheOwner(changed, /password authentication failed.*`migrate` puts right what it can/);
    await ready(changed);
    assert.equal((await chosen(changed)).who, at.app);
  });

  it("and an operator can ask beforehand what is there, as README.md says", async () => {
    const section = /^#### Before you update.*?^```sql\n(.*?)^```$/ms.exec(readFileSync("README.md", "utf8"))![1]!;
    const questions = section.split(/;$/m).filter((question) => question.trim());
    assert.equal(questions.length, 3);
    const at = await current();
    await as(at.url, `create table collection (id int)`);
    const reports = await role(`${at.name}_reports`, "login");
    await asRoot(at.name, `grant select on collection to ${quote(reports)}`);
    const before = await state(at);
    const ask = async () => {
      const answers: object[][] = [];
      for (const question of questions) answers.push(await as<object>(at.url, question));
      return answers;
    };
    const [who, connected, readers] = await ask();
    assert.deepEqual(who, [{ user: at.owner, "may create roles": true, "the role is there": false }]);
    assert.ok(connected!.some((row) => "user" in row && row.user === at.owner));
    const mine = (rows: object[]) => rows.filter((row) => "role" in row && String(row.role).startsWith(at.name));
    assert.deepEqual(mine(readers!), [
      { role: at.owner, "may log in": true, "sees every row": true },
      { role: reports, "may log in": true, "sees every row": false },
    ]);
    assert.deepEqual(await state(at), before, "they only read");

    await ready(at);
    const [then, , readersThen] = await ask();
    assert.deepEqual(then, [{ user: at.owner, "may create roles": true, "the role is there": true }]);
    assert.ok(mine(readersThen!).some((row) => "role" in row && row.role === at.app));
  });

  it("in the words the image's smoke test waits for", async () => {
    const words = smokeImageTexts();
    const text = (name: string) => words(name).replace("stamporama_app", at.app);
    const at = await current("");
    const { lines } = await step(at);
    assert.ok(lines.join("\n").includes(text("role_not_made")));
    assert.ok((await chosen(at)).said.startsWith(text("as_owner")));
    await server.query(`alter role ${quote(at.owner)} createrole`);
    await ready(at);
    assert.ok((await chosen(at)).said.startsWith(text("as_role")));
  });

  it("as nobody while the step is to come or at work, for it may yet make the role", async () => {
    const updated = await current();
    const last = (await shippedMigrations()).at(-1)!;
    await as(updated.url, `delete from "_prisma_migrations" where migration_name = $1`, [last]);
    await assert.rejects(chooseDatabaseConnection({}, updated.url), new RegExp(`the database lacks 1 migration\\(s\\), ${last} first`));
    await as(updated.url, `insert into "_prisma_migrations" values ($1)`, [last]);

    const working = new Client({ connectionString: updated.url, application_name: MIGRATING });
    await working.connect();
    await assert.rejects(chooseDatabaseConnection({}, updated.url), /`migrate` is still at work/);
    // The owner is not needed for a role that is there, so nothing is waited for.
    await ready(updated);
    assert.equal((await chosen(updated)).who, updated.app);
    await working.end();
  });

  it("only once the server answers, and says so once", async (t) => {
    const at = await current();
    await ready(at);
    // Nobody listens there: that says nothing about the role, so it is not taken for a missing one.
    await assert.rejects(chooseDatabaseConnection({}, "postgresql://u:p@127.0.0.1:1/none"), /ECONNREFUSED/);

    const lines: string[] = [];
    for (const kind of ["log", "warn", "error"] as const) t.mock.method(console, kind, (line: string) => lines.push(`${kind}: ${line}`));
    const answers = [new Error("away"), new AppRoleUnusableError("not that one"), new AppRoleUnusableError("not that one"), null];
    await sayWhoConnects(async () => {
      const error = answers.shift();
      if (error) throw error;
      return chooseDatabaseConnection({}, at.url);
    }, 1);
    assert.deepEqual(lines, [
      "error: [database] not connected: not that one.",
      `log: [database] connected as the app's own role "${at.app}", whom the policies bind.`,
    ]);
  });
});
