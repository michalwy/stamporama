import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-batch-tiles-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "../../src/lib/db";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, uploadSheet } from "../../src/lib/scan-sheets";
import type { Box } from "../../src/lib/scan-boxes";
import { createItem } from "../../src/lib/holdings/copies";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { pollAiBatches } from "../../src/lib/ai-suggestions/batches";
import {
  TILE_BATCH_HANDLER,
  advanceBatchReads,
  cancelCompareRun,
  estimateCompareRun,
  getCompareStatus,
  startCompareRun,
  startNoHurrySuggestions,
} from "../../src/lib/ai-suggestions/batch-reads";
import { PICTURE_REF_PREFIX } from "../../src/lib/ai-suggestions/batch-read-rules";

// Tile reads through the Batch API (#3271; ADR-0089 §15). Each batch round is one turn of the tile
// read's tool loop: the test's provider answers each request of a round by its tile, a round "ends"
// as soon as it is asked about, and the app collects it, answers the tools and sends the next round.
// A comparison scores its blind reads against the tiles' identifications and writes nothing to the
// tiles; a no-hurry read lands on its tile exactly as a live one.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
const HANDLERS = { compare: TILE_BATCH_HANDLER, suggest_batch: TILE_BATCH_HANDLER };

interface BatchRequest {
  custom_id: string;
  params: { model: string; messages: { role: string; content: unknown }[] };
}

/** What a tile's read answers at a given turn (1-based), by the tile's id. */
type Script = (tileId: string, turn: number) => unknown[];

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

let submitted: BatchRequest[][] = [];
// Batch ids are unique at the provider: numbered across the whole file, not per stub.
let batchCount = 0;
const RUN = Date.now();

function stubBatchProvider(readTile: (readId: string) => string, script: Script): void {
  submitted = [];
  const batches = new Map<string, BatchRequest[]>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
    const batch = (id: string, ended: boolean, n: number) => ({
      id,
      type: "message_batch",
      processing_status: ended ? "ended" : "in_progress",
      request_counts: { processing: ended ? 0 : n, succeeded: ended ? n : 0, errored: 0, canceled: 0, expired: 0 },
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      ended_at: ended ? new Date().toISOString() : null,
      archived_at: null,
      cancel_initiated_at: null,
      results_url: ended ? `https://api.anthropic.com/v1/messages/batches/${id}/results` : null,
    });
    if (method === "POST" && url.endsWith("/v1/messages/batches")) {
      const body = JSON.parse(String(init?.body)) as { requests: BatchRequest[] };
      const id = `msgbatch_tiles_${RUN}_${++batchCount}`;
      batches.set(id, body.requests);
      submitted.push(body.requests);
      return json(batch(id, false, body.requests.length));
    }
    const m = /\/v1\/messages\/batches\/(msgbatch_\w+?)(\/results|\/cancel)?$/.exec(url);
    if (!m) throw new Error(`The test provider does not know ${method} ${url}`);
    const requests = batches.get(m[1]) ?? [];
    if (m[2] === "/cancel") return json(batch(m[1], false, requests.length));
    if (m[2] === "/results") {
      const lines = requests.map((r) => {
        // The turn this request is: one more than the assistant turns already in its conversation.
        const turn = r.params.messages.filter((msg) => msg.role === "assistant").length + 1;
        return JSON.stringify({
          custom_id: r.custom_id,
          result: {
            type: "succeeded",
            message: {
              id: `msg_${r.custom_id}_${turn}`,
              type: "message",
              role: "assistant",
              model: r.params.model,
              content: script(readTile(r.custom_id), turn),
              stop_reason: "tool_use",
              stop_sequence: null,
              usage: { input_tokens: 2000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
            },
          },
        });
      });
      return new Response(lines.join("\n"), { status: 200, headers: { "content-type": "application/binary" } });
    }
    return json(batch(m[1], true, requests.length));
  }) as typeof fetch;
}

