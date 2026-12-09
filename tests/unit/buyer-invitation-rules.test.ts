import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BUYER_INVITATION_PLACEHOLDERS,
  builtInBuyerInvitation,
  buyerInvitationTemplate,
  formatBuyerInvitationExpiry,
  isBuyerInvitationLanguage,
  renderBuyerInvitation,
  unknownBuyerInvitationPlaceholders,
} from "../../src/lib/buyer-invitation-rules";
import { SALE_SHARE_LANGUAGES } from "../../src/lib/sale-share-labels";

// The copy-choice invitation in the collector's own words (#2926): the template a language reads,
// the placeholders, and the built-in text of #2919 wherever the collector has written none.

const EXPIRES = new Date("2026-12-10T14:00:00Z");
const base = { link: "https://example.test/s/abc", expiresAt: EXPIRES, buyerName: "Jan Kowalski", timeZone: "Europe/Warsaw" };

describe("buyerInvitationTemplate (#2926)", () => {
  it("is the collector's own text for the language", () => {
    assert.equal(buyerInvitationTemplate({ pl: "Cześć {buyer}" }, "pl"), "Cześć {buyer}");
  });

  it("is the built-in text where the language has none, or an empty one", () => {
    assert.equal(buyerInvitationTemplate({ de: "Hallo" }, "pl"), builtInBuyerInvitation("pl"));
    assert.equal(buyerInvitationTemplate({ pl: "   " }, "pl"), builtInBuyerInvitation("pl"));
    assert.equal(buyerInvitationTemplate({}, "pl"), builtInBuyerInvitation("pl"));
  });

  it("reads English — the collector's if set — for a language the page has no words in", () => {
    assert.equal(buyerInvitationTemplate({ en: "Hi {link}" }, "hu"), "Hi {link}");
    assert.equal(buyerInvitationTemplate({}, "hu"), builtInBuyerInvitation("en"));
    assert.equal(buyerInvitationTemplate({ en: "Hi" }, "pl-PL"), builtInBuyerInvitation("pl"));
  });
});

describe("renderBuyerInvitation (#2926)", () => {
  it("fills every placeholder, each time it is written", () => {
    const text = renderBuyerInvitation(
      { pl: "Dzień dobry {buyer},\n{link}\nDo {expires}.\n{link}" },
      { ...base, language: "pl" }
    );
    assert.equal(text, "Dzień dobry Jan Kowalski,\nhttps://example.test/s/abc\nDo 10 grudnia 2026, 15:00.\nhttps://example.test/s/abc");
  });

  it("writes an empty placeholder where there is nothing to say", () => {
    assert.equal(
      renderBuyerInvitation({ en: "[{buyer}][{expires}]" }, { ...base, language: "en", expiresAt: null, buyerName: null }),
      "[][]"
    );
  });

  it("keeps a token that is not a placeholder as typed", () => {
    assert.equal(renderBuyerInvitation({ en: "{lnk} {link:code}" }, { ...base, language: "en" }), "{lnk} {link:code}");
  });

  it("is today's built-in text, link filled, for a collection with none of its own", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      const text = renderBuyerInvitation({}, { ...base, language: code });
      assert.equal(text, builtInBuyerInvitation(code).replace("{link}", base.link), code);
    }
  });
});

describe("formatBuyerInvitationExpiry (#2926)", () => {
  it("writes the day and the time apart, in the buyer's language", () => {
    // ICU writes a narrow no-break space before *PM* in some versions and a plain one in others.
    assert.equal(formatBuyerInvitationExpiry(EXPIRES, "en", "Europe/Warsaw").replace(/\s/g, " "), "December 10, 2026, 3:00 PM");
    assert.equal(formatBuyerInvitationExpiry(EXPIRES, "de", "Europe/Warsaw"), "10. Dezember 2026, 15:00");
  });

  it("is empty without an expiry", () => {
    assert.equal(formatBuyerInvitationExpiry(null, "en"), "");
  });
});

describe("the editor's checks (#2926)", () => {
  it("names the tokens that are not placeholders, once each", () => {
    assert.deepEqual(unknownBuyerInvitationPlaceholders("{link} {lnk} {lnk} {buyer} {total}"), ["{lnk}", "{total}"]);
    assert.deepEqual(BUYER_INVITATION_PLACEHOLDERS.map((p) => p.token), ["{link}", "{expires}", "{buyer}"]);
  });

  it("saves only languages the page has words in", () => {
    assert.ok(isBuyerInvitationLanguage("pl"));
    assert.ok(isBuyerInvitationLanguage("PL"));
    assert.ok(!isBuyerInvitationLanguage("hu"));
    assert.ok(!isBuyerInvitationLanguage(""));
  });
});
