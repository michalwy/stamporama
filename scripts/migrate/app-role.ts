import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { type Client, DatabaseError, escapeIdentifier, escapeLiteral } from "pg";
import {
  APP_ROLE_SETTING,
  APP_URL_SETTING,
  appRoleAccess,
  AppRoleSettingsError,
  AS_OWNER_SETTING,
  choseTheRole,
  connectsAsOwner,
  type AppRoleAccess,
} from "../../src/lib/platform/app-role";
import { column, connected, findingsOf, HISTORY, RIGHTS, whyUnfit, wordsOf } from "../../src/lib/platform/app-role-check";

/**
 * The part of `pnpm migrate` that makes the app's own database role and checks what it may do (#3474,
 * ADR-0095 decision 7). It may read and write rows and nothing else, and the policies that keep one
 * collection from another bind it, as they do not bind the owner of the tables. The app connects as it from
 * its next start on (#3475, `src/lib/platform/database-connection.ts`).
 *
 * Every right is asked for before it is given, so a second run writes nothing. No password is in a
 * statement or in anything said here: a new one reaches the server as the verifier it would store.
 */

/** Marks a role as this step's, and with it whose password the step may change. */
const MARK = "Stamporama: the app's own role, made by pnpm migrate";

export interface AppRoleResult {
  /**
   * - `ready`: the role is there and may do what it has to and no more.
   * - `not made`: this account may not create roles, which is nobody's mistake.
   * - `refused`: the role cannot be used, or the step failed.
   */
  outcome: "ready" | "not made" | "refused";
  /** For the operator. */
  lines: string[];
  /**
   * Whether this must stop the update: a role was refused that the installation chose, and the app would
   * connect as no other. One that set nothing did not ask for a role, and is updated without it.
   */
  stops: boolean;
}

/** The role cannot be used. The text is for the operator. */
class Refused extends Error {}
/** It can be used, and may do what the app has no need of. */
class MayDoTooMuch extends Refused {}
class MayNotCreate extends Error {}

const name = escapeIdentifier;

