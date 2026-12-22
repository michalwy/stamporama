import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE_NAMES,
  SESSION_MAX_AGE_SECONDS,
  isSecureSessionCookieName,
} from "@/lib/session-lifetime";
import { CURRENT_SCREEN_HEADER, screenPath } from "@/lib/sign-in-return";
import { GRANT_PARAM, NEW_COLLECTION_PATH, grantCookie } from "@/lib/auth-grant-rules";
import { externalProvider } from "@/lib/auth-source";

// **Renew the session cookie's lease on every request the collector makes** (#1175).
//
// Better Auth writes that cookie once, at sign-in, and re-issues it only onto a response it
// controls. This app reads the session with `auth.api.getSession({ headers })` from server
// components and server actions, both of which throw the `Set-Cookie` away, so without this the
// cookie expires on a clock that started when the collector signed in and nothing they do resets
// it — which is exactly how they came to be signed out mid-task. The reasoning, and why the
// server-side span alone is not enough, is in `src/lib/session-lifetime.ts`.
//
// **It re-issues the cookie verbatim and verifies nothing.** The value is opaque here: extending
// how long a browser keeps a credential is not the same decision as accepting it, and every request
// that carries it still has it checked, server-side, by Better Auth. That is what lets this run on
// the Edge runtime with no secret, no database and no Prisma — a middleware that authorized would
// need all three. Next decodes a request cookie and re-encodes a response cookie with the same
// rules, so the bytes that go back out are the bytes that came in.
//
// The attributes are Better Auth's own defaults for this cookie (`httpOnly`, `SameSite=Lax`,
// `Path=/`), and `Secure` is read off the cookie's name rather than from configuration: the
// `__Secure-` prefix is added by Better Auth exactly when it sets the flag, so the name the browser
// sent already answers the question.
//
// **It also tells the request which screen it is for** (#1176), and that is the whole of its second
// job. A server component is given its `params`, never the address the browser asked for, and a
// server action is given neither — so without this, a redirect to the sign-in screen cannot say
// where the collector was and signing back in has to land on the collections list. This is
// information and not authorization: nothing downstream is permitted by it, and the header is
// **set** rather than added, so a browser sending one of its own has it overwritten. The rules that
// read it are in `src/lib/sign-in-return.ts`.
//
// **A server action is the one request it does not renew on** (#2426). Next merges a cookie the
// proxy sets into the action's own cookies, and an action whose cookies changed is answered as one
// that revalidated everything: the browser drops its prefetched screens and fetches the whole page
// again — every server component of the layout and the page — after every edit on every screen,
// whether or not the edit could change any of it. On an offer that was two full valuations per
// price typed. An action is never the collector's only request: the screen it runs on was loaded
// through here, and the reads that follow an edit come through here too, so the lease still moves
// with every visit. What an action changes is re-read because the screen asks for it —
// `router.refresh()`, a query invalidated, `revalidatePath` — never as a side effect of a cookie.
//
// **A grant to create a collection is taken out of the address here** (#3480, ADR-0096 decision 6),
// because a page can set no cookie. Nothing is decided about it: it is checked where it is used.

export function proxy(request: NextRequest) {
  const grant = arrivingGrant(request);
  if (grant) return grant;

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(
    CURRENT_SCREEN_HEADER,
    screenPath(request.nextUrl.pathname, request.nextUrl.search)
  );

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (isServerActionRequest(request)) return response;

  for (const name of SESSION_COOKIE_NAMES) {
    const cookie = request.cookies.get(name);
    if (!cookie) continue;
    response.cookies.set({
      name,
      value: cookie.value,
      maxAge: SESSION_MAX_AGE_SECONDS,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isSecureSessionCookieName(name),
    });
  }

  return response;
}

/** The answer to a grant in the address: the same page without it, and the grant in a cookie. */
function arrivingGrant({ method, nextUrl }: NextRequest): NextResponse | null {
  if (method !== "GET" || nextUrl.pathname !== NEW_COLLECTION_PATH) return null;
  const grant = nextUrl.searchParams.get(GRANT_PARAM);
  const provider = externalProvider();
  if (grant === null || !provider) return null;
  const response = NextResponse.redirect(`${provider.publicUrl}${NEW_COLLECTION_PATH}`);
  response.headers.set("cache-control", "no-store");
  response.cookies.set(grantCookie(grant, provider.publicUrl));
  return response;
}

/** The header Next's client sends with every server-action call, carrying the action's id. */
const SERVER_ACTION_HEADER = "next-action";

function isServerActionRequest(request: NextRequest): boolean {
  return request.method === "POST" && request.headers.has(SERVER_ACTION_HEADER);
}

export const config = {
  // **`/api/auth` is excluded, and that exclusion is what keeps signing out immediate.** Better
  // Auth's own routes are the ones that mint and clear this cookie: `/api/auth/sign-out` answers
  // with `Set-Cookie: …; Max-Age=0`, and a renewal added to the same response would be a second
  // `Set-Cookie` for the same name whose ordering nothing guarantees. Those routes never need a
  // renewal from here anyway — they write the cookie themselves.
  //
  // The rest is Next's own static output, which no collector's session depends on and which should
  // not be made uncacheable by a `Set-Cookie` header.
  //
  // **`/api/feedback` is excluded because of its body** (#2727). For a request the proxy runs on,
  // Next buffers the body for it up to `proxyClientMaxBodySize` — 10 MB by default — and hands the
  // route only that much, so a report carrying its pictures (five of 10 MB each) arrived cut. The
  // route needs nothing from here: it reads the session itself, and a report sent is not a visit
  // whose lease should move.
  //
  // **Every other body that may pass 10 MB is kept off it for the same reason** (#2735):
  //
  // - **any `multipart/form-data` request**, by its `content-type` (`missing` below). Every upload
  //   in the app is one — photos (200 MB), a sale's or a conversation entry's files, album pictures,
  //   the Colnect list import — and each was cut to its first 10 MB and refused as unreadable. An
  //   upload is a write the screen made, not a visit: the screen it was sent from, and the reads
  //   after it, still renew. Browsers write the header in lower case, which is what Next matches.
  // - **a file sent as the body itself** (#3577), by an `image/…` or `application/octet-stream`
  //   content type: a photo upload, which the server passes on to storage as it comes in.
  // - **`/api/v1` and `/api/mcp`**, which carry files as base64 inside JSON, so a 7.5 MB picture is
  //   already over the limit. Both take a bearer token and nothing else, so neither the renewal nor
  //   the screen header has anything to do there.
  //
  // - **`/api/files`** (#3107), the one-time file links the agent API hands out: the key in the
  //   address is the only credential there, a file sent to one is not a visit, and it may be large.
  //
  // Raising `proxyClientMaxBodySize` instead would make the proxy hold a second in-memory copy of
  // every upload up to that size, and a request carrying several files could still pass it.
  matcher: [
    {
      source: "/((?!api/auth|api/feedback|api/v1|api/mcp|api/files|_next/static|_next/image|favicon.ico).*)",
      missing: [{ type: "header", key: "content-type", value: "(?:multipart/form-data|image/|application/octet-stream).*" }],
    },
  ],
};
