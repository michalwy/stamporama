import "server-only";
import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { auth } from "./auth";
import { ProviderKeysError } from "./auth-provider-keys";
import { externalProvider, type ExternalProvider } from "./auth-source";
import type { TokenSurface } from "./auth-token-rules";
import { personOfToken, type TokenPerson } from "./auth-tokens";
import { ownedCollection } from "./collection-owner";
import { recordAssistantTokenUse, verifyAssistantToken } from "./api-tokens";
import { findReachableCollection, verifyOAuthAccessToken } from "./oauth-server";
// From `mcp-reach.ts`, never from `mcp.ts`: that one loads the MCP SDK, and this module is in the
// import graph of every API route (#3235).
import { pinnedReach, type McpReach } from "./agent-api/mcp-reach";
import { accessPlace } from "./agent-api/access-place";
import { COLLECTION_HEADER, resolveHeaderCollection } from "./agent-api/collection-header";
import { unavailable } from "./agent-api/errors";
import { assertOperationScope, type ScopedOperation } from "./agent-api/scope";
import { scopeAllowsWrite, type AssistantTokenScope } from "./assistant-token-scope";
import { feedbackEnabled } from "./feedback-setting";
import { logError } from "./platform/server-log";

// Shared authorization for collection API routes that both a signed-in user (Better Auth session)
// and the Stamporama Assistant extension (bearer token, #253) may call. The extension runs
// cross-site on colnect.com, where the session cookie is not sent, so it presents an
// `Authorization: Bearer <token>` header instead.

/**
 * Resolve the owner id authorized to act on `collectionId` for this request, or `null` when
 * unauthorized. A Better Auth session wins when present, and is accepted **only** when its account
 * owns `collectionId` (a bearer token beside it decides nothing, though its use is recorded, #3104);
 * otherwise a valid Assistant bearer token is accepted **only** when it was issued for this exact
 * collection.
 *
 * **Ownership is decided here, for both kinds of caller, so that no route can forget it** (#2742).
 * The domain layer still takes the owner id first and scopes by it, but a route that reads by
 * `collectionId` alone — a file served by id, say — is no longer the only thing between one account
 * and another's collection.
 *
 * **So is a token's scope** (#2743): a request that writes — anything but `GET` or `HEAD` — is
 * refused to a `read` token, here, as `assertAgentApiScope` refuses one on `/api/v1` and `/api/mcp`.
 * A route whose writing depends on its body rather than its method (the Colnect matcher's `dryRun`)
 * asks {@link resolveCollectionCaller} instead and decides with `canWrite` once it has read it.
 */
export async function resolveCollectionOwner(
  request: NextRequest,
  collectionId: string
): Promise<string | null> {
  const caller = await resolveCollectionCaller(request, collectionId);
  if (!caller) return null;
  if (requestWrites(request.method) && !caller.canWrite) return null;
  return caller.ownerId;
}

/** Who may act on a collection route, and whether the credential may write. */
export interface CollectionCaller {
  readonly ownerId: string;
  /** A session always may; a token only when its scope is `read_write` (#707, #2743). */
  readonly canWrite: boolean;
}

/**
 * {@link resolveCollectionOwner} without the method rule — for a route that only knows whether it
 * writes once it has read its body. Such a route must refuse a write when `canWrite` is false.
 */
export async function resolveCollectionCaller(
  request: NextRequest,
  collectionId: string
): Promise<CollectionCaller | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return authorizeCollectionCaller(session?.user.id ?? null, request.headers.get("authorization"), collectionId);
}

/** Whether a request with this method writes, for the scope rule above. */
export function requestWrites(method: string): boolean {
  return method !== "GET" && method !== "HEAD";
}

/**
 * The decision behind {@link resolveCollectionCaller}, with the session already read — split out so
 * an integration test can hold it without a request scope for `headers()`.
 */
export async function authorizeCollectionCaller(
  sessionUserId: string | null,
  authorization: string | null,
  collectionId: string
): Promise<CollectionCaller | null> {
  const token = bearerToken(authorization);

  if (sessionUserId) {
    if (!(await ownedCollection(sessionUserId, collectionId))) return null;
    // The session decided; a bearer beside it is not consulted for that. But it is the extension's,
    // sent with the cookie of a collector signed in in the same browser, and Settings' "Last used"
    // is the only way to tell its live token from stale ones — so its use is still recorded (#3104).
    if (token) await recordTokenUseQuietly(token, collectionId);
    return { ownerId: sessionUserId, canWrite: true };
  }

  if (!token) return null;

  const verified = await verifyAssistantToken(token);
  if (!verified || verified.collectionId !== collectionId) return null;
  // With an external provider the extension's token is the only one of the app's own that is good for
  // anything (ADR-0096 decision 7). One made for an agent while the app kept its own accounts is not.
  if (externalProvider() && verified.kind !== "extension") return null;
  return { ownerId: verified.ownerId, canWrite: scopeAllowsWrite(verified.scope) };
}

