import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareFaceValues,
  parseFaceValue,
  prepareCatalogue,
  settledStamp,
  stampsLikeSeen,
  type CatalogueStamp,
  type SeenStamp,
} from "@/lib/ai-suggestions/lot-check-match";
import { areaIdsAround, areaIdsNamed } from "@/lib/ai-suggestions/shortlist-rules";

// Finding a stamp seen on a photo of a lot in the collector's catalogue (#3815; ADR-0089 §18).

const same = (a: string | null, b: string | null) => compareFaceValues(parseFaceValue(a), parseFaceValue(b));

describe("face values", () => {
  it("compares the number and the unit, however each is written", () => {
    assert.equal(same("10 gr", "10 groszy"), "same");
    assert.equal(same("10gr", "10 Groschen"), "same");
    assert.equal(same("1,15 zł", "1.15 zloty"), "same");
    assert.equal(same("2 M", "2 German reichsmark"), "same");
    assert.equal(same("2½ c", "2.5 cents"), "same");
    assert.equal(same("½ d", "1/2 penny"), "same");
    assert.equal(same("10 gr", "15 gr"), "different");
    assert.equal(same("10 gr", "10 zł"), "different");
  });
  it("lets one letter stand for each unit it may be", () => {
    assert.equal(same("5 F", "5 fenigów"), "same");
    assert.equal(same("5 F", "5 francs"), "same");
    assert.equal(same("5 F", "5 mark"), "different");
  });
  it("says nothing where a side has no number", () => {
    assert.equal(same(null, "10 gr"), "unknown");
    assert.equal(same("10 gr", null), "unknown");
    assert.equal(same("10 gr", "without value"), "unknown");
  });
  it("leaves a charity part out only where one side does not name it", () => {
    assert.equal(same("15+10 Pf", "15+10 Danzig pfennig"), "same");
    assert.equal(same("15 Pf", "15+10 Danzig pfennig"), "same");
    assert.equal(same("15+5 Pf", "15+10 Danzig pfennig"), "different");
  });
  it("takes the new value of a surcharge", () => {
    assert.equal(same("6 Groschen", "6 Groschen on 3 Pf"), "same");
    assert.equal(same("3 Pf", "6 Groschen on 3 Pf"), "different");
  });
  it("reads the thousands and millions of the inflation issues", () => {
    assert.equal(same("10 000 M", "10.000 mark"), "same");
    assert.equal(same("100 Tausend", "100000"), "same");
    assert.equal(same("2 Millionen Mark", "2000000 M"), "same");
    assert.deepEqual(parseFaceValue("1,15 zł")?.parts, [1.15]);
  });
});

let no = 0;
const stamp = (id: string, more: Partial<CatalogueStamp>): CatalogueStamp => ({
  id, stampNo: (no += 1), variantOf: null, name: null, denomination: null, inscriptions: null, year: null, issueName: null,
  numbers: [], colour: null, perforation: null, watermark: null, paper: null, printing: null, ...more,
});
const seen = (more: Partial<SeenStamp>): SeenStamp => ({
  value: null, year: null, overprint: null, design: null, colour: null, catalogNumber: null, ...more,
});

const CATALOGUE = prepareCatalogue([
  stamp("eagle-10", { name: "Eagle", denomination: "10 gr", year: 1924, issueName: "Eagle in wreath" }),
  stamp("eagle-10-wz", { variantOf: "eagle-10", perforation: "11½" }),
  stamp("eagle-15", { name: "Eagle", denomination: "15 gr", year: 1924, issueName: "Eagle in wreath" }),
  stamp("castle-10", { name: "Wawel castle", denomination: "10 gr", year: 1925, issueName: "Views" }),
  stamp("castle-old", { name: "Castle", denomination: "10 gr", year: 1960, issueName: "Castles" }),
  stamp("plain-eagle", { name: "Definitive", denomination: "20 gr", year: 1932, numbers: [{ vendor: "Mi", number: "PL 272" }] }),
  stamp("overprint-20", { name: "Definitive, overprint", denomination: "20 gr", year: 1932 }),
  stamp("no-value", { name: "Sailing ship", denomination: null, year: 1935, issueName: "Sea days" }),
]);
const found = (s: Partial<SeenStamp>) => stampsLikeSeen(seen(s), CATALOGUE).map((f) => f.rootId);

