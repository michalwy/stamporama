import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { proxy, config } from "@/proxy";
import {
  COOKIE_MAX_AGE_CEILING_SECONDS,
  SESSION_COOKIE_NAMES,
  SESSION_MAX_AGE_SECONDS,
  SESSION_OPTIONS,
  SESSION_REFRESH_AGE_SECONDS,
  isSecureSessionCookieName,
  sessionEndReason,
  sessionEndSentence,
  sessionTokenFromCookie,
} from "@/lib/session-lifetime";

// #1175 — a collector was returned to the sign-in screen in the middle of working, because the
// session cookie carried a seven-day `Max-Age` that nothing ever re-issued. What is pinned here is
// the promise rather than the implementation: ordinary use does not end a session, and a session
// that ends for a real reason is explained.

const DAY = 24 * 60 * 60;

describe("how long a session lasts", () => {
  it("outlasts every span the collector was promised", () => {
    // The report's own two cases: working continuously, and coming back a fortnight later. Stated
    // as a year so that a future edit shortening this to something plausible-but-wrong — a month,
    // a quarter — fails here rather than on the collector's screen.
    assert.ok(
      SESSION_MAX_AGE_SECONDS > 365 * DAY,
      `a session must outlast a year; got ${SESSION_MAX_AGE_SECONDS / DAY} days`
    );
  });

  it("states no more than a cookie may carry", () => {
    // #1468 — ADR-0052 first spelled "until you sign out" as ten years, and Better Auth writes this
    // number as the cookie's `Max-Age` at sign-in. Its serializer refuses anything above 400 days,
    // so every sign-in failed on the server.
    assert.equal(COOKIE_MAX_AGE_CEILING_SECONDS, 34_560_000);
    assert.ok(
      SESSION_MAX_AGE_SECONDS <= COOKIE_MAX_AGE_CEILING_SECONDS,
      `a session cookie may state at most 400 days; got ${SESSION_MAX_AGE_SECONDS / DAY} days`
    );
  });

  it("slides the stored row daily, so 400 days count from the last visit", () => {
    // The row lives `expiresIn` from its last refresh, and a refresh only happens once `updateAge`
    // has passed — so the row can lag the collector's last visit by up to that long.
    assert.equal(SESSION_REFRESH_AGE_SECONDS, DAY);
  });

  it("refreshes the stored row well inside its own lifetime", () => {
    // Better Auth slides `expiresAt` once `updateAge` has passed since the last refresh. If that
    // were ever set at or above the lifetime, the row would expire without once being renewed.
    assert.ok(SESSION_REFRESH_AGE_SECONDS < SESSION_MAX_AGE_SECONDS);
  });
});

describe("signing in through Better Auth itself (#1468)", () => {
  // The defect was a throw inside Better Auth's own cookie serializer, reached only by signing in —
  // which is why a suite that pinned the numbers never saw it. So this signs up and signs in with
  // the app's own session options against an in-memory store, and reads every cookie that comes
  // back.

  function authWith(session: { expiresIn: number; updateAge: number }) {
    return betterAuth({
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      emailAndPassword: { enabled: true },
      baseURL: "https://stamps.example.com",
      secret: "unit-test-secret-unit-test-secret-unit-test",
      session,
      logger: { disabled: true },
    });
  }

  const credentials = { email: "collector@example.com", password: "correct horse battery" };

  /** The `Max-Age` of every cookie a response sets, by name. */
  function maxAges(response: Response): Map<string, number> {
    const ages = new Map<string, number>();
    for (const line of response.headers.getSetCookie()) {
      const name = line.slice(0, line.indexOf("="));
      const age = /;\s*Max-Age=(\d+)/i.exec(line);
      if (age) ages.set(name, Number(age[1]));
    }
    return ages;
  }

  it("signs in, and no cookie it sets states more than 400 days", async () => {
    const auth = authWith(SESSION_OPTIONS);
    const signUp = await auth.api.signUpEmail({
      body: { ...credentials, name: "Collector" },
      asResponse: true,
    });
    assert.equal(signUp.status, 200);

    const signIn = await auth.api.signInEmail({ body: credentials, asResponse: true });
    assert.equal(signIn.status, 200);

    const ages = maxAges(signIn);
    assert.equal(
      ages.get("__Secure-better-auth.session_token"),
      SESSION_MAX_AGE_SECONDS,
      "the session cookie should carry the full lifetime"
    );
    for (const [name, age] of ages) {
      assert.ok(age <= COOKIE_MAX_AGE_CEILING_SECONDS, `${name} states ${age / DAY} days`);
    }
  });

  it("fails to sign in with a lifetime past the ceiling — the defect this pins", async () => {
    // The control: without it, a Better Auth that stopped enforcing the ceiling would leave the
    // test above passing for a reason that no longer holds.
    const auth = authWith({ expiresIn: 10 * 365 * DAY, updateAge: DAY });
    await assert.rejects(
      auth.api.signUpEmail({ body: { ...credentials, name: "Collector" }, asResponse: true }),
      /400 days/
    );
  });
});

