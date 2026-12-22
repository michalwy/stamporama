import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { refuseDeletedAccount, withoutDeletedAccounts } from "./auth-deleted";
import { externalAuthOptions } from "./auth-external";
import { externalProvider } from "./auth-source";
import { prisma, type Db } from "./db";
import { SESSION_OPTIONS } from "./session-lifetime";
import { signUpGuard } from "./registration";
import { instanceHasAccounts, isRegistrationOpen } from "./registration-server";
import { withDigestedRateLimitKeys } from "./auth-rate-limit";
import { configuredClientIpHeader } from "./rate-limit";

// The header the instance's trusted reverse proxy sets (#2747): the app's own limiters key on it
// (`clientAddress`), and so does Better Auth's sign-in limiter, so the two agree. Unset, Better Auth
// keeps its default (`x-forwarded-for`, trusted only when it carries a single address).
const clientIpHeader = configuredClientIpHeader();

/** What an installation has whichever source its accounts come from. */
const sharedOptions = {
  // The adapter wants the whole client. It reaches what the library keeps, which is all the installation's.
  // A deleted account has no session there (#3485).
  database: prismaAdapter(withDigestedRateLimitKeys(withoutDeletedAccounts(prisma as unknown as Db)), { provider: "postgresql" }),
  // Being signed in lasts until the collector signs out (#1175). Better Auth's default is seven
  // days; the numbers and the reasoning are in `session-lifetime.ts`, which `src/proxy.ts` reads
  // too — the server-side span is only half of the fix, and the two halves have to agree.
  // `expiresIn` is also the `Max-Age` of the cookie written at sign-in, so it can never exceed
  // 400 days: above that the sign-in itself throws (#1468).
  session: SESSION_OPTIONS,
  // Its rate limit is counted in the database, so several copies of the app count together (#3449,
  // ADR-0094 §9). The limits are the library's own; like before, they apply in production only.
  rateLimit: { storage: "database" },
  ...(clientIpHeader ? { advanced: { ipAddress: { ipAddressHeaders: [clientIpHeader] } } } : {}),
} satisfies BetterAuthOptions;

/** The accounts the app keeps itself: an address and a password. */
const localOptions = {
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: { enabled: true },
  // New accounts only while registration is open (#2713), and an administrator's address only for
  // the instance's first account (#2748): refused server-side, whatever the UI shows.
  hooks: { before: signUpGuard(isRegistrationOpen, instanceHasAccounts) },
} satisfies BetterAuthOptions;

// One source of accounts, never both (#3479, ADR-0096): decided once, when the process starts.
const provider = externalProvider();

const ofSource = provider ? externalAuthOptions(provider, process.env.BETTER_AUTH_SECRET) : localOptions;

const options: BetterAuthOptions & typeof sharedOptions = {
  ...sharedOptions,
  ...ofSource,
  // And none is made for one, whichever way its person signs in.
  databaseHooks: {
    ...("databaseHooks" in ofSource ? ofSource.databaseHooks : {}),
    session: { create: { before: refuseDeletedAccount } },
  },
};

export const auth = betterAuth(options);
