import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { agentVendorPercentages, readPercentParam } from "../../src/lib/agent-api/catalogue-percentages";
import { isApiError } from "../../src/lib/agent-api/errors";

// The percentages as the agent API answers them (#3776): what the settings pane shows, no more.

const book = (over: object = {}) => ({ id: "b", name: "Online", currency: "EUR", manualPercent: null, ...over });
const vendor = (books: ReturnType<typeof book>[], manualPercent: number | null = null) => ({
  id: "v",
  name: "Michel",
  abbreviation: "Mi",
  manualPercent,
  catalogNames: books,
});

describe("a vendor's percentages", () => {
  it("leaves out what is not set and what has no results", () => {
    assert.deepEqual(agentVendorPercentages(vendor([book({ learnedRatio: { ratio: null, n: 0 } })])), {
      id: "v",
      name: "Michel",
      abbreviation: "Mi",
      catalogs: [{ id: "b", name: "Online", currency: "EUR" }],
    });
  });

  it("states the vendor's and the catalogue's own percent apart", () => {
    const answer = agentVendorPercentages(vendor([book({ manualPercent: 6.67 }), book({ id: "c" })], 10));
    assert.equal(answer.manualPercent, 10);
    assert.deepEqual(answer.catalogs.map((c) => c.manualPercent), [6.67, undefined]);
  });

  it("says the learned percent is used from three results on", () => {
    const learned = (n: number) =>
      agentVendorPercentages(vendor([book({ learnedRatio: { ratio: 0.5525, n } })])).catalogs[0].learned;
    assert.deepEqual(learned(2), { percent: 55, results: 2, used: false });
    assert.deepEqual(learned(3), { percent: 55, results: 3, used: true });
  });
});

describe("the percent of a write", () => {
  it("is read as the settings field reads it, and none clears", () => {
    assert.equal(readPercentParam("15"), 15);
    assert.equal(readPercentParam("6,5 %"), 6.5);
    assert.equal(readPercentParam(" None "), null);
  });

  it("refuses anything else", () => {
    for (const value of ["0", "-5", "10001", "1/15", "fifteen", "%"]) {
      assert.throws(() => readPercentParam(value), (error) => isApiError(error) && /Nothing was changed/.test(error.message), value);
    }
  });
});
