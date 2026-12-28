import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-condition-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "./owner-db";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, listScans, resolveTileMarkFlag, setTileMarks, uploadSheet } from "../../src/lib/scan-sheets";
import type { Box } from "../../src/lib/scan-boxes";
import { getAiSuggestionStatus, saveAiApiKey, updateAiSuggestionSettings } from "../../src/lib/ai-suggestions/settings";
import { requestConditionChecks } from "../../src/lib/ai-suggestions/requests";
import { enqueueConditionReads } from "../../src/lib/ai-suggestions/queue";
import { classOf, PRIORITY_OF } from "../../src/lib/platform/job-classes";
import { proposeConditionTraits } from "../../src/lib/ai-suggestions/condition-fill";
import { getStampConditions, saveConditionExpectations } from "../../src/lib/conditions";
import { conditionFlags, expectationsFromColumns, parseSideRead } from "../../src/lib/condition-traits";
import { tileMarkCheck } from "../../src/lib/tile-mark-check";
import { claimNextConditionRead, requeueStalledConditionReads, runConditionRead } from "./fixtures/ai-claims";

// The condition mark check (#3425; ADR-0089 §17): a cut queues its tiles, the worker reads what is
// seen with Haiku and asks Sonnet only when the mark is contradicted outright, a mark change is
// compared at no cost, a back cut reads the back alone, and Fill from names proposes without
// saving. Nothing reaches the provider: `globalThis.fetch` answers in order.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
const HAIKU = "claude-haiku-5-5";
const SONNET = "claude-sonnet-5-6";
const USAGE = { input_tokens: 2000, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

type SentBody = {
  model: string;
  messages: { content: { type: string; text?: string }[] }[];
  output_config?: { format?: { type: string } };
};
let sent: SentBody[] = [];

function answer(value: unknown) {
  return {
    id: `msg_${sent.length}`,
    type: "message",
    role: "assistant",
    model: HAIKU,
    content: [{ type: "text", text: JSON.stringify(value) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: USAGE,
  };
}

function stubProvider(bodies: unknown[]): void {
  sent = [];
  const queue = [...bodies];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as SentBody);
    const next = queue.shift();
    if (!next) throw new Error("The test provider has no more answers.");
    return new Response(JSON.stringify(next), {
      status: 200,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

const seen = (value: string, clear = true, where = "") => ({ seen: value, clear, where });
const front = (postmark: string) => ({
  postmark: seen(postmark, true, postmark === "present" ? "round black, right half" : ""),
  onPiece: seen("none"),
  perfin: seen("none"),
  overprint: null,
});

describe("The condition mark check (#3425)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let batchNo: number;
  let mnh: string;
  let used: string;
  let tileIds: string[];

  const BOXES: Box[] = [0, 1, 2].map((i) => ({ x: 50 + i * 300, y: 50, w: 236, h: 354 }));

  async function card(): Promise<Buffer> {
    return sharp({ create: { width: 1000, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite(
        await Promise.all(
          BOXES.map(async (box, i) => ({
            input: await sharp({ create: { width: box.w, height: box.h, channels: 3, background: { r: 60 + i * 50, g: 90, b: 160 } } })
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

  async function workNext(): Promise<string | null> {
    const row = await claimNextConditionRead(new Date(), collectionId);
    if (!row) return null;
    await runConditionRead(row);
    return row.tileId;
  }

  async function readRow(tileId: string) {
    return prisma.scanTileConditionRead.findUnique({ where: { tileId } });
  }

  async function ledger(tileId: string) {
    return (
      await prisma.aiUsage.findMany({ where: { tileId }, orderBy: { createdAt: "asc" }, select: { purpose: true, model: true } })
    ).map((r) => [r.purpose, r.model]);
  }

  before(async () => {
    userId = `test-user-ai-condition-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-condition-${ts}`, name: "AI condition", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
    mnh = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", symbol: "**", sortOrder: 0 },
      })
    ).id;
    used = (await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 } })).id;
    await prisma.stampCondition.create({ data: { collectionId, name: "Michel EF", abbreviation: "EF", sortOrder: 2, priceOnly: true } });
    await saveConditionExpectations(userId, collectionId, [
      { id: mnh, expectations: { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" }, fromNames: false },
      { id: used, expectations: { postmark: "present", onPiece: "no", perfin: "any", gum: "any", hinge: "any" }, fromNames: false },
    ]);

    purchaseId = (await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" })).id;
    await createLot(userId, collectionId, purchaseId, 100);
    stubProvider([answer("ok")]);
    await saveAiApiKey(userId, collectionId, KEY);
    globalThis.fetch = realFetch;
    // Tile reads (#3181) stay out of it: only the condition check is worked here.
    await updateAiSuggestionSettings(userId, collectionId, { runWhen: "on_demand" });
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.scanTile.deleteMany({ where: { collectionId } });
    await prisma.scanSheet.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("queues every tile of a front cut", async () => {
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    batchNo = sheet.batchNo;
    await commitCut(userId, collectionId, sheet.id, BOXES);
    tileIds = (await prisma.scanTile.findMany({ where: { purchaseId }, orderBy: { position: "asc" }, select: { id: true } })).map((t) => t.id);
    assert.equal(tileIds.length, 3);
    const rows = await prisma.scanTileConditionRead.findMany({ where: { collectionId }, select: { tileId: true, status: true } });
    assert.deepEqual(rows.map((r) => r.status).sort(), ["queued", "queued", "queued"]);
  });

  it("puts back the tile a stopping process had in hand, and no other (#3447)", async () => {
    const first = (await claimNextConditionRead(new Date(), collectionId))!;
    const second = (await claimNextConditionRead(new Date(), collectionId))!;
    assert.equal(await requeueStalledConditionReads({ tileId: first.tileId }), 1);
    assert.equal((await readRow(first.tileId))?.status, "queued");
    assert.equal((await readRow(second.tileId))?.status, "running");
    assert.equal(await requeueStalledConditionReads({ tileId: second.tileId }), 1);
    await prisma.scanTileConditionRead.updateMany({ where: { collectionId }, data: { attempts: 0 } });
  });

  it("waits as long as the provider says when the key is asked too much, with all the collection's tiles (#3724)", async () => {
    let requests = 0;
    globalThis.fetch = (async () => {
      requests += 1;
      return new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Too many requests" } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after-ms": "1", "retry-after": "40" },
      });
    }) as typeof fetch;
    const asked = Date.now();
    assert.notEqual(await workNext(), null);
    assert.equal(requests, 3, "the client's own two tries first");
    for (const row of await prisma.scanTileConditionRead.findMany({ where: { collectionId } })) {
      assert.deepEqual([row.status, row.attempts], ["queued", 0], "it is no try of the tile's");
      const wait = row.notBefore!.getTime() - asked;
      assert.ok(wait >= 40_000 && wait < 60_000, `until ${row.notBefore?.toISOString()}`);
    }
    assert.equal(await workNext(), null, "no other is sent to be told the same");
    await prisma.scanTileConditionRead.updateMany({ where: { collectionId }, data: { notBefore: null } });
  });

  it("reads the front with Haiku, and asks Sonnet only when the mark is contradicted outright", async () => {
    const [a, b, c] = tileIds;
    await setTileMarks(userId, collectionId, [a], { conditionId: mnh });
    // a: marked MNH, a postmark is seen — Haiku, then Sonnet agrees.
    stubProvider([answer({ front: front("present"), back: null }), answer({ front: front("present"), back: null })]);
    assert.equal(await workNext(), a);
    assert.deepEqual(sent.map((s) => s.model), [HAIKU, SONNET]);
    assert.equal(sent[0].output_config?.format?.type, "json_schema");
    assert.equal(sent[0].messages[0].content.filter((p) => p.type === "image").length, 1);
    const rowA = await readRow(a);
    assert.equal(rowA?.status, "done");
    assert.equal(parseSideRead(rowA?.front)?.model, HAIKU);
    assert.equal(parseSideRead(rowA?.frontSecond)?.model, SONNET);
    assert.equal(parseSideRead(rowA?.back), null);
    assert.deepEqual(await ledger(a), [
      ["condition", HAIKU],
      ["condition", SONNET],
    ]);
    const conditions = await getStampConditions(userId, collectionId);
    const flags = conditionFlags({
      expectations: conditions.find((x) => x.id === mnh)!.expectations,
      reads: {
        front: parseSideRead(rowA?.front),
        frontSecond: parseSideRead(rowA?.frontSecond),
        back: null,
        backSecond: null,
      },
      pictures: { front: parseSideRead(rowA?.front)!.picture, back: null },
      dismissed: [],
      askSecond: true,
    });
    assert.deepEqual(flags.map((f) => [f.trait, f.level]), [["postmark", "red"]]);

    // b: unmarked, nothing seen — one Haiku read. c: unmarked, a postmark — still one read.
    stubProvider([answer({ front: front("none"), back: null })]);
    assert.equal(await workNext(), b);
    stubProvider([answer({ front: front("present"), back: null })]);
    assert.equal(await workNext(), c);
    assert.deepEqual(sent.map((s) => s.model), [HAIKU]);
    assert.equal(await workNext(), null);
  });

  it("compares a changed mark at no cost, and asks Sonnet only for a side it has not read", async () => {
    const [, b, c] = tileIds;
    // b marked MNH: nothing seen contradicts it — nothing is queued.
    await setTileMarks(userId, collectionId, [b], { conditionId: mnh });
    assert.equal((await readRow(b))?.status, "done");
    // c marked U: agrees with the postmark seen — nothing is queued.
    await setTileMarks(userId, collectionId, [c], { conditionId: used });
    assert.equal((await readRow(c))?.status, "done");
    // c marked MNH: contradicts the postmark outright, and Sonnet has not read c — queued, Sonnet only.
    await setTileMarks(userId, collectionId, [c], { conditionId: mnh });
    assert.equal((await readRow(c))?.status, "queued");
    stubProvider([answer({ front: front("none"), back: null })]);
    assert.equal(await workNext(), c);
    assert.deepEqual(sent.map((s) => s.model), [SONNET]);
    // Sonnet did not see it: the second read is kept, and nothing more is asked.
    assert.equal(parseSideRead((await readRow(c))?.frontSecond)?.model, SONNET);
    await setTileMarks(userId, collectionId, [c], { conditionId: used });
    await setTileMarks(userId, collectionId, [c], { conditionId: mnh });
    assert.equal((await readRow(c))?.status, "done");
  });

  it("reads the back alone once a back is cut and paired", async () => {
    const back = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "back", batchNo });
    await commitCut(userId, collectionId, back.id, BOXES);
    const queued = await prisma.scanTileConditionRead.findMany({ where: { collectionId, status: "queued" }, select: { tileId: true } });
    assert.equal(queued.length, 3);
    stubProvider([answer({ front: null, back: { gum: seen("present"), hinge: seen("none") } })]);
    const tileId = await workNext();
    assert.ok(tileId);
    assert.deepEqual(sent.map((s) => s.model), [HAIKU]);
    const parts = sent[0].messages[0].content;
    assert.equal(parts.filter((p) => p.type === "image").length, 1);
    assert.match(parts.find((p) => p.type === "text")?.text ?? "", /front is not sent/);
    const row = await readRow(tileId!);
    assert.ok(parseSideRead(row?.back));
    assert.ok(parseSideRead(row?.front), "the front read is kept");
  });

  it("waits as nobody's after a cut, and goes ahead once somebody asks for it (#3623)", async () => {
    const classes = async () =>
      (await prisma.scanTileConditionRead.findMany({ where: { collectionId, status: "queued" }, select: { priority: true } }))
        .map(({ priority }) => classOf(priority));
    // Those that wait were queued by the cut of the back.
    const waiting = await classes();
    assert.ok(waiting.length > 0);
    assert.deepEqual(new Set(waiting), new Set(["background"]));
    assert.equal(await enqueueConditionReads(collectionId, { purchaseId }), 0, "they are in line already");
    assert.deepEqual(await classes(), waiting.map(() => "soon"));
    assert.equal(await enqueueConditionReads(collectionId, { purchaseId }, "background"), 0);
    assert.deepEqual(await classes(), waiting.map(() => "soon"), "and never fall back");
  });

  it("queues nothing with the check switched off, or the back not sent", async () => {
    await prisma.scanTileConditionRead.updateMany({ where: { collectionId }, data: { status: "done", back: undefined } });
    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: false });
    assert.equal(await enqueueConditionReads(collectionId, { purchaseId }), 0);
    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: true, conditionSendBack: false });
    // The backs not yet read are not wanted when the back is not sent.
    assert.equal(await enqueueConditionReads(collectionId, { purchaseId }), 0);
    await updateAiSuggestionSettings(userId, collectionId, { conditionSendBack: true });
    assert.ok((await enqueueConditionReads(collectionId, { purchaseId })) > 0);
  });

  it("proposes traits from the names without saving, and saves what the collector saves", async () => {
    stubProvider([
      answer({
        conditions: [
          { index: 1, postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" },
          { index: 2, postmark: "present", onPiece: "no", perfin: "any", gum: "any", hinge: "any" },
        ],
      }),
    ]);
    await saveConditionExpectations(userId, collectionId, [
      { id: mnh, expectations: { postmark: "any", onPiece: "any", perfin: "any", gum: "any", hinge: "any" }, fromNames: false },
    ]);
    const result = await proposeConditionTraits(userId, collectionId);
    assert.ok(result.ok);
    assert.deepEqual(
      result.proposals.map((p) => [p.conditionId, p.expectations.postmark]),
      [
        [mnh, "none"],
        [used, "present"],
      ]
    );
    // The price column was not sent.
    const text = sent[0].messages[0].content.find((p) => p.type === "text")?.text ?? "";
    assert.match(text, /Mint Never Hinged \(MNH\), symbol \*\*/);
    assert.doesNotMatch(text, /Michel EF/);
    const before = await prisma.stampCondition.findUniqueOrThrow({ where: { id: mnh } });
    assert.equal(expectationsFromColumns(before).postmark, "any");
    assert.deepEqual(
      (await prisma.aiUsage.findMany({ where: { collectionId, tileId: null }, select: { purpose: true } })).map((r) => r.purpose),
      ["condition"]
    );

    await saveConditionExpectations(userId, collectionId, [{ id: mnh, expectations: result.proposals[0].expectations, fromNames: true }]);
    const after = (await getStampConditions(userId, collectionId)).find((x) => x.id === mnh)!;
    assert.equal(after.expectations.postmark, "none");
    assert.equal(after.expectFromNames, true);
  });

  it("refuses a price column", async () => {
    const ef = await prisma.stampCondition.findFirstOrThrow({ where: { collectionId, priceOnly: true } });
    await assert.rejects(
      saveConditionExpectations(userId, collectionId, [{ id: ef.id, expectations: {}, fromNames: false }]),
      /not found/
    );
  });

  // ── Showing it on the card (#3426) ───────────────────────────────────────────────────────────

  async function tileOnCard(tileId: string) {
    const data = await listScans(userId, { collectionId, purchaseId });
    const tile = data.batches.flatMap((b) => b.tiles).find((t) => t.id === tileId);
    assert.ok(tile);
    return { data, tile };
  }

  async function outcomes(tileId: string) {
    return (
      await prisma.aiUsage.findMany({ where: { tileId, purpose: "condition" }, orderBy: { createdAt: "asc" }, select: { outcome: true } })
    ).map((r) => r.outcome);
  }

  it("hands the card each waiting tile's current reads and the display switches", async () => {
    const [a] = tileIds;
    const { data, tile } = await tileOnCard(a);
    assert.deepEqual(data.conditionCheck, { askSecond: true, showWeaker: false });
    assert.equal(tile.conditionCheck?.reads.front?.model, HAIKU);
    assert.equal(tile.conditionCheck?.reads.frontSecond?.model, SONNET);
    assert.deepEqual(tile.conditionCheck?.settings, { askSecond: true, showWeaker: false });
    assert.equal(tile.conditionCheck?.backScanned, true);
    // The client's comparison: MNH with a postmark both models saw is red, and U fits.
    const conditions = new Map(
      (await getStampConditions(userId, collectionId)).map((c) => [c.id, { id: c.id, abbreviation: c.abbreviation, name: c.name, expectations: c.expectations }])
    );
    const check = tileMarkCheck(tile, conditions, data.conditionCheck ?? null);
    assert.equal(check?.level, "red");
    assert.deepEqual(check?.fits.map((c) => c.id), [used]);

    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: false });
    const off = await tileOnCard(a);
    assert.equal(off.data.conditionCheck, null);
    assert.equal(off.tile.conditionCheck, null);
    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: true });
  });

  it("keeps a mark on Mark is right, and notes only the first answer in the ledger", async () => {
    const [a] = tileIds;
    await resolveTileMarkFlag(userId, collectionId, a, { keep: ["postmark"], red: true });
    assert.deepEqual((await readRow(a))?.dismissed, ["postmark"]);
    assert.deepEqual((await outcomes(a)).filter(Boolean), ["kept"]);
    assert.equal((await outcomes(a)).at(-1), "kept", "on the latest read");
    const { tile } = await tileOnCard(a);
    assert.deepEqual(tile.conditionCheck?.dismissed, ["postmark"]);
    // A second answer on the same tile changes the mark but not what was counted.
    await resolveTileMarkFlag(userId, collectionId, a, { changeTo: used, red: true });
    assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: a } })).markConditionId, used);
    assert.deepEqual((await outcomes(a)).filter(Boolean), ["kept"]);
  });

  it("changes the mark on Change to, counting it only for a red frame", async () => {
    const [, b, c] = tileIds;
    await resolveTileMarkFlag(userId, collectionId, c, { changeTo: used, red: true });
    assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: c } })).markConditionId, used);
    assert.equal((await outcomes(c)).at(-1), "changed");
    await resolveTileMarkFlag(userId, collectionId, b, { changeTo: used, red: false });
    assert.ok((await outcomes(b)).every((o) => o === null));
  });

  it("refuses an unknown trait, a stranger and a tile already dealt with", async () => {
    const [a] = tileIds;
    await assert.rejects(resolveTileMarkFlag(userId, collectionId, a, { keep: ["colour"], red: false }), /traits/);
    await assert.rejects(resolveTileMarkFlag("someone-else", collectionId, a, { keep: ["postmark"], red: false }));
    await prisma.scanTile.update({ where: { id: a }, data: { state: "discarded" } });
    await assert.rejects(resolveTileMarkFlag(userId, collectionId, a, { keep: ["postmark"], red: false }), /dealt with/);
    await prisma.scanTile.update({ where: { id: a }, data: { state: "unidentified" } });
  });

  it("a process that stalled sends and writes nothing for a read another has taken over (#3450)", async () => {
    const [a] = tileIds;
    const before = (await readRow(a))!;
    const usage = (await ledger(a)).length;
    // A front read of another picture, so both processes have something to read.
    const stale = { ...(before.front as Record<string, unknown>), picture: "another" };
    await prisma.scanTileConditionRead.update({ where: { tileId: a }, data: { status: "queued", priority: PRIORITY_OF.soon, front: stale as object } });
    const claim = async () => (await claimNextConditionRead(new Date(), collectionId))!;
    const takeOver = async () => {
      assert.equal(await requeueStalledConditionReads({ tileId: a }), 1);
      await new Promise((resolve) => setTimeout(resolve, 2));
      return claim();
    };

    const stalled = await claim();
    assert.equal(stalled.tileId, a);
    const second = await takeOver();
    stubProvider([]);
    await runConditionRead(stalled);
    assert.equal(sent.length, 0, "no request is paid for");

    // Taken over while its request is with the provider: the answer is dropped, the cost is not.
    stubProvider([answer({ front: front("present"), back: null })]);
    const provider = globalThis.fetch;
    let third: typeof second | undefined;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      third = await takeOver();
      return provider(...args);
    }) as typeof fetch;
    await runConditionRead(second);
    assert.equal(sent.length, 1);
    const row = (await readRow(a))!;
    assert.equal(row.status, "running");
    assert.deepEqual(row.startedAt, third!.startedAt, "the read is still the third claim's");
    assert.deepEqual(row.front, stale);
    assert.equal((await ledger(a)).length, usage + 1);

    await prisma.scanTileConditionRead.update({
      where: { tileId: a },
      data: { status: before.status, front: before.front as object, startedAt: before.startedAt },
    });
    await prisma.aiUsage.deleteMany({ where: { tileId: a, createdAt: { gt: second.startedAt } } });
  });

  // ── Check marks and the precision (#3427) ────────────────────────────────────────────────────

  it("Check marks queues only waiting tiles never read, and nothing when the check is off", async () => {
    const [a, b, c] = tileIds;
    await prisma.scanTileConditionRead.updateMany({ where: { collectionId }, data: { status: "done" } });
    await prisma.scanTileConditionRead.delete({ where: { tileId: b } });
    await prisma.scanTile.update({ where: { id: c }, data: { state: "discarded" } });
    await prisma.scanTileConditionRead.delete({ where: { tileId: c } });

    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: false });
    await assert.rejects(requestConditionChecks(userId, collectionId, [a, b, c]), /switched off/);
    assert.equal(await prisma.scanTileConditionRead.count({ where: { collectionId, status: "queued" } }), 0);
    await updateAiSuggestionSettings(userId, collectionId, { checkConditionMarks: true });

    assert.equal(await requestConditionChecks(userId, collectionId, [a, b, c]), 1);
    const queued = await prisma.scanTileConditionRead.findMany({ where: { collectionId, status: "queued" }, select: { tileId: true } });
    assert.deepEqual(queued.map((r) => r.tileId), [b]);
    await assert.rejects(requestConditionChecks("someone-else", collectionId, [b]));
    await prisma.scanTile.update({ where: { id: c }, data: { state: "unidentified" } });
  });

  it("counts the month's condition checks and the red frames answered", async () => {
    const status = await getAiSuggestionStatus(userId, collectionId);
    assert.equal(status.thisMonth.conditionTiles, 3);
    assert.ok(status.thisMonth.conditionMicroUsd > 0);
    assert.equal(status.thisMonth.conditionChanged, 1);
    assert.equal(status.thisMonth.conditionKept, 1);
    // Condition reads are not tile reads: the hit rate is untouched.
    assert.equal(status.thisMonth.tiles, 0);
  });
});
