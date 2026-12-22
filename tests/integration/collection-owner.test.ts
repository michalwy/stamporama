import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { prisma } from "./owner-db";
import { assertCollectionOwner, ownedCollection } from "../../src/lib/collection-owner";
import { collectionDb } from "../../src/lib/db-handles";
import { outsideRequest } from "../../src/lib/platform/outside-request";
import { authorizeCollectionCaller } from "../../src/lib/route-auth";

// Whose a collection is, asked once in a request (#3564). To see which answers are remembered, the
// collection changes hands between two questions, which nothing in the app does: an answer that stays the
// same was remembered, one that follows was asked anew.

describe("whose a collection is (#3564)", () => {
  const ts = Date.now();
  const anna = `test-user-owner-anna-${ts}`;
  const ben = `test-user-owner-ben-${ts}`;
  const first = `test-col-owner-first-${ts}`;
  const second = `test-col-owner-second-${ts}`;
  const realHeaders = nextHeaders.headers;

  /** Serve the next request: Next.js hands out one headers object for as long as it lasts. */
  const nextRequest = () => {
    const headers = new Headers();
    Object.assign(nextHeaders, { headers: async () => headers });
  };
  const give = (id: string, ownerId: string) => prisma.collection.update({ where: { id }, data: { ownerId } });
  const owns = async (ownerId: string, id: string) => (await ownedCollection(ownerId, id)) !== null;

  before(async () => {
    for (const id of [anna, ben]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
    for (const id of [first, second]) {
      await prisma.collection.create({ data: { id, slug: id, name: id, baseCurrency: "PLN", ownerId: anna } });
    }
  });

  beforeEach(async () => {
    await give(first, anna);
    await give(second, anna);
    nextRequest();
  });

  after(async () => {
    Object.assign(nextHeaders, { headers: realHeaders });
    await prisma.collection.deleteMany({ where: { id: { in: [first, second] } } });
    await prisma.user.deleteMany({ where: { id: { in: [anna, ben] } } });
  });

  it("answers from one read within a request, and gives the base currency with it", async () => {
    assert.deepEqual(await assertCollectionOwner(anna, first), { baseCurrency: "PLN" });
    await give(first, ben);
    assert.deepEqual(await assertCollectionOwner(anna, first), { baseCurrency: "PLN" });
    // A route asks the same question before it calls anything.
    assert.ok(await authorizeCollectionCaller(anna, null, first));
  });

  it("asks anew in the next request", async () => {
    assert.equal(await owns(anna, first), true);
    await give(first, ben);
    nextRequest();
    assert.equal(await owns(anna, first), false);
    await assert.rejects(assertCollectionOwner(anna, first), /Collection not found or access denied/);
  });

  it("asks anew about a second person in the same request", async () => {
    assert.equal(await owns(anna, first), true);
    assert.equal(await owns(ben, first), false);
    await assert.rejects(assertCollectionOwner(ben, first), /access denied/);
    assert.equal(await authorizeCollectionCaller(ben, null, first), null);
  });

  it("asks anew about a second collection in the same request", async () => {
    await give(second, ben);
    assert.equal(await owns(anna, first), true);
    assert.equal(await owns(anna, second), false);
    assert.equal(await owns(ben, second), true);
  });

  it("keeps requests served at the same time apart", async () => {
    const [one, other] = [new Headers(), new Headers()];
    let serving = one;
    Object.assign(nextHeaders, { headers: async () => serving });
    assert.equal(await owns(anna, first), true);
    serving = other;
    await give(first, ben);
    assert.equal(await owns(anna, first), false);
    serving = one;
    assert.equal(await owns(anna, first), true);
  });

  it("remembers no refusal", async () => {
    assert.equal(await owns(ben, first), false);
    await give(first, ben);
    assert.equal(await owns(ben, first), true);
  });

  it("asks anew inside a transaction", async () => {
    assert.equal(await owns(anna, first), true);
    await give(first, ben);
    await collectionDb(first).$transaction(async (tx) => {
      assert.equal(await ownedCollection(anna, first, tx), null);
      await assert.rejects(assertCollectionOwner(anna, first, tx), /access denied/);
    });
  });

  it("asks anew every time in work the request does not wait for", async () => {
    assert.equal(await owns(anna, first), true);
    await give(first, ben);
    assert.equal(await outsideRequest(() => owns(anna, first)), false);
    await outsideRequest(async () => {
      assert.equal(await owns(ben, first), true);
      await give(first, anna);
      assert.equal(await owns(ben, first), false);
    });
  });

  it("asks anew every time where there is no request", async () => {
    Object.assign(nextHeaders, { headers: realHeaders });
    assert.equal(await owns(anna, first), true);
    await give(first, ben);
    assert.equal(await owns(anna, first), false);
  });
});
