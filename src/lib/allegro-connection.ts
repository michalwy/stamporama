import "server-only";
import { randomBytes } from "node:crypto";
import type { AllegroConnection, Prisma } from "@/generated/prisma/client";
import { type DbTransaction, prisma } from "./db";
import { appBaseUrl } from "./app-url";
import { AllegroApiError, allegroWhoAmI } from "./allegro-api";
import { getAppVersion } from "./version";
import {
  AllegroOAuthError,
  type AllegroTokenResponse,
  allegroRedirectUri,
  allegroUserAgent,
  authorizationUrl,
  exchangeAuthorizationCode,
  grantsOfferPublishing,
  isRefreshRefusal,
  readTokenScopes,
  pollDeviceToken,
  refreshAccessToken,
  requestDeviceCode,
} from "./allegro-oauth";
import {
  SECRET_KEY_ENV,
  SecretDecryptError,
  SecretKeyMissingError,
  openSecret,
  sealSecret,
  secretKeyConfigured,
} from "./secret-box";

// The Allegro connection's token store (#476; ADR-0023) — one per collection, and the only module
// that decrypts anything.
//
// The shape it exists to guarantee: a caller downstream (#467, #463) asks for an access token and
// either gets a usable one or gets told the connection needs reconnecting. It never gets a token
// that is about to expire, and it never has to know a refresh happened.

/** Refresh this far ahead of expiry. A token that expires mid-request is indistinguishable from a
 *  revoked one to the caller, and re-running a page of orders to find that out is worse than one
 *  early refresh. */
const REFRESH_LEEWAY_MS = 120_000;

/** How long the steps of one refresh may take (#3445). */
export interface AllegroRefreshLimits {
  /** For Allegro to answer the refresh call. */
  callMs: number;
  /** For a caller to wait while another one refreshes. Longer than {@link callMs}, so that whoever
   *  waits outlasts one call that gets no answer. */
  lockWaitMs: number;
  /** Added to the limits that end the transaction, so that the call's own limit always comes first
   *  and those are met only by a caller that hangs or has died. */
  marginMs: number;
}

const REFRESH_LIMITS: AllegroRefreshLimits = {
  callMs: 10_000,
  lockWaitMs: 15_000,
  marginMs: 5_000,
};

// ---------------------------------------------------------------------------
// Pending flows
// ---------------------------------------------------------------------------
//
// A device code and a code-flow `state` live in memory rather than in the row, deliberately: both
// are single-use and expire in minutes, and persisting them would put a third and fourth secret in
// a table whose whole point is that it holds as few as possible. Losing them to a restart costs the
// collector one click on Connect — losing a *token* is what the row is for.
//
// Pinned to `globalThis` so `next dev`'s HMR reuses one map instead of stranding a flow behind a
// reload of this module.

interface PendingDevice {
  deviceCode: string;
  expiresAt: number;
  /** Allegro's own polling interval, in ms, raised whenever it answers `slow_down`. */
  intervalMs: number;
  nextPollAt: number;
}

interface PendingState {
  collectionId: string;
  ownerId: string;
  /** The sign-in session that started the flow (#2745): only that browser may complete it. */
  sessionId: string;
  expiresAt: number;
}

const globalForAllegro = globalThis as unknown as {
  allegroPendingDevice?: Map<string, PendingDevice>;
  allegroPendingState?: Map<string, PendingState>;
};

const pendingDevice = (globalForAllegro.allegroPendingDevice ??= new Map());
const pendingState = (globalForAllegro.allegroPendingState ??= new Map());

function prunePending(now: number): void {
  for (const [key, value] of pendingDevice) if (value.expiresAt <= now) pendingDevice.delete(key);
  for (const [key, value] of pendingState) if (value.expiresAt <= now) pendingState.delete(key);
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const collection = await prisma.collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { id: true },
  });
  if (!collection) throw new Error("Collection not found");
}

/** Everything Settings shows about the connection. Carries **no secret** — not the client secret,
 *  not either token — because this crosses to the browser. */
