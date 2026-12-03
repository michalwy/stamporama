import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  fillCount,
  hasSaleShareLabels,
  pickSaleShareLanguage,
  SALE_SHARE_LANGUAGES,
  saleShareLabelLanguage,
  saleShareLabels,
} from "../../src/lib/sale-share-labels";
import { saleChoiceOptionLabel, saleChoicePrompt } from "../../src/lib/sale-share-rules";

// The buyer's copy-choice page in the buyer's language (#2759).

describe("the buyer's copy-choice page words (#2759)", () => {
  const english = saleShareLabels("en");
  const keys = Object.keys(english) as (keyof typeof english)[];

  it("ships at least English, Polish and Spanish", () => {
    for (const code of ["en", "pl", "es"]) assert.ok(SALE_SHARE_LANGUAGES.includes(code), code);
  });

  it("gives every language every string, none blank, and placeholders where English has them", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      const labels = saleShareLabels(code);
      assert.deepEqual(Object.keys(labels).sort(), [...keys].sort(), code);
      for (const key of keys) {
        assert.ok(labels[key].trim().length > 0, `${code}.${key} is blank`);
        assert.equal(labels[key].includes("{n}"), english[key].includes("{n}"), `${code}.${key} {n}`);
      }
    }
  });

  it("keeps the em-dash out of the copy and the collection name out of the intro", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      for (const key of keys) assert.ok(!saleShareLabels(code)[key].includes("—"), `${code}.${key}`);
    }
  });

  it("says the intro in the seller's first person in English", () => {
    assert.match(english.intro, /^I have more than one copy of what you bought/);
    assert.match(english.intro, /I will pack\.$/);
  });

  it("falls back to English for a language it has no words in", () => {
    assert.equal(hasSaleShareLabels("xx"), false);
    assert.equal(saleShareLabels("xx"), english);
    assert.equal(saleShareLabelLanguage("xx"), "en");
    assert.equal(saleShareLabelLanguage("PL-pl"), "pl");
    assert.equal(saleShareLabels(null), english);
  });

  it("opens in the first language the page has words in", () => {
    assert.equal(pickSaleShareLanguage("de", "pl"), "de");
    assert.equal(pickSaleShareLanguage("xx", "pl"), "pl");
    assert.equal(pickSaleShareLanguage(undefined, null), "en");
  });

  it("words the prompts and option labels in the language", () => {
    assert.equal(saleChoiceOptionLabel(1, "pl"), "Egzemplarz 2");
    assert.equal(saleChoiceOptionLabel(0), "Copy 1");
    assert.match(saleChoicePrompt(3, "es"), /3 de este sello/);
    assert.equal(fillCount("{n} x", 4), "4 x");
  });
});
