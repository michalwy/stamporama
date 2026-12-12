import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  EMPTY_INTAKE_CATALOG_VALUE,
  type CatalogValueOnFile,
  canUseValueOnFile,
  catalogValueEntry,
  catalogValueSubjectKey,
  splitValuesOnFile,
  variantGridRestriction,
} from "../../src/lib/intake-catalog-value";

// The intake step's catalogue value (#593). What is tested here is the rule for *whether to write*,
// which is where the issue's three promises live: blank is unremarkable, an existing price is
// edited rather than duplicated, and a figure never follows a change of condition.

const held = {
  catalogNameId: "cat-michel",
  amount: "",
  recorded: null,
  loading: false,
};

describe("catalogValueEntry", () => {
  it("writes nothing when the field is blank — the ordinary intake", () => {
    assert.equal(catalogValueEntry(held), null);
    assert.equal(catalogValueEntry({ ...held, amount: "   " }), null);
  });

  it("writes nothing when the stamp's area has no primary catalogue to write to", () => {
    assert.equal(catalogValueEntry({ ...held, catalogNameId: null, amount: "12" }), null);
    assert.equal(catalogValueEntry(EMPTY_INTAKE_CATALOG_VALUE), null);
  });

  it("writes what was typed when nothing is on file", () => {
    assert.deepEqual(catalogValueEntry({ ...held, amount: "12.50" }), {
      catalogNameId: "cat-michel",
      amount: "12.50",
    });
  });

  it("writes an edit of an existing price, so it is replaced rather than duplicated", () => {
    assert.deepEqual(catalogValueEntry({ ...held, amount: "18", recorded: "12.00" }), {
      catalogNameId: "cat-michel",
      amount: "18",
    });
  });

  it("writes nothing when the prefill was left alone, however it is spelled", () => {
    // The recorded value arrives as `12.00`; retyping it as `12` or `12,00` has changed nothing, and
    // a textual comparison would send a write on every intake of an already-priced stamp.
    assert.equal(catalogValueEntry({ ...held, amount: "12.00", recorded: "12.00" }), null);
    assert.equal(catalogValueEntry({ ...held, amount: "12", recorded: "12.00" }), null);
    assert.equal(catalogValueEntry({ ...held, amount: "12,00", recorded: "12.00" }), null);
  });

  it("passes an unparseable figure through to be refused, rather than reading it as unchanged", () => {
    assert.deepEqual(catalogValueEntry({ ...held, amount: "1.2.3", recorded: "12.00" }), {
      catalogNameId: "cat-michel",
      amount: "1.2.3",
    });
  });

  it("writes nothing while the context for the chosen axes is still being read", () => {
    // The figure on screen belongs to the answer just left; writing it would reassign it onto a
    // condition it was never typed for.
    assert.equal(catalogValueEntry({ ...held, amount: "12", loading: true }), null);
  });
});

describe("catalogValueSubjectKey", () => {
  it("separates the axes this figure is recorded against", () => {
    const base = catalogValueSubjectKey("s1", "mnh", "");
    assert.notEqual(base, catalogValueSubjectKey("s1", "used", ""));
    assert.notEqual(base, catalogValueSubjectKey("s1", "mnh", "cert-bpp"));
    // …and the stamp itself, since the dialog is re-used for the next pick without unmounting.
    assert.notEqual(base, catalogValueSubjectKey("s2", "mnh", ""));
  });

  it("is stable for the same subject", () => {
    assert.equal(
      catalogValueSubjectKey("s1", "mnh", "cert"),
      catalogValueSubjectKey("s1", "mnh", "cert")
    );
  });
});

describe("variantGridRestriction", () => {
  // An umbrella's grid opened from the intake step (#1317) is narrowed to the step's own answers.

  it("narrows to nothing until a condition is chosen", () => {
    assert.equal(variantGridRestriction("", "", ""), null);
    assert.equal(variantGridRestriction("", "cert-bpp", "fmt-pair"), null);
  });

  it("reads a blank certificate and format as the axes' nulls — none and single", () => {
    assert.deepEqual(variantGridRestriction("mnh", "", ""), {
      conditionId: "mnh",
      certificateStatusId: null,
      formatId: null,
    });
  });

  it("carries the format, unlike the single figure", () => {
    assert.deepEqual(variantGridRestriction("used", "cert-bpp", "fmt-pair"), {
      conditionId: "used",
      certificateStatusId: "cert-bpp",
      formatId: "fmt-pair",
    });
  });
});

// The values already on file listed under the field (#3115).
describe("splitValuesOnFile", () => {
  const row = (over: Partial<CatalogValueOnFile>): CatalogValueOnFile => ({
    catalogNameId: "kpzp",
    editionYear: 2027,
    price: "10.00",
    mark: null,
    currency: "PLN",
    isTarget: false,
    sameAxes: false,
    ...over,
  });

  it("leaves out the primary's own row — the figure already in the field", () => {
    const { same, other } = splitValuesOnFile(
      [row({ isTarget: true, sameAxes: true }), row({ editionYear: 2025, sameAxes: true })],
      "kpzp"
    );
    assert.deepEqual(
      same.map((r) => r.editionYear),
      [2025]
    );
    assert.equal(other.length, 0);
  });

  it("keeps another catalogue's latest edition on the same axes, among the same-condition rows", () => {
    const { same } = splitValuesOnFile(
      [row({ catalogNameId: "fischer", isTarget: true, sameAxes: true })],
      "kpzp"
    );
    assert.equal(same.length, 1);
  });

  it("puts other conditions, certificates and formats after, in the order given", () => {
    const { same, other } = splitValuesOnFile(
      [row({ editionYear: 2027, price: "40.00" }), row({ editionYear: 2025, sameAxes: true }), row({ editionYear: 2025, price: "35.00" })],
      "kpzp"
    );
    assert.equal(same.length, 1);
    assert.deepEqual(
      other.map((r) => r.price),
      ["40.00", "35.00"]
    );
  });
});

describe("canUseValueOnFile", () => {
  const base: CatalogValueOnFile = {
    catalogNameId: "michel",
    editionYear: 2023,
    price: "12.00",
    mark: null,
    currency: "EUR",
    isTarget: false,
    sameAxes: true,
  };

  it("refuses a figure in another currency than the field's", () => {
    assert.equal(canUseValueOnFile(base, "PLN"), false);
    assert.equal(canUseValueOnFile(base, "EUR"), true);
  });

  it("takes a mark whatever its catalogue's currency — it carries no amount", () => {
    assert.equal(canUseValueOnFile({ ...base, mark: "nonexistent" }, "PLN"), true);
  });
});
