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
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-tiles-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "./owner-db";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, listScans, tileAiReads, uploadSheet } from "../../src/lib/scan-sheets";
import { addTileCandidate, discardTiles, parkTiles, removeTileCandidate, returnTilesToQueue } from "../../src/lib/scan-tiles";
import type { Box } from "../../src/lib/scan-boxes";
import { saveAiApiKey, updateAiSuggestionSettings } from "../../src/lib/ai-suggestions/settings";
import { bumpTileSuggestion, requestTileSuggestions } from "../../src/lib/ai-suggestions/requests";
import { setReadProgress } from "../../src/lib/ai-suggestions/progress";
import { resumePausedSuggestions } from "../../src/lib/ai-suggestions/worker";
import { claimNextSuggestion, requeueStalledSuggestions, runSuggestion } from "./fixtures/ai-claims";

// AI suggestions for card-scan tiles (#3181; ADR-0089): a front cut queues its tiles, the worker
// reads one with the model's three tools, and the answer lands on the tile's *It could be* as AI
// rows — checked against what the model was shown, never over a stamp the collector ruled out.
//
// Nothing reaches the provider: `globalThis.fetch` is replaced and answers turn by turn the way the
// Messages API does, and every request it was sent is kept to be read.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;

interface SentRequest {
  body: {
    model: string;
    system: { type: string; text: string }[];
    tools: { name: string }[];
    messages: {
      role: string;
      content: { type: string; text?: string; content?: unknown; source?: unknown; tool_use_id?: string; cache_control?: unknown }[];
    }[];
  };
  /** What `probe` said when the request was sent — what the read said it was doing (#3191). */
  probed?: unknown;
}
let sent: SentRequest[] = [];

const USAGE = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function message(content: unknown[], stopReason = "tool_use") {
  return {
    id: `msg_${sent.length}`,
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: USAGE,
  };
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

/** Answer each request with the next of these, in order; `probe` is asked as each one is sent. */
function stubProvider(
  answers: { status?: number; body: unknown; headers?: Record<string, string> }[],
  probe?: () => unknown | Promise<unknown>
): void {
  sent = [];
  let next = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body ?? "{}")) as SentRequest["body"], probed: await probe?.() });
    const answer = answers[Math.min(next++, answers.length - 1)];
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: { "content-type": "application/json", "request-id": "req_test", ...answer.headers },
    });
  }) as typeof fetch;
}

/** The text of every tool result the app answered the model with in a request. */
function toolResults(request: SentRequest): string {
  return request.body.messages
    .flatMap((m) => m.content)
    .filter((block) => block.type === "tool_result")
    .map((block) => JSON.stringify(block.content))
    .join("\n");
}

