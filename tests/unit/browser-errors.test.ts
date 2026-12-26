import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { browserErrorReport } from "../../src/app/browser-errors";
import { MAX_BROWSER_ERROR_BYTES, pageRouteOf, parseBrowserError } from "../../src/lib/platform/browser-error-rules";
import { routePattern } from "../../src/lib/platform/error-reporter";
import { PAGE_ROUTES } from "../../src/lib/platform/generated-page-routes";

// What the browser of somebody signed in says about an error, and what the server takes of it (#3674; ADR-0102).

const TYPED = "Anna Nowak";
const PAGE = { origin: "https://stamps.example.test", pathname: "/c/anna-nowak/offers/12" };
const script = (name: string, at: string) => `${PAGE.origin}/_next/static/chunks/${name}?dpl=abc:${at}`;

const thrown = (name: string, message: string, stack: string) => Object.assign(new Error(message), { name, stack });
const chrome = (message: string, ...calls: string[]) => thrown("TypeError", message, [`TypeError: ${message}`, ...calls.map((call) => `    at ${call}`)].join("\n"));

describe("an error in the browser", () => {
  it("is its type and its places in our script", () => {
    const report = browserErrorReport(
      chrome("x is not a function", `f (${script("app/c/%5BcollectionSlug%5D/page-1a2b.js", "1:200")})`, script("main-app-3c.js", "2:30")),
      PAGE,
    );
    assert.deepEqual(report, {
      type: "TypeError",
      code: null,
      places: ["static/chunks/app/c/[collectionSlug]/page-1a2b.js:1:200", "static/chunks/main-app-3c.js:2:30"],
      path: PAGE.pathname,
    });
  });

  it("is read in the form of Firefox and Safari too", () => {
    const report = browserErrorReport(thrown("TypeError", "x is undefined", `f@${script("a-1.js", "1:2")}\n@${script("b-2.js", "3:4")}\n`), PAGE);
    assert.deepEqual(report?.places, ["static/chunks/a-1.js:1:2", "static/chunks/b-2.js:3:4"]);
  });

  it("keeps its message, and what the message makes look like a call", () => {
    const report = browserErrorReport(chrome(`${TYPED}\n    at f (${script("typed-by-anna.js", "9:9")})`, script("real.js", "1:1")), PAGE);
    assert.deepEqual(report?.places, ["static/chunks/real.js:1:1"]);
    assert.doesNotMatch(JSON.stringify({ ...report, path: "" }), /anna/i);
    const changed = chrome(TYPED, script("real.js", "1:1"));
    changed.message = "another";
    assert.equal(browserErrorReport(changed, PAGE), null);
  });

  it("says which of React's errors it is, without the words behind the number", () => {
    const report = browserErrorReport(chrome(`Minified React error #418; visit https://react.dev/errors/418?args[]=${TYPED}`, script("r.js", "1:1")), PAGE);
    assert.equal(report?.code, "react-418");
    assert.doesNotMatch(JSON.stringify({ ...report, path: "" }), /anna/i);
  });

  it("is left out when it is not the app's", () => {
    const ours = script("a.js", "1:1");
    for (const [what, error] of [
      ["no error", TYPED],
      ["an extension's", chrome("x", "f (chrome-extension://abcdef/content.js:1:1)")],
      ["another site's script", chrome("x", "f (https://other.example.test/_next/static/chunks/a.js:1:1)")],
      ["said by the server", Object.assign(chrome("x", ours), { digest: "123" })],
      ["no answer", chrome("Failed to fetch", ours)],
      ["given up", Object.assign(chrome("x", ours), { name: "AbortError" })],
    ] as const) {
      assert.equal(browserErrorReport(error, PAGE), null, what);
    }
  });
});

describe("what the server takes of it", () => {
  const good = { type: "TypeError", code: "react-418", places: ["static/chunks/a.js:1:2"], path: PAGE.pathname };

  it("is the report, with the page's pattern instead of its address", () => {
    assert.deepEqual(parseBrowserError(good), {
      facts: { type: "TypeError", code: "react-418", message: null, places: [{ at: "static/chunks/a.js:1:2", ours: true }] },
      route: "/c/[collectionSlug]/offers/[offerId]",
    });
  });

  it("is nothing else, whatever is sent", () => {
    const met = parseBrowserError({
      ...good,
      type: TYPED,
      code: TYPED,
      message: TYPED,
      value: TYPED,
      places: [TYPED, "static/chunks/a.js:1:2", `https://x.test/static/${TYPED}.js:1:1`, 7, null],
      path: `/s/${TYPED}`,
    });
    assert.deepEqual(met, {
      facts: { type: "other", code: "other", message: null, places: [{ at: "static/chunks/a.js:1:2", ours: true }] },
      route: undefined,
    });
  });

  it("is refused without a place in our script or in another form", () => {
    for (const body of [null, "x", [], {}, { ...good, type: 1 }, { ...good, places: "x" }, { ...good, places: [] }]) assert.equal(parseBrowserError(body), null);
  });

  it("fits the size that is taken", () => {
    const places = Array.from({ length: 50 }, (_, i) => script(`app/c/%5BcollectionSlug%5D/inventory/%5BitemId%5D/page-${i}.js`, "1:234567"));
    const report = browserErrorReport(chrome("x".repeat(100_000), ...places), PAGE);
    assert.ok(JSON.stringify(report).length < MAX_BROWSER_ERROR_BYTES);
  });
});

describe("the pattern of a page", () => {
  it("takes the part that is written out before a place for a value", () => {
    assert.equal(pageRouteOf("/c/main/offers/posts"), "/c/[collectionSlug]/offers/posts");
    assert.equal(pageRouteOf("/c/offers/offers/7"), "/c/[collectionSlug]/offers/[offerId]");
    assert.equal(pageRouteOf("/c/main"), "/c/[collectionSlug]");
    assert.equal(pageRouteOf("/c/main/no-such-page"), undefined);
    assert.equal(pageRouteOf("/c//offers"), undefined);
  });

  it("is there only for pages that need an account", () => {
    assert.ok(PAGE_ROUTES.length > 50);
    for (const route of PAGE_ROUTES) assert.match(route, /^\/(c\/\[collectionSlug\]|collections|admin)(\/|$)/);
  });

  it("is a file of the build, never an address", () => {
    assert.equal(routePattern("/c/[collectionSlug]/offers/page"), "/c/[collectionSlug]/offers");
    assert.equal(routePattern("/api/files/[key]/route"), "/api/files/[key]");
    assert.equal(routePattern("/page"), "/");
    for (const other of [`/s/${TYPED}`, "/s/abc?x=1", "x", ""]) assert.equal(routePattern(other) ?? "none", other === "" ? "/" : "none");
  });
});
