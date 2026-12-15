import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { lotCouldBeOffer } from "../../core/colnect-market-handoff";
import {
  COLNECT_MARKET_INTERVAL_JITTER_MS,
  COLNECT_MARKET_INTERVAL_MS,
  colnectMarketPath,
  colnectMarketPauseMs,
  ColnectMarketPageError,
  isColnectChallengePage,
  colnectSalePath,
  readColnectMarketPage,
  readColnectSalePage,
} from "./market";

// Reading Colnect's market list for one item (#2454), against markup copied from the live page on
// 2026-11-05 (item 60512) — trimmed, the structure and the attributes kept as served.

function entry({
  code,
  grade = "4",
  label = "U - Used",
  price = "0.01",
  seller = "Aleksagor",
  note = "",
  orig = null as string | null,
  featured = false,
}: {
  code: string;
  grade?: string;
  label?: string;
  price?: string;
  seller?: string;
  note?: string;
  orig?: string | null;
  featured?: boolean;
}): string {
  const tip = orig
    ? `<span data-tip-title="Estimated price conversion" data-tip-text="&lt;div&gt;Original price: ${orig}&lt;/div&gt;" data-orig-val="0.01" data-orig-cur="29" class="_tip ">`
    : `<span class="_tip">`;
  return `<div class="_sl-entry${featured ? " _sl-sale-f" : ""}">
    <div class="_sl-entry-container">
      <a class="_sl-pic-container" href="/en/market/sale/${code}"><img class="_sl-pic" alt="Knight"></a>
      <div class="_sl-description">
        <div class="_sl-titles"><a class="_sl-title" href="/en/market/sale/${code}">Portugal: Knight on horseback, 1953</a></div>
        <div class="_sl-info">
          <div class="_sl-condition _sl-c-entry"><a href="/en/help/collecting/item_condition_stamps">Item Condition</a>:
            <span class="_tip _t-cond" data-tip="condition_20_${grade}">${label}</span>
            <span class="hidden tip_condition_20_${grade} _tip-text">Used stamp that has traveled through the post.</span>
          </div>
          <div class="_sl-subtitle _sl-c-entry">${note}</div>
          <div class="_sl-price _sl-price-big">${tip}<span data-val="8" class="_sl-price-currency " itemprop="priceCurrency" content="EUR">€</span>&nbsp;<span data-val="${price}" class="_sl-price-val " itemprop="price" content="${price}">${price}</span></span></div>
          <div class="_sl-c-entry _sl-private-note"></div>
          <div class="_sl-c-entry">Sale ends in <span class="_tip"><span class="_uftl-d"><span>6</span>d</span></span></div>
        </div>
      </div>
    </div>
    <div class="_sl-seller-details _sl-seller-list"><strong class="centered">Sold by</strong>
      <span><a class="_sl-avatar-link" href="/en/collectors/collector/${seller}"><span>${seller}</span></a></span>
      <div class="_sl-seller-info"><div class="_sl-c-entry"><a href="/en/collectors/ratings/collector/${seller}">Seller rating</a></div></div>
    </div>
  </div>`;
}

const LOT = `<div class="_sl-entry"><div class="_sl-entry-container"><div class="_sl-description">
  <div class="_sl-titles"><a class="_sl-title" href="/en/market/sale/TM4z7">7 stamps, including: Portugal: Knight</a></div>
  <div class="_sl-info"><div class="_sl-c-entry possibly-clip clipped">
    <span class="_sl-title-prefix">Items in this listing:</span>
    <span class="_sl-title-prefix">Stamp: Knight, <span class="_tip _t-cond" data-tip="condition_20_4">U - Used</span></span>
    <span class="_sl-title-prefix">Stamp: Knight, <span class="_tip _t-cond" data-tip="condition_20_4">U - Used</span></span>
  </div>
  <div class="_sl-condition _sl-c-entry"><a href="/en/help/collecting/item_condition_stamps">Items Condition</a>: <span class="_tip _t-cond" data-tip="condition_20_4">U - Used</span></div>
  <div class="_sl-price _sl-price-big"><span><span class="_sl-price-currency" content="EUR">€</span> <span class="_sl-price-val" content="0.51">0.51</span></span></div>
  </div></div></div>
  <div class="_sl-seller-details"><a href="/en/collectors/collector/Darrin">Darrin</a></div></div>`;

