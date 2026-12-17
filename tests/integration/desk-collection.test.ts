import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { getDeskCollectionId, rememberDeskCollection } from "../../src/lib/desk-collection-server";
import { deskStartPath } from "../../src/lib/desk-collection";
import { getPhoneCollectionId, rememberPhoneCollection } from "../../src/lib/phone-collection";
import { getCollectionsByOwner } from "../../src/lib/shell/collection-access";

// The collection signing in opens (#2765): remembered for the account when a desk screen of it is
// opened, never for someone else's collection, kept apart from the phone's (#2574), and forgotten
// once it is deleted — so the next sign-in shows the list. Where the desk goes with it is
// `tests/unit/desk-collection.test.ts`.

describe("the collection signing in opens (#2765)", () => {
  const ts = Date.now();
  const userId = `test-user-desk-col-${ts}`;
  const otherId = `test-user-desk-col-other-${ts}`;
  let poland: { id: string; slug: string };
  let topicals: { id: string; slug: string };
  let othersSlug: string;

  async function user(id: string) {
    await prisma.user.create({
      data: {
        id,
        name: `Test User ${id}`,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }

  async function start() {
    return deskStartPath(await getCollectionsByOwner(userId), await getDeskCollectionId(userId));
  }

  before(async () => {
    await user(userId);
    await user(otherId);
    const select = { id: true, slug: true } as const;
    poland = await prisma.collection.create({
      data: { slug: `polska-${ts}`, name: "Polska", baseCurrency: "PLN", ownerId: userId },
      select,
    });
    topicals = await prisma.collection.create({
      data: { slug: `topicals-${ts}`, name: "Topicals", baseCurrency: "PLN", ownerId: userId },
      select,
    });
    othersSlug = (
      await prisma.collection.create({
        data: { slug: `others-${ts}`, name: "Others", baseCurrency: "PLN", ownerId: otherId },
        select,
      })
    ).slug;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: { in: [userId, otherId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
  });

  it("offers the list before any collection was opened at the desk", async () => {
    assert.equal(await getDeskCollectionId(userId), null);
    assert.equal(await start(), "/collections");
  });

  it("opens the collection last opened at the desk", async () => {
    await rememberDeskCollection(userId, poland.slug);
    assert.equal(await start(), `/c/${poland.slug}`);

    await rememberDeskCollection(userId, topicals.slug);
    assert.equal(await start(), `/c/${topicals.slug}`);
  });

  it("is kept apart from the phone's collection", async () => {
    await rememberPhoneCollection(userId, poland.slug);
    assert.equal(await getDeskCollectionId(userId), topicals.id);
    assert.equal(await getPhoneCollectionId(userId), poland.id);
  });

  it("never remembers a collection that is not the collector's", async () => {
    await rememberDeskCollection(userId, othersSlug);
    assert.equal(await getDeskCollectionId(userId), topicals.id);
  });

  it("offers the list again once the remembered collection is deleted", async () => {
    await prisma.collection.delete({ where: { id: topicals.id } });
    assert.equal(await getDeskCollectionId(userId), null);
    assert.equal(await start(), "/collections");
  });
});
