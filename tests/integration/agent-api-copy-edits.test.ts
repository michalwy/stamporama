import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createOffer } from "../../src/lib/offers/create";
import { confirmCopyApiReviews } from "../../src/lib/lot-copies-api";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { GET, PATCH } from "../../src/app/api/v1/[...path]/route";
import type { AgentCopyDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentLocationRefs } from "../../src/lib/agent-api/copy-edit-reads";

// **Copies edited and filed through the agent API (#2985), driven through the real route.**
//
// The collector's 2026-12-11 decision as a sequence of calls: an assistant changes a copy's condition,
// notes, flags and tags, reads a stockbook's free strips and files a run of copies into them — every
// change marked for review in the same write, accumulating until the collector confirms it — and is
// refused a copy that has left, filing one not in hand, a condition on a piece or on a live listing,
// a grouping location, an unknown tag, and a ref with no location.

const ts = Date.now();

type Method = "GET" | "PATCH";
const HANDLERS = { GET, PATCH };

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

async function call(token: string, method: Method, path: string, body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, {
    params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, method: Method, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, method: Method, path: string, body?: unknown) {
  const answer = await call(token, method, path, body);
  assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
  return { status: answer.status, error: (answer.body as ApiErrorBody).error };
}

interface Edited {
  copy: AgentCopyDetail;
  changed: string[];
  warning?: string;
}

interface BatchAnswer {
  updated: number;
  unchanged: number;
  refused: number;
  copies: { index: number; status: string; copyId?: string; changed?: string[]; warning?: string; reason?: string }[];
}

describe("editing and filing copies through the agent API (#2985)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  let stampId: string;
  let mnh: string;
  let used: string;
  let coverFormat: string;
  let stockbookId: string;
  let boxId: string;
  let colnectId: string;

  async function copy(extra: Record<string, unknown> = {}): Promise<string> {
    return (await createItem(userId, collectionId, { stampId, conditionId: mnh, ...extra })).id;
  }

  async function marker(copyId: string) {
    return prisma.item.findUniqueOrThrow({
      where: { id: copyId },
      select: { apiReviewAt: true, apiReviewCreated: true, apiReviewFields: true },
    });
  }

  before(async () => {
    userId = `test-user-copyedits-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User copyedits-${ts}`,
        email: `test-copyedits-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-copyedits-${ts}`, name: "Copy edits", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    mnh = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })
    ).id;
    used = (await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "used", sortOrder: 1 } })).id;
    await prisma.stampCondition.create({
      data: { collectionId, name: "FDC price", abbreviation: "FP", sortOrder: 2, priceOnly: true },
    });
    coverFormat = (
      await prisma.stampFormat.create({
        data: { collectionId, name: "On cover", abbreviation: "cover", sortOrder: 0, pieceKind: "on_cover" },
      })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Wawel" } })).id;

    const cabinet = await prisma.location.create({
      data: { collectionId, code: "C1", name: "Cabinet", assignable: false },
    });
    // A stockbook numbered by its own page and strip (#2940): prefix K3, four strips a page, one card.
    stockbookId = (
      await prisma.location.create({
        data: {
          collectionId,
          code: "K3",
          name: "Stockbook K3",
          parentId: cabinet.id,
          refPrefix: "K3",
          refStripsPerPage: 4,
          refCardCount: 1,
        },
      })
    ).id;
    boxId = (await prisma.location.create({ data: { collectionId, code: "B1", name: "Box A", parentId: cabinet.id } })).id;
    for (const name of ["to check", "duplicate"]) await prisma.tag.create({ data: { collectionId, name } });
    colnectId = (await prisma.platform.create({ data: { collectionId, name: "Colnect", platformCurrency: "EUR" } })).id;

    token = (
      await createAssistantToken(userId, collectionId, { label: "copy agent", scope: "read_write", kind: "agent" })
    ).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "copy agent, read", scope: "read", kind: "agent" })
    ).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("is in the document and the tool list, two writes and a read", () => {
    const tools = buildToolList(OPERATIONS).map((tool) => tool.name);
    for (const name of ["update_copy", "update_copies", "get_location_refs"]) {
      assert.ok(tools.includes(name), `${name} is not an MCP tool`);
    }
    const byName = new Map(OPERATIONS.map((operation) => [operation.name, operation]));
    assert.equal(byName.get("update_copy")?.writes, true);
    assert.equal(byName.get("update_copies")?.writes, true);
    assert.equal(byName.get("get_location_refs")?.writes, false);
  });

  it("names the tags in the vocabulary, for the agent to send back", async () => {
    const vocabulary = await ok<{ tags: { id: string; name: string }[] }>(token, "GET", "/vocabulary");
    assert.deepEqual(vocabulary.tags.map((tag) => tag.name), ["duplicate", "to check"]);
  });

  it("changes a copy's condition, notes, flags and tags, marked for review in the same write", async () => {
    const copyId = await copy();
    const answer = await ok<Edited>(token, "PATCH", `/copies/${copyId}`, {
      condition: "used",
      notes: "Thin spot top left",
      for_sale: true,
      in_collection: true,
      add_tags: ["to check", "duplicate"],
    });
    // `in_collection` was already true: sent as it stands, it is no change and is not named.
    assert.deepEqual(answer.changed, ["condition", "notes", "forSale", "tags"]);
    assert.equal(answer.copy.condition, "Used");
    const stored = await prisma.item.findUniqueOrThrow({ where: { id: copyId }, select: { conditionId: true } });
    assert.equal(stored.conditionId, used);
    assert.equal(answer.copy.notes, "Thin spot top left");
    assert.equal(answer.copy.forSale, true);
    assert.deepEqual(answer.copy.tags, ["duplicate", "to check"]);
    assert.deepEqual(answer.copy.toReview?.changed, ["condition", "notes", "forSale", "tags"]);
    assert.equal(answer.copy.toReview?.created, false);

    // A second write adds to the marker; one changing nothing writes nothing, the marker included.
    const before = await marker(copyId);
    const again = await ok<Edited>(token, "PATCH", `/copies/${copyId}`, { remove_tags: ["duplicate"], clear_notes: true });
    assert.deepEqual(again.changed, ["notes", "tags"]);
    assert.deepEqual(again.copy.tags, ["to check"]);
    assert.equal(again.copy.notes, undefined);
    const same = await ok<Edited>(token, "PATCH", `/copies/${copyId}`, { for_sale: true, add_tags: ["to check"] });
    assert.deepEqual(same.changed, []);
    const after = await marker(copyId);
    assert.deepEqual(after.apiReviewFields, ["condition", "notes", "forSale", "tags"]);
    assert.ok(after.apiReviewAt! >= before.apiReviewAt!);

    // Only the collector's confirm takes it off.
    assert.equal(await confirmCopyApiReviews(userId, collectionId, { itemIds: [copyId] }), 1);
    const confirmed = await ok<AgentCopyDetail>(token, "GET", `/copies/${copyId}`);
    assert.equal(confirmed.toReview, undefined);
  });

  it("reads a stockbook's free strips, files a run into them, and warns about a ref that is no strip", async () => {
    const occupant = await copy({ locationId: stockbookId, locationRef: "K3-1-1" });
    const refs = await ok<AgentLocationRefs>(token, "GET", `/locations/${encodeURIComponent("Stockbook K3")}/refs?count=3`);
    assert.equal(refs.numbering, "stockbook");
    assert.equal(refs.location, "Cabinet › Stockbook K3");
    assert.deepEqual(refs.free, ["K3-1-2", "K3-1-3", "K3-1-4"]);
    assert.deepEqual(refs.refs, [{ ref: "K3-1-1", copies: 1 }]);

    const a = await copy({ deliveryState: "to_sort" });
    const b = await copy();
    const gone = await copy();
    await prisma.item.update({ where: { id: gone }, data: { disposedAt: new Date(), disposalReason: "lost" } });
    const batch = await ok<BatchAnswer>(token, "PATCH", "/copies/batch", {
      updates: [
        `copy=${a}\nlocation=Stockbook K3\nref=K3-1-2`,
        `copy=${b}\nlocation=${stockbookId}\nref=K3-1-9\nfor_trade=true`,
        `copy=${gone}\nlocation=Stockbook K3\nref=K3-1-3`,
        `copy=${occupant}\nlocation=Stockbook K3`,
        `copy=${a}\nshelf=top`,
      ],
    });
    assert.equal(batch.updated, 2);
    assert.equal(batch.unchanged, 1, "filed where it already is, with its ref left as it stands");
    assert.equal(batch.refused, 2);
    assert.deepEqual(batch.copies[0].changed, ["location", "ref"]);
    assert.equal(batch.copies[0].warning, undefined);
    assert.deepEqual(batch.copies[1].changed, ["forTrade", "location", "ref"]);
    assert.match(batch.copies[1].warning ?? "", /does not fit .*a page has 4 strips/);
    assert.match(batch.copies[2].reason ?? "", /has left the collection/);
    assert.equal(batch.copies[3].status, "unchanged");
    assert.match(batch.copies[4].reason ?? "", /does not start with a field/);

    const filed = await ok<AgentCopyDetail>(token, "GET", `/copies/${a}`);
    assert.equal(filed.location, "Cabinet › Stockbook K3");
    assert.equal(filed.locationRef, "K3-1-2");
    assert.equal(filed.deliveryState, "to_sort", "filing moves no delivery state");
    // The location history records the move, as any other.
    const moves = await prisma.itemLocationMove.findMany({ where: { itemId: a, toLocationId: stockbookId } });
    assert.equal(moves.length, 1);
    assert.equal(moves[0].toRef, "K3-1-2");

    // Moving to another location without a ref leaves none; `none` takes the copy out of storage.
    const moved = await ok<Edited>(token, "PATCH", `/copies/${a}`, { location: "Box A" });
    assert.deepEqual(moved.changed, ["location", "ref"]);
    assert.equal(moved.copy.locationRef, undefined);
    const out = await ok<Edited>(token, "PATCH", `/copies/${a}`, { location: "none" });
    assert.deepEqual(out.changed, ["location"]);
    assert.equal(out.copy.location, undefined);
    assert.ok(boxId);
  });

  it("refuses what is not the assistant's, and writes nothing", async () => {
    const copyId = await copy();
    const ordered = await copy({ deliveryState: "ordered" });
    const cover = (await createItem(userId, collectionId, { stampId, formatId: coverFormat })).id;
    const listed = await copy({ forSale: true });
    const offerId = await createOffer(
      userId,
      collectionId,
      { platformId: colnectId, url: null, price: "10.00", currency: "EUR", listingDate: null },
      { seedItemIds: [listed] }
    );
    await prisma.offer.update({ where: { id: offerId }, data: { state: "active" } });

    const cases: [string, Record<string, unknown>, RegExp][] = [
      [ordered, { location: "Stockbook K3", ref: "K3-1-4" }, /not in hand \(it is ordered\)/],
      [cover, { condition: "MNH" }, /is a piece/],
      [listed, { condition: "used" }, /live listing/],
      [copyId, { condition: "FP" }, /price column only/],
      [copyId, { location: "Cabinet" }, /grouping location/],
      [copyId, { add_tags: ["rare"] }, /tag/],
      [copyId, { ref: "K3-2-1" }, /has none/],
      [copyId, { notes: "x", clear_notes: true }, /not both/],
      [copyId, {}, /Nothing to change/],
    ];
    for (const [id, body, message] of cases) {
      const { error } = await refused(token, "PATCH", `/copies/${id}`, body);
      assert.equal(error.code, "invalid_request", JSON.stringify(body));
      assert.match(error.message, message, JSON.stringify(body));
    }
    const { error: unknownTag } = await refused(token, "PATCH", `/copies/${copyId}`, { add_tags: ["rare"] });
    assert.deepEqual(unknownTag.accepted, ["duplicate", "to check"]);
    // A live listing's copy still takes the fields that are not its condition.
    const flagged = await ok<Edited>(token, "PATCH", `/copies/${listed}`, { notes: "Listed on Colnect" });
    assert.deepEqual(flagged.changed, ["notes"]);

    for (const id of [copyId, ordered, cover]) assert.equal((await marker(id)).apiReviewAt, null);
    const { status, error } = await refused(token, "PATCH", "/copies/no-such-copy", { notes: "x" });
    assert.equal(status, 404, error.message);
    const readOnly = await refused(readOnlyToken, "PATCH", `/copies/${copyId}`, { notes: "x" });
    assert.equal(readOnly.status, 403);
  });
});
