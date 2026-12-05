import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BUYER_RATING_COMMENT,
  isBuyerRating,
  parseReportedBuyerRating,
  proposeBuyerRating,
  saleBuyerRatingDraft,
} from "../../src/lib/buyer-rating-rules";

// The buyer rating the Assistant prepares on Colnect and records afterwards (#2788).

describe("proposeBuyerRating", () => {
  it("proposes Positive with the default comment once the buyer has paid", () => {
    for (const status of ["paid", "packed", "sent", "received"]) {
      assert.deepEqual(proposeBuyerRating({ status, buyerRating: null }), {
        rating: "positive",
        comment: DEFAULT_BUYER_RATING_COMMENT,
      });
    }
  });

  it("proposes nothing before payment or for a cancelled sale", () => {
    assert.equal(proposeBuyerRating({ status: "ordered", buyerRating: null }), null);
    assert.equal(proposeBuyerRating({ status: "cancelled", buyerRating: null }), null);
  });

  it("proposes nothing once a rating is recorded, since it cannot be given twice", () => {
    assert.equal(proposeBuyerRating({ status: "received", buyerRating: "positive" }), null);
  });

  it("keeps the comment within Colnect's 4000 characters", () => {
    assert.ok(DEFAULT_BUYER_RATING_COMMENT.length <= 4000);
  });
});

describe("parseReportedBuyerRating", () => {
  it("reads the page's own word leading the line, whatever follows it", () => {
    assert.equal(parseReportedBuyerRating("Positive"), "positive");
    assert.equal(parseReportedBuyerRating("  Neutral: slow payment"), "neutral");
    assert.equal(parseReportedBuyerRating("Negative - never paid"), "negative");
    assert.equal(parseReportedBuyerRating("positive Smooth transaction. Thank you!"), "positive");
  });

  it("reads no rating from anything else", () => {
    assert.equal(parseReportedBuyerRating("Rate now"), null);
    assert.equal(parseReportedBuyerRating("-"), null);
    assert.equal(parseReportedBuyerRating(""), null);
    assert.equal(parseReportedBuyerRating(null), null);
    assert.equal(parseReportedBuyerRating("Positively great"), null);
  });
});

describe("isBuyerRating", () => {
  it("accepts exactly the three ratings", () => {
    assert.equal(isBuyerRating("positive"), true);
    assert.equal(isBuyerRating("Positive"), false);
    assert.equal(isBuyerRating(1), false);
  });
});

describe("saleBuyerRatingDraft (#2792)", () => {
  const sale = {
    platformModule: "colnect",
    transactionUrl: "https://colnect.com/en/transaction/show/id/hflVE",
    status: "paid",
    buyerRating: null,
  };

  it("offers the proposal on a paid Colnect sale with a transaction link", () => {
    assert.deepEqual(saleBuyerRatingDraft(sale), {
      rating: "positive",
      comment: DEFAULT_BUYER_RATING_COMMENT,
    });
  });

  it("offers nothing on another platform or without a transaction link to open", () => {
    assert.equal(saleBuyerRatingDraft({ ...sale, platformModule: "delcampe" }), null);
    assert.equal(saleBuyerRatingDraft({ ...sale, platformModule: null }), null);
    assert.equal(saleBuyerRatingDraft({ ...sale, transactionUrl: null }), null);
    assert.equal(saleBuyerRatingDraft({ ...sale, transactionUrl: "  " }), null);
  });

  it("offers nothing where proposeBuyerRating proposes nothing", () => {
    assert.equal(saleBuyerRatingDraft({ ...sale, status: "ordered" }), null);
    assert.equal(saleBuyerRatingDraft({ ...sale, buyerRating: "positive" }), null);
  });
});