/** What the server would store for this password (RFC 5803), so that a statement log has no password. */
export function scramVerifier(password: string, salt = randomBytes(16)): string {
  const iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const key = (label: string) => createHmac("sha256", salted).update(label).digest();
  const stored = createHash("sha256").update(key("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${key("Server Key").toString("base64")}`;
}

/** Stamporama's tables: those of the schema that are the migrating role's to give, an extension's aside. */
const TABLES = `
  SELECT c.oid, c.relname FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v')
    AND pg_has_role(current_user, c.relowner, 'USAGE')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;

interface Role {
  oid: number;
  ours: boolean;
}

async function findRole(client: Client, role: string): Promise<Role | null> {
  const { rows } = await client.query<Role>(
    `SELECT oid, coalesce(shobj_description(oid, 'pg_authid') = $2, false) AS ours FROM pg_roles WHERE rolname = $1`,
    [role, MARK],
  );
  return rows[0] ?? null;
}

/** A role the policies would not bind, that could change the schema, or that is somebody else's. */
async function refuseUnfit(client: Client, access: AppRoleAccess, { oid, ours }: Role): Promise<void> {
  const refuse = (why: string) => {
    const other = access.chosen ? "" : ` Name another with ${APP_ROLE_SETTING}.`;
    throw new Refused(`the role ${name(access.role)} ${why}, so the app must not use it. It was left as it is.${other}`);
  };

  const why = await whyUnfit(client, access.role, oid);
  if (why !== null) refuse(why);
  if (access.password !== null && !ours) {
    refuse(`was not made by this step, which would change its password. If it is meant for the app, set ${APP_URL_SETTING}`);
  }
}

async function createRole(client: Client, access: AppRoleAccess): Promise<void> {
  if (access.password === null) throw new Refused(`${APP_URL_SETTING} names the role ${name(access.role)}, which does not exist.`);
  const [may] = await column<boolean>(client, `SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user`);
  if (!may) throw new MayNotCreate();
  // What it may not be is what PostgreSQL gives nobody unasked. Saying so needs a superuser in some versions.
  await client.query(`CREATE ROLE ${name(access.role)} LOGIN PASSWORD ${escapeLiteral(scramVerifier(access.password))}`);
  await client.query(`COMMENT ON ROLE ${name(access.role)} IS ${escapeLiteral(MARK)}`);
}

/** Gives the role what it lacks, and says what that was and what this account could not give. */
async function giveRights(client: Client, role: string, oid: number): Promise<{ did: string[]; notes: string[] }> {
  const did: string[] = [];
  const notes: string[] = [];
  const to = name(role);

  // By name, although PostgreSQL gives both to everybody: an installation may have taken that back, or
  // may yet. Only an account that may pass the right on can.
  const [database] = await column<string>(client, `SELECT current_database()`);
  for (const { right, on, table, acl, key, value } of [
    { right: "CONNECT", on: `DATABASE ${name(database!)}`, table: "database", acl: "datacl", key: "datname", value: database },
    { right: "USAGE", on: "SCHEMA public", table: "schema", acl: "nspacl", key: "nspname", value: "public" },
  ]) {
    const [state] = await column<string>(
      client,
      `SELECT CASE
         WHEN EXISTS (SELECT 1 FROM aclexplode(${acl}) a WHERE a.grantee = $1::oid AND a.privilege_type = '${right}') THEN 'has it'
         WHEN has_${table}_privilege(oid, '${right} WITH GRANT OPTION') THEN 'can be given'
         WHEN has_${table}_privilege($1::oid, oid, '${right}') THEN 'as everybody has'
         ELSE 'lacks it' END
       FROM ${table === "database" ? "pg_database" : "pg_namespace"} WHERE ${key} = $2`,
      [oid, value],
    );
    const statement = `GRANT ${right} ON ${on} TO ${to}`;
    if (state === "can be given") {
      await client.query(statement);
      did.push(`${right} on ${on.toLowerCase().startsWith("database") ? "the database" : "the schema"}`);
    } else if (state === "lacks it") {
      throw new Refused(`the role ${to} needs a right this account may not give. As the owner of the ${table} or a superuser: ${statement};`);
    } else if (state === "as everybody has" && right === "CONNECT") {
      notes.push(`it may connect only because everybody may. Before that is ever taken back, as the database's owner or a superuser: ${statement};`);
    }
  }

  const lacking = await column<string>(
    client,
    `SELECT relname FROM (${TABLES}) t WHERE relname <> $2 AND NOT (${RIGHTS.map((right) => `has_table_privilege($1::oid, oid, '${right}')`).join(" AND ")}) ORDER BY relname`,
    [oid, HISTORY],
  );
  if (lacking.length > 0) {
    await client.query(`GRANT ${RIGHTS.join(", ")} ON ${lacking.map((table) => `public.${name(table)}`).join(", ")} TO ${to}`);
    did.push(`reading and writing the rows of ${lacking.length} table(s)`);
  }

  // Whether the app is ready is answered from the history, which only a migration writes. A history made
  // anew, by a reset, comes with the rights set as the default below.
  const [history] = await column<{ reads: boolean; writes: boolean }>(
    client,
    `SELECT json_build_object('reads', has_table_privilege($1::oid, oid, 'SELECT'), 'writes', has_table_privilege($1::oid, oid, 'INSERT, UPDATE, DELETE'))
     FROM (${TABLES}) t WHERE relname = $2`,
    [oid, HISTORY],
  );
  if (history && !history.reads) {
    await client.query(`GRANT SELECT ON public.${name(HISTORY)} TO ${to}`);
    did.push("reading the history of the migrations");
  }
  if (history?.writes) await client.query(`REVOKE INSERT, UPDATE, DELETE ON public.${name(HISTORY)} FROM ${to}`);

  const [defaults] = await column<number>(
    client,
    `SELECT count(DISTINCT a.privilege_type)::int FROM pg_default_acl d, aclexplode(d.defaclacl) a
     WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)
       AND d.defaclnamespace = 'public'::regnamespace AND d.defaclobjtype = 'r'
       AND a.grantee = $1::oid AND a.privilege_type = ANY ($2)`,
    [oid, RIGHTS],
  );
  if (defaults !== RIGHTS.length) {
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ${RIGHTS.join(", ")} ON TABLES TO ${to}`);
    did.push("the same for the tables of later migrations");
  }
  return { did, notes };
}

/** The database and the run of its server, which another server's database of the same name has not. */
const WHERE = `SELECT current_database() || ' ' || extract(epoch FROM pg_postmaster_start_time())`;

/** Connected as the role: does it have what the app needs, and nothing the app must not have? */
async function checkAsRole(url: string, role: string, tables: { oid: number; relname: string }[], where: string): Promise<void> {
  await connected(url, async (client) => {
    const connectedAs = `connected as the role ${name(role)}`;
    const [there] = await column<string>(client, WHERE);
    if (there !== where) throw new Refused(`${connectedAs}, this is another database than the one DATABASE_URL names.`);
    const { wrong, tooMuch } = await findingsOf(client, role, tables);
    if (wrong) throw new Refused(`${connectedAs}, ${wrong}`);
    if (tooMuch) throw new MayDoTooMuch(`${connectedAs}, ${tooMuch}`);
  });
}

async function inTransaction<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL statement_timeout = '60s'");
    // Two runs at the same moment would both find the role missing.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('stamporama app role'))");
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function prepare(databaseUrl: string, access: AppRoleAccess, asOwner: boolean): Promise<string[]> {
  return connected(databaseUrl, async (client) => {
    const role = name(access.role);
    const { made, did, notes, tables, where } = await inTransaction(client, async () => {
      let found = await findRole(client, access.role);
      const made = !found;
      if (found) {
        await refuseUnfit(client, access, found);
      } else {
        await createRole(client, access);
        found = (await findRole(client, access.role))!;
      }
      return {
        made,
        ...(await giveRights(client, access.role, found.oid)),
        tables: (await client.query<{ oid: number; relname: string }>(`${TABLES}`)).rows,
        where: (await column<string>(client, WHERE))[0]!,
      };
    });

    const check = () => checkAsRole(access.url, access.role, tables, where);
    try {
      await check();
    } catch (error) {
      const wrongPassword = error instanceof DatabaseError && error.code === "28P01";
      if (!wrongPassword || made || access.password === null) throw error;
      // The migrating role's password is another than when the role was made, and so is the one worked out from it.
      const verifier = scramVerifier(access.password);
      await inTransaction(client, () => client.query(`ALTER ROLE ${role} PASSWORD ${escapeLiteral(verifier)}`));
      did.push("a new password, since DATABASE_URL's is another now");
      await check();
    }

    const change = made ? `made the app's own database role ${role}` : `the app's own database role ${role} is there`;
    return [
      did.length > 0 ? `${change}. It was given ${did.join(", ")}` : `${change} and has all it needs`,
      ...notes,
      `checked: it reads and writes rows, changes no table, and the policies bind it. ${asOwner ? NOT_USED : "The app connects as it"}`,
    ];
  });
}

const NOT_USED = `The app does not connect as it, because ${AS_OWNER_SETTING} is on`;

function byHand(access: AppRoleAccess): string[] {
  const role = name(access.role);
  return [
    `the app's own database role was not made: the user in DATABASE_URL may not create roles. Stamporama works as before without it.`,
    `to have it, as an administrator of the server: CREATE ROLE ${role} LOGIN; and a password for it, in psql with \\password ${role}`,
    `then set ${APP_URL_SETTING} to DATABASE_URL with that user and password. The next run gives the role its rights. See README.md, "The app's own database role"`,
  ];
}

/** Never throws. */
export async function prepareAppRole(env: Readonly<Record<string, string | undefined>>): Promise<AppRoleResult> {
  const asOwner = connectsAsOwner(env);
  const stops = choseTheRole(env) && !asOwner;
  let access: AppRoleAccess | null = null;
  try {
    access = appRoleAccess(env);
    return { outcome: "ready", stops: false, lines: await prepare(env.DATABASE_URL!, access, asOwner) };
  } catch (error) {
    if (error instanceof MayNotCreate && access) return { outcome: "not made", stops: false, lines: byHand(access) };
    const known = error instanceof Refused || error instanceof AppRoleSettingsError;
    const line = known ? error.message : `the app's own database role could not be made or checked: ${wordsOf(error)}`;
    if (stops) return { outcome: "refused", stops, lines: [line] };
    // What it may do too much, the user in DATABASE_URL may do as well, and that and more without it.
    const uses = error instanceof MayDoTooMuch ? "The app connects as it all the same" : "Stamporama works as before without that role";
    return { outcome: "refused", stops, lines: [line, `${asOwner ? NOT_USED : uses}.`] };
  }
}
