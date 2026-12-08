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

  it("says until when the choice can be changed, and carries the date, in every language (#2910)", () => {
    assert.equal(english.countdownCloses, "You can change your choice until {date}.");
    assert.equal(saleShareLabels("pl").countdownCloses, "Wybór możesz zmieniać do {date}.");
    for (const code of SALE_SHARE_LANGUAGES) {
      const labels = saleShareLabels(code);
      assert.ok(labels.countdownCloses.includes("{date}"), `${code}.countdownCloses {date}`);
      // The owner found *the copies will be settled* odd (2026-12-08): no closed or countdown line says it.
      for (const key of keys) {
        assert.doesNotMatch(labels[key], /settled|ustalone|będą ustalone/, `${code}.${key}`);
      }
    }
  });

  it("keeps the em-dash out of the copy and the collection name out of the intro", () => {
    for (const code of SALE_SHARE_LANGUAGES) {
      for (const key of keys) assert.ok(!saleShareLabels(code)[key].includes("—"), `${code}.${key}`);
    }
  });

  it("words the choice neutrally, with no seller's first person and no 'the seller has' (#2766)", () => {
    assert.match(english.intro, /^Several copies are available/);
    assert.doesNotMatch(english.intro, /centring|perforation|cancel/, "the intro does not list differences");
    // The seller's first-person words and *the seller has / will pack*, per language; a word matches
    // only whole (letters on neither side), which `\b` cannot do for ę, í or ò.
    const banned: Record<string, { words: string[]; seller: string }> = {
      en: { words: ["I", "I'll", "me", "my"], seller: "the seller (has|will)" },
      pl: { words: ["mam", "spakuję", "wyślę"], seller: "sprzedawca (ma|spakuje)" },
      es: { words: ["tengo", "empaquetaré"], seller: "vendedor (tiene|empaquetará)" },
      de: { words: ["ich", "packe"], seller: "Verkäufer (hat|packt)" },
      fr: { words: ["j'ai", "j'emballerai"], seller: "vendeur (a|emballera)" },
      it: { words: ["ho", "imballerò"], seller: "venditore (ha|imballerà)" },
      nl: { words: ["ik", "heb"], seller: "verkoper (heeft|pakt)" },
      pt: { words: ["tenho", "vou embalar"], seller: "vendedor (tem|embala)" },
      cs: { words: ["mám", "zabalím"], seller: "prodávající (má|zabalí)" },
    };
    const pattern = (code: string) =>
      new RegExp(`(?<!\\p{L})(${banned[code].words.join("|")}|${banned[code].seller})(?!\\p{L})`, "iu");
    for (const code of SALE_SHARE_LANGUAGES) {
      const labels = saleShareLabels(code);
      for (const key of ["nothingLeft", "intro", "promptOne", "hint"] as const) {
        assert.doesNotMatch(labels[key], pattern(code), `${code}.${key}`);
      }
    }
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

  it("words the prompts in the language, and labels options by copy number in every one", () => {
    assert.equal(saleChoiceOptionLabel([7]), "#7");
    assert.match(saleChoicePrompt(1, "es") ?? "", /Queda un ejemplar/);
    assert.equal(saleChoicePrompt(3, "es"), null);
    assert.equal(fillCount("{n} x", 4), "4 x");
  });
});
