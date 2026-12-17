import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { DELETE, GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentPriceWrite } from "../../src/lib/agent-api/catalog-prices";
import type { AgentCatalogPriceRow } from "../../src/lib/agent-api/operations/catalog-prices";
import type { AgentCopyDetail, AgentStampDetail } from "../../src/lib/agent-api/collection-reads";
import { createItem } from "../../src/lib/holdings/copies";

// **An umbrella that can also be the main type, through the agent API (#2873)** — the owner asked
// that the MCP server cover all of it: the umbrella's option and its unsettled price read and set,
// and a copy's main type / unsettled choice read and set wherever variant state is exposed.

const ts = Date.now();

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const HANDLERS = { GET, POST, PATCH, DELETE };

interface ListBody<T> {
  items: T[];
  total: number;
  nextCursor: string | null;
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

describe("an umbrella that can also be the main type, through the agent API (#2873)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let conditionId: string;
  const stampIds: Record<string, string> = {};

  before(async () => {
    userId = `test-user-apimain-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User apimain-${ts}`,
        email: `test-apimain-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-apimain-${ts}`, name: "Main types", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const book = await prisma.catalogName.create({ data: { vendorId: fischer.id, name: "Fischer", currency: "PLN" } });
    await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2024 } });
    const poland = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        primaryCatalogNameId: book.id,
        primaryCatalogVendorId: fischer.id,
        collectionAreaVendors: { create: [{ catalogVendorId: fischer.id, areaPrefix: null }] },
      },
    });
    await prisma.collectionAreaCatalog.create({ data: { collectionAreaId: poland.id, catalogNameId: book.id } });
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    const perforation = await prisma.stampSubtype.create({
      data: { collectionId, name: "Perforation", actsAsVariant: true, isDefault: true, sortOrder: 0 },
    });
    // Fi 768 with its variant 768a; Fi 769 stands alone.
    const tree: [string, string | null][] = [
      ["768", null],
      ["768a", "768"],
      ["769", null],
    ];
    for (const [number, parent] of tree) {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name: `Stamp ${number}`,
          parentId: parent ? stampIds[parent] : null,
          subtypeId: parent ? perforation.id : null,
          catalogNumbers: { create: [{ catalogVendorId: fischer.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: poland.id, isPrimary: true }] },
        },
      });
      stampIds[number] = stamp.id;
    }
    token = (await createAssistantToken(userId, collectionId, { label: "main type agent", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.stampUnsettledPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stamp.deleteMany({ where: { collectionId, parentId: { not: null } } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.stampSubtype.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("reads and sets the umbrella's option, on an umbrella only", async () => {
    const before = await ok<AgentStampDetail>(token, "GET", `/stamps/${stampIds["768"]}`);
    assert.equal(before.canBeMainType, false);
    const plain = await ok<AgentStampDetail>(token, "GET", `/stamps/${stampIds["769"]}`);
    assert.equal(plain.canBeMainType, undefined);

    const refused = await call(token, "PATCH", `/stamps/${stampIds["769"]}`, { can_be_main_type: true });
    assert.equal(refused.status, 400);

    const after = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampIds["768"]}`, { can_be_main_type: true });
    assert.equal(after.canBeMainType, true);
  });

  it("records the unsettled price apart from the main type's, and reads it on a row of its own", async () => {
    await ok<AgentPriceWrite>(token, "POST", "/catalog-prices", {
      edition: "Fi 2024",
      prices: ["stamp=Fi 768; condition=U; price=30", "stamp=Fi 768a; condition=U; price=10"],
    });
    const write = await ok<AgentPriceWrite>(token, "POST", "/catalog-prices", {
      edition: "Fi 2024",
      unsettled: true,
      prices: ["stamp=Fi 768; condition=U; price=4", "stamp=Fi 769; condition=U; price=1"],
    });
    assert.deepEqual(
      write.cells.map((cell) => cell.outcome),
      ["written", "refused"]
    );
    assert.equal(await prisma.stampUnsettledPrice.count({ where: { stampId: stampIds["768"] } }), 1);

    const rows = (
      await ok<ListBody<AgentCatalogPriceRow>>(token, "GET", `/catalog-prices?stamp=${stampIds["768"]}`)
    ).items;
    const main = rows.find((r) => r.stampId === stampIds["768"] && !r.unsettled)!;
    const unsettled = rows.find((r) => r.stampId === stampIds["768"] && r.unsettled)!;
    assert.equal(main.mainType, true);
    assert.equal(main.prices[0].amount, "30.00");
    assert.equal(unsettled.prices[0].amount, "4.00");
  });

  it("reads and sets a copy's main type / unsettled choice", async () => {
    const copy = await createItem(userId, collectionId, { stampId: stampIds["768"], conditionId });
    const fresh = await ok<AgentCopyDetail>(token, "GET", `/copies/${copy.id}`);
    assert.equal(fresh.mainType, true);
    assert.equal(fresh.variantToSettle, undefined);
    assert.equal(fresh.catalogValue.amount, "30.00");

    const unsettled = await ok<AgentCopyDetail>(token, "PATCH", `/copies/${copy.id}/stamp`, {
      stamp_ids: [stampIds["768"]],
      main_type: false,
    });
    assert.equal(unsettled.mainType, undefined);
    assert.equal(unsettled.unknownVariant, true);
    assert.equal(unsettled.variantToSettle, true);
    assert.equal(unsettled.catalogValue.amount, "4.00");

    const refused = await call(token, "PATCH", `/copies/${copy.id}/stamp`, {
      stamp_ids: [stampIds["769"]],
      main_type: true,
    });
    assert.equal(refused.status, 400);
  });
});