/** Bookkeeping must not fail a request the session already authorized. */
async function recordTokenUseQuietly(rawToken: string, collectionId: string): Promise<void> {
  try {
    await recordAssistantTokenUse(rawToken, collectionId);
  } catch (error) {
    logError("route-auth: could not record an Assistant token's use", error);
  }
}

/** Who a `/api/v1` call is acting as, on which collection, and how far its token reaches. */
export interface AgentApiCaller {
  readonly ownerId: string;
  readonly collectionId: string;
  /** `read` or `read_write` (#707). Checked by `assertAgentApiScope`, never by a handler. */
  readonly scope: AssistantTokenScope;
}

/**
 * Who a credential of the agent API acts as, how far it reaches, and on which collections — before a
 * call has said which of them it is for.
 *
 * A connected app's grant may reach several collections, or all of the account's (#2728), and so may
 * an external provider's token (#3481); a token of the app's own is pinned to one.
 */
export interface McpCaller {
  readonly ownerId: string;
  readonly scope: AssistantTokenScope;
  readonly reach: McpReach;
}

/**
 * Resolve the caller of a versioned agent API request (#706), or `null` when unauthorized.
 *
 * **Token only, and no collection id in the path.** This is the sibling of `resolveCollectionOwner`
 * turned inside out: that one is handed a collection and asks whether the credential covers it,
 * because a screen route knows its collection from the URL. `/api/v1` deliberately carries no
 * collection id — an Assistant token is pinned to exactly one collection, so the collection is
 * derived *from* the credential, which removes a whole class of agent mistake and one value the
 * agent would otherwise have to obtain from somewhere.
 *
 * **A token that reaches several names one in a header** (#3481; `resolveHeaderCollection`), which only
 * an external provider's can. A header that names a collection the token does not reach is refused
 * whatever the token is, never ignored: the call was meant for another collection.
 *
 * **A Better Auth session is not accepted here, and that is what makes the decision sound.** A
 * session covers every collection its user owns and says nothing about how far a caller may go. A
 * browser that wants this surface gets a token like any other agent.
 *
 * The screen routes are untouched: they keep `resolveCollectionOwner` and keep accepting both.
 *
 * Throws an `ApiError` for a collection that is not named or not reached, and when the external
 * provider's keys cannot be had.
 *
 * `accessOf` is how the credential is read. The route passes the one that counts the call as well
 * (#3528, `countedApiAccess`), so that a call naming a wrong collection is counted too.
 */
export async function resolveAgentApiCaller(
  request: NextRequest,
  accessOf: (request: NextRequest) => Promise<McpCaller | null> = resolveAgentApiAccess
): Promise<AgentApiCaller | null> {
  const access = await accessOf(request);
  if (!access) return null;
  const collection = resolveHeaderCollection(access.reach, request.headers.get(COLLECTION_HEADER));
  return { ownerId: access.ownerId, collectionId: collection.id, scope: access.scope };
}

/** {@link resolveAgentApiCaller} without choosing a collection, for what is the same in all of them. */
export async function resolveAgentApiAccess(request: NextRequest): Promise<McpCaller | null> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return null;
  // One kind or the other, never both (ADR-0096 decision 7).
  const provider = externalProvider();
  return provider ? reachingCaller(await providerPerson(provider, token, "api")) : assistantCaller(token);
}

/**
 * How a request to `/api/mcp` stood with its credential: accepted, accepted for the account's own feedback
 * reports alone (#3670), absent, or sent and refused.
 *
 * `reporter` is a kind of its own, and carries no reach, so that nothing written for a `caller` can be
 * handed one by mistake.
 */
export type McpCallerResolution =
  | { readonly kind: "caller"; readonly caller: McpCaller }
  | { readonly kind: "reporter"; readonly caller: Omit<McpCaller, "reach"> }
  | { readonly kind: "missing" }
  | { readonly kind: "refused" };

