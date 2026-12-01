import { APIError, createAuthMiddleware } from "better-auth/api";
import { isAdminEmail } from "./admin-rules";

/**
 * Whether new accounts may be created on this instance (#2713).
 *
 * The owner closed registration on 2026-11-27. It is an **environment switch, off by default** —
 * and since #2719 only the *default*: once an administrator has used the switch in the panel, that
 * setting decides and the environment is no longer read (`resolveRegistrationSwitch`). Off by default so
 * an instance is closed without anyone editing its `.env`, and a self-hoster who wants sign-ups
 * sets `STAMPORAMA_ALLOW_REGISTRATION=true`. **An instance with no account at all is always open**:
 * otherwise a fresh installation could never create its first one. That check needs the database,
 * so it lives in `registration-server.ts`; this module stays pure for the unit suite.
 */
export const REGISTRATION_ENV = "STAMPORAMA_ALLOW_REGISTRATION";

export const REGISTRATION_CLOSED_MESSAGE = "Registration of new accounts is closed on this instance.";

/** True when the switch says `true`, `1`, `yes` or `on` (any case); anything else, unset included, is off. */
export function registrationAllowedByEnv(env: Record<string, string | undefined> = process.env): boolean {
  const value = env[REGISTRATION_ENV]?.trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes" || value === "on";
}

/**
 * The registration switch, resolved (#2719): what an administrator set in the panel when they have
 * set anything, and the environment's default while they have not. `null` is "never set" — the
 * state every instance is in until the switch is first used.
 */
export function resolveRegistrationSwitch(adminSetting: boolean | null, envDefault: boolean): boolean {
  return adminSetting ?? envDefault;
}

export const ADMIN_ADDRESS_REFUSED_MESSAGE =
  "This email address cannot be used to create a new account on this instance.";

/**
 * Whether a sign-up with this email must be refused because the address is an administrator's
 * (#2748). An address listed in `ADMIN_EMAILS` makes whoever holds its account an administrator,
 * and the instance never verifies an address — so a new account may take a listed address only
 * while the instance has no account at all (first-run setup). Otherwise an administrator is an
 * account that already existed when its address was listed: the operator lists it on purpose.
 */
export function refusesAdminSignUp(
  email: unknown,
  instanceHasAccounts: boolean,
  adminEmails: string | undefined
): boolean {
  if (!instanceHasAccounts) return false;
  return typeof email === "string" && isAdminEmail(email, adminEmails);
}

/** Better Auth's path for creating an account with an email and a password. */
export const SIGN_UP_PATH = "/sign-up/email";

/**
 * The server-side half: a Better Auth `before` hook that refuses the sign-up endpoint with 403
 * while registration is closed, and — open or not — a sign-up with an administrator's address on
 * an instance that already has accounts (#2748, `refusesAdminSignUp`). Hiding the form is only the
 * courtesy; this is the rule. `ADMIN_EMAILS` is read on every call, like `isAdmin` reads it.
 */
export function signUpGuard(
  isRegistrationOpen: () => Promise<boolean>,
  instanceHasAccounts: () => Promise<boolean>
) {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path !== SIGN_UP_PATH) return;
    if (!(await isRegistrationOpen())) {
      throw new APIError("FORBIDDEN", { message: REGISTRATION_CLOSED_MESSAGE });
    }
    const email = (ctx.body as { email?: unknown } | undefined)?.email;
    if (refusesAdminSignUp(email, await instanceHasAccounts(), process.env.ADMIN_EMAILS)) {
      throw new APIError("FORBIDDEN", { message: ADMIN_ADDRESS_REFUSED_MESSAGE });
    }
  });
}
