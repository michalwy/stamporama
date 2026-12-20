import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assignInTurn, clearedAssignments, runBlockers, runStart } from "../../src/lib/issue-run";
import {
  aiPickFor,
  aiPickText,
  aiPlacedCounts,
  aiPlacements,
  aiRunOrder,
  aiToCheck,
  inRunOrder,
  runCanAssign,
  runStartPlacements,
  runTileAiPicks,
  type RunTileAiPick,
} from "../../src/lib/ai-suggestions/run-placements";
import type { TileCandidate } from "../../src/lib/tile-candidates";

function candidate(
  stampId: string,
  issueId: string | null,
  ai: TileCandidate["ai"] = null
): TileCandidate {
  return {
    stampId,
    stampName: `Stamp ${stampId}`,
    catalogNumbers: [stampId.toUpperCase()],
    issueId,
    collectionAreaId: "area",
    unknownVariant: false,
    parent: null,
    perforation: null,
    watermark: null,
    actsAsVariant: false,
    ai,
  };
}

function pick(
  stampId: string,
  issueId: string | null,
  likelihood: RunTileAiPick["likelihood"] = "most_likely"
): RunTileAiPick {
  return { stampId, issueId, likelihood, reason: null, label: stampId };
}

const checklist = {
  stampIds: ["s1", "s2", "s3", "s4"],
  issues: [{ id: "plants", name: "Protected Plants", year: 1962, collectionAreaId: "area" }],
};
const canAssign = (p: RunTileAiPick) => runCanAssign(checklist, p);

