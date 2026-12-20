import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aiGroupCardsText,
  aiGroupOtherCards,
  aiGroupsChipText,
  aiGroupsOnCard,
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
      {
        kind: "one-stamp",
        stampId: "s1",
        label: "s1",
        tileIds: ["t0", "t1", "t2"],
        cards: [{ card: 0, tiles: 3 }],
        mostLikely: 3,
      },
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

describe("sets across an order's cards (#3418)", () => {
  const on = (card: number, position: number, stampId: string | null, issueId: string | null = "amph"): AiGroupTile => ({
    ...tile(position, stampId, issueId),
    tileId: `b${card}t${position}`,
    card,
  });
  // Protected Amphibians and Reptiles: 3 tiles on card 1, 2 on card 2; a lone horse on each card.
  const tiles = [
    on(2, 1, "a5"),
    on(1, 12, "a1"),
    on(1, 3, "h1", "horses"),
    on(2, 0, "a4"),
    on(1, 14, "a3"),
    on(1, 13, "a2"),
    on(2, 7, "h2", "horses"),
    on(2, 9, null),
    on(1, 20, "w1", "well"),
  ];
  const all = aiRunGroups(tiles);

  it("makes one set of a set that runs over two cards, card by card in card order", () => {
    const amph = all.groups.find((g) => g.kind === "set" && g.issueId === "amph");
    assert.deepEqual(amph?.tileIds, ["b1t12", "b1t13", "b1t14", "b2t0", "b2t1"]);
    assert.deepEqual(amph?.cards, [
      { card: 1, tiles: 3 },
      { card: 2, tiles: 2 },
    ]);
    assert.equal(aiGroupCardsText(amph!), "Batch 1 · 3 · Batch 2 · 2");
    assert.deepEqual(aiGroupOtherCards(amph!, 1), [{ card: 2, tiles: 2 }]);
  });

  it("joins a tile that is alone on its card to its issue's tiles on another card", () => {
    const horses = all.groups.find((g) => g.kind === "set" && g.issueId === "horses");
    assert.deepEqual(horses?.tileIds, ["b1t3", "b2t7"]);
    assert.equal(aiGroupCardsText(horses!), "Batch 1 · 1 · Batch 2 · 1");
    assert.deepEqual(all.alone, ["b1t20"]);
    assert.deepEqual(
      all.groups.map((g) => g.tileIds[0]),
      ["b1t3", "b1t12"]
    );
  });

  it("shows a card the groups that touch it, its own lone tiles and its unanswered ones", () => {
    const card2 = aiGroupsOnCard(all, 2, tiles.filter((t) => t.card === 2));
    assert.deepEqual(
      card2.groups.map((g) => g.tileIds.length),
      [2, 5]
    );
    assert.deepEqual(card2.alone, []);
    assert.equal(card2.unanswered, 1);
    const card1 = aiGroupsOnCard(all, 1, tiles.filter((t) => t.card === 1));
    assert.deepEqual(card1.alone, ["b1t20"]);
    assert.equal(card1.unanswered, 0);
  });

  it("names the chip for the order's band", () => {
    assert.equal(aiGroupsChipText(all.groups, "all"), "2 sets in all scans");
    assert.equal(aiGroupsChipText(all.groups), "2 sets on this card");
  });
});
