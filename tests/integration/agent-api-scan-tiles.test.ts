import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { commitCut, uploadSheet } from "../../src/lib/scan-sheets";
import { identifyTileAsNewCopy } from "../../src/lib/scan-tiles";
import type { Box } from "../../src/lib/scan-boxes";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { DELETE, GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-agent-tiles-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// **Card-scan tiles through the agent API (#3158), driven through the real route.**
//
// The owner's 2026-12-13 decision as a sequence of calls: an assistant lists a card's open tiles,
// looks at one, puts stamps on its shortlist (*It could be*) — never identifying it — and, on a tile
// the collector has already identified, makes a blind shortlist that the app scores against the
// stamp the tile became.

const ts = Date.now();

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const HANDLERS = { GET, POST, PATCH, DELETE };

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

async function call(token: string, method: Method, pathAndQuery: string, body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${pathAndQuery}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, {
    params: Promise.resolve({ path: pathAndQuery.split("?")[0].split("/").filter(Boolean) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, method: Method, pathAndQuery: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, pathAndQuery, body);
  assert.equal(answer.status, 200, `${method} ${pathAndQuery} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, method: Method, pathAndQuery: string, body?: unknown) {
  const answer = await call(token, method, pathAndQuery, body);
  assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
  return { status: answer.status, error: (answer.body as ApiErrorBody).error };
}

function query(values: Record<string, string | readonly string[]>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    for (const item of typeof value === "string" ? [value] : value) params.append(name, item);
  }
  return `?${params.toString()}`;
}

interface StampRef {
  stampId: string;
  stampNo?: number;
  catalogNumbers?: string[];
}

interface TileRow {
  id: string;
  batch: number;
  position: number;
  state: string;
  sides: string[];
  boxMm?: { width: number; height: number };
  candidates?: StampRef[];
  identifiedAs?: StampRef & { copyId: string };
  perforation?: { status: string; value?: string };
}

interface TileList {
  items: TileRow[];
  total: number;
}

interface PictureAnswer {
  pictures: { mimeType: string; data: string; label?: string }[];
  [field: string]: unknown;
}

describe("card-scan tiles through the agent API (#3158)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  let conditionId: string;
  let purchaseId: string;
  let tileIds: string[];
  let umbrella: string;
  let variantA: string;
  let variantB: string;
  let other: string;
  let foreignStamp: string;

  // Three pieces on a black card, at 1200 dpi: 236 × 354 px is 5.0 × 7.5 mm.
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

  before(async () => {
    userId = `test-user-agenttiles-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User agenttiles-${ts}`,
        email: `test-agenttiles-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-agenttiles-${ts}`, name: "Agent tiles", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;

    // Mi 300 with two variants under it, and Mi 301 on its own.
    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const stamp = async (number: string, parentId: string | null = null) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            parentId,
            name: `Birds ${number}`,
            catalogNumbers: { create: { catalogVendorId: michel.id, number } },
          },
        })
      ).id;
    umbrella = await stamp("300");
    variantA = await stamp("300a", umbrella);
    variantB = await stamp("300b", umbrella);
    other = await stamp("301");

    const otherCollection = await prisma.collection.create({
      data: { slug: `col-agenttiles-other-${ts}`, name: "Other", baseCurrency: "EUR", ownerId: userId },
    });
    foreignStamp = (await prisma.stamp.create({ data: { collectionId: otherCollection.id, name: "Elsewhere" } })).id;

    const purchase = await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    purchaseId = purchase.id;
    await createLot(userId, collectionId, purchaseId, 100);
    const sheet = await uploadSheet(userId, { collectionId, purchaseId }, { source: await card(), mime: "image/png", side: "front" });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    tileIds = (
      await prisma.scanTile.findMany({ where: { purchaseId }, orderBy: { position: "asc" }, select: { id: true } })
    ).map((tile) => tile.id);

    token = (await createAssistantToken(userId, collectionId, { label: "tiles", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (await createAssistantToken(userId, collectionId, { label: "tiles, read", scope: "read", kind: "agent" }))
      .token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("is in the tool list: three writes and four reads", () => {
    const tools = buildToolList(OPERATIONS).map((tool) => tool.name);
    const byName = new Map(OPERATIONS.map((operation) => [operation.name, operation]));
    for (const [name, writes] of [
      ["list_scan_tiles", false],
      ["get_scan_tile_image", false],
      ["get_stamp_images", false],
      ["check_tile_shortlists", false],
      ["add_tile_candidates", true],
      ["remove_tile_candidates", true],
      ["set_tile_perforation", true],
    ] as const) {
      assert.ok(tools.includes(name), `${name} is not an MCP tool`);
      assert.equal(byName.get(name)?.writes, writes, name);
    }
  });

  it("lists a card's open tiles with their place, sides and box in millimetres", async () => {
    const list = await ok<TileList>(token, "GET", `/scan-tiles${query({ purchase_id: purchaseId })}`);
    assert.equal(list.total, 3);
    assert.deepEqual(
      list.items.map((tile) => tile.id),
      tileIds
    );
    assert.ok(list.items.every((tile) => tile.state === "waiting"));
    assert.deepEqual(list.items[0].sides, ["front"]);
    assert.deepEqual(list.items[0].boxMm, { width: 5, height: 7.5 });
    const batch = list.items[0].batch;
    assert.equal(
      (await ok<TileList>(token, "GET", `/scan-tiles${query({ purchase_id: purchaseId, batch: String(batch) })}`)).total,
      3
    );
    const noPurchase = await refused(token, "GET", `/scan-tiles${query({ batch: String(batch) })}`);
    assert.equal(noPurchase.status, 400);
    const badState = await refused(token, "GET", `/scan-tiles${query({ state: "parked" })}`);
    assert.ok(badState.error.accepted?.includes("set_aside"));
  });

  it("shows a tile's front as a picture, reduced to the edge asked for, and refuses a side it has not got", async () => {
    const answer = await ok<PictureAnswer>(
      readOnlyToken,
      "GET",
      `/scan-tiles/${tileIds[0]}/image${query({ max_edge: "200" })}`
    );
    assert.equal(answer.tileId, tileIds[0]);
    assert.equal(answer.side, "front");
    assert.equal(answer.reduced, true);
    assert.equal(answer.pictures.length, 1);
    const meta = await sharp(Buffer.from(answer.pictures[0].data, "base64")).metadata();
    assert.ok(Math.max(meta.width ?? 0, meta.height ?? 0) <= 200, `picture is ${meta.width}×${meta.height}`);
    assert.equal(answer.pictures[0].mimeType, "image/webp");

    const back = await refused(token, "GET", `/scan-tiles/${tileIds[0]}/image${query({ side: "back" })}`);
    assert.equal(back.status, 400);
    const tooBig = await refused(token, "GET", `/scan-tiles/${tileIds[0]}/image${query({ max_edge: "5000" })}`);
    assert.equal(tooBig.status, 400);
    const unknown = await refused(token, "GET", "/scan-tiles/no-such-tile/image");
    assert.equal(unknown.status, 404);
  });

  it("puts stamps on an open tile's shortlist, best first, and takes them off — through the screen's own writes", async () => {
    const added = await ok<{ candidates: StampRef[] }>(token, "POST", `/scan-tiles/${tileIds[1]}/candidates`, {
      stamps: ["Mi 301", "Mi 300a"],
    });
    assert.deepEqual(added.candidates.map((c) => c.stampId), [other, variantA]);
    assert.deepEqual(added.candidates[0].catalogNumbers, ["Mi 301"]);

    // Again, with one already there: no repeat, and the earlier one keeps its place.
    const again = await ok<{ candidates: StampRef[] }>(token, "POST", `/scan-tiles/${tileIds[1]}/candidates`, {
      stamps: ["Mi 301", "Mi 300b"],
    });
    assert.deepEqual(again.candidates.map((c) => c.stampId), [other, variantA, variantB]);

    // What the screen reads is the same shortlist.
    const rows = await prisma.scanTileCandidate.findMany({ where: { tileId: tileIds[1] }, select: { stampId: true } });
    assert.equal(rows.length, 3);
    const listed = await ok<TileList>(token, "GET", `/scan-tiles${query({ purchase_id: purchaseId })}`);
    assert.deepEqual(
      listed.items.find((tile) => tile.id === tileIds[1])?.candidates?.map((c) => c.stampId),
      [other, variantA, variantB]
    );

    const removed = await ok<{ candidates: StampRef[] }>(
      token,
      "DELETE",
      `/scan-tiles/${tileIds[1]}/candidates${query({ stamps: ["Mi 300b", "Mi 300"] })}`
    );
    assert.deepEqual(removed.candidates.map((c) => c.stampId), [other, variantA]);

    // Nothing became a copy.
    const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[1] }, select: { state: true, itemId: true } });
    assert.deepEqual(tile, { state: "unidentified", itemId: null });
  });

  it("states a tile's perforation, and takes the collector's correction of it (#3805)", async () => {
    // These pieces are cut to their very edge, so there is nothing to measure against.
    const before = await ok<PictureAnswer>(token, "GET", `/scan-tiles/${tileIds[2]}/image${query({ max_edge: "200" })}`);
    assert.deepEqual(before.perforation, { status: "unreadable" });

    const corrected = { status: "corrected", value: "comb 11½ x 11" };
    assert.deepEqual(
      await ok(token, "PATCH", `/scan-tiles/${tileIds[2]}/perforation`, { perforation: "comb 11½ x 11" }),
      { tileId: tileIds[2], perforation: corrected }
    );
    const listed = await ok<TileList>(token, "GET", `/scan-tiles${query({ purchase_id: purchaseId })}`);
    assert.deepEqual(listed.items.find((tile) => tile.id === tileIds[2])?.perforation, corrected);

    for (const [body, sentence] of [
      [{ perforation: "about 12" }, /as a catalogue does/],
      [{}, /one of the two/],
      [{ perforation: "12", clear: true }, /one of the two/],
    ] as const) {
      const answer = await refused(token, "PATCH", `/scan-tiles/${tileIds[2]}/perforation`, body);
      assert.equal(answer.status, 400);
      assert.match(answer.error.message, sentence);
    }
    assert.equal((await refused(readOnlyToken, "PATCH", `/scan-tiles/${tileIds[2]}/perforation`, { clear: true })).status, 403);
    assert.equal((await refused(token, "PATCH", "/scan-tiles/no-such-tile/perforation", { clear: true })).status, 404);

    assert.deepEqual(await ok(token, "PATCH", `/scan-tiles/${tileIds[2]}/perforation`, { clear: true }), {
      tileId: tileIds[2],
      perforation: { status: "unreadable" },
    });
  });

  it("refuses another collection's stamp, an unknown number and a read-only token", async () => {
    const foreign = await refused(token, "POST", `/scan-tiles/${tileIds[2]}/candidates`, { stamps: [foreignStamp] });
    assert.equal(foreign.status, 400);
    const unknown = await refused(token, "POST", `/scan-tiles/${tileIds[2]}/candidates`, { stamps: ["Mi 999"] });
    assert.equal(unknown.status, 400);
    const readOnly = await refused(readOnlyToken, "POST", `/scan-tiles/${tileIds[2]}/candidates`, { stamps: ["Mi 301"] });
    assert.equal(readOnly.status, 403);
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: tileIds[2] } }), 0);
  });

  it("on an identified tile: hides the answer unless asked, shows its picture from the copy, and keeps the shortlist closed", async () => {
    await identifyTileAsNewCopy(userId, collectionId, tileIds[0], { stampId: variantA, conditionId });

    const blind = await ok<TileList>(token, "GET", `/scan-tiles${query({ state: "identified" })}`);
    assert.deepEqual(blind.items.map((tile) => [tile.id, tile.state]), [[tileIds[0], "identified"]]);
    assert.equal(blind.items[0].identifiedAs, undefined);

    const answered = await ok<TileList>(token, "GET", `/scan-tiles${query({ state: "identified", with_answers: "true" })}`);
    assert.equal(answered.items[0].identifiedAs?.stampId, variantA);
    assert.deepEqual(answered.items[0].identifiedAs?.catalogNumbers, ["Mi 300a"]);

    const picture = await ok<PictureAnswer>(token, "GET", `/scan-tiles/${tileIds[0]}/image`);
    assert.equal(picture.state, "identified");
    assert.equal(picture.pictures.length, 1);

    const closed = await refused(token, "POST", `/scan-tiles/${tileIds[0]}/candidates`, { stamps: ["Mi 301"] });
    assert.equal(closed.status, 400);
    assert.match(closed.error.message, /identified/);
  });

  it("shows the candidates' main pictures, naming a stamp that has none", async () => {
    // The identification seeded Mi 300a's main picture from the tile's front.
    const answer = await ok<PictureAnswer & { stamps: { stampId: string; picture: boolean }[] }>(
      token,
      "GET",
      `/stamp-images${query({ stamps: ["Mi 300a", "Mi 301"], max_edge: "100" })}`
    );
    assert.deepEqual(
      answer.stamps.map((s) => [s.stampId, s.picture]),
      [
        [variantA, true],
        [other, false],
      ]
    );
    assert.equal(answer.pictures.length, 1);
    assert.match(answer.pictures[0].label ?? "", /Mi 300a/);
    const meta = await sharp(Buffer.from(answer.pictures[0].data, "base64")).metadata();
    assert.ok(Math.max(meta.width ?? 0, meta.height ?? 0) <= 100);

    const tooMany = await refused(
      token,
      "GET",
      `/stamp-images${query({ stamps: Array.from({ length: 9 }, (_, i) => `st ${i + 1}`) })}`
    );
    assert.equal(tooMany.status, 400);
  });

  it("scores blind shortlists against what the tiles became: the exact stamp, its variant tree, and the totals", async () => {
    interface Checked {
      results: { index: number; status: string; exactRank?: number | null; treeRank?: number | null; answer?: StampRef; reason?: string }[];
      totals: { scored: number; exact: Record<string, { count: number; percent: number }>; tree: Record<string, { count: number; percent: number }> };
      statuses: { scored: number; refused: number };
    }
    const checked = await ok<Checked>(
      readOnlyToken,
      "POST",
      "/scan-tiles/shortlist-check",
      {
        entries: [
          `tile_id=${tileIds[0]}; stamps=Mi 301, Mi 300b, Mi 300a`,
          `tile_id=${tileIds[0]}; stamps=Mi 301`,
          `tile_id=${tileIds[1]}; stamps=Mi 301`,
          "stamps=Mi 301",
          `tile_id=${tileIds[0]}; stamps=Mi 999`,
        ],
      }
    );
    assert.deepEqual(
      checked.results.map((r) => [r.index, r.status]),
      [
        [0, "scored"],
        [1, "scored"],
        [2, "refused"],
        [3, "refused"],
        [4, "refused"],
      ]
    );
    assert.equal(checked.results[0].exactRank, 3);
    assert.equal(checked.results[0].treeRank, 2);
    assert.equal(checked.results[0].answer?.stampId, variantA);
    assert.equal(checked.results[1].exactRank, null);
    assert.equal(checked.results[1].treeRank, null);
    assert.match(checked.results[2].reason ?? "", /waiting/);
    assert.equal(checked.totals.scored, 2);
    assert.deepEqual(checked.totals.exact.top3, { count: 1, percent: 50 });
    assert.deepEqual(checked.totals.tree.top1, { count: 0, percent: 0 });
    assert.deepEqual(checked.totals.tree.top3, { count: 1, percent: 50 });
    assert.deepEqual(checked.statuses, { scored: 2, refused: 3 });
  });
});