function page(body: string, { signedIn = "michalwy", paging = "" } = {}) {
  const { document } = parseHTML(`<!doctype html><html><body>
    <header><a class="collector_link" href="/en/collectors/collector/${signedIn}">${signedIn}<span id="user-icon"></span></a></header>
    ${body}
    ${paging}
    <div class="rand_marketplace rand_static"><div class="header">Sale listings you might like:</div>
      ${entry({ code: "rand1", price: "9.99", seller: "someone" })}
    </div>
  </body></html>`);
  return document;
}

describe("colnectMarketPath (#2454)", () => {
  it("asks for the item's listings by price, in English, same-origin", () => {
    assert.equal(colnectMarketPath("60512"), "/en/stamps/marketplace/item/60512/sort/by_price");
    assert.equal(colnectMarketPath(" 60512 ", 3), "/en/stamps/marketplace/item/60512/sort/by_price/page/3");
  });

  it("refuses anything that is not a plain item id", () => {
    assert.throws(() => colnectMarketPath("60512/../../sell"));
    assert.throws(() => colnectMarketPath(""));
  });
});

describe("readColnectMarketPage (#2454)", () => {
  it("reads each listing's condition, price, currency, seller and note", () => {
    const doc = page(
      `<div class="sales-list">
        <nav class="navigation_box _nvb-filter"></nav>
        ${entry({ code: "hrIaXq", note: "Oblitéré TTB - Cachet rond" })}
        ${entry({ code: "a2", grade: "2", label: "MH - Mint Hinged", price: "0.02", seller: "lucianocrimi" })}
        ${entry({ code: "a3", grade: "1", label: "MNH - Mint Never Hinged", price: "1,200.00", seller: "depro" })}
      </div>`
    );
    const read = readColnectMarketPage(doc);
    assert.equal(read.signedInAs, "michalwy");
    assert.deepEqual(read.offers[0], {
      saleCode: "hrIaXq",
      grade: "4",
      gradeLabel: "U - Used",
      amount: "0.01",
      currency: "EUR",
      originalPrice: null,
      seller: "Aleksagor",
      note: "Oblitéré TTB - Cachet rond",
    });
    assert.deepEqual(
      read.offers.map((o) => [o.grade, o.amount, o.seller, o.note]),
      [
        ["4", "0.01", "Aleksagor", "Oblitéré TTB - Cachet rond"],
        ["2", "0.02", "lucianocrimi", null],
        ["1", "1200.00", "depro", null],
      ]
    );
    assert.equal(read.lots, 0);
    assert.equal(read.lastPage, 1);
  });

  it("leaves out the 'you might like' box, which draws other stamps' listings in the same markup", () => {
    const read = readColnectMarketPage(page(`<div class="sales-list">${entry({ code: "x" })}</div>`));
    assert.deepEqual(read.offers.map((o) => o.saleCode), ["x"]);
  });

  it("counts a lot instead of reading its price as this stamp's", () => {
    const read = readColnectMarketPage(page(`<div class="sales-list">${entry({ code: "x" })}${LOT}</div>`));
    assert.equal(read.offers.length, 1);
    assert.equal(read.lots, 1);
  });

  it("keeps a lot apart with its price, title count and each item's condition (#3087)", () => {
    const read = readColnectMarketPage(page(`<div class="sales-list">${entry({ code: "x" })}${LOT}${LOT}</div>`));
    assert.equal(read.lots, 2);
    assert.deepEqual(read.lotListings, [
      {
        saleCode: "TM4z7",
        amount: "0.51",
        currency: "EUR",
        originalPrice: null,
        seller: "Darrin",
        note: null,
        grades: ["4", "4"],
        count: 7,
      },
    ]);
  });

  it("says where Colnect converted a price, with what the seller asked", () => {
    const read = readColnectMarketPage(
      page(`<div class="sales-list">${entry({ code: "c", orig: "A$ 0.01" })}</div>`)
    );
    assert.equal(read.offers[0].originalPrice, "A$ 0.01");
    assert.equal(read.offers[0].currency, "EUR");
  });

  it("reads a featured listing drawn twice once", () => {
    const read = readColnectMarketPage(
      page(`<div class="sales-list">${entry({ code: "f", featured: true })}${entry({ code: "f" })}</div>`)
    );
    assert.equal(read.offers.length, 1);
  });

  it("counts a listing with no readable price rather than inventing one", () => {
    const read = readColnectMarketPage(
      page(`<div class="sales-list">${entry({ code: "z", price: "" })}</div>`)
    );
    assert.equal(read.offers.length, 0);
    assert.equal(read.unreadable, 1);
  });

  it("follows the paging", () => {
    const read = readColnectMarketPage(
      page(`<div class="sales-list">${entry({ code: "x" })}</div>`, {
        paging: `<a href="/en/stamps/marketplace/item/60512-Knight/sort/by_price/page/2">2</a>
                 <a href="/en/stamps/marketplace/item/60512-Knight/sort/by_price/page/4">4</a>`,
      })
    );
    assert.equal(read.lastPage, 4);
  });

  it("reads Colnect's own empty list as no listings", () => {
    const read = readColnectMarketPage(page(`<div class="empty">The list is empty!</div>`));
    assert.deepEqual(read.offers, []);
  });

  it("refuses a page that is not a market list — never 'nobody is selling it'", () => {
    const { document } = parseHTML(`<html><body><h1>Colnect Collectors Protection</h1></body></html>`);
    assert.throws(() => readColnectMarketPage(document), ColnectMarketPageError);
  });
});

