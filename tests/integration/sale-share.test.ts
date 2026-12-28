import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import {
  addSaleLines,
  createSale,
  getSaleDetail,
  setSaleLineItemDamaged,
  setSaleLineItemMissing,
  setSaleStatus,
  swapSaleLineSet,
  updateSaleNote,
} from "../../src/lib/sales/sale-core";
import {
  createSaleShareToken,
  readSaleShareLink,
  revokeSaleShareToken,
  setSaleShareChoiceLocked,
  setSaleShareOptions,
  verifySaleShareToken,
} from "../../src/lib/sale-share";
import {
  canServeSaleSharePhoto,
  confirmBuyerChoice,
  readSaleShareView,
  saveBuyerSetChoice,
} from "../../src/lib/sale-share-choice";
import { createPackingSupply, createPurchaseSupplyLine } from "../../src/lib/packing-supplies";
import { startPackingCard } from "../../src/lib/sales/packing-cards";
import { salesWithConfirmedBuyerChoice } from "../../src/lib/sales/sale-list";

// The buyer chooses their own copy through a share link (#699).
//
// Three things are worth asserting here rather than reasoning about. The token **names one sale**
// and nothing outside it is reachable through it. The pick is the seller's own `swapSaleLineSet`,
// so the copies move and the price stands. And the window is the parcel: open until it is packed,
// closed after, with the buyer free to change their mind in between.

