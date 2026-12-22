import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-escalation-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "./owner-db";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, uploadSheet } from "../../src/lib/scan-sheets";
import type { Box } from "../../src/lib/scan-boxes";
import { saveAiApiKey, updateAiSuggestionSettings } from "../../src/lib/ai-suggestions/settings";
import { requestTileSuggestions } from "../../src/lib/ai-suggestions/requests";
import { claimNextSuggestion, runSuggestion } from "./fixtures/ai-claims";

// A second read by Sonnet when Haiku is unsure of a tile (#3272; ADR-0089 §1): exactly one, its rows
// replacing Haiku's; none for a confident read, with the switch off, past the monthly limit, or for
// *Suggest again*. Nothing reaches the provider: `globalThis.fetch` answers turn by turn.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
const HAIKU = "claude-haiku-5-5";
const SONNET = "claude-sonnet-5-6";

let sent: { model: string }[] = [];
const USAGE = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function message(content: unknown[], stopReason = "tool_use") {
  return { id: `msg_${sent.length}`, type: "message", role: "assistant", model: HAIKU, content, stop_reason: stopReason, stop_sequence: null, usage: USAGE };
}
const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

/** Answer each request with the next body, in order. */
function stubProvider(bodies: unknown[]): void {
  sent = [];
  let next = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as { model: string });
    const body = bodies[Math.min(next++, bodies.length - 1)];
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

