import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createLot, intakeStamps, bulkUpdateLotItems } from "../../src/lib/lots";
import { createPurchase, setPurchaseStatus } from "../../src/lib/purchases";
import {
  createLocation,
  getLocationRefUsage,
  getLocations,
  updateLocation,
} from "../../src/lib/locations";
import {
  createRefScheme,
  deleteRefScheme,
  getRefSchemes,
  updateRefScheme,
  RefSchemeInUseError,
  RefSchemeNameTakenError,
} from "../../src/lib/ref-schemes";

// Stockbook ref numbering (#2928): a collection-level scheme a location numbers its refs by, with its
// own prefix. What is pinned here is what the collector cannot see going wrong until a strip has two
// sets of stamps on it — that the next ref is the first strip holding nothing *now* (a strip emptied
// by a sale is free again, unlike a box's number), that the card being packed is the strip last filed
// into, that a location without a scheme counts exactly as before, and that a scheme in use is not
// deleted from under its locations.

describe("stockbook ref schemes (#2928)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;

  async function copies(count: number): Promise<string[]> {
    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-01-01",
    });
    await setPurchaseStatus(userId, collectionId, purchase.id, "arrived");
    const lotId = await createLot(userId, collectionId, purchase.id, 10);
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const [copy] = await intakeStamps(userId, collectionId, { lotId }, { stampId, conditionId });
      ids.push(copy.itemId);
    }
    return ids;
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-ref-schemes-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User ref-schemes-${ts}`,
        email: `test-ref-schemes-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-ref-schemes-${ts}`,
        name: `Collection ref-schemes-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    conditionId = condition.id;
    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Test stamp" } });
    stampId = stamp.id;
  });

  it("numbers a stockbook by its first free strip, rolling over pages", async () => {
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "Small stockbook",
      stripsPerPage: 2,
      cardCount: 2,
    });
    const { id: locationId } = await createLocation(userId, collectionId, {
      name: "Klaser A",
      code: "A",
      refNumbering: { refSchemeId: schemeId, refPrefix: " K1 " },
    });

    const empty = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(empty.suggestion, "K1-1-1");
    assert.equal(empty.highest, null);
    assert.deepEqual(empty.scheme, { name: "Small stockbook", prefix: "K1", stripsPerPage: 2, cardCount: 2 });

    const [a, b, c] = await copies(3);
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId, locationRef: "K1-1-1" });
    await bulkUpdateLotItems(userId, collectionId, [b], { locationId, locationRef: "K1-1-2" });
    await bulkUpdateLotItems(userId, collectionId, [c], { locationId, locationRef: "K1-2-2" });

    const filled = await getLocationRefUsage(userId, collectionId, locationId);
    // Page 1 is full, so the first free strip is on page 2.
    assert.equal(filled.suggestion, "K1-2-1");
    // The strip being packed is the one last filed into, not the highest.
    assert.equal(filled.highest, "K1-2-2");

    // A strip emptied (a copy taken off it) is free again — owner, 2026-12-09.
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId: null });
    const freed = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(freed.suggestion, "K1-1-1");
  });

  it("answers no next strip once every strip holds copies", async () => {
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "One-card stockbook",
      stripsPerPage: 1,
      cardCount: 1,
    });
    const { id: locationId } = await createLocation(userId, collectionId, {
      name: "Klaser mini",
      code: "M",
      refNumbering: { refSchemeId: schemeId, refPrefix: "M" },
    });
    const [a, b] = await copies(2);
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId, locationRef: "M-1-1" });
    await bulkUpdateLotItems(userId, collectionId, [b], { locationId, locationRef: "M-2-1" });
    const usage = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(usage.suggestion, null);
  });

  it("keeps a location without a scheme on the running counter, and switching changes no ref", async () => {
    const { id: locationId } = await createLocation(userId, collectionId, { name: "Box 1", code: "B1" });
    const [a] = await copies(1);
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId, locationRef: "A10" });

    const counter = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(counter.scheme, null);
    assert.equal(counter.highest, "A10");
    assert.equal(counter.suggestion, "A11");

    const schemeId = await createRefScheme(userId, collectionId, {
      name: "Switched",
      stripsPerPage: 8,
      cardCount: null,
    });
    await updateLocation(userId, collectionId, locationId, {
      name: "Box 1",
      refNumbering: { refSchemeId: schemeId, refPrefix: "B" },
    });
    const switched = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(switched.suggestion, "B-1-1");
    // The ref already written is untouched and still counted where it is.
    assert.deepEqual(switched.refs, [{ ref: "A10", count: 1 }]);
    const copy = await prisma.item.findUniqueOrThrow({ where: { id: a }, select: { locationRef: true } });
    assert.equal(copy.locationRef, "A10");

    // An update that does not name the numbering leaves it as it is.
    await updateLocation(userId, collectionId, locationId, { name: "Box one" });
    const [kept] = (await getLocations(userId, collectionId)).filter((l) => l.id === locationId);
    assert.equal(kept.refSchemeId, schemeId);
    assert.equal(kept.refPrefix, "B");

    // Back to the counter.
    await updateLocation(userId, collectionId, locationId, { name: "Box one", refNumbering: null });
    const back = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(back.scheme, null);
    assert.equal(back.suggestion, "A11");
  });

  it("numbers a stockbook with no prefix as bare PAGE-STRIP (#2940)", async () => {
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "No prefix needed",
      stripsPerPage: 8,
      cardCount: null,
    });
    const { id: locationId } = await createLocation(userId, collectionId, {
      name: "Only stockbook",
      code: "NP",
      refNumbering: { refSchemeId: schemeId, refPrefix: "  " },
    });
    const row = await prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    assert.equal(row.refSchemeId, schemeId);
    assert.equal(row.refPrefix, null);

    const [a] = await copies(1);
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId, locationRef: "1-1" });
    const usage = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(usage.scheme?.prefix, "");
    assert.equal(usage.highest, "1-1");
    assert.equal(usage.suggestion, "1-2");
  });

  it("numbers a location by its own stockbook numbers, with no saved scheme (#2940)", async () => {
    const { id: locationId } = await createLocation(userId, collectionId, {
      name: "One-off stockbook",
      code: "OWN",
      refNumbering: { refPrefix: "S", stripsPerPage: 2, cardCount: 1 },
    });
    const listed = (await getLocations(userId, collectionId)).find((l) => l.id === locationId)!;
    assert.equal(listed.refSchemeId, null);
    assert.equal(listed.refStripsPerPage, 2);
    assert.equal(listed.refCardCount, 1);

    const empty = await getLocationRefUsage(userId, collectionId, locationId);
    assert.deepEqual(empty.scheme, { name: null, prefix: "S", stripsPerPage: 2, cardCount: 1 });
    assert.equal(empty.suggestion, "S-1-1");

    // One card = two pages of two strips: four strips, then full.
    const ids = await copies(4);
    const refs = ["S-1-1", "S-1-2", "S-2-1", "S-2-2"];
    for (let i = 0; i < 4; i++) {
      await bulkUpdateLotItems(userId, collectionId, [ids[i]], { locationId, locationRef: refs[i] });
    }
    const full = await getLocationRefUsage(userId, collectionId, locationId);
    assert.equal(full.suggestion, null);
    assert.equal(full.highest, "S-2-2");

    // Switching to a saved scheme clears the own numbers; back to the counter clears everything.
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "Switch target",
      stripsPerPage: 4,
      cardCount: null,
    });
    await updateLocation(userId, collectionId, locationId, {
      name: "One-off stockbook",
      refNumbering: { refSchemeId: schemeId, refPrefix: "S" },
    });
    let row = await prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    assert.equal(row.refSchemeId, schemeId);
    assert.equal(row.refStripsPerPage, null);
    assert.equal(row.refCardCount, null);

    await updateLocation(userId, collectionId, locationId, { name: "One-off stockbook", refNumbering: null });
    row = await prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    assert.equal(row.refSchemeId, null);
    assert.equal(row.refPrefix, null);
    assert.equal(row.refStripsPerPage, null);
  });

  it("refuses own numbers that do not make a stockbook (#2940)", async () => {
    await assert.rejects(
      () =>
        createLocation(userId, collectionId, {
          name: "Bad numbers",
          code: "BAD",
          refNumbering: { refPrefix: "", stripsPerPage: 0, cardCount: null },
        }),
      /Strips per page/
    );
  });

  it("applies a scheme edit to every location using it, and lists them", async () => {
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "Shared",
      stripsPerPage: 1,
      cardCount: null,
    });
    const { id: x } = await createLocation(userId, collectionId, {
      name: "Klaser X",
      code: "X",
      refNumbering: { refSchemeId: schemeId, refPrefix: "X" },
    });
    await createLocation(userId, collectionId, {
      name: "Klaser Y",
      code: "Y",
      refNumbering: { refSchemeId: schemeId, refPrefix: "Y" },
    });
    const [a] = await copies(1);
    await bulkUpdateLotItems(userId, collectionId, [a], { locationId: x, locationRef: "X-1-1" });
    assert.equal((await getLocationRefUsage(userId, collectionId, x)).suggestion, "X-2-1");

    await updateRefScheme(userId, collectionId, schemeId, { name: "Shared", stripsPerPage: 4, cardCount: null });
    assert.equal((await getLocationRefUsage(userId, collectionId, x)).suggestion, "X-1-2");

    const listed = (await getRefSchemes(userId, collectionId)).find((s) => s.id === schemeId)!;
    assert.deepEqual(
      listed.usedBy.map((u) => `${u.path} ${u.prefix}`),
      ["Klaser X X", "Klaser Y Y"]
    );
  });

  it("refuses a duplicate name and a delete while in use", async () => {
    const schemeId = await createRefScheme(userId, collectionId, {
      name: "In use",
      stripsPerPage: 8,
      cardCount: 16,
    });
    await assert.rejects(
      () => createRefScheme(userId, collectionId, { name: "In use", stripsPerPage: 4, cardCount: null }),
      RefSchemeNameTakenError
    );
    const { id: locationId } = await createLocation(userId, collectionId, {
      name: "Klaser Z",
      code: "Z",
      refNumbering: { refSchemeId: schemeId, refPrefix: "Z" },
    });
    await assert.rejects(() => deleteRefScheme(userId, collectionId, schemeId), (err: unknown) => {
      assert.ok(err instanceof RefSchemeInUseError);
      assert.match(err.message, /Klaser Z/);
      return true;
    });

    await updateLocation(userId, collectionId, locationId, { name: "Klaser Z", refNumbering: null });
    await deleteRefScheme(userId, collectionId, schemeId);
    assert.equal((await getRefSchemes(userId, collectionId)).some((s) => s.id === schemeId), false);
  });

  it("refuses a scheme from another collection", async () => {
    const other = await prisma.collection.create({
      data: { slug: `col-ref-schemes-other-${Date.now()}`, name: "Other", baseCurrency: "EUR", ownerId: userId },
    });
    const foreign = await createRefScheme(userId, other.id, {
      name: "Foreign",
      stripsPerPage: 8,
      cardCount: null,
    });
    await assert.rejects(
      () =>
        createLocation(userId, collectionId, {
          name: "Klaser F",
          code: "F",
          refNumbering: { refSchemeId: foreign, refPrefix: "F" },
        }),
      /Ref scheme not found/
    );
  });
});
