import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-lot-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { prisma } from "./owner-db";
import {
  addPhotosToLotCheck,
  deleteLotCheck,
  getLotCheck,
  listLotChecks,
  lotCheckToBuy,
  lotCheckProgressOf,
  readLotPhotoAgain,
  removeLotPhoto,
  startLotCheck,
  updateLotCheck,
  updateLotCheckStamp,
  type LotCheckView,
} from "../../src/lib/ai-suggestions/lot-check";
import { MAX_LOT_CHECKS_KEPT, MAX_LOT_PHOTO_ATTEMPTS, lotCheckProgress } from "../../src/lib/ai-suggestions/lot-check-rules";
import { boughtLot, checkedLotLines } from "../../src/lib/ai-suggestions/lot-check-view";
import { parseSavedLotLines, saveAuctionLotReadLines } from "../../src/lib/ai-suggestions/lot-ai";
import { createAuctionLot, createAuctionSale } from "../../src/lib/auctions";
import { createPurchase, startPurchaseOnPhone } from "../../src/lib/purchases";
import { stageUpload } from "../../src/lib/photos";
import { getStorage } from "../../src/lib/storage";
import { variantKey } from "../../src/lib/storage/keys";
import { claimNextLotPhoto, requeueStalledLotPhotos, runLotPhotoRead } from "./fixtures/ai-claims";
import { aiCollection, aiUser, phonePhoto, removeAiUser } from "./fixtures/ai-collection";
import { lotCatalogue } from "./fixtures/lot-catalogue";

// **"Worth buying?"** (#3815; ADR-0089 §18): the photos of a lot read into stamps, each found in the catalogue
// and held against the goals, the values and the price asked. `globalThis.fetch` plays the provider.

const realFetch = globalThis.fetch;
interface SentRequest {
  model: string;
  messages: { content: { type: string; text?: string }[] }[];
}
let sent: SentRequest[] = [];

/** Answer the next requests with these; the last of them with an early stop where one is named. */
function stubProvider(answers: readonly unknown[], stop = "end_turn"): void {
  sent = [];
  const queue = [...answers];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as SentRequest);
    const next = queue.shift();
    if (next === undefined) throw new Error("The test provider has no more answers.");
    const body = {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-6",
      content: [{ type: "text", text: JSON.stringify(next) }],
      stop_reason: queue.length === 0 ? stop : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 5_000, output_tokens: 2_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
  }) as typeof fetch;
}

/** The n-th stamp of a row on a photo of 900 × 700. */
const seen = (n: number, value: string, more: Record<string, unknown> = {}) => ({
  left: 10 + n * 110, top: 20, right: 110 + n * 110, bottom: 140,
  area: "Danzig", value, year: 1921, overprint: "", design: "coat of arms", colour: "", number: "",
  postmark: "none", sure: true, doubt: "", ...more,
});

const textOf = (request: SentRequest) => request.messages[0].content.map((b) => b.text ?? "").join("\n");

