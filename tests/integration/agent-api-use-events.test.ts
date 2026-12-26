import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { ADMIN_OPERATIONS, REPORTER_OPERATIONS } from "../../src/lib/agent-api/admin-registry";
import { OPERATION_USES } from "../../src/lib/agent-api/operation-uses";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { VIEW_ONLY_OPERATIONS } from "../../src/lib/agent-api/view-registry";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { setReporter } from "../../src/lib/platform/error-reporter";
import { countUse, usesCounted } from "../../src/lib/platform/use-count";
import { used } from "../../src/lib/platform/use-events";
import { countPublishedUse } from "../../src/lib/offers/published-use";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { setCollectionCountUse } from "../../src/lib/shell/count-use-setting";
import { POST as MCP_POST } from "../../src/app/api/mcp/route";
import { POST } from "../../src/app/api/v1/[...path]/route";
import uncounted from "../fixtures/uncounted-use.json";
import { prisma } from "./owner-db";

// Counts of use against a real collection (#3685; ADR-0103): the switch, and both doors of the agent API. What may be
// said of one is held by `tests/unit/use-events.test.ts` and what leaves by `tests/unit/telemetry.test.ts`.

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

const stamp = Date.now();

describe("counts of use", () => {
  const userId = `test-user-uses-${stamp}`;
  let collectionId: string;
  let token: string;
  let told: { collectionId: string; event: string; properties: object; surface: string }[];

  /** A count is made beside the work, so it is waited for: every one begun so far, those that come to nothing too. */
  async function settled() {
    await usesCounted();
    return told;
  }

  const inApi = (path: string, body: object) =>
    POST(
      new NextRequest(`http://localhost/api/v1${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) }
    );

  const inMcp = (name: string, args: object) =>
    MCP_POST(
      new NextRequest("http://localhost/api/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      })
    );

  before(async () => {
    const now = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Uses", email: `uses-${stamp}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    const collection = await prisma.collection.create({ data: { slug: `col-uses-${stamp}`, name: "Uses", baseCurrency: "EUR", ownerId: userId } });
    collectionId = collection.id;
    await prisma.collectionArea.create({ data: { collectionId, name: "Germany" } });
    token = (await createAssistantToken(userId, collectionId, { label: "uses", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  beforeEach(() => {
    told = [];
    setReporter({
      error() {},
      browserError() {},
      use: (id, { event, properties }, surface) => void told.push({ collectionId: id, event, properties, surface }),
      sent: async () => {},
    });
  });
  afterEach(() => setReporter(null));

  it("are made of a collection until its owner switches them off, and again once they are on", async () => {
    countUse(collectionId, used("trade_created"));
    assert.deepEqual(await settled(), [{ collectionId, event: "trade_created", properties: {}, surface: "app" }]);

    told = [];
    await setCollectionCountUse(userId, collectionId, false);
    countUse(collectionId, used("trade_created"));
    assert.deepEqual(await settled(), []);

    told = [];
    await setCollectionCountUse(userId, collectionId, true);
    countUse(collectionId, used("trade_created"));
    assert.equal((await settled()).length, 1);
  });

  it("are switched by the collection's owner alone", async () => {
    await assert.rejects(() => setCollectionCountUse("somebody-else", collectionId, false));
    assert.equal((await prisma.collection.findUniqueOrThrow({ where: { id: collectionId } })).countUse, true);
  });

  it("are none for a collection that is not there, and break nothing", async () => {
    countUse("no-such-collection", used("trade_created"));
    countPublishedUse(collectionId, "no-such-offer");
    assert.deepEqual(await settled(), []);
  });

  it("name the marketplace an offer went up on, and a platform of the collector's own only as another", async () => {
    let offerNo = 0;
    for (const [name, platformModule] of [["Allegro", "allegro"], ["Anna Nowak's shop", null]]) {
      const platform = await prisma.platform.create({ data: { collectionId, name: name!, platformModule } });
      const offer = await prisma.offer.create({
        data: { collectionId, offerNo: ++offerNo, platformId: platform.id, currency: "EUR", price: "5.00", state: "active" },
      });
      countPublishedUse(collectionId, offer.id);
      await settled();
    }
    assert.deepEqual(told.map(({ event, properties }) => [event, properties]), [
      ["offers_published", { marketplace: "allegro" }],
      ["offers_published", { marketplace: "other" }],
    ]);
  });

  it("say which door a program or an assistant came through, and nothing of what it wrote", async () => {
    assert.equal((await inApi("/checklists", { name: "Anna Nowak's set" })).status, 200);
    assert.equal((await inMcp("create_checklist", { name: "Another of Anna Nowak's" })).status, 200);
    assert.deepEqual(await settled(), [
      { collectionId, event: "checklist_created", properties: {}, surface: "api" },
      { collectionId, event: "checklist_created", properties: {}, surface: "mcp" },
    ]);
  });

  it("tell issues made in one call as one count", async () => {
    const answer = await inApi("/issues/batch", { issues: ["area=Germany\nname=One\nyear=1920", "area=Germany\nname=Two\nyear=1921", "name=No area"] });
    assert.equal(answer.status, 200, JSON.stringify(await answer.clone().json()));
    assert.deepEqual(await settled(), [{ collectionId, event: "issues_created", properties: { how_many: "2-5" }, surface: "api" }]);
  });

  it("are not made of a call that was refused, or that only reads", async () => {
    assert.ok((await inApi("/checklists", { name: "x", issue_id: "no-such-issue" })).status >= 400);
    await inMcp("create_checklist", { name: "x", issue_id: "no-such-issue" });
    assert.equal((await inMcp("list_checklists", {})).status, 200);
    assert.deepEqual(await settled(), []);
  });
});

describe("an agent operation that writes", () => {
  const all = [...new Set([...OPERATIONS, ...ADMIN_OPERATIONS, ...REPORTER_OPERATIONS, ...VIEW_ONLY_OPERATIONS])];
  const listed = Object.values(uncounted)
    .flat()
    .flatMap((name) => (name.startsWith("operation ") ? [name.slice("operation ".length)] : []));

  it("has an event, or stands on the list with the reason for having none", () => {
    const forgotten = all.filter(({ name, writes }) => writes && !(name in OPERATION_USES) && !listed.includes(name)).map(({ name }) => name);
    assert.deepEqual(forgotten, [], "give it a line in operation-uses.ts, or say in tests/fixtures/uncounted-use.json why not");
  });

  it("is on either only while it exists, and not on both", () => {
    const names = new Set(all.filter(({ writes }) => writes).map(({ name }) => name));
    assert.deepEqual(listed.filter((name) => !names.has(name) || name in OPERATION_USES), []);
    assert.deepEqual(Object.keys(OPERATION_USES).filter((name) => !all.some((operation) => operation.name === name)), []);
  });
});
