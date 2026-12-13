import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BUYER_LINK_EXPIRY_HOURS_MAX,
  canChooseSaleSet,
  cleanBuyerLinkExpiryHours,
  defaultSaleShareExpiry,
  describeSaleChoiceClosed,
  describeSaleChoiceClosedTitle,
  formatSaleChoiceCountdown,
  formatSaleChoiceDeadline,
  isSaleChoiceOpen,
  isSaleShareExpired,
  isSaleShareTokenShape,
  parseSaleShareExpiry,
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

  describe("the deadline (#3157, #3165)", () => {
    // 17 December 2026, 00:39 UTC — a Thursday in Warsaw, still a Wednesday in New York.
    const closes = Date.UTC(2026, 11, 17, 0, 39);
    // ICU writes a narrow no-break space before *AM* in some versions and a plain one in others.
    const plain = (text: string) => text.replace(/\s/g, " ");

    it("leads with the weekday, then the time apart and its zone, in the page's language", () => {
      assert.equal(plain(formatSaleChoiceDeadline(closes, "en", "Europe/Warsaw")), "Thursday, December 17, 2026, 1:39 AM GMT+1");
      assert.equal(formatSaleChoiceDeadline(closes, "pl", "Europe/Warsaw"), "czwartek, 17 grudnia 2026, 01:39 CET");
      assert.equal(formatSaleChoiceDeadline(closes, "de", "Europe/Warsaw"), "Donnerstag, 17. Dezember 2026, 01:39 MEZ");
    });

    it("takes the weekday and the zone from the zone it is written in", () => {
      assert.equal(plain(formatSaleChoiceDeadline(closes, "en", "America/New_York")), "Wednesday, December 16, 2026, 7:39 PM EST");
      assert.equal(plain(formatSaleChoiceDeadline(closes, "en", "UTC")), "Thursday, December 17, 2026, 12:39 AM UTC");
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

    it("names the buyer's own confirmation first, unless the parcel already says more (#2910)", () => {
      assert.equal(describeSaleChoiceClosedTitle("paid", "en", true, false, true), "Choice confirmed");
      assert.equal(describeSaleChoiceClosedTitle("ordered", "pl", true, true, true), "Wybór potwierdzony");
      assert.match(describeSaleChoiceClosed("paid", "en", true, false, true), /You confirmed your choice/);
      assert.match(describeSaleChoiceClosed("paid", "en", true, true, true), /You confirmed/, "over the expiry");
      assert.match(describeSaleChoiceClosed("packed", "en", true, false, true), /packed/);
      assert.equal(describeSaleChoiceClosedTitle("packed", "en", true, false, true), "Choice closed");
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

describe("the seller's expiry with a time (#2893)", () => {
  it("is no expiry when blank", () => {
    assert.deepEqual(parseSaleShareExpiry(""), { ok: true, value: null });
    assert.deepEqual(parseSaleShareExpiry("   "), { ok: true, value: null });
  });

  it("stores the exact instant the browser sends", () => {
    // 18:30 in Warsaw in winter, converted in the seller's browser.
    const parsed = parseSaleShareExpiry("2026-12-10T17:30:00.000Z");
    assert.ok(parsed.ok);
    assert.equal(parsed.value?.toISOString(), "2026-12-10T17:30:00.000Z");
  });

  it("honours an explicit offset", () => {
    const parsed = parseSaleShareExpiry("2026-12-10T18:30+01:00");
    assert.ok(parsed.ok);
    assert.equal(parsed.value?.toISOString(), "2026-12-10T17:30:00.000Z");
  });

  it("still reads a bare day as the end of that day in UTC, as before", () => {
    const parsed = parseSaleShareExpiry("2026-12-10");
    assert.ok(parsed.ok);
    assert.equal(parsed.value?.toISOString(), "2026-12-10T23:59:59.999Z");
  });

  it("refuses a date and time with no zone, and anything else", () => {
    for (const raw of ["2026-12-10T18:30", "tomorrow", "2026-13-45", "2026-12-10T25:00:00Z"]) {
      assert.equal(parseSaleShareExpiry(raw).ok, false, raw);
    }
  });
});

describe("a platform's default buyer-link expiry (#2893)", () => {
  it("prefills now plus the hours, rounded up to a full hour", () => {
    const now = Date.parse("2026-12-08T19:47:12.345Z");
    assert.equal(defaultSaleShareExpiry(now, 48)?.toISOString(), "2026-12-10T20:00:00.000Z");
  });

  it("leaves a time already on the hour where it is", () => {
    const now = Date.parse("2026-12-08T19:00:00.000Z");
    assert.equal(defaultSaleShareExpiry(now, 24)?.toISOString(), "2026-12-09T19:00:00.000Z");
  });

  it("is no expiry when the platform has no default", () => {
    assert.equal(defaultSaleShareExpiry(Date.now(), null), null);
  });

  it("takes whole hours from 1 to a year, or empty", () => {
    assert.equal(cleanBuyerLinkExpiryHours(null), null);
    assert.equal(cleanBuyerLinkExpiryHours(Number.NaN), null);
    assert.equal(cleanBuyerLinkExpiryHours(48), 48);
    assert.equal(cleanBuyerLinkExpiryHours(BUYER_LINK_EXPIRY_HOURS_MAX), BUYER_LINK_EXPIRY_HOURS_MAX);
    for (const bad of [0, -3, 1.5, BUYER_LINK_EXPIRY_HOURS_MAX + 1]) {
      assert.throws(() => cleanBuyerLinkExpiryHours(bad), String(bad));
    }
  });
});