// A lot's own sale page (#3087), trimmed from lot hMQKvF as served on 2026-12-12.
function saleItem(id: string, slug: string, grade: string): string {
  return `<div class="_sl-c-entry-sep sale-catalog-pics count-1" itemscope itemtype="https://schema.org/Product">
    <strong class="label" itemprop="name">Stamp: <a target="_blank" href="/en/stamps/stamp/${id}-${slug}-Poland">${slug}</a></strong>
    <div class="_sl-condition _sl-c-entry"><a href="/en/help/collecting/item_condition_stamps" target="_blank">Item Condition</a>:
      <span class="_tip _t-cond" data-tip="condition_20_${grade}" itemprop="itemCondition">MNH - Mint Never Hinged</span>
      <br>Catalog codes: <strong>Mi:</strong>PL 1338A, <strong>Sn:</strong>PL 1079<br></div>
    <meta itemprop="sku" content="ST-${id}">
  </div>`;
}

function salePage(items: string): Document {
  return parseHTML(`<!doctype html><html><body><main>
    <div class="sale-page options-column-container"><div class="options-column">
      <h1 class="column-title">8 stamps, including: Poland: Pole vault, 1962</h1>
      <div class="column-body columns-2">
        <div class="sale-pictures item-preview">
          <div class="sale-user-pics count-0">Seller's pictures</div>
          ${items}
        </div>
      </div>
    </div></div>
    <div class="rand_marketplace">${saleItem("999", "Elsewhere", "4")}</div>
  </main></body></html>`).document;
}

describe("readColnectSalePage (#3087)", () => {
  it("reads every item of the lot with its condition, and nothing drawn elsewhere on the page", () => {
    const items = readColnectSalePage(
      salePage(saleItem("135871", "Pole_vault", "1") + saleItem("135872", "Relay_race", "1") + saleItem("135873", "Javelin", "2"))
    );
    assert.deepEqual(items, [
      { colnectId: "135871", grade: "1" },
      { colnectId: "135872", grade: "1" },
      { colnectId: "135873", grade: "2" },
    ]);
  });

  it("refuses a page with no items, or an item it cannot place — a lot read short would match the wrong offer", () => {
    assert.throws(() => readColnectSalePage(salePage("")), ColnectMarketPageError);
    assert.throws(
      () => readColnectSalePage(salePage(saleItem("135871", "Pole_vault", "1").replace("/stamps/stamp/135871-", "/stamps/list/"))),
      ColnectMarketPageError
    );
  });

  it("asks for the sale page same-origin, and refuses a code that is not one", () => {
    assert.equal(colnectSalePath("hMQKvF"), "/en/market/sale/hMQKvF");
    assert.throws(() => colnectSalePath("../sell"));
  });
});

