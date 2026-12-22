import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

// A key of this process's own, so the API key can be sealed, and a data directory for the tiles'
// pictures. Before anything reads either.
process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-strip-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "./owner-db";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, listScans, uploadSheet } from "../../src/lib/scan-sheets";
import { identifyTileAsNewCopy, parkTiles, reidentifyTileCopy } from "../../src/lib/scan-tiles";
import type { Box } from "../../src/lib/scan-boxes";
import {
  getAiSuggestionStatus,
  saveAiApiKey,
  updateAiSuggestionSettings,
} from "../../src/lib/ai-suggestions/settings";
import { requestWaitingSuggestions } from "../../src/lib/ai-suggestions/requests";

// The card strip's side of AI suggestions (#3182; ADR-0089): *Suggest for waiting tiles* sends only
// the card's tiles still without a shortlist, and every identification scores the AI's last read of
// the tile — on the ledger, so the settings page's hit rate outlives the card scans.
//
// Nothing reaches the provider: the key check is answered by a stub, and reads are written as the
// worker would leave them.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;

function stubKeyCheck(): void {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        id: "msg_check",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } }
    )) as typeof fetch;
}

describe("AI suggestions on the card strip and the hit rate (#3182)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let conditionId: string;
  let tileIds: string[];
  let umbrella: string;
  let variantA: string;
  let other: string;

  const BOXES: Box[] = [0, 1, 2, 3].map((i) => ({ x: 50 + i * 350, y: 50, w: 236, h: 354 }));

  async function card(): Promise<Buffer> {
    return sharp({ create: { width: 1450, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite(
        await Promise.all(
          BOXES.map(async (box, i) => ({
            input: await sharp({
              create: { width: box.w, height: box.h, channels: 3, background: { r: 200 - i * 40, g: 60, b: 40 + i * 40 } },
            })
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

  /** A tile's read as the worker leaves it. */
  async function read(tileId: string, status: string, suggestedStampIds: string[] = []) {
    await prisma.scanTileSuggestion.upsert({
      where: { tileId },
      create: { tileId, collectionId, status, suggestedStampIds, finishedAt: new Date(), model: "claude-haiku-5-5" },
      update: { status, suggestedStampIds, finishedAt: new Date() },
    });
  }

  /** The ledger row of a read. */
  async function ledger(tileId: string | null, createdAt = new Date(), outcome: string | null = null) {
    return prisma.aiUsage.create({
      data: {
        collectionId,
        purpose: "suggest",
        model: "claude-haiku-5-5",
        inputTokens: 3000,
        outputTokens: 300,
        costMicroUsd: 1500,
        tileId,
        createdAt,
        outcome,
      },
      select: { id: true },
    });
  }

  async function outcomeOf(id: string) {
    return (await prisma.aiUsage.findUniqueOrThrow({ where: { id }, select: { outcome: true } })).outcome;
  }

  before(async () => {
    userId = `test-user-ai-strip-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test ${userId}`,
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-ai-strip-${ts}`, name: "AI strip", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;

    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const stamp = async (number: string, parentId: string | null = null) =>
      (
        await prisma.stamp.create({
          data: { collectionId, parentId, name: `Birds ${number}`, catalogNumbers: { create: { catalogVendorId: michel.id, number } } },
          select: { id: true },
        })
      ).id;
    umbrella = await stamp("300");
    variantA = await stamp("300a", umbrella);
    other = await stamp("301");

    const purchase = await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    purchaseId = purchase.id;
    await createLot(userId, collectionId, purchaseId, 100);

    stubKeyCheck();
    await saveAiApiKey(userId, collectionId, KEY);
    globalThis.fetch = realFetch;
    // Read on demand, so the cut below queues nothing and each test sets the reads it needs.
    await updateAiSuggestionSettings(userId, collectionId, { runWhen: "on_demand" });
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    tileIds = (
      await prisma.scanTile.findMany({ where: { frontSheetId: sheet.id }, orderBy: { position: "asc" }, select: { id: true } })
    ).map((t) => t.id);
    assert.equal(tileIds.length, 4);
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

  it("tells the card screen which model reads, for the menu's estimate", async () => {
    const scans = await listScans(userId, { collectionId, purchaseId });
    assert.equal(scans.ai?.model, "claude-haiku-5-5");
  });

  it("sends only the card's tiles still without a shortlist, behind a tile asked for", async () => {
    await read(tileIds[0], "done", [other]);
    await read(tileIds[2], "failed");
    await parkTiles(userId, collectionId, [tileIds[3]]);

    const sent = await requestWaitingSuggestions(userId, collectionId, tileIds);
    assert.equal(sent, 2, "the never-read tile and the failed one");
    const rows = await prisma.scanTileSuggestion.findMany({
      where: { tileId: { in: tileIds } },
      select: { tileId: true, status: true, trigger: true, priority: true, queuedAt: true },
    });
    const byTile = new Map(rows.map((r) => [r.tileId, r]));
    assert.equal(byTile.get(tileIds[0])?.status, "done", "a read tile keeps its shortlist");
    for (const id of [tileIds[1], tileIds[2]]) {
      assert.equal(byTile.get(id)?.status, "queued");
      assert.equal(byTile.get(id)?.trigger, "card");
      assert.equal(byTile.get(id)?.priority, 5);
    }
    assert.ok(byTile.get(tileIds[1])!.queuedAt < byTile.get(tileIds[2])!.queuedAt, "read in the strip's order");
    assert.equal(byTile.has(tileIds[3]), false, "a set-aside tile is never sent");

    // Pressed again while they are in line: nothing more is sent.
    assert.equal(await requestWaitingSuggestions(userId, collectionId, tileIds), 0);
  });

  it("refuses with suggestions off, and for someone else's card", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { enabled: false });
    await assert.rejects(requestWaitingSuggestions(userId, collectionId, [tileIds[1]]), /Switch AI suggestions on/);
    await updateAiSuggestionSettings(userId, collectionId, { enabled: true });
    await assert.rejects(requestWaitingSuggestions("nobody", collectionId, [tileIds[1]]), /not found or access denied/);
  });

  it("scores the last read on its ledger row when the tile is identified", async () => {
    // Read twice (Suggest again): only the last read is the one the pick is scored against.
    const earlier = await ledger(tileIds[0], new Date(Date.now() - 60_000));
    const last = await ledger(tileIds[0]);
    await read(tileIds[0], "done", [other, umbrella]);
    // The umbrella was suggested second; the collector picked one of its variants.
    await identifyTileAsNewCopy(userId, collectionId, tileIds[0], { stampId: variantA, conditionId });
    assert.equal(await outcomeOf(last.id), "listed");
    assert.equal(await outcomeOf(earlier.id), null);
  });

  it("scores the read again when the identification is corrected", async () => {
    const last = await prisma.aiUsage.findFirstOrThrow({
      where: { tileId: tileIds[0] },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    await reidentifyTileCopy(userId, collectionId, tileIds[0], { stampId: other, conditionId });
    assert.equal(await outcomeOf(last.id), "first");
  });

  it("scores a read that found nothing as a miss, and leaves a tile still in line unscored", async () => {
    // Tile 1 is still in line from the card's press: nothing to compare yet.
    const inLine = await ledger(tileIds[1]);
    await identifyTileAsNewCopy(userId, collectionId, tileIds[1], { stampId: other, conditionId });
    assert.equal(await outcomeOf(inLine.id), null);

    const nothing = await ledger(tileIds[2]);
    await read(tileIds[2], "nothing");
    await identifyTileAsNewCopy(userId, collectionId, tileIds[2], { stampId: umbrella, conditionId });
    assert.equal(await outcomeOf(nothing.id), "missed");
  });

  it("shows the month's hit rate and First right for earlier months, even after the tiles are gone", async () => {
    const now = new Date();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
    await ledger(null, lastMonth, "first");
    await ledger(null, lastMonth, "missed");
    await ledger(null, lastMonth);

    // The card scans deleted: the tiles go, the ledger and its scores stay.
    await prisma.scanTile.deleteMany({ where: { purchaseId } });

    const status = await getAiSuggestionStatus(userId, collectionId, now);
    assert.equal(status.thisMonth.tiles, 4);
    assert.equal(status.thisMonth.identified, 2);
    assert.equal(status.thisMonth.firstRight, 1);
    assert.equal(status.thisMonth.onList, 1);
    const earlier = status.earlierMonths[0];
    assert.equal(earlier.tiles, 3);
    assert.deepEqual([earlier.identified, earlier.firstRight, earlier.onList], [2, 1, 1]);
  });
});
