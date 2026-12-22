import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import { addSaleLines, createSale } from "../../src/lib/sales/sale-core";
import { createSaleShareToken } from "../../src/lib/sale-share";
import { getDirectPlatform, moveProposal } from "../../src/lib/proposals";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { ViewAnswer } from "../../src/lib/agent-api/types";
import { viewUri } from "../../src/lib/agent-api/views";
import { saleNextStep, type ProposalView, type SalesToHandleView } from "../../src/lib/agent-api/sale-view-reads";
import { DELETE, GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentProposal } from "../../src/lib/agent-api/proposal-reads";
import type { AgentSale } from "../../src/lib/agent-api/sale-reads";

// **The sales views through the agent API (#3240)**, driven through the real route with real tokens.
//
// `tests/unit/agent-api-sale-view-reads.test.ts` holds the next-step rule, the totals and the texts.
// What only a database holds is here: that `show_proposal` answers the proposal `get_proposal` does,
// with what may change, and that a price changed and a lot taken off from the view go through the
// proposal's own operations with their refusals; and that `show_sales_to_handle` picks the open
// sales and gives each the step `get_sale`'s own follow-up says.

const ts = Date.now();

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const HANDLERS = { GET, POST, PATCH, DELETE };

async function call(token: string, method: Method, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const [pathname, search] = path.split("?");
  const request = new NextRequest(`http://localhost/api/v1${pathname}${search ? `?${search}` : ""}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, {
    params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }),
  });
  return { status: response.status, body: await response.json() };
}

async function ok<T>(token: string, method: Method, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, method: Method, path: string, body?: unknown): Promise<{ status: number; message: string }> {
  const answer = await call(token, method, path, body);
  assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
  return { status: answer.status, message: (answer.body as { error: { message: string } }).error.message };
}

function operation(name: string) {
  const found = OPERATIONS.find((candidate) => candidate.name === name);
  assert.ok(found, name);
  return found;
}

describe("the sales views (#3240)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let directId: string;
  let allegroId: string;
  let colnectId: string;
  let listingId: string;
  let conditionId: string;
  let nextStamp = 0;

  before(async () => {
    userId = `test-user-salesviews-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User salesviews-${ts}`,
        email: `test-salesviews-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-salesviews-${ts}`, name: "Sales views", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    directId = (await getDirectPlatform(collectionId)).id;
    allegroId = (await prisma.platform.create({ data: { collectionId, name: "Stamp shop", platformCurrency: "PLN" } })).id;
    // The built-in platforms may already be there once Direct is: Colnect among them.
    colnectId =
      (await prisma.platform.findFirst({ where: { collectionId, platformModule: "colnect" }, select: { id: true } }))?.id ??
      (
        await prisma.platform.create({
          data: { collectionId, name: "Colnect", platformCurrency: "EUR", platformModule: "colnect" },
        })
      ).id;
    listingId = (await prisma.platform.create({ data: { collectionId, name: "Listings" } })).id;
    await prisma.contact.create({ data: { collectionId, name: "Marek Wiśniewski", buyer: true } });
    token = (await createAssistantToken(userId, collectionId, { label: "sales views", scope: "read_write", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  async function copy(): Promise<string> {
    nextStamp += 1;
    const stampId = (await prisma.stamp.create({ data: { collectionId, name: `Stamp ${nextStamp}` } })).id;
    return (await createItem(userId, collectionId, { stampId, conditionId, forSale: true, deliveryState: "delivered" })).id;
  }

  async function offer(platformId: string, price: string, currency = "PLN"): Promise<{ id: string; offerNo: number; copyId: string }> {
    const copyId = await copy();
    const id = await createOffer(
      userId,
      collectionId,
      { platformId, url: null, price, startingPrice: null, currency, listingDate: null },
      { seedItemIds: [copyId], seedPerCopy: true }
    );
    const { offerNo } = await prisma.offer.findUniqueOrThrow({ where: { id }, select: { offerNo: true } });
    return { id, offerNo, copyId };
  }

  it("opens each view from a read-only tool that names it", () => {
    const proposal = operation("show_proposal");
    const sales = operation("show_sales_to_handle");
    assert.equal(proposal.writes, false);
    assert.equal(sales.writes, false);
    assert.equal(proposal.view?.resourceUri, viewUri("proposal"));
    assert.equal(sales.view?.resourceUri, viewUri("sales-to-handle"));
    // Nothing a view offers reaches the buyer: no send, share, link or decline among the sales views' tools.
    for (const name of ["show_proposal", "show_sales_to_handle"]) {
      assert.doesNotMatch(name, /send|sent|share|link|decline/);
    }
  });

  it("shows a proposal as get_proposal reads it, and changes it only through the proposal's own operations", async () => {
    const created = await ok<AgentProposal>(token, "POST", "/proposals", { contact: "Marek Wiśniewski" });
    const p = `/proposals/${created.proposalNo}`;
    const first = await offer(directId, "12.00");
    const second = await offer(directId, "38.00");
    await ok<AgentProposal>(token, "POST", `${p}/lots`, { offers: [first.id, second.id] });

    let view = await ok<ProposalView>(token, "GET", `${p}/view`);
    const read = await ok<AgentProposal>(token, "GET", p);
    const { lots: viewLots, editable, lotsRemovable, url, ...rest } = view;
    const { lots: readLots, ...readRest } = read;
    assert.deepEqual(rest, readRest, "everything else is get_proposal's answer");
    assert.deepEqual(
      viewLots.map((lot) => {
        const plain: Record<string, unknown> = { ...lot };
        delete plain.copyIds;
        delete plain.priceEditable;
        return plain;
      }),
      readLots
    );
    assert.equal(editable, true);
    assert.equal(lotsRemovable, true);
    assert.deepEqual(viewLots.map((lot) => lot.copyIds), [[first.copyId], [second.copyId]]);
    assert.ok(viewLots.every((lot) => lot.priceEditable));
    assert.ok(url === null || url.endsWith(read.path), String(url));
    assert.equal(view.total, "50.00");

    // The text a model reads states the same facts.
    const answer = await operation("show_proposal").handler({ ownerId: userId, collectionId }, { proposal: String(created.proposalNo) });
    assert.ok(answer instanceof ViewAnswer);
    assert.match(answer.text, /2 lots, total 50\.00 PLN/);
    assert.match(answer.text, new RegExp(`Lot 1: .* — 12\\.00 PLN \\(offer #${first.offerNo}`));
    assert.match(answer.text, /prices can be changed and lots taken off/);

    // A price changed in the view is set_proposal_lot_price; a lot taken off is remove_proposal_lot.
    await ok<AgentProposal>(token, "PATCH", `${p}/lots/1/price`, { price: "14.50" });
    view = await ok<ProposalView>(token, "GET", `${p}/view`);
    assert.equal(view.lots[0]!.price, "14.50");
    assert.equal(view.total, "52.50");
    await ok<AgentProposal>(token, "DELETE", `${p}/lots/2`);
    view = await ok<ProposalView>(token, "GET", `${p}/view`);
    assert.deepEqual(view.lots.map((lot) => lot.offerNo), [first.offerNo]);
    assert.equal(view.total, "14.50");
    assert.equal(
      (await prisma.offer.findUniqueOrThrow({ where: { id: second.id }, select: { platformId: true } })).platformId,
      directId,
      "the offer taken off stays on Direct"
    );

    // Sent, it is shown read-only, and both changes are refused with the app's reason.
    await moveProposal(userId, collectionId, created.id, "send");
    view = await ok<ProposalView>(token, "GET", `${p}/view`);
    assert.equal(view.status, "sent");
    assert.equal(view.editable, false);
    assert.equal(view.lotsRemovable, false);
    assert.ok(view.lots.every((lot) => !lot.priceEditable));
    for (const [method, path, body] of [
      ["PATCH", `${p}/lots/1/price`, { price: "9.00" }],
      ["DELETE", `${p}/lots/1`, undefined],
    ] as const) {
      const refusal = await refused(token, method, path, body);
      assert.equal(refusal.status, 400, `${method} ${path}`);
      assert.match(refusal.message, /has been sent/, `${method} ${path}`);
    }
    const sentText = await operation("show_proposal").handler({ ownerId: userId, collectionId }, { proposal: created.id });
    assert.ok(sentText instanceof ViewAnswer);
    assert.match(sentText.text, /Not being prepared any more/);
  });

  it("refuses a proposal the collection does not have", async () => {
    assert.equal((await refused(token, "GET", "/proposals/9999/view")).status, 404);
  });

  describe("sales to handle", () => {
    const sales: Record<string, string> = {};
    let deadline: string;

    /** A sale of one fresh offer's set (or, with `pending`, one of two interchangeable sets nobody chose). */
    async function sale(
      key: string,
      platformId: string,
      soldAt: string,
      options: { status?: string; pending?: boolean; transactionUrl?: string; buyerRating?: string; currency?: string } = {}
    ): Promise<void> {
      const currency = options.currency ?? "PLN";
      // Listed on a plain platform, which asks nothing before an offer goes active; the sale is on
      // `platformId`, with the set from that listing (#2343).
      const offerId = await createOffer(userId, collectionId, { platformId: listingId, url: null, price: "5.00", currency, listingDate: null });
      const setIds: string[] = [];
      for (let i = 0; i < (options.pending ? 2 : 1); i++) setIds.push(await addOfferSet(userId, collectionId, offerId, [await copy()]));
      await setOfferState(userId, collectionId, offerId, "ready");
      await setOfferState(userId, collectionId, offerId, "active");
      const saleId = await createSale(userId, collectionId, {
        platformId,
        buyerId: null,
        externalRef: null,
        transactionUrl: options.transactionUrl ?? null,
        soldAt: new Date(`${soldAt}T12:00:00.000Z`),
        currency,
        buyerHandling: "3.00",
        buyerPaidTotal: null,
        commission: null,
      });
      const itemIds = (await prisma.offerSetItem.findMany({ where: { offerSetId: setIds[0] }, select: { itemId: true } })).map(
        (row) => row.itemId
      );
      await addSaleLines(userId, collectionId, saleId, [
        { offerId, offerSetId: setIds[0], price: "5.00", itemIds, setChoicePending: options.pending === true },
      ]);
      await prisma.sale.update({
        where: { id: saleId },
        data: {
          status: options.status ?? "ordered",
          ...(options.buyerRating ? { buyerRating: options.buyerRating, buyerRatedAt: new Date() } : {}),
        },
      });
      sales[key] = saleId;
    }

    before(async () => {
      await sale("ordered", allegroId, "2026-12-01");
      await sale("choosing", colnectId, "2026-12-02", { pending: true, currency: "EUR" });
      await sale("toChoose", allegroId, "2026-12-03", { status: "paid", pending: true });
      await sale("paid", allegroId, "2026-12-04", { status: "paid" });
      await sale("packed", allegroId, "2026-12-05", { status: "packed" });
      await sale("toRate", colnectId, "2026-12-06", { status: "sent", transactionUrl: "https://example.test/t/1", currency: "EUR" });
      await sale("rated", colnectId, "2026-12-07", {
        status: "sent",
        transactionUrl: "https://example.test/t/2",
        buyerRating: "positive",
        currency: "EUR",
      });
      await sale("sentElsewhere", allegroId, "2026-12-08", { status: "sent" });
      await sale("received", colnectId, "2026-12-09", { status: "received", transactionUrl: "https://example.test/t/3", currency: "EUR" });
      deadline = new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString();
      await createSaleShareToken(userId, collectionId, sales.choosing!, { expiresAt: new Date(deadline) });
    });

    it("lists the open sales oldest first, each with the step get_sale's follow-up gives", async () => {
      const view = await ok<SalesToHandleView>(token, "GET", "/sales/to-handle");
      const byId = new Map(Object.entries(sales).map(([key, id]) => [id, key]));
      assert.deepEqual(
        view.sales.map((row) => [byId.get(row.id), row.nextStep.step, row.nextStep.waitingOn]),
        [
          ["ordered", "awaiting_payment", "buyer"],
          ["choosing", "buyer_choosing", "buyer"],
          ["toChoose", "choose_copies", "you"],
          ["paid", "ready_to_pack", "you"],
          ["packed", "ship", "you"],
          ["toRate", "rate_buyer", "you"],
        ]
      );
      assert.equal(view.total, 6);
      assert.equal(view.waitingOnBuyer, 2);
      assert.equal(view.waitingOnYou, 4);
      assert.equal(view.sales[1]!.nextStep.deadline, deadline);

      // Consistent with get_sale: each step is the one its follow-up gives.
      for (const row of view.sales) {
        const read = await ok<AgentSale>(token, "GET", `/sales/${row.id}`);
        assert.deepEqual(saleNextStep(read), row.nextStep, row.id);
        assert.equal(row.saleNo, read.saleNo);
        assert.equal(row.platform, read.platform);
        assert.ok(row.url === null || row.url.endsWith(read.path));
      }
      const toRate = await ok<AgentSale>(token, "GET", `/sales/${sales.toRate}`);
      assert.equal(toRate.followUp?.ratingDue, true);
      const rated = await ok<AgentSale>(token, "GET", `/sales/${sales.rated}`);
      assert.equal(rated.followUp?.ratingDue, false);
      assert.equal(saleNextStep(rated), null);

      // What the buyer pays: the line and their handling.
      assert.equal(view.sales[0]!.total, "8.00");
      assert.equal(view.sales[0]!.currency, "PLN");
      assert.equal(view.sales[0]!.sets, 1);
    });

    it("says the same in the text a model reads", async () => {
      const answer = await operation("show_sales_to_handle").handler({ ownerId: userId, collectionId }, {});
      assert.ok(answer instanceof ViewAnswer);
      assert.match(answer.text, /^6 open sales, oldest first: 4 waiting on you, 2 on the buyer\./);
      for (const row of (answer.data as unknown as SalesToHandleView).sales) {
        assert.ok(answer.text.includes(`Sale #${row.saleNo} (${row.id})`), row.id);
      }
      assert.match(answer.text, /Buyer choosing copies · link ends in 1[34] h/);
      assert.match(answer.text, /Shipped · rate the buyer/);
      assert.match(answer.text, /Read-only/);
    });
  });
});
