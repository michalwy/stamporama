import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { createItem } from "../../src/lib/holdings/copies";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { readShareLinkHistory } from "../../src/lib/share-link-visits";
import { addTradeGiveLines } from "../../src/lib/trade-lines";
import { createTradeShareToken } from "../../src/lib/trade-share";
import { createTrade, setTradeStatus } from "../../src/lib/trades";
import { POST as postFeedback } from "../../src/app/api/t/[token]/feedback/route";
import { POST as postProposal } from "../../src/app/api/t/[token]/proposal/route";
import { pageCalls } from "./isolation/pages";
import { wordsOf } from "./isolation/words";

// A trading partner's page the way the partner meets it (#3470): nothing but the address they were sent,
// through the list it opens to what they say back. Nobody is signed in and nobody names a collection, so
// this is what shows that the link alone finds its row, and that everything after it is done for that row's
// collection. `restricted-role-trades` runs the file again as the restricted role.

// The policy of the installation (#3654), which a page opened from a link shows, a refusal too.
process.env.STAMPORAMA_PRIVACY_POLICY_URL = "https://example.com/{language}/privacy";

const RUN = `partner-page-${Date.now()}`;
const userId = `test-user-${RUN}`;
const BROWSER = { "x-forwarded-for": "203.0.113.78", "user-agent": "Partner's browser" };

describe("a trading partner's page, from the link alone", () => {
  let collectionId: string;
  let tradeId: string;
  let lineId: string;
  let itemIds: string[];
  const asked = nextHeaders.headers;

  before(async () => {
    Object.assign(nextHeaders, { headers: async () => new Headers(BROWSER) });
    const now = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Collector", email: `${RUN}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    collectionId = (await createCollection(userId, `Partner page ${RUN}`, "EUR")).id;
    const partner = await prisma.contact.create({ data: { collectionId, name: "Karel", exchangePartner: true } });
    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Lighthouse" } });
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: `Used ${RUN}`, abbreviation: "Ux", sortOrder: 99 },
    });
    itemIds = [];
    for (let i = 0; i < 2; i++) {
      itemIds.push((await createItem(userId, collectionId, { stampId: stamp.id, conditionId: condition.id, forTrade: true })).id);
    }
    const trade = await createTrade(userId, collectionId, {
      partnerId: partner.id,
      partnerName: null,
      currency: "EUR",
      notes: null,
      catalogVendorId: null,
      balanceByValue: false,
      countTolerance: 0,
      valueTolerancePct: 0,
      ownValueWarnPct: 25,
    });
    tradeId = trade.id;
    assert.deepEqual((await addTradeGiveLines(userId, collectionId, trade.sections[0].id, [itemIds[0]])).refused, []);
    lineId = (await prisma.tradeLine.findFirstOrThrow({ where: { tradeId }, select: { id: true } })).id;
    // A list goes to the partner only when every line on it has a value.
    await prisma.tradeLine.update({ where: { id: lineId }, data: { manualValue: "5.00" } });
    await setTradeStatus(userId, collectionId, tradeId, "shared");
    resetRateLimits();
  });

  after(async () => {
    Object.assign(nextHeaders, { headers: asked });
    await prisma.trade.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  /** What the page says to somebody who opens it with `token`. */
  async function open(token: string): Promise<string> {
    const [call] = await pageCalls({ "t/[token]/page": { params: () => ({ token }) } });
    // The page reads nothing of who asks but its address: there is no account to give.
    return wordsOf(await call.make({} as never, {} as never, ""));
  }

  const post = (body: unknown) =>
    new NextRequest("http://localhost/api", {
      method: "POST",
      headers: { ...BROWSER, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const at = (token: string) => ({ params: Promise.resolve({ token }) });

  it("shows the list, keeps a remark and a wish for another copy, and nothing through a link that was replaced", async () => {
    const mint = async () => (await createTradeShareToken(userId, collectionId, tradeId, { showValues: true, expiresAt: null })).token;
    const replaced = await mint();
    const token = await mint();

    const page = await open(token);
    assert.match(page, /Lighthouse/);
    assert.match(page, /Privacy policy href https:\/\/example\.com\/en\/privacy/);
    const remark = await postFeedback(post({ lineId, note: "Is it hinged?", rejected: false }), at(token));
    assert.equal(remark.status, 200, await remark.clone().text());
    const wish = await postProposal(post({ lineId, itemId: itemIds[1] }), at(token));
    assert.equal(wish.status, 200, await wish.clone().text());
    assert.match(await open(token), /Is it hinged\?/);

    const line = await prisma.tradeLine.findUniqueOrThrow({
      where: { id: lineId },
      select: { itemId: true, proposedItemId: true, feedback: { select: { note: true } } },
    });
    assert.deepEqual(line, { itemId: itemIds[0], proposedItemId: itemIds[1], feedback: { note: "Is it hinged?" } });
    const { lastUsedAt } = await prisma.tradeShareToken.findUniqueOrThrow({ where: { tradeId }, select: { lastUsedAt: true } });
    assert.ok(lastUsedAt, "the page writes that the list was opened");

    // The address it replaced shows nothing and saves nothing, and its opening is still a visit.
    const refusal = await open(replaced);
    assert.doesNotMatch(refusal, /Lighthouse/);
    assert.match(refusal, /https:\/\/example\.com\/en\/privacy/);
    assert.equal((await postFeedback(post({ lineId, note: "Again", rejected: true }), at(replaced))).status, 404);
    const { links } = await readShareLinkHistory(userId, collectionId, "trade", tradeId);
    assert.deepEqual(
      links.map((link) => [link.status, link.visits.map((visit) => visit.ipAddress)]),
      [
        ["current", ["203.0.113.78", "203.0.113.78"]],
        ["replaced", ["203.0.113.78"]],
      ]
    );
  });
});
