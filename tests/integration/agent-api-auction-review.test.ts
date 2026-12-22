import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollectingGoal } from "../../src/lib/collecting-goals";
import { createConditionPreset } from "../../src/lib/condition-presets";
import { createItem } from "../../src/lib/holdings/copies";
import { quickSetCatalogPrices } from "../../src/lib/stamps";
import { forgetRealizationRatios } from "../../src/lib/realization-ratio-cache";
import { ALLEGRO_PLATFORM_MODULE, PHILASEARCH_PLATFORM_MODULE } from "../../src/lib/platform-modules";
import { GET, POST } from "../../src/app/api/v1/[...path]/route";
import { auctionReviewText } from "../../src/lib/agent-api/auction-review-reads";
import type { AuctionReview, ReviewListing } from "../../src/lib/agent-api/auction-review-shape";
import type { AgentTrackedListingsResponse } from "../../src/lib/agent-api/operations/auctions";
import type { AgentAuctionExposure } from "../../src/lib/agent-api/auction-reads";
import type { AgentBidRecommendation } from "../../src/lib/agent-api/bid-reads";
import type { AgentGoalMatch } from "../../src/lib/agent-api/goal-reads";
import type { AgentAddedLot } from "../../src/lib/agent-api/operations/auction-writes";
import type { ListResponse } from "../../src/lib/agent-api/list";

// **The auction review (#3238), through the real route with a real token.**
//
// Its issue's first *Done when* is that the bundled answer agrees with what the individual
// operations answer for the same input — `find_tracked_auction_lots`, `resolve_catalog_numbers`,
// `match_goals`, `recommend_bid` and `summarize_auction_exposure` — and that the text a host without
// the view shows carries the same facts. So every comparison here asks the single operation through
// the same route the review was asked through, never a hand-computed figure. The second is that
// Watch adds the lot with the listing's lines at ceiling Fair, and that a tracked listing is not
// added twice: Watch is `add_auction_lot` with the review's `watch` arguments, sent as the view
// sends them.
//
// Everything is in EUR, the collection's base currency, so no exchange rate is ever fetched.

const ts = Date.now();

type Method = "GET" | "POST";
const HANDLERS = { GET, POST };

