import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { openAiAccess } from "../../src/lib/ai-suggestions/access";
import {
  getPhotoRead,
  getPhotoReadThumbnail,
  listPhotoReads,
  runPhotoRead,
  startPhotoRead,
} from "../../src/lib/ai-suggestions/photo-identify";
import { MAX_PHOTO_READS_KEPT } from "../../src/lib/ai-suggestions/photo-identify-rules";
import { quickSetCatalogPrices } from "../../src/lib/stamps";

// **"What stamp is this?"** (#3267; ADR-0089 §13): a phone photo read by the tile read into a
// shortlist, kept so a reload shows it, with what the collection says of each stamp — held, goals,
// catalogue value and open offers — read on the instance. `globalThis.fetch` plays the provider.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
let sent: Record<string, unknown>[] = [];

function message(content: unknown[], stop = "tool_use") {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 2000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}

const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

function stubProvider(answers: unknown[]): void {
  sent = [];
  const queue = [...answers];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    const next = queue.shift();
    if (!next) throw new Error("The test provider has no more answers.");
    return new Response(JSON.stringify(next), {
      status: 200,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

async function photo(): Promise<Buffer> {
  return sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 180, g: 20, b: 20 } } })
    .jpeg()
    .toBuffer();
}

describe("What stamp is this? — a phone photo read by the AI (#3267)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let held: { id: string; no: number };
  let missing: { id: string; no: number };

  before(async () => {
    userId = `test-user-ai-phone-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-phone-${ts}`, name: "AI phone", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const mnh = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const catalogNameId = (await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Fischer", currency: "EUR" } })).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    const poland = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland", primaryCatalogNameId: catalogNameId } })).id;
    const issueId = (await prisma.issue.create({ data: { collectionId, issueNo: 1, collectionAreaId: poland, name: "Uhlan", year: 1920 } })).id;
    const stamp = async (number: string, name: string) => {
      const row = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          issuedYear: 1920,
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: poland, isPrimary: true }] },
        },
      });
      await prisma.issueMember.create({ data: { issueId, stampId: row.id } });
      return { id: row.id, no: row.stampNo };
    };
    held = await stamp("100", "Uhlan 10 Mk");
    missing = await stamp("101", "Uhlan 20 Mk");
    await quickSetCatalogPrices(userId, held.id, mnh, null, [{ catalogNameId, amount: 12 }]);
    const item = await prisma.item.create({ data: { collectionId, stampId: held.id, itemNo: 1, conditionId: mnh } });
    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Allegro", platformCurrency: "PLN" } })).id;
    await prisma.offer.create({
      data: {
        collectionId,
        offerNo: 1,
        platformId,
        price: 45,
        currency: "PLN",
        state: "active",
        sets: { create: [{ items: { create: [{ itemId: item.id }] } }] },
      },
    });
    globalThis.fetch = (async () => {
      throw new Error("no provider call expected");
    }) as typeof fetch;
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("reads the photo with the tile read's tools and keeps the shortlist with held, goals and prices", async () => {
    stubProvider([
      message([toolUse("t1", "search_catalogue", { text: "Uhlan" })]),
      message([
        toolUse("t2", "submit_shortlist", {
          reads: "Poland 1920, an uhlan on horseback, red.",
          candidates: [
            { ref: `st ${held.no}`, likelihood: "most_likely", reason: "Same rider and frame." },
            { ref: `st ${missing.no}`, likelihood: "possible", reason: "Same design, other value." },
          ],
        }),
      ]),
    ]);
    const access = await openAiAccess(collectionId, "suggest");
    assert.ok(access.ok);
    const row = await prisma.aiPhotoRead.create({ data: { collectionId, hint: "Poland", model: access.model } });
    const jpeg = await sharp(await photo()).resize(800).jpeg().toBuffer();
    await runPhotoRead(row.id, { ownerId: userId, collectionId }, access, jpeg.toString("base64"), "Poland");

    // What was sent: the tile read's request, a phone photo in place of a tile, the hint quoted.
    const first = sent[0] as { tools: { name: string }[]; messages: { content: { type: string; text?: string }[] }[] };
    assert.deepEqual(first.tools.map((t) => t.name), ["search_catalogue", "browse_issues", "view_stamps", "submit_shortlist"]);
    const content = first.messages[0].content;
    assert.ok(content.some((b) => b.type === "image"));
    assert.match(content.map((b) => b.text ?? "").join("\n"), /photographed with a phone/);
    assert.match(content.map((b) => b.text ?? "").join("\n"), /Poland/);
    // Nothing about prices or offers is sent.
    const all = JSON.stringify(sent);
    assert.doesNotMatch(all, /45\.00|Allegro|PLN/);

    const view = await getPhotoRead(userId, collectionId, row.id);
    assert.ok(view);
    assert.equal(view.status, "done");
    assert.equal(view.readout, "Poland 1920, an uhlan on horseback, red.");
    assert.deepEqual(view.rows.map((r) => r.stampId), [held.id, missing.id]);
    const first_ = view.rows[0];
    assert.equal(first_.isHeld, true);
    assert.match(first_.held, /1 held/);
    assert.match(first_.numbers, /Fi 100/);
    assert.deepEqual(first_.catalogueValue, { amount: "12.00", currency: "EUR" });
    assert.deepEqual(first_.offers.map((o) => `${o.platform} ${o.price} ${o.currency} ${o.state}`), ["Allegro 45.00 PLN active"]);
    assert.equal(view.rows[1].isHeld, false);
    assert.equal(view.rows[1].held, "Not held");
    assert.deepEqual(view.rows[1].offers, []);

    const ledger = await prisma.aiUsage.findMany({ where: { collectionId, purpose: "phone" } });
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].turns, 2);

    // A reload reads the same thing again.
    assert.deepEqual(await getPhotoRead(userId, collectionId, row.id), view);
  });

  it("starts a read from the photo, keeping a thumbnail, and refuses while AI is off", async () => {
    stubProvider([message([toolUse("t1", "submit_shortlist", { reads: "Not a stamp.", candidates: [] })])]);
    const started = await startPhotoRead(userId, collectionId, { bytes: await photo(), hint: "  only   postage dues " });
    assert.ok(started.ok);
    const row = await prisma.aiPhotoRead.findUniqueOrThrow({ where: { id: started.readId } });
    assert.equal(row.hint, "only postage dues");
    const thumb = await getPhotoReadThumbnail(userId, collectionId, started.readId);
    assert.ok(thumb);
    const meta = await sharp(thumb).metadata();
    assert.equal(meta.format, "webp");
    assert.ok(Math.max(meta.width ?? 0, meta.height ?? 0) <= 320);
    // The background read finishes on its own.
    for (let i = 0; i < 50; i++) {
      const v = await getPhotoRead(userId, collectionId, started.readId);
      if (v?.status !== "reading") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const view = await getPhotoRead(userId, collectionId, started.readId);
    assert.equal(view?.status, "done");
    assert.equal(view?.message, "Nothing in your catalogue fits.");

    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: false } });
    stubProvider([]);
    const refused = await startPhotoRead(userId, collectionId, { bytes: await photo() });
    assert.equal(refused.ok, false);
    assert.equal(sent.length, 0);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
  });

  it("refuses another collector's read, and keeps only the latest reads", async () => {
    const [latest] = await listPhotoReads(userId, collectionId);
    await assert.rejects(() => getPhotoRead("someone-else", collectionId, latest.id));
    for (let i = 0; i < MAX_PHOTO_READS_KEPT + 3; i++) {
      await prisma.aiPhotoRead.create({ data: { collectionId, status: "failed", createdAt: new Date(Date.now() - 86_400_000 - i * 1000) } });
    }
    stubProvider([message([toolUse("t1", "submit_shortlist", { reads: "Again.", candidates: [] })])]);
    const started = await startPhotoRead(userId, collectionId, { bytes: await photo() });
    assert.ok(started.ok);
    assert.equal(await prisma.aiPhotoRead.count({ where: { collectionId } }), MAX_PHOTO_READS_KEPT);
    assert.ok(await prisma.aiPhotoRead.findUnique({ where: { id: started.readId } }));
    // Let the background read finish before the suite ends.
    for (let i = 0; i < 50; i++) {
      const v = await getPhotoRead(userId, collectionId, started.readId);
      if (v?.status !== "reading") break;
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  it("shows a read cut off by a restart as failed", async () => {
    const stale = await prisma.aiPhotoRead.create({
      data: { collectionId, status: "reading", createdAt: new Date(Date.now() - 10 * 60_000) },
    });
    const view = await getPhotoRead(userId, collectionId, stale.id);
    assert.equal(view?.status, "failed");
    assert.match(view?.message ?? "", /did not finish/);
  });
});