export interface AllegroConnectionStatus {
  /** Whether an application has been configured at all. */
  configured: boolean;
  clientId: string | null;
  /** The name of the registered application, as it goes into the `User-Agent` Allegro requires.
   *  Null when unset, which the panel renders as the `Stamporama` fallback rather than as blank. */
  applicationName: string | null;
  /** Whether a client secret is stored. Never the value: it is write-only from the browser's side. */
  hasClientSecret: boolean;
  sandbox: boolean;
  /** True once a flow has completed and a grant is stored. */
  connected: boolean;
  accountLogin: string | null;
  lastRefreshedAt: string | null;
  expiresAt: string | null;
  /** The explicit "needs reconnecting" state — a rejected refresh, or secrets that no longer
   *  decrypt — rather than every later call failing on its own. */
  needsReconnect: boolean;
  lastError: string | null;
  /** False when `STAMPORAMA_SECRET_KEY` is unset. Stated on the tab, because without it nothing
   *  here can be saved and the reason is in a file, not on the screen. */
  secretKeyConfigured: boolean;
  /** The redirect URI to register with Allegro, or null when the instance has no configured base
   *  URL — which is exactly when the code flow is not available and the device flow is the answer. */
  redirectUri: string | null;
  /** What the connected application is actually permitted to do (#485), read off the access token.
   *  **Null is not an empty list**: it is a token whose scopes could not be read, and the panel says
   *  so rather than claiming the application grants nothing. */
  scopes: string[] | null;
  /** Whether those scopes include the sale-offer write access publishing needs. Null where the
   *  scopes are unknown, so "cannot publish" is never asserted without a basis. */
  canPublishOffers: boolean | null;
  /** Why Allegro refuses to publish from this account **whatever** the application may do (#477) —
   *  its own sentence, latched the first time it said so, or null. A private seller's account is the
   *  case: Allegro's selling endpoints are open to business accounts only, and nothing about that is
   *  visible until a listing is actually published. It is not a broken connection — everything the
   *  connection is otherwise for keeps working — which is why it is its own line and not
   *  {@link needsReconnect}. */
  publishRefusedReason: string | null;
}

function toStatus(
  row: {
    clientId: string;
    applicationName: string | null;
    clientSecretSealed: string;
    sandbox: boolean;
    refreshTokenSealed: string | null;
    expiresAt: Date | null;
    accountLogin: string | null;
    needsReconnect: boolean;
    lastError: string | null;
    lastRefreshedAt: Date | null;
    publishRefusedReason: string | null;
  } | null,
  /** Read by the caller, which is the only thing that may open a sealed token. */
  scopes: string[] | null = null
): AllegroConnectionStatus {
  const base = appBaseUrl();
  const redirectUri = base ? allegroRedirectUri(base) : null;
  if (!row) {
    return {
      configured: false,
      clientId: null,
      applicationName: null,
      hasClientSecret: false,
      sandbox: false,
      connected: false,
      accountLogin: null,
      lastRefreshedAt: null,
      expiresAt: null,
      needsReconnect: false,
      lastError: null,
      secretKeyConfigured: secretKeyConfigured(),
      redirectUri,
      scopes: null,
      canPublishOffers: null,
      publishRefusedReason: null,
    };
  }
  return {
    configured: true,
    clientId: row.clientId,
    applicationName: row.applicationName,
    hasClientSecret: row.clientSecretSealed.length > 0,
    sandbox: row.sandbox,
    connected: row.refreshTokenSealed !== null,
    accountLogin: row.accountLogin,
    lastRefreshedAt: row.lastRefreshedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    needsReconnect: row.needsReconnect,
    lastError: row.lastError,
    secretKeyConfigured: secretKeyConfigured(),
    redirectUri,
    scopes,
    canPublishOffers: grantsOfferPublishing(scopes),
    publishRefusedReason: row.publishRefusedReason,
  };
}

/**
 * The connection's status for Settings.
 *
 * The permissions (#485) are read off the stored access token, which is why this is the one status
 * read that opens a secret: the scopes themselves are not one — they are a list of what the
 * collector's own application may do — but they arrive inside something that is. An unreadable token
 * reads as *unknown permissions*, never as none: `needsReconnect` is what says the connection is
 * broken, and this line must not say it a second time in different words.
 */
export async function getAllegroConnectionStatus(
  ownerId: string,
  collectionId: string
): Promise<AllegroConnectionStatus> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.allegroConnection.findUnique({ where: { collectionId } });
  let scopes: string[] | null = null;
  if (row?.accessTokenSealed) {
    try {
      scopes = readTokenScopes(openSecret(row.accessTokenSealed));
    } catch {
      scopes = null;
    }
  }
  return toStatus(row, scopes);
}

/**
 * Save the registered application's credentials.
 *
 * A blank `clientSecret` **keeps** the stored one, which is what makes the field write-only: the
 * browser is never sent the secret, so it cannot send it back, and re-saving the sandbox toggle
 * must not wipe it. Changing the client id or the sandbox flag **drops the grant** — it belongs to
 * the application that issued it, and a token from one application replayed against another is a
 * silent authentication failure later rather than an obvious one now.
 */
