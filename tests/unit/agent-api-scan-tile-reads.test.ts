import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { callOperationTool, pinnedReach } from "../../src/lib/agent-api/mcp";
import {
  agentPerforation,
  agentTileState,
  dbStatesFor,
  isOpenDbState,
  missingParents,
  parseShortlistEntry,
  pictureEdge,
  profileRowScale,
  scoreShortlist,
  scoreTotals,
  tileBoxMm,
  variantRoots,
} from "../../src/lib/agent-api/scan-tile-reads";
import { ApiError } from "../../src/lib/agent-api/errors";
import { ImageAnswer, type Operation } from "../../src/lib/agent-api/types";

// Scan tiles for the assistant (#3158): the states as an agent reads them, the cut box in
// millimetres, a picture answer as MCP draws it, and the scoring of a blind shortlist — the figure
// the accuracy pilot reports.

describe("a tile's state, as the agent reads it (#3158)", () => {
  it("speaks the screen's words, not the column's", () => {
    assert.equal(agentTileState("unidentified"), "waiting");
    assert.equal(agentTileState("parked"), "set_aside");
    assert.equal(agentTileState("consumed"), "identified");
    assert.equal(agentTileState("discarded"), "discarded");
  });

  it("filters open tiles by default, and refuses a word it does not know with the accepted ones", () => {
    assert.deepEqual(dbStatesFor("open"), ["unidentified", "parked"]);
    assert.deepEqual(dbStatesFor("identified"), ["consumed"]);
    assert.equal(dbStatesFor("any"), null);
    assert.throws(
      () => dbStatesFor("parked"),
      (error: unknown) => error instanceof ApiError && (error.accepted ?? []).includes("set_aside")
    );
  });

  it("lets a shortlist be written on a waiting or set-aside tile only", () => {
    assert.equal(isOpenDbState("unidentified"), true);
    assert.equal(isOpenDbState("parked"), true);
    assert.equal(isOpenDbState("consumed"), false);
    assert.equal(isOpenDbState("discarded"), false);
  });
});

describe("the cut box in millimetres (#3158)", () => {
  const at1200 = { x: 1200, y: 1200 };

  it("converts the box at the scan's scale, to one decimal", () => {
    // 1181 px at 1200 dpi = 24.997 mm; 1417 px = 29.993 mm.
    assert.deepEqual(tileBoxMm({ w: 1181, h: 1417 }, 0, at1200), { width: 25, height: 30 });
  });

  it("swaps width and height for a side turned a quarter, so the size is the stamp's as it stands", () => {
    assert.deepEqual(tileBoxMm({ w: 1181, h: 1417 }, 90, at1200), { width: 30, height: 25 });
    assert.deepEqual(tileBoxMm({ w: 1181, h: 1417 }, 180, at1200), { width: 25, height: 30 });
  });

  it("converts each axis at its own calibrated resolution", () => {
    assert.deepEqual(tileBoxMm({ w: 1200, h: 1200 }, 0, { x: 1200, y: 600 }), { width: 25.4, height: 50.8 });
  });

  it("says nothing without a scale or a box", () => {
    assert.equal(tileBoxMm({ w: 100, h: 100 }, 0, null), null);
    assert.equal(tileBoxMm({ w: null, h: 100 }, 0, at1200), null);
    assert.equal(tileBoxMm({ w: 0, h: 100 }, 0, at1200), null);
  });

  it("reads a profile's calibration first, then its nominal resolution", () => {
    assert.deepEqual(profileRowScale({ nominalDpi: 1200, calibratedDpiX: "1195.5", calibratedDpiY: 1198 }), {
      x: 1195.5,
      y: 1198,
    });
    assert.deepEqual(profileRowScale({ nominalDpi: 600, calibratedDpiX: null, calibratedDpiY: null }), { x: 600, y: 600 });
    assert.equal(profileRowScale(null), null);
  });
});

describe("a tile's perforation, as the agent reads it (#3805)", () => {
  const gauge = (value: number, sure = true) => ({ kind: "gauge", gauge: value, sure }) as const;

  it("gives the catalogue's form, what was measured and how far to rely on it", () => {
    assert.deepEqual(
      agentPerforation({ kind: "gauge", horizontal: gauge(12.482), vertical: gauge(13.017), type: "comb_or_harrow" }),
      { status: "read", value: "12½ x 13", horizontal: 12.48, vertical: 13.02, type: "comb_or_harrow" }
    );
    assert.deepEqual(agentPerforation({ kind: "gauge", horizontal: gauge(12.5, false), vertical: { kind: "unread" }, type: null }), {
      status: "rough",
      value: "12½ x ?",
      horizontal: 12.5,
    });
    assert.deepEqual(agentPerforation({ kind: "imperforate", sure: true }), { status: "read", value: "imperf" });
  });

  it("tells the collector's word from the app's, and a picture that says nothing from one not measured", () => {
    assert.deepEqual(
      agentPerforation({ kind: "corrected", text: "comb 11½ x 11", value: { kind: "gauge", horizontal: 11.5, vertical: 11, type: "comb" } }),
      { status: "corrected", value: "comb 11½ x 11" }
    );
    assert.deepEqual(agentPerforation({ kind: "unreadable" }), { status: "unreadable" });
    assert.equal(agentPerforation({ kind: "unmeasured", reason: "no_scale" }), null);
  });
});

