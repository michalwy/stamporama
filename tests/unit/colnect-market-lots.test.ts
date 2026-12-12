import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectMarketHeadline,
  colnectMarketHeadlineTotal,
  colnectMarketTargets,
  colnectMarketView,
  lotIsOffer,
  marketWholeOffer,
  parseColnectMarketReadInput,
  storeColnectMarketRead,
  withMarketVerdict,
  type MarketItemTarget,
  type OfferColnectMarket,
  type StoredColnectMarketRead,
  type StoredMarketLot,
  type StoredMarketOffer,
} from "../../src/lib/colnect-market-rules";
import { colnectPricingFacts } from "../../src/lib/pricing-facts";

// Lots that are the whole offer (#3087): a Colnect lot whose items are exactly the offer's counts as
// one more listing of the offer — in its lowest, 2nd lowest and median — beside the sum of singles.

const MNH = "1";
const USED = "4";

const target = (colnectId: string, grades: string[] = [MNH], copies?: number): MarketItemTarget => ({
  colnectId,
  label: `Mi ${colnectId}`,
  grades,
  ...(copies === undefined ? {} : { copies }),
});
const SET = [target("135871"), target("135872"), target("135873")];

const single = (amount: string, over: Partial<StoredMarketOffer> = {}): StoredMarketOffer => ({
  grade: MNH,
  gradeLabel: "MNH",
  amount,
  converted: false,
  original: null,
  note: null,
  own: false,
  saleCode: `s-${amount}-${Math.random()}`,
  ...over,
});

const lot = (amount: string, ids: string[] = ["135871", "135872", "135873"], over: Partial<StoredMarketLot> = {}): StoredMarketLot => ({
  saleCode: `lot-${amount}`,
  amount,
  converted: false,
  original: null,
  note: null,
  own: false,
  items: ids.map((colnectId) => ({ colnectId, grade: MNH })),
  ...over,
});

function stored(singles: Record<string, StoredMarketOffer[]>, lots: StoredMarketLot[] = []): StoredColnectMarketRead {
  return {
    v: 1,
    currency: "EUR",
    items: Object.entries(singles).map(([colnectId, offers]) => ({ colnectId, offers, lots: lots.length, unreadable: 0, truncated: false })),
    lots,
    lotsUnchecked: 0,
  };
}

const names = new Map([[MNH, ["MNH"]]]);

// The approved mockup's example: singles 3.40 lowest (1.00 + 1.10 + 1.30) and 3.85 median.
const singles = {
  "135871": [single("1.00"), single("1.20"), single("1.30")],
  "135872": [single("1.10"), single("1.25"), single("1.40")],
  "135873": [single("1.30"), single("1.40"), single("1.50")],
};

describe("which offer a lot can be (#3087)", () => {
  it("is an offer of several stamps, one copy each, each in one grade", () => {
    assert.deepEqual(marketWholeOffer(SET), { grades: [MNH, MNH, MNH] });
    assert.equal(marketWholeOffer([target("1")]), null);
    assert.equal(marketWholeOffer([target("1"), target("2", [MNH, USED])]), null);
    assert.equal(marketWholeOffer([target("1", [MNH], 2), target("2", [MNH], 1)]), null);
  });

  it("counts the copies of the rows an item stands for", () => {
    const targets = colnectMarketTargets([
      { colnectItemId: "1", colnectGrade: MNH, catalogItemVariant: null, catalogNumbers: ["Mi 1"], label: "1", copyCount: 1 },
      { colnectItemId: "1", colnectGrade: MNH, catalogItemVariant: null, catalogNumbers: ["Mi 1"], label: "1", copyCount: 1 },
      { colnectItemId: "2", colnectGrade: MNH, catalogItemVariant: null, catalogNumbers: ["Mi 2"], label: "2", copyCount: 1 },
    ]);
    assert.deepEqual(targets.map((t) => t.copies), [2, 1]);
    assert.equal(marketWholeOffer(targets), null);
  });

  it("matches a lot of exactly the offer's items, each once, each in the offer's grade", () => {
    assert.equal(lotIsOffer(lot("2.97"), SET), true);
    assert.equal(lotIsOffer(lot("2.97", ["135873", "135871", "135872"]), SET), true);
    assert.equal(lotIsOffer(lot("2.97", ["135871", "135872"]), SET), false);
    assert.equal(lotIsOffer(lot("2.97", ["135871", "135871", "135872"]), SET), false);
    assert.equal(lotIsOffer(lot("2.97", ["135871", "135872", "999"]), SET), false);
    const used = lot("2.97");
    used.items[1] = { colnectId: "135872", grade: USED };
    assert.equal(lotIsOffer(used, SET), false);
  });
});

