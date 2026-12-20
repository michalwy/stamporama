import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aiGroupsChipText,
  aiRunGroups,
  aiSetChecklists,
  aiSetCountText,
  aiTickedHint,
  aiTickedIsSet,
  type AiGroupTile,
} from "../../src/lib/ai-suggestions/run-groups";

function tile(
  position: number,
  stampId: string | null,
  issueId: string | null = "plants",
  likelihood: "most_likely" | "possible" | "less_likely" = "most_likely"
): AiGroupTile {
  return {
    tileId: `t${position}`,
    position,
    first: stampId ? { stampId, issueId, likelihood, label: stampId } : null,
  };
}

describe("the sets a card's AI reads make (#3412)", () => {
  it("groups tiles by the issue of their first row, in card order", () => {
    const { groups, alone, unanswered } = aiRunGroups([
      tile(5, "p3"),
      tile(0, "n1", "north"),
      tile(3, "p1"),
      tile(1, "n2", "north"),
      tile(4, "p2", "plants", "possible"),
    ]);
    assert.deepEqual(
      groups.map((g) => (g.kind === "set" ? [g.issueId, g.tileIds, g.stampIds, g.mostLikely] : g)),
      [
        ["north", ["t0", "t1"], ["n1", "n2"], 2],
        ["plants", ["t3", "t4", "t5"], ["p1", "p2", "p3"], 2],
      ]
    );
    assert.deepEqual(alone, []);
    assert.equal(unanswered, 0);
  });

  it("makes a one-stamp group of tiles on one stamp that make no set", () => {
    const { groups } = aiRunGroups([tile(0, "s1", "other"), tile(1, "s1", "other"), tile(2, "s1", "other")]);
    assert.deepEqual(groups, [
      { kind: "one-stamp", stampId: "s1", label: "s1", tileIds: ["t0", "t1", "t2"], mostLikely: 3 },
    ]);
  });

  it("keeps a repeated stamp inside its set", () => {
    const { groups } = aiRunGroups([tile(0, "p1"), tile(1, "p1"), tile(2, "p2")]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].kind, "set");
    assert.deepEqual(groups[0].tileIds, ["t0", "t1", "t2"]);
  });

  it("leaves a lone tile of its issue on its own, and counts tiles with no answer", () => {
    const { groups, alone, unanswered } = aiRunGroups([
      tile(0, "p1"),
      tile(1, "p2"),
      tile(2, "w1", "well"),
      tile(3, null),
      tile(4, "x", null),
    ]);
    assert.equal(groups.length, 1);
    assert.deepEqual(alone, ["t2", "t4"]);
    assert.equal(unanswered, 1);
  });

  it("groups a stamp on no issue only with itself", () => {
    const { groups } = aiRunGroups([tile(0, "x", null), tile(1, "y", null), tile(2, "x", null)]);
    assert.deepEqual(
      groups.map((g) => [g.kind, g.tileIds]),
      [["one-stamp", ["t0", "t2"]]]
    );
  });
});

describe("the checklist a set opens on (#3412)", () => {
  const checklists = [
    { id: "single", name: "Single", stampIds: ["a", "b", "c"] },
    { id: "label", name: "With label", stampIds: ["a", "c", "d", "e"] },
    { id: "pairs", name: "Pairs", stampIds: ["x"] },
  ];

  it("picks the one holding most of the suggested stamps", () => {
    const { chosenId, options } = aiSetChecklists(["c", "d", "e"], checklists);
    assert.equal(chosenId, "label");
    assert.deepEqual(
      options.map((o) => [o.id, o.picked, o.size]),
      [
        ["single", 1, 3],
        ["label", 3, 4],
        ["pairs", 0, 1],
      ]
    );
  });

  it("takes the first in the issue's order on a tie", () => {
    assert.equal(aiSetChecklists(["a", "c"], checklists).chosenId, "single");
  });

  it("chooses none when no checklist holds a suggested stamp, or there is none", () => {
    assert.equal(aiSetChecklists(["z"], checklists).chosenId, null);
    assert.equal(aiSetChecklists(["a"], []).chosenId, null);
  });
});

describe("what the band says (#3412)", () => {
  it("counts sets on the chip, and same-stamp groups when there is no set", () => {
    const sets = aiRunGroups([tile(0, "p1"), tile(1, "p2"), tile(2, "n1", "north"), tile(3, "n2", "north")]);
    assert.equal(aiGroupsChipText(sets.groups), "2 sets on this card");
    const same = aiRunGroups([tile(0, "s", "o"), tile(1, "s", "o")]);
    assert.equal(aiGroupsChipText(same.groups), "1 same-stamp group on this card");
    assert.equal(aiGroupsChipText([]), null);
  });

  it("says tiles to stamps, on the checklist and whether each is once", () => {
    const group = { tileIds: ["t1", "t2", "t3"], stampIds: ["a", "b", "c"] };
    assert.equal(aiSetCountText(group, { picked: 3, size: 12 }), "3 tiles → 3 of 12 stamps, each once");
    assert.equal(
      aiSetCountText({ tileIds: ["t1", "t2"], stampIds: ["a"] }, null),
      "2 tiles → 1 stamp"
    );
  });
});

describe("the picker's line for tiles ticked by hand (#3413)", () => {
  it("names the issue most of the ticked tiles' reads agree on, and the rest", () => {
    const hint = aiTickedHint([
      tile(18, "b1", "pers"),
      tile(19, "b2", "pers"),
      tile(23, "w1", "well"),
      tile(20, "b3", "pers"),
      tile(30, null),
    ]);
    assert.deepEqual(hint, {
      issueId: "pers",
      agree: 3,
      total: 5,
      stampIds: ["b1", "b2", "b3"],
      others: [
        { position: 23, label: "w1" },
        { position: 30, label: null },
      ],
    });
  });

  it("takes the first issue met on a tie", () => {
    const hint = aiTickedHint([tile(0, "a1", "a"), tile(1, "b1", "b"), tile(2, "a2", "a"), tile(3, "b2", "b")]);
    assert.equal(hint?.issueId, "a");
  });

  it("says nothing when fewer than two tiles agree, or none was read", () => {
    assert.equal(aiTickedHint([tile(0, "a1", "a"), tile(1, "b1", "b")]), null);
    assert.equal(aiTickedHint([tile(0, null), tile(1, null)]), null);
    assert.equal(aiTickedHint([tile(0, "x", null), tile(1, "x", null)]), null);
  });
});

describe("the ticked tiles' dialog names a set (#3420)", () => {
  it("only when the agreeing reads are different stamps of the issue", () => {
    const set = aiTickedHint([tile(0, "a1", "a"), tile(1, "a2", "a")]);
    const same = aiTickedHint([tile(0, "a1", "a"), tile(1, "a1", "a")]);
    assert.ok(set && aiTickedIsSet(set));
    assert.ok(same && !aiTickedIsSet(same));
  });
});