export async function saveAllegroCredentials(
  ownerId: string,
  collectionId: string,
  input: {
    clientId: string;
    clientSecret: string | null;
    sandbox: boolean;
    /** What the application is called on Allegro. Blank clears it back to the fallback name — it is
     *  a label, not a credential, so "leave blank to keep" would be the wrong rule here. */
    applicationName: string | null;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);

  const clientId = input.clientId.trim();
  if (!clientId) throw new Error("Client ID is required.");

  const existing = await prisma.allegroConnection.findUnique({ where: { collectionId } });
  const secret = input.clientSecret?.trim() || null;

  if (!existing && !secret) throw new Error("Client secret is required.");
  if (!secretKeyConfigured()) {
    throw new SecretKeyMissingError(
      `${SECRET_KEY_ENV} is not set. It is required to store Allegro credentials; generate one with \`openssl rand -base64 32\` and restart.`
    );
  }

  const sealedSecret = secret ? sealSecret(secret) : existing!.clientSecretSealed;
  const applicationChanged =
    existing !== null && (existing.clientId !== clientId || existing.sandbox !== input.sandbox);

  const grantReset = applicationChanged
    ? {
        accessTokenSealed: null,
        refreshTokenSealed: null,
        expiresAt: null,
        accountId: null,
        accountLogin: null,
        needsReconnect: false,
        lastError: null,
        lastRefreshedAt: null,
        // A different application may well be registered to a different account (#477): a sandbox
        // one above all, where a business account is free. Carrying the old account's refusal over
        // would refuse the new one on the strength of what the old one was told.
        publishRefusedReason: null,
      }
    : {};

  await prisma.allegroConnection.upsert({
    where: { collectionId },
    create: {
      collectionId,
      clientId,
      applicationName: input.applicationName?.trim() || null,
      clientSecretSealed: sealedSecret,
      sandbox: input.sandbox,
    },
    update: {
      clientId,
      applicationName: input.applicationName?.trim() || null,
      clientSecretSealed: sealedSecret,
      sandbox: input.sandbox,
      ...grantReset,
    },
  });

  pendingDevice.delete(collectionId);
}

/** Forget the connection entirely. Local only, by decision (ADR-0023 §4): a local drop always
 *  succeeds — including when the token is already dead, which is the state one is most likely to be
 *  disconnecting *from* — whereas a revoke adds a failure path whose only honest handling is to
 *  disconnect anyway. The grant stays listed in the collector's Allegro account until they remove
 *  it there, which the user guide says. */
export async function disconnectAllegro(ownerId: string, collectionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  pendingDevice.delete(collectionId);
  await prisma.allegroConnection.deleteMany({ where: { collectionId } });
}

// ---------------------------------------------------------------------------
// Credentials, opened
// ---------------------------------------------------------------------------

interface OpenedCredentials {
  clientId: string;
  clientSecret: string;
  sandbox: boolean;
  /** The identifying header every call to Allegro carries, built once from the stored application
   *  name so that no caller downstream has to know it exists. */
  userAgent: string;
}

async function openCredentials(collectionId: string): Promise<OpenedCredentials> {
  const row = await prisma.allegroConnection.findUnique({ where: { collectionId } });
  if (!row) throw new Error("No Allegro application is configured for this collection.");
  return {
    clientId: row.clientId,
    clientSecret: openSecret(row.clientSecretSealed),
    sandbox: row.sandbox,
    userAgent: allegroUserAgent(row.applicationName, getAppVersion()),
  };
}

/** Record a completed grant and identify who it belongs to. Shared by both flows — which is more
 *  than tidiness, since a refreshed grant is indistinguishable between them: same endpoint, same
 *  parameters, nothing about the original flow replayed. */
async function storeGrant(
  collectionId: string,
  credentials: OpenedCredentials,
  token: AllegroTokenResponse
): Promise<void> {
  // The grant is written **first**, and nothing is allowed to stop it. Allegro has just issued a
  // working token; throwing it away over anything that happens next means the collector confirms a
  // code on their phone and lands back on "Not connected yet."
  await prisma.allegroConnection.update({
    where: { collectionId },
    data: {
      accessTokenSealed: sealSecret(token.accessToken),
      // Allegro rotates the refresh token on most grants but is not obliged to; an absent one
      // leaves the stored one standing rather than clearing the connection.
      ...(token.refreshToken ? { refreshTokenSealed: sealSecret(token.refreshToken) } : {}),
      expiresAt: token.expiresAt,
      needsReconnect: false,
      lastError: null,
      lastRefreshedAt: new Date(),
      // A fresh grant is one of the two moments the account's own eligibility could have changed —
      // the collector may have registered the business account in between. Asking again costs one
      // refused publish; never asking again costs a permanent refusal that has stopped being true.
      publishRefusedReason: null,
    },
  });

  // Naming the account is a **courtesy, not a precondition**. `GET /me` needs the profile scope,
  // which an application registered only for offers and orders does not carry — and that
  // application is completely able to do everything #467 and #463 will ask of it. An earlier
  // version made this the gate and turned a granted token into a failed connection.
  try {
    const account = await allegroWhoAmI({
      sandbox: credentials.sandbox,
      accessToken: token.accessToken,
      userAgent: credentials.userAgent,
    });
    await prisma.allegroConnection.update({
      where: { collectionId },
      data: { accountId: account.id, accountLogin: account.login },
    });
  } catch {
    // Left null, which the status line renders as a connection without a name rather than as a
    // fault. Deliberately not recorded in `lastError`: that field drives "needs reconnecting", and
    // reconnecting fixes nothing here.
    await prisma.allegroConnection.update({
      where: { collectionId },
      data: { accountId: null, accountLogin: null },
    });
  }
}