describe("Worth buying? — the photos of a lot (#3815)", () => {
  const ts = Date.now();
  const userId = `test-user-ai-lot-${ts}`;
  let collectionId: string;
  let catalogue: Awaited<ReturnType<typeof lotCatalogue>>;
  let checkId: string;

  before(async () => {
    globalThis.fetch = (async () => {
      throw new Error("no provider call expected");
    }) as typeof fetch;
    await aiUser(userId);
    collectionId = await aiCollection(userId, `col-ai-lot-${ts}`);
    catalogue = await lotCatalogue(userId, collectionId);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  after(async () => {
    globalThis.fetch = realFetch;
    await removeAiUser(userId);
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  const upload = async () => (await stageUpload(userId, collectionId, { bytes: await phonePhoto(), mime: "image/jpeg" })).id;
  const view = async (id = checkId): Promise<LotCheckView> => {
    const check = await getLotCheck(userId, collectionId, id);
    assert.ok(check);
    return check;
  };
  /** What the worker does with the photo that waits. */
  const readWaiting = async () => {
    const claimed = await claimNextLotPhoto(collectionId);
    assert.ok(claimed);
    return runLotPhotoRead(claimed);
  };
  const groups = (check: LotCheckView) => check.stamps.map((s) => `${s.stamp?.numbers[0] ?? s.seen}: ${s.group}`);

  it("reads a photo, finds its stamps in the catalogue and says what each is to the collector", async () => {
    stubProvider([
      {
        stamps: [
          seen(0, "5 Pf"),
          seen(1, "10 Pf"),
          seen(2, "20 Pf"),
          seen(3, "40 Pf"),
          seen(4, "1 Mark", { sure: false, doubt: "the colour" }),
          seen(5, "15 c", { area: "France", design: "sower" }),
        ],
      },
      { stamps: [{ number: 1, pick: catalogue.ref("markBlue"), alike: [catalogue.ref("markRed")], sure: true, doubt: "" }] },
    ]);
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()], amount: 25, currency: "EUR" });
    assert.ok(started.ok);
    checkId = started.checkId;
    assert.equal(sent.length, 0, "the press sends nothing itself");
    assert.equal((await view()).reading, true);
    await readWaiting();

    // The first request carries the photo and the areas; the second only the stamp the catalogue left open.
    assert.equal(sent.length, 2);
    assert.equal(sent[0].model, "claude-opus-5-6");
    assert.match(textOf(sent[0]), /Danzig/);
    assert.match(textOf(sent[1]), new RegExp(`${catalogue.ref("markRed")} `));
    assert.doesNotMatch(textOf(sent[1]), new RegExp(`${catalogue.ref("five")} `));
    for (const request of sent) assert.ok(request.messages[0].content.some((b) => b.type === "image"));
    // Nothing of what the collector wants, holds or was asked to pay is sent.
    assert.doesNotMatch(sent.map(textOf).join("\n"), /25\.00|EUR|MNH|held|goal/i);

    const check = await view();
    assert.equal(check.reading, false);
    assert.deepEqual(groups(check), [
      "Mi 73: wanted",
      "Mi 74: better",
      "Mi 75: check",
      "Mi 76: no",
      "Mi 81: wanted",
      "France · 15 c · 1921 · sower: no",
    ]);
    const [five, , twenty, , mark, sower] = check.stamps;
    assert.deepEqual(five.conditions, ["MNH", "MH"]);
    assert.deepEqual(five.value, { low: 5, high: 10 });
    assert.equal(five.goal?.name, "Danzig");
    assert.equal(five.stamp?.colnectSearch, "73");
    assert.equal(twenty.reasonText, "Wanted only as Mi 75y");
    assert.deepEqual(mark.candidates.map((c) => c.numbers[0]), ["Mi 80"]);
    assert.equal(sower.reasonText, "Not an area you have in your catalogue");

    // Needed: 5 Pf, 10 Pf and 1 Mark. The whole lot has the 20 and the 40 Pf too.
    assert.deepEqual(check.price.needed, { low: 45, high: 90 });
    assert.deepEqual(check.price.whole, { low: 80, high: 160 });
    assert.equal(check.price.verdict, "collection");
    assert.deepEqual(check.counts, { wanted: 2, better: 1, check: 1, no: 2 });

    const ledger = await prisma.aiUsage.findMany({ where: { collectionId, purpose: "lot_photo" } });
    assert.equal(ledger.length, 2);
    const row = await prisma.lotCheckPhoto.findFirstOrThrow({ where: { checkId } });
    assert.equal(row.costMicroUsd, ledger.reduce((sum, l) => sum + l.costMicroUsd, 0));
  });

  it("takes another photo of the same lot, and counts a stamp seen on both once", async () => {
    stubProvider([{ stamps: [seen(0, "5 Pf"), seen(1, "5 Pf"), seen(2, "10 Pf", { postmark: "seen" })] }]);
    assert.ok((await addPhotosToLotCheck(userId, collectionId, checkId, [await upload()])).ok);
    await readWaiting();
    assert.equal(sent.length, 1, "the catalogue settled all three");
    const check = await view();
    const [again, second, cancelled] = check.stamps.slice(6);
    assert.equal(again.sameAs, check.stamps[0].id);
    assert.equal(again.group, "wanted");
    assert.equal(second.sameAs, null, "two on one photo are two");
    assert.equal(second.reasonText, "A second copy in this lot");
    assert.equal(cancelled.sameAs, null, "a cancelled one is not the clean one of the other photo");
    assert.equal(cancelled.group, "no");
    assert.deepEqual(check.counts, { wanted: 2, better: 1, check: 1, no: 4 });
    assert.deepEqual(check.price.needed, { low: 45, high: 90 });

    await updateLotCheckStamp(userId, collectionId, again.id, { countedApart: true });
    assert.equal((await view()).stamps[6].sameAs, null);
    await updateLotCheckStamp(userId, collectionId, again.id, { countedApart: false });
  });

  it("is judged again with every correction: the condition, the price, a stamp, one left out", async () => {
    await updateLotCheck(userId, collectionId, checkId, { conditionId: catalogue.conditions.used });
    let check = await view();
    // Used: what is held mint is not bettered, and the variant Y is still missing.
    assert.equal(check.stamps[0].group, "wanted");
    assert.equal(check.stamps[1].group, "no");
    assert.deepEqual(check.stamps[0].value, { low: 2, high: 2 });
    await updateLotCheck(userId, collectionId, checkId, { conditionId: null, amount: 500 });
    check = await view();
    assert.equal(check.price.verdict, "too_dear");

    await updateLotCheckStamp(userId, collectionId, check.stamps[2].id, { stampId: catalogue.ids.twentyY });
    check = await view();
    assert.equal(check.stamps[2].group, "wanted");
    assert.equal(check.stamps[2].chosenByHand, true);
    await updateLotCheckStamp(userId, collectionId, check.stamps[4].id, { leftOut: true });
    check = await view();
    assert.deepEqual(check.counts, { wanted: 2, better: 1, check: 0, no: 4 });
    await assert.rejects(() => updateLotCheckStamp(userId, collectionId, check.stamps[0].id, { stampId: "no-such-stamp" }));
    await assert.rejects(() => updateLotCheck(userId, collectionId, checkId, { amount: -1 }));
  });

  it("keeps what the first look found when the second fails, and says so of an unread stamp", async () => {
    stubProvider([{ stamps: [seen(0, "5 Pf"), seen(1, "1 Mark", { sure: false })] }, { stamps: [] }], "max_tokens");
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()] });
    assert.ok(started.ok);
    await readWaiting();
    const check = await view(started.checkId);
    assert.deepEqual(check.stamps.map((s) => s.group), ["wanted", "check"]);
    assert.equal(check.stamps[1].reasonText, "May be Mi 80 or Mi 81");
    assert.deepEqual(check.stamps[1].candidates.map((c) => c.numbers[0]).sort(), ["Mi 80", "Mi 81"]);
    assert.equal(check.price.currency, "EUR");
    assert.equal(check.price.verdict, null, "no price, no verdict");
  });

  it("says what went wrong with a photo, and reads it again when asked", async () => {
    stubProvider([{ stamps: [] }], "max_tokens");
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()] });
    assert.ok(started.ok);
    await readWaiting();
    let [photo] = (await view(started.checkId)).photos;
    assert.equal(photo.status, "failed");
    assert.equal(photo.message, "Too many stamps on one photo. Take two closer ones.");

    assert.ok((await readLotPhotoAgain(userId, collectionId, photo.id)).ok);
    assert.equal((await readLotPhotoAgain(userId, collectionId, photo.id)).ok, false, "it waits already");
    stubProvider([{ stamps: [] }]);
    await readWaiting();
    [photo] = (await view(started.checkId)).photos;
    assert.equal(photo.status, "no_answer");

    // Reads cut off by a stop are begun again, and then given up.
    assert.ok((await readLotPhotoAgain(userId, collectionId, photo.id)).ok);
    for (let i = 0; i < MAX_LOT_PHOTO_ATTEMPTS; i += 1) {
      assert.ok(await claimNextLotPhoto(collectionId));
      assert.equal(await requeueStalledLotPhotos({ collectionId }), 1);
    }
    stubProvider([]);
    await readWaiting();
    assert.equal(sent.length, 0);
    assert.equal((await view(started.checkId)).photos[0].message, "The read did not finish. Read this photo again.");
  });

  it("pays for nothing once the photo is gone, and starts nothing while AI is off", async () => {
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload(), await upload()] });
    assert.ok(started.ok);
    const claimed = await claimNextLotPhoto(collectionId);
    assert.ok(claimed);
    const files = await prisma.photo.findMany({ where: { lotCheckId: started.checkId } });
    assert.equal(files.length, 2);
    stubProvider([]);
    await runLotPhotoRead(claimed, () => false);
    await removeLotPhoto(userId, collectionId, claimed.id);
    assert.equal(sent.length, 0);
    assert.equal((await view(started.checkId)).photos.length, 1);

    await deleteLotCheck(userId, collectionId, started.checkId);
    assert.equal(await getLotCheck(userId, collectionId, started.checkId), null);
    for (const file of files) {
      await assert.rejects(() => getStorage(file.storageBackend).get(variantKey(file.storageKey, "full", file.mime), file.mime, "work"), "its file is gone too");
    }

    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: false } });
    const before = await prisma.lotCheck.count({ where: { collectionId } });
    assert.equal((await startLotCheck(userId, collectionId, { uploadIds: [await upload()] })).ok, false);
    assert.equal(await prisma.lotCheck.count({ where: { collectionId } }), before);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
  });

  it("becomes a purchase once, which takes its photos and keeps them when the check is deleted", async () => {
    stubProvider([{ stamps: [seen(0, "5 Pf")] }]);
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()], amount: 12 });
    assert.ok(started.ok);
    const waiting = await lotCheckProgressOf(userId, collectionId, started.checkId);
    await readWaiting();
    assert.notEqual(await lotCheckProgressOf(userId, collectionId, started.checkId), waiting);
    const check = await view(started.checkId);
    assert.equal(await lotCheckProgressOf(userId, collectionId, started.checkId), lotCheckProgress(check.photos));
    assert.deepEqual([check.photos[0].width, check.photos[0].height], [900, 700]);

    const lot = boughtLot(check, 50);
    const bought = {
      sellerContactId: null, sellerName: "Fair stall 12", amount: 12, currency: lot.currency, purchasedAt: "2026-12-20", description: null,
      stampIds: lot.stamps.map((s) => s.stampId), photoUploadIds: [await upload()], lotCheckId: lot.checkId,
    };
    await assert.rejects(() => startPurchaseOnPhone(userId, collectionId, { ...bought, lotCheckId: "no-such-check" }), /is a purchase already/);
    assert.equal(await prisma.contact.count({ where: { collectionId } }), 0, "nothing was written, the seller neither");
    const { id: purchaseId } = await startPurchaseOnPhone(userId, collectionId, bought);
    const photosOf = () => prisma.photo.findMany({ where: { purchaseId }, select: { id: true, lotCheckId: true } });
    assert.equal((await photosOf()).length, 2, "the lot's and the one taken with the purchase");
    assert.ok((await photosOf()).some((p) => p.id === lot.photoIds[0] && p.lotCheckId === null));
    const after = await view(started.checkId);
    assert.equal(after.purchaseId, purchaseId);
    assert.equal(after.photos[0].photoId, lot.photoIds[0], "the check goes on showing it");

    await assert.rejects(() => startPurchaseOnPhone(userId, collectionId, { ...bought, photoUploadIds: [] }), /is a purchase already/);
    assert.equal((await addPhotosToLotCheck(userId, collectionId, started.checkId, [await upload()])).ok, false);
    await deleteLotCheck(userId, collectionId, started.checkId);
    assert.equal((await photosOf()).length, 2);
    assert.equal(await lotCheckProgressOf(userId, collectionId, started.checkId), null);
  });

  it("is bought at the desk with its lot, its stamps and its photos", async () => {
    stubProvider([{ stamps: [seen(0, "10 Pf"), seen(1, "5 Pf"), seen(2, "5 Pf")] }]);
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()], amount: 12, currency: "PLN" });
    assert.ok(started.ok);
    await readWaiting();
    const lot = await lotCheckToBuy(userId, collectionId, started.checkId);
    assert.ok(lot);
    assert.deepEqual([lot.currency, lot.bought.price, lot.purchaseId], ["PLN", 12, null]);
    assert.deepEqual([...lot.bought.stampIds].sort(), [catalogue.ids.five, catalogue.ids.ten].sort(), "each stamp once");

    const order = {
      contactId: null, platformId: null, purchasedAt: "2026-12-20", currency: "EUR", shippingCost: 3, status: "preparing" as const,
    };
    const bought = { ...lot.bought, price: 11.5, title: "Danzig, 3 stamps" };
    const before = await prisma.purchase.count({ where: { collectionId } });
    await assert.rejects(() => createPurchase(userId, collectionId, order, { ...bought, checkId: "no-such-check" }), /is a purchase already/);
    await assert.rejects(() => createPurchase(userId, collectionId, order, { ...bought, stampIds: ["no-such-stamp"] }), /not in this collection/);
    assert.equal(await prisma.purchase.count({ where: { collectionId } }), before, "nothing was written");

    const { id } = await createPurchase(userId, collectionId, order, bought);
    const made = await prisma.purchase.findUniqueOrThrow({
      where: { id },
      include: { lots: true, notedStamps: { orderBy: { position: "asc" } }, photos: true },
    });
    assert.deepEqual(made.lots.map((l) => [l.title, l.price?.toFixed(2), l.status]), [["Danzig, 3 stamps", "11.50", "open"]]);
    assert.deepEqual(made.notedStamps.map((s) => s.stampId), bought.stampIds);
    assert.equal(made.photos.length, 1);
    assert.equal(made.toCompleteSince, null, "the whole form was filled in, so nothing is left to complete");
    assert.equal((await lotCheckToBuy(userId, collectionId, started.checkId))?.purchaseId, id);
    await assert.rejects(() => createPurchase(userId, collectionId, order, bought), /is a purchase already/);
    assert.equal(await lotCheckToBuy(userId, collectionId, "no-such-check"), null);
  });

  it("says what is in an auction lot, from two photos of it", async () => {
    stubProvider([{ stamps: [seen(0, "5 Pf"), seen(1, "5 Pf"), seen(2, "15 c", { area: "France" })] }]);
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()] });
    assert.ok(started.ok);
    await readWaiting();
    stubProvider([{ stamps: [seen(0, "5 Pf"), seen(1, "10 Pf", { postmark: "seen" })] }]);
    assert.ok((await addPhotosToLotCheck(userId, collectionId, started.checkId, [await upload()])).ok);
    await readWaiting();

    const { lines, unknown } = checkedLotLines(await view(started.checkId));
    assert.equal(unknown, 1, "the stamp of another area");
    const seller = await prisma.contact.create({ data: { collectionId, name: "Auction house", seller: true } });
    const platform = await prisma.platform.create({ data: { collectionId, name: "Saleroom" } });
    const auctionSaleId = await createAuctionSale(userId, collectionId, {
      sellerId: seller.id, platformId: platform.id, name: null, url: null, endsAt: null, currency: "EUR",
      shippingCost: null, premiumPercent: null, premiumFixed: null,
    });
    const lotId = await createAuctionLot(userId, collectionId, {
      auctionSaleId, lotNo: "7", url: null, title: "Danzig", endsAt: new Date(Date.now() + 3_600_000),
      startingPrice: null, currentBid: null, myBid: null, maxBid: null, notes: null,
    });
    const taken = parseSavedLotLines(lines);
    assert.ok(taken);
    await saveAuctionLotReadLines(userId, collectionId, lotId, taken);
    const saved = await prisma.auctionLotLine.findMany({ where: { auctionLotId: lotId }, orderBy: { quantity: "desc" } });
    assert.deepEqual(saved.map((l) => [l.stampId, l.quantity]), [[catalogue.ids.five, 2], [catalogue.ids.ten, 1]], "the one on both photos once");
    await prisma.auctionSale.delete({ where: { id: auctionSaleId } });
  });

  it("is its owner's alone, and keeps only the latest checks", async () => {
    await assert.rejects(() => getLotCheck("someone-else", collectionId, checkId));
    await prisma.lotCheck.createMany({
      data: Array.from({ length: MAX_LOT_CHECKS_KEPT + 2 }, (_, i) => ({
        collectionId,
        currency: "EUR",
        createdAt: new Date(Date.now() - 86_400_000 - i * 1000),
      })),
    });
    stubProvider([{ stamps: [seen(0, "5 Pf")] }]);
    const started = await startLotCheck(userId, collectionId, { uploadIds: [await upload()], amount: 3 });
    assert.ok(started.ok);
    const kept = await listLotChecks(userId, collectionId);
    assert.equal(kept.length, MAX_LOT_CHECKS_KEPT);
    assert.equal(await prisma.lotCheck.count({ where: { collectionId } }), MAX_LOT_CHECKS_KEPT);
    assert.deepEqual([kept[0].id, kept[0].asked, kept[0].photos, kept[0].reading], [started.checkId, "3.00", 1, true]);
    await readWaiting();
  });
});
