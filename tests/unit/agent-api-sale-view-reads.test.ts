import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SALE_NEXT_STEPS,
  proposalView,
  proposalViewText,
  saleNextStep,
  saleNextStepWords,
  saleToHandle,
  salesToHandleText,
  salesToHandleView,
} from "../../src/lib/agent-api/sale-view-reads";
import { VIEW_DECLARATIONS } from "../../src/lib/agent-api/views";
import { buildViewHtml, externalReferences } from "../../scripts/mcp-views/build";
import type { AgentProposal } from "../../src/lib/agent-api/proposal-reads";
import type { AgentSale, AgentSaleFollowUp } from "../../src/lib/agent-api/sale-reads";

// **The sales views (#3240)**: the rule that gives a sale its next step, what the two views answer,
// the text a model reads in their place, and the two built documents. The database half — that the
// tools answer this from what is stored, and that changes go through the proposal's own operations —
// is `tests/integration/agent-api-sales-views.test.ts`.

const NOW = new Date("2026-12-15T12:00:00.000Z");
const OPEN = ["active", "preparing"];

function proposal(overrides: Partial<AgentProposal> = {}): AgentProposal {
  return {
    id: "prop-1",
    proposalNo: 4,
    status: "preparing",
    contact: { id: "c-1", name: "Marek W." },
    platform: { id: "pl-direct", name: "Direct" },
    post: null,
    createdOn: "2026-12-14",
    sentOn: null,
    closedOn: null,
    sale: null,
    lots: [
      {
        lotNo: 1,
        offerId: "off-1",
        offerNo: 101,
        title: "Fi 1025–1028 Olympics 1960, set",
        state: "active",
        listingType: "fixed",
        price: "12.00",
        currency: "PLN",
        sets: 1,
        copies: ["#11", "#12"],
        pick: null,
      },
      {
        lotNo: 2,
        offerId: "off-2",
        offerNo: 102,
        title: "Fi 503 Reconstruction Congress",
        state: "sold",
        listingType: "fixed",
        price: "38.00",
        currency: "PLN",
        sets: 1,
        copies: ["#13"],
        pick: "unavailable",
      },
    ],
    buyerPicks: null,
    total: "50.00",
    unpriced: 0,
    currency: "PLN",
    message: "Cześć Marku,\nprzygotowałem dla Ciebie 2 pozycje.",
    language: "pl",
    languages: ["pl", "en"],
    path: "/c/mine/offers/proposals/4",
    ...overrides,
  };
}

const COPY_IDS = new Map([
  ["off-1", ["copy-11", "copy-12"]],
  ["off-2", ["copy-13"]],
]);

