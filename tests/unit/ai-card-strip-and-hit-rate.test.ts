import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readOutcome } from "../../src/lib/ai-suggestions/shortlist-rules";
import {
  batchAiChipText,
  batchAiSummary,
  suggestCostText,
  tileAiBadgeText,
  waitsForAi,
  type AiSuggestionStatus,
  type StripTileAi,
} from "../../src/lib/ai-suggestions/tile-ai";
import { aiHitRate } from "../../src/lib/ai-suggestions/status-text";

// What the card strip says about the AI's reads, what the card menu sends and estimates, and how a
// read is scored against the collector's own identification (#3182; ADR-0089).

const tile = (aiStatus: AiSuggestionStatus | null, over: Partial<StripTileAi> = {}): StripTileAi => ({
  state: "unidentified",
  hasFront: true,
  aiStatus,
  aiRows: aiStatus === "done" ? 3 : 0,
  ...over,
});

describe("the card's chip", () => {
  it("says how many of the card's tiles are suggested, counting none-fits as suggested", () => {
    const sum = batchAiSummary([tile("done"), tile("done"), tile("nothing")]);
    assert.deepEqual(sum, { total: 3, suggested: 3, reading: 0, batched: 0, paused: 0, waiting: 0, started: true });
    assert.equal(batchAiChipText(sum), "3 of 3 suggested");
  });

  it("reads as progress while tiles are in line or being read", () => {
    const sum = batchAiSummary([tile("done"), tile("running"), tile("queued"), tile("queued")]);
    assert.equal(sum.reading, 3);
    assert.equal(batchAiChipText(sum), "reading 1 of 4…");
  });

  it("keeps a tile identified after its read in the count, and leaves out settled tiles never read", () => {
    const sum = batchAiSummary([
      tile("done", { state: "consumed", aiRows: 0 }),
      tile(null, { state: "consumed" }),
      tile(null, { state: "discarded" }),
      tile("queued", { state: "consumed" }),
      tile(null, { state: "parked" }),
      tile("done"),
    ]);
    assert.equal(sum.total, 2);
    assert.equal(batchAiChipText(sum), "2 of 2 suggested");
  });

  it("counts a waiting tile with no read in the total, and says when the card is paused", () => {
    const sum = batchAiSummary([tile("done"), tile(null), tile("paused"), tile("failed"), tile("skipped")]);
    assert.deepEqual(sum, { total: 5, suggested: 1, reading: 0, batched: 0, paused: 1, waiting: 4, started: true });
    assert.equal(batchAiChipText(sum), "1 of 5 suggested · paused");
  });

  it("says nothing on a card no tile of which was ever sent", () => {
    assert.equal(batchAiChipText(batchAiSummary([tile(null), tile(null)])), null);
    assert.equal(batchAiChipText(batchAiSummary([tile("skipped")])), null);
    assert.equal(batchAiChipText(batchAiSummary([])), null);
  });

  it("leaves out a tile with no front picture to read", () => {
    const sum = batchAiSummary([tile("done"), tile(null, { hasFront: false })]);
    assert.equal(sum.total, 1);
  });
});

describe("a tile's badge on the strip", () => {
  it("counts the stamps on its AI shortlist as it stands now", () => {
    assert.equal(tileAiBadgeText(tile("done", { aiRows: 3 })), "3");
    assert.equal(tileAiBadgeText(tile("done", { aiRows: 1 })), "1");
  });

  it("says none fits, or that it is being read", () => {
    assert.equal(tileAiBadgeText(tile("nothing")), "none fits");
    assert.equal(tileAiBadgeText(tile("queued")), "…");
    assert.equal(tileAiBadgeText(tile("running")), "…");
  });

  it("is silent once every AI row is ruled out, and on a tile never read, failed or paused", () => {
    assert.equal(tileAiBadgeText(tile("done", { aiRows: 0 })), null);
    for (const status of [null, "failed", "paused", "skipped"] as const) {
      assert.equal(tileAiBadgeText(tile(status)), null, String(status));
    }
  });

  it("is silent on a settled or set-aside tile, which says what became of it instead", () => {
    for (const state of ["consumed", "discarded", "parked"]) {
      assert.equal(tileAiBadgeText(tile("done", { state })), null, state);
    }
  });
});