/**
 * Resolve the caller of an MCP request (#2715): an Assistant token as on `/api/v1`, **or** an access
 * token this instance's OAuth authorization server issued to a connected app (ADR-0084). With an
 * external provider neither is taken, and its access tokens are instead (#3481, ADR-0096).
 *
 * All verify to the same three facts — whose account, which collections, how far it reaches — so
 * everything behind this line is one path: `assertAgentApiScope` is still the one place a scope is
 * checked, and the collection a call acts on is still taken from the credential. An Assistant token
 * reaches the one collection it is pinned to; a grant reaches what the collector chose, and where
 * that is more than one the caller names which **among them** (`resolveReachCollection`, #2728).
 * The two credentials are told apart by their prefixes, so neither lookup is tried with the other's.
 *
 * **`/api/v1` does not take the OAuth token, deliberately.** It was issued for one resource, the MCP
 * endpoint, and a token honoured somewhere it was not issued for is the thing audience binding
 * exists to prevent. A provider's token says in its `aud` which of the two it is for.
 *
 * **An external provider's token that names none of its person's collections here is a `reporter`**
 * (#3670; the owner, 2026-12-25), where the installation takes feedback: a report is the account's, so
 * which collections a connection was given says nothing about it. A person without a collection here is
 * refused as before.
 *
 * A credential that was sent and refused is told apart from one that was never sent, because the
 * `401` says so: `invalid_token` is what makes a client refresh instead of giving up. **Why** it was
 * refused is not said. Throws an `ApiError` when the external provider's keys cannot be had.
 */
export async function resolveMcpCaller(request: NextRequest): Promise<McpCallerResolution> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return { kind: "missing" };
  const provider = externalProvider();
  if (!provider) {
    const caller = (await assistantCaller(token)) ?? (await connectedAppCaller(token));
    return caller ? { kind: "caller", caller } : { kind: "refused" };
  }
  const person = await providerPerson(provider, token, "mcp", { noneNamed: feedbackEnabled() });
  if (!person) return { kind: "refused" };
  const caller = reachingCaller(person);
  return caller
    ? { kind: "caller", caller }
    : { kind: "reporter", caller: { ownerId: person.userId, scope: scopeOf(person) } };
}

/** The token a request was sent with, good or not. */
export function bearerToken(authorization: string | null): string | null {
  return authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

/** An Assistant token: the one collection it is pinned to. */
async function assistantCaller(token: string): Promise<McpCaller | null> {
  const verified = await verifyAssistantToken(token);
  const collection = verified && (await findReachableCollection(verified.collectionId));
  if (!collection) return null;
  return { ownerId: verified.ownerId, scope: verified.scope, reach: pinnedReach(collection) };
}

/** A connected app's access token: what the collector chose for it. */
async function connectedAppCaller(token: string): Promise<McpCaller | null> {
  const connected = await verifyOAuthAccessToken(token);
  if (!connected) return null;
  const { ownerId, scope, allCollections, collections } = connected;
  return { ownerId, scope, reach: { all: allCollections, collections } };
}

/** A provider's token as a caller: what it says, among what its person owns. `null` when that is nothing. */
function reachingCaller(person: TokenPerson | null): McpCaller | null {
  if (!person || person.collections.length === 0) return null;
  const { userId, all, collections } = person;
  return { ownerId: userId, scope: scopeOf(person), reach: { all, collections } };
}

function scopeOf({ mayWrite }: TokenPerson): AssistantTokenScope {
  return mayWrite ? "read_write" : "read";
}

/** The person behind an external provider's access token for this surface. */
async function providerPerson(
  provider: ExternalProvider,
  token: string,
  surface: TokenSurface,
  lets?: { readonly noneNamed: boolean }
): Promise<TokenPerson | null> {
  try {
    return await personOfToken(provider, token.trim(), surface, lets);
  } catch (error) {
    if (!(error instanceof ProviderKeysError)) throw error;
    // Not a refusal: a client told its token is no good throws away one that is.
    logError("[auth] an access token could not be checked", error);
    throw unavailable(
      "Stamporama cannot check this token at the moment, because the sign-in provider does not answer. Wait half a minute and send the same call again."
    );
  }
}

/**
 * Refuse a caller whose token does not reach far enough for the operation it picked (#707).
 *
 * **This is where the two halves meet, and it is here rather than in a handler on purpose.** The
 * scope is the token's — `resolveAgentApiCaller` above derives it from the credential, the same way
 * it derives the collection — and `writes` is the operation's, declared once in the registry. A
 * handler checking its own scope would be the authorization living in the caller, which is the
 * thing this file exists to prevent; and an operation that writes and forgets to check would be a
 * security defect with no test that could see it.
 *
 * The dispatcher calls this after it has resolved the operation and before it parses a parameter.
 * Ordering both ways round: a `read` token is already authenticated, so nothing is leaked by
 * telling it the operation exists — and there is no reason to hand it parameter feedback for a call
 * it may not make.
 *
 * The decision and the sentence are in `agent-api/scope.ts`, on the pure side, so a unit test can
 * hold them; this function is the enforcement point and nothing else.
 */
export function assertAgentApiScope(
  caller: Pick<AgentApiCaller, "scope">,
  operation: ScopedOperation
): void {
  assertOperationScope(caller.scope, operation, accessPlace(externalProvider()));
}
