import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_CATALOGS,
  hasStandardVendor,
  resolveStandardPicks,
} from "../../src/lib/standard-catalogs";
import { COMMON_CURRENCIES } from "../../src/lib/currencies";

const michel = STANDARD_CATALOGS.find((v) => v.name === "Michel")!;
const folded = (values: readonly string[]) => new Set(values.map((v) => v.toLowerCase())).size;

describe("the standard catalogs (#3607)", () => {
  it("are the five vendors and forty books the owner approved", () => {
    assert.deepEqual(
      STANDARD_CATALOGS.map((v) => [v.name, v.abbreviation, v.currency, v.books.length]),
      [
        ["Fischer", "Fi", "PLN", 2],
        ["Michel", "Mi", "EUR", 20],
        ["Scott", "Sn", "USD", 6],
        ["Stanley Gibbons", "Sg", "GBP", 4],
        ["Yvert et Tellier", "Yt", "EUR", 8],
      ]
    );
  });

  it("name no vendor, abbreviation or book of a vendor twice", () => {
    assert.equal(folded(STANDARD_CATALOGS.map((v) => v.name)), STANDARD_CATALOGS.length);
    assert.equal(folded(STANDARD_CATALOGS.map((v) => v.abbreviation)), STANDARD_CATALOGS.length);
    for (const v of STANDARD_CATALOGS) assert.equal(folded(v.books), v.books.length, v.name);
  });

  it("price only in currencies the app offers", () => {
    for (const v of STANDARD_CATALOGS) {
      assert.ok((COMMON_CURRENCIES as readonly string[]).includes(v.currency), v.name);
    }
  });
});

describe("hasStandardVendor", () => {
  it("finds a vendor by its name or its abbreviation, in any case", () => {
    assert.ok(hasStandardVendor([{ name: "MICHEL", abbreviation: "M" }], michel));
    assert.ok(hasStandardVendor([{ name: "Michel-Katalog", abbreviation: " mi " }], michel));
  });

  it("does not take a part of a name for the vendor", () => {
    assert.ok(!hasStandardVendor([{ name: "Michel-Katalog", abbreviation: "MK" }], michel));
    assert.ok(!hasStandardVendor([], michel));
  });
});

describe("resolveStandardPicks", () => {
  it("answers the ticked books in the set's order, each once", () => {
    const [first, second] = michel.books;
    assert.deepEqual(
      resolveStandardPicks([
        { vendor: "Michel", books: [second, first] },
        { vendor: "Michel", books: [first] },
      ]),
      [{ ...michel, books: [first, second] }]
    );
  });

  it("leaves out a vendor with no book ticked", () => {
    assert.deepEqual(resolveStandardPicks([{ vendor: "Michel", books: [] }]), []);
    assert.deepEqual(resolveStandardPicks([]), []);
  });

  it("refuses anything the set does not hold", () => {
    assert.equal(resolveStandardPicks([{ vendor: "Zumstein", books: ["Schweiz"] }]), null);
    assert.equal(resolveStandardPicks([{ vendor: "Michel", books: ["Made up"] }]), null);
    // Another vendor's book is not this vendor's.
    assert.equal(resolveStandardPicks([{ vendor: "Michel", books: ["Stamps of the World"] }]), null);
  });

  it("refuses an argument of another shape", () => {
    for (const bad of [null, "Michel", {}, [null], [{ vendor: "Michel" }], [{ vendor: "Michel", books: "Deutschland" }]]) {
      assert.equal(resolveStandardPicks(bad), null);
    }
  });
});
