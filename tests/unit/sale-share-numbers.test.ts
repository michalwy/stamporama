import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { collapseLineNumbers } from "../../src/lib/sale-share-numbers";
import { compactCatalogNumbers } from "../../src/lib/offer-title-template";

const stamp = (fi: string, mi: string, yt: string, name: string | null = "European Paintings") => ({
  name,
  numbers: [
    { catalog: "Fi", number: fi, main: true },
    { catalog: "Mi", number: mi, main: false },
    { catalog: "Yt", number: yt, main: false },
  ],
});

describe("collapseLineNumbers (#3147)", () => {
  it("names a consecutive set once, a range per catalogue", () => {
    const stamps = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      stamp(`PL ${1661 + i}`, `PL ${1808 + i}`, `PL ${1660 + i}`)
    );
    assert.deepEqual(collapseLineNumbers(stamps), {
      main: [{ catalog: "Fi", number: "PL 1661–68", main: true }],
      others: [
        { catalog: "Mi", number: "PL 1808–15", main: false },
        { catalog: "Yt", number: "PL 1660–67", main: false },
      ],
      names: ["European Paintings"],
    });
  });

  it("keeps a gap as a gap", () => {
    const stamps = [stamp("PL 1", "PL 10", "PL 20"), stamp("PL 2", "PL 11", "PL 21"), stamp("PL 4", "PL 13", "PL 23")];
    const { main, others } = collapseLineNumbers(stamps);
    assert.equal(main[0].number, "PL 1–2, PL 4");
    assert.equal(others[0].number, "PL 10–11, PL 13");
  });

  it("leaves a single stamp as it was", () => {
    const { main, others, names } = collapseLineNumbers([stamp("PL 1661", "PL 1808", "PL 1660")]);
    assert.equal(main[0].number, "PL 1661");
    assert.deepEqual(others.map((p) => p.number), ["PL 1808", "PL 1660"]);
    assert.deepEqual(names, ["European Paintings"]);
  });

  it("says each distinct name once, in order, and skips a missing one", () => {
    const { names } = collapseLineNumbers([
      stamp("1", "1", "1", "Lady with an Ermine"),
      stamp("2", "2", "2", null),
      stamp("3", "3", "3", "Gilles"),
      stamp("4", "4", "4", "Lady with an Ermine"),
    ]);
    assert.deepEqual(names, ["Lady with an Ermine", "Gilles"]);
  });

  it("never folds a following number into the main chip", () => {
    const { main, others } = collapseLineNumbers([
      { name: null, numbers: [{ catalog: "Fi", number: "1", main: true }, { catalog: "Mi", number: "5", main: false }] },
      { name: null, numbers: [{ catalog: "Mi", number: "6", main: true }] },
    ]);
    assert.deepEqual(main, [
      { catalog: "Fi", number: "1", main: true },
      { catalog: "Mi", number: "6", main: true },
    ]);
    assert.deepEqual(others, [{ catalog: "Mi", number: "5", main: false }]);
  });

  it("leaves the listing texts' punctuation alone", () => {
    assert.equal(compactCatalogNumbers(["1", "2", "3", "5", "BL92a", "BL92b"]), "1-3,5,BL92a-b");
    assert.equal(
      compactCatalogNumbers(["1", "2", "3", "5", "BL92a", "BL92b"], { separator: "–", join: ", " }),
      "1–3, 5, BL92a–b"
    );
  });
});