describe("the read keeps the lots the Assistant opened (#3087)", () => {
  const raw = {
    signedInAs: "me",
    items: [{ colnectId: "135871", offers: [], lots: 1, unreadable: 0, truncated: false }],
    lots: [
      {
        saleCode: "hMQKvF",
        amount: "12.70",
        currency: "PLN",
        originalPrice: null,
        seller: "numfilex2016",
        note: null,
        items: [{ colnectId: "135871", grade: "1" }, { colnectId: "135872", grade: "1" }],
      },
      { saleCode: "mine", amount: "5.00", currency: "EUR", originalPrice: null, seller: "Me", note: null, items: [{ colnectId: "135871", grade: "1" }] },
    ],
    lotsUnchecked: 2,
  };

  it("parses them, converts them to the offer's currency and marks the collector's own", () => {
    const input = parseColnectMarketReadInput(raw);
    assert.ok(input);
    const out = storeColnectMarketRead(input, { currency: "EUR", rateTo: (c) => (c === "PLN" ? 0.25 : null), ownSaleCodes: new Set() });
    assert.ok(out.ok);
    assert.deepEqual(out.read.lots, [
      { saleCode: "hMQKvF", amount: "3.18", converted: true, original: "12.70 PLN", note: null, own: false, items: raw.lots[0].items },
      { saleCode: "mine", amount: "5.00", converted: false, original: null, note: null, own: true, items: raw.lots[1].items },
    ]);
    assert.equal(out.read.lotsUnchecked, 2);
  });

  it("reads a read without lots as before, and refuses a lot item that is not a Colnect id", () => {
    const old = { signedInAs: raw.signedInAs, items: raw.items };
    assert.equal(parseColnectMarketReadInput(old)?.lots, undefined);
    const bad = { ...raw, lots: [{ ...raw.lots[0], items: [{ colnectId: "../x", grade: "1" }] }] };
    assert.equal(parseColnectMarketReadInput(bad), null);
  });
});