// ---------------------------------------------------------------------------
// Device code flow — the default
// ---------------------------------------------------------------------------

/** What the collector is shown while the device flow runs. */
export interface AllegroDevicePrompt {
  userCode: string;
  verificationUri: string;
  /** The same page with the code filled in, where Allegro supplies one — the link worth clicking. */
  verificationUriComplete: string | null;
  expiresInSeconds: number;
  intervalSeconds: number;
}

/** Start the device flow. The device code stays on the server; only the user code and URL cross to
 *  the browser. */
export async function startAllegroDeviceFlow(
  ownerId: string,
  collectionId: string
): Promise<AllegroDevicePrompt> {
  await assertCollectionOwner(ownerId, collectionId);
  const credentials = await openCredentials(collectionId);
  const code = await requestDeviceCode(credentials);

  const now = Date.now();
  prunePending(now);
  pendingDevice.set(collectionId, {
    deviceCode: code.deviceCode,
    expiresAt: now + code.expiresIn * 1000,
    intervalMs: code.interval * 1000,
    nextPollAt: now + code.interval * 1000,
  });

  return {
    userCode: code.userCode,
    verificationUri: code.verificationUri,
    verificationUriComplete: code.verificationUriComplete,
    expiresInSeconds: code.expiresIn,
    intervalSeconds: code.interval,
  };
}

/** One poll of a running device flow. `waiting` is not an error — it is the collector not having
 *  confirmed yet — which is why the browser can call this on a timer without a failed request per
 *  tick. */
export type AllegroDeviceResult =
  | { status: "waiting"; retryInSeconds: number }
  | { status: "connected"; accountLogin: string | null }
  | { status: "failed"; message: string };

export async function pollAllegroDeviceFlow(
  ownerId: string,
  collectionId: string
): Promise<AllegroDeviceResult> {
  await assertCollectionOwner(ownerId, collectionId);

  const now = Date.now();
  const pending = pendingDevice.get(collectionId);
  if (!pending) {
    return { status: "failed", message: "This connection attempt is no longer running. Start again." };
  }
  if (pending.expiresAt <= now) {
    pendingDevice.delete(collectionId);
    return { status: "failed", message: "The code expired before it was confirmed. Start again." };
  }
  // Allegro's own interval is honoured rather than guessed at: polling faster earns `slow_down` and
  // nothing else, so a browser ticking too eagerly is told to wait instead of being passed through.
  if (pending.nextPollAt > now) {
    return { status: "waiting", retryInSeconds: Math.ceil((pending.nextPollAt - now) / 1000) };
  }

  const credentials = await openCredentials(collectionId);
  let poll;
  try {
    poll = await pollDeviceToken({ ...credentials, deviceCode: pending.deviceCode });
  } catch (err) {
    pendingDevice.delete(collectionId);
    return { status: "failed", message: describeError(err) };
  }

  if (poll.status === "slow_down") {
    pending.intervalMs += 5000;
    pending.nextPollAt = Date.now() + pending.intervalMs;
    return { status: "waiting", retryInSeconds: Math.ceil(pending.intervalMs / 1000) };
  }
  if (poll.status === "pending") {
    pending.nextPollAt = Date.now() + pending.intervalMs;
    return { status: "waiting", retryInSeconds: Math.ceil(pending.intervalMs / 1000) };
  }
  if (poll.status === "denied" || poll.status === "expired") {
    pendingDevice.delete(collectionId);
    return { status: "failed", message: poll.message };
  }

  pendingDevice.delete(collectionId);
  try {
    await storeGrant(collectionId, credentials, poll.token);
  } catch (err) {
    return { status: "failed", message: describeError(err) };
  }

  const row = await prisma.allegroConnection.findUnique({
    where: { collectionId },
    select: { accountLogin: true },
  });
  // Null when the application carries no profile scope — a nameless connection, not a failed one.
  return { status: "connected", accountLogin: row?.accountLogin ?? null };
}