describe("the session cookie's names", () => {
  it("covers the plain and the Secure spelling, and only those", () => {
    assert.deepEqual(
      [...SESSION_COOKIE_NAMES],
      ["better-auth.session_token", "__Secure-better-auth.session_token"]
    );
  });

  it("reads the Secure flag off the name Better Auth chose", () => {
    assert.equal(isSecureSessionCookieName("better-auth.session_token"), false);
    assert.equal(isSecureSessionCookieName("__Secure-better-auth.session_token"), true);
  });
});

describe("reading the token out of a signed cookie", () => {
  it("takes everything before the first dot", () => {
    assert.equal(sessionTokenFromCookie("abc123.c2lnbmF0dXJl"), "abc123");
  });

  it("is unbothered by a base64 signature's own alphabet", () => {
    // `+`, `/` and `=` all appear in a base64 signature and none of them is a dot, which is the
    // whole reason the first dot is an unambiguous boundary.
    assert.equal(sessionTokenFromCookie("Tok3n.a+b/c=="), "Tok3n");
  });

  it("cuts at the first dot, which is where the alphanumeric token ends", () => {
    // No real value has two dots — the token is letters and digits, the signature is base64 — so
    // this pins the documented reading rather than a case in the wild. It is the safe one either
    // way: whatever follows the first dot is not part of the token.
    assert.equal(sessionTokenFromCookie("tok.en.sig"), "tok");
  });

  it("refuses a value that is not a signed cookie", () => {
    assert.equal(sessionTokenFromCookie("nodothere"), null);
    assert.equal(sessionTokenFromCookie(".leadingdot"), null);
    assert.equal(sessionTokenFromCookie("trailingdot."), null);
    assert.equal(sessionTokenFromCookie(""), null);
  });
});

describe("why a session ended", () => {
  const now = new Date("2026-09-11T12:00:00Z");

  it("says the sessions were cleared when the database does not know the token", () => {
    assert.equal(sessionEndReason(null, now), "sessions-cleared");
  });

  it("says it expired when the row is past its date", () => {
    assert.equal(sessionEndReason({ expiresAt: new Date("2026-09-11T11:59:59Z") }, now), "expired");
    assert.equal(sessionEndReason({ expiresAt: now }, now), "expired");
  });

  it("says the settings changed when the row is live and the cookie was still refused", () => {
    assert.equal(
      sessionEndReason({ expiresAt: new Date("2036-09-11T12:00:00Z") }, now),
      "settings-changed"
    );
  });

  it("gives every reason its own sentence, each saying what to do", () => {
    const sentences = (["settings-changed", "sessions-cleared", "expired"] as const).map(
      sessionEndSentence
    );
    assert.equal(new Set(sentences).size, sentences.length);
    for (const sentence of sentences) {
      assert.match(sentence, /signing in again/i);
    }
  });
});

