import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { externalProvider } from "../auth-source";
import { protectedResourceChallenge } from "../oauth-rules";
import { bearerToken } from "../route-auth";
import { apiCredentialSentence } from "./access-place";
import { errorResponseBody, unauthorized, type ApiError } from "./errors";
import { API_BASE_PATH } from "./openapi";

// What the two routes of `/api/v1` answer when a call fails (#3481).

/** How long a caller is asked to wait when a token cannot be checked at the moment, in seconds. */
export const CHECK_AGAIN_AFTER = 30;

/** A call without a good token. */
export function apiUnauthorized(): ApiError {
  return unauthorized(apiCredentialSentence(externalProvider()));
}

/** The answer to `request` for whatever was thrown. A defect is logged under the route's name. */
export function apiErrorResponse(error: unknown, request: NextRequest, route: string): NextResponse {
  const { status, body } = errorResponseBody(error);
  if (status === 500) console.error(`[${route}] unhandled`, error);
  const headers: Record<string, string> = {};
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
