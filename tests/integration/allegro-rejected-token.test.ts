import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// A key of this process's own, before anything reads it: the tokens below are stored sealed.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import {
  AllegroNotConnectedError,
  saveAllegroCredentials,
  testAllegroConnection,
} from "../../src/lib/allegro-connection";
import { activateAllegroDraft } from "../../src/lib/allegro-publish";
import { runAllegroEventPoll, runAllegroSync } from "../../src/lib/allegro-sync";
import { createOffer } from "../../src/lib/offers/create";
import { ALLEGRO_PLATFORM_MODULE } from "../../src/lib/platform-modules";
import { openSecret, sealSecret } from "../../src/lib/secret-box";

// A 401 on an ordinary call marks the connection only while the access token it was given for is
// still the current one (#3492). Every caller that can mark it is taken through the same three cases.
//
// Nothing here reaches Allegro: `globalThis.fetch` is replaced, and refuses every call it is sent.

const realFetch = globalThis.fetch;

describe("a 401 for an Allegro access token (#3492)", () => {
  let userId: string;
  let collectionId: string;
  let draftId: string;
  /** The access tokens the calls carried. */
  let used: string[] = [];

  before(async () => {
    const ts = Date.now();
    userId = `test-user-allegro-401-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User allegro-401-${ts}`,
        email: `test-allegro-401-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = await prisma.collection.create({
      data: {
        slug: `col-allegro-401-${ts}`,
        name: `Collection allegro-401-${ts}`,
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

    const platform = await prisma.platform.create({
      data: {
        collectionId,
        name: "Allegro",
        platformCurrency: "PLN",
        platformModule: ALLEGRO_PLATFORM_MODULE,
      },
    });
    draftId = await createOffer(userId, collectionId, {
      platformId: platform.id,
      url: null,
      price: "10.00",
      currency: "PLN",
      listingDate: null,
    });
    await prisma.offer.update({
      where: { id: draftId },
      data: { allegroOfferId: "123", allegroPublishStatus: "INACTIVE" },
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  beforeEach(async () => {
    used = [];
    await store("access-0", 3_600_000);
    // An event poll follows a stream only from a cursor, and this gives it both.
    const cursors = { orderCursor: "1", offerEventCursor: "1", running: false };
    await prisma.allegroSyncState.upsert({
      where: { collectionId },
      create: { collectionId, ...cursors },
      update: cursors,
    });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function store(access: string, expiresInMs: number): Promise<void> {
    await prisma.allegroConnection.update({
      where: { collectionId },
      data: {
        accessTokenSealed: sealSecret(access),
        refreshTokenSealed: sealSecret(`refresh-of-${access}`),
        expiresAt: new Date(Date.now() + expiresInMs),
        needsReconnect: false,
        lastError: null,
      },
    });
  }

  /** Every call is refused, after `meanwhile` has happened to the connection. */
  function refuseAfter(meanwhile: () => Promise<void>): void {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get("Authorization") ?? "";
      used.push(authorization.replace("Bearer ", ""));
      if (used.length === 1) await meanwhile();
      return Response.json(
        { errors: [{ code: "invalid_token", message: "The access token is not valid." }] },
        { status: 401 }
      );
    }) as typeof fetch;
  }

  const callers: { name: string; call: () => Promise<void> }[] = [
    {
      name: "the sync",
      call: async () => {
        assert.equal((await runAllegroSync(userId, collectionId)).status, "failed");
      },
    },
    {
      name: "the event poll",
      call: async () => {
        assert.equal((await runAllegroEventPoll(userId, collectionId)).status, "failed");
      },
    },
    {
      name: "Test connection",
      call: () =>
        assert.rejects(testAllegroConnection(userId, collectionId), AllegroNotConnectedError),
    },
    {
      name: "activating a draft",
      call: () => assert.rejects(activateAllegroDraft(userId, collectionId, draftId)),
    },
  ];

  const cases: { name: string; meanwhile: () => Promise<void>; access: string; marks: boolean }[] =
    [
      {
        name: "leaves the connection alone when the token has been replaced",
        meanwhile: () => store("access-1", 3_600_000),
        access: "access-1",
        marks: false,
      },
      {
        name: "leaves the connection alone when the token has expired",
        meanwhile: () => store("access-0", -1_000),
        access: "access-0",
        marks: false,
      },
      {
        name: "marks the connection when the token is the current one",
        meanwhile: async () => {},
        access: "access-0",
        marks: true,
      },
    ];

  for (const caller of callers) {
    describe(caller.name, () => {
      for (const one of cases) {
        it(one.name, async () => {
          refuseAfter(one.meanwhile);
          await caller.call();

          assert.equal(used[0], "access-0", "the call went out with the first token");
          const row = await prisma.allegroConnection.findUniqueOrThrow({ where: { collectionId } });
          assert.equal(openSecret(row.accessTokenSealed!), one.access);
          assert.equal(row.needsReconnect, one.marks);
          assert.equal(row.lastError !== null, one.marks);
        });
      }
    });
  }
});
