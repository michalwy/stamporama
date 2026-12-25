import "server-only";
import { createHmac } from "node:crypto";
import type { AuthContext, BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { decodeJwt } from "jose";
import { checkAdmission, releaseAddress } from "./auth-admission";
import { refusalCode, type AdmissionRefusal, type Arrival } from "./auth-admission-rules";
import { carriedGrantOf } from "./auth-grant";
import {
  EXTERNAL_PROVIDER_ID,
  OIDC_ISSUER_SETTING,
  discoveryAddress,
  externalAccountKey,
  type ExternalProvider,
} from "./auth-source";
import { SIGNED_OUT_PATH, SIGN_IN_REFUSED_PATH } from "./sign-in-return";
import { LoggableError } from "./platform/error-text";
import { logError } from "./platform/server-log";

// Better Auth as an installation with an external provider configures it (#3479; ADR-0096 decisions 2
// to 5 and 11). `auth.ts` picks between this and the accounts the app keeps itself.
//
// The library does the protocol: discovery, the authorization code flow with PKCE, the nonce, and the
// ID token's signature, issuer and audience. What is here is what the app decides about the person
// who arrives.

/**
 * The library's endpoints that are switched off: passwords and registration, whatever changes an
 * account whose name, address and existence belong to the provider, and the provider's own tokens.
 *
 * `/sign-in/social` is among them. A sign-in starts at `/sign-in/start`, which asks the library
 * itself, so no caller chooses where it ends or offers an ID token of its own in place of a sign-in.
 */
const SWITCHED_OFF = [
  "/sign-up/email",
  "/sign-in/email",
  "/sign-in/social",
  "/request-password-reset",
  "/reset-password",
  "/verify-password",
  "/change-password",
  "/send-verification-email",
  "/verify-email",
  "/change-email",
  "/update-user",
  "/delete-user",
  "/delete-user/callback",
  "/link-social",
  "/unlink-account",
  "/get-access-token",
  "/refresh-token",
  "/account-info",
];

/** The options that differ from local mode's; `auth.ts` adds what both have. */
export function externalAuthOptions(provider: ExternalProvider, secret: string | undefined) {
  return {
    baseURL: provider.publicUrl,
    // Sessions are signed for this issuer. One made while the installation kept its own accounts, or
    // had another provider, is not taken: those rows are not reachable while the source is this one.
    secret: secret && createHmac("sha256", secret).update(`external provider ${provider.issuer}`).digest("base64"),
    emailAndPassword: { enabled: false },
    disabledPaths: SWITCHED_OFF,
    // What the library cannot tie to a sign-in it began is explained on the app's own page.
    onAPIError: { errorURL: `${provider.publicUrl}${SIGN_IN_REFUSED_PATH}` },
    user: {
      // The library's own gate, before it makes a row and at every return. The rule has run by then
      // (`getUserInfo` below); this is what holds if the library ever finds another way here.
      validateUserInfo: async ({ source }) => {
        const profile = source.oauth?.providerId === EXTERNAL_PROVIDER_ID ? source.oauth.profile : undefined;
        if (!profile || source.action === "link-account") return { error: refusalCode("no-collection") };
        const arrival = {
          issuer: provider.issuer,
          subject: String(profile.sub),
          email: typeof profile.email === "string" ? profile.email : null,
          emailVerified: profile.emailVerified === true,
        };
        const { admission } = await checkAdmission(arrival, carriedGrantOf(provider));
        if (!admission.admitted) return { error: refusalCode(admission.reason) };
      },
    },
    account: {
      // A row is found by issuer and `sub`, never by address.
      accountLinking: { enabled: false },
      // What a sign-in has to remember while the browser is away travels with the browser, encrypted.
      // So starting one writes nothing, and neither does being refused at the end of it.
      storeStateStrategy: "cookie",
    },
    databaseHooks: {
      account: { create: { before: keepIdTokenOnly }, update: { before: keepIdTokenOnly } },
    },
    plugins: [externalProviderPlugin(provider)],
  } satisfies BetterAuthOptions;
}

/** Of what the provider hands over, only the ID token is kept: the hint for signing out there. */
async function keepIdTokenOnly<T extends object>(account: T) {
  return {
    data: {
      ...account,
      accessToken: null,
      refreshToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    },
  };
}

function providerPlugin(provider: ExternalProvider) {
  return genericOAuth({
    config: [
      {
        providerId: EXTERNAL_PROVIDER_ID,
        discoveryUrl: discoveryAddress(provider.issuer),
        clientId: provider.clientId,
        clientSecret: provider.clientSecret,
        scopes: ["openid", "email", "profile"],
        pkce: true,
        requireIdTokenVerification: true,
        overrideUserInfo: true,
        accountSubject: ({ profile }) => externalAccountKey(provider.issuer, String(profile.sub)),
        // Called with an ID token whose signature, issuer, audience and nonce have been checked.
        getUserInfo: async ({ idToken }) => {
          const person = idToken ? readArrival(provider, idToken) : null;
          if (!person) return null;
          // The rule comes first, because freeing the address writes and a refusal must not; and the
          // address is freed before the library looks for it, because it stops at another row's.
          const { admission, row } = await checkAdmission(person.arrival, carriedGrantOf(provider));
          if (!admission.admitted) throw refusal(provider, admission.reason);
          if (!(await releaseAddress(person.arrival, row))) return null;
          return {
            sub: person.arrival.subject,
            email: person.arrival.email ?? undefined,
            emailVerified: person.arrival.emailVerified,
            // A name is optional there and not here: what is known already stays.
            name: person.name ?? row?.name ?? person.arrival.email?.split("@")[0],
          };
        },
      },
    ],
  });
}

function readArrival(provider: ExternalProvider, idToken: string): { arrival: Arrival; name: string | null } | null {
  const claims = decodeJwt(idToken);
  if (claims.iss !== provider.issuer || !claims.sub) return null;
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  return {
    arrival: {
      issuer: provider.issuer,
      subject: claims.sub,
      email: text(claims.email)?.toLowerCase() ?? null,
      emailVerified: claims.email_verified === true,
    },
    name: text(claims.name),
  };
}

/** Send the browser to the page that explains a refusal, from inside the library's callback. */
function refusal(provider: ExternalProvider, reason: AdmissionRefusal): APIError {
  const location = `${provider.publicUrl}${SIGN_IN_REFUSED_PATH}?error=${refusalCode(reason)}`;
  return new APIError("FOUND", undefined, new Headers({ location }));
}

/** How long a sign-in waits for the provider to describe itself. */
const DISCOVERY_WITHIN_MS = 10_000;

/** The library's endpoints that need the provider. */
const NEEDS_PROVIDER = ["/sign-in/social", "/callback/:id", "/sign-out"];

/** What of the library's context the provider is made from and kept in. */
type ProviderContext = Pick<AuthContext, "socialProviders" | "logger" | "baseURL">;

/**
 * The library's plugin, asking the provider to describe itself **when somebody signs in and not when
 * the process starts**.
 *
 * As it comes, the plugin asks at the start, without a time limit, and every read of a session waits
 * for the answer. A provider that is away would then hold up people who are signed in and need nothing
 * from it. Asked here, a provider that was away is simply asked again by the next sign-in.
 */
function externalProviderPlugin(provider: ExternalProvider): BetterAuthPlugin {
  return {
    ...providerPlugin(provider),
    init: undefined,
    hooks: {
      before: [
        {
          matcher: ({ path }) => NEEDS_PROVIDER.includes(path ?? ""),
          handler: createAuthMiddleware(async ({ context }) => {
            // What comes of it is not this request's to report: a sign-in without the provider ends on
            // the page that says it did not complete, and signing out here works without it.
            await askProvider(provider, context);
          }),
        },
      ],
    },
  };
}

let asking: Promise<void> | null = null;

/** The provider as the library uses it, asked to describe itself if it has not yet; `null` if it cannot. */
async function askProvider(provider: ExternalProvider, context: ProviderContext) {
  const known = () => context.socialProviders.find(({ id }) => id === EXTERNAL_PROVIDER_ID) ?? null;
  if (!known()) {
    asking ??= register(provider, context)
      .catch((error: unknown) => {
        logError("[auth] the external provider cannot be used", error);
      })
      .finally(() => (asking = null));
    await asking;
  }
  return known();
}

async function register(provider: ExternalProvider, context: ProviderContext): Promise<void> {
  const described = await Promise.race([
    // The library reads nothing else from the context here.
    providerPlugin(provider).init(context as AuthContext),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("it did not answer in time")), DISCOVERY_WITHIN_MS).unref();
    }),
  ]);
  const found = described.context.socialProviders.find(({ id }) => id === EXTERNAL_PROVIDER_ID);
  if (!found) throw new Error("it does not answer, or lacks something the app needs");
  if (found.issuer !== provider.issuer) {
    throw new LoggableError(`it calls itself ${found.issuer}, and ${OIDC_ISSUER_SETTING} is ${provider.issuer}`);
  }
  context.socialProviders.push(found);
}

/**
 * The provider's own sign-out for somebody who has no session here, coming back to `/signed-out`, or
 * `null` when it names none or does not answer.
 */
export async function providerSignOutAddress(
  provider: ExternalProvider,
  context: ProviderContext
): Promise<string | null> {
  const known = await askProvider(provider, context);
  const address = await known?.createEndSessionURL?.({ postLogoutRedirectURI: SIGNED_OUT_PATH });
  return address?.toString() ?? null;
}
