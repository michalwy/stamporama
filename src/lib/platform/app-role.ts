// Which database role is the app's own, and how to connect as it (#3474; ADR-0095 decision 7). The step
// that makes the role (`scripts/migrate/app-role.ts`) and the app that connects as it
// (`database-connection.ts`, #3475) have to come to the same answer from the same environment, so the
// answer is worked out here and nowhere else.
//
// Pure on purpose: no connection. **Nothing here may put a password, or an
// address that holds one, into an error's text.**
import { scryptSync } from "node:crypto";
import { LoggableError } from "./error-text";

type Env = Readonly<Record<string, string | undefined>>;

/** The app's role, by name, where `<database>_app` will not do. */
export const APP_ROLE_SETTING = "STAMPORAMA_APP_DATABASE_ROLE";
/** The connection string of a role somebody made by hand. */
export const APP_URL_SETTING = "STAMPORAMA_APP_DATABASE_URL";
/** The way back (#3475): `on` has the app connect as the user in `DATABASE_URL`, as before it had a role. */
export const AS_OWNER_SETTING = "STAMPORAMA_CONNECT_AS_OWNER";

/** PostgreSQL cuts a longer name off without an error, and two installations could end up with one. */
const LONGEST_NAME = 63;

/** The settings say something that cannot be used. The text is for the operator. */
export class AppRoleSettingsError extends LoggableError {}

export interface AppRoleAccess {
  readonly role: string;
  /** To connect as it. Holds its password. */
  readonly url: string;
  /** Null for a role made by hand, whose password is its maker's business. */
  readonly password: string | null;
  /** Whether the installation chose the role, or this is what it gets for saying nothing. */
  readonly chosen: boolean;
}

/** Whether the installation named a role, in either setting. It then gets that one or none. */
export function choseTheRole(env: Env): boolean {
  return !!(env[APP_URL_SETTING]?.trim() || env[APP_ROLE_SETTING]?.trim());
}

/** Whether the installation went back to the owner's connection. Only a clear yes is one: what cannot be read
 *  leaves the policies in force. */
export function connectsAsOwner(env: Env): boolean {
  return ["on", "true", "1", "yes"].includes(env[AS_OWNER_SETTING]?.trim().toLowerCase() ?? "");
}

function parsed(value: string, setting: string): URL {
  try {
    return new URL(value);
  } catch {
    // Node's own error carries the address, password included.
    throw new AppRoleSettingsError(`${setting} is not a connection string (postgresql://user:password@host:5432/database)`);
  }
}

/** Who connects, with what, and to which database, read as `pg` reads it. */
function partsOf(url: URL, setting: string) {
  try {
    const user = url.searchParams.get("user") || decodeURIComponent(url.username);
    return {
      user,
      password: url.searchParams.get("password") || decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.slice(1)) || user,
    };
  } catch {
    throw new AppRoleSettingsError(`${setting} has a % that does not start an escaped character`);
  }
}

/**
 * The password of the app's role: worked out from the migrating role's, so an installation has no second
 * one to keep. It cannot be turned back, and it differs between databases and roles, so installations
 * that share a server and an account do not share this.
 */
function derivedPassword(password: string, database: string, role: string): string {
  const salt = JSON.stringify(["stamporama app role", database, role]);
  return scryptSync(password, salt, 32).toString("base64url");
}

export function appRoleAccess(env: Env): AppRoleAccess {
  const byHand = env[APP_URL_SETTING]?.trim();
  if (byHand) {
    const role = partsOf(parsed(byHand, APP_URL_SETTING), APP_URL_SETTING).user;
    if (!role) throw new AppRoleSettingsError(`${APP_URL_SETTING} names no user`);
    return { role, url: byHand, password: null, chosen: true };
  }

  const url = parsed(env.DATABASE_URL ?? "", "DATABASE_URL");
  const owner = partsOf(url, "DATABASE_URL");
  const named = env[APP_ROLE_SETTING]?.trim();
  const role = named || `${owner.database}_app`;
  if (Buffer.byteLength(role) > LONGEST_NAME) {
    throw new AppRoleSettingsError(
      `"${role}" is longer than the ${LONGEST_NAME} bytes PostgreSQL allows a name; set ${APP_ROLE_SETTING} to a shorter one`,
    );
  }
  if (!owner.password) {
    throw new AppRoleSettingsError(
      `DATABASE_URL carries no password to work the role's out from; make a role by hand and set ${APP_URL_SETTING}`,
    );
  }

  const password = derivedPassword(owner.password, owner.database, role);
  url.searchParams.delete("user");
  url.searchParams.delete("password");
  if (url.hostname) {
    url.username = encodeURIComponent(role);
    url.password = password;
  } else {
    // A socket named in the query (`postgresql:///database?host=/run/postgresql`): an address without a
    // host has no place for a user, and `URL` ignores one without a word.
    url.searchParams.set("user", role);
    url.searchParams.set("password", password);
  }
  return { role, url: url.toString(), password, chosen: !!named };
}