describe("the middleware that renews the lease", () => {
  function request(cookieHeader?: string): NextRequest {
    return new NextRequest("https://stamps.example.com/c/main/inventory", {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
  }

  /** Every `Set-Cookie` line the middleware's response carries. */
  function setCookies(response: Response): string[] {
    return response.headers.getSetCookie();
  }

  it("re-issues the plain cookie with the full lifetime and Better Auth's attributes", () => {
    const header = setCookies(proxy(request("better-auth.session_token=tok.sig")))[0];
    assert.ok(header, "expected the session cookie to be re-issued");
    assert.match(header, /^better-auth\.session_token=tok\.sig;/);
    assert.match(header, new RegExp(`Max-Age=${SESSION_MAX_AGE_SECONDS}\\b`));
    assert.match(header, /Path=\//);
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=lax/i);
    assert.doesNotMatch(header, /;\s*Secure(;|$)/);
  });

  it("re-issues the __Secure- cookie as Secure", () => {
    const header = setCookies(
      proxy(request("__Secure-better-auth.session_token=tok.sig"))
    )[0];
    assert.match(header, /^__Secure-better-auth\.session_token=tok\.sig;/);
    // The attribute, not the name — `Secure` appears in the cookie's own name here, so a bare
    // `/Secure/` would pass even with the flag dropped.
    assert.match(header, /;\s*Secure(;|$)/);
  });

  it("returns the value it was given, byte for byte", () => {
    // Next decodes a request cookie and re-encodes a response cookie. A signature's `+`, `/` and
    // `=` survive that round trip only because both halves use the same rules — if they ever stop
    // agreeing, the renewed cookie is a different credential and every collector is signed out.
    const encoded = encodeURIComponent("tok.a+b/c==");
    const header = setCookies(proxy(request(`better-auth.session_token=${encoded}`)))[0];
    assert.match(header, new RegExp(`^better-auth\\.session_token=${encoded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  });

  it("never renews for longer than a cookie may carry", () => {
    for (const name of SESSION_COOKIE_NAMES) {
      const header = setCookies(proxy(request(`${name}=tok.sig`)))[0];
      const age = Number(/Max-Age=(\d+)/.exec(header ?? "")?.[1]);
      assert.ok(age > 0 && age <= COOKIE_MAX_AGE_CEILING_SECONDS, `${name} renewed for ${age}s`);
    }
  });

  it("does not renew on a server action, so an edit does not reload the whole screen", () => {
    // #2426 — Next answers an action whose cookies changed as one that revalidated everything, and a
    // cookie set here counts as changed: every edit made the browser fetch the whole page again.
    const action = new NextRequest("https://stamps.example.com/c/main/offers/abc", {
      method: "POST",
      headers: { cookie: "better-auth.session_token=tok.sig", "next-action": "7f3a9c" },
    });
    assert.deepEqual(setCookies(proxy(action)), []);
    // The screen the action runs on, and the reads after it, still renew.
    const read = new NextRequest("https://stamps.example.com/api/collections/abc/offers/abc", {
      headers: { cookie: "better-auth.session_token=tok.sig" },
    });
    assert.equal(setCookies(proxy(read)).length, 1);
  });

  it("touches nothing when the browser sent no session cookie", () => {
    assert.deepEqual(setCookies(proxy(request())), []);
    assert.deepEqual(setCookies(proxy(request("theme=dark"))), []);
  });

  it("stays off Better Auth's own routes, so signing out is not undone", () => {
    // `/api/auth/sign-out` answers with a cookie-clearing `Set-Cookie`; a renewal added to the same
    // response would be a second one for the same name with no guaranteed ordering.
    const matcher = new RegExp(`^${config.matcher[0].source}$`);
    assert.equal(matcher.test("/api/auth/sign-out"), false);
    assert.equal(matcher.test("/api/auth/get-session"), false);
    assert.equal(matcher.test("/c/main/inventory"), true);
    assert.equal(matcher.test("/collections"), true);
    assert.equal(matcher.test("/sign-in"), true);
    assert.equal(matcher.test("/api/collections/abc/offers"), true);
    assert.equal(matcher.test("/_next/static/chunk.js"), false);
  });

  it("stays off a request whose body may pass the 10 MB Next buffers for it", () => {
    // #2735 — Next hands a route only the first `proxyClientMaxBodySize` (10 MB) of a body the proxy
    // ran on, so a larger upload arrived cut and was refused as unreadable. This evaluates the
    // matcher the way Next does (`getMiddlewareRouteMatcher` and `matchHas`): the source against the
    // path, and each `missing` value anchored, against the header.
    const [matcher] = config.matcher;
    const runs = (path: string, headers: Record<string, string> = {}) =>
      new RegExp(`^${matcher.source}$`).test(path) &&
      !matcher.missing.some((item) => {
        const value = headers[item.key.toLowerCase()];
        return value !== undefined && new RegExp(`^${item.value}$`).test(value);
      });

    const multipart = { "content-type": "multipart/form-data; boundary=----stamporama" };
    for (const upload of [
      "/api/collections/abc/photos/uploads",
      "/api/collections/abc/sales/def/attachments",
      "/api/collections/abc/conversation-entries/def/attachments",
      "/api/collections/abc/album-pictures",
      "/api/collections/abc/colnect/list-import",
    ]) {
      assert.equal(runs(upload, multipart), false, upload);
    }
    assert.equal(runs("/api/v1/sales/abc/attachments", { "content-type": "application/json" }), false);
    assert.equal(runs("/api/mcp", { "content-type": "application/json" }), false);
    // A photo is the body itself (#3577), of whatever type the browser knows for it.
    for (const type of ["image/jpeg", "image/png", "image/webp", "application/octet-stream"]) {
      assert.equal(runs("/api/collections/abc/photos/uploads", { "content-type": type }), false, type);
    }
    // A one-time file link (#3107): the key is the only credential there, and a file may be large.
    assert.equal(runs(`/api/files/${"A".repeat(43)}`), false);
    assert.equal(runs(`/api/files/${"A".repeat(43)}`, { "content-type": "application/x-ndjson" }), false);

    // A screen, and the reads and JSON writes a screen makes, still renew.
    assert.equal(runs("/c/main/inventory"), true);
    assert.equal(runs("/api/collections/abc/offers"), true);
    assert.equal(runs("/api/collections/abc/offers", { "content-type": "application/json" }), true);
  });
});