describe("AI suggestions for card-scan tiles (#3181)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let tileIds: string[];
  let umbrella: { id: string; no: number };
  let variantA: { id: string; no: number };
  let other: { id: string; no: number };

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
            input: await sharp({
              create: { width: box.w, height: box.h, channels: 3, background: { r: 200 - i * 60, g: 60, b: 40 + i * 60 } },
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

  async function suggestion(tileId: string) {
    return prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId } });
  }

  async function shortlist(tileId: string) {
    return prisma.scanTileCandidate.findMany({
      where: { tileId },
      orderBy: [{ rank: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      select: { stampId: true, source: true, rank: true, likelihood: true, reason: true },
    });
  }

  /** Claim the next tile and read it, as the worker would. */
  async function workNext() {
    const row = await claimNextSuggestion(new Date(), collectionId);
    assert.ok(row, "nothing was queued");
    await runSuggestion(row);
    return row;
  }

  before(async () => {
    userId = `test-user-ai-tiles-${ts}`;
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
        data: { slug: `col-ai-tiles-${ts}`, name: "AI tiles", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });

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
    await stamp("300b", umbrella.id);
    other = await stamp("301");

    const purchase = await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    purchaseId = purchase.id;
    await createLot(userId, collectionId, purchaseId, 100);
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

  it("queues nothing on a cut while suggestions are off", async () => {
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    assert.equal(await prisma.scanTileSuggestion.count({ where: { collectionId } }), 0);
    // That card's tiles are this test's; the next card is cut with suggestions on.
    await prisma.scanTile.updateMany({ where: { purchaseId }, data: { state: "discarded" } });
  });

  it("queues a front cut's tiles in reading order once a key is saved", async () => {
    stubProvider([{ body: message([{ type: "text", text: "ok" }], "end_turn") }]);
    await saveAiApiKey(userId, collectionId, KEY);
    globalThis.fetch = realFetch;
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    tileIds = (
      await prisma.scanTile.findMany({
        where: { purchaseId, frontSheetId: sheet.id },
        orderBy: { position: "asc" },
        select: { id: true },
      })
    ).map((t) => t.id);
    const queued = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: tileIds } }, orderBy: { queuedAt: "asc" } });
    assert.deepEqual(
      queued.map((q) => q.tileId),
      tileIds
    );
    assert.ok(queued.every((q) => q.status === "queued" && q.trigger === "cut"));
  });

  it("reads a tile with search, look and answer, and puts the answer on its shortlist", async () => {
    stubProvider([
      { body: message([toolUse("t1", "search_catalogue", { text: "Birds" })]) },
      { body: message([toolUse("t2", "view_stamps", { refs: [`st ${umbrella.no}`, `st ${other.no}`] })]) },
      {
        body: message([
          toolUse("t3", "submit_shortlist", {
            reads: "A bird, red, no value.",
            candidates: [
              { ref: `ST${umbrella.no}`, likelihood: "most_likely", reason: "Same bird and frame." },
              { ref: `st ${variantA.no}`, likelihood: "possible", reason: "Perforation would decide it." },
              { ref: "st 999999", likelihood: "possible", reason: "Invented." },
              { ref: `st ${other.no}`, likelihood: "less_likely", reason: "Similar frame." },
            ],
          }),
        ]),
      },
    ]);
    const row = await workNext();
    assert.equal(row.tileId, tileIds[0]);
    assert.equal(sent.length, 3);

    // The first request: the instructions, the four tools, the tile's picture.
    const first = sent[0].body;
    assert.equal(first.model, "claude-haiku-5-5");
    assert.deepEqual(
      first.tools.map((t) => t.name),
      ["search_catalogue", "browse_issues", "view_stamps", "submit_shortlist"]
    );
    assert.match(first.system[0].text, /never invent a catalogue number/);
    assert.ok(first.messages[0].content.some((b) => b.type === "image"));
    // The catalogue's areas open the first message in a block of their own, cached (#3191); the
    // piece's own text after them.
    assert.match(String(first.messages[0].content[0].text), /^The catalogue/);
    assert.deepEqual(first.messages[0].content[0].cache_control, { type: "ephemeral" });
    assert.match(String(first.messages[0].content[1].text), /Measured cut: about 5 × 8 mm/);
    // The search answered with the catalogue's own refs, and the look with what it has.
    assert.match(toolResults(sent[1]), new RegExp(`st ${umbrella.no}`));
    assert.match(toolResults(sent[1]), new RegExp(`variant of st ${umbrella.no}`));
    assert.match(toolResults(sent[2]), /no catalogue picture/);

    // The invented ref is dropped; the rest are AI rows in the model's order.
    const rows = await shortlist(tileIds[0]);
    assert.deepEqual(
      rows.map((r) => [r.stampId, r.source, r.rank, r.likelihood]),
      [
        [umbrella.id, "ai", 1, "most_likely"],
        [variantA.id, "ai", 2, "possible"],
        [other.id, "ai", 3, "less_likely"],
      ]
    );
    assert.equal(rows[0].reason, "Same bird and frame.");
    const read = await suggestion(tileIds[0]);
    assert.equal(read.status, "done");
    assert.equal(read.readout, "A bird, red, no value.");
    assert.deepEqual(read.suggestedStampIds, [umbrella.id, variantA.id, other.id]);
    // Three requests of 1000 in and 100 out at Haiku's prices: 150 micro-dollars each.
    assert.equal(read.costMicroUsd, 450);
    const usage = await prisma.aiUsage.findMany({ where: { tileId: tileIds[0] } });
    assert.equal(usage.length, 1);
    assert.equal(usage[0].purpose, "suggest");
    assert.equal(usage[0].costMicroUsd, 450);
    assert.equal(usage[0].inputTokens, 3000);
  });

  it("draws the read on the card: AI rows first, with likelihood and reason, and the read's state", async () => {
    const scans = await listScans(userId, { collectionId, purchaseId });
    assert.deepEqual(scans.ai, {
      enabled: true,
      hasKey: true,
      runWhen: "after_cut",
      monthlyLimitCents: 500,
      model: "claude-haiku-5-5",
    });
    const tile = scans.batches.flatMap((b) => b.tiles).find((t) => t.id === tileIds[0])!;
    assert.equal(tile.aiSuggestion?.status, "done");
    assert.equal(tile.aiSuggestion?.trigger, "cut");
    assert.deepEqual(tile.candidates[0].ai, { likelihood: "most_likely", reason: "Same bird and frame.", rank: 1 });
    const waiting = scans.batches.flatMap((b) => b.tiles).find((t) => t.id === tileIds[1])!;
    assert.equal(waiting.aiSuggestion?.status, "queued");
  });

  it("keeps a ruled-out stamp off the tile when it is suggested again, and the collector's own rows", async () => {
    await removeTileCandidate(userId, collectionId, [tileIds[0]], variantA.id);
    assert.equal(await prisma.scanTileRuledOut.count({ where: { tileId: tileIds[0], stampId: variantA.id } }), 1);
    // Taking the AI's top row off and putting it back by hand makes it the collector's row.
    await removeTileCandidate(userId, collectionId, [tileIds[0]], umbrella.id);
    await addTileCandidate(userId, collectionId, [tileIds[0]], umbrella.id);
    assert.equal(await prisma.scanTileRuledOut.count({ where: { tileId: tileIds[0], stampId: umbrella.id } }), 0);

    await requestTileSuggestions(userId, collectionId, [tileIds[0]]);
    const queued = await suggestion(tileIds[0]);
    assert.equal(queued.status, "queued");
    assert.equal(queued.trigger, "asked");
    assert.equal(queued.priority, 10);

    stubProvider([
      { body: message([toolUse("t1", "search_catalogue", { text: "Birds" })]) },
      {
        body: message([
          toolUse("t2", "submit_shortlist", {
            reads: "A bird.",
            candidates: [
              { ref: `st ${variantA.no}`, likelihood: "most_likely", reason: "Ruled out already." },
              { ref: `st ${umbrella.no}`, likelihood: "possible", reason: "Already listed by hand." },
              { ref: `st ${other.no}`, likelihood: "possible", reason: "Frame." },
            ],
          }),
        ]),
      },
    ]);
    // Asked for, so ahead of the card's two waiting tiles.
    const row = await workNext();
    assert.equal(row.tileId, tileIds[0]);
    // The search said a stamp was left out because it was ruled out.
    assert.match(toolResults(sent[1]), /ruled out for this piece are left out/);
    const rows = await shortlist(tileIds[0]);
    assert.deepEqual(
      rows.map((r) => [r.stampId, r.source]),
      [
        [other.id, "ai"],
        [umbrella.id, "manual"],
      ]
    );
    assert.equal((await suggestion(tileIds[0])).trigger, "asked");
  });

  it("reaches a stamp catalogued only under an issue title by browsing the issues of its years (#3187)", async () => {
    // Europe › Poland › Second Republic, and two issues of it: the stamp the piece is has no name, no
    // value, nothing a search by words reaches — only its issue's title and its number.
    const europe = await prisma.collectionArea.create({ data: { collectionId, name: "Europe", sortOrder: 1 } });
    const poland = await prisma.collectionArea.create({ data: { collectionId, name: "Poland", parentId: europe.id, sortOrder: 1 } });
    const republic = await prisma.collectionArea.create({
      data: { collectionId, name: "Second Republic", parentId: poland.id, sortOrder: 1 },
    });
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const issue = async (issueNo: number, name: string, year: number, numbers: [string, string | null][]) => {
      const row = await prisma.issue.create({ data: { collectionId, issueNo, collectionAreaId: republic.id, name, year } });
      const made = new Map<string, { id: string; no: number }>();
      let order = 0;
      for (const [number, parent] of numbers) {
        const stamp = await prisma.stamp.create({
          data: {
            collectionId,
            parentId: parent ? made.get(parent)!.id : null,
            catalogNumbers: { create: { catalogVendorId: fischer.id, number } },
            stampAreaLinks: { create: { collectionAreaId: republic.id, isPrimary: true } },
          },
          select: { id: true, stampNo: true },
        });
        await prisma.issueMember.create({ data: { issueId: row.id, stampId: stamp.id, sortOrder: order++ } });
        made.set(number, { id: stamp.id, no: stamp.stampNo });
      }
      return made;
    };
    const unification = await issue(9806, "Issue for the entire Territory after Currency Unification", 1920, [
      ["97", null],
      ["100", null],
      ["100a", "100"],
    ]);
    await issue(9807, "Sowing Man", 1921, [["125", null]]);
    const uhlan = unification.get("100")!;

    await requestTileSuggestions(userId, collectionId, [tileIds[0]]);
    stubProvider([
      { body: message([toolUse("t1", "search_catalogue", { text: "horseman", area: "Poland" })]) },
      {
        body: message([
          toolUse("t2", "browse_issues", { area: "Poland › Second Republic", year_from: 1919, year_to: 1921 }),
        ]),
      },
      {
        body: message([
          toolUse("t3", "submit_shortlist", {
            reads: "Poland, horseman with a sunburst, 10, red-orange; about 1919–1920.",
            candidates: [{ ref: `st ${uhlan.no}`, likelihood: "likely", reason: "Second stamp of the 1920 issue." }],
          }),
        ]),
      },
    ]);
    const row = await workNext();
    assert.equal(row.tileId, tileIds[0]);
    assert.equal(sent.length, 3);

    // The areas as paths, and the browse among the tools.
    const first = sent[0].body;
    assert.match(String(first.messages[0].content[0].text), /Europe › Poland › Second Republic/);
    assert.ok(first.tools.some((t) => t.name === "browse_issues"));
    // Words find nothing; the browse names both issues, oldest first, and the uhlan by its ref.
    assert.match(toolResults(sent[1]), /No stamp matches/);
    const browse = toolResults(sent[2]);
    assert.match(browse, /#9806 · 1920 · Second Republic · Issue for the entire Territory after Currency Unification/);
    assert.match(browse, new RegExp(`2 stamps: st ${unification.get("97")!.no} \\(Fi[^)]*97, no picture\\), st ${uhlan.no} \\(Fi[^)]*100, no picture\\) · 1 variant`));
    assert.ok(browse.indexOf("#9806") < browse.indexOf("#9807"));
    assert.doesNotMatch(browse, /heldCopies|copies/);

    // A stamp the browse showed may go on the shortlist.
    const rows = await shortlist(tileIds[0]);
    assert.ok(rows.some((r) => r.stampId === uhlan.id && r.source === "ai"));
    const read = await suggestion(tileIds[0]);
    assert.equal(read.status, "done");
    assert.match(read.readout ?? "", /1919–1920/);
  });

  it("follows a few tiles alone, with what each read is doing (#3191)", async () => {
    // Tile 0 was read, and tile 1 is being read by another process: what it is doing is on the row.
    const startedAt = new Date();
    await prisma.scanTileSuggestion.update({ where: { tileId: tileIds[1] }, data: { status: "running", startedAt } });
    await setReadProgress({ tileId: tileIds[1], collectionId, startedAt }, "searching “uhlan”…");
    await prisma.scanTileSuggestion.update({ where: { tileId: tileIds[0] }, data: { progress: "a line left behind" } });
    try {
      const { tiles } = await tileAiReads(userId, { collectionId, purchaseId }, [tileIds[0], tileIds[1], tileIds[1], "not-a-tile"]);
      assert.deepEqual(tiles.map((t) => t.id).sort(), [tileIds[0], tileIds[1]].sort());
      const reading = tiles.find((t) => t.id === tileIds[1])!;
      assert.equal(reading.aiSuggestion?.status, "running");
      assert.equal(reading.aiSuggestion?.progress, "searching “uhlan”…");
      const read = tiles.find((t) => t.id === tileIds[0])!;
      assert.equal(read.aiSuggestion?.status, "done");
      assert.equal(read.aiSuggestion?.progress, null, "a read that ended says nothing of what it is doing");
      // The same answer the order's own read gives for those tiles.
      const all = (await listScans(userId, { collectionId, purchaseId })).batches.flatMap((b) => b.tiles);
      for (const t of tiles) {
        const same = all.find((x) => x.id === t.id)!;
        assert.deepEqual(t.candidates, same.candidates);
        assert.deepEqual(t.aiSuggestion, same.aiSuggestion);
      }
      assert.deepEqual(await tileAiReads(userId, { collectionId, purchaseId }, []), { tiles: [] });
      await assert.rejects(tileAiReads("nobody", { collectionId, purchaseId }, [tileIds[0]]));
    } finally {
      await prisma.scanTileSuggestion.update({ where: { tileId: tileIds[0] }, data: { progress: null } });
      // Put back in line, it says nothing until it is read again.
      assert.equal(await requeueStalledSuggestions({ tileId: tileIds[1] }), 1);
      assert.equal((await suggestion(tileIds[1])).progress, null);
      await prisma.scanTileSuggestion.update({ where: { tileId: tileIds[1] }, data: { startedAt: null } });
    }
  });

  it("keeps a slot for an asked tile, answers a turn's calls side by side, and says what the read is doing (#3191)", async () => {
    // The slot kept for asked tiles takes nothing of the card's queue.
    assert.equal(await claimNextSuggestion(new Date(), collectionId, true), null);
    await requestTileSuggestions(userId, collectionId, [tileIds[0]]);
    const row = await claimNextSuggestion(new Date(), collectionId, true);
    assert.equal(row?.tileId, tileIds[0]);

    stubProvider(
      [
        {
          body: message([
            toolUse("s1", "search_catalogue", { text: "Mi 301" }),
            toolUse("b1", "browse_issues", { area: "Poland", year_from: 1919, year_to: 1921 }),
          ]),
        },
        {
          body: message([
            toolUse("s2", "submit_shortlist", {
              reads: "A bird.",
              candidates: [{ ref: `st ${other.no}`, likelihood: "most_likely", reason: "Mi 301." }],
            }),
          ]),
        },
      ],
      async () => (await suggestion(tileIds[0])).progress
    );
    await runSuggestion(row!);
    // A search and a browse in one turn: both answered in the next request, in the model's order.
    assert.equal(sent.length, 2);
    const results = sent[1].body.messages.at(-1)!.content.filter((b) => b.type === "tool_result");
    assert.deepEqual(
      results.map((b) => b.tool_use_id),
      ["s1", "b1"]
    );
    // The search found one stamp, so its picture came with it — here, that it has none.
    const search = JSON.stringify(results[0].content);
    assert.match(search, new RegExp(`st ${other.no}`));
    assert.match(search, /Its catalogue picture:/);
    assert.match(search, /no catalogue picture/);
    assert.match(JSON.stringify(results[1].content), /#9806/);

    // What the read said it was doing as each request went out, and nothing once it was done.
    assert.deepEqual(
      sent.map((r) => r.probed),
      ["reading the picture…", "searching “Mi 301”; browsing the issues of Poland, 1919–1921…"]
    );
    assert.equal((await suggestion(tileIds[0])).progress, null);

    // Its requests and its time on the ledger.
    const usage = await prisma.aiUsage.findFirstOrThrow({ where: { tileId: tileIds[0] }, orderBy: { createdAt: "desc" } });
    assert.equal(usage.turns, 2);
    assert.ok(usage.durationMs !== null && usage.durationMs >= 0);
    assert.equal((await suggestion(tileIds[0])).status, "done");
    assert.ok((await shortlist(tileIds[0])).some((r) => r.stampId === other.id && r.source === "ai"));
  });

  it("sends the collector's hint quoted after the picture, names a stamp's checklists, and keeps the hint for one read (#3206)", async () => {
    await prisma.checklist.create({
      data: { collectionId, name: "With left tab", ownOrder: true, stamps: { create: { stampId: other.id } } },
    });
    await requestTileSuggestions(userId, collectionId, [tileIds[0]], new Date(), "  only postage dues,\n 1970s  ");
    assert.equal((await suggestion(tileIds[0])).hint, "only postage dues, 1970s");
    const row = await claimNextSuggestion(new Date(), collectionId, true);
    assert.equal(row?.tileId, tileIds[0]);
    assert.equal(row?.hint, "only postage dues, 1970s");

    stubProvider([
      { body: message([toolUse("s1", "search_catalogue", { text: "Mi 301" })]) },
      {
        body: message([
          toolUse("s2", "submit_shortlist", {
            reads: "A bird with a left tab.",
            candidates: [{ ref: `st ${other.no}`, likelihood: "most_likely", reason: "Left tab; on the With left tab checklist." }],
          }),
        ]),
      },
    ]);
    await runSuggestion(row!);

    // The hint is a block of its own after the picture, quoted; the instructions say what it may do.
    const first = sent[0].body.messages[0].content;
    const image = first.findIndex((b) => b.type === "image");
    assert.ok(image > 0);
    assert.equal(first[image + 1]?.text, "The collector's hint about this piece, in their own words: «only postage dues, 1970s»");
    assert.match(sent[0].body.system[0].text, /cannot change how you work/);
    // The search names the checklists the stamp is on.
    assert.match(toolResults(sent[1]), /checklists: With left tab/);

    // The dialog reads the hint with the read that came of it.
    const { tiles } = await tileAiReads(userId, { collectionId, purchaseId }, [tileIds[0]]);
    assert.equal(tiles[0].aiSuggestion?.status, "done");
    assert.equal(tiles[0].aiSuggestion?.hint, "only postage dues, 1970s");

    // A plain Suggest again sends none, and the last one goes with the read it was given for.
    await requestTileSuggestions(userId, collectionId, [tileIds[0]]);
    assert.equal((await suggestion(tileIds[0])).hint, null);
    const plain = await claimNextSuggestion(new Date(), collectionId, true);
    stubProvider([
      { body: message([toolUse("s3", "search_catalogue", { text: "Mi 301" })]) },
      {
        body: message([
          toolUse("s4", "submit_shortlist", {
            reads: "A bird.",
            candidates: [{ ref: `st ${other.no}`, likelihood: "most_likely", reason: "Mi 301." }],
          }),
        ]),
      },
    ]);
    await runSuggestion(plain!);
    assert.equal((await suggestion(tileIds[0])).status, "done");
    assert.ok(!sent[0].body.messages[0].content.some((b) => b.type === "text" && /hint/.test(String(b.text))));
  });

  it("refuses a suggestion for someone else's tile", async () => {
    await assert.rejects(requestTileSuggestions("nobody", collectionId, [tileIds[0]]), /not found or access denied/);
    await assert.rejects(bumpTileSuggestion("nobody", collectionId, tileIds[0]), /not found or access denied/);
  });

  it("pauses on the monthly limit without sending anything, and goes on when it is raised", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: 0 });
    stubProvider([{ body: message([], "end_turn") }]);
    const row = await workNext();
    assert.equal(row.tileId, tileIds[1]);
    assert.equal(sent.length, 0);
    const paused = await suggestion(tileIds[1]);
    assert.equal(paused.status, "paused");
    assert.equal(paused.blockedReason, "limit");
    assert.equal(await resumePausedSuggestions(), 0, "still over the limit");

    await updateAiSuggestionSettings(userId, collectionId, { monthlyLimitCents: 500 });
    assert.equal((await suggestion(tileIds[1])).status, "queued");
  });

  it("latches a refused key and pauses the tile on it", async () => {
    stubProvider([{ status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }]);
    await workNext();
    const paused = await suggestion(tileIds[1]);
    assert.equal(paused.status, "paused");
    assert.equal(paused.blockedReason, "refused");
    const settings = await prisma.aiSuggestionSettings.findUniqueOrThrow({ where: { collectionId } });
    assert.equal(settings.keyProblem, "refused");
    // A new key clears the latch and puts the tile back in line.
    stubProvider([{ body: message([{ type: "text", text: "ok" }], "end_turn") }]);
    await saveAiApiKey(userId, collectionId, KEY);
    assert.equal((await suggestion(tileIds[1])).status, "queued");
  });

  it("tries a busy provider again later, a few times", async () => {
    stubProvider([
      { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, headers: { "retry-after-ms": "1" } },
    ]);
    await workNext();
    const later = await suggestion(tileIds[1]);
    assert.equal(later.status, "queued");
    assert.ok(later.notBefore && later.notBefore.getTime() > Date.now());
    assert.equal(later.attempts, 1);
    // Not claimed again before its time.
    const next = await claimNextSuggestion(new Date(), collectionId);
    assert.notEqual(next?.tileId, tileIds[1]);
    if (next) await prisma.scanTileSuggestion.update({ where: { tileId: next.tileId }, data: { status: "queued" } });
  });

  it("waits as long as the provider says when the key is asked too much, with all the collection's tiles (#3724)", async () => {
    const ids = tileIds.slice(0, 3);
    const before = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: ids } } });
    await prisma.scanTileSuggestion.updateMany({ where: { tileId: { in: ids } }, data: { status: "queued", notBefore: null, attempts: 0 } });
    stubProvider([
      {
        status: 429,
        body: { type: "error", error: { type: "rate_limit_error", message: "Too many requests" } },
        headers: { "retry-after-ms": "1", "retry-after": "40" },
      },
    ]);
    const asked = Date.now();
    await workNext();
    assert.equal(sent.length, 3, "the client's own two tries first");
    const rows = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: ids } } });
    for (const row of rows) {
      assert.deepEqual([row.status, row.attempts], ["queued", 0], "it is no try of the tile's");
      const wait = row.notBefore!.getTime() - asked;
      assert.ok(wait >= 40_000 && wait < 60_000, `until ${row.notBefore?.toISOString()}`);
    }
    assert.equal(await claimNextSuggestion(new Date(), collectionId), null, "no other is sent to be told the same");
    for (const { tileId, status, notBefore, attempts } of before) {
      await prisma.scanTileSuggestion.update({ where: { tileId }, data: { status, notBefore, attempts } });
    }
  });

  it("goes past a tile settled or set aside since it was queued", async () => {
    await discardTiles(userId, collectionId, [tileIds[2]]);
    await prisma.scanTileSuggestion.update({ where: { tileId: tileIds[1] }, data: { notBefore: null } });
    await parkTiles(userId, collectionId, [tileIds[1]]);
    stubProvider([{ body: message([], "end_turn") }]);
    await workNext();
    await workNext();
    assert.equal(sent.length, 0);
    assert.equal((await suggestion(tileIds[1])).status, "skipped");
    assert.equal((await suggestion(tileIds[2])).status, "skipped");
  });

  it("never sends a set-aside tile, even when asked; put back, it can be", async () => {
    await assert.rejects(requestTileSuggestions(userId, collectionId, [tileIds[1]]), /set-aside tile is not sent/);
    await returnTilesToQueue(userId, collectionId, [tileIds[1]]);
    // Putting it back forgets the read it had.
    assert.equal(await prisma.scanTileSuggestion.count({ where: { tileId: tileIds[1] } }), 0);
    await requestTileSuggestions(userId, collectionId, [tileIds[1]]);
    stubProvider([
      { body: message([toolUse("t1", "submit_shortlist", { reads: "A green parrot, 5 zł.", candidates: [] })]) },
    ]);
    await workNext();
    const read = await suggestion(tileIds[1]);
    assert.equal(read.status, "nothing");
    assert.equal(read.readout, "A green parrot, 5 zł.");
    assert.equal((await shortlist(tileIds[1])).length, 0);
  });

  it("forgets the read and the ruled-out stamps when a tile is put back", async () => {
    await parkTiles(userId, collectionId, [tileIds[1]]);
    await returnTilesToQueue(userId, collectionId, [tileIds[1]]);
    assert.equal(await prisma.scanTileSuggestion.count({ where: { tileId: tileIds[1] } }), 0);
    await removeTileCandidate(userId, collectionId, [tileIds[1]], other.id);
    assert.equal(await prisma.scanTileRuledOut.count({ where: { tileId: tileIds[1] } }), 1);
    await parkTiles(userId, collectionId, [tileIds[1]]);
    await returnTilesToQueue(userId, collectionId, [tileIds[1]]);
    assert.equal(await prisma.scanTileRuledOut.count({ where: { tileId: tileIds[1] } }), 0);
  });

  it("puts a read a restart left running back in line", async () => {
    await requestTileSuggestions(userId, collectionId, [tileIds[1]]);
    const row = await claimNextSuggestion(new Date(), collectionId);
    assert.equal(row?.tileId, tileIds[1]);
    assert.equal((await suggestion(tileIds[1])).status, "running");
    assert.equal(await requeueStalledSuggestions({ tileId: tileIds[1] }), 1);
    assert.equal((await suggestion(tileIds[1])).status, "queued");
    await prisma.scanTileSuggestion.deleteMany({ where: { tileId: tileIds[1] } });
  });

  it("puts back the tile a stopping process had in hand, and no other (#3447)", async () => {
    await requestTileSuggestions(userId, collectionId, [tileIds[0], tileIds[1]]);
    const first = (await claimNextSuggestion(new Date(), collectionId))!;
    const second = (await claimNextSuggestion(new Date(), collectionId))!;
    assert.equal(await requeueStalledSuggestions({ tileId: first.tileId }), 1);
    assert.equal((await suggestion(first.tileId)).status, "queued");
    assert.equal((await suggestion(second.tileId)).status, "running");
    await prisma.scanTileSuggestion.deleteMany({ where: { tileId: { in: [tileIds[0], tileIds[1]] } } });
  });

  describe("a process that stalled and comes back to a read another has taken over (#3450)", () => {
    /** The tile queued again and claimed by the second process, whose read is under way. */
    async function takeOver(tileId: string) {
      assert.equal(await requeueStalledSuggestions({ tileId }), 1);
      const row = await claimNextSuggestion(new Date(Date.now() + 1), collectionId);
      assert.equal(row?.tileId, tileId);
      return row!;
    }
    /** Take the read over while request number `n` is with the provider. */
    function takeOverDuringRequest(n: number, tileId: string) {
      const answer = globalThis.fetch;
      let asked = 0;
      globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
        if (++asked === n) await takeOver(tileId);
        return answer(...args);
      }) as typeof fetch;
    }
    const answers = () => [
      { body: message([toolUse("s", "search_catalogue", { text: "Birds" })]) },
      {
        body: message([
          toolUse("a", "submit_shortlist", {
            reads: "A bird.",
            candidates: [{ ref: `st ${other.no}`, likelihood: "most_likely", reason: "Frame." }],
          }),
        ]),
      },
    ];
    async function claimed(): Promise<NonNullable<Awaited<ReturnType<typeof claimNextSuggestion>>>> {
      await prisma.scanTileCandidate.deleteMany({ where: { tileId: tileIds[1] } });
      await prisma.scanTileRuledOut.deleteMany({ where: { tileId: tileIds[1] } });
      await prisma.scanTileSuggestion.deleteMany({ where: { tileId: tileIds[1] } });
      await requestTileSuggestions(userId, collectionId, [tileIds[1]]);
      return (await claimNextSuggestion(new Date(), collectionId))!;
    }
    const spent = () => prisma.aiUsage.count({ where: { tileId: tileIds[1], purpose: "suggest" } });

    it("sends the provider nothing", async () => {
      const row = await claimed();
      const second = await takeOver(row.tileId);
      stubProvider(answers());
      await runSuggestion(row);
      assert.equal(sent.length, 0, "no request is paid for");
      const now = await suggestion(row.tileId);
      assert.equal(now.status, "running");
      assert.deepEqual(now.startedAt, second.startedAt, "the read is still the other process's");
    });

    it("sends no further request, and puts on the ledger what it had spent", async () => {
      const row = await claimed();
      const before = await spent();
      stubProvider(answers());
      takeOverDuringRequest(1, row.tileId);
      await runSuggestion(row);
      assert.equal(sent.length, 1);
      assert.equal((await suggestion(row.tileId)).status, "running");
      assert.equal(await spent(), before + 1);
    });

    it("says nothing on the other process's read, nor takes away what that one says (#3451)", async () => {
      const row = await claimed();
      const second = await takeOver(row.tileId);
      await setReadProgress(row, "the process that stalled");
      assert.equal((await suggestion(row.tileId)).progress, null);
      await setReadProgress(second, "reading the picture…");
      stubProvider(answers());
      await runSuggestion(row);
      assert.equal((await suggestion(row.tileId)).progress, "reading the picture…");
    });

    it("drops its answer, and the other process's lands", async () => {
      const row = await claimed();
      stubProvider(answers());
      takeOverDuringRequest(2, row.tileId);
      await runSuggestion(row);
      assert.equal(sent.length, 2);
      const taken = await suggestion(row.tileId);
      assert.equal(taken.status, "running");
      assert.deepEqual(await shortlist(row.tileId), []);
      stubProvider(answers());
      await runSuggestion({ ...row, startedAt: taken.startedAt! });
      assert.equal((await suggestion(row.tileId)).status, "done");
      assert.deepEqual((await shortlist(row.tileId)).map((r) => r.stampId), [other.id]);
      await prisma.scanTileSuggestion.deleteMany({ where: { tileId: row.tileId } });
    });
  });

  it("queues nothing on a cut when tiles are read on demand", async () => {
    await updateAiSuggestionSettings(userId, collectionId, { runWhen: "on_demand" });
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    const fresh = await prisma.scanTile.findMany({ where: { frontSheetId: sheet.id }, select: { id: true } });
    assert.equal(await prisma.scanTileSuggestion.count({ where: { tileId: { in: fresh.map((t) => t.id) } } }), 0);
  });
});