describe("A second read by Sonnet when Haiku is unsure (#3272)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let tileIds: string[];
  let a: { id: string; no: number };
  let b: { id: string; no: number };

  const BOXES: Box[] = [0, 1, 2, 3, 4].map((i) => ({ x: 50 + i * 300, y: 50, w: 236, h: 354 }));

  /** A search, then an answer of these rows. */
  function read(rows: { ref: string; likelihood: string }[]) {
    return [
      message([toolUse("s", "search_catalogue", { text: "Birds" })]),
      message([toolUse("a", "submit_shortlist", { reads: "A bird.", candidates: rows.map((r) => ({ ...r, reason: "Frame." })) })]),
    ];
  }

  async function workTile(tileId: string) {
    const row = await claimNextSuggestion(new Date(), collectionId);
    assert.equal(row?.tileId, tileId);
    await runSuggestion(row!);
  }

  async function aiRows(tileId: string) {
    return (
      await prisma.scanTileCandidate.findMany({ where: { tileId, source: "ai" }, orderBy: { rank: "asc" }, select: { stampId: true, likelihood: true } })
    ).map((r) => [r.stampId, r.likelihood]);
  }

  async function ledger(tileId: string) {
    return (
      await prisma.aiUsage.findMany({ where: { tileId }, orderBy: { createdAt: "asc" }, select: { purpose: true, model: true, costMicroUsd: true } })
    ).map((r) => [r.purpose, r.model, r.costMicroUsd]);
  }

  before(async () => {
    userId = `test-user-ai-escalation-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-escalation-${ts}`, name: "AI escalation", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const stamp = async (number: string) => {
      const row = await prisma.stamp.create({
        data: { collectionId, name: `Birds ${number}`, catalogNumbers: { create: { catalogVendorId: michel.id, number } } },
        select: { id: true, stampNo: true },
      });
      return { id: row.id, no: row.stampNo };
    };
    a = await stamp("400");
    b = await stamp("401");

    const purchase = await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    await createLot(userId, collectionId, purchase.id, 100);
    stubProvider([message([{ type: "text", text: "ok" }], "end_turn")]);
    await saveAiApiKey(userId, collectionId, KEY);
    globalThis.fetch = realFetch;
    const card = await sharp({ create: { width: 1600, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite(
        await Promise.all(
          BOXES.map(async (box, i) => ({
            input: await sharp({ create: { width: box.w, height: box.h, channels: 3, background: { r: 40 + i * 40, g: 90, b: 160 } } })
              .png()
              .toBuffer(),
            left: box.x,
            top: box.y,
          }))
        )
      )
      .png()
      .toBuffer();
    const sheet = await uploadSheet(userId, { collectionId, purchaseId: purchase.id }, { source: card, mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    tileIds = (
      await prisma.scanTile.findMany({ where: { purchaseId: purchase.id }, orderBy: { position: "asc" }, select: { id: true } })
    ).map((t) => t.id);
    assert.equal(tileIds.length, 5);
    // A check was made with the key: the ledger's tile rows are what these tests count.
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("is on by default", async () => {
    const row = await prisma.aiSuggestionSettings.findUniqueOrThrow({ where: { collectionId } });
    assert.equal(row.escalateWhenUnsure, true);
  });

  it("reads an unsure tile once more with Sonnet, whose rows replace Haiku's", async () => {
    stubProvider([
      ...read([{ ref: `st ${a.no}`, likelihood: "possible" }]),
      ...read([
        { ref: `st ${b.no}`, likelihood: "most_likely" },
        { ref: `st ${a.no}`, likelihood: "less_likely" },
      ]),
    ]);
    await workTile(tileIds[0]);
    assert.deepEqual(
      sent.map((r) => r.model),
      [HAIKU, HAIKU, SONNET, SONNET]
    );
    assert.deepEqual(await aiRows(tileIds[0]), [
      [b.id, "most_likely"],
      [a.id, "less_likely"],
    ]);
    // Two ledger rows: Haiku's read and Sonnet's, each at its own prices; the read carries both.
    assert.deepEqual(await ledger(tileIds[0]), [
      ["suggest", HAIKU, 300],
      ["escalate", SONNET, 6000],
    ]);
    const read0 = await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: tileIds[0] } });
    assert.equal(read0.status, "done");
    assert.equal(read0.model, SONNET);
    assert.equal(read0.costMicroUsd, 6300);
    assert.deepEqual(read0.suggestedStampIds, [b.id, a.id]);
  });

  it("asks nothing more of a confident read", async () => {
    stubProvider([...read([{ ref: `st ${a.no}`, likelihood: "most_likely" }]), ...read([{ ref: `st ${b.no}`, likelihood: "most_likely" }])]);
    await workTile(tileIds[1]);
    assert.equal(sent.length, 2);
    assert.deepEqual(await aiRows(tileIds[1]), [[a.id, "most_likely"]]);
    assert.deepEqual(await ledger(tileIds[1]), [["suggest", HAIKU, 300]]);
  });

  it("keeps Haiku's answer when Sonnet finds no answer either", async () => {
    stubProvider([
      ...read([{ ref: `st ${a.no}`, likelihood: "possible" }]),
      message([{ type: "text", text: "I cannot help with that." }], "refusal"),
    ]);
    await workTile(tileIds[2]);
    assert.deepEqual(
      sent.map((r) => r.model),
      [HAIKU, HAIKU, SONNET]
    );
    assert.deepEqual(await aiRows(tileIds[2]), [[a.id, "possible"]]);
    const read2 = await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: tileIds[2] } });
    assert.equal(read2.status, "done");
    assert.equal(read2.model, HAIKU);
    assert.equal(read2.costMicroUsd, 300 + 3000);
  });

  it("never uses an answer that did not match its schema, and books what it cost (#3439)", async () => {
    // Asked again as a tile not read before, so the second read is due.
    await prisma.scanTileCandidate.deleteMany({ where: { tileId: tileIds[2] } });
    await prisma.scanTileSuggestion.delete({ where: { tileId: tileIds[2] } });
    await prisma.aiUsage.deleteMany({ where: { tileId: tileIds[2] } });
    await requestTileSuggestions(userId, collectionId, [tileIds[2]]);
    stubProvider([
      ...read([{ ref: `st ${a.no}`, likelihood: "possible" }]),
      message([toolUse("s", "search_catalogue", { text: "Birds" })]),
      message(
        [toolUse("x", "submit_shortlist", { reads: "A bird.", candidates: [{ ref: `st ${b.no}`, likelihood: "most_likely", reason: "" }] })],
        "schema_enforcement_failed"
      ),
    ]);
    await workTile(tileIds[2]);
    assert.deepEqual(sent.map((r) => r.model), [HAIKU, HAIKU, SONNET, SONNET]);
    assert.deepEqual(await aiRows(tileIds[2]), [[a.id, "possible"]], "Haiku's answer stands");
    assert.deepEqual(await ledger(tileIds[2]), [
      ["suggest", HAIKU, 300],
      ["escalate", SONNET, 6000],
    ]);
  });

  it("does not escalate Suggest again on a tile already read", async () => {
    await requestTileSuggestions(userId, collectionId, [tileIds[1]]);
    stubProvider([...read([{ ref: `st ${b.no}`, likelihood: "possible" }]), ...read([{ ref: `st ${a.no}`, likelihood: "most_likely" }])]);
    await workTile(tileIds[1]);
    assert.equal(sent.length, 2);
    assert.deepEqual(await aiRows(tileIds[1]), [[b.id, "possible"]]);
  });

  it("does not escalate with the switch off", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { escalateWhenUnsure: false });
    stubProvider([...read([]), ...read([{ ref: `st ${a.no}`, likelihood: "most_likely" }])]);
    await workTile(tileIds[3]);
    assert.equal(sent.length, 2);
    assert.equal((await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: tileIds[3] } })).status, "nothing");
    await updateAiSuggestionSettings(userId, collectionId, { escalateWhenUnsure: true });
  });

  it("does not escalate once the first read has reached the monthly limit", async () => {
    // 9,800 micro-dollars spent of a one-cent limit: room for Haiku's read (300), none after it.
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    await prisma.aiUsage.create({
      data: { collectionId, purpose: "suggest", model: HAIKU, inputTokens: 0, outputTokens: 0, costMicroUsd: 9_800 },
    });
    await updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: 1 });
    stubProvider([...read([{ ref: `st ${a.no}`, likelihood: "possible" }]), ...read([{ ref: `st ${b.no}`, likelihood: "most_likely" }])]);
    await workTile(tileIds[4]);
    assert.equal(sent.length, 2);
    assert.deepEqual(await aiRows(tileIds[4]), [[a.id, "possible"]]);
    assert.deepEqual(await ledger(tileIds[4]), [["suggest", HAIKU, 300]]);
  });
});
