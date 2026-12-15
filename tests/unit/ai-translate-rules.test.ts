import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_TRANSLATE_ITEMS,
  TRANSLATE_SCHEMA,
  checkTranslations,
  cleanTranslateItems,
  translateKindText,
  translateRequestText,
} from "../../src/lib/ai-suggestions/translate-rules";

// Suggesting translations of the collection's texts (#3268; ADR-0089 §9): only the texts, their kind
// and the languages wanted are sent; only what was asked comes back.

const item = (id: string, text: string, languages: string[], kind = "color:name") => ({ id, kind, text, languages });

describe("cleanTranslateItems (#3268)", () => {
  it("keeps the collection's languages other than the text's own, normalised, once each", () => {
    const out = cleanTranslateItems([item("a", "  czerwony  ", ["DE", "de", "pl", "xx"])], ["de", "en"], "pl");
    assert.deepEqual(out, [item("a", "czerwony", ["de"])]);
  });

  it("drops an empty text, one too long to be a name, and one with no language left", () => {
    const out = cleanTranslateItems(
      [item("a", "   ", ["de"]), item("b", "x".repeat(301), ["de"]), item("c", "zielony", ["pl"])],
      ["de"],
      "pl"
    );
    assert.deepEqual(out, []);
  });

  it("sends at most a request's worth", () => {
    const many = Array.from({ length: 50 }, (_, i) => item(String(i), `t${i}`, ["de"]));
    assert.equal(cleanTranslateItems(many, ["de"], "pl").length, MAX_TRANSLATE_ITEMS);
  });
});

describe("checkTranslations (#3268)", () => {
  const asked = [item("a", "czerwony", ["de", "en"]), item("b", "gwiazda", ["de"])];

  it("keeps an asked id and language, once, on one line", () => {
    const out = checkTranslations(
      {
        translations: [
          { id: "a", language: "DE", text: " rot\n" },
          { id: "a", language: "de", text: "rötlich" },
          { id: "a", language: "fr", text: "rouge" },
          { id: "b", language: "de", text: "Stern" },
          { id: "z", language: "de", text: "invented" },
          { id: "b", language: "de", text: "" },
          { id: "a", language: "en", text: "" },
          "nonsense",
        ],
      },
      asked
    );
    assert.deepEqual(out, [
      { id: "a", language: "de", text: "rot" },
      { id: "b", language: "de", text: "Stern" },
    ]);
  });

  it("reads nothing from an answer of the wrong shape", () => {
    assert.deepEqual(checkTranslations(null, asked), []);
    assert.deepEqual(checkTranslations({ translations: "rot" }, asked), []);
  });
});

describe("what is sent (#3268)", () => {
  it("names the kind of text and the languages, and nothing else", () => {
    const text = translateRequestText([item("a", "czerwony", ["de"]), item("b", "Gwiazdy", ["de", "en"], "issue:name")], "pl");
    assert.match(text, /written in Polish \(pl\)/);
    assert.match(text, /id a · a stamp's colour, as philatelic catalogues name colours · into German \(de\): "czerwony"/);
    assert.match(text, /id b · the name of a stamp issue \(a set of stamps\) · into German \(de\), English \(en\): "Gwiazdy"/);
  });

  it("falls back to a plain description for an unknown kind", () => {
    assert.equal(translateKindText("nothing:here"), "a text from a stamp collector's catalogue");
  });

  it("forces an answer of id, language and text", () => {
    assert.deepEqual((TRANSLATE_SCHEMA.required as string[]), ["translations"]);
    assert.equal(TRANSLATE_SCHEMA.additionalProperties, false);
  });
});
