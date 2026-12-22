import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import {
  joinOfferInto,
  listColnectMergeGroup,
  mergeOffersInto,
} from "../../src/lib/offers/merge";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { listPreparingOffers, readPrepareOffers } from "../../src/lib/offers/prepare";
import {
  LISTING_SETS_SELECT,
  loadColnectEntryPeers,
  loadColnectEntryPeersForSets,
  loadColnectEntryPeersOf,
} from "../../src/lib/offers/ready-blockers";

// **Same Colnect ID · N offers** (#3055, revised by #3073; the owner's decisions of 2026-12-12). Two
// variants listed on Colnect as their parent item (#3053) head for the same Colnect entry; Colnect
// takes one offer per item and grade, so every offer of the group says how many there are, none is
// singled out, and the owner merges them into the one he picks. Nothing merges by itself.
//
//   Mi 700 (Colnect 7000)
//   ├─ 700a  flagged
//   └─ 700b  flagged

describe("Same Colnect ID · N offers (#3055/#3073)", () => {
  const ts = Date.now();
  const userId = `test-user-colnect-shared-${ts}`;
  let collectionId: string;
  let mnhId: string;
  let colnectId: string;
  let handId: string;
  const s: Record<string, string> = {};

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnect-shared-${ts}`,
        email: `test-colnect-shared-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-colnect-shared-${ts}`,
          name: `Collection colnect-shared-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
          defaultLanguage: "en",
        },
      })
    ).id;
    mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Colour variety", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR" },
      })
    ).id;
    handId = (
      await prisma.platform.create({ data: { collectionId, name: "By hand", platformCurrency: "EUR" } })
    ).id;
    s.p = (await prisma.stamp.create({ data: { collectionId, name: "Mi 700", colnectId: "7000" } })).id;
    for (const key of ["a", "b"]) {
      s[key] = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Mi 700${key}`,
            parentId: s.p,
            subtypeId: variantSubtypeId,
            colnectAsParent: true,
          },
        })
      ).id;
    }
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  async function offerOf(
    stampKey: string,
    platformId = colnectId,
    conditionId = mnhId
  ): Promise<{ offerId: string; itemId: string }> {
    const itemId = (await createItem(userId, collectionId, { stampId: s[stampKey], conditionId, forSale: true })).id;
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, offerId, [itemId]);
    return { offerId, itemId };
  }

  async function sharedOn(offerId: string) {
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.ok(detail);
    return [...detail.readyBlockers, ...detail.listingBlockers].find((b) => b.code === "colnect-id-shared");
  }

  const peerIds = (peers: { offerId: string }[] | undefined) => (peers ?? []).map((p) => p.offerId).sort();

  it("tells every offer of the group, singling none out, and merges into the one kept", async () => {
    const first = await offerOf("a");
    const second = await offerOf("b");
    const third = await offerOf("b");

    const peers = await loadColnectEntryPeers(collectionId);
    assert.deepEqual(peerIds(peers.get(first.offerId)), [second.offerId, third.offerId].sort());
    assert.deepEqual(peerIds(peers.get(second.offerId)), [first.offerId, third.offerId].sort());
    // The one offer's narrowed read (only offers in the same stamp tree) gives the same answer.
    assert.deepEqual(peerIds(await loadColnectEntryPeersOf(collectionId, third.offerId)), [first.offerId, second.offerId].sort());

    for (const o of [first, second, third]) {
      const blocker = await sharedOn(o.offerId);
      assert.ok(blocker, "every offer of the group carries the chip");
      assert.equal(blocker.title, "Same Colnect ID · 3 offers");
    }

    const group = await listColnectMergeGroup(userId, collectionId, second.offerId);
    assert.deepEqual(group.map((g) => g.offerId).sort(), [first.offerId, second.offerId, third.offerId].sort());
    assert.ok(group.every((g) => g.copyCount === 1 && g.conditions[0] === "MNH" && !g.posted));

    // Keep the second: the others' sets move into it, the emptied offers go, nothing is shared any more.
    const r = await mergeOffersInto(userId, collectionId, second.offerId, [first.offerId, third.offerId]);
    assert.deepEqual(r, { merged: 2, skippedPosted: [] });
    assert.equal(await prisma.offer.findUnique({ where: { id: first.offerId } }), null);
    assert.equal(await prisma.offer.findUnique({ where: { id: third.offerId } }), null);
    const sets = await prisma.offerSet.findMany({
      where: { offerId: second.offerId },
      select: { items: { select: { itemId: true } } },
    });
    assert.deepEqual(
      sets.flatMap((x) => x.items.map((i) => i.itemId)).sort(),
      [first.itemId, second.itemId, third.itemId].sort()
    );
    assert.equal(await sharedOn(second.offerId), undefined);
  });

  it("does not look at offers on another platform", async () => {
    const hand = await offerOf("a", handId);
    assert.equal(await sharedOn(hand.offerId), undefined);
  });

  it("counts an offer already on Colnect in the group, and never merges it into another", async () => {
    const preparing = await offerOf("a");
    const live = await offerOf("b");
    await prisma.offer.update({ where: { id: live.offerId }, data: { state: "active" } });
    // (The offer kept in the first test is still in this group too.)
    assert.ok(peerIds(await loadColnectEntryPeersOf(collectionId, preparing.offerId)).includes(live.offerId));
    assert.ok(await sharedOn(preparing.offerId), "the one not yet listed is blocked");
    const group = await listColnectMergeGroup(userId, collectionId, preparing.offerId);
    assert.equal(group.find((g) => g.offerId === live.offerId)?.posted, true);

    const liveNo = (await prisma.offer.findUniqueOrThrow({ where: { id: live.offerId } })).offerNo;
    const r = await mergeOffersInto(userId, collectionId, preparing.offerId, [live.offerId]);
    assert.deepEqual(r, { merged: 0, skippedPosted: [liveNo] });
    assert.ok(await prisma.offer.findUnique({ where: { id: live.offerId } }));

    // Kept, the live one takes the other in.
    assert.deepEqual(await mergeOffersInto(userId, collectionId, live.offerId, [preparing.offerId]), { merged: 1, skippedPosted: [] });
    assert.equal(await prisma.offer.findUnique({ where: { id: preparing.offerId } }), null);
  });

  it("refuses to join an offer already on Colnect, or across platforms", async () => {
    const a = await offerOf("a");
    const live = await offerOf("b");
    await prisma.offer.update({ where: { id: live.offerId }, data: { state: "active" } });
    await assert.rejects(() => joinOfferInto(userId, collectionId, live.offerId, a.offerId), /still being prepared/);
    const hand = await offerOf("a", handId);
    await assert.rejects(() => joinOfferInto(userId, collectionId, hand.offerId, a.offerId), /same platform/);
    await assert.rejects(() => joinOfferInto(userId, collectionId, a.offerId, a.offerId), /itself/);
  });

  it("tells a Listing row about offers on no page of the list, reading only those that can collide (#3397)", async () => {
    // The Listing screen asked every Colnect offer of the collection for each page; it now asks the
    // offers holding a stamp of its rows' trees. The chip must not notice.
    s.r = (await prisma.stamp.create({ data: { collectionId, name: "Mi 720", colnectId: "7200" } })).id;
    s.u = (await prisma.stamp.create({ data: { collectionId, name: "Mi 730", colnectId: "7300" } })).id;
    const row = await offerOf("r");
    const twin = await offerOf("r");
    const live = await offerOf("r");
    await prisma.offer.update({ where: { id: live.offerId }, data: { state: "active" } });
    const unrelated = await offerOf("u");
    // A variant listed as its parent's item (#3053) collides through the tree, not through its own stamp.
    const variant = await offerOf("a");
    const liveVariant = await offerOf("b");
    await prisma.offer.update({ where: { id: liveVariant.offerId }, data: { state: "active" } });

    const sharedWith = (o: { readyBlockers: { code: string }[] } | undefined) => {
      const blocker = o?.readyBlockers.find((b) => b.code === "colnect-id-shared");
      return blocker && "sharedWith" in blocker
        ? (blocker.sharedWith as { offerId: string }[]).map((p) => p.offerId).sort()
        : null;
    };
    const both = ["preparing", "ready"] as const;

    // One row read by id: its twin is on no "page" of that read, and the live one on no page at all.
    const [alone] = await readPrepareOffers(userId, collectionId, [row.offerId], both);
    assert.deepEqual(sharedWith(alone), [twin.offerId, live.offerId].sort());
    const [variantRow] = await readPrepareOffers(userId, collectionId, [variant.offerId], both);
    assert.ok(sharedWith(variantRow)?.includes(liveVariant.offerId), "a variant's row finds the offer live on its parent's item");
    const [other] = await readPrepareOffers(userId, collectionId, [unrelated.offerId], both);
    assert.equal(sharedWith(other), null, "an offer alone on its entry carries no chip");

    // A page of the list says the same of each of its rows.
    const page = await listPreparingOffers(userId, collectionId, { states: [...both], pageSize: 100 });
    assert.deepEqual(sharedWith(page.items.find((o) => o.id === row.offerId)), [twin.offerId, live.offerId].sort());
    assert.deepEqual(sharedWith(page.items.find((o) => o.id === twin.offerId)), [row.offerId, live.offerId].sort());
    assert.equal(sharedWith(page.items.find((o) => o.id === unrelated.offerId)), null);
    // …and so does the Ready for listing narrowing: an offer sharing its entry is not listable.
    const listable = await listPreparingOffers(userId, collectionId, { states: [...both], listable: true, pageSize: 100 });
    assert.ok(!listable.items.some((o) => o.id === row.offerId || o.id === twin.offerId));

    // The narrowed read answers for the rows asked as the whole collection's read does, and does not
    // load the offers of other trees at all.
    const sets = await prisma.offerSet.findMany({ where: { offerId: row.offerId }, select: LISTING_SETS_SELECT });
    const narrowed = await loadColnectEntryPeersForSets(collectionId, sets);
    const whole = await loadColnectEntryPeers(collectionId);
    assert.deepEqual(peerIds(narrowed.get(row.offerId)), peerIds(whole.get(row.offerId)));
    assert.ok(peerIds(whole.get(variant.offerId)).length > 0);
    assert.equal(narrowed.get(variant.offerId), undefined, "offers of another tree are not read");
  });

  // Last in the file: it maps conditions to Colnect grades, which the cases above do without.
  it("takes two of our conditions that are one Colnect grade as the same entry, and another grade as its own", async () => {
    // The entry is Colnect's item and **Colnect's** grade, read off the collection's condition
    // mapping, so two of our conditions mapped to one grade head for the same entry.
    const condition = async (name: string, abbreviation: string, sortOrder: number, grade: string) => {
      const { id } = await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder } });
      await setColnectConditionMapping(userId, collectionId, id, grade);
      return id;
    };
    const usedId = await condition("Used", "U", 1, "4");
    const lightId = await condition("Used, light cancel", "UL", 2, "4");
    const hingedId = await condition("Mint Hinged", "MH", 3, "2");
    s.q = (await prisma.stamp.create({ data: { collectionId, name: "Mi 710", colnectId: "7100" } })).id;
    const used = await offerOf("q", colnectId, usedId);
    const light = await offerOf("q", colnectId, lightId);
    const hinged = await offerOf("q", colnectId, hingedId);

    const peers = await loadColnectEntryPeers(collectionId);
    assert.deepEqual(peerIds(peers.get(used.offerId)), [light.offerId]);
    assert.deepEqual(peerIds(peers.get(light.offerId)), [used.offerId]);
    assert.equal(peers.get(hinged.offerId), undefined, "another grade of the same item is another entry");
    assert.equal((await sharedOn(used.offerId))?.title, "Same Colnect ID · 2 offers");
    assert.equal(await sharedOn(hinged.offerId), undefined);
  });
});