describe("a checklist run placed by the AI's reads (#3411)", () => {
  describe("the AI rows a tile carries", () => {
    it("keeps only the AI's rows, in the AI's order, worded for a stamp the run does not list", () => {
      const picks = runTileAiPicks([
        candidate("mine", "plants"),
        candidate("s2", "plants", { likelihood: "possible", reason: "green", rank: 1 }),
        candidate("s1", "plants", { likelihood: "most_likely", reason: "60 gr crocus", rank: 0 }),
      ]);
      assert.deepEqual(
        picks.map((p) => [p.stampId, p.likelihood, p.reason, p.label]),
        [
          ["s1", "most_likely", "60 gr crocus", "S1 — Stamp s1"],
          ["s2", "possible", "green", "S2 — Stamp s2"],
        ]
      );
    });

    it("is empty for a tile the AI has not read", () => {
      assert.deepEqual(runTileAiPicks([candidate("mine", "plants")]), []);
      assert.deepEqual(runTileAiPicks([]), []);
    });
  });

  describe("which tiles are placed", () => {
    it("places a tile on its first row when the stamp is on the checklist or its issues", () => {
      const placed = aiPlacements(
        [
          { tileId: "t1", ai: [pick("s3", "plants")] },
          // Not on the checklist, but a stamp of the issue it covers: the stamp list offers it.
          { tileId: "t2", ai: [pick("s9", "plants", "possible")] },
        ],
        canAssign
      );
      assert.deepEqual([...placed], [
        ["t1", "s3"],
        ["t2", "s9"],
      ]);
    });

    it("leaves out a tile whose first row is another issue's, never reaching down its list", () => {
      const placed = aiPlacements(
        [{ tileId: "t1", ai: [pick("x1", "other"), pick("s2", "plants", "possible")] }],
        canAssign
      );
      assert.equal(placed.size, 0);
    });

    it("leaves out a tile with no read", () => {
      assert.equal(aiPlacements([{ tileId: "t1" }, { tileId: "t2", ai: [] }], canAssign).size, 0);
    });
  });

  describe("how the run starts", () => {
    it("starts placed by the AI when any tile is placed, whatever the counts", () => {
      assert.equal(runStart(4, 4, 1), "ai");
      assert.equal(runStart(5, 12, 5), "ai");
    });

    it("keeps the counts' rule when nothing is placed", () => {
      assert.equal(runStart(4, 4, 0), "in-turn");
      assert.equal(runStart(5, 12, 0), "unassigned");
      assert.equal(runStart(5, 12), "unassigned");
    });
  });

  describe("assignments on the AI's placements", () => {
    const tiles = ["t1", "t2", "t3"];
    const placed = new Map([
      ["t1", "s3"],
      ["t3", "s1"],
    ]);

    it("puts placed tiles on their stamp and the rest on none, never on their turn", () => {
      const run = assignInTurn(tiles, checklist.stampIds, new Map(), placed);
      assert.deepEqual(
        run.map((a) => [a.tileId, a.stampId, a.corrected, a.placed ?? false]),
        [
          ["t1", "s3", false, true],
          ["t2", null, false, false],
          ["t3", "s1", false, true],
        ]
      );
      assert.deepEqual(runBlockers(run), ["t2"]);
    });

    it("lets a correction win over a placement, and clearing leave every tile without a stamp", () => {
      const corrected = assignInTurn(tiles, checklist.stampIds, new Map([["t1", "s4"]]), placed);
      assert.deepEqual(
        corrected.map((a) => [a.stampId, a.corrected, a.placed ?? false]),
        [
          ["s4", true, false],
          [null, false, false],
          ["s1", false, true],
        ]
      );
      const cleared = assignInTurn(tiles, checklist.stampIds, clearedAssignments(tiles), placed);
      assert.deepEqual(runBlockers(cleared), tiles);
    });

    it("assigns in turn again once the placements are dropped", () => {
      assert.deepEqual(
        assignInTurn(tiles, checklist.stampIds, new Map(), null).map((a) => a.stampId),
        ["s1", "s2", "s3"]
      );
    });
  });

  describe("what a row and the note say", () => {
    const picks = new Map<string, RunTileAiPick[]>([
      ["t1", [pick("s3", "plants")]],
      ["t2", [pick("s2", "plants", "possible"), pick("s4", "plants", "less_likely")]],
      ["t3", [pick("x1", "other")]],
    ]);
    const placed = new Map([
      ["t1", "s3"],
      ["t2", "s2"],
    ]);
    const run = assignInTurn(["t1", "t2", "t3"], checklist.stampIds, new Map(), placed);

    it("flags a placement the AI was less than sure of, and only a placement", () => {
      assert.equal(aiToCheck(run[0], picks.get("t1")), false);
      assert.equal(aiToCheck(run[1], picks.get("t2")), true);
      // The collector moved the tile onto the AI's second row: their answer, not a placement.
      const moved = assignInTurn(["t2"], checklist.stampIds, new Map([["t2", "s4"]]), placed)[0];
      assert.equal(aiToCheck(moved, picks.get("t2")), false);
      assert.equal(aiPickFor(picks.get("t2"), moved.stampId)?.likelihood, "less_likely");
    });

    it("counts placed, most likely, to check and without a stamp", () => {
      assert.deepEqual(
        aiPlacedCounts(run, (id) => picks.get(id)),
        { placed: 2, mostLikely: 1, toCheck: 1, withoutStamp: 1 }
      );
    });

    it("says the likelihood in the row's words", () => {
      assert.equal(aiPickText(pick("s1", null), false), "most likely");
      assert.equal(aiPickText(pick("s1", null, "possible"), true), "possible — check");
    });

    it("answers nothing for a stamp the read does not hold, or a tile with no stamp", () => {
      assert.equal(aiPickFor(picks.get("t1"), "s1"), null);
      assert.equal(aiPickFor(picks.get("t1"), null), null);
      assert.equal(aiPickFor(null, "s3"), null);
    });
  });
});