describe("Suggest for waiting tiles", () => {
  it("sends the tiles still without a shortlist and not in line for one", () => {
    assert.equal(waitsForAi(tile(null)), true);
    assert.equal(waitsForAi(tile("failed")), true);
    assert.equal(waitsForAi(tile("paused")), true);
    assert.equal(waitsForAi(tile("skipped")), true);
    for (const status of ["done", "nothing", "queued", "running"] as const) {
      assert.equal(waitsForAi(tile(status)), false, status);
    }
  });

  it("never sends a tile identified, discarded or set aside, or one with no front", () => {
    for (const state of ["consumed", "discarded", "parked"]) {
      assert.equal(waitsForAi(tile(null, { state })), false, state);
    }
    assert.equal(waitsForAi(tile(null, { hasFront: false })), false);
  });

  it("counts the same tiles the chip calls waiting", () => {
    const tiles = [tile(null), tile("failed"), tile("done"), tile("queued"), tile(null, { state: "parked" })];
    assert.equal(tiles.filter(waitsForAi).length, batchAiSummary(tiles).waiting);
  });

  it("estimates the cost from the chosen model's figure per 1000 tiles", () => {
    assert.equal(suggestCostText(34, "claude-haiku-5-5"), "About 0.04 USD with Haiku 5.5");
    assert.equal(suggestCostText(1000, "claude-haiku-5-5"), "About 1.30 USD with Haiku 5.5");
    assert.equal(suggestCostText(34, "claude-sonnet-5-6"), "About 0.85 USD with Sonnet 5.6");
  });

  it("never estimates nothing for a card of a few tiles", () => {
    assert.equal(suggestCostText(1, "claude-haiku-5-5"), "About 0.01 USD with Haiku 5.5");
  });
});

describe("a read scored against the collector's pick", () => {
  const loose = (stampId: string, parentId: string | null = null) => [{ stampId, parentId }];

  it("is first when the first row is the stamp picked", () => {
    assert.equal(readOutcome(["a", "b", "c"], loose("a")), "first");
  });

  it("is listed when the stamp is on the list but not first", () => {
    assert.equal(readOutcome(["a", "b", "c"], loose("c")), "listed");
  });

  it("is missed when the stamp is not on the list, or nothing fitted", () => {
    assert.equal(readOutcome(["a", "b"], loose("z")), "missed");
    assert.equal(readOutcome([], loose("a")), "missed");
  });

  it("counts naming the umbrella of the variant picked as right", () => {
    // The model is told to name the main stamp when the picture cannot settle the variant.
    assert.equal(readOutcome(["umbrella", "x"], loose("variant-a", "umbrella")), "first");
    assert.equal(readOutcome(["x", "umbrella"], loose("variant-a", "umbrella")), "listed");
  });

  it("does not count a suggested variant as right when its umbrella or a sibling was picked", () => {
    assert.equal(readOutcome(["variant-a"], loose("umbrella")), "missed");
    assert.equal(readOutcome(["variant-a"], loose("variant-b", "umbrella")), "missed");
  });

  it("matches a piece of several stamps by any of them", () => {
    const piece = [
      { stampId: "low", parentId: null },
      { stampId: "high", parentId: null },
    ];
    assert.equal(readOutcome(["high", "other"], piece), "first");
    assert.equal(readOutcome(["other", "low"], piece), "listed");
  });
});

describe("the month's hit rate on the settings page", () => {
  it("is the mockup's sentence in figures, whole percentages", () => {
    assert.deepEqual(aiHitRate({ identified: 598, firstRight: 551, onList: 587 }), {
      identified: 598,
      firstRight: 551,
      onList: 587,
      firstPct: "92%",
      onListPct: "98%",
    });
  });

  it("says nothing until a tile read that month has been identified", () => {
    assert.equal(aiHitRate({ identified: 0, firstRight: 0, onList: 0 }), null);
  });

  it("rounds half up and reaches a hundred", () => {
    assert.equal(aiHitRate({ identified: 8, firstRight: 1, onList: 8 })?.firstPct, "13%");
    assert.equal(aiHitRate({ identified: 8, firstRight: 1, onList: 8 })?.onListPct, "100%");
  });
});
