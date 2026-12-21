import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// A key of this process's own, so the API key can be sealed. Before anything reads it.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { openSecret } from "../../src/lib/secret-box";
import {
  checkAiApiKey,
  getAiSuggestionStatus,
  removeAiApiKey,
  saveAiApiKey,
  updateAiSuggestionSettings,
} from "../../src/lib/ai-suggestions/settings";
import { openAiAccess, recordAiUsage } from "../../src/lib/ai-suggestions/access";

// Settings → AI suggestions (#3180; ADR-0089): the collector's own key, sealed and write-only, and
// the monthly limit checked before a call.
//
// Nothing here reaches the provider: `globalThis.fetch` is replaced for the calls that would, and
// answers the way the Messages API does.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";

const realFetch = globalThis.fetch;
let calls: { url: string; apiKey: string | null }[] = [];

function stubProvider(status: number, body: unknown): void {
  calls = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    // The SDK sends the key as a bearer token; older ones sent `x-api-key`. Either is the key.
    const apiKey = headers.get("x-api-key") ?? headers.get("authorization")?.replace(/^Bearer /, "") ?? null;
    calls.push({ url: String(input instanceof Request ? input.url : input), apiKey });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

const OK_MESSAGE = {
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 12, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
};

describe("AI suggestions settings (#3180)", () => {
  let userId: string;
  let collectionId: string;
  let otherUserId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-ai-settings-${ts}`;
    otherUserId = `test-user-ai-settings-other-${ts}`;
    for (const id of [userId, otherUserId]) {
      await prisma.user.create({
        data: {
          id,
          name: `Test ${id}`,
          email: `${id}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    const col = await prisma.collection.create({
      data: { slug: `col-ai-settings-${ts}`, name: `AI settings ${ts}`, baseCurrency: "PLN", ownerId: userId },
    });
    collectionId = col.id;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("is off, with no key and the owner's 5 USD limit, until a key is added", async () => {
    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.equal(status.enabled, false);
    assert.equal(status.hasKey, false);
    assert.equal(status.model, "claude-haiku-5-5");
    assert.equal(status.runWhen, "after_cut");
    assert.equal(status.monthlyLimitCents, 500);
    assert.deepEqual(await openAiAccess(collectionId, "suggest"), { ok: false, reason: "no_key" });
  });

  it("refuses to switch on without a key, and refuses another owner", async () => {
    await assert.rejects(updateAiSuggestionSettings(userId, collectionId, { enabled: true }), /API key first/);
    await assert.rejects(saveAiApiKey(otherUserId, collectionId, KEY), /Collection not found/);
    await assert.rejects(getAiSuggestionStatus(otherUserId, collectionId), /Collection not found/);
  });

  it("rejects what is plainly not a key", async () => {
    await assert.rejects(saveAiApiKey(userId, collectionId, "   "), /Paste the API key/);
    await assert.rejects(saveAiApiKey(userId, collectionId, "two words"), /does not look like an API key/);
  });

  it("seals the key, switches suggestions on, and never returns it", async () => {
    await saveAiApiKey(userId, collectionId, `  ${KEY}  `);
    const row = await prisma.aiSuggestionSettings.findUniqueOrThrow({ where: { collectionId } });
    assert.ok(row.apiKeySealed);
    assert.notEqual(row.apiKeySealed, KEY, "the stored value is not the key");
    assert.ok(!row.apiKeySealed.includes(KEY));
    assert.equal(openSecret(row.apiKeySealed), KEY, "it opens back to the key, trimmed");

    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.equal(status.hasKey, true);
    assert.equal(status.enabled, true, "a first key switches suggestions on");
    assert.ok(status.keyAddedAt);
    assert.ok(!JSON.stringify(status).includes(KEY), "the status never carries the key");
    assert.ok(!JSON.stringify(status).includes("sk-ant"), "not even a part of it");
  });

  it("checks the key with a tiny request, records it in the ledger and notes it worked", async () => {
    stubProvider(200, OK_MESSAGE);
    const result = await checkAiApiKey(userId, collectionId);
    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/v1\/messages/);
    assert.equal(calls[0].apiKey, KEY, "the request carries the opened key");

    const usage = await prisma.aiUsage.findMany({ where: { collectionId } });
    assert.equal(usage.length, 1);
    assert.equal(usage[0].purpose, "check");
    assert.equal(usage[0].inputTokens, 12);
    assert.equal(usage[0].costMicroUsd, 3, "12 × 0.10 + 2 × 0.50 micro-dollars, rounded up");
    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.ok(status.keyWorkedAt);
    assert.equal(status.thisMonth.tiles, 0, "a check is not a tile");
    assert.equal(status.thisMonth.spentMicroUsd, 3);
  });

  it("latches a refused key, which stops suggestions until a check works", async () => {
    stubProvider(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
    const result = await checkAiApiKey(userId, collectionId);
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.kind, "refused");
    assert.equal((await getAiSuggestionStatus(userId, collectionId)).keyProblem, "refused");
    assert.deepEqual(await openAiAccess(collectionId, "suggest"), { ok: false, reason: "refused" });

    stubProvider(200, OK_MESSAGE);
    assert.deepEqual(await checkAiApiKey(userId, collectionId), { ok: true });
    assert.equal((await getAiSuggestionStatus(userId, collectionId)).keyProblem, null);
  });

  it("latches an account with no credit as billing", async () => {
    stubProvider(402, { type: "error", error: { type: "billing_error", message: "credit balance too low" } });
    const result = await checkAiApiKey(userId, collectionId);
    assert.equal(result.ok === false && result.kind, "billing");
    assert.equal((await getAiSuggestionStatus(userId, collectionId)).keyProblem, "billing");
  });

  it("a new key clears what was known about the old one and keeps the switch", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { enabled: false });
    await saveAiApiKey(userId, collectionId, `${KEY}-replaced`);
    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.equal(status.keyProblem, null);
    assert.equal(status.keyWorkedAt, null);
    assert.equal(status.enabled, false, "replacing a key does not switch suggestions on");
    assert.deepEqual(await openAiAccess(collectionId, "suggest"), { ok: false, reason: "off" });
    await updateAiSuggestionSettings(userId, collectionId, { enabled: true });
  });

  it("validates the model, when tiles are read, and the limit", async () => {
    await assert.rejects(updateAiSuggestionSettings(userId, collectionId, { model: "gpt" }), /offered models/);
    await assert.rejects(updateAiSuggestionSettings(userId, collectionId, { runWhen: "nightly" }), /when tiles/);
    await assert.rejects(updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: -1 }), /0 or more/);
    await updateAiSuggestionSettings(userId, collectionId, {
      model: "claude-sonnet-5-6",
      runWhen: "on_demand",
      monthlyLimitCents: 1250,
    });
    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.equal(status.model, "claude-sonnet-5-6");
    assert.equal(status.runWhen, "on_demand");
    assert.equal(status.monthlyLimitCents, 1250);
  });

  it("reads a saved Sonnet 5.5 as Sonnet 5.6, without rewriting the row (#3439)", async () => {
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { model: "claude-sonnet-5-5" } });
    assert.equal((await getAiSuggestionStatus(userId, collectionId)).model, "claude-sonnet-5-6");
    const access = await openAiAccess(collectionId, "check");
    assert.equal(access.ok && access.model, "claude-sonnet-5-6");
    const row = () => prisma.aiSuggestionSettings.findUniqueOrThrow({ where: { collectionId } });
    assert.equal((await row()).model, "claude-sonnet-5-5");
    // A page opened before the change still posts the old id.
    await updateAiSuggestionSettings(userId, collectionId, { model: "claude-sonnet-5-5" });
    assert.equal((await row()).model, "claude-sonnet-5-6");
  });

  it("blocks a suggestion once the month's spend reaches the limit, and only this month's counts", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    await updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: 100 }); // 1.00 USD
    const now = new Date("2026-12-20T12:00:00Z");

    // Last month's spend, however large, is not this month's.
    await prisma.aiUsage.create({
      data: {
        collectionId,
        purpose: "suggest",
        model: "claude-haiku-5-5",
        inputTokens: 0,
        outputTokens: 0,
        costMicroUsd: 5_000_000,
        createdAt: new Date("2026-11-30T23:59:59Z"),
      },
    });
    const under = await openAiAccess(collectionId, "suggest", now);
    assert.equal(under.ok, true);

    await prisma.aiUsage.create({
      data: {
        collectionId,
        purpose: "suggest",
        model: "claude-haiku-5-5",
        inputTokens: 0,
        outputTokens: 0,
        costMicroUsd: 1_000_000,
        createdAt: new Date("2026-12-01T00:00:00Z"),
      },
    });
    assert.deepEqual(await openAiAccess(collectionId, "suggest", now), { ok: false, reason: "limit" });
    assert.equal((await openAiAccess(collectionId, "check", now)).ok, true, "a check still works at the limit");

    const status = await getAiSuggestionStatus(userId, collectionId, now);
    assert.equal(status.thisMonth.month, "2026-12");
    assert.equal(status.thisMonth.tiles, 1);
    assert.equal(status.thisMonth.spentMicroUsd, 1_000_000);
    assert.deepEqual(status.earlierMonths, [
      {
        month: "2026-11",
        tiles: 1,
        spentMicroUsd: 5_000_000,
        identified: 0,
        firstRight: 0,
        onList: 0,
        typicalReadMs: null,
        escalations: 0,
        escalationMicroUsd: 0,
        byModel: [],
        conditionTiles: 0,
        conditionMicroUsd: 0,
        conditionChanged: 0,
        conditionKept: 0,
      },
    ]);
  });

  it("says how long a tile read typically takes: the month's median, reads without a time left out (#3191)", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    const now = new Date("2026-12-20T12:00:00Z");
    const read = (durationMs: number | null, purpose = "suggest") =>
      prisma.aiUsage.create({
        data: {
          collectionId,
          purpose,
          model: "claude-haiku-5-5",
          inputTokens: 0,
          outputTokens: 0,
          costMicroUsd: 1,
          turns: durationMs === null ? null : 3,
          durationMs,
          createdAt: new Date("2026-12-10T10:00:00Z"),
        },
      });
    assert.equal((await getAiSuggestionStatus(userId, collectionId, now)).thisMonth.typicalReadMs, null);
    await read(9_000);
    await read(4_000);
    await read(6_500);
    await read(null); // a read made before times were kept
    await read(60_000, "check"); // a key check is not a read
    const status = await getAiSuggestionStatus(userId, collectionId, now);
    assert.equal(status.thisMonth.tiles, 4);
    assert.equal(status.thisMonth.typicalReadMs, 6_500);
  });

  it("counts second reads by Sonnet and splits the hit rate by the model that answered (#3272)", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    const now = new Date("2026-12-20T12:00:00Z");
    const row = (purpose: string, model: string, costMicroUsd: number, outcome: string | null) =>
      prisma.aiUsage.create({
        data: {
          collectionId,
          purpose,
          model,
          inputTokens: 0,
          outputTokens: 0,
          costMicroUsd,
          outcome,
          createdAt: new Date("2026-12-10T10:00:00Z"),
        },
      });
    await row("suggest", "claude-haiku-5-5", 300, "first");
    await row("suggest", "claude-haiku-5-5", 300, "missed");
    await row("suggest", "claude-haiku-5-5", 300, null); // the read Sonnet's replaced
    await row("escalate", "claude-sonnet-5-6", 25_000, "listed");
    const status = await getAiSuggestionStatus(userId, collectionId, now);
    assert.equal(status.escalateWhenUnsure, true);
    assert.equal(status.thisMonth.tiles, 3, "a second read is not another tile");
    assert.equal(status.thisMonth.escalations, 1);
    assert.equal(status.thisMonth.escalationMicroUsd, 25_000);
    assert.equal(status.thisMonth.spentMicroUsd, 25_900);
    assert.equal(status.thisMonth.identified, 3);
    assert.deepEqual(status.thisMonth.byModel, [
      { model: "claude-haiku-5-5", identified: 2, firstRight: 1, onList: 1 },
      { model: "claude-sonnet-5-6", identified: 1, firstRight: 0, onList: 1 },
    ]);
    await updateAiSuggestionSettings(userId, collectionId, { escalateWhenUnsure: false });
    assert.equal((await getAiSuggestionStatus(userId, collectionId, now)).escalateWhenUnsure, false);
    await updateAiSuggestionSettings(userId, collectionId, { escalateWhenUnsure: true });
  });

  it("writes a tile read to the ledger at the model's price", async () => {
    const cost = await recordAiUsage(collectionId, {
      purpose: "suggest",
      model: "claude-haiku-5-5",
      usage: { inputTokens: 5000, outputTokens: 400, cacheReadTokens: 3000, cacheWriteTokens: 0 },
    });
    assert.equal(cost, 500 + 200 + 30);
  });

  it("keeps a tile read's requests and its time on the ledger (#3191)", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    await recordAiUsage(collectionId, {
      purpose: "suggest",
      model: "claude-haiku-5-5",
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      turns: 3,
      durationMs: 5_400,
    });
    await recordAiUsage(collectionId, {
      purpose: "check",
      model: "claude-haiku-5-5",
      usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    const rows = await prisma.aiUsage.findMany({
      where: { collectionId },
      select: { purpose: true, turns: true, durationMs: true },
      orderBy: { purpose: "desc" },
    });
    assert.deepEqual(rows, [
      { purpose: "suggest", turns: 3, durationMs: 5_400 },
      { purpose: "check", turns: null, durationMs: null },
    ]);
  });

  it("Remove forgets the key, switches off and keeps the ledger", async () => {
    const before = await prisma.aiUsage.count({ where: { collectionId } });
    await removeAiApiKey(userId, collectionId);
    const row = await prisma.aiSuggestionSettings.findUniqueOrThrow({ where: { collectionId } });
    assert.equal(row.apiKeySealed, null);
    assert.equal(row.enabled, false);
    assert.equal(await prisma.aiUsage.count({ where: { collectionId } }), before, "money spent stays spent");
    assert.deepEqual(await openAiAccess(collectionId, "check"), { ok: false, reason: "no_key" });
  });
});