// ---------------------------------------------------------------------------
// Authorization code flow — the alternative
// ---------------------------------------------------------------------------

/** Begin the code flow, returning the URL to send the browser to. Refuses when the instance has no
 *  configured base URL: without one there is no redirect URI to register, which is precisely the
 *  install the device flow exists for. */
export async function startAllegroCodeFlow(
  ownerId: string,
  collectionId: string,
  sessionId: string
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const base = appBaseUrl();
  if (!base) {
    throw new Error(
      "This instance has no configured address (BETTER_AUTH_URL), so Allegro has nowhere to send you back to. Use the device code instead."
    );
  }
  const credentials = await openCredentials(collectionId);
  const state = randomBytes(24).toString("base64url");

  const now = Date.now();
  prunePending(now);
  // Ten minutes: long enough to sign in and confirm on Allegro, short enough that a state left
  // behind by an abandoned attempt is not a lasting entry.
  pendingState.set(state, { collectionId, ownerId, sessionId, expiresAt: now + 600_000 });

  return authorizationUrl({
    clientId: credentials.clientId,
    sandbox: credentials.sandbox,
    redirectUri: allegroRedirectUri(base),
    state,
  });
}

/**
 * The pending flow `state` names, but only for the browser session that started it (#2745). A state
 * is a bearer secret in a URL; binding it to the session as well means a state that escaped — a
 * link forwarded, a URL in a log — completes nothing in another browser. `null` when the session is
 * missing or another one's: such a caller is told nothing, and the flow is left for its owner.
 */
function pendingFor(state: string, sessionId: string | null): PendingState | null {
  const pending = pendingState.get(state);
  if (!pending || !sessionId || pending.sessionId !== sessionId) return null;
  return pending;
}

/** Which collection a pending state belongs to, without spending it — the callback needs this to
 *  land the collector back on the right Settings tab even when Allegro refused, and a refusal has
 *  no code to exchange. Returns null for a state that was never minted here, has expired, or was
 *  started by another browser session (#2745). */
export function peekAllegroCodeFlow(
  state: string,
  sessionId: string | null
): { collectionId: string } | null {
  prunePending(Date.now());
  const pending = pendingFor(state, sessionId);
  return pending ? { collectionId: pending.collectionId } : null;
}

/** Drop a pending state without completing it. The failure path spends it too: the attempt is over
 *  either way, and leaving it live would let the same link be replayed. Only the session that
 *  started the flow can drop it (#2745), so another browser cannot cancel someone's sign-in. */
export function abandonAllegroCodeFlow(state: string, sessionId: string | null): void {
  if (pendingFor(state, sessionId)) pendingState.delete(state);
}

/**
 * Complete the code flow from the callback route.
 *
 * This is a URL a third party can make the collector's browser visit, so the callback trusts nothing
 * in the query but the state it minted itself — which is also where the collection and the owner
 * come from, rather than from anything the caller supplies — and since #2745 the state counts only
 * in the browser session that started the flow.
 */
export async function completeAllegroCodeFlow(
  state: string,
  code: string,
  sessionId: string | null
): Promise<{ collectionId: string }> {
  const now = Date.now();
  prunePending(now);
  const pending = pendingFor(state, sessionId);
  if (!pending) throw new Error("This sign-in link is no longer valid. Start again from Settings.");
  // Single use: a replayed callback is not a second connection.
  pendingState.delete(state);

  const base = appBaseUrl();
  if (!base) throw new Error("This instance has no configured address (BETTER_AUTH_URL).");
  const redirectUri = allegroRedirectUri(base);

  const credentials = await openCredentials(pending.collectionId);
  const token = await exchangeAuthorizationCode({ ...credentials, code, redirectUri });
  await storeGrant(pending.collectionId, credentials, token);
  return { collectionId: pending.collectionId };
}

// ---------------------------------------------------------------------------
// Using the connection
// ---------------------------------------------------------------------------

/**
 * What one authenticated call needs: the token, which environment it is for, and how this instance
 * identifies itself. Exported because the sync passes it around whole (`{ ...token }`) and annotates
 * it in half a dozen places — one type so a fourth field lands in all of them at once.
 */
export interface AllegroCallCredentials {
  accessToken: string;
  sandbox: boolean;
  userAgent: string;
}

/** Raised when there is no token to call with. Distinct from an API failure, because the fix is
 *  usually a reconnection in Settings rather than a retry — and where Allegro merely did not answer a
 *  refresh (#3445), the message says to try again. */
export class AllegroNotConnectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AllegroNotConnectedError";
  }
}

