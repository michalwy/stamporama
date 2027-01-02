import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "./owner-db";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { aiActionsAvailable } from "../../src/lib/ai-suggestions/structured-call";
import {
  parseSavedLotLines,
  readAuctionLotWithAi,
  saveAuctionLotReadLines,
} from "../../src/lib/ai-suggestions/lot-ai";
import { createCollectingGoal } from "../../src/lib/collecting-goals";
import { createConditionPreset } from "../../src/lib/condition-presets";
import { quickSetCatalogPrices } from "../../src/lib/stamps";
import { forgetRealizationRatios } from "../../src/lib/realization-ratio-cache";

// **Read lot** (#3266; ADR-0089 §11): an auction lot read by the AI from its description and photos
// into proposed lines; nothing is written until Save lines. `globalThis.fetch` plays the provider,
// one queued answer per request.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
let sent: Record<string, unknown>[] = [];

type Answer = { status?: number; body: unknown };

function message(content: unknown[], stop: string): Answer {
  return {
    body: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      content,
      stop_reason: stop,
      stop_sequence: null,
      usage: { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  };
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

function stubProvider(answers: Answer[]): void {
  sent = [];
  const queue = [...answers];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    const next = queue.shift();
    if (!next) throw new Error("The test provider has no more answers.");
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

describe("Reading an auction lot with the AI (#3266)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let lotId: string;
  let mi1: string;
  let mi2: string;
  let mnh: string;
  let mh: string;
  let ref1: string;
  let ref2: string;

  before(async () => {
    userId = `test-user-ai-lot-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-lot-${ts}`, name: "AI lot", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const condition = async (name: string, abbreviation: string, sortOrder: number) =>
      (await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder } })).id;
    mnh = await condition("Mint Never Hinged", "MNH", 0);
    mh = await condition("Mint Hinged", "MH", 1);
    const used = await condition("Used", "U", 2);

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const catalogNameId = (await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Fischer", currency: "EUR" } })).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    const poland = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland", primaryCatalogNameId: catalogNameId } })).id;
    const issueId = (await prisma.issue.create({ data: { collectionId, issueNo: 1, collectionAreaId: poland, name: "Liberation of ten cities", year: 1945 } })).id;
    const stamp = async (number: string) => {
      const row = await prisma.stamp.create({
        data: {
          collectionId,
          name: `City ${number}`,
          issuedYear: 1945,
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: poland, isPrimary: true }] },
        },
      });
      await prisma.issueMember.create({ data: { issueId, stampId: row.id } });
      return row;
    };
    const s1 = await stamp("348");
    const s2 = await stamp("349");
    mi1 = s1.id;
    mi2 = s2.id;
    ref1 = `st ${s1.stampNo}`;
    ref2 = `st ${s2.stampNo}`;
    await prisma.checklist.create({
      data: { collectionId, issueId, name: "Basic", kind: "standard", stamps: { create: [mi1, mi2].map((stampId, sortOrder) => ({ stampId, sortOrder })) } },
    });
    for (const stampId of [mi1, mi2]) {
      await quickSetCatalogPrices(userId, collectionId, stampId, mnh, null, [{ catalogNameId, amount: 10 }]);
      await quickSetCatalogPrices(userId, collectionId, stampId, mh, null, [{ catalogNameId, amount: 5 }]);
    }
    const presetId = await createConditionPreset(userId, collectionId, { name: "Mint first", tiers: [[mnh], [mh], [used]], goodEnoughTiers: null });
    await createCollectingGoal(userId, collectionId, {
      name: "Poland 1945",
      presetId,
      checklistKinds: ["standard"],
      lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [],
    });

    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Allegro", platformCurrency: "EUR" } })).id;
    const seller = await prisma.contact.create({ data: { collectionId, name: "Philkam", seller: true, defaultCurrency: "EUR" } });
    const sale = await prisma.auctionSale.create({ data: { collectionId, sellerId: seller.id, platformId, name: "Philkam · Allegro", currency: "EUR" } });
    lotId = (
      await prisma.auctionLot.create({
        data: {
          auctionSaleId: sale.id,
          auctionLotNo: 1,
          lotNo: "18795065609",
          title: "Fi 348-357, Wyzwolenie 10 miast",
          url: "https://allegro.pl/oferta/18795065609",
          endsAt: new Date(Date.now() + 86_400_000),
          status: "open",
        },
      })
    ).id;
    forgetRealizationRatios();
    stubProvider([]);
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.auctionSale.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const DESCRIPTION = "Seria Fi 348-349, czyste **, dwa komplety Fi 348.";
  const PHOTO = "https://a.allegroimg.com/original/11/lot.jpg";

  function searchThenSubmit(lines: unknown[]): Answer[] {
    return [
      message([toolUse("t1", "search_catalogue", { area: "Poland", year_from: 1945, year_to: 1945 })], "tool_use"),
      message([toolUse("t2", "submit_lot", { reads: "Poland 1945, Liberation of ten cities, mint.", lines })], "tool_use"),
    ];
  }

  it("proposes checked lines with goals and the bid recommendation, and writes nothing but the ledger row", async () => {
    stubProvider(
      searchThenSubmit([
        { ref: ref1, quantity: 2, grades: ["MNH"], note: "" },
        { ref: ref1, quantity: 1, grades: ["mnh"], note: "second set" },
        { ref: ref2, quantity: 1, grades: ["MNH", "MH"], note: "" },
        // Never shown by a search: dropped.
        { ref: "st 99999999", quantity: 1, grades: [], note: "" },
      ])
    );
    const answer = await readAuctionLotWithAi(userId, collectionId, lotId, {
      description: DESCRIPTION,
      photos: [{ kind: "url", url: PHOTO }],
    });
    assert.equal(answer.ok, true, answer.ok ? "" : answer.message);
    if (!answer.ok) return;
    const { proposal } = answer;
    assert.equal(proposal.dropped, 1);
    assert.equal(proposal.photosDropped, false);
    assert.equal(proposal.existingLines, 0);
    assert.deepEqual(
      proposal.lines.map((l) => [l.stampId, l.quantity, l.conditionLabel, l.catalogNumbers]),
      [
        [mi1, 3, "MNH", ["Fi 348"]],
        [mi2, 1, "MNH | MH", ["Fi 349"]],
      ]
    );
    assert.equal(proposal.lines[0].issue, "Liberation of ten cities");
    assert.equal(proposal.lines[0].goals[0]?.goalName, "Poland 1945");
    assert.ok(proposal.recommendation, "a recommendation for priced lines");
    assert.equal(proposal.recommendation?.currency, "EUR");

    // What was sent: the description and the photo by its address, the lot read's own tools.
    assert.equal(sent.length, 2);
    const first = sent[0] as { messages: { content: { type: string; text?: string; source?: { type: string; url?: string } }[] }[]; tools: { name: string }[] };
    const content = first.messages[0].content;
    assert.ok(content.some((b) => b.type === "text" && b.text?.includes(DESCRIPTION)));
    assert.ok(content.some((b) => b.text?.includes("MNH (Mint Never Hinged)")));
    assert.deepEqual(content.find((b) => b.type === "image")?.source, { type: "url", url: PHOTO });
    assert.deepEqual(first.tools.map((t) => t.name), ["search_catalogue", "browse_issues", "view_stamps", "submit_lot"]);

    assert.equal(await prisma.auctionLotLine.count({ where: { auctionLotId: lotId } }), 0);
    const ledger = await prisma.aiUsage.findMany({ where: { collectionId } });
    assert.deepEqual(ledger.map((u) => [u.purpose, u.turns]), [["lot", 2]]);
  });

  it("reads again without the page's photos when the provider cannot fetch them", async () => {
    await prisma.aiUsage.deleteMany({ where: { collectionId } });
    stubProvider([
      { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "Unable to download the image." } } },
      ...searchThenSubmit([{ ref: ref1, quantity: 1, grades: [], note: "" }]),
    ]);
    const answer = await readAuctionLotWithAi(userId, collectionId, lotId, {
      description: DESCRIPTION,
      photos: [{ kind: "url", url: PHOTO }],
    });
    assert.equal(answer.ok, true);
    if (!answer.ok) return;
    assert.equal(answer.proposal.photosDropped, true);
    assert.deepEqual(answer.proposal.lines.map((l) => [l.stampId, l.conditionLabel]), [[mi1, "unknown"]]);
    const retried = sent[1] as { messages: { content: { type: string }[] }[] };
    assert.ok(!retried.messages[0].content.some((b) => b.type === "image"));
  });

  it("proposes nothing from an answer that did not match its schema (#3439)", async () => {
    const [search, submit] = searchThenSubmit([{ ref: ref1, quantity: 1, grades: [], note: "" }]);
    (submit.body as { stop_reason: string }).stop_reason = "schema_enforcement_failed";
    stubProvider([search, submit]);
    const answer = await readAuctionLotWithAi(userId, collectionId, lotId, { description: DESCRIPTION, photos: [] });
    assert.equal(answer.ok, false);
  });

  it("saves the accepted lines as the lot's lines, replacing what it had, with no review marker", async () => {
    await saveAuctionLotReadLines(userId, collectionId, lotId, [{ stampId: mi2, conditionIds: [], quantity: 1 }]);
    await saveAuctionLotReadLines(userId, collectionId, lotId, [
      { stampId: mi1, conditionIds: [mnh], quantity: 3 },
      { stampId: mi2, conditionIds: [mnh, mh], quantity: 1 },
    ]);
    const lines = await prisma.auctionLotLine.findMany({
      where: { auctionLotId: lotId },
      select: { stampId: true, conditionId: true, quantity: true, possibleConditions: { select: { conditionId: true } } },
      orderBy: { quantity: "desc" },
    });
    assert.deepEqual(
      lines.map((l) => [l.stampId, l.conditionId, l.quantity, l.possibleConditions.map((p) => p.conditionId).sort()]),
      [
        [mi1, mnh, 3, []],
        [mi2, null, 1, [mnh, mh].sort()],
      ]
    );
    const lot = await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId }, select: { apiReviewAt: true } });
    assert.equal(lot.apiReviewAt, null);
  });

  it("refuses a line whose stamp is not the collection's, writing nothing", async () => {
    await assert.rejects(() => saveAuctionLotReadLines(userId, collectionId, lotId, [{ stampId: "not-a-stamp", conditionIds: [], quantity: 1 }]));
    assert.equal(await prisma.auctionLotLine.count({ where: { auctionLotId: lotId } }), 2);
  });

  it("shapes a request's lines, or refuses them whole", () => {
    assert.deepEqual(parseSavedLotLines([{ stampId: " a ", conditionIds: ["x", "x"], quantity: 2 }]), [
      { stampId: "a", conditionIds: ["x"], quantity: 2 },
    ]);
    assert.equal(parseSavedLotLines([{ stampId: "a", conditionIds: [], quantity: 0 }]), null);
    assert.equal(parseSavedLotLines("lines"), null);
    const line = { stampId: "a", conditionIds: [], quantity: 1 };
    assert.equal(parseSavedLotLines(Array(480).fill(line))?.length, 480, "a lot checked from eight full photos");
    assert.equal(parseSavedLotLines(Array(481).fill(line)), null);
  });

  it("offers nothing without a key, and a read says why", async () => {
    const other = (
      await prisma.collection.create({ data: { slug: `col-ai-lot-nokey-${ts}`, name: "No key", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const platformId = (await prisma.platform.create({ data: { collectionId: other, name: "Allegro" } })).id;
    const seller = await prisma.contact.create({ data: { collectionId: other, name: "Seller", seller: true } });
    const sale = await prisma.auctionSale.create({ data: { collectionId: other, sellerId: seller.id, platformId, name: "S", currency: "EUR" } });
    const lot = await prisma.auctionLot.create({
      data: { auctionSaleId: sale.id, auctionLotNo: 1, url: "https://allegro.pl/oferta/1", endsAt: new Date(Date.now() + 86_400_000), status: "open" },
    });
    stubProvider([]);
    assert.equal(await aiActionsAvailable(other), false);
    const answer = await readAuctionLotWithAi(userId, other, lot.id, { description: DESCRIPTION, photos: [] });
    assert.deepEqual(answer, { ok: false, message: "Add an API key in Settings → AI suggestions first." });
    assert.equal(sent.length, 0);
    await prisma.auctionSale.deleteMany({ where: { collectionId: other } });
  });
});
