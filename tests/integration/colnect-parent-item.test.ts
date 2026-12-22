import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import {
  resolveListedStampIds,
  resolveListingCatalogItemIds,
  type ListingCatalogCopy,
} from "../../src/lib/listing-catalog-ids";
import { makeOfferLabeller } from "../../src/lib/offer-labels";
import { setVariantsColnectAsParent } from "../../src/lib/stamps";
import { updateStampWithCatalog } from "../../src/lib/shell/stamp-tree-writes";
import { recomputeStampSortKeys } from "../../src/lib/catalog-sort-key-recompute";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { GET, PATCH } from "../../src/app/api/v1/[...path]/route";

// A variant listed on Colnect **as its parent item** (#3053; the owner's decision of 2026-12-12).
//
//   Mi 500  (Colnect 5000)          Mi 600  (no Colnect item)
//   ├─ 500a  flagged          10 €  ├─ 600a  flagged          3 €
//   ├─ 500b  flagged, own 5002 20 € └─ 600b  own 6002         8 €
//   └─ 500c  not flagged       5 €
//
// Pinned here: the listing's resolution reads the flag (an own item-ID wins, an unflagged variant
// stays unlinked), the duplicate reads see the parent as what the copy is listed as, the bulk write
// flags an umbrella's variants, and the agent API reads and writes the flag.

const ts = Date.now();

