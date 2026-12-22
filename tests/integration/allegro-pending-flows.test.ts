import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

// A key of this process's own, so secrets can be sealed; the address the redirect URI is built from.
// Both before anything reads them, and both go to the processes this file starts.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

import { prisma } from "../../src/lib/db";
import {
  completeAllegroCodeFlow,
  disconnectAllegro,
  peekAllegroCodeFlow,
  pollAllegroDeviceFlow,
  saveAllegroCredentials,
  startAllegroCodeFlow,
  startAllegroDeviceFlow,
  type AllegroDevicePrompt,
} from "../../src/lib/allegro-connection";
import { deleteExpiredAllegroFlows } from "../../src/lib/allegro-pending-flows";
import { openSecret } from "../../src/lib/secret-box";
import { inAnotherProcess } from "./fixtures/in-another-process";

// Connections to Allegro being made, kept in the database (#3451; ADR-0094 §9): begun in one process
// they are finished in another, once, by the session that began them, within ten minutes, and no
// device code or `state` can be read from the tables. What another session may do with a sign-in is
// `allegro-code-flow-session.test.ts`.
//
// Nothing reaches Allegro: `globalThis.fetch` is replaced and answers for it.

const realFetch = globalThis.fetch;

/** What Allegro's token endpoint was sent. */
let sent: Record<string, string>[] = [];

type TokenAnswer = "pending" | "slow_down" | "denied" | "broken" | "granted";

const OAUTH_ERRORS = { pending: "authorization_pending", slow_down: "slow_down", denied: "access_denied" } as const;

function allegroAnswers(answer: TokenAnswer, meanwhile?: () => Promise<unknown>): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (/\/auth\/oauth\/device/.test(url)) {
      return Response.json({
        device_code: "device-code-here",
        user_code: "ABC123XYZ",
        verification_uri: "https://allegro.pl.allegrosandbox.pl/skojarz-aplikacje",
        expires_in: 3600,
        interval: 5,
      });
    }
    if (/\/auth\/oauth\/token$/.test(url)) {
      sent.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
      await meanwhile?.();
      if (answer === "broken") return Response.json({ error: "server_error" }, { status: 500 });
      if (answer === "granted") {
        return Response.json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 });
      }
      return Response.json({ error: OAUTH_ERRORS[answer] }, { status: 400 });
    }
    if (/\/me$/.test(url)) return Response.json({ id: "42", login: "philatelist" });
    return assert.fail(`unexpected call to ${url}`);
  }) as typeof fetch;
}

