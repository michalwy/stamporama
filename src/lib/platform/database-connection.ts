// As whom this process connects to the database (#3475; ADR-0095 decisions 7 and 8): as the app's own role,
// which may read and write rows and nothing else and which the policies bind, or, where an installation has
// no such role, as the user in `DATABASE_URL`, who owns the tables and whom no policy binds.
//
// It is settled once, by the first query, and holds until the process ends. **Nobody connects as the owner
// while `pnpm migrate` is still to come or at work** (ADR-0094 decision 3 lets a copy start before it): it
// may yet make the role, and until it has run the process is not ready anyway. **And a role the installation
// chose is never given up for the owner**: one that cannot be used leaves the process without a database, and
// not ready, until it can.
//
// `db.ts` holds the answer for the whole process. **No password, and no address that holds one, may get into
// what is said here.**
import { DatabaseError, escapeIdentifier } from "pg";
import {
  APP_ROLE_SETTING,
  APP_URL_SETTING,
  appRoleAccess,
  AppRoleSettingsError,
  AS_OWNER_SETTING,
  choseTheRole,
  connectsAsOwner,
  type AppRoleAccess,
} from "./app-role";
import { column, connected, findingsOf, HISTORY, MIGRATING, whyUnfit, wordsOf, type RoleFindings } from "./app-role-check";
import { LoggableError } from "./error-text";
import { APPLIED_MIGRATIONS, shippedMigrations, whatIsMissing } from "./migrations";
import { logError, logInfo, logWarning } from "./server-log";

type Env = Readonly<Record<string, string | undefined>>;

export interface DatabaseConnection {
  /** Where to connect, and as whom. Holds a password. */
  readonly url: string;
  /** Whether the policies bind this process. */
  readonly bound: boolean;
  /** For the operator, once, as the process starts. */
  readonly said: string;
  /** Whether `said` asks for something to be looked at. */
  readonly warns: boolean;
}

/** The role the installation chose cannot be used. The text is for the operator. */
export class AppRoleUnusableError extends LoggableError {}

const name = escapeIdentifier;

/** The tables of the migrations: those that belong to whoever owns their history, an extension's aside. */
const TABLES = `
  SELECT c.oid FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v')
    AND c.relowner = (SELECT relowner FROM pg_class WHERE oid = to_regclass('public.${name(HISTORY)}'))
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;

/** Try the role. Throws when the server does not answer: that says nothing about the role. */
async function tried({ url, role }: AppRoleAccess): Promise<RoleFindings> {
  const wrong = (what: string): RoleFindings => ({ wrong: `the role ${name(role)} ${what}`, tooMuch: null });
  try {
    return await connected(url, async (client) => {
      const { rows: tables } = await client.query<{ oid: number }>(TABLES);
      if (tables.length === 0) return wrong("finds no tables of Stamporama's. Run `migrate` first");
      const [oid] = await column<number>(client, `SELECT oid FROM pg_roles WHERE rolname = current_user`);
      const unfit = await whyUnfit(client, role, oid!);
      if (unfit) return wrong(unfit);
      const findings = await findingsOf(client, role, tables);
      return findings.wrong ? wrong(`cannot be used: ${findings.wrong}`) : findings;
    });
  } catch (error) {
    // 53 is a server with nothing to spare, 57 one that starts or stops. Whatever else the server answers
    // is about the role: its password, its right to connect, a rule for who may connect from where.
    if (!(error instanceof DatabaseError) || /^5[37]/.test(error.code ?? "")) throw error;
    return wrong(`cannot be used: ${wordsOf(error)}`);
  }
}

/** Ended as a sentence, unless what it quotes ends with a statement of SQL. */
const ended = (text: string) => (/[.;]$/.test(text) ? text : `${text}.`);
const THE_OWNER = "connected as the user in DATABASE_URL, who owns the tables";
const NOT_BOUND = "The database's policies, which keep one collection's rows from another, do not bind the app";

/** What the owner's connection says of the role, and of whether `migrate` may still do something about it. */
async function askTheOwner(ownerUrl: string, role: string): Promise<{ exists: boolean; stillToCome: string | null }> {
  return connected(ownerUrl, async (client) => {
    // First, so that a step that ends between the questions has made the role before the second.
    const [working] = await column<number>(
      client,
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1`,
      [MIGRATING],
    );
    const [history] = await column<boolean>(client, `SELECT to_regclass('public.${name(HISTORY)}') IS NOT NULL`);
    const applied = history ? (await client.query<{ name: string }>(APPLIED_MIGRATIONS)).rows : [];
    const missing = whatIsMissing(await shippedMigrations(), applied);
    const [exists] = await column<number>(client, `SELECT 1 FROM pg_roles WHERE rolname = $1`, [role]);
    return { exists: exists !== undefined, stillToCome: missing ?? (working ? "`migrate` is still at work" : null) };
  });
}