describe("the proposal view's answer (#3240)", () => {
  it("adds what may change, and the copies to draw each lot with", () => {
    const view = proposalView(proposal(), COPY_IDS, OPEN, "https://example.test");
    assert.equal(view.editable, true);
    assert.equal(view.lotsRemovable, true);
    assert.deepEqual(view.lots.map((lot) => lot.copyIds), [["copy-11", "copy-12"], ["copy-13"]]);
    // A sold lot is not priced, as `set_proposal_lot_price` refuses it.
    assert.deepEqual(view.lots.map((lot) => lot.priceEditable), [true, false]);
    assert.equal(view.url, "https://example.test/c/mine/offers/proposals/4");
    assert.equal(proposalView(proposal(), COPY_IDS, OPEN, null).url, null);
  });

  it("keeps a post's lots on the post, and a proposal not being prepared as it stands", () => {
    const fromPost = proposalView(
      proposal({ post: { id: "post-1", postNo: 7, title: null, group: "Stamps PL" } }),
      COPY_IDS,
      OPEN,
      null
    );
    assert.equal(fromPost.editable, true);
    assert.equal(fromPost.lotsRemovable, false);
    for (const status of ["sent", "sold", "declined"]) {
      const closed = proposalView(proposal({ status }), COPY_IDS, OPEN, null);
      assert.equal(closed.editable, false, status);
      assert.equal(closed.lotsRemovable, false, status);
      assert.ok(closed.lots.every((lot) => !lot.priceEditable), status);
    }
  });

  it("states in its text every lot, price, the total, what may change and the message", () => {
    const text = proposalViewText(proposalView(proposal(), COPY_IDS, OPEN, null));
    assert.match(text, /^Proposal #4 for Marek W\. — preparing, on Direct\./);
    assert.match(text, /2 lots, total 50\.00 PLN\./);
    assert.match(text, /prices can be changed and lots taken off/);
    assert.match(text, /Lot 1: Fi 1025–1028 Olympics 1960, set — 12\.00 PLN \(offer #101, active; copies #11, #12\)/);
    assert.match(text, /Lot 2: .* — 38\.00 PLN \(offer #102, sold; copies #13; picked, no longer available\)/);
    assert.match(text, /Message for the buyer \(pl\):\nCześć Marku,\nprzygotowałem/);
    assert.doesNotMatch(text, /copy-11/, "ids are the view's, not the reader's");

    const post = proposalViewText(
      proposalView(proposal({ post: { id: "p", postNo: 7, title: null, group: "Stamps PL" }, message: null }), COPY_IDS, OPEN, null)
    );
    assert.match(post, /made from Facebook post #7 in Stamps PL/);
    assert.match(post, /its lots are the post's and change on the post/);
    assert.match(post, /No message for the buyer/);
    assert.match(proposalViewText(proposalView(proposal({ status: "sent" }), COPY_IDS, OPEN, null)), /nothing can be changed from here/);
  });
});

function followUp(overrides: Partial<AgentSaleFollowUp> = {}): AgentSaleFollowUp {
  return {
    buyerLink: null,
    setChoicesPending: 0,
    packing: { allCopiesPacked: false, unpackedCopies: 2 },
    shipping: { option: null, service: null, carrier: null, trackingCode: null, trackingUrl: null },
    buyerRating: null,
    ratingDue: false,
    ...overrides,
  };
}

const OPEN_LINK = {
  state: "open" as const,
  choiceOpen: true,
  createdAt: "2026-12-14T10:00:00.000Z",
  expiresAt: "2026-12-16T02:00:00.000Z",
  lastOpenedAt: null,
  language: null,
  lockedAt: null,
  confirmedByBuyerAt: null,
};

function sale(status: string, follow: Partial<AgentSaleFollowUp> = {}, overrides: Partial<AgentSale> = {}): AgentSale {
  return {
    id: `sale-${status}`,
    saleNo: 318,
    platform: "Allegro",
    buyer: { id: "b-1", name: "jan_k" },
    status,
    soldAt: "2026-12-13",
    currency: "PLN",
    baseCurrency: "PLN",
    externalRef: null,
    transactionUrl: null,
    note: null,
    lines: [
      { id: "l1", offerId: "o1", offerNo: 1, fromPlatform: null, setId: "s1", set: "A", price: "40.00", copies: ["#1"], setChoicePending: false, freeExtra: false, chosenByBuyerAt: null },
      { id: "l2", offerId: "o2", offerNo: 2, fromPlatform: null, setId: "s2", set: "B", price: "20.50", copies: ["#2"], setChoicePending: false, freeExtra: false, chosenByBuyerAt: null },
      { id: "l3", offerId: null, offerNo: null, fromPlatform: null, setId: null, set: "Free", price: "0.00", copies: ["#3"], setChoicePending: false, freeExtra: true, chosenByBuyerAt: null },
    ],
    gross: "60.50",
    buyerHandling: "3.50",
    buyerPaidTotal: null,
    buyerPaidCurrency: null,
    commission: null,
    shippingCost: null,
    shippingCurrency: null,
    stampsStuckOn: null,
    net: "60.50",
    cancelled: null,
    toReview: null,
    path: `/c/mine/sales/sale-${status}`,
    followUp: followUp(follow),
    ...overrides,
  };
}

describe("a sale's next step (#3240)", () => {
  it("is read off the status and get_sale's follow-up, first match wins", () => {
    const cases: [AgentSale, string | null, string | null][] = [
      [sale("ordered"), "awaiting_payment", "buyer"],
      [sale("ordered", { setChoicesPending: 1, buyerLink: OPEN_LINK }), "buyer_choosing", "buyer"],
      [sale("paid", { setChoicesPending: 1, buyerLink: OPEN_LINK }), "buyer_choosing", "buyer"],
      [sale("ordered", { setChoicesPending: 1 }), "awaiting_payment", "buyer"],
      [sale("paid", { setChoicesPending: 1 }), "choose_copies", "you"],
      [sale("paid", { setChoicesPending: 1, buyerLink: { ...OPEN_LINK, state: "locked", choiceOpen: false } }), "choose_copies", "you"],
      [sale("paid", { buyerLink: OPEN_LINK }), "ready_to_pack", "you"],
      [sale("paid"), "ready_to_pack", "you"],
      [sale("packed"), "ship", "you"],
      [sale("sent", { ratingDue: true }), "rate_buyer", "you"],
      [sale("sent"), null, null],
      [sale("received", { ratingDue: true }), null, null],
      [sale("received"), null, null],
      [sale("cancelled"), null, null],
    ];
    for (const [given, step, waitingOn] of cases) {
      const next = saleNextStep(given);
      assert.equal(next?.step ?? null, step, `${given.status} ${JSON.stringify(given.followUp)}`);
      assert.equal(next?.waitingOn ?? null, waitingOn);
    }
    assert.equal(saleNextStep(sale("ordered", { setChoicesPending: 1, buyerLink: OPEN_LINK }))?.deadline, OPEN_LINK.expiresAt);
    assert.equal(saleNextStep(sale("ordered"))?.deadline, null);
    assert.equal(new Set(SALE_NEXT_STEPS).size, 6);
  });

  it("answers what the buyer pays, the sold sets and how long the sale has been open", () => {
    const row = saleToHandle(sale("ordered"), NOW, "https://example.test")!;
    assert.equal(row.total, "64.00", "the lines and the buyer's handling");
    assert.equal(row.currency, "PLN");
    assert.equal(row.sets, 2, "the free extras' line is not a sold set");
    assert.equal(row.ageDays, 2);
    assert.equal(row.url, "https://example.test/c/mine/sales/sale-ordered");
    assert.equal(row.unpackedCopies, 0);

    const paid = saleToHandle(sale("paid", {}, { buyerPaidTotal: "17.20", buyerPaidCurrency: "EUR" }), NOW, null)!;
    assert.equal(paid.total, "17.20");
    assert.equal(paid.currency, "EUR");
    assert.equal(paid.unpackedCopies, 2);
    assert.equal(paid.url, null);
    assert.equal(saleToHandle(sale("received"), NOW, null), null);
  });

  it("says each step in words, the link's time left among them", () => {
    const words = (given: AgentSale) => saleNextStepWords(saleToHandle(given, NOW, null)!, NOW);
    assert.equal(words(sale("ordered")), "Awaiting payment · 2 days");
    assert.equal(words(sale("ordered", { setChoicesPending: 1, buyerLink: OPEN_LINK })), "Buyer choosing copies · link ends in 14 h");
    assert.equal(
      words(sale("ordered", { setChoicesPending: 1, buyerLink: { ...OPEN_LINK, expiresAt: "2026-12-20T12:00:00.000Z" } })),
      "Buyer choosing copies · link ends in 5 days"
    );
    assert.equal(words(sale("ordered", { setChoicesPending: 1, buyerLink: { ...OPEN_LINK, expiresAt: null } })), "Buyer choosing copies · no deadline");
    assert.equal(words(sale("paid")), "Ready to pack · 2 copies to pack");
    assert.equal(words(sale("packed")), "Packed · ship it");
    assert.equal(words(sale("sent", { ratingDue: true })), "Shipped · rate the buyer");
  });

  it("counts the tabs and states every shown sale in its text", () => {
    const rows = [sale("ordered"), sale("paid"), sale("packed", {}, { saleNo: 312, buyer: null })].map(
      (given) => saleToHandle(given, NOW, null)!
    );
    const view = salesToHandleView(rows, 3);
    assert.equal(view.waitingOnBuyer, 1);
    assert.equal(view.waitingOnYou, 2);
    const text = salesToHandleText(view, NOW);
    assert.match(text, /^3 open sales, oldest first: 2 waiting on you, 1 on the buyer\./);
    assert.match(text, /Sale #318 \(sale-ordered\) · jan_k · Allegro · sold 2026-12-13 · 2 sets · 64\.00 PLN — Awaiting payment · 2 days \(waiting on the buyer\)/);
    assert.match(text, /Sale #312 \(sale-packed\) · no buyer · .* — Packed · ship it \(waiting on you\)/);
    assert.match(text, /Read-only/);

    const trimmed = salesToHandleText(salesToHandleView(rows.slice(0, 1), 51), NOW);
    assert.match(trimmed, /50 more are not shown/);
    assert.equal(salesToHandleText(salesToHandleView([], 0), NOW), "No open sales: nothing waits on the buyer or on you.");
  });
});

describe("the built sales views (#3240)", () => {
  const viewsDirectory = path.join(fileURLToPath(new URL("../..", import.meta.url)), "mcp-views");
  const built = new Map<string, string>();

  before(async () => {
    for (const name of ["proposal", "sales-to-handle"]) built.set(name, await buildViewHtml(path.join(viewsDirectory, name)));
  });

  it("are declared, the proposal asking only to write to the clipboard", () => {
    const proposalDeclaration = VIEW_DECLARATIONS.find((declaration) => declaration.name === "proposal");
    assert.deepEqual(proposalDeclaration?.sandbox, { permissions: { clipboardWrite: {} } });
    const sales = VIEW_DECLARATIONS.find((declaration) => declaration.name === "sales-to-handle");
    assert.ok(sales);
    assert.equal(sales.sandbox, undefined, "a read-only list asks nothing of the host");
  });

  it("load nothing from outside", () => {
    for (const [name, html] of built) assert.deepEqual(externalReferences(html), [], name);
  });

  it("let the proposal change prices and lots through the proposal's tools, and copy its message", () => {
    const html = built.get("proposal")!;
    for (const tool of ["show_proposal", "set_proposal_lot_price", "remove_proposal_lot", "get_view_pictures"]) {
      assert.ok(html.includes(`"${tool}"`), tool);
    }
    assert.match(html, /clipboard\.writeText/);
    assert.match(html, /Open proposal/);
    assert.match(html, /Copy message/);
    // Nothing reaches the buyer: no tool that sends, shares, converts or declines.
    assert.doesNotMatch(html, /"(convert_proposal_to_sale|delete_proposal|create_proposal|add_proposal_lots)"/);
  });

  it("keep the sales list read-only, with its three tabs", () => {
    const html = built.get("sales-to-handle")!;
    for (const tab of ["Waiting on buyer", "Waiting on you", "Open in Stamporama"]) assert.ok(html.includes(tab), tab);
    assert.doesNotMatch(html, /"(cancel_sale|set_sale_note|move_sale_sets|sell_offer|sell_copies|add_free_extras)"/);
  });
});
