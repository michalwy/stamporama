import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { externalProvider } from "../auth-source";
import { credentialCalls } from "../credential-rate-limit";
import { API_ADDRESS_LIMIT, API_LIMIT } from "../endpoint-rate-limits";
import { protectedResourceChallenge } from "../oauth-rules";
import type { RateLimitResult } from "../rate-limit";
import { bearerToken, resolveAgentApiAccess, type McpCaller } from "../route-auth";
import { apiCredentialSentence } from "./access-place";
import { errorResponseBody, isApiError, rateLimited, unauthorized, type ApiError } from "./errors";
import { API_BASE_PATH } from "./openapi";
import { logError } from "../platform/server-log";

// What the two routes of `/api/v1` share: how a call is counted (#3528), and what is answered when one
// fails (#3481).

/** How long a caller is asked to wait when a token cannot be checked at the moment, in seconds. */
export const CHECK_AGAIN_AFTER = 30;

/** A call without a good token. */
export function apiUnauthorized(): ApiError {
  return unauthorized(apiCredentialSentence(externalProvider()));
}

/**
 * `resolveAgentApiAccess`, with the call counted: for its person when the token is good, and for the
 * client's address when it is not. Throws the `429` for whoever has none left.
 */
export async function countedApiAccess(request: NextRequest): Promise<McpCaller | null> {
  const calls = credentialCalls("api", request.headers, { person: API_LIMIT, address: API_ADDRESS_LIMIT });
  // Before the token is looked at: `endpoint-rate-limits.ts` (`MCP_LIMIT`) says why.
  assertAllowed(await calls.addressLeft());
  const access = await resolveAgentApiAccess(request);
  assertAllowed(access ? await calls.countPerson(access.ownerId) : await calls.countAddress());
  return access;
}

function assertAllowed({ ok, retryAfter }: RateLimitResult): void {
  if (!ok) throw rateLimited(retryAfter);
}

/** The answer to `request` for whatever was thrown. A defect is logged under the route's name. */
export function apiErrorResponse(error: unknown, request: NextRequest, route: string): NextResponse {
  const { status, body } = errorResponseBody(error);
  if (status === 500) logError(`[${route}] unhandled`, error);
  const headers: Record<string, string> = {};
  if (isApiError(error) && error.retryAfter !== undefined) headers["Retry-After"] = String(error.retryAfter);
  if (status === 503) headers["Retry-After"] = String(CHECK_AGAIN_AFTER);
  // Only with an external provider is there an address to name: a token of the app's own is made by
  // hand, so nothing here can send a client to one.
  const provider = externalProvider();
  if (status === 401 && provider) {
    // As on `/api/mcp`: a token that was sent and refused is one to get anew.
    const refused = bearerToken(request.headers.get("authorization")) !== null;
    headers["WWW-Authenticate"] = protectedResourceChallenge(provider.publicUrl, API_BASE_PATH, refused);
  }
  return NextResponse.json(body, { status, headers });
}
