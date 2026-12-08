import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canChooseSaleSet,
  describeSaleChoiceClosed,
  describeSaleChoiceClosedTitle,
  formatSaleChoiceCountdown,
  isSaleChoiceOpen,
  isSaleShareExpired,
  isSaleShareTokenShape,
  saleChoiceOptionLabel,
  saleChoicePrompt,
  SALE_SHARE_TOKEN_PREFIX,
} from "../../src/lib/sale-share-rules";

// What the buyer's link is allowed to do (#699) — the pure half, asserted rather than reasoned
// about. Two of these three are security answers and the third is the whole product decision: the
// question is open until the parcel is packed, and not one status further.

describe("the buyer's link (#699)", () => {
  describe("token shape", () => {
    it("accepts our own prefix with something after it", () => {
      assert.equal(isSaleShareTokenShape(`${SALE_SHARE_TOKEN_PREFIX}abc`), true);
    });

    it("rejects the prefix alone, an empty string and other credentials", () => {
      assert.equal(isSaleShareTokenShape(SALE_SHARE_TOKEN_PREFIX), false);
      assert.equal(isSaleShareTokenShape(""), false);
      // A trade's share link and an Assistant token authorise different things, and are told apart
      // before anything is hashed.
      assert.equal(isSaleShareTokenShape("stmpx_abc"), false);
      assert.equal(isSaleShareTokenShape("stmpa_abc"), false);
    });
  });

  describe("the expiry (#2886)", () => {
    const now = new Date("2026-08-23T12:00:00Z");

    it("never passes on a link with no expiry", () => {
      assert.equal(isSaleShareExpired(null, now), false);
    });

    it("has passed once its moment has come, the moment itself included", () => {
      assert.equal(isSaleShareExpired(new Date("2026-08-23T11:59:59Z"), now), true);
      assert.equal(isSaleShareExpired(now, now), true);
      assert.equal(isSaleShareExpired(new Date("2026-08-24T00:00:00Z"), now), false);
    });

    it("closes the choice like the seller's lock, without the lock", () => {
      assert.equal(isSaleChoiceOpen("paid", false, false), true);
      assert.equal(isSaleChoiceOpen("paid", false, true), false);
      assert.equal(isSaleChoiceOpen("ordered", false, true), false);
    });

    it("is titled 'Choice locked' and says the time has ended, unless the parcel says more", () => {
      assert.equal(describeSaleChoiceClosedTitle("paid", "en", false, true), "Choice locked");
      assert.equal(describeSaleChoiceClosedTitle("paid", "pl", false, true), "Wybór zablokowany");
      assert.match(describeSaleChoiceClosed("paid", "en", false, true), /time for choosing has ended/);
      assert.match(describeSaleChoiceClosed("paid", "pl", false, true), /Czas na wybór minął/);
      assert.match(describeSaleChoiceClosed("packed", "en", false, true), /packed/);
      assert.equal(describeSaleChoiceClosedTitle("sent", "en", false, true), "Choice closed");
      // The seller's own lock is the one named when both closed it.
      assert.match(describeSaleChoiceClosed("paid", "en", true, true), /choice is locked/);
    });

    it("counts down in hours, minutes and seconds, with whole days in front", () => {
      const s = 1000;
      assert.equal(formatSaleChoiceCountdown(59 * s), "00:00:59");
      assert.equal(formatSaleChoiceCountdown((3 * 3600 + 14 * 60 + 5) * s + 999), "03:14:05");
      assert.equal(formatSaleChoiceCountdown((86_400 + 9) * s, "en"), "1 day 00:00:09");
      assert.equal(formatSaleChoiceCountdown((2 * 86_400 + 3600) * s, "en"), "2 days 01:00:00");
      assert.equal(formatSaleChoiceCountdown(-5 * s), "00:00:00", "never negative");
    });

    it("says the days in the page's language, by its plural rules", () => {
      const day = 86_400_000;
      assert.equal(formatSaleChoiceCountdown(day, "pl"), "1 dzień 00:00:00");
      assert.equal(formatSaleChoiceCountdown(3 * day, "pl"), "3 dni 00:00:00");
      assert.equal(formatSaleChoiceCountdown(5 * day, "pl"), "5 dni 00:00:00");
      assert.equal(formatSaleChoiceCountdown(3 * day, "cs"), "3 dny 00:00:00");
      assert.equal(formatSaleChoiceCountdown(5 * day, "cs"), "5 dní 00:00:00");
      assert.equal(formatSaleChoiceCountdown(2 * day, "de"), "2 Tage 00:00:00");
      // A language the page has no words in counts in English.
      assert.equal(formatSaleChoiceCountdown(2 * day, "xx"), "2 days 00:00:00");
    });
  });

  describe("the window", () => {
    it("is open while the parcel is still being paid for", () => {
      assert.equal(canChooseSaleSet("ordered"), true);
      assert.equal(canChooseSaleSet("paid"), true);
    });

    it("closes the moment the copies are in the envelope", () => {
      // The whole point: from here the question has been answered in the physical world, and a pick
      // landing afterwards would rewrite the record and drop the seller's packing marks.
      assert.equal(canChooseSaleSet("packed"), false);
      assert.equal(canChooseSaleSet("sent"), false);
      assert.equal(canChooseSaleSet("received"), false);
    });

    it("says why it closed, in terms of the parcel", () => {
      assert.match(describeSaleChoiceClosed("packed"), /packed/);
      assert.match(describeSaleChoiceClosed("sent"), /on its way/);
      assert.match(describeSaleChoiceClosed("received"), /on its way/);
    });
  });

  describe("the seller's lock (#2802)", () => {
    it("closes the window before the parcel is packed, and only the lock does", () => {
      assert.equal(isSaleChoiceOpen("paid", false), true);
      assert.equal(isSaleChoiceOpen("paid", true), false);
      assert.equal(isSaleChoiceOpen("ordered", true), false);
      // Unlocking never reopens what the parcel's status has closed.
      assert.equal(isSaleChoiceOpen("packed", false), false);
    });

    it("says the choice is locked, unless the parcel already says more", () => {
      assert.match(describeSaleChoiceClosed("paid", "en", true), /locked/);
      assert.match(describeSaleChoiceClosed("paid", "pl", true), /zablokowany/);
      assert.match(describeSaleChoiceClosed("packed", "en", true), /packed/);
      assert.match(describeSaleChoiceClosed("sent", "en", true), /on its way/);
    });

    it("titles the closed banner 'locked' only when the lock is what closed it (#2828)", () => {
      assert.equal(describeSaleChoiceClosedTitle("paid", "en", true), "Choice locked");
      assert.equal(describeSaleChoiceClosedTitle("paid", "pl", true), "Wybór zablokowany");
      assert.equal(describeSaleChoiceClosedTitle("packed", "en", true), "Choice closed");
      assert.equal(describeSaleChoiceClosedTitle("sent", "en"), "Choice closed");
    });
  });

  describe("wording", () => {
    it("names an option by its copies' own numbers (#2772)", () => {
      assert.equal(saleChoiceOptionLabel([1234]), "#1234");
      assert.equal(saleChoiceOptionLabel([12, 13]), "#12 · #13");
    });

    it("asks a different question when there is only one copy left", () => {
      assert.match(saleChoicePrompt(1) ?? "", /One copy/);
      assert.equal(saleChoicePrompt(3), null, "a line with several copies asks nothing of its own (#2770)");
    });
  });
});