async function call(token: string, method: Method, path: string, body?: unknown) {
  const [pathname, search] = path.split("?");
  const request = new NextRequest(`http://localhost/api/v1${pathname}${search ? `?${search}` : ""}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, { params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, method: Method, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

const query = (pairs: [string, string][]) => pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

describe("review_auction_listings (#3238)", () => {
  beforeEach(() => forgetRealizationRatios());

  let userId: string;
  let collectionId: string;
  let token: string;
  let readToken: string;
  let mi1: string;
  let mi2: string;
  let mi3: string;
  let outside: string;

  const closes = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const allegro = (offer: string) => `https://allegro.pl/oferta/polska-znaczki-${offer}`;

  /** Three listings: two for the goal, one for nothing; and an Allegro one already tracked. */
  const listings = () => [
    `url=${allegro("18795065601")}; platform=Allegro; title=Mi 1–2 ** Definitives;; fresh; price=12.00; currency=EUR; ends_at=${closes}; image=https://a.allegroimg.com/s400/abc.jpg; seller=Philkam`,
    `url=https://www.philasearch.com/en/cat/13320_9081/lot/9081-A66-9850; platform=Philasearch; title=Lot 9850 · Mi 3 *; price=30.00; currency=EUR; premium_percent=20; ends_at=${closes}; image=https://cdn.example.test/p.jpg; seller=Köhler; sale_name=Winter auction 98; lot_number=9850`,
    `url=${allegro("18795065603")}; platform=Allegro; title=Germany Mi 100; price=5.00; currency=EUR; seller=Philkam`,
  ];
  const lines = () => [
    "listing=1; stamp=Mi 1; condition=MNH",
    "listing=1; stamp=Mi 2; condition=MNH",
    "listing=2; stamp=Mi 3; condition=MNH|MH",
    "listing=2; stamp=Mi 9; condition=MH",
    "listing=3; stamp=Mi 100; condition=MNH",
  ];

  before(async () => {
    userId = `test-user-auctionreview-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User auctionreview-${ts}`,
        email: `test-auctionreview-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-auctionreview-${ts}`, name: `Collection auctionreview-${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    const allegroId = (await prisma.platform.create({ data: { collectionId, name: "Allegro", platformCurrency: "EUR" } })).id;
    await prisma.platform.update({ where: { id: allegroId }, data: { platformModule: ALLEGRO_PLATFORM_MODULE } });
    const philasearchId = (await prisma.platform.create({ data: { collectionId, name: "Philasearch" } })).id;
    await prisma.platform.update({ where: { id: philasearchId }, data: { platformModule: PHILASEARCH_PLATFORM_MODULE } });
    const philkam = await prisma.contact.create({ data: { collectionId, name: "Philkam", seller: true, defaultCurrency: "EUR" } });
    await prisma.contact.create({
      data: { collectionId, name: "Köhler", seller: true, defaultCurrency: "EUR", buyerPremiumPercent: "20" },
    });

    const condition = async (name: string, abbreviation: string, sortOrder: number) =>
      (await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder } })).id;
    const mnh = await condition("Mint Never Hinged", "MNH", 0);
    const mh = await condition("Mint Hinged", "MH", 1);
    const used = await condition("Used", "U", 2);

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogNameId = (
      await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Polen", currency: "EUR" } })
    ).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    const area = async (name: string) =>
      (await prisma.collectionArea.create({ data: { collectionId, name, primaryCatalogNameId: catalogNameId } })).id;
    const poland = await area("Poland");
    const germany = await area("Germany");
    let issueNo = 9238;
    const issue = async (areaId: string, name: string) =>
      (await prisma.issue.create({ data: { collectionId, issueNo: issueNo++, collectionAreaId: areaId, name, year: 1950 } })).id;
    const polishIssue = await issue(poland, "Definitives");
    const germanIssue = await issue(germany, "Posthorn");
    const stamp = async (areaId: string, issueId: string, number: string) => {
      const row = await prisma.stamp.create({
        data: {
          collectionId,
          name: `Stamp ${number}`,
          issuedYear: 1950,
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      });
      await prisma.issueMember.create({ data: { issueId, stampId: row.id } });
      return row.id;
    };
    mi1 = await stamp(poland, polishIssue, "1");
    mi2 = await stamp(poland, polishIssue, "2");
    mi3 = await stamp(poland, polishIssue, "3");
    // Two stamps carrying one number: `Mi 9` names no single stamp.
    await stamp(poland, polishIssue, "9");
    await stamp(poland, polishIssue, "9");
    outside = await stamp(germany, germanIssue, "100");
    await prisma.checklist.create({
      data: {
        collectionId,
        issueId: polishIssue,
        name: "Basic",
        kind: "standard",
        stamps: { create: [mi1, mi2, mi3].map((stampId, sortOrder) => ({ stampId, sortOrder })) },
      },
    });
    for (const [stampId, amount] of [
      [mi1, 10],
      [mi2, 8],
      [mi3, 40],
      [outside, 4],
    ] as const) {
      await quickSetCatalogPrices(userId, collectionId, stampId, mnh, null, [{ catalogNameId, amount }]);
      await quickSetCatalogPrices(userId, collectionId, stampId, mh, null, [{ catalogNameId, amount: amount / 2 }]);
    }
    // Mi 2 is held used: a mint one is better. Mi 1 and Mi 3 are not held: they fill gaps.
    await createItem(userId, collectionId, { stampId: mi2, conditionId: used, inCollection: true, deliveryState: "delivered" });

    const presetId = await createConditionPreset(userId, collectionId, {
      name: "Mint first",
      tiers: [[mnh], [mh], [used]],
      goodEnoughTiers: null,
    });
    await createCollectingGoal(userId, collectionId, {
      name: "Poland 1950",
      presetId,
      checklistKinds: ["standard"],
      lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [],
    });

    // A lot the collection already follows, for listing 3's twin below.
    const sale = await prisma.auctionSale.create({
      data: { collectionId, sellerId: philkam.id, platformId: allegroId, name: "Philkam · Allegro", currency: "EUR" },
    });
    await prisma.auctionLot.create({
      data: {
        auctionSaleId: sale.id,
        auctionLotNo: 9238,
        lotNo: "18795065699",
        url: allegro("18795065699"),
        endsAt: new Date(closes),
        status: "open",
        maxBid: "15.00",
      },
    });

    token = (await createAssistantToken(userId, collectionId, { label: "review", scope: "read_write", kind: "agent" })).token;
    readToken = (await createAssistantToken(userId, collectionId, { label: "review, read", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.auctionSale.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const review = (body: { listings: string[]; lines?: string[] }, as = readToken) =>
    ok<AuctionReview>(as, "POST", "/auctions/review", body);

  it("agrees, listing by listing, with what the five operations answer for the same input", async () => {
    const answer = await review({ listings: listings(), lines: lines() });
    assert.equal(answer.listings.length, 3);
    const [first, second, third] = answer.listings;

    // find_tracked_auction_lots
    const tracked = await ok<AgentTrackedListingsResponse>(
      readToken,
      "GET",
      `/auctions/tracked?${query([["listings", answer.listings.map((listing) => listing.url.split("?")[0]).join(",")]])}`
    );
    assert.deepEqual(
      answer.listings.map((listing) => listing.trackedVerdict),
      tracked.listings.map((listing) => listing.verdict)
    );

    // resolve_catalog_numbers: a resolved line is that stamp; an ambiguous one is unresolved.
    const resolved = await ok<ListResponse<{ input: string; verdict: string; stamps: { stampId: string }[] }>>(
      readToken,
      "GET",
      `/catalog/resolve?${query([["numbers", "Mi 1"], ["numbers", "Mi 2"], ["numbers", "Mi 3"], ["numbers", "Mi 9"]])}`
    );
    const byInput = new Map(resolved.items.map((row) => [row.input, row]));
    assert.equal(first.lines[0].stampId, byInput.get("Mi 1")!.stamps[0].stampId);
    assert.equal(first.lines[1].stampId, byInput.get("Mi 2")!.stamps[0].stampId);
    assert.equal(second.lines[0].stampId, byInput.get("Mi 3")!.stamps[0].stampId);
    assert.equal(byInput.get("Mi 9")!.verdict, "ambiguous");
    assert.equal(second.lines[1].resolution, "unresolved");
    assert.match(second.lines[1].reason ?? "", /matches 2 stamps/);

    // match_goals, at the stated grade and at each grade left open.
    const goalsAt = async (stampIds: string[], condition: string) =>
      (
        await ok<ListResponse<AgentGoalMatch>>(
          readToken,
          "GET",
          `/goals/matches?${query([["stamp_ids", stampIds.join(",")], ["condition", condition]])}`
        )
      ).items;
    const mnhMatches = await goalsAt([mi1, mi2], "MNH");
    for (const [i, match] of mnhMatches.entries()) {
      assert.deepEqual(
        first.lines[i].grades[0].goals.map((goal) => [goal.goal, goal.outcome, goal.says]),
        match.goals.map((goal) => [goal.goal, goal.outcome, goal.says])
      );
    }
    assert.deepEqual(
      first.lines.map((line) => line.grades[0].goals[0].outcome),
      ["fills", "better"]
    );
    assert.deepEqual(second.lines[0].grades.map((grade) => grade.condition), ["Mint Never Hinged", "Mint Hinged"]);
    const [mi3Mh] = await goalsAt([mi3], "MH");
    assert.deepEqual(
      second.lines[0].grades[1].goals.map((goal) => goal.outcome),
      mi3Mh.goals.map((goal) => goal.outcome)
    );
    assert.deepEqual(third.lines[0].grades[0].goals, [], "a stamp in no goal is in no goal");

    // recommend_bid, for a listing at one grade — to the cent, all three figures.
    const bid = await ok<AgentBidRecommendation>(
      readToken,
      "GET",
      `/bid-recommendation?${query([["stamp_ids", `${mi1},${mi2}`], ["condition", "MNH"], ["currency", "EUR"]])}`
    );
    assert.ok(bid.fair, "the fixture prices the lot");
    assert.deepEqual(first.bid?.floor, bid.floor);
    assert.deepEqual(first.bid?.fair, bid.fair);
    assert.deepEqual(first.bid?.walkAway, bid.walkAway);
    // And with the house's premium, and a grade left open, as recommend_bid answers them.
    const housed = await ok<AgentBidRecommendation>(
      readToken,
      "GET",
      `/bid-recommendation?${query([["stamp_ids", mi3], ["possible_conditions", "MNH,MH"], ["currency", "EUR"], ["premium_percent", "20"]])}`
    );
    assert.deepEqual(second.bid?.fair, housed.fair);
    assert.deepEqual(second.bid?.high, housed.high);
    assert.equal(second.bid?.premiumPercent, 20);

    // summarize_auction_exposure
    assert.deepEqual(answer.exposure, await ok<AgentAuctionExposure>(readToken, "GET", "/auctions/exposure"));
  });

  it("sorts every listing into a tab, drops none, and states the same facts as text", async () => {
    const answer = await review({ listings: listings(), lines: lines() });
    const [first, second, third] = answer.listings;
    assert.equal(first.tab, "worth_a_look");
    assert.equal(first.fills, 1);
    assert.equal(first.better, 1);
    assert.equal(third.tab, "nothing_for_goals", "a listing nothing wants stays, under its own tab");
    assert.equal(answer.counts.all, 3);
    // A title's `;;` is its `;`; a photo from elsewhere is left out, the marketplaces' kept.
    assert.equal(first.title, "Mi 1–2 ** Definitives; fresh");
    assert.equal(first.image, "https://a.allegroimg.com/s400/abc.jpg");
    assert.equal(second.image, undefined);
    assert.equal(second.imageOffList, true);
    // A line naming no single stamp blocks Watch, and says why.
    assert.equal(second.watch, undefined);
    assert.match(second.watchBlocked ?? "", /Mi 9/);

    // The text a host without the view shows carries what the data does, listing by listing.
    const route = await call(readToken, "POST", "/auctions/review", { listings: listings(), lines: lines() });
    assert.equal(route.status, 200);
    const text = auctionReviewText(answer);
    for (const listing of answer.listings) {
      assert.ok(text.includes(listing.url), listing.url);
      assert.ok(text.includes(`${listing.price} ${listing.currency}`), listing.title);
      if (listing.bid?.fair?.bid) assert.ok(text.includes(listing.bid.fair.bid), `fair of ${listing.title}`);
    }
    assert.match(text, /\[Worth a look\] Mi 1–2/);
    assert.match(text, /\[Nothing for goals\] Germany Mi 100/);
    assert.match(text, /Fills gap in Poland 1950/);
    assert.match(text, /Better in Poland 1950/);
    assert.match(text, /in no goal/);
    assert.match(text, new RegExp(`${answer.exposure.committedTotal} EUR committed`));
  });

  it("refuses what the agent spelt wrongly, whole, in one turn", async () => {
    const bad = await call(readToken, "POST", "/auctions/review", {
      listings: ["url=https://allegro.pl/oferta/x-1; platform=Ebay; title=X; price=1.00"],
    });
    assert.equal(bad.status, 400);
    assert.match(JSON.stringify(bad.body), /platform/);
    const noListing = await call(readToken, "POST", "/auctions/review", {
      listings: listings(),
      lines: ["listing=4; stamp=Mi 1; condition=MNH"],
    });
    assert.equal(noListing.status, 400);
    const guessed = await call(readToken, "POST", "/auctions/review", {
      listings: listings(),
      lines: ["listing=1; stamp=Mi 1"],
    });
    assert.equal(guessed.status, 400, "a line with no grade is refused, never guessed");
  });

  it("Watch adds the lot with the listing's lines at ceiling Fair, and a tracked listing is not added twice", async () => {
    const before = await review({ listings: listings(), lines: lines() });
    const first: ReviewListing = before.listings[0];
    assert.ok(first.watch, "an untracked listing whose lines all resolve can be watched");
    assert.equal(first.watch.ceiling, first.bid?.fair?.allIn);

    const added = await ok<AgentAddedLot>(token, "POST", "/auctions/lots", { ...first.watch });
    assert.equal(added.lot.ceiling, first.bid?.fair?.allIn);
    const stored = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: added.lot.lotId },
      select: { url: true, lines: { select: { stampId: true, quantity: true } }, myBid: true },
    });
    assert.equal(stored.url, first.url);
    assert.deepEqual(stored.lines.map((line) => line.stampId).sort(), [mi1, mi2].sort());
    assert.equal(stored.myBid, null, "nothing bids");

    const after = await review({ listings: listings(), lines: lines() });
    const again = after.listings[0];
    assert.equal(again.tab, "watching");
    assert.equal(again.trackedVerdict, "tracked");
    assert.equal(again.tracked?.lotId, added.lot.lotId);
    assert.equal(again.watch, undefined);

    // The refusal behind it stands: the same arguments a second time make no second lot.
    const count = await prisma.auctionLot.count({ where: { auctionSale: { collectionId } } });
    const twice = await call(token, "POST", "/auctions/lots", { ...first.watch });
    assert.equal(twice.status, 400);
    assert.match(JSON.stringify(twice.body), /already tracked/);
    assert.equal(await prisma.auctionLot.count({ where: { auctionSale: { collectionId } } }), count);
  });

  it("shows a listing already followed with its lot and how it stands", async () => {
    const answer = await review({
      listings: [`url=${allegro("18795065699")}; platform=Allegro; title=Mi 1 **; price=9.00; currency=EUR; seller=Philkam`],
      lines: ["listing=1; stamp=Mi 1; condition=MNH"],
    });
    const [listing] = answer.listings;
    assert.equal(listing.tab, "watching");
    assert.equal(listing.tracked?.outcome, "pending");
    assert.equal(listing.tracked?.ceiling, "15.00");
    assert.equal(listing.watch, undefined);
    assert.match(listing.watchBlocked ?? "", /Already tracked/);
  });
});
