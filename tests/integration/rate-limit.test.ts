import { describe, it, beforeEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { PrismaClient } from "../../src/generated/prisma/client";
import { auth } from "../../src/lib/auth";
import { withDigestedRateLimitKeys } from "../../src/lib/auth-rate-limit";
import { prisma, type Db } from "../../src/lib/db";
import { rateLimitDigest } from "../../src/lib/rate-limit";
import { rateLimit, rateLimitLeft, resetRateLimits, storedRateLimitKey } from "../../src/lib/rate-limit-store";

// Rate limits counted in the database (#3449; ADR-0094 §9): the app's own fixed windows, and the
// sign-in library's. What a count means is `tests/unit/rate-limit.test.ts`.
//
// **A second client stands in for a second copy of the app**: a pool of its own and nothing shared with
// the first but the database.

const secondClient = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, allowExitOnIdle: true }),
});

after(() => secondClient.$disconnect());

const MINUTE = 60_000;
const storedRow = (key: string) => prisma.rateLimitWindow.findUnique({ where: { key: storedRateLimitKey(key) } });

describe("rateLimit", () => {
  beforeEach(() => resetRateLimits());

  it("allows up to the limit and refuses the one after it", async () => {
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(await rateLimit("k", 3, MINUTE), { ok: true, retryAfter: 0 }, `hit ${i + 1} should pass`);
    }
    assert.equal((await rateLimit("k", 3, MINUTE)).ok, false);
  });

  it("reports how long the caller must wait, in whole seconds and within the window", async () => {
    for (let i = 0; i < 3; i++) await rateLimit("k", 3, MINUTE);
    const { retryAfter } = await rateLimit("k", 3, MINUTE);
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 30 && retryAfter <= 60, String(retryAfter));
  });

  it("counts each key on its own — one partner reloading must not lock out another", async () => {
    for (let i = 0; i < 3; i++) await rateLimit("a", 3, MINUTE);
    assert.equal((await rateLimit("a", 3, MINUTE)).ok, false);
    assert.equal((await rateLimit("b", 3, MINUTE)).ok, true);
  });

  it("lets exactly as many through as the limit when many knock at once", async () => {
    const results = await Promise.all(Array.from({ length: 60 }, () => rateLimit("burst", 25, MINUTE)));
    assert.equal(results.filter((result) => result.ok).length, 25);
    assert.equal((await storedRow("burst"))?.count, 60);
  });

  it("counts two clients together, at once too", async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => rateLimit("shared", 15, MINUTE, i % 2 ? prisma : secondClient))
    );
    assert.equal(results.filter((result) => result.ok).length, 15);
    assert.equal((await rateLimit("shared", 15, MINUTE, secondClient)).ok, false);
    assert.equal((await rateLimit("shared", 15, MINUTE)).ok, false);
  });

  it("starts a fresh window once the old one has ended, by the database's clock and not this one's", async (t) => {
    const WINDOW = 2000;
    for (let i = 0; i < 3; i++) await rateLimit("k", 3, WINDOW);
    const now = Date.now();
    t.mock.method(Date, "now", () => now + 24 * 60 * MINUTE);
    assert.equal((await rateLimit("k", 3, WINDOW)).ok, false, "a day later by this process's clock alone");
    await prisma.$executeRaw`SELECT pg_sleep(2.1)`;
    t.mock.method(Date, "now", () => now - 24 * 60 * MINUTE);
    assert.equal((await rateLimit("k", 3, WINDOW)).ok, true, "a day earlier by this process's clock alone");
    assert.equal((await storedRow("k"))?.count, 1);
  });

  it("says whether a hit is left without counting one", async () => {
    assert.deepEqual(await rateLimitLeft("k", 2), { ok: true, retryAfter: 0 }, "nothing counted yet");
    assert.equal(await storedRow("k"), null);
    await rateLimit("k", 2, MINUTE);
    assert.equal((await rateLimitLeft("k", 2)).ok, true);
    await rateLimit("k", 2, MINUTE);
    const none = await rateLimitLeft("k", 2);
    assert.equal(none.ok, false);
    assert.ok(none.retryAfter > 0 && none.retryAfter <= 60, `retryAfter was ${none.retryAfter}`);
    assert.equal((await storedRow("k"))?.count, 2);
    await prisma.rateLimitWindow.update({ where: { key: storedRateLimitKey("k") }, data: { endsAt: new Date(0) } });
    assert.equal((await rateLimitLeft("k", 2)).ok, true, "a window that has ended holds nobody up");
  });

  it("deletes windows that have ended as another begins, and leaves the running ones", async () => {
    await rateLimit("ended", 3, 1);
    await rateLimit("running", 3, MINUTE);
    await prisma.$executeRaw`SELECT pg_sleep(0.05)`;
    // Another test file's sweep may be deleting the same row at this very moment, and this one then
    // steps round it: begin windows until it is gone, a few at most.
    let begun = 0;
    do await rateLimit(`new ${++begun}`, 3, MINUTE);
    while (begun < 20 && (await storedRow("ended")));
    assert.equal(await storedRow("ended"), null);
    assert.equal((await storedRow("running"))?.count, 1);
    assert.equal((await storedRow("new 1"))?.count, 1);
  });

  it("stores no address as it arrived", async () => {
    const address = "2001:db8::3449";
    await rateLimit(`photo:${address}`, 3, MINUTE);
    const stored = await storedRow(`photo:${address}`);
    assert.match(stored?.key ?? "", /^[0-9a-f]{64}$/);
    assert.equal(await prisma.rateLimitWindow.count({ where: { key: { contains: address } } }), 0);
  });

  it("lets the request through and says so in the log when it cannot be counted", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const broken = {
      $queryRaw: () => Promise.reject(new Error("no database")),
      $executeRaw: () => Promise.reject(new Error("no database")),
    } as unknown as Db;
    assert.deepEqual(await rateLimit("k", 0, MINUTE, broken), { ok: true, retryAfter: 0 });
    assert.deepEqual(await rateLimitLeft("k", 0, broken), { ok: true, retryAfter: 0 });
    assert.equal(logged.mock.callCount(), 2);
    assert.match(String(logged.mock.calls[0].arguments[0]), /\[rate-limit\]/);
  });
});

