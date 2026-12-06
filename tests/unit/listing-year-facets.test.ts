import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listingYearFacets } from "../../src/lib/listing-year-facets";

describe("listingYearFacets (#2814)", () => {
  it("counts an offer under a year only when every copy is of it, oldest first, no year last", () => {
    assert.deepEqual(
      listingYearFacets([[1950], [1950, 1950], [1947], [null], [1950, 1955], [], [null, 1950]]),
      [
        { year: 1947, count: 1 },
        { year: 1950, count: 2 },
        { year: null, count: 1 },
      ]
    );
  });

  it("is empty with no offers", () => {
    assert.deepEqual(listingYearFacets([]), []);
  });
});