/**
 * Latch the needs-reconnect state because Allegro answered a call with a 401 — provided the access
 * token it refused is **still the current one** (#3492) — and say whether it was.
 *
 * A token is handed out good for at least two minutes and a full sync can last longer. By the time it
 * is refused another caller may have refreshed the connection, and the refusal is about a token
 * nobody uses any more. One past its expiry is not current either, replaced or not: a 401 is the
 * ordinary answer to it, and whether the grant still stands is for the next refresh to find out.
 *
 * Exported rather than left to the caller's own `update` so that every unusable state still converges
 * on the one pair of columns the settings panel reads (ADR-0023).
 */
export async function markAllegroConnectionRejected(
  collectionId: string,
  /** The token the refused call carried. */
  accessToken: string,
  message: string
): Promise<boolean> {
  const row = await prisma.allegroConnection.findUnique({
    where: { collectionId },
    select: { accessTokenSealed: true, expiresAt: true },
  });
  if (!row?.accessTokenSealed) return false;
  if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) return false;
  try {
    if (openSecret(row.accessTokenSealed) !== accessToken) return false;
  } catch {
    // Secrets that no longer decrypt are a state of their own, which the next caller records.
    return false;
  }
  return updateWhileStored(
    prisma,
    collectionId,
    { accessTokenSealed: row.accessTokenSealed },
    { needsReconnect: true, lastError: message }
  );
}

/**
 * Record that Allegro refuses to publish from this account at all (#477), in its own words.
 *
 * Deliberately **not** {@link markAllegroConnectionRejected}: ADR-0023 converges every *unusable*
 * state on that pair of columns, and this is not one — the grant is fine, the refresh works, and the
 * sold worklist and bid tracking carry on. Reconnecting fixes nothing here, so saying "needs
 * reconnecting" would send the collector round a loop that cannot end.
 */
export async function markAllegroPublishRefused(
  collectionId: string,
  reason: string
): Promise<void> {
  await prisma.allegroConnection.update({
    where: { collectionId },
    data: { publishRefusedReason: reason },
  });
}

/** What the stored row amounts to at this moment. Read once without a lock, which is all a valid
 *  token costs, and again under it before a refresh (#3445). */
type StoredGrant =
  | { status: "usable"; credentials: AllegroCallCredentials }
  | { status: "unusable"; message: string }
  /** The secrets no longer decrypt. Carries the sealed refresh token it is true of. */
  | { status: "unreadable"; message: string; refreshTokenSealed: string }
  | { status: "expired"; grant: ExpiredGrant };

interface ExpiredGrant extends OpenedCredentials {
  refreshToken: string;
  /** The same token as the row holds it. Sealing is salted, so this names one stored value exactly:
   *  a row that still carries it has not been given another token since. */
  refreshTokenSealed: string;
}

function readStoredGrant(row: AllegroConnection | null): StoredGrant {
  if (!row || !row.refreshTokenSealed) {
    return { status: "unusable", message: "This collection is not connected to Allegro." };
  }
  if (row.needsReconnect) {
    return {
      status: "unusable",
      message: row.lastError ?? "The Allegro connection needs reconnecting.",
    };
  }

  let clientSecret: string;
  let refreshToken: string;
  let accessToken: string | null;
  try {
    clientSecret = openSecret(row.clientSecretSealed);
    refreshToken = openSecret(row.refreshTokenSealed);
    accessToken = row.accessTokenSealed ? openSecret(row.accessTokenSealed) : null;
  } catch (err) {
    return {
      status: "unreadable",
      message:
        err instanceof SecretDecryptError || err instanceof SecretKeyMissingError
          ? err.message
          : "The stored Allegro credentials could not be read.",
      refreshTokenSealed: row.refreshTokenSealed,
    };
  }

  const userAgent = allegroUserAgent(row.applicationName, getAppVersion());
  if (
    accessToken !== null &&
    row.expiresAt !== null &&
    row.expiresAt.getTime() - REFRESH_LEEWAY_MS > Date.now()
  ) {
    return { status: "usable", credentials: { accessToken, sandbox: row.sandbox, userAgent } };
  }
  return {
    status: "expired",
    grant: {
      clientId: row.clientId,
      clientSecret,
      sandbox: row.sandbox,
      userAgent,
      refreshToken,
      refreshTokenSealed: row.refreshTokenSealed,
    },
  };
}

/** The end of every path that calls nobody: the token, or the reason there is none. */
async function credentialsFrom(
  collectionId: string,
  stored: Exclude<StoredGrant, { status: "expired" }>
): Promise<AllegroCallCredentials> {
  if (stored.status === "usable") return stored.credentials;
  if (stored.status === "unreadable") {
    // Unreadable secrets are exactly as unusable as a rejected refresh, and the collector's next
    // step is the same either way — so they land in the same state rather than in an error only a
    // log would show.
    const { refreshTokenSealed, message } = stored;
    await updateWhileStored(
      prisma,
      collectionId,
      { refreshTokenSealed },
      { needsReconnect: true, lastError: message }
    );
  }
  throw new AllegroNotConnectedError(stored.message);
}

