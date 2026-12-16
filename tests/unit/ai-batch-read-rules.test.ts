import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import {
  PICTURE_REF_PREFIX,
  compareEstimateMicroUsd,
  compareFigures,
  durationText,
  keepPicturesByReference,
  percentOf,
  pictureKey,
  pictureReferences,
  restorePictures,
  type PictureSource,
} from "../../src/lib/ai-suggestions/batch-read-rules";
import { batchAiChipText, batchAiSummary, noHurryCostText, type StripTileAi } from "../../src/lib/ai-suggestions/tile-ai";

// Tile reads through the Batch API (#3271; ADR-0089 §15): the conversation kept between rounds with
// its pictures by reference, the estimate shown before a run, and a comparison's figures.

const image = (data: string) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });

const conversation = (): Anthropic.MessageParam[] =>
  [
    { role: "user", content: [image("TILEBYTES"), { type: "text", text: "Read this tile." }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "view_stamps", input: { refs: ["st 4"] } }] },
    {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "st 4" }, image("STAMPBYTES")] }],
    },
  ] as unknown as Anthropic.MessageParam[];

const sources = new Map<string, PictureSource>([
  ["TILEBYTES", { tile: "tile-1" }],
  ["STAMPBYTES", { stamp: "stamp-4" }],
]);

describe("a read's conversation between rounds", () => {
  it("keeps every picture as a reference to its source, tool results' pictures included", () => {
    const kept = keepPicturesByReference(conversation(), (data) => sources.get(data));
    const text = JSON.stringify(kept);
    assert.ok(!text.includes("TILEBYTES") && !text.includes("STAMPBYTES"));
    assert.ok(text.includes(`${PICTURE_REF_PREFIX}{\\"tile\\":\\"tile-1\\"}`));
    assert.deepEqual(pictureReferences(kept).map(pictureKey), ["tile:tile-1", "stamp:stamp-4"]);
  });

  it("leaves a picture of unknown source as it is", () => {
    const kept = keepPicturesByReference(conversation(), () => undefined);
    assert.deepEqual(kept, conversation());
  });

  it("puts the pictures back, and a picture no longer there becomes a line saying so", () => {
    const kept = keepPicturesByReference(conversation(), (data) => sources.get(data));
    const restored = restorePictures(kept, (s) => ("tile" in s ? { mimeType: "image/jpeg", data: "TILEBYTES" } : null));
    const blocks = restored[0].content as unknown as { type: string; source?: { data: string } }[];
    assert.deepEqual(blocks[0], image("TILEBYTES"));
    const result = (restored[2].content as unknown as { content: unknown[] }[])[0].content;
    assert.deepEqual(result[1], { type: "text", text: "(This picture is no longer available.)" });
  });

  it("ignores a data string that only looks like a reference", () => {
    const fake = [{ role: "user", content: [image(`${PICTURE_REF_PREFIX}not json`)] }] as unknown as Anthropic.MessageParam[];
    assert.deepEqual(pictureReferences(fake), []);
    assert.deepEqual(restorePictures(fake, () => null), fake);
  });
});

describe("the estimate before a comparison", () => {
  it("uses the list figure at half price with a quarter on top while there are no live reads", () => {
    assert.equal(compareEstimateMicroUsd("claude-haiku-5-5", 100, null), Math.ceil((1_300 / 2) * 1.25 * 100));
    assert.equal(compareEstimateMicroUsd("claude-sonnet-5-5", 10, null), Math.ceil((25_000 / 2) * 1.25 * 10));
  });

  it("uses the collection's own typical read when it is dearer than the list figure", () => {
    assert.equal(compareEstimateMicroUsd("claude-haiku-5-5", 10, 4_000), Math.ceil(2_000 * 1.25 * 10));
    assert.equal(compareEstimateMicroUsd("claude-haiku-5-5", 10, 100), Math.ceil(650 * 1.25 * 10));
  });
});

describe("a comparison's figures", () => {
  it("scores the reads that answered, counts the ones that did not apart, and prices a thousand tiles", () => {
    const f = compareFigures([
      { status: "done", outcome: "first", costMicroUsd: 100 },
      { status: "done", outcome: "listed", costMicroUsd: 200 },
      { status: "done", outcome: "missed", costMicroUsd: 300 },
      { status: "no_answer", outcome: null, costMicroUsd: 400 },
      { status: "sent", outcome: null, costMicroUsd: 50 },
    ]);
    assert.deepEqual(
      { ...f },
      {
        tiles: 5,
        finished: 4,
        scored: 3,
        first: 1,
        listed: 1,
        missed: 1,
        unanswered: 1,
        costMicroUsd: 1_050,
        costPer1000MicroUsd: Math.round((1_050 / 4) * 1000),
      }
    );
  });

  it("leaves a stopped read out of the unanswered, and has no price before any read finished", () => {
    const f = compareFigures([
      { status: "canceled", outcome: null, costMicroUsd: 0 },
      { status: "waiting", outcome: null, costMicroUsd: 0 },
    ]);
    assert.equal(f.unanswered, 0);
    assert.equal(f.finished, 1);
    assert.equal(f.costPer1000MicroUsd, null);
  });

  it("says shares and times briefly", () => {
    assert.equal(percentOf(2, 3), 67);
    assert.equal(percentOf(1, 0), null);
    assert.equal(durationText(20_000), "1 min");
    assert.equal(durationText(12 * 60_000), "12 min");
    assert.equal(durationText(185 * 60_000), "3 h 5 min");
    assert.equal(durationText(120 * 60_000), "2 h");
  });
});

describe("no-hurry suggestions on the card", () => {
  const tile = (aiStatus: StripTileAi["aiStatus"]): StripTileAi => ({ state: "unidentified", hasFront: true, aiStatus, aiRows: 0 });

  it("estimates half the live figure", () => {
    assert.equal(noHurryCostText(1000, "claude-sonnet-5-5"), "About 12.50 USD at half price, back within a day");
    assert.equal(noHurryCostText(1, "claude-haiku-5-5"), "About 0.01 USD at half price, back within a day");
  });

  it("says a card's batched tiles are due within a day instead of reading them", () => {
    const sum = batchAiSummary([tile("done"), tile("batched"), tile("batched")]);
    assert.equal(sum.batched, 2);
    assert.equal(batchAiChipText(sum), "1 of 3 suggested · 2 due within a day");
    assert.equal(batchAiChipText(batchAiSummary([tile("batched"), tile("queued")])), "reading 0 of 2…");
  });
});