describe("Tile reads through the Batch API (#3271)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let lotId: string;
  let tiles: string[];
  let umbrella: { id: string; no: number };
  let variantA: { id: string; no: number };
  let other: { id: string; no: number };
  let mnh: string;

  const BOXES: Box[] = [
    { x: 50, y: 50, w: 236, h: 354 },
    { x: 400, y: 50, w: 236, h: 354 },
    { x: 750, y: 50, w: 236, h: 354 },
  ];

  async function card(): Promise<Buffer> {
    return sharp({ create: { width: 1100, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite(
        await Promise.all(
          BOXES.map(async (box, i) => ({
            input: await sharp({ create: { width: box.w, height: box.h, channels: 3, background: { r: 200 - i * 60, g: 60, b: 40 + i * 60 } } })
              .png()
              .toBuffer(),
            left: box.x,
            top: box.y,
          }))
        )
      )
      .png()
      .toBuffer();
  }

  async function cutCard(): Promise<string[]> {
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    return (
      await prisma.scanTile.findMany({ where: { frontSheetId: sheet.id }, orderBy: { position: "asc" }, select: { id: true } })
    ).map((t) => t.id);
  }

  /** One round: the provider's batches collected, the reads taken a turn further, the next round sent. */
  async function round(): Promise<void> {
    await pollAiBatches(HANDLERS, collectionId);
    await advanceBatchReads(collectionId);
  }

  before(async () => {
    userId = `test-user-ai-batch-tiles-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-batch-tiles-${ts}`, name: "AI batch tiles", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
    mnh = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const stamp = async (number: string, parentId: string | null = null) => {
      const row = await prisma.stamp.create({
        data: { collectionId, parentId, name: `Birds ${number}`, catalogNumbers: { create: { catalogVendorId: michel.id, number } } },
        select: { id: true, stampNo: true },
      });
      return { id: row.id, no: row.stampNo };
    };
    umbrella = await stamp("300");
    variantA = await stamp("300a", umbrella.id);
    other = await stamp("301");
    const purchase = await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    purchaseId = purchase.id;
    lotId = await createLot(userId, collectionId, purchaseId, 100);
    // Suggestions on with a key, but after the card is cut, so the live queue holds none of its tiles.
    tiles = await cutCard();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await saveAiApiKey(userId, collectionId, KEY);
    globalThis.fetch = realFetch;
    // Identified: tile 0 as variant 300a, tiles 1 and 2 as 301.
    const identify = async (tileId: string, stampId: string) => {
      const item = await createItem(userId, collectionId, { stampId, conditionId: mnh, lotId });
      await prisma.scanTile.update({ where: { id: tileId }, data: { state: "consumed", itemId: item.id } });
      // The tile's pictures move to the copy it became (#567), as identifying does.
      await prisma.photo.updateMany({ where: { tileId }, data: { tileId: null, itemId: item.id } });
    };
    await identify(tiles[0], variantA.id);
    await identify(tiles[1], other.id);
    await identify(tiles[2], other.id);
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

  it("estimates before it starts, at half the live price, over the identified tiles there are", async () => {
    const estimate = await estimateCompareRun(userId, collectionId, { model: "claude-haiku-5-5", tiles: 100 });
    assert.equal(estimate.available, 3);
    assert.equal(estimate.tiles, 3);
    assert.ok(estimate.estimateMicroUsd > 0 && estimate.estimateMicroUsd < 3 * 1_300);
  });

  it("re-reads identified tiles blind, round by round, scores them and writes nothing to the tiles", async () => {
    const script: Script = (tileId, turn) => {
      if (tileId === tiles[1]) {
        // Answers at once with nothing it was shown: an empty shortlist, a miss.
        return [toolUse("s1", "submit_shortlist", { reads: "A bird.", candidates: [] })];
      }
      if (turn === 1) return [toolUse(`q${turn}`, "search_catalogue", { text: "Birds" })];
      if (tileId === tiles[0]) {
        return [
          toolUse("s0", "submit_shortlist", {
            reads: "A bird.",
            candidates: [{ ref: `st ${umbrella.no}`, likelihood: "most_likely", reason: "Same bird." }],
          }),
        ];
      }
      return [
        toolUse("s2", "submit_shortlist", {
          reads: "A bird.",
          candidates: [
            { ref: `st ${variantA.no}`, likelihood: "most_likely", reason: "Same bird." },
            { ref: `st ${other.no}`, likelihood: "possible", reason: "Similar." },
          ],
        }),
      ];
    };
    const readIds = new Map<string, string>();
    stubBatchProvider((readId) => readIds.get(readId) ?? "", script);

    const started = await startCompareRun(userId, collectionId, { model: "claude-haiku-5-5", tiles: 3 });
    assert.deepEqual(started, { ok: true, tiles: 3 });
    for (const read of await prisma.aiBatchRead.findMany({ where: { collectionId, kind: "compare" } })) readIds.set(read.id, read.tileId);
    await advanceBatchReads(collectionId);
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].length, 3);

    // The first round carries each tile's picture, as bytes; the kept conversation only a reference.
    const first = JSON.stringify(submitted[0][0].params);
    assert.ok(first.includes('"type":"image"'));
    assert.ok(!first.includes(PICTURE_REF_PREFIX));
    const kept = await prisma.aiBatchRead.findFirstOrThrow({ where: { collectionId, kind: "compare", tileId: tiles[0] } });
    assert.equal(kept.status, "sent");
    assert.ok(JSON.stringify(kept.conversation).includes(PICTURE_REF_PREFIX));

    await round();
    // Tile 1 answered on its first turn; tiles 0 and 2 searched and go round again.
    assert.equal(submitted.length, 2);
    assert.deepEqual(new Set(submitted[1].map((r) => readIds.get(r.custom_id))), new Set([tiles[0], tiles[2]]));
    const second = JSON.stringify(submitted[1][0].params);
    assert.ok(second.includes('"tool_result"'), "the search was answered");
    assert.ok(second.includes("Birds 300"), "with the catalogue's rows");
    assert.ok(!second.includes(PICTURE_REF_PREFIX), "and the pictures put back");

    await round();
    const status = await getCompareStatus(userId, collectionId);
    const run = status.runs[0];
    assert.equal(run.status, "done");
    assert.equal(run.figures.first, 1, "the umbrella counts for the variant picked");
    assert.equal(run.figures.listed, 1);
    assert.equal(run.figures.missed, 1);
    assert.equal(run.figures.unanswered, 0);
    assert.ok(run.durationMs !== null);
    // Five requests at batch prices: (2000 × 0.1 + 200 × 0.5) / 2 = 150 micro-dollars each.
    assert.equal(run.figures.costMicroUsd, 5 * 150);
    assert.equal(run.figures.costPer1000MicroUsd, Math.round((750 / 3) * 1000));

    // Nothing on the tiles; one ledger row per tile, under its own purpose, never in the live hit rate.
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: { in: tiles } } }), 0);
    assert.equal(await prisma.scanTileSuggestion.count({ where: { tileId: { in: tiles } } }), 0);
    const ledger = await prisma.aiUsage.findMany({ where: { collectionId, purpose: "compare" }, orderBy: { costMicroUsd: "asc" } });
    assert.deepEqual(ledger.map((l) => [l.turns, l.costMicroUsd, l.outcome]), [
      [1, 150, null],
      [2, 300, null],
      [2, 300, null],
    ]);
    assert.equal(await prisma.aiBatch.count({ where: { collectionId, purpose: "compare" } }), 2);
  });

  it("refuses a second comparison while one runs, and stops one on request", async () => {
    stubBatchProvider(() => "", () => [toolUse("q", "search_catalogue", { text: "Birds" })]);
    assert.equal((await startCompareRun(userId, collectionId, { tiles: 2 })).ok, true);
    await advanceBatchReads(collectionId);
    const second = await startCompareRun(userId, collectionId, { tiles: 2 });
    assert.equal(second.ok, false);
    const running = await prisma.aiCompareRun.findFirstOrThrow({ where: { collectionId, status: "running" } });
    await cancelCompareRun(userId, collectionId, running.id);
    const reads = await prisma.aiBatchRead.findMany({ where: { runId: running.id } });
    assert.ok(reads.every((r) => r.status === "canceled"));
    // The round already out comes back, is dropped, and its cost still reaches the ledger.
    const before = await prisma.aiUsage.count({ where: { collectionId, purpose: "compare" } });
    await round();
    assert.equal(await prisma.aiUsage.count({ where: { collectionId, purpose: "compare" } }), before + 2);
    assert.equal((await prisma.aiCompareRun.findUniqueOrThrow({ where: { id: running.id } })).status, "canceled");
  });

  it("suggests a card's waiting tiles no hurry, landing on each tile like a live read", async () => {
    await prisma.aiBatchRead.deleteMany({ where: { collectionId } });
    const waiting = await cutCard();
    // The cut queued them for the live read: take them out of its line, as a card cut with
    // suggestions off would be.
    await prisma.scanTileSuggestion.deleteMany({ where: { tileId: { in: waiting } } });
    await prisma.scanTileRuledOut.create({ data: { tileId: waiting[1], stampId: other.id } });
    const readIds = new Map<string, string>();
    stubBatchProvider(
      (readId) => readIds.get(readId) ?? "",
      (tileId, turn) =>
        turn === 1
          ? [toolUse("q", "search_catalogue", { text: "Birds" })]
          : [
              toolUse("s", "submit_shortlist", {
                reads: "A bird.",
                candidates: [
                  { ref: `st ${umbrella.no}`, likelihood: "most_likely", reason: "Same bird." },
                  { ref: `st ${other.no}`, likelihood: "possible", reason: "Similar." },
                ],
              }),
            ]
    );
    const started = await startNoHurrySuggestions(userId, collectionId, waiting);
    assert.deepEqual(started, { ok: true, tiles: 3 });
    for (const read of await prisma.aiBatchRead.findMany({ where: { collectionId, kind: "suggest_batch" } })) readIds.set(read.id, read.tileId);
    const marked = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: waiting } } });
    assert.ok(marked.every((s) => s.status === "batched" && s.trigger === "card"));
    // A tile in a batch is not sent again.
    assert.equal((await startNoHurrySuggestions(userId, collectionId, waiting)).ok, false);

    await advanceBatchReads(collectionId);
    // The collector asks about tile 2 meanwhile: it goes to the live queue, and the batch's answer
    // for it is not put on it.
    await prisma.scanTileSuggestion.update({ where: { tileId: waiting[2] }, data: { status: "queued", trigger: "asked" } });
    await round();
    await round();

    const rows = await prisma.scanTileCandidate.findMany({
      where: { tileId: waiting[0] },
      orderBy: { rank: "asc" },
      select: { stampId: true, source: true, likelihood: true },
    });
    assert.deepEqual(rows, [
      { stampId: umbrella.id, source: "ai", likelihood: "most_likely" },
      { stampId: other.id, source: "ai", likelihood: "possible" },
    ]);
    const read0 = await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: waiting[0] } });
    assert.equal(read0.status, "done");
    assert.deepEqual(read0.suggestedStampIds, [umbrella.id, other.id]);
    assert.equal(read0.costMicroUsd, 300);
    // The ✕ the collector put on tile 1 holds: the batch read was never shown that stamp.
    assert.deepEqual(
      (await prisma.scanTileCandidate.findMany({ where: { tileId: waiting[1] }, select: { stampId: true } })).map((r) => r.stampId),
      [umbrella.id]
    );
    assert.equal((await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: waiting[2] } })).status, "queued");
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: waiting[2] } }), 0);
    const ledger = await prisma.aiUsage.findMany({ where: { collectionId, purpose: "suggest_batch" } });
    assert.equal(ledger.length, 3);
    assert.ok(ledger.every((l) => l.tileId && waiting.includes(l.tileId) && l.turns === 2));
  });
});