describe("the sign-in library's limit", () => {
  after(() => mock.restoreAll());

  // The limit applies in production only, so it is switched on here; everything else is the app's own
  // configuration. The library's in-memory store is one map for the whole process, which two instances
  // here would share — so what proves the count is shared is the row, not the refusal alone.
  const instance = (client: Db) =>
    betterAuth({
      ...auth.options,
      database: prismaAdapter(withDigestedRateLimitKeys(client), { provider: "postgresql" }),
      baseURL: "https://stamps.example.com",
      secret: "integration-test-secret-integration-test",
      rateLimit: { ...auth.options.rateLimit, enabled: true },
      logger: { disabled: true },
    });

  it("refuses signing in too often across two instances, and stores no address", async () => {
    assert.equal(auth.options.rateLimit.storage, "database");
    const first = instance(prisma);
    const second = instance(secondClient as unknown as Db);
    // An address of this run's own: the library's window is ten seconds and the table is shared.
    const address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
    const signIn = (library: typeof first) =>
      library.handler(
        new Request("https://stamps.example.com/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://stamps.example.com",
            "x-forwarded-for": address,
          },
          body: JSON.stringify({ email: `nobody-${address}@example.com`, password: "wrong password" }),
        })
      );

    // Three sign-ins in ten seconds are the library's own allowance.
    for (const library of [first, second, first]) assert.equal((await signIn(library)).status, 401);
    const refused = await signIn(second);
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get("X-Retry-After")) > 0);
    assert.equal((await signIn(first)).status, 429);

    const row = await prisma.rateLimit.findUnique({ where: { key: rateLimitDigest(`${address}|/sign-in/email`) } });
    assert.equal(row?.count, 3);
    assert.equal(await prisma.rateLimit.count({ where: { key: { contains: address } } }), 0);
    await prisma.rateLimit.deleteMany({ where: { key: row?.key } });
  });
});
