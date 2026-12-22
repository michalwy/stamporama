import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "./owner-db";
import { createConversationEntries } from "../../src/lib/conversation-log";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { draftBuyerReply, translateBuyerMessage } from "../../src/lib/ai-suggestions/buyer-message";

// A buyer's message translated and a reply drafted (#3269; ADR-0089 §10; the owner, 2026-12-15):
// the request carries the messages' words and nothing of the contact or the sale — no name, full
// name, e-mail, phone, username or Colnect id. Nothing is stored. `globalThis.fetch` answers.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
let sent: string[] = [];

function stubProvider(answer: unknown): void {
  sent = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(String(init?.body ?? ""));
    return new Response(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 300, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } }
    );
  }) as typeof fetch;
}

const PRIVATE = {
  name: "stampfan_hans77",
  fullName: "Hans Gruber-Meier",
  email: "hans.gruber@example.de",
  phone: "+49 170 5550123",
  colnectUserId: "8812345",
  notes: "Lives at Hauptstraße 12, 10115 Berlin",
};

describe("Translating a buyer's message and drafting a reply (#3269)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let contactId: string;
  let buyerEntryId: string;
  let sellerEntryId: string;

  before(async () => {
    userId = `test-user-ai-buyer-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-ai-buyer-${ts}`, name: "AI buyer", baseCurrency: "EUR", ownerId: userId, defaultLanguage: "pl" },
      })
    ).id;
    contactId = (await prisma.contact.create({ data: { collectionId, ...PRIVATE, language: "de", buyer: true } })).id;
    const at = (min: number) => new Date(Date.UTC(2026, 11, 10, 10, min));
    const base = { channel: "email" as const, url: "https://mail.example.com/thread/abc", saleId: null };
    [, , sellerEntryId, buyerEntryId] = await createConversationEntries(
      userId,
      collectionId,
      contactId,
      [
        { ...base, occurredAt: at(0), direction: "from_buyer", summary: "Asks for the Fi 100", quote: "Haben Sie noch Fi 100?" },
        { ...base, occurredAt: at(1), direction: "note", summary: "He paid late last time", quote: null },
        { ...base, occurredAt: at(2), direction: "to_buyer", summary: "Said yes", quote: "Ja, 12 EUR." },
        { ...base, occurredAt: at(3), direction: "from_buyer", summary: "Wants it", quote: "Ich nehme sie. Versand nach Berlin?" },
      ],
      "collector"
    );
    stubProvider({});
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  function assertNothingPrivate(body: string) {
    for (const value of Object.values(PRIVATE)) assert.ok(!body.includes(value), `the request carries ${value}`);
    assert.ok(!body.includes("mail.example.com"), "the request carries the entry's link");
    assert.ok(!body.includes("paid late"), "the request carries a private note");
  }

  it("translates a buyer's message into the collector's language and stores nothing", async () => {
    stubProvider({ language: "de", translation: "Biorę je. Wysyłka do Berlina?" });
    const before = await prisma.conversationEntry.count({ where: { contactId } });
    const result = await translateBuyerMessage(userId, collectionId, buyerEntryId);
    assert.deepEqual(result, { ok: true, value: { language: "de", translation: "Biorę je. Wysyłka do Berlina?" } });
    assert.equal(sent.length, 1);
    assertNothingPrivate(sent[0]);
    const body = JSON.parse(sent[0]) as { messages: { content: { text: string }[] }[] };
    assert.match(body.messages[0].content[0].text, /Polish \(pl\)/);
    assert.match(body.messages[0].content[0].text, /Ich nehme sie\. Versand nach Berlin\?/);
    assert.equal(await prisma.conversationEntry.count({ where: { contactId } }), before);
    assert.deepEqual(
      (await prisma.aiUsage.findMany({ where: { collectionId } })).map((u) => u.purpose),
      ["message"]
    );
  });

  it("drafts a reply in the buyer's language from the conversation's words and the instruction", async () => {
    stubProvider({ language: "de", reply: "Ja, Versand nach Deutschland kostet 3 EUR.", meaning: "Tak, wysyłka do Niemiec kosztuje 3 EUR." });
    const result = await draftBuyerReply(userId, collectionId, buyerEntryId, "wysyłka do Niemiec 3 EUR");
    assert.ok(result.ok);
    assert.equal(result.value.reply, "Ja, Versand nach Deutschland kostet 3 EUR.");
    assertNothingPrivate(sent[0]);
    const text = (JSON.parse(sent[0]) as { messages: { content: { text: string }[] }[] }).messages[0].content[0].text;
    assert.match(text, /Buyer: «Haben Sie noch Fi 100\?»/);
    assert.match(text, /Seller: «Ja, 12 EUR\.»/);
    assert.match(text, /Write the reply in German \(de\)/);
    assert.match(text, /«wysyłka do Niemiec 3 EUR»/);
  });

  it("only answers a message from the buyer, in the caller's own collection", async () => {
    await assert.rejects(translateBuyerMessage(userId, collectionId, sellerEntryId), /Only a message from the buyer/);
    await assert.rejects(draftBuyerReply("nobody", collectionId, buyerEntryId, ""), /not found/);
  });
});
