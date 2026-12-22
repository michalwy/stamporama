import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { attachItemsToLot, listAttachableCopies } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";

// Attaching a copy that already exists to a lot (#388). The rules under test all follow from
// cost-basis being frozen at lot close (ADR-0009 §3): both ends must be open, a re-link off
// another open lot needs explicit consent, and nothing but `lotId` may change.

describe("attachItemsToLot (#388)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let targetLotId: string;
  let otherOpenLotId: string;
  let closedLotId: string;
  let platformId: string;
  let nextItemNo = 1;

  async function addCopy(
    lotId: string | null,
    overrides: { deliveryState?: string; inCollection?: boolean } = {}
  ) {
    const item = await prisma.item.create({
      data: {
        collectionId,
        itemNo: nextItemNo++,
        stampId,
        conditionId,
        lotId,
        deliveryState: overrides.deliveryState ?? "delivered",
        inCollection: overrides.inCollection ?? true,
      },
      select: { id: true },
    });
    return item.id;
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-attach-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User attach-${ts}`,
        email: `test-attach-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-attach-${ts}`,
        name: `Collection attach-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;

    const area = await prisma.collectionArea.create({
      data: { collectionId, name: "Germany" },
    });
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    conditionId = condition.id;
    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Test stamp" } });
    stampId = stamp.id;
    await prisma.stampCollectionArea.create({
      data: { stampId, collectionAreaId: area.id, isPrimary: true },
    });

    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-01-01",
    });
    const target = await prisma.purchaseLot.create({
      data: { purchaseId: purchase.id, title: "Target", price: "10.00", status: "open" },
      select: { id: true },
    });
    targetLotId = target.id;

    const other = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-02-01",
    });
    const openLot = await prisma.purchaseLot.create({
      data: { purchaseId: other.id, title: "Other open", price: "5.00", status: "open" },
      select: { id: true },
    });
    otherOpenLotId = openLot.id;
    const shut = await prisma.purchaseLot.create({
      data: { purchaseId: other.id, title: "Other closed", price: "5.00", status: "closed" },
      select: { id: true },
    });
    closedLotId = shut.id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
  });

  let nextSaleNo = 1;
  /** One sale carrying the given copies — what makes a copy *gone* in the picker's terms. */
  async function sell(itemIds: string[]) {
    const no = nextSaleNo++;
    const offer = await prisma.offer.create({
      data: { collectionId, offerNo: no, platformId, currency: "EUR", price: "1.00" },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    const sale = await prisma.sale.create({
      data: { collectionId, saleNo: no, platformId, soldAt: new Date("2026-03-01"), currency: "EUR" },
    });
    const line = await prisma.saleLine.create({
      data: { saleId: sale.id, offerId: offer.id, offerSetId: offerSet.id, price: "1.00" },
    });
    await prisma.saleLineItem.createMany({
      data: itemIds.map((itemId) => ({ saleLineId: line.id, itemId })),
    });
  }

  type State = "held" | "gone" | "disposed";
  const COMBINATIONS: State[][] = [
    [],
    ["held"],
    ["gone"],
    ["disposed"],
    ["held", "gone"],
    ["held", "disposed"],
    ["gone", "disposed"],
    ["held", "gone", "disposed"],
  ];
  const offeredUnder = async (states: State[]) =>
    new Set(
      (
        await listAttachableCopies(
          userId,
          collectionId,
          targetLotId,
          {
            // The route's reading of the chips: none lit asks for every state.
            states: states.length === 0 ? ["held", "gone", "disposed"] : states,
          },
          { pageSize: 100_000 }
        )
      ).items.map((i) => i.id)
    );

  after(async () => {
    // A sale line item restricts deleting its copy, so the sales go first.
    await prisma.saleLineItem.deleteMany({ where: { item: { collectionId } } });
    await prisma.saleLine.deleteMany({ where: { sale: { collectionId } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offerSet.deleteMany({ where: { offer: { collectionId } } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("attaches an unlinked copy and changes nothing else about it", async () => {
    const itemId = await addCopy(null, { deliveryState: "delivered", inCollection: true });
    const before = await prisma.item.findUniqueOrThrow({ where: { id: itemId } });

    const result = await attachItemsToLot(userId, collectionId, targetLotId, [itemId]);
    assert.deepEqual(result, { attached: 1, refused: [] });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: itemId } });
    assert.equal(after.lotId, targetLotId);
    // A copy already in hand does not go back to `ordered`, and its internal number is
    // written on the physical piece — neither may move.
    assert.equal(after.deliveryState, before.deliveryState);
    assert.equal(after.inCollection, before.inCollection);
    assert.equal(after.itemNo, before.itemNo);
    assert.equal(after.costBasis, null);
  });

  it("is a no-op for a copy already on the lot", async () => {
    const itemId = await addCopy(targetLotId);
    const result = await attachItemsToLot(userId, collectionId, targetLotId, [itemId]);
    assert.deepEqual(result, { attached: 0, refused: [] });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: itemId } });
    assert.equal(after.lotId, targetLotId);
  });

  it("refuses a copy on another open lot until the move is confirmed", async () => {
    const itemId = await addCopy(otherOpenLotId);

    const refusedRun = await attachItemsToLot(userId, collectionId, targetLotId, [itemId]);
    assert.equal(refusedRun.attached, 0);
    assert.equal(refusedRun.refused.length, 1);
    assert.equal(refusedRun.refused[0].itemId, itemId);
    assert.match(refusedRun.refused[0].reason, /another purchase/);
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: itemId } })).lotId,
      otherOpenLotId
    );

    const allowed = await attachItemsToLot(userId, collectionId, targetLotId, [itemId], { allowRelink: true });
    assert.deepEqual(allowed, { attached: 1, refused: [] });
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: itemId } })).lotId,
      targetLotId
    );
  });

  it("refuses a copy frozen into a closed lot, even with the move confirmed", async () => {
    const itemId = await addCopy(closedLotId);
    const result = await attachItemsToLot(userId, collectionId, targetLotId, [itemId], { allowRelink: true });
    assert.equal(result.attached, 0);
    assert.match(result.refused[0].reason, /closed lot/);
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: itemId } })).lotId,
      closedLotId
    );
  });

  it("collects refusals rather than abandoning the copies that can go on", async () => {
    const good = await addCopy(null);
    const stuck = await addCopy(closedLotId);
    const result = await attachItemsToLot(userId, collectionId, targetLotId, [good, stuck]);
    assert.equal(result.attached, 1);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].itemId, stuck);
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: good } })).lotId,
      targetLotId
    );
  });

  it("refuses to attach anything to a closed lot at all", async () => {
    const itemId = await addCopy(null);
    await assert.rejects(
      () => attachItemsToLot(userId, collectionId, closedLotId, [itemId]),
      /This lot is closed\. Reopen it/
    );
  });

  it("offers the unlinked and open-lot copies, and never the closed-lot or already-on ones", async () => {
    const unlinked = await addCopy(null);
    const onOpenLot = await addCopy(otherOpenLotId);
    const onClosedLot = await addCopy(closedLotId);
    const alreadyHere = await addCopy(targetLotId);

    const offered = new Set(
      (await listAttachableCopies(userId, collectionId, targetLotId, {}, { pageSize: 100_000 })).items.map((i) => i.id)
    );
    assert.ok(offered.has(unlinked), "an unlinked copy is attachable");
    assert.ok(offered.has(onOpenLot), "a copy on another open lot is attachable (with consent)");
    assert.ok(!offered.has(onClosedLot), "a copy frozen into a closed lot is not offered");
    assert.ok(!offered.has(alreadyHere), "a copy already on this lot is not offered");
  });

  it("reports the owning purchase on an offered copy, so the dialog can name what it leaves", async () => {
    const onOpenLot = await addCopy(otherOpenLotId);
    const { items: rows } = await listAttachableCopies(userId, collectionId, targetLotId, {}, { pageSize: 100_000 });
    const row = rows.find((r) => r.id === onOpenLot);
    assert.ok(row, "the copy is offered");
    assert.ok(row.purchase, "it carries its purchase (#387)");
    assert.match(row.purchase.label, /2026-02-01/);
  });

  it("offers a written-off copy only under its own state, and attaches it like any other (#2120, #2121)", async () => {
    const written = await addCopy(null);
    await prisma.item.update({
      where: { id: written },
      data: { disposedAt: new Date("2026-03-01"), disposalReason: "lost" },
    });
    const kept = await addCopy(null);

    const ids = async (states?: ("held" | "gone" | "disposed")[]) =>
      new Set(
        (
          await listAttachableCopies(userId, collectionId, targetLotId, { states }, { pageSize: 100_000 })
        ).items.map((i) => i.id)
      );
    const held = await ids();
    assert.ok(held.has(kept) && !held.has(written), "held is the default");
    const disposed = await ids(["disposed"]);
    assert.ok(disposed.has(written) && !disposed.has(kept));
    const both = await ids(["held", "disposed"]);
    assert.ok(both.has(written) && both.has(kept));

    const result = await attachItemsToLot(userId, collectionId, targetLotId, [written]);
    assert.equal(result.attached, 1);
    const after = await prisma.item.findUniqueOrThrow({ where: { id: written } });
    assert.equal(after.lotId, targetLotId);
    assert.ok(after.disposedAt, "the write-off stays");
    assert.equal(after.disposalReason, "lost");
  });

  it("places each copy in its issue's tree read down the page, for the catalogue sort (#2147)", async () => {
    const area = await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } });
    const issue = await prisma.issue.create({
      data: {
        collectionId,
        issueNo: 1,
        collectionAreaId: area.id,
        name: "Definitives",
        year: 1950,
        primaryCatalogSortKey: "0000000100",
      },
    });
    const stamp = (name: string, parentId: string | null = null) =>
      prisma.stamp.create({
        data: { collectionId, name, parentId, primaryCatalogSortKey: null },
        select: { id: true },
      });
    const base = await stamp("Base");
    const first = await stamp("First");
    const variant = await stamp("Variant", base.id);
    // The base is second among the roots; its variant is first among its children, and must still
    // come after it — `sortOrder` alone would rank the variant with the first root.
    await prisma.issueMember.createMany({
      data: [
        { issueId: issue.id, stampId: first.id, sortOrder: 0 },
        { issueId: issue.id, stampId: base.id, sortOrder: 1 },
        { issueId: issue.id, stampId: variant.id, sortOrder: 0 },
      ],
    });
    const copyOf = async (sid: string) =>
      (
        await prisma.item.create({
          data: {
            collectionId,
            itemNo: nextItemNo++,
            stampId: sid,
            conditionId,
            deliveryState: "delivered",
          },
          select: { id: true },
        })
      ).id;
    const ofBase = await copyOf(base.id);
    const ofFirst = await copyOf(first.id);
    const ofVariant = await copyOf(variant.id);

    const { items: rows } = await listAttachableCopies(userId, collectionId, targetLotId, {}, { pageSize: 100_000 });
    const order = (id: string) => rows.find((r) => r.id === id)?.catalogueOrder;
    assert.deepEqual(order(ofFirst), {
      issueSortKey: "0000000100",
      memberRank: 0,
      stampSortKey: null,
    });
    assert.equal(order(ofBase)?.memberRank, 1);
    assert.equal(order(ofVariant)?.memberRank, 2);
    const loose = rows.find((r) => r.issueId === null);
    assert.ok(loose, "a copy of a stamp in no issue is offered too");
    assert.deepEqual(order(loose.id), {
      issueSortKey: null,
      memberRank: null,
      stampSortKey: null,
    });
  });
  it("lists exactly the union of the lit state chips, and every copy with none lit (#2156)", async () => {
    const held = await addCopy(null);
    const sold = await addCopy(null);
    await sell([sold]);
    const written = await addCopy(null);
    await prisma.item.update({
      where: { id: written },
      data: { disposedAt: new Date("2026-03-01"), disposalReason: "lost" },
    });

    const single = {
      held: await offeredUnder(["held"]),
      gone: await offeredUnder(["gone"]),
      disposed: await offeredUnder(["disposed"]),
    };
    assert.ok(single.held.has(held) && single.gone.has(sold) && single.disposed.has(written));
    for (const states of COMBINATIONS) {
      const lit: State[] = states.length === 0 ? ["held", "gone", "disposed"] : states;
      const union = new Set(lit.flatMap((s) => [...single[s]]));
      assert.deepEqual(
        [...(await offeredUnder(states))].sort(),
        [...union].sort(),
        `chips [${states.join(", ") || "none"}]`
      );
    }
  });

  it("lists a new held copy beside more sold copies than one read page holds (#2156)", async () => {
    // Older than everything else and more than a page: the read is oldest first, so a single
    // capped page ends before the held copy whenever the sold ones are asked for beside it.
    const firstNo = nextItemNo;
    const count = 1001;
    await prisma.item.createMany({
      data: Array.from({ length: count }, () => ({
        collectionId,
        itemNo: nextItemNo++,
        stampId,
        conditionId,
        deliveryState: "delivered",
        createdAt: new Date("2020-01-01"),
      })),
    });
    const bulk = await prisma.item.findMany({
      where: { collectionId, itemNo: { gte: firstNo, lt: nextItemNo } },
      select: { id: true },
    });
    assert.equal(bulk.length, count);
    await sell(bulk.map((i) => i.id));
    const held = await addCopy(null);

    for (const states of [[], ["held"], ["held", "gone"], ["held", "gone", "disposed"]] as State[][]) {
      assert.ok((await offeredUnder(states)).has(held), `held copy under [${states.join(", ") || "none"}]`);
    }
    const goneAndHeld = await offeredUnder(["held", "gone"]);
    assert.ok(bulk.every((i) => goneAndHeld.has(i.id)), "and every sold copy beside it");
  });
});