/** Write to the connection only while the token it holds is still the one the caller knows (#3445),
 *  and say whether it was. A connection renewed or made again in the meantime is left as it is: what
 *  the caller learned is about a token nobody uses any more. */
async function updateWhileStored(
  db: DbTransaction,
  collectionId: string,
  held: { refreshTokenSealed: string } | { accessTokenSealed: string },
  data: Prisma.AllegroConnectionUpdateManyMutationInput
): Promise<boolean> {
  const { count } = await db.allegroConnection.updateMany({
    where: { collectionId, ...held },
    data,
  });
  return count > 0;
}

/** What came of asking Allegro for a new pair. */
type RefreshAnswer =
  | { status: "granted"; token: AllegroTokenResponse }
  | { status: "refused"; message: string }
  /** No verdict on the token: no answer in time, no connection, or Allegro itself failing. */
  | { status: "unanswered"; message: string };

async function askForRefresh(grant: ExpiredGrant, timeoutMs: number): Promise<RefreshAnswer> {
  try {
    return { status: "granted", token: await refreshAccessToken({ ...grant, timeoutMs }) };
  } catch (err) {
    if (isRefreshRefusal(err)) return { status: "refused", message: describeError(err) };
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return {
      status: "unanswered",
      message: timedOut
        ? `Allegro did not answer within ${Math.ceil(timeoutMs / 1000)} seconds.`
        : describeError(err),
    };
  }
}

/** Store what Allegro answered. False when the row has been given another token meanwhile, and so was
 *  left alone. */
async function recordRefresh(
  db: DbTransaction,
  collectionId: string,
  grant: ExpiredGrant,
  answer: RefreshAnswer
): Promise<boolean> {
  if (answer.status === "unanswered") return true;
  const held = { refreshTokenSealed: grant.refreshTokenSealed };
  if (answer.status === "refused") {
    return updateWhileStored(db, collectionId, held, {
      needsReconnect: true,
      lastError: answer.message,
    });
  }
  const { token } = answer;
  return updateWhileStored(db, collectionId, held, {
    accessTokenSealed: sealSecret(token.accessToken),
    ...(token.refreshToken ? { refreshTokenSealed: sealSecret(token.refreshToken) } : {}),
    expiresAt: token.expiresAt,
    needsReconnect: false,
    lastError: null,
    lastRefreshedAt: new Date(),
  });
}

/** PostgreSQL's `lock_not_available`, which is how `lock_timeout` ends a wait. */
function isLockWaitTimeout(err: unknown): boolean {
  const meta = (err as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })
    ?.meta;
  return meta?.driverAdapterError?.cause?.originalCode === "55P03";
}

/**
 * Refresh the grant, one caller at a time per connection (#3445; ADR-0094 §9).
 *
 * The sync, the event poll and a person's own action each come here for themselves, possibly from
 * different processes, and a refresh token sent twice may be refused the second time. So the row is
 * locked for the length of the call, and whoever waited reads it again: normally the token it wanted
 * has just been stored, and Allegro is not asked.
 *
 * Nothing inside the transaction may use `prisma`: a write to this row on another connection would
 * wait for the lock held here.
 *
 * The lock has three ends besides the ordinary one. The call has a time limit; the transaction has a
 * longer one, kept by this process; and the database ends a session that sits idle in the transaction
 * for too long, which is what frees the row when this process hangs or its machine is gone.
 */
