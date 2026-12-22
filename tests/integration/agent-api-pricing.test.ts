import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { listOffersPaginated } from "../../src/lib/offers/list";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { recordColnectMarketRead } from "../../src/lib/colnect-market";
import { readOfferPricingFacts } from "../../src/lib/pricing-strategies";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentPricingPreviewRow, AgentPricingStrategy } from "../../src/lib/agent-api/pricing-reads";
import type { AgentOfferDetail, AgentOfferRow } from "../../src/lib/agent-api/offer-reads";

// Pricing strategies and the Colnect market read on the agent API (#2984), through the real route
// with a real token: a strategy written as a rule list, read back in words, previewed and applied —
// to a live listing too, which the owner opened to the Assistant on 2026-12-11 on the condition that
// such an offer is then marked *Needs action*.

const ts = Date.now();
const cents = (amount: string) => Math.round(Number(amount) * 100);
const money = (c: number) => (c / 100).toFixed(2);

function v1(token: string, method: string, path: string, body?: unknown) {
  const [pathname, search] = path.split("?");
  return {
    request: new NextRequest(`http://localhost/api/v1${pathname}${search ? `?${search}` : ""}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    context: { params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }) },
  };
}

const HANDLERS = { GET, POST, PATCH } as const;

async function call(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown) {
  const { request, context } = v1(token, method, path, body);
  const response = await HANDLERS[method](request, context);
  return { status: response.status, body: await response.json() };
}

async function ok<T>(token: string, method: keyof typeof HANDLERS, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

/** The starter strategy as an agent writes it: a rule list, no block ids. */
const UNDERCUT = {
  rules: [
    { when: [{ kind: "colnect", is: "no-offers" }], then: { price: { base: "estimated" } } },
    {
      when: [{ kind: "compare", left: "colnectLowest", op: "above", right: { figure: "estimated" } }],
      then: { price: { base: "estimated" } },
    },
  ],
  otherwise: { price: { base: "colnectLowest", change: { kind: "minus-amount", value: "0.01" } } },
};

describe("pricing strategies on the agent API (#2984)", () => {
  let userId: string;
  let collectionId: string;
  let colnectId: string;
  let elsewhereId: string;
  let first: string;
  let token: string;
  let readOnlyToken: string;

  const listing = (amount: string, seller = "someone") => ({
    saleCode: `s-${amount}-${seller}`,
    grade: "4",
    gradeLabel: "U - Used",
    amount,
    currency: "EUR",
    originalPrice: null,
    seller,
    note: null,
  });
  const read = (items: Record<string, ReturnType<typeof listing>[]>) => ({
    signedInAs: "me",
    items: Object.entries(items).map(([colnect, offers]) => ({
      colnectId: colnect,
      offers,
      lots: offers.length,
      unreadable: 0,
      pages: 1,
      truncated: false,
    })),
  });

  async function offer(over: { price?: string; platform?: string; state?: "ready" | "active" | "sold" } = {}) {
    const offerId = await createOffer(userId, collectionId, {
      platformId: over.platform ?? colnectId,
      url: null,
      price: over.price ?? "0.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, offerId, [first]);
    if (over.state) await prisma.offer.update({ where: { id: offerId }, data: { state: over.state } });
    return offerId;
  }

  const estimatedOf = async (offerId: string) => {
    const [row] = await readOfferPricingFacts(userId, collectionId, [offerId], { states: ["preparing", "active"] });
    assert.ok(row.facts.figures.estimated !== null);
    return row.facts.figures.estimated;
  };

  const storedOffer = (offerId: string) =>
    prisma.offer.findUniqueOrThrow({ where: { id: offerId }, select: { price: true, listingContentChangedAt: true } });

  before(async () => {
    userId = `test-user-agentpricing-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: "Test User", email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-agentpricing-${ts}`, name: `Agent pricing ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR", minimumPrice: "0.50" },
      })
    ).id;
    elsewhereId = (await prisma.platform.create({ data: { collectionId, name: "Elsewhere", platformCurrency: "EUR" } })).id;
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogName = await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Katalog", currency: "EUR" } });
    const edition = await prisma.catalogEdition.create({ data: { catalogNameId: catalogName.id, year: 2024 } });
    const areaId = (
      await prisma.collectionArea.create({ data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id } })
    ).id;
    const usedId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    await setColnectConditionMapping(userId, collectionId, usedId, "4");
    const stamp = await prisma.stamp.create({
      data: { collectionId, name: "First", colnectId: "101", stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] } },
    });
    await prisma.stampCatalogPrice.create({
      data: { stampId: stamp.id, catalogEditionId: edition.id, conditionId: usedId, certificateStatusId: null, price: "30.00", currency: "EUR" },
    });
    first = (await createItem(userId, collectionId, { stampId: stamp.id, conditionId: usedId, forSale: true })).id;
    token = (await createAssistantToken(userId, collectionId, { label: "pricing agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "pricing agent, read", scope: "read", kind: "agent" })
    ).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("registers the five pricing operations, the two reads as reads", () => {
    const byName = new Map(OPERATIONS.map((op) => [op.name, op]));
    assert.deepEqual(
      [
        "list_pricing_strategies",
        "create_pricing_strategy",
        "update_pricing_strategy",
        "preview_offer_pricing",
        "apply_pricing_strategy",
      ].map((name) => byName.get(name)?.writes),
      [false, true, true, false, true]
    );
  });

  it("saves a strategy written as a rule list, reads it back in words, renames it and moves the default", async () => {
    const created = await ok<AgentPricingStrategy>(token, "POST", "/pricing-strategies", {
      name: "Undercut",
      definition: JSON.stringify(UNDERCUT),
    });
    assert.equal(created.name, "Undercut");
    assert.equal(created.isDefault, true, "the collection's first strategy is its default");
    // The rules, then the floor a strategy sent without final steps gets (#3033).
    assert.equal(created.rules?.length, 4);
    assert.match(created.rules![2], /^3\. Otherwise → /);
    assert.equal(created.rules![3], "Finally: Never below Minimum");
    // The definition is the stored tree, ids filled in — and it goes back in as it came out.
    const tree = JSON.parse(created.definition!);
    assert.equal(tree.v, 2);
    assert.equal(tree.root.type, "if");
    assert.deepEqual(tree.final.map((step: { kind: string; figure: string }) => [step.kind, step.figure]), [["not-below", "minimum"]]);

    const second = await ok<AgentPricingStrategy>(token, "POST", "/pricing-strategies", {
      name: "Estimated",
      definition: created.definition,
      make_default: true,
    });
    assert.equal(second.isDefault, true);

    const renamed = await ok<AgentPricingStrategy>(token, "PATCH", `/pricing-strategies/${encodeURIComponent("estimated")}`, {
      name: "Plain estimated",
      definition: JSON.stringify({ rules: [], otherwise: { price: { base: "estimated" } }, final: [] }),
    });
    assert.deepEqual([renamed.strategyId, renamed.name, renamed.rules], [second.strategyId, "Plain estimated", ["Estimated"]]);

    await ok(token, "PATCH", `/pricing-strategies/${created.strategyId}`, { make_default: true });
    const list = await ok<{ total: number; items: AgentPricingStrategy[] }>(token, "GET", "/pricing-strategies");
    assert.equal(list.total, 2);
    assert.deepEqual(
      list.items.map((s) => [s.name, s.isDefault ?? false]),
      [
        ["Undercut", true],
        ["Plain estimated", false],
      ]
    );
  });

  it("refuses a definition that is no strategy, a name taken, and a write on a read-only token", async () => {
    const bad = await call(token, "POST", "/pricing-strategies", {
      name: "Broken",
      definition: JSON.stringify({ rules: [], otherwise: { price: { base: "guess" } } }),
    });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error.message, /unknown figure/);
    const notJson = await call(token, "POST", "/pricing-strategies", { name: "Broken", definition: "{rules" });
    assert.equal(notJson.status, 400);
    const taken = await call(token, "POST", "/pricing-strategies", { name: "Undercut", definition: JSON.stringify(UNDERCUT) });
    assert.equal(taken.status, 400);
    assert.match(taken.body.error.message, /already exists/);
    const readOnly = await call(readOnlyToken, "POST", "/pricing-strategies", {
      name: "Sneaky",
      definition: JSON.stringify(UNDERCUT),
    });
    assert.equal(readOnly.status, 403);
  });

  it("states an open Colnect offer's market on get_offer and list_offers, and none elsewhere", async () => {
    const onColnect = await offer({ price: "3.00" });
    const elsewhere = await offer({ platform: elsewhereId });
    await recordColnectMarketRead(
      userId,
      collectionId,
      onColnect,
      read({ "101": [listing("0.90"), listing("1.40"), listing("0.05", "ME")] })
    );

    const detail = await ok<AgentOfferDetail>(token, "GET", `/offers/${onColnect}`);
    assert.equal(detail.colnect?.state, "every-stamp");
    assert.deepEqual([detail.colnect?.lowest, detail.colnect?.median], ["0.90", "1.15"]);
    assert.deepEqual([detail.colnect?.secondLowest, detail.colnect?.lowestIsOutlier], ["1.40", undefined]);
    assert.deepEqual([detail.colnect?.pricedStamps, detail.colnect?.stamps], [1, 1]);
    assert.ok(detail.colnect?.readAt);
    assert.deepEqual(detail.colnect?.items?.[0].conditions?.[0], {
      condition: "Used",
      colnectGrade: "U",
      lowest: "0.90",
      median: "1.15",
      secondLowest: "1.40",
      offers: 2,
      ownOffers: 1,
    });

    const page = await ok<{ items: AgentOfferRow[] }>(token, "GET", "/offers");
    const row = page.items.find((r) => r.offerId === onColnect);
    assert.equal(row?.colnect?.lowest, "0.90");
    assert.equal(row?.colnect?.items, undefined, "a list row carries no per-item read");
    assert.equal(page.items.find((r) => r.offerId === elsewhere)?.colnect, undefined);
    assert.equal((await ok<AgentOfferDetail>(token, "GET", `/offers/${elsewhere}`)).colnect, undefined);

    const unread = await offer();
    assert.equal((await ok<AgentOfferDetail>(token, "GET", `/offers/${unread}`)).colnect?.state, "not-read");
  });

  it("previews a strategy on preparing and live offers alike, flagging a live listing's change", async () => {
    const preparing = await offer();
    const live = await offer({ price: "9.99", state: "active" });
    const sold = await offer({ price: "9.99", state: "sold" });
    const unread = await offer();
    const estimated = await estimatedOf(preparing);
    const below = money(cents(estimated) - 100);
    for (const id of [preparing, live]) await recordColnectMarketRead(userId, collectionId, id, read({ "101": [listing(below)] }));

    const query = [preparing, live, sold, unread].map((id) => `offer_ids=${id}`).join("&");
    const preview = await ok<{ strategy: string; offers: AgentPricingPreviewRow[] }>(
      token,
      "GET",
      `/pricing/preview?${query}`
    );
    assert.equal(preview.strategy, "Undercut");
    const [p, l, s, u] = preview.offers;
    assert.deepEqual([p.status, p.price, p.liveListing, p.state], ["new", money(cents(below) - 1), undefined, "preparing"]);
    assert.deepEqual([l.status, l.price, l.current, l.liveListing, l.state], ["change", money(cents(below) - 1), "9.99", true, "active"]);
    assert.match(l.rule ?? "", /^3\. Otherwise/);
    assert.equal(s.status, "skip");
    assert.match(s.reason ?? "", /Not open any more/);
    assert.deepEqual([u.status, u.needsColnectRead], ["skip", true]);
    // A preview writes nothing.
    assert.equal((await storedOffer(live)).price.toFixed(2), "9.99");
  });

  it("applies a strategy to a live listing and marks it Needs action; a preparing offer is not flagged", async () => {
    const preparing = await offer();
    const live = await offer({ price: "9.99", state: "active" });
    const moved = await offer({ price: "9.99", state: "active" });
    const estimated = await estimatedOf(preparing);
    const below = money(cents(estimated) - 100);
    for (const id of [preparing, live, moved]) await recordColnectMarketRead(userId, collectionId, id, read({ "101": [listing(below)] }));
    const price = money(cents(below) - 1);

    const applied = await ok<{
      strategy: string;
      priced: { offerId: string; price: string }[];
      skipped: { offerId: string; reason: string }[];
      needsAction: string[];
    }>(token, "POST", "/pricing/apply", {
      strategy: "Undercut",
      // The third was previewed at another price: it is left alone rather than written unseen.
      offers: [`${preparing}=${price}`, live, `${moved}=1.23`],
    });
    assert.deepEqual(
      applied.priced.map((r) => [r.offerId, r.price]),
      [
        [preparing, price],
        [live, price],
      ]
    );
    assert.deepEqual(applied.needsAction, [live]);
    assert.deepEqual(
      applied.skipped.map((r) => r.offerId),
      [moved]
    );
    assert.match(applied.skipped[0].reason, /changed since the preview/);

    const liveRow = await storedOffer(live);
    assert.equal(liveRow.price.toFixed(2), price);
    assert.ok(liveRow.listingContentChangedAt, "the live listing is out of date");
    assert.equal((await storedOffer(preparing)).listingContentChangedAt, null);
    assert.equal((await storedOffer(moved)).price.toFixed(2), "9.99");

    // The offers list's own *Needs action* holds it, from the same flag.
    const needsAction = await listOffersPaginated(userId, collectionId, { needsAction: true });
    assert.ok(needsAction.items.some((o) => o.id === live));
    assert.ok(!needsAction.items.some((o) => o.id === preparing));
  });

  it("refuses to apply on a read-only token, and an entry that is no price", async () => {
    const preparing = await offer();
    assert.equal((await call(readOnlyToken, "POST", "/pricing/apply", { offers: [preparing] })).status, 403);
    const bad = await call(token, "POST", "/pricing/apply", { offers: [`${preparing}=cheap`] });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error.message, /holds no price/);
  });
});
