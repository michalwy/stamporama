import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// A key of this process's own, so the sealed client secret can be written; the address the redirect
// URI is built from. Both before anything reads them.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

import { prisma } from "../../src/lib/db";
import {
  abandonAllegroCodeFlow,
  completeAllegroCodeFlow,
  peekAllegroCodeFlow,
  saveAllegroCredentials,
  startAllegroCodeFlow,
} from "../../src/lib/allegro-connection";

// The Allegro authorization code flow's `state` is bound to the browser session that started it
// (#2745): in any other session, or in none, it reads as a state that was never minted — it cannot
// be completed, peeked at or cancelled there, and it stays live for the browser it belongs to.
//
// Nothing here reaches Allegro: the one call that would (the code exchange) is only ever made for
// the right session, and this file never makes it.

describe("Allegro code flow bound to its session (#2745)", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-allegro-flow-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User allegro-flow-${ts}`,
        email: `test-allegro-flow-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-allegro-flow-${ts}`,
        name: `Collection allegro-flow-${ts}`,
        baseCurrency: "PLN",
        ownerId: userId,
      },
    });
    collectionId = col.id;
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

  async function start(sessionId: string): Promise<string> {
    const url = new URL(await startAllegroCodeFlow(userId, collectionId, sessionId));
    const state = url.searchParams.get("state");
    assert.ok(state, "the authorization URL carries a state");
    return state;
  }

  it("is visible to the session that started it", async () => {
    const state = await start("session-a");
    assert.deepEqual(await peekAllegroCodeFlow(state, "session-a"), { collectionId });
    await abandonAllegroCodeFlow(state, "session-a");
    assert.equal(await peekAllegroCodeFlow(state, "session-a"), null, "abandoning spends it");
  });

  it("reads as unknown in another session, or with none", async () => {
    const state = await start("session-a");
    assert.equal(await peekAllegroCodeFlow(state, "session-b"), null);
    assert.equal(await peekAllegroCodeFlow(state, null), null);
  });

  it("cannot be completed from another session, and stays live for its own", async () => {
    const state = await start("session-a");
    await assert.rejects(completeAllegroCodeFlow(state, "some-code", "session-b"), /no longer valid/);
    await assert.rejects(completeAllegroCodeFlow(state, "some-code", null), /no longer valid/);
    assert.deepEqual(await peekAllegroCodeFlow(state, "session-a"), { collectionId });
  });

  it("cannot be cancelled from another session", async () => {
    const state = await start("session-a");
    await abandonAllegroCodeFlow(state, "session-b");
    await abandonAllegroCodeFlow(state, null);
    assert.deepEqual(await peekAllegroCodeFlow(state, "session-a"), { collectionId });
  });
});
