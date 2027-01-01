import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { getCatalogSettingsTree } from "../../src/lib/catalog";
import { loadRealizationRatios } from "../../src/lib/realization-ratios";
import { GET, PATCH } from "../../src/app/api/v1/[...path]/route";
import type { AgentVendorPercentages } from "../../src/lib/agent-api/catalogue-percentages";

// A catalogue's manual percentage through the agent API (#3776), through the real route with real
// tokens: what is written is what the settings pane reads and what an estimate multiplies by.

const ts = Date.now();
const PATH = "/catalogue-percentages";

async function call(token: string, method: "GET" | "PATCH", body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${PATH}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const response = await { GET, PATCH }[method](request, {
    params: Promise.resolve({ path: [PATH.slice(1)] }),
  });
  return { status: response.status, body: await response.json() };
}

describe("a catalogue's manual percentage through the agent API (#3776)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnly: string;
  let michelId: string;
  let onlineId: string;
  let areaId: string;
  let conditionId: string;

  before(async () => {
    userId = `test-user-agentpct-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Percentages",
        email: `test-agentpct-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-agentpct-${ts}`, name: "Percentages", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    onlineId = (await prisma.catalogName.create({ data: { vendorId: michelId, name: "Online", currency: "EUR" } })).id;
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    await prisma.catalogName.create({ data: { vendorId: fischer.id, name: "Online", currency: "PLN" } });
    areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland", primaryCatalogNameId: onlineId, primaryCatalogVendorId: michelId },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Mint", abbreviation: "MNH", sortOrder: 0 } })
    ).id;
    token = (await createAssistantToken(userId, collectionId, { label: "write", scope: "read_write", kind: "agent" })).token;
    readOnly = (await createAssistantToken(userId, collectionId, { label: "read", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    for (const target of [{ vendor: "Mi" }, { catalog: onlineId }]) {
      assert.equal((await call(token, "PATCH", { ...target, percent: "none" })).status, 200);
    }
  });

  const set = async (body: object): Promise<AgentVendorPercentages> => {
    const answer = await call(token, "PATCH", body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as AgentVendorPercentages;
  };
  /** What the settings pane shows: the vendor's, then its catalogue's. */
  const pane = async () => {
    const vendor = (await getCatalogSettingsTree(userId, collectionId)).find((v) => v.id === michelId)!;
    return [vendor.manualPercent, vendor.catalogNames[0].manualPercent];
  };
  const estimatePercent = async () =>
    (await loadRealizationRatios(collectionId)).resolve({ areaId, conditionId, issuedYear: 1960 }).ratio * 100;
  const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

  it("sets a catalogue's own, which the pane shows and the estimate uses", async () => {
    const answer = await set({ catalog: "Michel / Online", percent: "15" });
    assert.equal(answer.id, michelId);
    assert.equal(answer.manualPercent, undefined);
    assert.equal(answer.catalogs[0].manualPercent, 15);
    assert.deepEqual(await pane(), [null, 15]);
    near(await estimatePercent(), 15);
  });

  it("sets a vendor's, which a catalogue with none inherits", async () => {
    await set({ vendor: "Michel", percent: "6.5" });
    assert.deepEqual(await pane(), [6.5, null]);
    near(await estimatePercent(), 6.5);
    await set({ catalog: onlineId, percent: "20" });
    near(await estimatePercent(), 20);
    await set({ catalog: onlineId, percent: "none" });
    near(await estimatePercent(), 6.5);
  });

  it("keeps a stored figure exactly when sent the percent it is shown as", async () => {
    await prisma.catalogName.update({ where: { id: onlineId }, data: { manualFactor: 15 } });
    await prisma.catalogVendor.update({ where: { id: michelId }, data: { manualFactor: 15 } });
    await set({ catalog: onlineId, percent: "6.67" });
    await set({ vendor: michelId, percent: "6.67" });
    const [book, vendor] = await Promise.all([
      prisma.catalogName.findUniqueOrThrow({ where: { id: onlineId } }),
      prisma.catalogVendor.findUniqueOrThrow({ where: { id: michelId } }),
    ]);
    assert.deepEqual([Number(book.manualFactor), Number(vendor.manualFactor)], [15, 15]);
  });

  it("reads every vendor, with a read token too", async () => {
    await set({ catalog: onlineId, percent: "15" });
    const answer = await call(readOnly, "GET");
    assert.equal(answer.status, 200);
    const { vendors } = answer.body as { vendors: AgentVendorPercentages[] };
    assert.deepEqual(
      vendors.map((v) => [v.name, v.catalogs.map((c) => [c.name, c.manualPercent, c.learned])]),
      [
        ["Fischer", [["Online", undefined, undefined]]],
        ["Michel", [["Online", 15, undefined]]],
      ]
    );
  });

  it("refuses what it cannot place, and changes nothing", async () => {
    await set({ vendor: michelId, percent: "10" });
    const refused: [object, RegExp][] = [
      [{ percent: "15" }, /exactly one/],
      [{ vendor: "Mi", catalog: onlineId, percent: "15" }, /exactly one/],
      [{ vendor: "Mi", percent: "0" }, /Nothing was changed/],
      [{ vendor: "Scott", percent: "15" }, /Scott/],
      // Two vendors have an *Online*, so the name alone says neither.
      [{ catalog: "Online", percent: "15" }, /Online/],
    ];
    for (const [body, message] of refused) {
      const answer = await call(token, "PATCH", body);
      assert.equal(answer.status, 400, JSON.stringify(answer.body));
      assert.match(JSON.stringify(answer.body), message);
    }
    assert.equal((await call(readOnly, "PATCH", { vendor: "Mi", percent: "15" })).status, 403);
    assert.deepEqual(await pane(), [10, null]);
  });
});