describe("a picture's size (#3158)", () => {
  const bounds = { min: 200, max: 1568, fallback: 1000 };

  it("defaults, and refuses outside its bounds rather than clamping", () => {
    assert.equal(pictureEdge(null, bounds), 1000);
    assert.equal(pictureEdge(600, bounds), 600);
    assert.throws(() => pictureEdge(100, bounds), ApiError);
    assert.throws(() => pictureEdge(2000, bounds), ApiError);
  });
});

describe("a picture answer, as MCP draws it (#3158)", () => {
  const pictures: Operation = {
    name: "show_pictures",
    method: "GET",
    path: "/pictures",
    description: "Fixture.",
    writes: false,
    parameters: [],
    result: { kind: "object", description: "Fixture." },
    handler: async () =>
      new ImageAnswer({ stamps: 2 }, [
        { mimeType: "image/webp", data: "AAAA", label: "st 1 · Mi 300" },
        { mimeType: "image/jpeg", data: "BBBB" },
      ]),
  };

  it("draws the caption, then each picture after its label", async () => {
    const result = await callOperationTool(
      {
        operations: [pictures],
        appVersion: "test",
        ownerId: "owner-1",
        reach: pinnedReach({ id: "collection-1", slug: "main", name: "Main" }),
        assertScope: () => {},
      },
      "show_pictures",
      {}
    );
    assert.deepEqual(result.content, [
      { type: "text", text: JSON.stringify({ stamps: 2 }) },
      { type: "text", text: "st 1 · Mi 300" },
      { type: "image", data: "AAAA", mimeType: "image/webp" },
      { type: "image", data: "BBBB", mimeType: "image/jpeg" },
    ]);
  });

  it("answers REST as JSON: the caption's fields and the pictures", () => {
    const answer = new ImageAnswer({ tileId: "t1" }, [{ mimeType: "image/webp", data: "AAAA" }]);
    assert.deepEqual(JSON.parse(JSON.stringify(answer)), {
      tileId: "t1",
      pictures: [{ mimeType: "image/webp", data: "AAAA" }],
    });
  });
});

describe("a blind shortlist, scored (#3158)", () => {
  it("reads an entry's tile and its stamps, best first", () => {
    assert.deepEqual(parseShortlistEntry("tile_id=t1; stamps=st 12, Mi 300 ,st 4"), {
      ok: true,
      tileId: "t1",
      stamps: ["st 12", "Mi 300", "st 4"],
    });
  });

  it("refuses an entry with no tile, no stamps, an unknown field or too long a list", () => {
    assert.equal(parseShortlistEntry("stamps=st 1").ok, false);
    assert.equal(parseShortlistEntry("tile_id=t1").ok, false);
    assert.equal(parseShortlistEntry("tile_id=t1; stamp=st 1").ok, false);
    assert.equal(parseShortlistEntry("tile_id=t1; tile_id=t2; stamps=st 1").ok, false);
    const eleven = Array.from({ length: 11 }, (_, i) => `st ${i + 1}`).join(", ");
    assert.equal(parseShortlistEntry(`tile_id=t1; stamps=${eleven}`).ok, false);
  });

  // A tree: umbrella U with variants Ua and Ub; Ua has a sub-variant Ua1. X stands alone.
  const parentOf = new Map<string, string | null>([
    ["U", null],
    ["Ua", "U"],
    ["Ub", "U"],
    ["Ua1", "Ua"],
    ["X", null],
  ]);
  const rootOf = variantRoots(parentOf);

  it("ranks the exact stamp and, apart from it, the first stamp of its variant tree", () => {
    assert.deepEqual(scoreShortlist(["X", "Ub", "Ua1"], new Set(["Ua1"]), rootOf), { exactRank: 3, treeRank: 2 });
    assert.deepEqual(scoreShortlist(["Ua1"], new Set(["Ua1"]), rootOf), { exactRank: 1, treeRank: 1 });
    assert.deepEqual(scoreShortlist(["X"], new Set(["Ua"]), rootOf), { exactRank: null, treeRank: null });
  });

  it("counts any stamp of a copy's candidate set as the answer", () => {
    assert.deepEqual(scoreShortlist(["X", "Ub"], new Set(["Ua", "Ub"]), rootOf), { exactRank: 2, treeRank: 2 });
  });

  it("totals the lists with the answer in the top 1, 3 and 5, with the share", () => {
    const totals = scoreTotals([
      { exactRank: 1, treeRank: 1 },
      { exactRank: 4, treeRank: 2 },
      { exactRank: null, treeRank: 5 },
      { exactRank: null, treeRank: null },
    ]);
    assert.equal(totals.scored, 4);
    assert.deepEqual(totals.exact, {
      top1: { count: 1, percent: 25 },
      top3: { count: 1, percent: 25 },
      top5: { count: 2, percent: 50 },
    });
    assert.deepEqual(totals.tree, {
      top1: { count: 1, percent: 25 },
      top3: { count: 2, percent: 50 },
      top5: { count: 3, percent: 75 },
    });
    assert.deepEqual(scoreTotals([]).exact.top1, { count: 0, percent: 0 });
  });

  it("names the parents still to load, a generation at a time", () => {
    assert.deepEqual(missingParents(new Map([["Ua1", "Ua"]])), ["Ua"]);
    assert.deepEqual(missingParents(parentOf), []);
  });
});