describe("the buyer's copy choice link (#699)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let stampId: string;
  let conditionId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-saleshare-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User saleshare-${ts}`,
        email: `test-saleshare-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-saleshare-${ts}`,
        name: `Collection saleshare-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Stamp Q" } })).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Colnect" } })
    ).id;
  });

  after(async () => {
    // Sales first: `sale_line.offerSetId` and `sale_line_item.itemId` are both Restrict, so a sold
    // set and its copies cannot cascade until the sale that took them goes.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const copy = async () =>
    (await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id;

  /** A live offer at quantity `n`: `n` interchangeable single-copy sets, which is what a listing at
   *  quantity `n` is here (ADR-0013 §2). */
  async function quantityOffer(n: number): Promise<{ offerId: string; setIds: string[] }> {
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    const setIds: string[] = [];
    for (let i = 0; i < n; i++) setIds.push(await addOfferSet(userId, collectionId, offerId, [await copy()]));
    await setOfferState(userId, collectionId, offerId, "ready");
    await setOfferState(userId, collectionId, offerId, "active");
    return { offerId, setIds };
  }

  const setItemIds = (setId: string) =>
    prisma.offerSetItem
      .findMany({ where: { offerSetId: setId }, select: { itemId: true } })
      .then((rows) => rows.map((r) => r.itemId));

  async function saleWithPendingLine(): Promise<{
    saleId: string;
    lineId: string;
    offerId: string;
    setIds: string[];
  }> {
    const { offerId, setIds } = await quantityOffer(3);
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: "TX-1",
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      // What an automatic pick writes (#697/#698): the line names a set so every read keeps working,
      // and says that nobody has chosen it.
      {
        offerId,
        offerSetId: setIds[0],
        price: "4.25",
        itemIds: await setItemIds(setIds[0]),
        setChoicePending: true,
      },
    ]);
    const line = await prisma.saleLine.findFirstOrThrow({
      where: { saleId },
      select: { id: true },
    });
    return { saleId, lineId: line.id, offerId, setIds };
  }

  /** What the page is told, to look for a price in: a time can read like one, as 23:27:54.251 does. */
  const withoutItsTimes = (view: object) => JSON.stringify({ ...view, soldAt: "", readAt: "" });

  const lineOf = (lineId: string) =>
    prisma.saleLine.findUniqueOrThrow({
      where: { id: lineId },
      select: {
        offerSetId: true,
        price: true,
        setChoicePending: true,
        setChosenByBuyerAt: true,
        items: { select: { itemId: true } },
      },
    });

  async function access(saleId: string) {
    const { token } = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
    const verified = await verifySaleShareToken(token);
    assert.equal(verified.ok, true);
    return { token, access: verified.ok ? verified.access : null! };
  }

  describe("the link itself", () => {
    it("resolves to exactly the sale it was minted for, and records the visit", async () => {
      const { saleId } = await saleWithPendingLine();
      const { token } = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });

      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok, true);
      if (!verified.ok) return;
      assert.equal(verified.access.saleId, saleId);
      assert.equal(verified.access.ownerId, userId);
      assert.equal(verified.access.collectionId, collectionId);

      const link = await readSaleShareLink(userId, collectionId, saleId);
      assert.ok(link?.lastUsedAt, "opening the page is the one receipt the seller gets");
    });

    it("refuses an invented address and another credential's prefix", async () => {
      const { saleId } = await saleWithPendingLine();
      assert.deepEqual(await verifySaleShareToken("stmps_nonsense"), {
        ok: false,
        reason: "unknown",
      });
      const { token } = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      // A trade's share link authorises a different thing and is told apart before anything is
      // hashed.
      assert.deepEqual(await verifySaleShareToken(token.replace("stmps_", "stmpx_")), {
        ok: false,
        reason: "unknown",
      });
    });

    it("keeps the language the seller chose, and the buyer's page can read it back (#2759)", async () => {
      const { saleId } = await saleWithPendingLine();
      const { token } = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null, language: "PL-pl" });
      assert.equal((await readSaleShareLink(userId, collectionId, saleId))?.language, "pl");
      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok && verified.access.language, "pl");

      // Saved with the expiry and leaving the address alone; left out, it stays.
      await setSaleShareOptions(userId, collectionId, saleId, { expiresAt: null, language: "es" });
      assert.equal((await readSaleShareLink(userId, collectionId, saleId))?.language, "es");
      await setSaleShareOptions(userId, collectionId, saleId, { expiresAt: null });
      assert.equal((await readSaleShareLink(userId, collectionId, saleId))?.language, "es");
      assert.equal((await verifySaleShareToken(token)).ok, true);

      // A link made without one reads as none, which opens in English.
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      assert.equal((await readSaleShareLink(userId, collectionId, saleId))?.language, null);
    });

    it("has one address at a time, and withdrawing means the old one stops working", async () => {
      const { saleId } = await saleWithPendingLine();
      const first = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      const second = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      assert.deepEqual(await verifySaleShareToken(first.token), { ok: false, reason: "unknown" });
      assert.equal((await verifySaleShareToken(second.token)).ok, true);

      await revokeSaleShareToken(userId, collectionId, saleId);
      assert.deepEqual(await verifySaleShareToken(second.token), { ok: false, reason: "unknown" });
      assert.equal(await readSaleShareLink(userId, collectionId, saleId), null);
    });

    it("is not another user's to mint or read", async () => {
      const { saleId } = await saleWithPendingLine();
      await assert.rejects(() => createSaleShareToken("someone-else", collectionId, saleId, { expiresAt: null }));
      await assert.rejects(() => readSaleShareLink("someone-else", collectionId, saleId));
    });

    it("reaches the sale screen, so the header can say a question is out there", async () => {
      const { saleId } = await saleWithPendingLine();
      assert.equal((await getSaleDetail(userId, collectionId, saleId))?.share, null);
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      const detail = await getSaleDetail(userId, collectionId, saleId);
      assert.ok(detail?.share, "the link is a fact about the sale, not a second fetch");
    });

    it("hands the dialog the platform's default expiry in hours, or none (#2893)", async () => {
      const { saleId } = await saleWithPendingLine();
      assert.equal((await getSaleDetail(userId, collectionId, saleId))?.shareExpiryHoursDefault, null);
      await prisma.platform.update({ where: { id: platformId }, data: { buyerLinkExpiryHours: 48 } });
      try {
        assert.equal((await getSaleDetail(userId, collectionId, saleId))?.shareExpiryHoursDefault, 48);
      } finally {
        await prisma.platform.update({ where: { id: platformId }, data: { buyerLinkExpiryHours: null } });
      }
    });

    it("stores the exact instant the seller picked, time included (#2893)", async () => {
      const { saleId } = await saleWithPendingLine();
      const expiresAt = new Date("2099-12-10T17:30:00.000Z");
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt });
      assert.equal((await getSaleDetail(userId, collectionId, saleId))?.share?.expiresAt, expiresAt.toISOString());
    });
  });

  describe("the page", () => {
    it("asks about the pending line, offering every set of its own listing", async () => {
      const { saleId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      const view = await readSaleShareView(a);
      assert.ok(view);
      assert.equal(view.lines.length, 1);
      assert.deepEqual(
        view.lines[0].options.map((o) => o.offerSetId).sort(),
        [...setIds].sort(),
        "all three copies of the listing, the one pencilled in included"
      );
      // Each option is named by its copy's own number, as the seller sees it in the app (#2772).
      const itemNos = await Promise.all(
        view.lines[0].options.map(async (o) => {
          const [itemId] = await setItemIds(o.offerSetId);
          return (await prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { itemNo: true } })).itemNo;
        })
      );
      assert.deepEqual(view.lines[0].options.map((o) => o.label), itemNos.map((no) => `#${no}`));
      // Nothing is marked as chosen while nobody has chosen: the set the line names was picked, not
      // chosen, and marking it would present an automatic pick as the buyer's own decision.
      assert.deepEqual(view.lines[0].options.map((o) => o.chosen), [false, false, false]);
      assert.equal(view.lines[0].answered, false);
      assert.equal(view.open, true);
      // The order is identified, and nothing else about the sale is: no figures anywhere in it.
      assert.equal(view.orderRef, "TX-1");
      assert.equal(withoutItsTimes(view).includes("4.25"), false);
    });

    it("gives the numbers in parts, the main one first, and the condition once, translated (#2897)", async () => {
      const { saleId } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      const mi = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel 2897", abbreviation: "Mi" } });
      const fi = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer 2897", abbreviation: "Fi" } });
      const area = await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Area 2897",
          primaryCatalogVendorId: fi.id,
          collectionAreaVendors: {
            create: [{ catalogVendorId: mi.id, areaPrefix: "DE-GO" }, { catalogVendorId: fi.id }],
          },
        },
      });
      // Recorded Michel first: the area's leading catalogue still leads.
      await prisma.stampCatalogNumber.create({ data: { stampId, catalogVendorId: mi.id, number: "23" } });
      await prisma.stampCatalogNumber.create({ data: { stampId, catalogVendorId: fi.id, number: "GG 23" } });
      await prisma.stampCollectionArea.create({ data: { stampId, collectionAreaId: area.id, isPrimary: true } });
      await prisma.stampConditionTranslation.create({
        data: { stampConditionId: conditionId, language: "pl", name: "Używany" },
      });
      try {
        const en = await readSaleShareView(a, "en");
        assert.deepEqual(en?.lines[0].stamps[0].numbers, [
          { catalog: "Fi", number: "GG 23", main: true },
          { catalog: "Mi", number: "DE-GO 23", main: false },
        ]);
        // Every copy of the listing is in one condition, said once for the line.
        // As the app shows it (#2915): the short code, the full name beside it for the hover.
        assert.deepEqual(en?.lines[0].conditions, [{ label: "U", name: "Used", color: null }]);
        assert.deepEqual((await readSaleShareView(a, "pl"))?.lines[0].conditions, [
          { label: "U", name: "Używany", color: null },
        ]);
      } finally {
        await prisma.stampConditionTranslation.deleteMany({ where: { stampConditionId: conditionId } });
        await prisma.stampCollectionArea.deleteMany({ where: { stampId } });
        await prisma.stampCatalogNumber.deleteMany({ where: { stampId } });
      }
    });

    it("names a stamp by its own name, else by its series', in the page's language (#2770)", async () => {
      const { saleId } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      assert.equal((await readSaleShareView(a))?.lines[0].stamps[0].name, "Stamp Q");

      const areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
      const issue = await prisma.issue.create({
        data: { collectionId, issueNo: 92770, collectionAreaId: areaId, name: "Olympic Games" },
      });
      await prisma.issueMember.create({ data: { issueId: issue.id, stampId } });
      await prisma.issueTranslation.create({
        data: { issueId: issue.id, language: "pl", name: "Igrzyska Olimpijskie" },
      });
      await prisma.stamp.update({ where: { id: stampId }, data: { name: null } });
      try {
        assert.equal((await readSaleShareView(a, "en"))?.lines[0].stamps[0].name, "Olympic Games");
        assert.equal((await readSaleShareView(a, "pl"))?.lines[0].stamps[0].name, "Igrzyska Olimpijskie");
      } finally {
        await prisma.stamp.update({ where: { id: stampId }, data: { name: "Stamp Q" } });
        await prisma.issueMember.deleteMany({ where: { issueId: issue.id } });
      }
    });

    it("never shows the collector's private note (#2379)", async () => {
      const { saleId } = await saleWithPendingLine();
      await updateSaleNote(userId, collectionId, saleId, "Buyer haggled hard — PRIVATE-NOTE-2379");
      const { access: a } = await access(saleId);
      const view = await readSaleShareView(a);
      assert.ok(view);
      assert.equal(JSON.stringify(view).includes("PRIVATE-NOTE-2379"), false);
    });

    it("says nothing is outstanding once the seller has settled the line themselves", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      await swapSaleLineSet(userId, collectionId, lineId, setIds[1]);
      const view = await readSaleShareView(a);
      assert.deepEqual(view?.lines, [], "a line the seller settled leaves the page");
    });

    it("keeps the seller's order of the lots when the buyer picks one (#2924)", async () => {
      const { saleId, lineId: first } = await saleWithPendingLine();
      for (let i = 0; i < 2; i++) {
        const { offerId, setIds } = await quantityOffer(2);
        await addSaleLines(userId, collectionId, saleId, [
          { offerId, offerSetId: setIds[0], price: "4.25", itemIds: await setItemIds(setIds[0]), setChoicePending: true },
        ]);
      }
      const { access: a } = await access(saleId);
      const before = (await readSaleShareView(a))!.lines.map((l) => l.lineId);
      assert.equal(before.length, 3);
      assert.equal(before[0], first);
      const [, setB] = (await readSaleShareView(a))!.lines[0].options.map((o) => o.offerSetId);
      await swapSaleLineSet(userId, collectionId, first, setB, { byBuyer: true });
      assert.deepEqual((await readSaleShareView(a))!.lines.map((l) => l.lineId), before);
    });
  });

  describe("the pick", () => {
    it("moves the copies, keeps the price, clears the flag and records who chose", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);

      await saveBuyerSetChoice(a, lineId, setIds[2]);

      const line = await lineOf(lineId);
      assert.equal(line.offerSetId, setIds[2]);
      assert.equal(line.setChoicePending, false);
      assert.equal(Number(line.price).toFixed(2), "4.25", "the price is what the buyer paid");
      assert.deepEqual(line.items.map((i) => i.itemId), await setItemIds(setIds[2]));
      assert.ok(line.setChosenByBuyerAt, "the seller sees who chose");
    });

    it("keeps the line on the page afterwards, so the buyer can change their mind", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      await saveBuyerSetChoice(a, lineId, setIds[2]);

      const view = await readSaleShareView(a);
      assert.equal(view?.lines.length, 1);
      assert.equal(view?.lines[0].answered, true);
      assert.deepEqual(
        view?.lines[0].options.filter((o) => o.chosen).map((o) => o.offerSetId),
        [setIds[2]]
      );

      await saveBuyerSetChoice(a, lineId, setIds[1]);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[1]);
    });

    it("is overridden by the seller, and stops being the buyer's answer when it is", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      await saveBuyerSetChoice(a, lineId, setIds[2]);

      // The parcel is the seller's to pack, and once they have overridden the pick the line is no
      // longer the buyer's answer — so the mark goes and the line leaves the buyer's page.
      await swapSaleLineSet(userId, collectionId, lineId, setIds[0]);
      const line = await lineOf(lineId);
      assert.equal(line.offerSetId, setIds[0]);
      assert.equal(line.setChosenByBuyerAt, null);
      assert.deepEqual((await readSaleShareView(a))?.lines, []);
    });

    it("refuses a line that is not on this order", async () => {
      const first = await saleWithPendingLine();
      const second = await saleWithPendingLine();
      const { access: a } = await access(first.saleId);
      await assert.rejects(
        () => saveBuyerSetChoice(a, second.lineId, second.setIds[1]),
        /not one this order is asking about/
      );
      assert.equal((await lineOf(second.lineId)).offerSetId, second.setIds[0]);
    });

    it("refuses a set of another listing", async () => {
      const { saleId, lineId } = await saleWithPendingLine();
      const other = await quantityOffer(1);
      const { access: a } = await access(saleId);
      await assert.rejects(() => saveBuyerSetChoice(a, lineId, other.setIds[0]));
    });

    it("closes when the parcel is packed", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: open } = await access(saleId);
      await setSaleStatus(userId, collectionId, saleId, "packed");

      // The page still opens — the buyer is entitled to see what was chosen — and says why it no
      // longer asks.
      const { access: closed } = await access(saleId);
      const view = await readSaleShareView(closed);
      assert.equal(view?.open, false);
      assert.match(view?.closedMessage ?? "", /packed/);

      // Including through a token resolved before the parcel was packed: the status is read at
      // resolve time, and the write asks again.
      assert.equal(open.status, "ordered");
      await assert.rejects(() => saveBuyerSetChoice(closed, lineId, setIds[1]), /packed/);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[0]);
    });
  });

  describe("the seller's lock (#2802)", () => {
    it("keeps the link working and the buyer's pick on the page, read-only", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { token, access: before } = await access(saleId);
      await saveBuyerSetChoice(before, lineId, setIds[2]);

      const link = await setSaleShareChoiceLocked(userId, collectionId, saleId, true);
      assert.ok(link.choiceLockedAt, "the dialog reads the lock back");

      // The same address still resolves — nothing expired, nothing was withdrawn.
      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok, true);
      const locked = verified.ok ? verified.access : null!;
      assert.equal(locked.choiceLocked, true);

      const view = await readSaleShareView(locked, "pl");
      assert.equal(view?.open, false);
      assert.match(view?.closedMessage ?? "", /zablokowany/, "said in the page's language");
      assert.equal(view?.closedTitle, "Wybór zablokowany", "the banner's title (#2828)");
      assert.deepEqual(
        view?.lines[0].options.filter((o) => o.chosen).map((o) => o.offerSetId),
        [setIds[2]],
        "the buyer still sees what they picked"
      );

      await assert.rejects(() => saveBuyerSetChoice(locked, lineId, setIds[1]), /locked/);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[2]);
    });

    it("unlocks again, and survives a new address", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      const first = await setSaleShareChoiceLocked(userId, collectionId, saleId, true);
      // Locking twice keeps the time it was first locked.
      const again = await setSaleShareChoiceLocked(userId, collectionId, saleId, true);
      assert.equal(again.choiceLockedAt, first.choiceLockedAt);

      // A new address is not a way to reopen a choice the seller closed.
      const { access: regenerated } = await access(saleId);
      assert.equal(regenerated.choiceLocked, true);
      assert.equal((await getSaleDetail(userId, collectionId, saleId))?.share?.choiceLockedAt, first.choiceLockedAt);

      const unlocked = await setSaleShareChoiceLocked(userId, collectionId, saleId, false);
      assert.equal(unlocked.choiceLockedAt, null);
      const { access: open } = await access(saleId);
      assert.equal(open.choiceLocked, false);
      await saveBuyerSetChoice(open, lineId, setIds[1]);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[1]);
    });

    it("is the seller's alone, and needs a link to lock", async () => {
      const { saleId } = await saleWithPendingLine();
      await assert.rejects(() => setSaleShareChoiceLocked(userId, collectionId, saleId, true), /no buyer link/);
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      await assert.rejects(() => setSaleShareChoiceLocked("someone-else", collectionId, saleId, true));
    });

    it("leaves the packed notice in charge once the parcel is packed", async () => {
      const { saleId } = await saleWithPendingLine();
      await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null });
      await setSaleShareChoiceLocked(userId, collectionId, saleId, true);
      await setSaleStatus(userId, collectionId, saleId, "packed");
      const { access: a } = await access(saleId);
      const view = await readSaleShareView(a);
      assert.equal(view?.open, false);
      assert.match(view?.closedMessage ?? "", /packed/);
    });
  });

  describe("the link's expiry (#2886)", () => {
    it("hands the page the closing time while the choice is open", async () => {
      const { saleId } = await saleWithPendingLine();
      const closesAt = new Date(Date.now() + 3 * 86_400_000);
      const { token } = await createSaleShareToken(userId, collectionId, saleId, { expiresAt: closesAt });
      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok, true);
      const a = verified.ok ? verified.access : null!;
      assert.equal(a.expired, false);
      const view = await readSaleShareView(a);
      assert.equal(view?.open, true);
      assert.equal(view?.closesAt, closesAt.toISOString());

      // No expiry, no countdown.
      await setSaleShareOptions(userId, collectionId, saleId, { expiresAt: null });
      const { access: none } = await access(saleId);
      assert.equal((await readSaleShareView(none))?.closesAt, null);
    });

    it("keeps the link working once it passes, with the choice locked like the seller's lock", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { token, access: before } = await access(saleId);
      await saveBuyerSetChoice(before, lineId, setIds[2]);

      await setSaleShareOptions(userId, collectionId, saleId, { expiresAt: new Date("2020-01-01") });

      // Not a refusal: the same address still resolves and the page still opens.
      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok, true);
      const expired = verified.ok ? verified.access : null!;
      assert.equal(expired.expired, true);
      assert.equal(expired.choiceLocked, false, "the seller's own lock is untouched");

      const view = await readSaleShareView(expired, "pl");
      assert.equal(view?.open, false);
      assert.equal(view?.closesAt, null, "nothing left to count down");
      assert.equal(view?.closedTitle, "Wybór zablokowany");
      assert.match(view?.closedMessage ?? "", /Czas na wybór minął/);
      assert.deepEqual(
        view?.lines[0].options.filter((o) => o.chosen).map((o) => o.offerSetId),
        [setIds[2]],
        "the buyer still sees what they picked"
      );

      // Enforced by the server, not only drawn by the page.
      await assert.rejects(() => saveBuyerSetChoice(expired, lineId, setIds[1]), /time for choosing has ended/);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[2]);

      // Moving the date forward opens the same address again.
      await setSaleShareOptions(userId, collectionId, saleId, { expiresAt: new Date(Date.now() + 86_400_000) });
      const again = await verifySaleShareToken(token);
      assert.equal(again.ok && again.access.expired, false);
      await saveBuyerSetChoice(again.ok ? again.access : null!, lineId, setIds[1]);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[1]);
    });
  });

  describe("the buyer's confirmation (#2910)", () => {
    it("closes the choice like the seller's lock, under a banner that names the buyer's own act", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { token, access: before } = await access(saleId);
      await saveBuyerSetChoice(before, lineId, setIds[2]);

      const { confirmedAt } = await confirmBuyerChoice(before);

      const verified = await verifySaleShareToken(token);
      assert.equal(verified.ok, true, "the page still opens");
      const confirmed = verified.ok ? verified.access : null!;
      assert.equal(confirmed.choiceLocked, true, "confirming sets the lock");
      assert.equal(confirmed.choiceConfirmed, true);

      const view = await readSaleShareView(confirmed, "pl");
      assert.equal(view?.open, false);
      assert.equal(view?.confirmed, true);
      assert.equal(view?.closedTitle, "Wybór potwierdzony");
      assert.match(view?.closedMessage ?? "", /potwierdzony/);
      assert.deepEqual(
        view?.lines[0].options.filter((o) => o.chosen).map((o) => o.offerSetId),
        [setIds[2]],
        "the buyer still sees what they picked"
      );

      // Enforced by the server: no pick and no second confirmation.
      await assert.rejects(() => saveBuyerSetChoice(confirmed, lineId, setIds[1]), /confirmed/);
      await assert.rejects(() => confirmBuyerChoice(confirmed), /confirmed/);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[2]);

      // The seller sees it, and when.
      const share = (await getSaleDetail(userId, collectionId, saleId))?.share;
      assert.equal(share?.choiceConfirmedAt, confirmedAt);
      assert.equal(share?.choiceLockedAt, confirmedAt);
      assert.equal((await readSaleShareLink(userId, collectionId, saleId))?.choiceConfirmedAt, confirmedAt);
    });

    it("is listed for the seller until the parcel is packed", async () => {
      const { saleId } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      const listed = async () =>
        (await salesWithConfirmedBuyerChoice(userId, collectionId, 100)).sales.some((s) => s.id === saleId);
      assert.equal(await listed(), false);
      await confirmBuyerChoice(a);
      assert.equal(await listed(), true);
      await setSaleStatus(userId, collectionId, saleId, "packed");
      assert.equal(await listed(), false, "packed: nothing left to wait for");
      await assert.rejects(() => salesWithConfirmedBuyerChoice("someone-else", collectionId, 10));
    });

    it("is reopened, confirmation and all, by the seller's Open", async () => {
      const { saleId, lineId, setIds } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      await confirmBuyerChoice(a);

      const reopened = await setSaleShareChoiceLocked(userId, collectionId, saleId, false);
      assert.equal(reopened.choiceLockedAt, null);
      assert.equal(reopened.choiceConfirmedAt, null, "Open clears the buyer's confirmation too");

      const { access: open } = await access(saleId);
      assert.equal(open.choiceLocked, false);
      assert.equal(open.choiceConfirmed, false);
      await saveBuyerSetChoice(open, lineId, setIds[1]);
      assert.equal((await lineOf(lineId)).offerSetId, setIds[1]);
      // And the buyer can confirm again.
      await confirmBuyerChoice(open);
    });

    it("is refused once the choice is closed by the seller, the expiry or the parcel", async () => {
      const locked = await saleWithPendingLine();
      const { access: lockedAccess } = await access(locked.saleId);
      await setSaleShareChoiceLocked(userId, collectionId, locked.saleId, true);
      const { access: afterLock } = await access(locked.saleId);
      await assert.rejects(() => confirmBuyerChoice(afterLock), /locked/);
      // A page read before the lock landed is refused too: the write only takes a clear lock.
      await assert.rejects(() => confirmBuyerChoice(lockedAccess), /locked/);
      assert.equal((await readSaleShareLink(userId, collectionId, locked.saleId))?.choiceConfirmedAt, null);

      const expired = await saleWithPendingLine();
      const { token } = await createSaleShareToken(userId, collectionId, expired.saleId, {
        expiresAt: new Date("2020-01-01"),
      });
      const verified = await verifySaleShareToken(token);
      await assert.rejects(
        () => confirmBuyerChoice(verified.ok ? verified.access : null!),
        /time for choosing has ended/
      );

      const packed = await saleWithPendingLine();
      await setSaleStatus(userId, collectionId, packed.saleId, "packed");
      const { access: packedAccess } = await access(packed.saleId);
      await assert.rejects(() => confirmBuyerChoice(packedAccess), /packed/);
    });
  });

  describe("whole sets, the rest of the order and unknown variants (#3120)", () => {
    /** A live offer whose two sets are each a run of two different stamps, sold on a pending line. */
    async function saleWithSetLine() {
      const second = (await prisma.stamp.create({ data: { collectionId, name: "Stamp R" } })).id;
      const run = async () => [
        (await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id,
        (await createItem(userId, collectionId, { stampId: second, conditionId, forSale: true })).id,
      ];
      const offerId = await createOffer(userId, collectionId, {
        platformId,
        url: null,
        price: "9.00",
        currency: "EUR",
        listingDate: null,
      });
      const runs = [await run(), await run()];
      const setIds = [await addOfferSet(userId, collectionId, offerId, runs[0]), await addOfferSet(userId, collectionId, offerId, runs[1])];
      await setOfferState(userId, collectionId, offerId, "ready");
      await setOfferState(userId, collectionId, offerId, "active");
      const saleId = await createSale(userId, collectionId, {
        platformId,
        buyerId: null,
        externalRef: "TX-3110",
        transactionUrl: null,
        soldAt: new Date(),
        currency: "EUR",
        buyerHandling: null,
        buyerPaidTotal: null,
        commission: null,
      });
      await addSaleLines(userId, collectionId, saleId, [
        { offerId, offerSetId: setIds[0], price: "8.50", itemIds: runs[0], setChoicePending: true },
      ]);
      return { saleId, setIds, runs };
    }

    it("shows every copy of each lot, in the set's order, and still offers whole lots only", async () => {
      const { saleId, setIds, runs } = await saleWithSetLine();
      const { access: a } = await access(saleId);
      const view = (await readSaleShareView(a))!;
      assert.equal(view.lines.length, 1);
      assert.deepEqual(view.lines[0].options.map((o) => o.offerSetId), setIds, "one option per lot");
      const itemNo = async (id: string) =>
        (await prisma.item.findUniqueOrThrow({ where: { id }, select: { itemNo: true } })).itemNo;
      for (const [index, option] of view.lines[0].options.entries()) {
        assert.deepEqual(
          option.pieces.map((p) => p.label),
          await Promise.all(runs[index].map(async (id) => `#${await itemNo(id)}`)),
          "both copies of the lot, the second stamp of the run included"
        );
        assert.deepEqual(option.pieces.map((p) => p.unknownVariant), [false, false]);
        assert.deepEqual(option.pieces.map((p) => p.caption), [null, null], "no catalogue number on file");
      }
      assert.deepEqual(view.otherLines, [], "nothing else is on this order");
    });

    it("marks a copy of a stamp whose variant is not settled, and not its main type", async () => {
      const { saleId } = await saleWithPendingLine();
      const child = await prisma.stamp.create({
        data: { collectionId, name: "Stamp Q a", parentId: stampId, actsAsVariantOverride: true },
      });
      try {
        const { access: a } = await access(saleId);
        const pieces = (await readSaleShareView(a))!.lines[0].options.flatMap((o) => o.pieces);
        assert.deepEqual(pieces.map((p) => p.unknownVariant), [true, true, true]);
        // The umbrella that can also be the main type: a copy that says it is, is not unknown.
        const [first] = (await readSaleShareView(a))!.lines[0].options;
        const [itemId] = await setItemIds(first.offerSetId);
        await prisma.stamp.update({ where: { id: stampId }, data: { canBeMainType: true } });
        await prisma.item.update({ where: { id: itemId }, data: { asMainType: true } });
        const again = (await readSaleShareView(a))!.lines[0].options;
        assert.deepEqual(
          again.map((o) => o.pieces[0].unknownVariant),
          again.map((o) => o.offerSetId !== first.offerSetId)
        );
      } finally {
        await prisma.stamp.update({ where: { id: stampId }, data: { canBeMainType: false } });
        await prisma.stamp.delete({ where: { id: child.id } });
      }
    });

    it("lists the lines with nothing to choose, with their pictures and no prices", async () => {
      const { saleId, lineId } = await saleWithPendingLine();
      // A line the seller settled, and a free extra.
      const { offerId, setIds } = await quantityOffer(2);
      await addSaleLines(userId, collectionId, saleId, [
        { offerId, offerSetId: setIds[0], price: "6.75", itemIds: await setItemIds(setIds[0]) },
      ]);
      const extra = await copy();
      await prisma.saleLine.create({
        data: { saleId, price: "0", freeExtra: true, items: { create: [{ itemId: extra }] } },
      });
      const photo = await prisma.photo.create({
        data: {
          itemId: extra,
          role: "front",
          storageBackend: "local",
          storageKey: `saleshare-rest-${Date.now()}`,
          mime: "image/jpeg",
          width: 10,
          height: 10,
          sizeBytes: 1,
        },
      });
      try {
        const { access: a } = await access(saleId);
        const view = (await readSaleShareView(a))!;
        assert.deepEqual(view.lines.map((l) => l.lineId), [lineId], "the question is unchanged");
        assert.equal(view.otherLines.length, 2);
        assert.deepEqual(view.otherLines.map((l) => l.freeExtra), [false, true]);
        assert.deepEqual(view.otherLines[1].pieces[0].photoIds, [photo.id]);
        assert.equal(view.otherLines[0].stamps[0].name, "Stamp Q");
        assert.equal(withoutItsTimes(view).includes("6.75"), false, "no prices");
        assert.equal(await canServeSaleSharePhoto(a, photo.id), true, "a copy on this order is servable");
      } finally {
        await prisma.photo.delete({ where: { id: photo.id } });
      }
    });
  });

  describe("copies not found at the packing table (#3162)", () => {
    it("names a missing copy for the banner and marks it where the page draws it", async () => {
      const { saleId, lineId } = await saleWithPendingLine();
      const { offerId, setIds } = await quantityOffer(2);
      const settled = await setItemIds(setIds[0]);
      await addSaleLines(userId, collectionId, saleId, [{ offerId, offerSetId: setIds[0], price: "6.75", itemIds: settled }]);
      const { access: a } = await access(saleId);

      let view = (await readSaleShareView(a))!;
      assert.deepEqual(view.missing, [], "nothing is missing on an ordinary order");

      // One copy of the settled line, and the copy on the line still being chosen.
      const [pendingCopy] = (await lineOf(lineId)).items.map((i) => i.itemId);
      await setSaleLineItemMissing(userId, collectionId, settled[0], true);
      await setSaleLineItemMissing(userId, collectionId, pendingCopy, true);
      const itemNo = async (id: string) =>
        `#${(await prisma.item.findUniqueOrThrow({ where: { id }, select: { itemNo: true } })).itemNo}`;

      view = (await readSaleShareView(a))!;
      assert.deepEqual(
        view.missing.map((p) => p.label),
        [await itemNo(pendingCopy), await itemNo(settled[0])],
        "in the order's own order"
      );
      assert.ok(view.missing.every((p) => p.missing));
      assert.deepEqual(view.otherLines[0].pieces.map((p) => p.missing), [true]);
      // Only the copy on the order is missing; the other candidates are not in the parcel to be missed.
      const current = (await lineOf(lineId)).offerSetId;
      assert.deepEqual(
        view.lines[0].options.map((o) => o.pieces[0].missing),
        view.lines[0].options.map((o) => o.offerSetId === current)
      );

      await setSaleLineItemMissing(userId, collectionId, settled[0], false);
      view = (await readSaleShareView(a))!;
      assert.deepEqual(view.missing.map((p) => p.label), [await itemNo(pendingCopy)]);
      assert.deepEqual(view.otherLines[0].pieces.map((p) => p.missing), [false]);
    });

    it("names a damaged copy apart from the missing, and nothing of the cards or supplies (#3718)", async () => {
      const { saleId } = await saleWithPendingLine();
      const { offerId, setIds } = await quantityOffer(2);
      const settled = await setItemIds(setIds[0]);
      await addSaleLines(userId, collectionId, saleId, [{ offerId, offerSetId: setIds[0], price: "6.75", itemIds: settled }]);
      const supplyId = await createPackingSupply(userId, collectionId, "Reused stock sheet");
      const purchase = await prisma.purchase.create({
        data: { collectionId, purchaseNo: 3718, purchasedAt: new Date("2026-01-01"), currency: "EUR" },
      });
      await createPurchaseSupplyLine(userId, collectionId, purchase.id, { supplyId, quantity: 1, price: 1 });
      const { access: a } = await access(saleId);
      await startPackingCard(userId, collectionId, saleId, { supplyId, name: "Card for the buyer" });
      await setSaleLineItemDamaged(userId, collectionId, settled[0], true);

      const view = (await readSaleShareView(a))!;
      const label = `#${(await prisma.item.findUniqueOrThrow({ where: { id: settled[0] }, select: { itemNo: true } })).itemNo}`;
      assert.deepEqual(view.damaged.map((p) => p.label), [label]);
      assert.deepEqual(view.missing, []);
      assert.deepEqual(view.otherLines[0].pieces.map((p) => [p.damaged, p.missing]), [[true, false]]);
      assert.doesNotMatch(JSON.stringify(view), /Reused stock sheet|Card for the buyer/);
    });
  });

  describe("the scans", () => {
    it("serves a candidate's picture and refuses one from outside the order", async () => {
      const { saleId } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      const candidateId = (await readSaleShareView(a))!.lines[0].options[1].offerSetId;
      const candidateItem = (await setItemIds(candidateId))[0];
      const stranger = await copy();

      const mine = await prisma.photo.create({
        data: {
          itemId: candidateItem,
          storageBackend: "local",
          storageKey: `saleshare-${Date.now()}-a`,
          mime: "image/jpeg",
          width: 10,
          height: 10,
          sizeBytes: 1,
        },
      });
      const theirs = await prisma.photo.create({
        data: {
          itemId: stranger,
          storageBackend: "local",
          storageKey: `saleshare-${Date.now()}-b`,
          mime: "image/jpeg",
          width: 10,
          height: 10,
          sizeBytes: 1,
        },
      });

      assert.equal(await canServeSaleSharePhoto(a, mine.id), true);
      assert.equal(
        await canServeSaleSharePhoto(a, theirs.id),
        false,
        "a copy that is not one of this order's candidates is not reachable through this token"
      );
      await prisma.photo.deleteMany({ where: { id: { in: [mine.id, theirs.id] } } });
    });

    it("hands the viewer each copy's sides with a scale, named plainly (#2898)", async () => {
      const { saleId } = await saleWithPendingLine();
      const { access: a } = await access(saleId);
      const [first, second] = (await readSaleShareView(a))!.lines[0].options;
      const [firstItem] = await setItemIds(first.offerSetId);
      const [secondItem] = await setItemIds(second.offerSetId);
      const profile = await prisma.scanningProfile.create({
        data: { collectionId, name: "PRIVATE-SCANNER-2898", nominalDpi: 1200 },
      });
      const photo = (itemId: string, role: string, scale: object) =>
        prisma.photo.create({
          data: {
            itemId,
            role,
            storageBackend: "local",
            storageKey: `saleshare-viewer-${Date.now()}-${Math.random()}`,
            mime: "image/jpeg",
            width: 800,
            height: 1000,
            originalWidth: 800,
            originalHeight: 1000,
            sizeBytes: 1,
            ...scale,
          },
        });
      const front = await photo(firstItem, "front", { scanningProfileId: profile.id });
      const back = await photo(firstItem, "back", { scanDpi: 600 });
      const phone = await photo(secondItem, "front", { noScale: true });
      try {
        const view = (await readSaleShareView(a))!;
        const byId = new Map(view.lines[0].options.map((o) => [o.offerSetId, o]));
        assert.deepEqual(byId.get(first.offerSetId)!.copies[0].sides, [
          { side: "front", photoId: front.id, frame: { width: 800, height: 1000 }, scanningProfileId: profile.id },
          { side: "back", photoId: back.id, frame: { width: 800, height: 1000 }, scanningProfileId: "dpi:600" },
        ]);
        // A picture marked *No scale* is looked at, never measured.
        assert.deepEqual(byId.get(second.offerSetId)!.copies[0].sides, [
          { side: "front", photoId: phone.id, frame: null, scanningProfileId: null },
        ]);
        assert.deepEqual(
          view.scanning.profiles.map((p) => p.name).sort(),
          ["Scan", "Stated resolution"],
          "the scales go out under a plain name, never the collector's name for the scanner"
        );
        assert.equal(JSON.stringify(view).includes("PRIVATE-SCANNER-2898"), false);
      } finally {
        await prisma.photo.deleteMany({ where: { id: { in: [front.id, back.id, phone.id] } } });
        await prisma.scanningProfile.delete({ where: { id: profile.id } });
      }
    });
  });
});
