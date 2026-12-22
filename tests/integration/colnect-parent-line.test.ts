import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { catalogSearchValueFromLabel } from "../../src/lib/catalog-number";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { colnectGradeFor } from "../../src/lib/colnect-conditions";
import { colnectMarketUrl, colnectSearchUrl, colnectStampUrl } from "../../src/lib/colnect-link";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { setStampColnectAsParent } from "../../src/lib/stamps";

// The Items window's **parent line** (#3058; the owner approved the mockup on 2026-12-12): a stamp
// with no Colnect item-ID of its own shows its parent, whose item-ID can be entered there, and the
// flag that lists the stamp as that parent item (#3053). A flag set there is read back at once, and
// with it a "Same Colnect ID · N offers" (#3055/#3073) where it joins two offers' entries.
//
//   Mi 800 (no Colnect item yet)      Mi 900 (top level)
//   ├─ 800a
//   └─ 800b

describe("the Items window's parent line (#3058)", () => {
  const ts = Date.now();
  const userId = `test-user-colnect-parent-line-${ts}`;
  let collectionId: string;
  let mnhId: string;
  let colnectId: string;
  let handId: string;
  const s: Record<string, string> = {};

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnect-parent-line-${ts}`,
        email: `test-colnect-parent-line-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-colnect-parent-line-${ts}`,
          name: `Collection colnect-parent-line-${ts}`,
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
    s.p = (await prisma.stamp.create({ data: { collectionId, name: "Mi 800" } })).id;
    s.top = (await prisma.stamp.create({ data: { collectionId, name: "Mi 900" } })).id;
    for (const key of ["a", "b"]) {
      s[key] = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Mi 800${key}`,
            parentId: s.p,
            subtypeId: variantSubtypeId,
            colnectAsParent: false,
          },
        })
      ).id;
    }
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  async function offerOf(stampKey: string, platformId = colnectId): Promise<string> {
    const itemId = (await createItem(userId, collectionId, { stampId: s[stampKey], conditionId: mnhId, forSale: true })).id;
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, offerId, [itemId]);
    return offerId;
  }

  async function line(offerId: string) {
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.ok(detail);
    assert.equal(detail.platformItems.length, 1);
    return detail.platformItems[0].colnectParent;
  }

  async function taken(offerId: string) {
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.ok(detail);
    return [...detail.readyBlockers, ...detail.listingBlockers].find((b) => b.code === "colnect-id-shared");
  }

  it("names the parent of a stamp with no item-ID, with a search while the parent has none", async () => {
    const offerId = await offerOf("a");
    const parent = await line(offerId);
    assert.ok(parent);
    assert.equal(parent.stampId, s.p);
    assert.equal(parent.colnectId, null);
    assert.equal(parent.catalogUrl, null);
    // The search is Colnect's own, for the parent's number: not a page of an item, which it has not.
    assert.ok(parent.searchUrl);
    assert.equal(parent.searchUrl, colnectSearchUrl(catalogSearchValueFromLabel(parent.label)));
    assert.equal(parent.flagged, false);
  });

  it("shows nothing for a top-level stamp, nor off Colnect", async () => {
    assert.equal(await line(await offerOf("top")), null);
    assert.equal(await line(await offerOf("a", handId)), null);
  });

  it("refuses the flag on a stamp with no parent", async () => {
    await assert.rejects(() => setStampColnectAsParent(userId, collectionId, s.top, true), /no parent/);
  });

  it("reads the flag and the parent's item-ID back at once, and the shared-entry chip with them", async () => {
    await prisma.stamp.update({ where: { id: s.p }, data: { colnectId: "8000" } });
    const first = await offerOf("a");
    const second = await offerOf("b");
    await setStampColnectAsParent(userId, collectionId, s.a, true);
    assert.equal(await taken(second), undefined, "800b is not flagged yet: no shared entry");

    await setStampColnectAsParent(userId, collectionId, s.b, true);
    const parent = await line(second);
    assert.ok(parent);
    assert.equal(parent.flagged, true);
    assert.equal(parent.colnectId, "8000");
    assert.match(parent.catalogUrl ?? "", /8000/);
    // The parent's own page on Colnect, and no search once it has one.
    assert.equal(parent.catalogUrl, colnectStampUrl("8000"));
    assert.equal(parent.searchUrl, null);
    // Every Colnect offer of 800a or 800b now heads for item 8000 in MNH: all of them say so.
    const blocker = await taken(second);
    assert.ok(blocker, "blocked once both are listed as the parent item");
    assert.ok("sharedWith" in blocker && blocker.sharedWith?.length, "it names the others for Merge…");
    void first;

    await setStampColnectAsParent(userId, collectionId, s.b, false);
    assert.equal(await taken(second), undefined);
  });

  // Last in the file: it maps the condition to a Colnect grade, which the cases above do without.
  it("links a matched item to its own page on Colnect and to the market in its grade", async () => {
    await prisma.stamp.update({ where: { id: s.top }, data: { colnectId: "9000" } });
    await setColnectConditionMapping(userId, collectionId, mnhId, "1");
    const detail = await getOfferDetail(userId, collectionId, await offerOf("top"));
    assert.ok(detail);
    const [item] = detail.platformItems;
    assert.equal(item.catalogUrl, colnectStampUrl("9000"));
    assert.equal(item.searchUrl, null, "no search for a stamp that has its page");
    assert.ok(item.marketUrl);
    assert.equal(item.marketUrl, colnectMarketUrl("9000", colnectGradeFor("1")!.marketSlug));
    assert.notEqual(item.marketUrl, item.catalogUrl);
  });
});
