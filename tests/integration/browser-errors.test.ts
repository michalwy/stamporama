import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { POST } from "../../src/app/api/browser-errors/route";
import { auth } from "../../src/lib/auth";
import { BROWSER_ERRORS_PER_ACCOUNT, MAX_BROWSER_ERROR_BYTES } from "../../src/lib/platform/browser-error-rules";
import { setReporter, type ErrorPlace } from "../../src/lib/platform/error-reporter";
import type { ErrorFacts } from "../../src/lib/platform/error-text";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Who may send an error of their browser, and how much (#3674; ADR-0102). What is taken of one is in
// `tests/unit/browser-errors.test.ts`.

const USER = `test-user-browser-errors-${Date.now()}`;
const REPORT = { type: "TypeError", code: null, places: ["static/chunks/a.js:1:2"], path: "/c/main/offers/7" };

const send = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/browser-errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("the address for errors of browsers", () => {
  let taken: { facts: ErrorFacts; place: ErrorPlace }[];
  let signedIn: string | null;

  before(async () => {
    await prisma.user.create({
      data: { id: USER, name: "Test", email: `${USER}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    mock.method(auth.api, "getSession", async () => (signedIn ? { user: { id: signedIn } } : null) as never);
  });
  beforeEach(() => {
    taken = [];
    signedIn = USER;
    resetRateLimits();
    setReporter({ error: () => {}, browserError: (facts, place) => void taken.push({ facts, place }), sent: async () => {} });
  });
  afterEach(() => setReporter(null));
  after(async () => {
    mock.restoreAll();
    await prisma.user.delete({ where: { id: USER } });
  });

  it("passes on what somebody signed in sends, with the page's pattern", async () => {
    assert.equal((await send(REPORT)).status, 204);
    assert.deepEqual(taken, [
      {
        facts: { type: "TypeError", code: null, message: null, places: [{ at: "static/chunks/a.js:1:2", ours: true }] },
        place: { during: "browser", route: "/c/[collectionSlug]/offers/[offerId]" },
      },
    ]);
  });

  it("takes nothing without an account, and is not there where nothing is reported", async () => {
    signedIn = null;
    assert.equal((await send(REPORT)).status, 401);
    signedIn = USER;
    setReporter(null);
    assert.equal((await send(REPORT)).status, 404);
    assert.deepEqual(taken, []);
  });

  it("refuses what is too large and what is no report", async () => {
    assert.equal((await send({ ...REPORT, more: "x".repeat(MAX_BROWSER_ERROR_BYTES) })).status, 413);
    assert.equal((await send("{")).status, 400);
    assert.equal((await send({ type: "TypeError" })).status, 400);
    assert.deepEqual(taken, []);
  });

  it("takes only so many of one account", async () => {
    signedIn = `${USER}-many`;
    for (let i = 0; i < BROWSER_ERRORS_PER_ACCOUNT; i++) assert.equal((await send(REPORT)).status, 204);
    assert.equal((await send(REPORT)).status, 429);
    assert.equal(taken.length, BROWSER_ERRORS_PER_ACCOUNT);
  });
});
