import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colnectComposeUrl, colnectMessageTarget } from "../../src/lib/colnect-buyer-message-rules";
import { SALE_SHARE_LANGUAGES, saleShareLabels } from "../../src/lib/sale-share-labels";
import { renderBuyerInvitation } from "../../src/lib/buyer-invitation-rules";

/** The built-in invitation (#2919), as a collection with no texts of its own writes it (#2926). */
const saleShareInvitation = (language: string, link: string) =>
  renderBuyerInvitation({}, { language, link, expiresAt: null, buyerName: null });

// Writing to a Colnect buyer from *Ask the buyer* (#2919): the compose address Stamporama builds, and
// the built-in invitation in every language of the copy-choice page.

describe("colnectComposeUrl (#2919)", () => {
  it("builds exactly the address Colnect's own transaction link carries", () => {
    // The owner's own example (2026-12-09): buyer 252271, transaction hOSzs.
    assert.equal(
      colnectComposeUrl({ buyerUserId: "252271", transactionCode: "hOSzs", locale: "en" }),
      "https://colnect.com/en/forums/ucp.php?i=pm&mode=compose&ask=eyJ0b191aWQiOiIyNTIyNzEiLCJtb2RlIjoidHJhbnMiLCJ0cmFucyI6ImhPU3pzIn0%3D"
    );
  });

  it("falls back to English for a locale that is not one", () => {
    assert.match(colnectComposeUrl({ buyerUserId: "1", transactionCode: "a", locale: "../x" }), /^https:\/\/colnect\.com\/en\//);
  });
});

describe("colnectMessageTarget (#2919)", () => {
  const sale = {
    platformModule: "colnect",
    externalRef: "hOSzs",
    transactionUrl: "https://colnect.com/pl/transaction/show/id/hOSzs",
    buyerColnectUserId: "252271",
  };

  it("offers the compose address when the buyer's id is known, in the transaction's locale", () => {
    const target = colnectMessageTarget(sale);
    assert.equal(target?.orderUrl, sale.transactionUrl);
    assert.match(target?.composeUrl ?? "", /^https:\/\/colnect\.com\/pl\/forums\/ucp\.php\?i=pm&mode=compose&ask=/);
  });

  it("falls back to the transaction page while the id is not known", () => {
    assert.deepEqual(colnectMessageTarget({ ...sale, buyerColnectUserId: null }), {
      orderUrl: sale.transactionUrl,
      composeUrl: null,
    });
    assert.equal(colnectMessageTarget({ ...sale, buyerColnectUserId: "abc" })?.composeUrl, null);
  });

  it("is not offered off Colnect, without a transaction, or for a link that is not Colnect's", () => {
    assert.equal(colnectMessageTarget({ ...sale, platformModule: "delcampe" }), null);
    assert.equal(colnectMessageTarget({ ...sale, externalRef: null }), null);
    assert.equal(colnectMessageTarget({ ...sale, transactionUrl: null }), null);
    assert.equal(colnectMessageTarget({ ...sale, transactionUrl: "https://evil.example/transaction/show/id/hOSzs" }), null);
    assert.equal(colnectMessageTarget({ ...sale, transactionUrl: "http://colnect.com/en/transaction/show/id/hOSzs" }), null);
    assert.equal(colnectMessageTarget({ ...sale, transactionUrl: "not a url" }), null);
  });
});

describe("the copy-choice invitation (#2919)", () => {
  it("exists in every page language and carries the link once", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      const template = saleShareLabels(code).invitationMessage;
      assert.equal(template.split("{link}").length, 2, code);
      const message = saleShareInvitation(code, "https://example.test/s/abc");
      assert.ok(message.includes("https://example.test/s/abc"), code);
      assert.ok(!message.includes("{link}"), code);
    }
  });

  it("is in the buyer's language, English where the page has none", () => {
    assert.match(saleShareInvitation("pl", "L"), /^Dzień dobry/);
    assert.equal(saleShareInvitation("xx", "L"), saleShareInvitation("en", "L"));
  });
});
