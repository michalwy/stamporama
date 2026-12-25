import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createCollection } from "../../src/lib/shell/collection-setup";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import { addOfferSet } from "../../src/lib/offers/sets";
import { addProposalLots, createProposal, getDirectPlatform } from "../../src/lib/proposals";
import { createProposalShareToken } from "../../src/lib/proposal-handout";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { createSaleShareToken } from "../../src/lib/sale-share";
import { readShareLinkHistory } from "../../src/lib/share-link-visits";
import { addSaleLines, createSale } from "../../src/lib/sales/sale-core";
import { POST as postPick } from "../../src/app/api/p/[token]/picks/route";
import { POST as postChoice } from "../../src/app/api/s/[token]/choice/route";
import { POST as postConfirm } from "../../src/app/api/s/[token]/confirm/route";
import { pageCalls } from "./isolation/pages";
import { wordsOf } from "./isolation/words";

// A buyer's page the way the buyer meets it (#3469): nothing but the address they were sent, through the
// page it opens to the choice it saves. Nobody is signed in and nobody names a collection, so this is what
// shows that the link alone finds its row, and that everything after it is done for that row's collection.
// `restricted-role-sale-parcels` runs the file again as the restricted role.

// The policy of the installation (#3654), which a page opened from a link shows, a refusal too.
process.env.STAMPORAMA_PRIVACY_POLICY_URL = "https://example.com/{language}/privacy";

const RUN = `buyer-page-${Date.now()}`;
const userId = `test-user-${RUN}`;
const BROWSER = { "x-forwarded-for": "203.0.113.77", "user-agent": "Buyer's browser" };

describe("a buyer's page, from the link alone", () => {
  let collectionId: string;
  let platformId: string;
  let buyerId: string;
  let stampId: string;
  let conditionId: string;
  const asked = nextHeaders.headers;

  before(async () => {
    Object.assign(nextHeaders, { headers: async () => new Headers(BROWSER) });
    const now = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Seller", email: `${RUN}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    collectionId = (await createCollection(userId, `Buyer page ${RUN}`, "EUR")).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: `Platform ${RUN}` } })).id;
    buyerId = (await prisma.contact.create({ data: { collectionId, name: "Ewa", buyer: true } })).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Lighthouse" } })).id;
    conditionId = (await prisma.stampCondition.create({ data: { collectionId, name: `Used ${RUN}`, abbreviation: "Ux", sortOrder: 99 } })).id;
    resetRateLimits();
  });

  after(async () => {
    Object.assign(nextHeaders, { headers: asked });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  async function offerOf(sets: number, on = platformId): Promise<{ offerId: string; setIds: string[]; itemIds: string[] }> {
    const offerId = await createOffer(userId, collectionId, { platformId: on, url: null, price: "5.00", currency: "EUR", listingDate: null });
    const setIds: string[] = [];
    const itemIds: string[] = [];
    for (let i = 0; i < sets; i++) {
      itemIds.push((await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id);
      setIds.push(await addOfferSet(userId, collectionId, offerId, [itemIds[i]]));
    }
    return { offerId, setIds, itemIds };
  }

  /** What the page at `file` says to somebody who opens it with `token`. */
  async function open(file: "s/[token]/page" | "p/[token]/page", token: string): Promise<string> {
    const [call] = await pageCalls({ [file]: { params: () => ({ token }) } });
    // A page reads nothing of who asks but its address: there is no account to give.
    return wordsOf(await call.make({} as never, {} as never, ""));
  }

  const post = (body?: unknown) =>
    new NextRequest("http://localhost/api", {
      method: "POST",
      headers: { ...BROWSER, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  const at = (token: string) => ({ params: Promise.resolve({ token }) });

  it("shows a sale's copies, saves the one chosen and takes the confirmation", async () => {
    const { offerId, setIds, itemIds } = await offerOf(2);
    await setOfferState(userId, collectionId, offerId, "ready");
    await setOfferState(userId, collectionId, offerId, "active");
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      { offerId, offerSetId: setIds[0], price: "5.00", itemIds: [itemIds[0]], setChoicePending: true },
    ]);
    const { id: lineId } = await prisma.saleLine.findFirstOrThrow({ where: { saleId }, select: { id: true } });
    const replaced = (await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null })).token;
    const token = (await createSaleShareToken(userId, collectionId, saleId, { expiresAt: null, language: "pl" })).token;

    const page = await open("s/[token]/page", token);
    assert.match(page, /Lighthouse/);
    assert.match(page, /Polityka prywatności href https:\/\/example\.com\/pl\/privacy/);
    const chosen = await postChoice(post({ lineId, offerSetId: setIds[1] }), at(token));
    assert.equal(chosen.status, 200, await chosen.clone().text());
    assert.equal((await postConfirm(post(), at(token))).status, 200);

    const line = await prisma.saleLine.findUniqueOrThrow({
      where: { id: lineId },
      select: { offerSetId: true, setChosenByBuyerAt: true, items: { select: { itemId: true } } },
    });
    assert.equal(line.offerSetId, setIds[1]);
    assert.ok(line.setChosenByBuyerAt);
    assert.deepEqual(line.items, [{ itemId: itemIds[1] }]);
    const { choiceConfirmedAt } = await prisma.saleShareToken.findUniqueOrThrow({ where: { saleId }, select: { choiceConfirmedAt: true } });
    assert.ok(choiceConfirmedAt);

    // The address it replaced shows nothing and saves nothing, and its opening is still a visit.
    const refusal = await open("s/[token]/page", replaced);
    assert.doesNotMatch(refusal, /Lighthouse/);
    assert.match(refusal, /https:\/\/example\.com\/en\/privacy/);
    assert.equal((await postChoice(post({ lineId, offerSetId: setIds[0] }), at(replaced))).status, 404);
    const { links } = await readShareLinkHistory(userId, collectionId, "sale", saleId);
    assert.deepEqual(
      links.map((link) => [link.status, link.visits.map((visit) => visit.ipAddress)]),
      [
        ["current", ["203.0.113.77"]],
        ["replaced", ["203.0.113.77"]],
      ]
    );
  });

  it("shows a proposal's lots and keeps the one ticked", async () => {
    const { offerId } = await offerOf(1, (await getDirectPlatform(collectionId)).id);
    const { proposalId } = await createProposal(userId, collectionId, buyerId);
    await addProposalLots(userId, collectionId, proposalId, [offerId]);
    const { token } = await createProposalShareToken(userId, collectionId, proposalId);

    const page = await open("p/[token]/page", token);
    assert.match(page, /lotNo 1 .*pickable true picked false/);
    assert.match(page, /Privacy policy href https:\/\/example\.com\/en\/privacy/);
    assert.match(await open("p/[token]/page", "no-such-link"), /https:\/\/example\.com\/en\/privacy/);
    const picked = await postPick(post({ lotNo: 1, picked: true }), at(token));
    assert.equal(picked.status, 200, await picked.clone().text());
    assert.match(await open("p/[token]/page", token), /lotNo 1 .*pickable true picked true/);
    const { proposalPickedAt } = await prisma.offer.findUniqueOrThrow({ where: { id: offerId }, select: { proposalPickedAt: true } });
    assert.ok(proposalPickedAt);
  });
});
