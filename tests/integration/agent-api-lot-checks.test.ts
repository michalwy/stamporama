import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import { lotCatalogue } from "./fixtures/lot-catalogue";

// **Is this lot worth buying?** for the assistant (#3815), through the real route with a real token: the stamps
// it saw itself are judged as the app's own read is, and a check made on the phone is opened and put right.
// No AI key is saved here: none of it asks the app's AI anything.

const ts = Date.now();
const HANDLERS = { GET, POST, PATCH };

interface AgentStamp {
  entry?: string;
  photo: number;
  position: number;
  group: string;
  reason?: string;
  seen?: string;
  note?: string;
  sameAs?: string;
  leftOut?: boolean;
  value?: { low: string; high?: string };
  stamp?: { stamp: string; catalogNumber: string; colnect?: string };
  couldBe?: { catalogNumber: string }[];
  goal?: string;
}
interface AgentLot {
  condition: string;
  counts: { wanted: number; better: number; check: number; notNeeded: number };
  price: { currency: string; asked?: string; answer?: string; worthOfNeeded?: { low: string; high?: string }; worthOfWhole?: { low: string } };
  stamps: AgentStamp[];
}

describe("judge_lot and the stored checks (#3815)", () => {
  const userId = `test-user-agentlot-${ts}`;
  let collectionId: string;
  let token: string;
  let readToken: string;
  let catalogue: Awaited<ReturnType<typeof lotCatalogue>>;
  let checkId: string;

  async function call(method: keyof typeof HANDLERS, path: string, body?: unknown, by = token) {
    const request = new NextRequest(`http://localhost/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${by}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const response = await HANDLERS[method](request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
    return { status: response.status, body: (await response.json()) as unknown };
  }
  async function ok<T>(method: keyof typeof HANDLERS, path: string, body?: unknown): Promise<T> {
    const answer = await call(method, path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as T;
  }
  const refusal = async (method: keyof typeof HANDLERS, path: string, body: unknown, by = token) => {
    const answer = await call(method, path, body, by);
    return `${answer.status} ${JSON.stringify(answer.body)}`;
  };

  before(async () => {
    const at = new Date();
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
    });
    collectionId = (await prisma.collection.create({ data: { slug: `col-agentlot-${ts}`, name: "Lots", baseCurrency: "EUR", ownerId: userId } })).id;
    catalogue = await lotCatalogue(userId, collectionId);
    token = (await createAssistantToken(userId, collectionId, { label: "lots", scope: "read_write", kind: "agent" })).token;
    readToken = (await createAssistantToken(userId, collectionId, { label: "lots, read", scope: "read", kind: "agent" })).token;
    const check = await prisma.lotCheck.create({
      data: {
        collectionId,
        currency: "EUR",
        amount: 12,
        photos: {
          create: {
            collectionId,
            position: 1,
            status: "done",
            stamps: {
              create: [
                { collectionId, position: 1, x: 0, y: 0, width: 0.2, height: 0.3, area: "Danzig", value: "5 Pf", postmark: "none", sure: true, stampId: catalogue.ids.five },
                { collectionId, position: 2, x: 0.3, y: 0, width: 0.2, height: 0.3, area: "Danzig", value: "1 Mark", postmark: "none" },
              ],
            },
          },
        },
      },
    });
    checkId = check.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("judges the stamps an assistant saw: named, described, twice, and not in the catalogue", async () => {
    const lot = await ok<AgentLot>("POST", "/lot-checks/judge", {
      stamps: [
        "stamp=Mi 74; postmark=none",
        "area=Danzig; value=5 Pf; year=1921; design=coat of arms; postmark=none",
        "area=Danzig; value=5 Pf; year=1921; design=arms; postmark=none; photo=2",
        "area=Danzig; value=1 Mark; year=1921",
        "area=France; value=15 c",
        "stamp=Mi 999",
      ],
      price: "14.00",
    });
    assert.equal(lot.condition, "as seen");
    assert.deepEqual(lot.stamps.map((s) => s.group), ["better", "wanted", "wanted", "check", "no", "check"]);
    const [named, described, again, mark, france, unknown] = lot.stamps;
    assert.equal(named.stamp?.stamp, catalogue.ref("ten"));
    assert.equal(named.goal, "Danzig");
    assert.match(named.stamp?.colnect ?? "", /^https:\/\/colnect\.com\//);
    assert.deepEqual(described.value, { low: "5.00", high: "10.00" });
    assert.equal(again.sameAs, "stamp 2");
    assert.deepEqual(mark.couldBe?.map((s) => s.catalogNumber).sort(), ["Mi 80", "Mi 81"]);
    assert.match(mark.reason ?? "", /^May be Mi 8[01] or Mi 8[01]$/);
    assert.equal(france.reason, "Not an area you have in your catalogue");
    assert.ok(unknown.note, "a number that is none says so");
    assert.deepEqual(lot.counts, { wanted: 1, better: 1, check: 2, notNeeded: 1 });
    assert.deepEqual(lot.price.worthOfNeeded, { low: "15.00", high: "30.00" });
    assert.equal(lot.price.answer, "Worth it for what you need alone.");
    assert.equal(await prisma.lotCheck.count({ where: { collectionId } }), 1, "nothing is kept of it");

    const used = await ok<AgentLot>("POST", "/lot-checks/judge", { stamps: ["stamp=Mi 74"], condition: "U" });
    assert.equal(used.condition, "Used");
    assert.equal(used.stamps[0].group, "no");
  });

  it("refuses what it cannot read, and says how it is written", async () => {
    assert.match(await refusal("POST", "/lot-checks/judge", { stamps: [] }), /^400 .*empty/);
    assert.match(await refusal("POST", "/lot-checks/judge", { stamps: ["area=Danzig"] }), /^400 .*nothing to look up/);
    assert.match(await refusal("POST", "/lot-checks/judge", { stamps: ["value=5 Pf; postmark=maybe"] }), /^400 .*seen, none, unclear/);
    assert.match(await refusal("POST", "/lot-checks/judge", { stamps: ["value=5 Pf"], price: "14,00" }), /^400 .*price/);
    assert.match(await refusal("POST", "/lot-checks/judge", { stamps: ["value=5 Pf"], currency: "XYZ" }), /^400 .*currency/);
  });

  it("lists the collector's checks, opens one and puts a stamp right", async () => {
    const list = await ok<{ items: { checkId: string; asked: string; stamps: number }[]; total: number }>("GET", "/lot-checks");
    assert.deepEqual([list.total, list.items[0].checkId, list.items[0].asked, list.items[0].stamps], [1, checkId, "12.00", 2]);
    const check = await ok<AgentLot>("GET", `/lot-checks/${checkId}`);
    assert.deepEqual(check.stamps.map((s) => `${s.photo}.${s.position} ${s.group}`), ["1.1 wanted", "1.2 check"]);
    assert.equal(check.stamps[1].seen, "Danzig · 1 Mark");
    assert.equal(check.stamps[1].reason, "Not found in your catalogue");

    const entry = check.stamps[1].entry;
    const put = await ok<AgentLot>("PATCH", `/lot-checks/${checkId}`, {
      price: "40.00",
      stamps: [`entry=${entry}; stamp=Mi 80`, `entry=${check.stamps[0].entry}; left_out=yes`],
    });
    assert.deepEqual(put.stamps.map((s) => s.group), ["wanted", "wanted"]);
    assert.equal(put.stamps[0].leftOut, true);
    assert.deepEqual(put.counts, { wanted: 1, better: 0, check: 0, notNeeded: 0 });
    assert.equal(put.price.asked, "40.00");

    const none = await ok<AgentLot>("PATCH", `/lot-checks/${checkId}`, { price: "none", stamps: [`entry=${entry}; stamp=none`] });
    assert.equal(none.price.asked, undefined);
    assert.equal(none.stamps[1].stamp, undefined);
  });

  it("changes nothing for a read token, a stranger's entry or an unknown check", async () => {
    assert.match(await refusal("PATCH", `/lot-checks/${checkId}`, { price: "1.00" }, readToken), /^403 /);
    assert.match(await refusal("PATCH", `/lot-checks/${checkId}`, { stamps: ["entry=nobody; left_out=yes"] }), /^400 .*Nothing was changed/);
    assert.match(await refusal("PATCH", `/lot-checks/${checkId}`, {}), /^400 .*Nothing to change/);
    assert.match(await refusal("PATCH", "/lot-checks/no-such-check", { price: "1.00" }), /^404 /);
    assert.equal((await prisma.lotCheck.findUniqueOrThrow({ where: { id: checkId } })).amount, null);
  });

  it("enters the purchase a checked lot became, with its stamps noted and its price", async () => {
    const [five] = (await ok<AgentLot>("GET", `/lot-checks/${checkId}`)).stamps;
    await ok("PATCH", `/lot-checks/${checkId}`, { price: "40.00", stamps: [`entry=${five.entry}; left_out=no`] });
    const day = { purchased_at: "2026-12-20" };
    assert.match(await refusal("POST", "/purchases", { ...day, lot_check: "no-such-check" }), /^404 .*list_lot_checks/);
    assert.match(await refusal("POST", "/purchases", { ...day, lot_check: checkId, currency: "PLN" }), /^400 .*priced in EUR/);
    const made = await ok<{ purchaseId: string; currency: string; lots: { price: string }[] }>("POST", "/purchases", { ...day, lot_check: checkId });
    assert.equal(made.currency, "EUR");
    assert.deepEqual(made.lots.map((l) => l.price), ["40.00"]);
    const noted = await prisma.purchaseNotedStamp.findMany({ where: { purchaseId: made.purchaseId } });
    assert.deepEqual(noted.map((n) => n.stampId), [catalogue.ids.five]);
    assert.match(await refusal("POST", "/purchases", { ...day, lot_check: checkId }), /^400 .*already/);
    assert.equal((await ok<{ purchaseId: string }>("GET", `/lot-checks/${checkId}`)).purchaseId, made.purchaseId);
  });
});