describe("finding the stamp", () => {
  it("never offers another face value, and puts the design and the year first", () => {
    const ids = found({ value: "10 gr", year: 1924, design: "eagle in a wreath" });
    assert.equal(ids[0], "eagle-10");
    assert.ok(!ids.includes("eagle-15"));
    assert.ok(ids.indexOf("castle-10") < ids.indexOf("castle-old") || !ids.includes("castle-old"));
  });
  it("keeps a stamp and its variants together, a variant reading what it leaves out from its umbrella", () => {
    const [first] = stampsLikeSeen(seen({ value: "10 gr", year: 1924, design: "eagle" }), CATALOGUE);
    assert.deepEqual(first.members.map((m) => m.stamp.id).sort(), ["eagle-10", "eagle-10-wz"]);
  });
  it("tells an overprinted stamp from the plain one", () => {
    assert.equal(found({ value: "20 gr", year: 1932, overprint: "overprint Zgon" })[0], "overprint-20");
    assert.equal(found({ value: "20 gr", year: 1932 })[0], "plain-eagle");
  });
  it("finds a stamp whose catalogue entry states no value", () => {
    assert.deepEqual(found({ value: "30 gr", year: 1935, design: "sailing ship" }), ["no-value"]);
  });
});

describe("settling it without a second look", () => {
  const settle = (s: Partial<SeenStamp>, sure = true) => settledStamp({ sure }, stampsLikeSeen(seen(s), CATALOGUE));
  it("takes the umbrella when one family clearly leads", () => {
    assert.equal(settle({ value: "10 gr", year: 1924, design: "eagle in a wreath" }), "eagle-10");
  });
  it("asks when the read is unsure, the lead is small or only the value fits", () => {
    assert.equal(settle({ value: "10 gr", year: 1924, design: "eagle in a wreath" }, false), null);
    assert.equal(settle({ value: "20 gr", year: 1932 }), null);
    assert.equal(settle({ value: "10 gr", year: 1924, design: "man on a horse" }), null);
    assert.equal(settle({ value: "3 gr" }), null);
  });
  it("counts the number the AI knew, without its prefix", () => {
    const [first] = stampsLikeSeen(seen({ value: "20 gr", year: 1932, catalogNumber: "272" }), CATALOGUE);
    assert.equal(first.rootId, "plain-eagle");
    assert.equal(first.best.number, true);
    assert.equal(settle({ value: "20 gr", year: 1932, catalogNumber: "272" }), "plain-eagle");
  });
});

describe("the areas a country means", () => {
  const paths = [
    { id: "pl", path: "Europe › Poland" },
    { id: "pl2", path: "Europe › Poland › Second Republic" },
    { id: "gg", path: "Europe › Poland › General Government" },
    { id: "dz", path: "Danzig" },
    { id: "de", path: "Europe › Germany" },
  ];
  it("takes the areas under it too, by its path or its end", () => {
    assert.deepEqual(areaIdsNamed("Europe › Poland", paths), ["pl", "pl2", "gg"]);
    assert.deepEqual(areaIdsNamed("poland", paths), ["pl", "pl2", "gg"]);
    assert.deepEqual(areaIdsNamed("Poland > Second Republic", paths), ["pl2"]);
    assert.deepEqual(areaIdsNamed("Europe › Poland › Third Republic", paths), ["pl", "pl2", "gg"]);
    assert.deepEqual(areaIdsNamed("France", paths), []);
  });
  it("widens to what stands around it, and not from a top area", () => {
    assert.deepEqual(areaIdsAround(["pl2"], paths), ["pl", "pl2", "gg"]);
    assert.deepEqual(areaIdsAround(["dz"], paths), []);
  });
});
