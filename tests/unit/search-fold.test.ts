import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SEARCH_FOLD_FROM,
  SEARCH_FOLD_PAIRS,
  SEARCH_FOLD_SEPARATORS,
  SEARCH_FOLD_TO,
  foldSearchText,
  foldedSearchFilter,
  foldedSearchMatches,
  nameSearchClauses,
} from "../../src/lib/search-fold";

// #3274: the catalogue search folds case, diacritics and punctuation away. The SQL twin of
// `foldSearchText` is asserted against it in tests/integration/catalogue-search-fold.test.ts; this
// file holds the TypeScript side's own rules.

describe("foldSearchText (#3274)", () => {
  it("folds every Polish letter, capital and small, to its base letter", () => {
    assert.equal(foldSearchText("Zażółć gęślą jaźń"), "zazolc gesla jazn");
    assert.equal(foldSearchText("ZAŻÓŁĆ GĘŚLĄ JAŹŃ"), "zazolc gesla jazn");
    assert.equal(foldSearchText("Łódź"), "lodz");
  });

  it("folds other Latin accents and the letters that fold to two", () => {
    assert.equal(foldSearchText("Café Müller"), "cafe muller");
    assert.equal(foldSearchText("Straße"), "strasse");
    assert.equal(foldSearchText("Ærø"), "aero");
    assert.equal(foldSearchText("Dvořák, Škoda"), "dvorak skoda");
  });

  it("reads punctuation, dashes, quotes and repeated spaces as one space, and trims", () => {
    assert.equal(foldSearchText("  „Solidarność” – 1980/81 ... "), "solidarnosc 1980 81");
    assert.equal(foldSearchText("St. Petersburg"), "st petersburg");
    assert.equal(foldSearchText("!!!"), "");
  });

  it("leaves letters outside the table only lower-cased", () => {
    assert.equal(foldSearchText("Почта"), "почта");
  });

  it("keeps the translate table one letter to one letter", () => {
    assert.equal([...SEARCH_FOLD_FROM].length, [...SEARCH_FOLD_TO].length);
    assert.equal(new Set(SEARCH_FOLD_FROM).size, [...SEARCH_FOLD_FROM].length, "no letter twice");
    for (const ch of SEARCH_FOLD_TO) assert.match(ch, /^[a-z]$/);
    for (const ch of SEARCH_FOLD_SEPARATORS) assert.ok(!SEARCH_FOLD_FROM.includes(ch));
    for (const [from] of SEARCH_FOLD_PAIRS) assert.ok(!SEARCH_FOLD_FROM.includes(from));
  });
});

describe("the folded search filters (#3274)", () => {
  it("asks a contained or, in quotes, an equal folded name, and nothing for punctuation alone", () => {
    assert.deepEqual(foldedSearchFilter("Łódź"), { contains: "lodz" });
    assert.deepEqual(foldedSearchFilter("Łódź", true), { equals: "lodz" });
    assert.equal(foldedSearchFilter(" - "), null);
  });

  it("keeps the plain match first and adds the row's and its translations' folded names", () => {
    const plain = { contains: "Lodz", mode: "insensitive" };
    assert.deepEqual(nameSearchClauses(plain, "Lodz"), [
      { name: plain },
      { searchName: { contains: "lodz" } },
      { translations: { some: { searchName: { contains: "lodz" } } } },
    ]);
    assert.deepEqual(nameSearchClauses(plain, "--"), [{ name: plain }]);
  });

  it("matches a value in hand the same way", () => {
    assert.equal(foldedSearchMatches("Widok Łodzi", "lodz"), true);
    assert.equal(foldedSearchMatches("Łódź", "LODZ", true), true);
    assert.equal(foldedSearchMatches("Łódź 1", "lodz", true), false);
    assert.equal(foldedSearchMatches(null, "lodz"), false);
    assert.equal(foldedSearchMatches("Łódź", "..."), false);
  });
});