function v1(token: string, method: string, path: string, body?: unknown) {
  return {
    request: new NextRequest(`http://localhost/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    context: { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) },
  };
}

describe("a variant on Colnect as its parent item (#3053)", () => {
  let userId: string;
  let collectionId: string;
  let mnhId: string;
  let vendorId: string;
  let editionId: string;
  let areaId: string;
  let variantSubtypeId: string;
  let token: string;
  const s: Record<string, string> = {};

  async function stamp(
    key: string,
    opts: { parent?: string; price?: string; colnectId?: string; flagged?: boolean } = {}
  ): Promise<string> {
    const row = await prisma.stamp.create({
      data: {
        collectionId,
        name: `Stamp ${key}`,
        parentId: opts.parent ? s[opts.parent] : null,
        subtypeId: opts.parent ? variantSubtypeId : null,
        colnectId: opts.colnectId ?? null,
        colnectAsParent: opts.flagged ?? false,
      },
    });
    await prisma.stampCollectionArea.create({ data: { stampId: row.id, collectionAreaId: areaId, isPrimary: true } });
    await prisma.stampCatalogNumber.create({ data: { stampId: row.id, catalogVendorId: vendorId, number: key } });
    if (opts.price) {
      await prisma.stampCatalogPrice.create({
        data: {
          stampId: row.id,
          catalogEditionId: editionId,
          conditionId: mnhId,
          certificateStatusId: null,
          price: opts.price,
          currency: "EUR",
        },
      });
    }
    s[key] = row.id;
    return row.id;
  }

  /** One copy of `key` as the listing's resolution takes it. */
  async function copyOf(key: string, opts: { unknownVariant?: boolean } = {}): Promise<ListingCatalogCopy> {
    const item = await createItem(userId, collectionId, { stampId: s[key], conditionId: mnhId, forSale: true });
    const row = await prisma.stamp.findUniqueOrThrow({ where: { id: s[key] }, select: { colnectId: true } });
    return {
      itemId: item.id,
      stampId: s[key],
      conditionId: mnhId,
      certificateStatusId: null,
      formatId: null,
      unknownVariant: opts.unknownVariant ?? false,
      ownCatalogItemId: row.colnectId?.trim() || null,
      candidateStampIds: null,
    };
  }

  async function resolve(copy: ListingCatalogCopy) {
    const resolved = await resolveListingCatalogItemIds(collectionId, [copy], await makeOfferLabeller(collectionId));
    return resolved.get(copy.itemId)!;
  }

  before(async () => {
    userId = `test-user-colnect-parent-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnect-parent-${ts}`,
        email: `test-colnect-parent-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-colnect-parent-${ts}`, name: `Colnect parent ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    vendorId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    const catalogNameId = (
      await prisma.catalogName.create({ data: { vendorId, name: "Michel Katalog", currency: "EUR" } })
    ).id;
    editionId = (await prisma.catalogEdition.create({ data: { catalogNameId, year: 2024 } })).id;
    areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Polska", primaryCatalogNameId: catalogNameId },
      })
    ).id;
    await prisma.collectionAreaCatalog.create({ data: { collectionAreaId: areaId, catalogNameId } });
    await prisma.collectionAreaVendor.create({
      data: { collectionAreaId: areaId, catalogVendorId: vendorId, areaPrefix: null },
    });
    variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Variant", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;

    await stamp("500", { colnectId: "5000" });
    await stamp("500a", { parent: "500", price: "10", flagged: true });
    await stamp("500b", { parent: "500", price: "20", colnectId: "5002", flagged: true });
    await stamp("500c", { parent: "500", price: "5" });
    await stamp("600");
    await stamp("600a", { parent: "600", price: "3", flagged: true });
    await stamp("600b", { parent: "600", price: "8", colnectId: "6002" });
    await recomputeStampSortKeys(collectionId);

    token = (
      await createAssistantToken(userId, collectionId, { label: "colnect-parent", scope: "read_write", kind: "agent" })
    ).token;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  describe("the listing's resolution", () => {
    it("lists a flagged variant with no item-ID under its parent's, and names the parent", async () => {
      const resolved = await resolve(await copyOf("500a"));
      assert.equal(resolved.catalogItemId, "5000");
      assert.equal(resolved.gap, null);
      assert.equal(resolved.parentItem?.stampId, s["500"]);
      assert.equal(resolved.parentItem?.flaggedStampId, s["500a"]);
      assert.match(resolved.parentItem?.label ?? "", /500/);
    });

    it("lets a flagged variant's own item-ID win", async () => {
      const resolved = await resolve(await copyOf("500b"));
      assert.equal(resolved.catalogItemId, "5002");
      assert.equal(resolved.parentItem, null);
    });

    it("leaves an unflagged variant without an item-ID unlinked — nothing is inherited", async () => {
      const resolved = await resolve(await copyOf("500c"));
      assert.equal(resolved.catalogItemId, null);
      assert.equal(resolved.parentItem, null);
    });

    it("names an unlinked parent as the stamp that wants linking", async () => {
      const resolved = await resolve(await copyOf("600a"));
      assert.equal(resolved.catalogItemId, null);
      assert.deepEqual(resolved.gap && { kind: resolved.gap.kind, stampId: "stampId" in resolved.gap ? resolved.gap.stampId : null }, {
        kind: "unmatched-variant",
        stampId: s["600"],
      });
      assert.equal(resolved.parentItem?.stampId, s["600"]);
    });

    it("does not read the flag where the platform lists against no catalogue", async () => {
      const copy = await copyOf("500a");
      const resolved = await resolveListingCatalogItemIds(collectionId, [copy], await makeOfferLabeller(collectionId), {
        parentItems: false,
      });
      assert.equal(resolved.get(copy.itemId)!.catalogItemId, null);
    });

    it("keeps an umbrella's unknown-variant copy under its cheapest variant, unchanged", async () => {
      // Mi 600's cheapest variant is the flagged 600a (3 €), whose parent is 600 itself — unlinked,
      // so the gap names 600 as the stamp a match would be recorded on.
      const resolved = await resolve(await copyOf("600", { unknownVariant: true }));
      assert.equal(resolved.catalogItemId, null);
      assert.equal(resolved.gap?.kind, "unmatched-variant");
      // The derived variant's own parent item is read too (#3313 moved that read to Colnect's
      // module): without it the gap would name 600a, where no item-ID is ever recorded.
      assert.equal(resolved.gap && "stampId" in resolved.gap ? resolved.gap.stampId : null, s["600"]);
      assert.deepEqual(
        resolved.parentItem && { stampId: resolved.parentItem.stampId, flaggedStampId: resolved.parentItem.flaggedStampId },
        { stampId: s["600"], flaggedStampId: s["600a"] }
      );
    });

    it("treats two flagged variants of one parent as one listing for the duplicate reads", async () => {
      await prisma.stamp.update({ where: { id: s["500c"] }, data: { colnectAsParent: true } });
      try {
        const a = await copyOf("500a");
        const c = await copyOf("500c");
        const listed = await resolveListedStampIds(collectionId, [a, c]);
        assert.equal(listed.get(a.itemId), s["500"]);
        assert.equal(listed.get(c.itemId), s["500"]);
      } finally {
        await prisma.stamp.update({ where: { id: s["500c"] }, data: { colnectAsParent: false } });
      }
    });
  });

  describe("the writes", () => {
    it("flags every variant of an umbrella at once, and takes the flag off them all", async () => {
      assert.deepEqual(await setVariantsColnectAsParent(userId, collectionId, s["500"], true), { updated: 3 });
      const flags = await prisma.stamp.findMany({ where: { parentId: s["500"] }, select: { colnectAsParent: true } });
      assert.ok(flags.every((f) => f.colnectAsParent));
      assert.equal((await resolve(await copyOf("500c"))).catalogItemId, "5000");

      assert.deepEqual(await setVariantsColnectAsParent(userId, collectionId, s["500"], false), { updated: 3 });
      assert.equal((await resolve(await copyOf("500a"))).catalogItemId, null);
      // Back to the fixture's state.
      await prisma.stamp.updateMany({ where: { id: { in: [s["500a"], s["500b"]] } }, data: { colnectAsParent: true } });
    });

    it("stores the flag from the stamp form on a variant, never on a top-level stamp", async () => {
      await updateStampWithCatalog(userId, collectionId, s["500c"], { name: "Stamp 500c", catalogNumbers: [{ catalogVendorId: vendorId, number: "500c" }], colnectAsParent: true });
      await updateStampWithCatalog(userId, collectionId, s["500"], { name: "Stamp 500", catalogNumbers: [{ catalogVendorId: vendorId, number: "500" }], colnectAsParent: true });
      const rows = await prisma.stamp.findMany({
        where: { id: { in: [s["500c"], s["500"]] } },
        select: { id: true, colnectAsParent: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r.colnectAsParent]));
      assert.equal(byId.get(s["500c"]), true);
      assert.equal(byId.get(s["500"]), false);
      await prisma.stamp.update({ where: { id: s["500c"] }, data: { colnectAsParent: false } });
    });
  });

  describe("the agent API", () => {
    it("reads the flag on a flagged variant only", async () => {
      const flagged = v1(token, "GET", `/stamps/${s["500a"]}`);
      const body = await (await GET(flagged.request, flagged.context)).json();
      assert.equal(body.colnectAsParent, true);
      const plain = v1(token, "GET", `/stamps/${s["500c"]}`);
      assert.equal((await (await GET(plain.request, plain.context)).json()).colnectAsParent, undefined);
    });

    it("sets it on a variant through update_stamp, and refuses it on a top-level stamp", async () => {
      const set = v1(token, "PATCH", `/stamps/${s["500c"]}`, { colnect_as_parent: true });
      const res = await PATCH(set.request, set.context);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).colnectAsParent, true);

      const refused = v1(token, "PATCH", `/stamps/${s["500"]}`, { colnect_as_parent: true });
      const refusal = await PATCH(refused.request, refused.context);
      assert.equal(refusal.status, 400);
      assert.equal(
        (await prisma.stamp.findUniqueOrThrow({ where: { id: s["500"] }, select: { colnectAsParent: true } })).colnectAsParent,
        false
      );
      await prisma.stamp.update({ where: { id: s["500c"] }, data: { colnectAsParent: false } });
    });
  });
});
