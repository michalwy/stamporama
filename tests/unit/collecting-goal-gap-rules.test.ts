import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GAP_PARAM,
  gapFilterValue,
  gapListHref,
  readGapFilter,
  type GapFilter,
} from "../../src/lib/collecting-goal-gap-rules";

const line = (areaId: string, over: Partial<GapFilter["lines"][number]> = {}) => ({
  areaId,
  yearFrom: null,
  yearTo: null,
  except: false,
  checklistKinds: null,
  ...over,
});

const FILTER: GapFilter = {
  checklistKinds: ["standard"],
  lines: [
    line("area-1"),
    line("fmt_area_2", { yearFrom: 1918, yearTo: 1939 }),
    line("area3", { yearTo: 1918 }),
    line("area4", { yearFrom: 1944, checklistKinds: ["standard", "specialised"] }),
    line("area5", { except: true }),
    line("area6", { yearFrom: 1920, yearTo: 1929, except: true }),
  ],
  line: null,
};

describe("the gap filter's address (#3619)", () => {
  it("reads back what it wrote, for the whole scope and for each line", () => {
    assert.deepEqual(readGapFilter(gapFilterValue(FILTER)), FILTER);
    for (let i = 0; i < FILTER.lines.length; i += 1) {
      assert.deepEqual(readGapFilter(gapFilterValue({ ...FILTER, line: i })), { ...FILTER, line: i });
    }
  });

  it("costs a plain line little more than its id, and nothing is escaped", () => {
    assert.equal(
      gapListHref("/c/x/stamps", { checklistKinds: ["standard"], lines: [line("a1"), line("a2")], line: 1 }),
      `/c/x/stamps?areaId=all&year=all&${GAP_PARAM}=1*standard*a1*a2`
    );
    const href = gapListHref("/c/x/stamps", FILTER);
    assert.ok(!href.includes("%"), href);
    assert.deepEqual(readGapFilter(new URL(href, "http://x").searchParams.get(GAP_PARAM)), FILTER);
  });

  it("is no filter when absent or not whole", () => {
    for (const value of [
      null,
      "",
      "all",
      "all*standard",
      "all**a1",
      "all*other*a1",
      "2*standard*a1*a2",
      "-1*standard*a1",
      "x*standard*a1",
      "all*standard*.1918",
      "all*standard*a1.year",
      "all*standard*a1.0",
      "all*standard*a1.1918.1939.other",
      "all*standard*a1.1918.1939.standard.more",
    ]) {
      assert.equal(readGapFilter(value), undefined, String(value));
    }
  });
});
