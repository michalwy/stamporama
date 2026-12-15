import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_REVIEW_LINES,
  auctionReviewText,
  goalGains,
  listingPhoto,
  parseListingSpec,
  parseReviewLines,
  pricePosition,
  reviewTab,
  splitPairs,
  tabCounts,
  watchCeiling,
} from "../../src/lib/agent-api/auction-review-reads";
import {
  AUCTION_PHOTO_ORIGINS,
  AUCTION_REVIEW_VIEW,
  REVIEW_AUCTION_LISTINGS_TOOL,
  isAuctionPhoto,
  lineGoalReadings,
  type AuctionReview,
  type ReviewBid,
  type ReviewLine,
  type ReviewListing,
} from "../../src/lib/agent-api/auction-review-shape";
import { isApiError } from "../../src/lib/agent-api/errors";
import { VIEW_DECLARATIONS, viewUri } from "../../src/lib/agent-api/views";
import { buildViewHtml, externalReferences } from "../../scripts/mcp-views/build";
import {
  INLINE_LISTINGS,
  closesIn,
  goalChips,
  headlineChip,
  inlineListings,
  reviewOf,
  scalePositions,
  watched,
} from "../../mcp-views/auction-review/model";

// **The auction review (#3238), everything that needs no database**: how a listing and its lines are
// spelt, where a price stands, which tab a listing goes in, the text a host without the view shows,
// the view's sandbox (exactly the marketplaces' image hosts), and what the view decides before it
// draws. That the bundled answer agrees with the five single operations is
// `tests/integration/agent-api-auction-review.test.ts`.

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an API refusal, got ${String(error)}`);
    return error.message;
  }
  assert.fail("expected a refusal");
}

const bid = (floor: string, fair: string, walkAway: string): ReviewBid => ({
  currency: "PLN",
  floor: { allIn: floor, bid: floor },
  fair: { allIn: fair, bid: fair },
  walkAway: { allIn: walkAway, bid: walkAway },
  unanchoredLines: 0,
  unconvertibleLines: 0,
});

const line = (overrides: Partial<ReviewLine> = {}): ReviewLine => ({
  written: "Fi 1025",
  resolution: "resolved",
  stampId: "s1",
  catalogNumber: "Fi 1025",
  condition: "MNH",
  quantity: 1,
  grades: [{ condition: "MNH", goals: [{ goal: "Poland", outcome: "fills", says: "missing from the collection" }] }],
  ...overrides,
});

const listing = (overrides: Partial<ReviewListing> = {}): ReviewListing => ({
  index: 1,
  url: "https://allegro.pl/oferta/fi-1025-18795065609",
  platform: "Allegro",
  title: "Fi 1025 **",
  price: "24.00",
  currency: "PLN",
  tab: "worth_a_look",
  pricePosition: "below_fair",
  trackedVerdict: "not_tracked",
  lines: [line()],
  fills: 1,
  better: 0,
  bid: bid("18.00", "32.00", "41.00"),
  watch: { platform: "Allegro", url: "https://allegro.pl/oferta/fi-1025-18795065609", title: "Fi 1025 **" },
  ...overrides,
});

describe("a listing as the agent spells it", () => {
  it("reads name=value pairs, a ;; as a ; inside a value, and = inside an address", () => {
    const spec = parseListingSpec(
      "url=https://allegro.pl/oferta/x-123?bi_s=a=b; platform=Allegro; title=Fi 1;; 2 **; price=12.5; currency=pln; premium_percent=21; ends_at=2026-12-16T20:00:00+01:00; image=https://a.allegroimg.com/s400/x.jpg; seller=Filatelista; lot_number=7",
      1
    );
    assert.equal(spec.url, "https://allegro.pl/oferta/x-123?bi_s=a=b");
    assert.equal(spec.title, "Fi 1; 2 **");
    assert.equal(spec.price, "12.50");
    assert.equal(spec.currency, "PLN");
    assert.equal(spec.premiumPercent, "21.00");
    assert.equal(spec.endsAt?.toISOString(), "2026-12-16T19:00:00.000Z");
    assert.equal(spec.seller, "Filatelista");
    assert.equal(spec.lotNumber, "7");
    assert.deepEqual(splitPairs("a=1;;2; b=3"), { ok: true, pairs: [["a", "1;2"], ["b", "3"]] });
  });

  it("refuses a listing missing what every review needs, an unknown field, or an amount it cannot read", () => {
    assert.match(refusal(() => parseListingSpec("url=x; platform=Allegro; title=T", 2)), /Listing 2.*no price/);
    assert.match(refusal(() => parseListingSpec("url=x; platform=A; title=T; price=1; colour=red", 1)), /"colour" is not a listing field/);
    assert.match(refusal(() => parseListingSpec("url=x; platform=A; title=T; price=12,50", 1)), /not an amount/);
    assert.match(refusal(() => parseListingSpec("url=x; platform=A; title=T; price=1; ends_at=tomorrow", 1)), /not an instant/);
    assert.match(refusal(() => parseListingSpec("url=x; url=y; platform=A; title=T; price=1", 1)), /twice/);
  });

  it("reads a line as add_auction_lot's own, with the listing it belongs to", () => {
    const [first, second] = parseReviewLines(
      ["listing=2; stamp=Mi 309; condition=MNH|MH; quantity=2", "stamp=Fi 1; listing=1; condition=unknown"],
      2
    );
    assert.equal(first.listing, 2);
    assert.equal(first.line.stamp, "Mi 309");
    assert.deepEqual(first.line.condition, { kind: "oneOf", values: ["MNH", "MH"] });
    assert.equal(first.line.quantity, 2);
    assert.equal(second.listing, 1);
    assert.deepEqual(second.line.condition, { kind: "unknown" });
  });

  it("refuses a line with no listing, a listing out of range, no grade, or too many lines", () => {
    assert.match(refusal(() => parseReviewLines(["stamp=Mi 1; condition=MNH"], 1)), /names no listing/);
    assert.match(refusal(() => parseReviewLines(["listing=3; stamp=Mi 1; condition=MNH"], 2)), /send 1 to 2/);
    assert.match(refusal(() => parseReviewLines(["listing=1; stamp=Mi 1"], 1)), /no condition/);
    assert.match(
      refusal(() => parseReviewLines(Array.from({ length: MAX_REVIEW_LINES + 1 }, () => "listing=1; stamp=Mi 1; condition=MNH"), 1)),
      /at most/
    );
  });
});

describe("the photo hosts (#3238)", () => {
  it("are exactly the marketplaces' image hosts, and the view's sandbox is opened to those only", () => {
    assert.deepEqual([...AUCTION_PHOTO_ORIGINS], ["https://a.allegroimg.com", "https://www.philasearch.com"]);
    const declaration = VIEW_DECLARATIONS.find((entry) => entry.name === AUCTION_REVIEW_VIEW);
    assert.ok(declaration, "the auction review is declared");
    assert.deepEqual(declaration.sandbox, { csp: { resourceDomains: [...AUCTION_PHOTO_ORIGINS] } });
  });

  it("passes a photo on only from those hosts, over https", () => {
    assert.equal(isAuctionPhoto("https://a.allegroimg.com/original/abc"), true);
    assert.equal(isAuctionPhoto("https://www.philasearch.com/images/lot.jpg"), true);
    assert.equal(isAuctionPhoto("http://a.allegroimg.com/original/abc"), false);
    assert.equal(isAuctionPhoto("https://a.allegroimg.com.evil.test/x.jpg"), false);
    assert.equal(isAuctionPhoto("https://cdn.example.test/x.jpg"), false);
    assert.equal(isAuctionPhoto("not an address"), false);
    assert.deepEqual(listingPhoto("https://a.allegroimg.com/s400/x.jpg"), { image: "https://a.allegroimg.com/s400/x.jpg" });
    assert.deepEqual(listingPhoto("https://cdn.example.test/x.jpg"), { imageOffList: true });
    assert.deepEqual(listingPhoto(null), {});
  });
});

describe("where a price stands, and which tab a listing goes in", () => {
  it("compares today's price with the three hammer figures", () => {
    const figures = bid("18.00", "32.00", "41.00");
    assert.equal(pricePosition("17.99", figures), "below_floor");
    assert.equal(pricePosition("18.00", figures), "below_fair");
    assert.equal(pricePosition("32.00", figures), "below_fair");
    assert.equal(pricePosition("32.01", figures), "above_fair");
    assert.equal(pricePosition("41.00", figures), "above_fair");
    assert.equal(pricePosition("41.01", figures), "over_walk_away");
    assert.equal(pricePosition("1.00", undefined), "unpriced");
    // A level the fees consume has no hammer price that fits: any price passes it.
    const consumed: ReviewBid = { ...figures, walkAway: { allIn: "41.00" } };
    assert.equal(pricePosition("1.00", consumed), "over_walk_away");
  });

  it("puts a listing in exactly one tab: watching, then nothing for goals, then over walk-away", () => {
    assert.equal(reviewTab(true, { fills: 2, better: 0 }, "below_fair"), "watching");
    assert.equal(reviewTab(false, { fills: 0, better: 0 }, "below_floor"), "nothing_for_goals");
    assert.equal(reviewTab(false, { fills: 0, better: 1 }, "over_walk_away"), "over_walk_away");
    assert.equal(reviewTab(false, { fills: 1, better: 0 }, "unpriced"), "worth_a_look");
    assert.deepEqual(tabCounts([{ tab: "watching" }, { tab: "worth_a_look" }, { tab: "worth_a_look" }]), {
      worth_a_look: 2,
      watching: 1,
      over_walk_away: 0,
      nothing_for_goals: 0,
      all: 3,
    });
  });

  it("counts a line that fills a gap at some open grade once, and a better one only when it fills none", () => {
    const open = line({
      grades: [
        { condition: "MNH", goals: [{ goal: "Poland", outcome: "better", says: "" }] },
        { condition: "MH", goals: [{ goal: "Poland", outcome: "fills", says: "" }] },
      ],
    });
    const same = line({ grades: [{ condition: "MNH", goals: [{ goal: "Poland", outcome: "same", says: "" }] }] });
    assert.deepEqual(goalGains([open, line(), same]), { fills: 2, better: 0 });
    assert.deepEqual(goalGains([line({ grades: [{ condition: "MNH", goals: [{ goal: "P", outcome: "better", says: "" }] }] })]), {
      fills: 0,
      better: 1,
    });
  });

  it("sets Watch's ceiling at Fair, all-in, and says so beside it", () => {
    const figures: ReviewBid = { ...bid("18.00", "32.00", "41.00"), fair: { allIn: "38.72", bid: "32.00" } };
    const ceiling = watchCeiling(figures);
    assert.equal(ceiling.ceiling, "38.72");
    assert.match(ceiling.ceiling_note ?? "", /Fair .* all-in 38\.72 PLN/);
    assert.deepEqual(watchCeiling(undefined), {});
  });
});

describe("the text a host without the view shows", () => {
  const review: AuctionReview = {
    listings: [
      listing(),
      listing({
        index: 2,
        title: "Germany 100",
        tab: "nothing_for_goals",
        fills: 0,
        lines: [line({ written: "Mi 100", catalogNumber: "Mi 100", grades: [{ condition: "MNH", goals: [] }] })],
        watch: undefined,
        watchBlocked: "Already tracked as lot 12: no second lot is made.",
      }),
      listing({
        index: 3,
        title: "Mi 9 *",
        lines: [line({ written: "Mi 9", catalogNumber: undefined, stampId: undefined, resolution: "unresolved", reason: "\"Mi 9\" matches 2 stamps.", grades: [] })],
        tracked: { lotId: "lot1", lotNumber: 12, outcome: "pending", standing: "leading", ceiling: "45.00", currency: "PLN" },
        tab: "watching",
      }),
    ],
    counts: { worth_a_look: 1, watching: 1, over_walk_away: 0, nothing_for_goals: 1, all: 3 },
    exposure: {
      currency: "PLN",
      committedTotal: "1240.00",
      ceilingTotal: "1500.00",
      countedLots: 6,
      uncappedLots: 0,
      outpricedLots: 0,
      unconvertibleLots: 0,
    },
  };
  const text = auctionReviewText(review);

  it("opens with the counts and the open bids", () => {
    assert.match(text, /^Auction review of 3 listings: 1 worth a look, 1 watching, 0 over walk-away, 1 nothing for goals\./);
    assert.match(text, /Open bids: 1240\.00 PLN committed, 1500\.00 PLN at ceiling, over 6 lots\./);
  });

  it("states each listing's tab, price, figures, lines and what Watch would do", () => {
    assert.match(text, /1\. \[Worth a look\] Fi 1025 \*\* — Allegro — https:\/\/allegro\.pl/);
    assert.match(text, /Price 24\.00 PLN: Below fair\. Floor \/ Fair \/ Walk-away: 18\.00 \/ 32\.00 \/ 41\.00 PLN hammer\./);
    assert.match(text, /- Fi 1025 MNH: Fills gap in Poland/);
    assert.match(text, /Watch: add_auction_lot, ceiling none\./);
    assert.match(text, /- Mi 100 MNH: in no goal/);
    assert.match(text, /Cannot be watched: Already tracked as lot 12: no second lot is made\.$/m);
    assert.match(text, /- Mi 9 MNH: "Mi 9" matches 2 stamps\./);
    assert.match(text, /The figures leave out 1 line naming no single stamp\./);
    assert.match(text, /Tracked as lot 12 \(pending, leading, ceiling 45\.00 PLN\)/);
  });

  it("folds goal answers that agree across open grades into one", () => {
    const open = line({
      condition: "MNH or MH",
      grades: [
        { condition: "MNH", goals: [{ goal: "Poland", outcome: "fills", says: "missing" }] },
        { condition: "MH", goals: [{ goal: "Poland", outcome: "fills", says: "missing" }] },
      ],
    });
    assert.deepEqual(lineGoalReadings(open), [{ goal: "Poland", outcome: "fills", says: "missing", grades: null }]);
    const split = line({
      grades: [
        { condition: "MNH", goals: [{ goal: "Poland", outcome: "better", says: "" }] },
        { condition: "MH", goals: [{ goal: "Poland", outcome: "same", says: "" }] },
      ],
    });
    assert.deepEqual(
      goalChips(split).map((chip) => chip.label),
      ["MNH: Better", "MH: Same tier"]
    );
    assert.deepEqual(goalChips(open).map((chip) => chip.label), ["Fills gap"]);
    assert.deepEqual(goalChips(line({ grades: [{ condition: "MNH", goals: [] }] })).map((chip) => chip.label), ["In no goal"]);
  });
});

describe("what the view decides before it draws", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");

  it("shows at most three listings worth a look inline, the soonest closing first", () => {
    const listings = [
      listing({ index: 1, endsAt: "2026-12-18T12:00:00Z" }),
      listing({ index: 2, tab: "nothing_for_goals" }),
      listing({ index: 3, endsAt: "2026-12-15T17:00:00Z" }),
      listing({ index: 4 }),
      listing({ index: 5, endsAt: "2026-12-16T12:00:00Z" }),
    ];
    assert.equal(INLINE_LISTINGS, 3);
    assert.deepEqual(inlineListings(listings).map((entry) => entry.index), [3, 5, 1]);
  });

  it("says when a listing closes", () => {
    assert.equal(closesIn("2026-12-15T17:00:00Z", now), "closes in 5 h");
    assert.equal(closesIn("2026-12-15T12:40:00Z", now), "closes in 40 min");
    assert.equal(closesIn("2026-12-17T12:00:00Z", now), "closes in 2 days");
    assert.equal(closesIn("2026-12-15T11:00:00Z", now), "closed");
    assert.equal(closesIn(undefined, now), null);
  });

  it("places the figures and today's price on one scale", () => {
    const at = scalePositions("24.00", bid("18.00", "32.00", "40.00"))!;
    assert.equal(at.walkAway, 80);
    assert.equal(at.fair, 64);
    assert.equal(at.now, 48);
    assert.ok(Math.abs(scalePositions("999.00", bid("18.00", "32.00", "40.00"))!.now - 100 / 1.05) < 1e-9);
    assert.equal(scalePositions("1.00", undefined), null);
  });

  it("leads a card with what the listing does for the goals", () => {
    assert.equal(headlineChip(listing({ fills: 2 }))?.label, "Fills gap ×2");
    assert.equal(headlineChip(listing({ fills: 0, better: 1 }))?.label, "Better");
    assert.equal(headlineChip(listing({ fills: 0, better: 0 })), null);
  });

  it("moves a watched listing to Watching with its new lot, and offers Watch no more", () => {
    const after = watched(listing({ watch: { platform: "Allegro", url: "u", title: "t", ceiling: "32.00" } }), {
      lotId: "lot9",
      lotNumber: 9,
      ceiling: "32.00",
    });
    assert.equal(after.tab, "watching");
    assert.equal(after.watch, undefined);
    assert.deepEqual(after.tracked, { lotId: "lot9", lotNumber: 9, outcome: "pending", currency: "PLN", ceiling: "32.00" });
  });

  it("reads a review out of a tool answer, and nothing else as one", () => {
    assert.equal(reviewOf({ listings: [], counts: {}, exposure: {} })?.listings.length, 0);
    assert.equal(reviewOf({ items: [] }), null);
  });
});

describe("the built auction review view", () => {
  let html: string;
  const directory = path.join(fileURLToPath(new URL("../..", import.meta.url)), "mcp-views", AUCTION_REVIEW_VIEW);

  before(async () => {
    html = await buildViewHtml(directory);
  });

  it("is one document that loads nothing from outside, and calls add_auction_lot only on Watch", () => {
    assert.match(html, /^<!doctype html>/i);
    assert.deepEqual(externalReferences(html), []);
    assert.ok(html.includes("add_auction_lot"), "Watch calls add_auction_lot");
    assert.ok(html.includes("Open full review"));
    assert.match(html, /Watch (·|\\xB7|\\u00B7) ceiling/i);
    // No other write is named in the bundle.
    for (const write of ["set_auction_lot_ceiling", "update_auction_lot", "record_auction_lot_outcome"]) {
      assert.ok(!html.includes(write), write);
    }
  });

  it("is the view the review tool opens", () => {
    assert.equal(viewUri(AUCTION_REVIEW_VIEW), "ui://stamporama/auction-review");
    assert.equal(REVIEW_AUCTION_LISTINGS_TOOL, "review_auction_listings");
  });
});