/** Choose, from the settings and from what the server says. Throws while the server does not answer or
 *  `migrate` is to come, and for a role that was chosen and cannot be used; whoever asks again gets a new
 *  answer. */
export async function chooseDatabaseConnection(env: Env, ownerUrl: string): Promise<DatabaseConnection> {
  const asOwner = (why: string): DatabaseConnection => ({
    url: ownerUrl,
    bound: false,
    said: `${THE_OWNER}: ${ended(why)} ${NOT_BOUND}.`,
    warns: true,
  });
  if (connectsAsOwner(env)) return asOwner(`${AS_OWNER_SETTING} is on`);

  let access: AppRoleAccess;
  try {
    access = appRoleAccess({ ...env, DATABASE_URL: ownerUrl });
  } catch (error) {
    if (!(error instanceof AppRoleSettingsError)) throw error;
    if (choseTheRole(env)) throw new AppRoleUnusableError(error.message);
    return asOwner(error.message);
  }

  const { wrong, tooMuch } = await tried(access);
  if (!wrong) {
    const said = `connected as the app's own role ${name(access.role)}, whom the policies bind`;
    return { url: access.url, bound: true, said: tooMuch ? `${said}. But ${ended(tooMuch)}` : `${said}.`, warns: tooMuch !== null };
  }

  const byHand = access.password === null;
  const unusable = () =>
    new AppRoleUnusableError(`${ended(wrong)} ${byHand ? APP_URL_SETTING : APP_ROLE_SETTING} names it, so the app connects as no other.`);
  // Whoever gave the app a connection string of its own may have kept the owner's from it.
  if (byHand) throw unusable();
  // The server gives a role that is not there the same answer as a wrong password.
  const { exists, stillToCome } = await askTheOwner(ownerUrl, access.role);
  if (stillToCome) throw new LoggableError(stillToCome);
  if (!exists) {
    return asOwner(`there is no role ${name(access.role)}. \`migrate\` makes it, or says how to: README.md, "The app's own database role"`);
  }
  if (access.chosen) throw unusable();
  return asOwner(`${ended(wrong)} \`migrate\` puts right what it can and says the rest`);
}

/** How long until the next try while the database does not answer. */
const AGAIN_AFTER_MS = 2_000;

/** Say in the log as whom this process connects, once it is settled. For the start of a process: until then
 *  it says why not, once for each reason that is the operator's to put right. */
export async function sayWhoConnects(connection: () => Promise<DatabaseConnection>, againAfterMs = AGAIN_AFTER_MS): Promise<void> {
  let complaint = "";
  for (;;) {
    try {
      const { said, warns } = await connection();
      return (warns ? logWarning : logInfo)(`[database] ${said}`);
    } catch (error) {
      // A server that does not answer, or is not at this version yet, is said by `health.ts`.
      if (error instanceof AppRoleUnusableError && error.message !== complaint) {
        complaint = error.message;
        logError(`[database] not connected: ${ended(complaint)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, againAfterMs).unref());
    }
  }
}
