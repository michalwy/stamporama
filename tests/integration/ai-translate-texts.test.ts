import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { saveAiApiKey, updateAiSuggestionSettings } from "../../src/lib/ai-suggestions/settings";
import { aiActionsAvailable } from "../../src/lib/ai-suggestions/structured-call";
import { suggestTranslations } from "../../src/lib/ai-suggestions/translate-texts";

// Suggesting missing translations (#3268; ADR-0089 §9): one structured request with the texts, their
// kind and the languages; the answer comes back for the fields, and nothing is written to any
// translation. Nothing reaches the provider: `globalThis.fetch` answers.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
let sent: Record<string, unknown>[] = [];

function stubProvider(content: unknown[], stopReason = "end_turn"): void {
  sent = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        usage: { input_tokens: 400, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } }
    );
  }) as typeof fetch;
}

describe("Suggesting missing translations (#3268)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let colorId: string;

  before(async () => {
    userId = `test-user-ai-translate-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-ai-translate-${ts}`, name: "AI translate", baseCurrency: "EUR", ownerId: userId, defaultLanguage: "pl" },
      })
    ).id;
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    colorId = (await prisma.stampColor.create({ data: { collectionId, name: "czerwony", sortOrder: 0 } })).id;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("offers nothing and sends nothing without a key", async () => {
    assert.equal(await aiActionsAvailable(collectionId), false);
    stubProvider([]);
    const result = await suggestTranslations(userId, collectionId, [{ id: "c", kind: "color:name", text: "czerwony", languages: ["de"] }]);
    assert.deepEqual(result, { ok: false, message: "Add an API key in Settings → AI suggestions first." });
    assert.equal(sent.length, 0);
  });

  it("suggests a translation for the field, writes no translation, and books the call", async () => {
    stubProvider([{ type: "text", text: "ok" }]);
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    assert.equal(await aiActionsAvailable(collectionId), true);

    stubProvider([
      {
        type: "text",
        text: JSON.stringify({
          translations: [
            { id: "c", language: "de", text: "rot" },
            { id: "c", language: "en", text: "red" },
            { id: "x", language: "de", text: "invented" },
          ],
        }),
      },
    ]);
    const result = await suggestTranslations(userId, collectionId, [
      { id: "c", kind: "color:name", text: "czerwony", languages: ["de", "en"] },
    ]);
    // English is not one of the collection's languages, so it was neither asked nor kept.
    assert.deepEqual(result, { ok: true, translations: [{ id: "c", language: "de", text: "rot" }] });

    assert.equal(sent.length, 1);
    const body = sent[0] as {
      model: string;
      output_config: { format: { type: string } };
      messages: { content: { text: string }[] }[];
    };
    assert.equal(body.model, "claude-haiku-5-5");
    assert.equal(body.output_config.format.type, "json_schema");
    const text = body.messages[0].content[0].text;
    assert.match(text, /"czerwony"/);
    assert.match(text, /into German \(de\):/);
    assert.doesNotMatch(text, /English/);

    // Nothing written: the collector's save writes it.
    assert.equal(await prisma.stampColorTranslation.count({ where: { stampColorId: colorId } }), 0);
    const usage = await prisma.aiUsage.findMany({ where: { collectionId } });
    assert.deepEqual(
      usage.map((u) => [u.purpose, u.model, u.costMicroUsd]),
      [["translate", "claude-haiku-5-5", 70]]
    );
  });

  it("reads the last text block, and never an answer that did not match its schema (#3439)", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    const ask = () => suggestTranslations(userId, collectionId, [{ id: "c", kind: "color:name", text: "czerwony", languages: ["de"] }]);
    const answer = { type: "text", text: JSON.stringify({ translations: [{ id: "c", language: "de", text: "rot" }] }) };

    stubProvider([{ type: "text", text: '{"translations": [' }, answer]);
    assert.deepEqual(await ask(), { ok: true, translations: [{ id: "c", language: "de", text: "rot" }] });

    stubProvider([answer], "schema_enforcement_failed");
    assert.deepEqual(await ask(), { ok: false, message: "The model's answer could not be read." });
    assert.equal(await prisma.aiUsage.count({ where: { collectionId } }), 2, "both calls were billed");
  });

  it("says why when suggestions are off or the limit is reached", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { enabled: false });
    assert.equal(await aiActionsAvailable(collectionId), false);
    stubProvider([]);
    let result = await suggestTranslations(userId, collectionId, [{ id: "c", kind: "color:name", text: "czerwony", languages: ["de"] }]);
    assert.equal(result.ok, false);
    await updateAiSuggestionSettings(userId, collectionId, { enabled: true, monthlyLimitCents: 0 });
    result = await suggestTranslations(userId, collectionId, [{ id: "c", kind: "color:name", text: "czerwony", languages: ["de"] }]);
    assert.deepEqual(result, { ok: false, message: "This month's AI limit is reached." });
    assert.equal(sent.length, 0);
    await updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: 500 });
  });

  it("refuses someone else's collection", async () => {
    await assert.rejects(suggestTranslations("nobody", collectionId, []), /not found/);
  });
});
