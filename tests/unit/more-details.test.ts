import { test } from "node:test";
import assert from "node:assert/strict";
import { moreDetailsSummary } from "@/lib/more-details";

test("nothing set reads as null (#3017)", () => {
  assert.equal(moreDetailsSummary({}), null);
  assert.equal(moreDetailsSummary({ faultCount: 0, tags: [], certificate: "", format: null }), null);
});

test("names what is set, in the fields' order (#3017)", () => {
  assert.equal(
    moreDetailsSummary({
      certificate: "PZPF",
      format: "Block of 4",
      faultCount: 1,
      tags: ["to check", "expertise"],
      modifier: "+200 % · Stempel Danzig",
    }),
    "Cert. PZPF · Block of 4 · 1 fault · to check, expertise · +200 % · Stempel Danzig",
  );
  assert.equal(moreDetailsSummary({ faultCount: 3 }), "3 faults");
});

