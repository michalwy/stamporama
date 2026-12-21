import { afterEach, before, beforeEach, after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// A key of this process's own, before anything reads it: the tokens below are stored sealed.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import {
  AllegroNotConnectedError,
  type AllegroRefreshLimits,
  getAllegroAccessToken,
  saveAllegroCredentials,
} from "../../src/lib/allegro-connection";
import { openSecret, sealSecret } from "../../src/lib/secret-box";

// One refresh at a time per connection (#3445). Every caller runs on a database connection of its
// own, so the lock between them is the same one that stands between two processes.
//
// Nothing here reaches Allegro: `globalThis.fetch` is replaced for every test, and answers the way
// an Allegro that accepts a refresh token **once** would.

const realFetch = globalThis.fetch;

/** The refresh tokens that were sent, in order. */
let sent: string[] = [];
let signals: (AbortSignal | null | undefined)[] = [];

function answerWith(answer: (refreshToken: string, call: number) => Promise<Response>): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(input), /\/auth\/oauth\/token$/, "only the token endpoint is called");
    const refreshToken = new URLSearchParams(String(init?.body)).get("refresh_token") ?? "";
    sent.push(refreshToken);
    signals.push(init?.signal);
    return answer(refreshToken, sent.length);
  }) as typeof fetch;
}

const granted = (n: number) =>
  Response.json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600 });

