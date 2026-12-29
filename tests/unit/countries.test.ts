import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COUNTRIES, countryLines, splitPastedAddress } from "../../src/lib/countries";

describe("the countries (#3722)", () => {
  it("are each there once, and known to the runtime", () => {
    assert.equal(new Set(COUNTRIES.map((c) => c.code)).size, COUNTRIES.length);
    const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
    assert.deepEqual(COUNTRIES.filter((c) => !names.of(c.code)), []);
  });
});

describe("the country on an envelope", () => {
  it("is said in the sender's language and in English, in capitals", () => {
    assert.deepEqual(countryLines("DE", "PL"), ["NIEMCY / GERMANY"]);
    assert.deepEqual(countryLines("PL", "DE"), ["POLEN / POLAND"]);
  });

  it("is said once where the two are one", () => {
    assert.deepEqual(countryLines("DE", "GB"), ["GERMANY"]);
    assert.deepEqual(countryLines("PT", "DE"), ["PORTUGAL"]);
  });

  it("is said in English alone where one language is wanted (#3744)", () => {
    assert.deepEqual(countryLines("DE", "PL", false), ["GERMANY"]);
    assert.deepEqual(countryLines("US", "PL", false), ["UNITED STATES"]);
  });

  it("takes two lines where it is long", () => {
    assert.deepEqual(countryLines("US", "PL"), ["STANY ZJEDNOCZONE", "UNITED STATES"]);
  });
});

describe("a pasted address", () => {
  const paste = (last: string) => splitPastedAddress(`Hans Muster\r\n\r\n  Musterstraße 12 \r\n10115 Berlin\r\n${last}`, "PL");

  it("gives its country away where the last line names one", () => {
    for (const last of ["Germany", "GERMANY", "Niemcy", "Deutschland", "Niemcy / Germany"]) {
      assert.deepEqual(paste(last), { address: "Hans Muster\nMusterstraße 12\n10115 Berlin", country: "DE" }, last);
    }
    assert.equal(paste("USA").country, "US");
    assert.equal(paste("The Netherlands").country, "NL");
    assert.equal(paste("Türkiye").country, paste("Turkey").country);
  });

  it("keeps a line that only ends with a country's name", () => {
    assert.deepEqual(splitPastedAddress("John Sample\nAtlanta, Georgia", "PL"), {
      address: "John Sample\nAtlanta, Georgia",
      country: null,
    });
    assert.equal(paste("Bavaria").country, null);
  });

  it("keeps a single line, whatever it says", () => {
    assert.deepEqual(splitPastedAddress("Luxembourg", "PL"), { address: "Luxembourg", country: null });
  });
});