describe("a lot that is the offer counts like any other listing (#3087)", () => {
  it("takes part in lowest, 2nd lowest and median — the approved example", () => {
    const view = colnectMarketView(stored(singles, [lot("2.97")]), SET, names);
    assert.deepEqual(
      view.wholeOffer.map((w) => [w.kind, w.amount]),
      [["lot", "2.97"]]
    );
    const total = colnectMarketHeadlineTotal(colnectMarketHeadline(view), view.wholeOffer);
    assert.deepEqual(total, { lowest: "2.97", median: "3.41", secondLowest: "3.40", priced: 3, of: 3, wholeOffer: 1 });
  });

  it("changes nothing when the lot is dearer than the singles but the median", () => {
    const view = colnectMarketView(stored(singles, [lot("9.00")]), SET, names);
    const total = colnectMarketHeadlineTotal(colnectMarketHeadline(view), view.wholeOffer);
    assert.equal(total?.lowest, "3.40");
    assert.equal(total?.secondLowest, "3.85");
    assert.equal(total?.median, "6.43");
  });

  it("leaves out a lot that is not the offer, the collector's own lot, and a lot of a one-stamp offer", () => {
    const other = lot("1.00", ["135871", "135872"]);
    const own = lot("1.50", undefined, { own: true });
    const view = colnectMarketView(stored(singles, [other, own]), SET, names);
    assert.deepEqual(view.wholeOffer, []);
    assert.equal(colnectMarketHeadlineTotal(colnectMarketHeadline(view), view.wholeOffer)?.lowest, "3.40");
    const one = colnectMarketView(stored({ "135871": singles["135871"] }, [lot("0.50", ["135871"])]), [target("135871")], names);
    assert.deepEqual(one.wholeOffer, []);
  });

  it("prices the whole offer from the lots alone where the singles do not cover every stamp", () => {
    const view = colnectMarketView(stored({ ...singles, "135873": [] }, [lot("2.97"), lot("3.50")]), SET, names);
    const total = colnectMarketHeadlineTotal(colnectMarketHeadline(view), view.wholeOffer);
    assert.deepEqual(total, { lowest: "2.97", median: "3.24", secondLowest: "3.50", priced: 3, of: 3, wholeOffer: 2 });
  });

  it("does not count a matched lot among the lots left out of each stamp", () => {
    const view = colnectMarketView(stored(singles, [lot("2.97"), lot("1.00", ["135871", "135872"])]), SET, names);
    assert.deepEqual(view.items.map((i) => i.lots), [1, 1, 1]);
  });
});

describe("a listing the collector names the whole set (#3087)", () => {
  const setListing = single("1.10", { saleCode: "whole", note: "Set of 3 stamps Mi:PL 1338A-40A" });
  const read = stored({ ...singles, "135871": [setListing, ...singles["135871"]] });

  it("is accepted as a verdict, leaves the stamp's figures and counts for the offer", () => {
    const marked = withMarketVerdict(read, "whole", "set");
    assert.ok(marked);
    const view = colnectMarketView(marked, SET, names);
    const rows = colnectMarketHeadline(view);
    assert.equal(rows[0].rows[0].lowest, "1.00");
    assert.deepEqual(
      view.wholeOffer.map((w) => [w.kind, w.saleCode, w.amount]),
      [["listing", "whole", "1.10"]]
    );
    assert.equal(colnectMarketHeadlineTotal(rows, view.wholeOffer)?.lowest, "1.10");
  });

  it("is no stamp's price, and no offer's either, once the offer is no longer a set", () => {
    const marked = withMarketVerdict(read, "whole", "set")!;
    const view = colnectMarketView(marked, [target("135871")], names);
    assert.deepEqual(view.wholeOffer, []);
    assert.equal(colnectMarketHeadline(view)[0].rows[0].lowest, "1.00");
  });
});

describe("the strategy's Colnect figures with a lot that is the offer (#3087)", () => {
  const market = (read: StoredColnectMarketRead): OfferColnectMarket => ({
    targets: SET,
    gap: null,
    view: colnectMarketView(read, SET, names),
    readAt: new Date("2026-12-12T17:00:00Z"),
    step: "0.01",
    currency: "EUR",
  });

  it("gives the combined lowest, 2nd lowest and median", () => {
    const facts = colnectPricingFacts(market(stored(singles, [lot("2.97")])), []);
    assert.equal(facts.state, "every-stamp");
    assert.deepEqual([facts.lowest, facts.secondLowest, facts.median], ["2.97", "3.40", "3.41"]);
    assert.deepEqual(facts.coverage, { priced: 3, of: 3 });
  });

  it("is not 'no offers' when no stamp is on sale alone but the whole set is", () => {
    const facts = colnectPricingFacts(market(stored({ "135871": [], "135872": [], "135873": [] }, [lot("2.97")])), []);
    assert.equal(facts.state, "every-stamp");
    assert.equal(facts.lowest, "2.97");
  });
});