describe("Allegro connections being made (#3451)", () => {
  const stamp = `${Date.now()}-${process.pid}`;
  const userId = `test-user-allegro-pending-${stamp}`;
  let collectionId: string;

  const saveCredentials = () =>
    saveAllegroCredentials(userId, collectionId, {
      clientId: "test-client",
      clientSecret: "test-secret",
      sandbox: true,
      applicationName: null,
    });

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: "Allegro pending",
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = await prisma.collection.create({
      data: { slug: `allegro-pending-${stamp}`, name: "Allegro pending", baseCurrency: "PLN", ownerId: userId },
    });
    collectionId = collection.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  beforeEach(async () => {
    sent = [];
    await prisma.allegroConnection.deleteMany({ where: { collectionId } });
    await prisma.allegroCodeFlow.deleteMany({ where: { collectionId } });
    await saveCredentials();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const poll = () => pollAllegroDeviceFlow(userId, collectionId);
  const deviceRow = () => prisma.allegroDeviceFlow.findUnique({ where: { collectionId } });
  const codeRows = () => prisma.allegroCodeFlow.findMany({ where: { collectionId } });
  const connection = () => prisma.allegroConnection.findUniqueOrThrow({ where: { collectionId } });

  // Both a second ago and not now: these columns keep milliseconds, so `now()` may be rounded into the future.
  /** Allegro's interval has passed. */
  const intervalPassed = () =>
    prisma.$executeRaw`UPDATE "allegro_device_flow" SET "nextPollAt" = now() - interval '1 second' WHERE "collectionId" = ${collectionId}`;
  /** Ten minutes have passed. */
  async function timeIsUp() {
    await prisma.$executeRaw`UPDATE "allegro_device_flow" SET "expiresAt" = now() - interval '1 second' WHERE "collectionId" = ${collectionId}`;
    await prisma.$executeRaw`UPDATE "allegro_code_flow" SET "expiresAt" = now() - interval '1 second' WHERE "collectionId" = ${collectionId}`;
  }

  const secondsLeft = async (table: "device" | "code") => {
    const [{ seconds }] =
      table === "device"
        ? await prisma.$queryRaw<{ seconds: number }[]>`
            SELECT EXTRACT(EPOCH FROM "expiresAt" - now())::double precision AS "seconds"
            FROM "allegro_device_flow" WHERE "collectionId" = ${collectionId}`
        : await prisma.$queryRaw<{ seconds: number }[]>`
            SELECT EXTRACT(EPOCH FROM "expiresAt" - now())::double precision AS "seconds"
            FROM "allegro_code_flow" WHERE "collectionId" = ${collectionId}`;
    return seconds;
  };

  async function startDevice(): Promise<AllegroDevicePrompt> {
    const prompt = await startAllegroDeviceFlow(userId, collectionId);
    await intervalPassed();
    return prompt;
  }

  async function startCode(sessionId: string): Promise<string> {
    const state = new URL(await startAllegroCodeFlow(userId, collectionId, sessionId)).searchParams.get("state");
    assert.ok(state);
    return state;
  }

  describe("by device code", () => {
    it("begun in one process is finished in another", async () => {
      const prompt = await inAnotherProcess<AllegroDevicePrompt>({
        do: "device-flow",
        ownerId: userId,
        collectionId,
        deviceCode: "begun-elsewhere",
      });
      assert.equal(prompt.userCode, "ABC123XYZ");
      await intervalPassed();

      allegroAnswers("pending");
      assert.deepEqual(await poll(), { status: "waiting", retryInSeconds: 1 });
      await intervalPassed();
      allegroAnswers("granted");
      assert.deepEqual(await poll(), { status: "connected", accountLogin: "philatelist" });

      const grant = "urn:ietf:params:oauth:grant-type:device_code";
      assert.deepEqual(sent, [
        { grant_type: grant, device_code: "begun-elsewhere" },
        { grant_type: grant, device_code: "begun-elsewhere" },
      ]);
      assert.equal(openSecret((await connection()).accessTokenSealed!), "access-1");
      assert.equal(await deviceRow(), null, "finished, it is deleted");
      assert.deepEqual(await poll(), {
        status: "failed",
        message: "This connection attempt is no longer running. Start again.",
      });
    });

    it("keeps the code sealed, for ten minutes, and says that on the screen", async () => {
      allegroAnswers("pending");
      const prompt = await startDevice();
      // Allegro said an hour.
      assert.equal(prompt.expiresInSeconds, 600);
      const left = await secondsLeft("device");
      assert.ok(left > 590 && left <= 600, String(left));
      const row = (await deviceRow())!;
      assert.doesNotMatch(JSON.stringify(row), /device-code-here/);
      assert.equal(openSecret(row.deviceCodeSealed), "device-code-here");
    });

    it("asks Allegro once in its interval, whoever asks", async () => {
      allegroAnswers("pending");
      await startDevice();
      const answers = await Promise.all([poll(), poll(), poll()]);
      assert.equal(sent.length, 1);
      for (const answer of answers) assert.deepEqual(answer, { status: "waiting", retryInSeconds: 5 });
    });

    it("waits longer each time Allegro asks for it", async () => {
      allegroAnswers("slow_down");
      await startDevice();
      assert.deepEqual(await poll(), { status: "waiting", retryInSeconds: 10 });
      const early = await poll();
      assert.ok(early.status === "waiting" && early.retryInSeconds > 5);
      assert.equal(sent.length, 1);
      await intervalPassed();
      assert.deepEqual(await poll(), { status: "waiting", retryInSeconds: 15 });
    });

    for (const answer of ["denied", "broken"] as const) {
      it(`is deleted when Allegro's answer is ${answer}`, async () => {
        allegroAnswers(answer);
        await startDevice();
        assert.equal((await poll()).status, "failed");
        assert.equal(await deviceRow(), null);
        assert.equal((await connection()).accessTokenSealed, null);
      });
    }

    it("is refused and deleted once its time is up, without asking Allegro", async () => {
      allegroAnswers("granted");
      await startDevice();
      await timeIsUp();
      assert.deepEqual(await poll(), {
        status: "failed",
        message: "The code expired before it was confirmed. Start again.",
      });
      assert.equal(sent.length, 0);
      assert.equal(await deviceRow(), null);
    });

    it("is its owner's alone", async () => {
      allegroAnswers("granted");
      await startDevice();
      await assert.rejects(pollAllegroDeviceFlow("someone-else", collectionId));
      assert.equal(sent.length, 0);
      assert.ok(await deviceRow());
    });

    it("ends with a new attempt, a disconnect or another application, and stores no grant that comes after", async () => {
      allegroAnswers("pending");
      await startDevice();
      await disconnectAllegro(userId, collectionId);
      assert.equal(await deviceRow(), null);
      await saveCredentials();
      await startDevice();
      await saveCredentials();
      assert.equal(await deviceRow(), null);

      // Begun again while Allegro was answering the first attempt.
      await startDevice();
      allegroAnswers("granted", async () => {
        allegroAnswers("pending");
        await startDevice();
      });
      assert.equal((await poll()).status, "failed");
      assert.equal((await connection()).accessTokenSealed, null);
      assert.ok(await deviceRow(), "the new attempt goes on");
      assert.deepEqual(await poll(), { status: "waiting", retryInSeconds: 5 });
    });
  });

  describe("by signing in", () => {
    it("begun in one process is finished in another, once", async () => {
      const url = await inAnotherProcess<string>({
        do: "code-flow",
        ownerId: userId,
        collectionId,
        sessionId: "session-a",
      });
      const state = new URL(url).searchParams.get("state")!;
      assert.deepEqual(await peekAllegroCodeFlow(state, "session-a"), { collectionId });

      allegroAnswers("granted");
      const answers = await Promise.allSettled([
        completeAllegroCodeFlow(state, "the-code", "session-a"),
        completeAllegroCodeFlow(state, "the-code", "session-a"),
      ]);
      const done = answers.filter((a) => a.status === "fulfilled");
      assert.deepEqual(
        done.map((a) => a.value),
        [{ collectionId }]
      );
      const refused = answers.find((a) => a.status === "rejected");
      assert.match(String(refused?.reason), /no longer valid/);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].code, "the-code");
      assert.equal(openSecret((await connection()).accessTokenSealed!), "access-1");
      assert.deepEqual(await codeRows(), [], "used, it is deleted");
    });

    it("keeps no `state` that could be used, for ten minutes", async () => {
      const state = await startCode("session-a");
      const [row] = await codeRows();
      assert.equal(row.stateHash, createHash("sha256").update(state).digest("hex"));
      assert.ok(!JSON.stringify(row).includes(state));
      const left = await secondsLeft("code");
      assert.ok(left > 590 && left <= 600, String(left));
    });

    it("is refused in another session, and stays for its own", async () => {
      allegroAnswers("granted");
      const state = await startCode("session-a");
      await assert.rejects(completeAllegroCodeFlow(state, "the-code", "session-b"), /no longer valid/);
      assert.equal(sent.length, 0);
      await completeAllegroCodeFlow(state, "the-code", "session-a");
      assert.equal(sent.length, 1);
    });

    it("is refused once its time is up", async () => {
      allegroAnswers("granted");
      const state = await startCode("session-a");
      await timeIsUp();
      assert.equal(await peekAllegroCodeFlow(state, "session-a"), null);
      await assert.rejects(completeAllegroCodeFlow(state, "the-code", "session-a"), /no longer valid/);
      assert.equal(sent.length, 0);
    });
  });

  it("leaves nothing of an attempt nobody came back to", async () => {
    allegroAnswers("pending");
    await startDevice();
    await startCode("session-a");
    await deleteExpiredAllegroFlows();
    assert.ok(await deviceRow(), "still running");
    assert.equal((await codeRows()).length, 1);
    await timeIsUp();
    assert.ok((await deleteExpiredAllegroFlows()) >= 2);
    assert.equal(await deviceRow(), null);
    assert.deepEqual(await codeRows(), []);
  });
});
