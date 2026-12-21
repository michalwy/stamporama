import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CATALOGUE_FILL_DEFAULT_TICKED,
  batchCostMicroUsd,
  catalogueFillText,
  catalogueRunEstimateMicroUsd,
  emptyCatalogueFields,
  proposedFields,
  readCatalogueAnswer,
  writableFields,
} from "@/lib/ai-suggestions/catalogue-fill-rules";
import { requestCostMicroUsd } from "@/lib/ai-suggestions/models";

// The pure rules of the catalogue fill (#3265; ADR-0089 §12): only empty fields are asked for and
// kept, a colour is a dictionary name or nothing, and nothing filled by hand is ever overwritten.

const COLORS = [
  { id: "c-red", name: "Red" },
  { id: "c-dark-blue", name: "Dark blue" },
];

const EMPTY = { denomination: null, colorId: null, name: null, inscriptions: null };

describe("emptyCatalogueFields", () => {
  it("lists the fields with no value, a blank text counting as none", () => {
    assert.deepEqual(emptyCatalogueFields(EMPTY), ["denomination", "color", "name", "inscriptions"]);
    assert.deepEqual(emptyCatalogueFields({ denomination: " ", colorId: "c-red", name: "Uhlan", inscriptions: null }), [
      "denomination",
      "inscriptions",
    ]);
    assert.deepEqual(emptyCatalogueFields({ denomination: "10 gr", colorId: "c-red", name: "Uhlan", inscriptions: "POCZTA" }), []);
  });
});

describe("readCatalogueAnswer", () => {
  const answer = {
    denomination: "10 gr",
    color: "dark BLUE",
    design: "  Uhlan   on horseback ",
    inscriptions: "POCZTA POLSKA / 10 GR",
    readout: "A blue stamp with a rider.",
  };

  it("keeps every asked field, matching the colour to the dictionary case aside", () => {
    assert.deepEqual(readCatalogueAnswer(answer, ["denomination", "color", "name", "inscriptions"], COLORS), {
      denomination: "10 gr",
      colorId: "c-dark-blue",
      name: "Uhlan on horseback",
      inscriptions: "POCZTA POLSKA / 10 GR",
      readout: "A blue stamp with a rider.",
    });
  });

  it("drops a field that was not asked for — it was not empty", () => {
    const read = readCatalogueAnswer(answer, ["inscriptions"], COLORS);
    assert.equal(read?.denomination, null);
    assert.equal(read?.colorId, null);
    assert.equal(read?.name, null);
    assert.equal(read?.inscriptions, "POCZTA POLSKA / 10 GR");
  });

  it("drops a colour that is not one of the collection's names", () => {
    assert.equal(readCatalogueAnswer({ ...answer, color: "Purple" }, ["color", "name"], COLORS)?.colorId, null);
  });

  it("answers null when nothing is left to propose", () => {
    assert.equal(readCatalogueAnswer({ ...answer, inscriptions: null }, ["inscriptions"], COLORS), null);
    assert.equal(readCatalogueAnswer(null, ["name"], COLORS), null);
    assert.equal(readCatalogueAnswer("not an object", ["name"], COLORS), null);
  });

  it("cuts an overlong text to its field's length", () => {
    const long = "A".repeat(500);
    const read = readCatalogueAnswer({ ...answer, design: long, inscriptions: long }, ["name", "inscriptions"], COLORS);
    assert.ok((read?.name ?? "").length <= 120);
    assert.ok((read?.inscriptions ?? "").length <= 300);
    assert.ok(read?.name?.endsWith("…"));
  });
});

describe("writableFields", () => {
  const values = { denomination: "10 gr", colorId: "c-red", name: "Uhlan", inscriptions: null, readout: null };

  it("writes what is ticked, proposed and still empty", () => {
    assert.deepEqual(writableFields(["denomination", "color", "name", "inscriptions"], values, EMPTY), [
      "denomination",
      "color",
      "name",
    ]);
  });

  it("never overwrites a field filled by hand since the run", () => {
    assert.deepEqual(writableFields(["denomination", "name"], values, { ...EMPTY, name: "Rider" }), ["denomination"]);
  });

  it("writes nothing that is not ticked", () => {
    assert.deepEqual(writableFields([], values, EMPTY), []);
  });

  it("lists a proposal's fields in the screen's order", () => {
    assert.deepEqual(proposedFields(values), ["denomination", "color", "name"]);
  });
});

describe("the colour starts unticked", () => {
  it("is not among the fields ticked by default", () => {
    assert.ok(!CATALOGUE_FILL_DEFAULT_TICKED.includes("color"));
    assert.deepEqual([...CATALOGUE_FILL_DEFAULT_TICKED], ["denomination", "name", "inscriptions"]);
  });
});

describe("catalogueFillText", () => {
  it("names the stamp's numbers, issue, area and year, what to propose, and the colour names", () => {
    const text = catalogueFillText({
      catalogNumbers: ["Fi 100"],
      issue: "Uhlan",
      area: "Europe › Poland",
      year: 1920,
      fields: ["color", "name"],
      colors: ["Red", "Blue"],
    });
    assert.match(text, /Catalogue numbers: Fi 100/);
    assert.match(text, /Issue: Uhlan/);
    assert.match(text, /Area: Europe › Poland/);
    assert.match(text, /Year: 1920/);
    assert.match(text, /Propose: color, design\./);
    assert.match(text, /colour names: Red, Blue/);
  });

  it("leaves the colours out when no colour is asked for", () => {
    const text = catalogueFillText({ catalogNumbers: [], issue: null, area: null, year: null, fields: ["inscriptions"], colors: ["Red"] });
    assert.doesNotMatch(text, /Red/);
    assert.match(text, /Catalogue numbers: none/);
  });
});

describe("costs", () => {
  it("bills a batch request at half the list price, rounded up", () => {
    const usage = { inputTokens: 1000, outputTokens: 101, cacheReadTokens: 0, cacheWriteTokens: 0 };
    assert.equal(batchCostMicroUsd("claude-haiku-5-5", usage), Math.ceil(requestCostMicroUsd("claude-haiku-5-5", usage) / 2));
  });

  it("estimates a run generously and in proportion to its stamps", () => {
    const one = catalogueRunEstimateMicroUsd("claude-haiku-5-5", 1);
    assert.ok(one > 0);
    assert.equal(catalogueRunEstimateMicroUsd("claude-haiku-5-5", 1000), one * 1000);
    assert.ok(catalogueRunEstimateMicroUsd("claude-sonnet-5-6", 1) > one);
  });
});
