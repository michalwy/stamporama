import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { GET as offers } from "../../src/app/api/collections/[collectionId]/offers/route";
import { GET as offer } from "../../src/app/api/collections/[collectionId]/offers/[offerId]/route";
import { GET as offerCopies } from "../../src/app/api/collections/[collectionId]/offers/[offerId]/copies/route";
import { auth } from "../../src/lib/auth";
import { ROUTE_ERROR_MESSAGE } from "../../src/lib/platform/route-error";

// What a route answers when it cannot give what was asked for (#3686), on a database: nothing tells a record
// that is not there from one of somebody else's, and a query that failed is a fault with a line in the log.

describe("a route that cannot give what was asked for (#3686)", () => {
  const ts = Date.now();
  const anna = `test-user-route-error-anna-${ts}`;
  const ben = `test-user-route-error-ben-${ts}`;
  const annas = `test-col-route-error-annas-${ts}`;
  const annasOther = `test-col-route-error-other-${ts}`;
  const bens = `test-col-route-error-bens-${ts}`;
  const offerIn: Record<string, string> = {};
  const realHeaders = nextHeaders.headers;
  let lines: string[] = [];

  type Handler = (request: NextRequest, context: { params: Promise<never> }) => Promise<Response>;

  async function ask(handler: unknown, params: Record<string, string>, query = "") {
    lines = [];
    const request = new NextRequest(`https://stamps.example.test/api${query}`);
    const response = await (handler as Handler)(request, { params: Promise.resolve(params as never) });
    return { status: response.status, body: (await response.json()) as unknown };
  }

  before(async () => {
    for (const id of [anna, ben]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
    for (const [id, ownerId] of [[annas, anna], [annasOther, anna], [bens, ben]]) {
      await prisma.collection.create({ data: { id, slug: id, name: id, baseCurrency: "EUR", ownerId } });
      const platform = await prisma.platform.create({ data: { collectionId: id, name: "Platform", platformCurrency: "EUR" } });
      const made = await prisma.offer.create({ data: { collectionId: id, platformId: platform.id, offerNo: 1, currency: "EUR", price: 5, state: "draft" } });
      offerIn[id] = made.id;
    }
    Object.assign(nextHeaders, { headers: async () => new Headers() });
    mock.method(auth.api, "getSession", async () => ({ user: { id: anna } }) as never);
    mock.method(console, "error", (line: string) => lines.push(line));
  });

  after(async () => {
    mock.restoreAll();
    Object.assign(nextHeaders, { headers: realHeaders });
    await prisma.offer.deleteMany({ where: { collectionId: { in: [annas, annasOther, bens] } } });
    await prisma.platform.deleteMany({ where: { collectionId: { in: [annas, annasOther, bens] } } });
    await prisma.collection.deleteMany({ where: { id: { in: [annas, annasOther, bens] } } });
    await prisma.user.deleteMany({ where: { id: { in: [anna, ben] } } });
  });

  it("gives what is there", async () => {
    assert.equal((await ask(offers, { collectionId: annas })).status, 200);
    assert.equal((await ask(offerCopies, { collectionId: annas, offerId: offerIn[annas] })).status, 200);
  });

  it("answers the same 404 for no such record, another collection's and somebody else's, and logs none", async () => {
    const notThere = { status: 404, body: { error: "Not found" } };
    for (const params of [
      { collectionId: annas, offerId: "no-such-offer" },
      { collectionId: annas, offerId: offerIn[annasOther] },
      { collectionId: annas, offerId: offerIn[bens] },
      { collectionId: bens, offerId: offerIn[bens] },
      { collectionId: "no-such-collection", offerId: offerIn[bens] },
    ]) {
      for (const handler of [offer, offerCopies]) {
        assert.deepEqual(await ask(handler, params), notThere, JSON.stringify(params));
        assert.deepEqual(lines, []);
      }
      if (params.collectionId === annas) continue;
      assert.deepEqual(await ask(offers, { collectionId: params.collectionId }), notThere);
      assert.deepEqual(lines, []);
    }
  });

  it("answers 500 when the database refuses the query, with one line in the log and nothing of what was typed", async () => {
    // PostgreSQL takes no NUL in a text.
    assert.deepEqual(await ask(offers, { collectionId: annas }, "?search=Nowak%00"), { status: 500, body: { error: ROUTE_ERROR_MESSAGE } });
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /^\[api\] a request failed, answered at src\/app\/api\/collections\/\[collectionId\]\/offers\/route\.ts:\d+:\d+/);
    assert.doesNotMatch(lines[0], /nowak/i);
  });
});