async function refreshUnderLock(
  collectionId: string,
  limits: AllegroRefreshLimits
): Promise<AllegroCallCredentials> {
  // Kept outside the transaction, so that an answer that arrived is not lost with it.
  let asked = null as { grant: ExpiredGrant; answer: RefreshAnswer } | null;
  let settled: Exclude<StoredGrant, { status: "expired" }> | null = null;
  let recorded = true;

  try {
    settled = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', ${String(limits.lockWaitMs)}, true),
          set_config('idle_in_transaction_session_timeout', ${String(limits.callMs + limits.marginMs)}, true)`;
        await tx.$queryRaw`SELECT "id" FROM "allegro_connection" WHERE "collectionId" = ${collectionId} FOR UPDATE`;
        const stored = readStoredGrant(
          await tx.allegroConnection.findUnique({ where: { collectionId } })
        );
        if (stored.status !== "expired") return stored;

        const { grant } = stored;
        const answer = await askForRefresh(grant, limits.callMs);
        asked = { grant, answer };
        await recordRefresh(tx, collectionId, grant, answer);
        return null;
      },
      { maxWait: 10_000, timeout: limits.lockWaitMs + limits.callMs + limits.marginMs }
    );
  } catch (err) {
    if (!asked) {
      if (!isLockWaitTimeout(err)) throw err;
      throw new AllegroNotConnectedError(
        "The Allegro connection is still being renewed. Try again in a moment."
      );
    }
    // The lock was lost while Allegro was answering. The answer still counts — a new pair above all,
    // since the token it was traded for may be spent — unless the row has moved on without it.
    recorded = await recordRefresh(prisma, collectionId, asked.grant, asked.answer);
  }
  if (settled) return credentialsFrom(collectionId, settled);
  if (!asked) throw new Error("The Allegro refresh ended without an answer.");

  const { grant, answer } = asked;
  if (!recorded) {
    const now = readStoredGrant(
      await prisma.allegroConnection.findUnique({ where: { collectionId } })
    );
    if (now.status === "usable") return now.credentials;
  }
  if (answer.status === "granted") {
    return {
      accessToken: answer.token.accessToken,
      sandbox: grant.sandbox,
      userAgent: grant.userAgent,
    };
  }
  throw new AllegroNotConnectedError(
    answer.status === "refused"
      ? `Allegro refused to refresh the connection: ${answer.message}`
      : `The Allegro connection could not be renewed just now. Try again in a few minutes. (${answer.message})`
  );
}

/**
 * A usable access token for this collection, refreshed ahead of expiry.
 *
 * The entry point for everything downstream (#467, #463): a caller either gets a token it can use
 * for the next couple of minutes, or an {@link AllegroNotConnectedError} — never a token that is
 * about to expire, and never a decision to make about refreshing. A token that is still valid costs
 * one read and no lock; an expired one is refreshed by {@link refreshUnderLock}.
 */
export async function getAllegroAccessToken(
  ownerId: string,
  collectionId: string,
  /** For the tests, which cannot wait as long as Allegro is given. */
  limits: AllegroRefreshLimits = REFRESH_LIMITS
): Promise<AllegroCallCredentials> {
  await assertCollectionOwner(ownerId, collectionId);
  const stored = readStoredGrant(
    await prisma.allegroConnection.findUnique({ where: { collectionId } })
  );
  return stored.status === "expired"
    ? refreshUnderLock(collectionId, limits)
    : credentialsFrom(collectionId, stored);
}

/** One authenticated call, end to end — the check Settings offers and the shape #467 and #463 will
 *  build on. A 401 here latches the needs-reconnect state: the token was refused, and repeating the
 *  call is not what fixes that. */
export async function testAllegroConnection(
  ownerId: string,
  collectionId: string
): Promise<{ accountLogin: string | null; detail: string }> {
  const { accessToken, sandbox, userAgent } = await getAllegroAccessToken(ownerId, collectionId);
  try {
    const account = await allegroWhoAmI({ sandbox, accessToken, userAgent });
    await prisma.allegroConnection.update({
      where: { collectionId },
      data: { accountId: account.id, accountLogin: account.login },
    });
    return { accountLogin: account.login, detail: `Allegro answered as ${account.login}.` };
  } catch (err) {
    if (err instanceof AllegroApiError && err.unauthorized) {
      // 401 is the token being refused, which reconnecting is the fix for — unless the connection has
      // been given another one since (#3492).
      const marked = await markAllegroConnectionRejected(collectionId, accessToken, err.message);
      throw new AllegroNotConnectedError(
        marked
          ? err.message
          : `The connection was renewed or changed during the check. Try again. (${err.message})`
      );
    }
    // 403 is the opposite conclusion, and telling the two apart is the whole point of this call:
    // Allegro accepted the token and then declined *this endpoint*. `GET /me` needs the profile
    // scope, which an application registered only for offers and orders does not have — so the
    // connection is working and simply cannot say whose it is.
    if (err instanceof AllegroApiError && err.status === 403) {
      return {
        accountLogin: null,
        detail:
          "Allegro accepted the connection. It will not say which account it is, because the application has no profile access — add the profile scope to it if you want the name shown here. Nothing else needs it.",
      };
    }
    throw err;
  }
}

/** One message per failure, whatever kind it was — these all end up in front of the collector on
 *  the same line, and "something went wrong" would be the least useful of them. */
function describeError(err: unknown): string {
  if (err instanceof AllegroOAuthError) return err.message;
  if (err instanceof AllegroApiError) return err.message;
  if (err instanceof SecretKeyMissingError || err instanceof SecretDecryptError) return err.message;
  if (err instanceof Error) return err.message;
  return "Allegro could not be reached.";
}