describe("aiRunOrder (#3417)", () => {
  const sequence = ["fi1223", "fi1224", "fi1225"];

  it("puts a set that sits backwards on the card into catalogue order", () => {
    const placed = new Map([
      ["t12", "fi1225"],
      ["t13", "fi1224"],
      ["t14", "fi1223"],
    ]);
    assert.deepEqual(aiRunOrder(["t12", "t13", "t14"], placed, sequence), ["t14", "t13", "t12"]);
  });

  it("keeps the tick order between two tiles on one stamp", () => {
    const placed = new Map([
      ["a", "fi1225"],
      ["b", "fi1223"],
      ["c", "fi1225"],
    ]);
    assert.deepEqual(aiRunOrder(["a", "b", "c"], placed, sequence), ["b", "a", "c"]);
  });

  it("puts a stamp of a covered issue outside the sequence after it, and tiles without a stamp last", () => {
    const placed = new Map([
      ["none", ""],
      ["other", "fi9999"],
      ["last", "fi1225"],
      ["first", "fi1223"],
    ]);
    placed.delete("none");
    assert.deepEqual(aiRunOrder(["none", "other", "last", "first"], placed, sequence), [
      "first",
      "last",
      "other",
      "none",
    ]);
  });

  it("leaves a run with no placement in tick order", () => {
    assert.deepEqual(aiRunOrder(["x", "y"], new Map(), sequence), ["x", "y"]);
  });
});

describe("inRunOrder (#3417)", () => {
  const items = [{ tileId: "a" }, { tileId: "b" }, { tileId: "c" }];

  it("orders the pieces by the given tile ids", () => {
    assert.deepEqual(
      inRunOrder(items, ["c", "a", "b"]).map((i) => i.tileId),
      ["c", "a", "b"]
    );
  });

  it("keeps the pieces as they are with no order, and unnamed ones after the named", () => {
    assert.deepEqual(inRunOrder(items, null).map((i) => i.tileId), ["a", "b", "c"]);
    assert.deepEqual(
      inRunOrder(items, ["b"]).map((i) => i.tileId),
      ["b", "a", "c"]
    );
  });
});

describe("runStartPlacements (#3433)", () => {
  const tiles = [
    { tileId: "t1", ai: [pick("s3", "plants")] },
    { tileId: "t2", ai: [pick("s1", "plants")] },
    { tileId: "t3", ai: [pick("s2", "plants")] },
    { tileId: "t4", ai: [pick("s4", "plants")] },
  ];
  const tileIds = tiles.map((t) => t.tileId);
  const sequence = checklist.stampIds;

  it("places the tiles of a run opened from an AI action, in catalogue order", () => {
    const placed = runStartPlacements(tiles, canAssign, true);
    assert.deepEqual([...placed], [
      ["t1", "s3"],
      ["t2", "s1"],
      ["t3", "s2"],
      ["t4", "s4"],
    ]);
    assert.equal(runStart(tiles.length, sequence.length, placed.size), "ai");
    assert.deepEqual(aiRunOrder(tileIds, placed, sequence), ["t2", "t3", "t1", "t4"]);
  });

  it("places nothing on a checklist picked by hand: the run starts as before #3411, in tick order", () => {
    const placed = runStartPlacements(tiles, canAssign, false);
    assert.equal(placed.size, 0);
    // As many tiles as stamps: in turn, the tiles taking the checklist's stamps in tick order.
    assert.equal(runStart(tiles.length, sequence.length, placed.size), "in-turn");
    assert.deepEqual(
      assignInTurn(tileIds, sequence, new Map(), null).map((a) => [a.tileId, a.stampId]),
      [
        ["t1", "s1"],
        ["t2", "s2"],
        ["t3", "s3"],
        ["t4", "s4"],
      ]
    );
    assert.deepEqual(aiRunOrder(tileIds, placed, sequence), tileIds);
    // A scattering of the set: unassigned, whatever the reads say.
    const two = runStartPlacements(tiles.slice(0, 2), canAssign, false);
    assert.equal(runStart(2, sequence.length, two.size), "unassigned");
  });
});