const refused = () =>
  Response.json(
    { error: "invalid_grant", error_description: "The refresh token was already used." },
    { status: 400 }
  );

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A promise and the function that ends it, for an answer that comes when the test says so. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe("Allegro token refresh under a lock (#3445)", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-allegro-refresh-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User allegro-refresh-${ts}`,
        email: `test-allegro-refresh-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = await prisma.collection.create({
      data: {
        slug: `col-allegro-refresh-${ts}`,
        name: `Collection allegro-refresh-${ts}`,
        baseCurrency: "PLN",
        ownerId: userId,
      },
    });
    collectionId = collection.id;
    await saveAllegroCredentials(userId, collectionId, {
      clientId: "test-client",
      clientSecret: "test-secret",
      sandbox: true,
      applicationName: null,
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  beforeEach(async () => {
    sent = [];
    signals = [];
    await store({ access: "access-0", refresh: "refresh-0", expiresInMs: -1000 });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function store(grant: { access: string; refresh: string; expiresInMs: number }) {
    await prisma.allegroConnection.update({
      where: { collectionId },
      data: {
        accessTokenSealed: sealSecret(grant.access),
        refreshTokenSealed: sealSecret(grant.refresh),
        expiresAt: new Date(Date.now() + grant.expiresInMs),
        needsReconnect: false,
        lastError: null,
      },
    });
  }

  async function stored() {
    const row = await prisma.allegroConnection.findUniqueOrThrow({ where: { collectionId } });
    return {
      access: openSecret(row.accessTokenSealed!),
      refresh: openSecret(row.refreshTokenSealed!),
      needsReconnect: row.needsReconnect,
      lastError: row.lastError,
    };
  }

  const token = (limits?: AllegroRefreshLimits) =>
    getAllegroAccessToken(userId, collectionId, limits);

  for (const callers of [2, 5]) {
    it(`${callers} callers at once make one refresh call and all get the new token`, async () => {
      answerWith(async (_refreshToken, call) => {
        // Long enough for every caller to have read the expired row and be waiting.
        await pause(300);
        return call === 1 ? granted(1) : refused();
      });

      const got = await Promise.all(Array.from({ length: callers }, () => token()));

      assert.deepEqual(sent, ["refresh-0"]);
      assert.deepEqual(
        got.map((one) => one.accessToken),
        Array.from({ length: callers }, () => "access-1")
      );
      assert.deepEqual(await stored(), {
        access: "access-1",
        refresh: "refresh-1",
        needsReconnect: false,
        lastError: null,
      });
    });
  }

  it("a token that is still valid waits for no lock", async () => {
    await store({ access: "access-valid", refresh: "refresh-0", expiresInMs: 3_600_000 });
    answerWith(async () => refused());

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "allegro_connection" WHERE "collectionId" = ${collectionId} FOR UPDATE`;
      assert.equal((await token()).accessToken, "access-valid");
    });
    assert.deepEqual(sent, []);
  });

  it("a real refusal marks the connection, and whoever waited does not ask again", async () => {
    answerWith(async () => {
      await pause(300);
      return refused();
    });

    const results = await Promise.allSettled([token(), token()]);

    for (const result of results) {
      assert.equal(result.status, "rejected");
      assert.ok(result.reason instanceof AllegroNotConnectedError);
      assert.match(result.reason.message, /already used/);
    }
    assert.deepEqual(sent, ["refresh-0"]);
    const row = await stored();
    assert.equal(row.needsReconnect, true);
    assert.equal(row.lastError, "The refresh token was already used.");
  });

  // A caller that hangs: its call outlives every limit, because this `fetch` ignores its signal. The
  // database ends its session, which is what a process that stopped or a machine that is gone comes
  // to as well.
  const HANGING: AllegroRefreshLimits = { callMs: 200, lockWaitMs: 5_000, marginMs: 200 };

  it("a caller that hangs loses the lock, and its late refusal leaves the renewed connection alone", async () => {
    const late = gate();
    answerWith(async (_refreshToken, call) => {
      if (call === 1) {
        await late.opened;
        return refused();
      }
      return granted(2);
    });

    const hung = token(HANGING);
    while (sent.length === 0) await pause(10);
    assert.equal((await token()).accessToken, "access-2", "the next caller is let through");

    late.open();
    assert.equal((await hung).accessToken, "access-2", "the hung one uses what was stored");
    assert.deepEqual(sent, ["refresh-0", "refresh-0"]);
    assert.deepEqual(await stored(), {
      access: "access-2",
      refresh: "refresh-2",
      needsReconnect: false,
      lastError: null,
    });
  });

  it("a new pair that arrives after the lock was lost is still stored", async () => {
    const late = gate();
    answerWith(async () => {
      await late.opened;
      return granted(3);
    });

    const hung = token(HANGING);
    while (sent.length === 0) await pause(10);
    // Granted only once the hung caller's session has ended.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "allegro_connection" WHERE "collectionId" = ${collectionId} FOR UPDATE`;
    });

    late.open();
    assert.equal((await hung).accessToken, "access-3");
    const row = await stored();
    assert.equal(row.refresh, "refresh-3");
    assert.equal(row.needsReconnect, false);
  });

  it("gives up waiting for a refresh that does not end, and marks nothing", async () => {
    answerWith(async () => granted(1));
    const held = gate();
    const locked = gate();
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "allegro_connection" WHERE "collectionId" = ${collectionId} FOR UPDATE`;
        locked.open();
        await held.opened;
      },
      { timeout: 10_000 }
    );
    await locked.opened;

    await assert.rejects(
      token({ callMs: 200, lockWaitMs: 200, marginMs: 200 }),
      (err) => err instanceof AllegroNotConnectedError && /still being renewed/.test(err.message)
    );
    held.open();
    await holder;

    assert.deepEqual(sent, []);
    assert.equal((await stored()).needsReconnect, false);
  });

  it("the call has a time limit, and running into it does not end the connection", async () => {
    answerWith(
      () =>
        new Promise((_resolve, reject) => {
          const signal = signals.at(-1);
          assert.ok(signal, "the refresh call carries a signal");
          signal.addEventListener("abort", () => reject(signal.reason));
        })
    );

    await assert.rejects(
      token({ callMs: 200, lockWaitMs: 1_000, marginMs: 1_000 }),
      (err) => err instanceof AllegroNotConnectedError && /did not answer/.test(err.message)
    );
    assert.deepEqual(await stored(), {
      access: "access-0",
      refresh: "refresh-0",
      needsReconnect: false,
      lastError: null,
    });
  });

  it("Allegro failing is not Allegro refusing: the next attempt goes through", async () => {
    answerWith(async (_refreshToken, call) =>
      call === 1 ? new Response("Service Unavailable", { status: 503 }) : granted(1)
    );

    await assert.rejects(token(), AllegroNotConnectedError);
    assert.equal((await stored()).needsReconnect, false);
    assert.equal((await token()).accessToken, "access-1");
  });
});
