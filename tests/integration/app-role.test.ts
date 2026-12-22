import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { prepareAppRole } from "../../scripts/migrate/app-role";
import { appRoleAccess } from "../../src/lib/platform/app-role";
import { smokeImageTexts } from "../fixtures/smoke-image-texts";

// **The migration step makes and checks the app's own database role** (#3474, ADR-0095 decision 7).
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
