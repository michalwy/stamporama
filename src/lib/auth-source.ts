// Where this installation's accounts come from (#3479; ADR-0096 decision 1).
//
// **One of two, chosen in the environment**: *local*, the accounts the app keeps itself, which is the
// default and everything the app did before; or *external*, one OpenID Connect provider that signs
// people in. Never both, and no screen and no row changes it.
//
// {@link externalProvider} is the one place that answers which it is: `null` is local. Nothing else
// reads these settings.
//
// **A wrong setting stops the process** (`src/instrumentation.ts`) with a sentence that names it. It
// never falls back to local, which would open password sign-in where there was to be none.
//
// Pure: no database and no request, so the unit suite can hold it.

import { LoggableError } from "./platform/error-text";

export const IDENTITY_SOURCE_SETTING = "STAMPORAMA_IDENTITY_SOURCE";
export const OIDC_ISSUER_SETTING = "STAMPORAMA_OIDC_ISSUER";
export const OIDC_CLIENT_ID_SETTING = "STAMPORAMA_OIDC_CLIENT_ID";
export const OIDC_CLIENT_SECRET_SETTING = "STAMPORAMA_OIDC_CLIENT_SECRET";
export const OIDC_ACCOUNT_URL_SETTING = "STAMPORAMA_OIDC_ACCOUNT_URL";
export const OIDC_NEW_COLLECTION_URL_SETTING = "STAMPORAMA_OIDC_NEW_COLLECTION_URL";
export const OIDC_COLLECTIONS_URL_SETTING = "STAMPORAMA_OIDC_COLLECTIONS_URL";
export const OIDC_API_AUDIENCE_SETTING = "STAMPORAMA_OIDC_API_AUDIENCE";

/** The app's own address. It has to be set in external mode: the provider sends people back to it. */
const PUBLIC_ADDRESS_SETTING = "BETTER_AUTH_URL";

/** The name the provider goes by here: in its callback address and in `account.providerId`. */
export const EXTERNAL_PROVIDER_ID = "oidc";

/** The provider of an installation in external mode, as its settings describe it. */
export interface ExternalProvider {
  /** Its issuer address, character for character as configured and as its tokens state it. */
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Where a person looks after their account there. */
  readonly accountUrl: string;
  /** Where *New collection* leads; `null` when it is not offered. */
  readonly newCollectionUrl: string | null;
  /** Where all of a person's collections are listed, those of other installations included; `null` when
   *  the app's own list is the whole of it. */
  readonly collectionsUrl: string | null;
  /** One more audience accepted on access tokens. */
  readonly apiAudience: string | null;
  /** This app's own address, without a trailing slash. */
  readonly publicUrl: string;
}

/** A setting the process must not start with. The message names it and says what it should be. */
export class IdentitySourceError extends LoggableError {
  constructor(message: string) {
    super(message);
    this.name = "IdentitySourceError";
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Read and check the settings: the provider in external mode, `null` in local mode. */
export function readIdentitySource(env: Env): ExternalProvider | null {
  const source = env[IDENTITY_SOURCE_SETTING]?.trim() ?? "";
  if (source === "" || source === "local") return null;
  if (source !== "external") {
    throw new IdentitySourceError(
      `${IDENTITY_SOURCE_SETTING} must be "local" or "external", or be left out for local. It is "${source}".`
    );
  }

  const issuer = required(env, OIDC_ISSUER_SETTING);
  const issuerUrl = webAddress(OIDC_ISSUER_SETTING, issuer);
  if (issuerUrl.protocol !== "https:" && !isLoopback(issuerUrl.hostname)) {
    throw new IdentitySourceError(
      `${OIDC_ISSUER_SETTING} must start with https:// (http:// is accepted on a loopback address only).`
    );
  }
  if (issuerUrl.search || issuerUrl.hash) {
    throw new IdentitySourceError(`${OIDC_ISSUER_SETTING} must be an address without a query or a fragment.`);
  }

  const publicUrl = required(env, PUBLIC_ADDRESS_SETTING).replace(/\/+$/, "");
  webAddress(PUBLIC_ADDRESS_SETTING, publicUrl);
  const accountUrl = required(env, OIDC_ACCOUNT_URL_SETTING);
  webAddress(OIDC_ACCOUNT_URL_SETTING, accountUrl);
  const newCollectionUrl = optional(env, OIDC_NEW_COLLECTION_URL_SETTING);
  if (newCollectionUrl) webAddress(OIDC_NEW_COLLECTION_URL_SETTING, newCollectionUrl);
  const collectionsUrl = optional(env, OIDC_COLLECTIONS_URL_SETTING);
  if (collectionsUrl) webAddress(OIDC_COLLECTIONS_URL_SETTING, collectionsUrl);

  return {
    issuer,
    clientId: required(env, OIDC_CLIENT_ID_SETTING),
    clientSecret: required(env, OIDC_CLIENT_SECRET_SETTING),
    accountUrl,
    newCollectionUrl,
    collectionsUrl,
    apiAudience: optional(env, OIDC_API_AUDIENCE_SETTING),
    publicUrl,
  };
}

let read: { readonly provider: ExternalProvider | null } | null = null;

/**
 * The external provider this installation takes its people from, or `null` when it keeps its own
 * accounts. Read once: the environment does not change while a process runs, and half of what follows
 * from the answer is decided when the process starts.
 */
export function externalProvider(): ExternalProvider | null {
  read ??= { provider: readIdentitySource(process.env) };
  return read.provider;
}

/**
 * The key of a person's `account` row: the issuer, a space and the `sub` (ADR-0096 decision 3). A
 * `sub` is one person's within its issuer only, so a row made for one issuer never answers to another.
 * Signing in and checking an access token both build it here.
 */
export function externalAccountKey(issuer: string, subject: string): string {
  return `${issuer} ${subject}`;
}

/** Where an issuer describes itself (OpenID Connect Discovery 1.0 § 4). */
export function discoveryAddress(issuer: string): string {
  return `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
}

function optional(env: Env, name: string): string | null {
  return env[name]?.trim() || null;
}

function required(env: Env, name: string): string {
  const value = optional(env, name);
  if (!value) throw new IdentitySourceError(`${name} has to be set when ${IDENTITY_SOURCE_SETTING} is "external".`);
  return value;
}

/** An absolute `http` or `https` address. The value is not repeated: it may carry a password. */
function webAddress(name: string, value: string): URL {
  const url = URL.parse(value);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new IdentitySourceError(`${name} must be an address that starts with https:// or http://.`);
  }
  return url;
}

/** Whether a parsed address leads to this machine, where plain `http` is as good as `https`. */
export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(\.\d{1,3}){3}$/.test(hostname);
}