// #3247: Colnect's Human Challenge, as the owner saw it on 2026-12-15 while reading set offers — trimmed
// to its words, which are all the screenshot shows.
const CHALLENGE = `<!doctype html><html><head><title>Human Challenge - Colnect</title></head><body>
  <header><a class="collector_link" href="/en/collectors/collector/michalwy">michalwy</a></header>
  <main><div class="breadcrumbs"><a href="/en/help">Help</a> \u203a Human Challenge</div>
    <p>You have made many suspicious requests and your access will be blocked if you continue. Please verify that you are not a robot.</p>
    <div class="note">If you have any questions or comments, please post on our <a href="/en/forum">Forums</a>.</div>
  </main></body></html>`;

describe("isColnectChallengePage (#3247)", () => {
  it("recognises the Human Challenge page", () => {
    assert.equal(isColnectChallengePage(parseHTML(CHALLENGE).document), true);
  });

  it("recognises a challenge widget on a page with nothing to read, words or not", () => {
    const { document } = parseHTML(`<html><body><form><div class="g-recaptcha" data-sitekey="x"></div></form></body></html>`);
    assert.equal(isColnectChallengePage(document), true);
  });

  it("never takes a market list or a lot's page for one, whatever else the page carries", () => {
    assert.equal(isColnectChallengePage(page(`<div class="sales-list">${entry({ code: "a" })}</div>`)), false);
    assert.equal(isColnectChallengePage(page(`<div class="sales-list"></div><a href="/en/help/human_challenge">Human Challenge</a>`)), false);
    assert.equal(isColnectChallengePage(salePage(saleItem("135871", "Pole_vault", "1"))), false);
    assert.equal(isColnectChallengePage(page(`<p>The list is empty!</p>`)), false);
  });
});

describe("colnectMarketPauseMs (#3247)", () => {
  it("is 2 s plus a random 0–2 s — no denser than the page's gap between offers", () => {
    assert.equal(colnectMarketPauseMs(() => 0), COLNECT_MARKET_INTERVAL_MS);
    assert.equal(colnectMarketPauseMs(() => 0.9999), COLNECT_MARKET_INTERVAL_MS + COLNECT_MARKET_INTERVAL_JITTER_MS);
    assert.equal(COLNECT_MARKET_INTERVAL_MS, 2_000);
    assert.equal(COLNECT_MARKET_INTERVAL_JITTER_MS, 2_000);
  });
});

// #3250: offer #5400 (a set of four) never met the €10.00 lot of exactly its stamps. The live list entry
// (item 169656, 2026-12-15) states the lot's condition five times for four stamps: once per item and once
// more on its "Items Condition:" line, which made the lot one item longer than the offer.
describe("a lot's Items Condition line (#3250)", () => {
  const item = `<span class="_sl-title-prefix">Stamp: Red Cross overprint, <span class="_tip _t-cond" data-tip="condition_20_2">U - Used</span></span>`;
  const lot = `<div class="_sl-entry"><div class="_sl-entry-container"><div class="_sl-description">
    <div class="_sl-titles"><a class="_sl-title" href="/en/market/sale/Rc4set">4 stamps, including: Poland, German Occupation In WWII: Red Cross overprint, 1940</a></div>
    <div class="_sl-info"><div class="_sl-c-entry possibly-clip">
      <span class="_sl-title-prefix">Items in this listing:</span>${item}${item}${item}${item}
    </div>
    <div class="_sl-condition _sl-c-entry"><a href="/en/help/collecting/item_condition_stamps">Items Condition</a>: <span class="_tip _t-cond" data-tip="condition_20_2">U - Used</span></div>
    <div class="_sl-subtitle">Complete set of 4 stamps Michel 52 - 55</div>
    <div class="_sl-price _sl-price-big"><span><span class="_sl-price-currency" content="EUR">€</span> <span class="_sl-price-val" content="10.00">10.00</span></span></div>
    </div></div></div>
    <div class="_sl-seller-details"><a href="/en/collectors/collector/Seller">Seller</a></div></div>`;

  it("takes one grade per item, not the summary line, so a lot of exactly the set's stamps can be it", () => {
    const read = readColnectMarketPage(page(`<div class="sales-list">${entry({ code: "x", grade: "2" })}${lot}</div>`));
    assert.equal(read.lots, 1);
    assert.deepEqual(read.lotListings[0].grades, ["2", "2", "2", "2"]);
    assert.equal(read.lotListings[0].count, 4);
    assert.equal(lotCouldBeOffer(read.lotListings[0], { grades: ["2", "2", "2", "2"] }), true);
  });
});
