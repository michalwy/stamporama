import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AI_SEARCH_PICTURES,
  AI_SYSTEM_PROMPT,
  AI_TOOLS,
  READING_PICTURE_TEXT,
  readProgressText,
} from "../../src/lib/ai-suggestions/shortlist-rules";
import { aiShortlistState, type TileAiRead, type TileAiSettings } from "../../src/lib/ai-suggestions/tile-ai";
import { clearReadProgress, readProgress, setReadProgress } from "../../src/lib/ai-suggestions/progress";
import {
  followedTileIds,
  parseFollowedTileIds,
  patchTileAiReads,
} from "../../src/lib/ai-suggestions/follow-reads";
import { aiTypicalReadText, medianMs } from "../../src/lib/ai-suggestions/status-text";
import type { ScansData, ScanTileData, TileAiReadsRow } from "../../src/lib/scan-sheets";

// AI tile reads that answer sooner and say what they are doing (#3191).

describe("what a read is doing, in one line", () => {
  it("starts on the picture", () => {
    assert.equal(READING_PICTURE_TEXT, "reading the picture…");
  });

  it("names a search by its words, its area by the last two parts, and its years", () => {
    assert.equal(
      readProgressText([
        {
          name: "search_catalogue",
          input: { text: "uhlan", area: "Europe › Poland › Second Republic", year_from: 1919, year_to: 1921 },
        },
      ]),
      "searching “uhlan” in Poland › Second Republic, 1919–1921…"
    );
    assert.equal(readProgressText([{ name: "search_catalogue", input: { text: "Mi 200" } }]), "searching “Mi 200”…");
    assert.equal(
      readProgressText([{ name: "search_catalogue", input: { area: "Poland", year_from: 1920, year_to: 1920 } }]),
      "searching Poland, 1920…"
    );
    assert.equal(readProgressText([{ name: "search_catalogue", input: { year_to: 1900 } }]), "searching up to 1900…");
  });

  it("names a browse and a look", () => {
    assert.equal(
      readProgressText([{ name: "browse_issues", input: { area: "Poland", year_from: 1919 } }]),
      "browsing the issues of Poland, from 1919…"
    );
    assert.equal(
      readProgressText([{ name: "view_stamps", input: { refs: ["st 1", "st 2", "st 3"] } }]),
      "comparing 3 catalogue pictures…"
    );
    assert.equal(readProgressText([{ name: "view_stamps", input: { refs: ["st 1"] } }]), "comparing 1 catalogue picture…");
  });

  it("joins the calls of one turn, says a repeat once, and has nothing to say for the answer", () => {
    assert.equal(
      readProgressText([
        { name: "search_catalogue", input: { text: "uhlan" } },
        { name: "browse_issues", input: { area: "Poland", year_from: 1919, year_to: 1921 } },
        { name: "search_catalogue", input: { text: "uhlan" } },
      ]),
      "searching “uhlan”; browsing the issues of Poland, 1919–1921…"
    );
    assert.equal(readProgressText([{ name: "submit_shortlist", input: { reads: "", candidates: [] } }]), null);
    assert.equal(readProgressText([]), null);
  });

  it("stays one short line however much the model asked for", () => {
    const text = readProgressText(
      Array.from({ length: 6 }, (_, i) => ({ name: "search_catalogue", input: { text: `a long inscription number ${i}` } }))
    );
    assert.ok(text && text.length <= 140, text ?? "");
    assert.ok(text?.endsWith("…"));
  });
});

describe("fewer rounds", () => {
  it("asks the model for its independent calls together, and says a narrow search brings pictures", () => {
    assert.match(AI_SYSTEM_PROMPT, /as few rounds as you can/);
    assert.match(AI_SYSTEM_PROMPT, /together, in one turn/);
    assert.match(AI_SYSTEM_PROMPT, /three stamps or fewer brings their pictures/);
    const search = AI_TOOLS.find((t) => t.name === "search_catalogue");
    assert.match(search?.description ?? "", /three stamps or fewer, their catalogue pictures come with the answer/);
    assert.equal(AI_SEARCH_PICTURES, 3);
  });
});

describe("the progress of a read, in the app's process", () => {
  it("is set, read and cleared per tile", () => {
    setReadProgress("t-progress-1", "searching “uhlan”…", 1_000);
    assert.equal(readProgress("t-progress-1", 2_000), "searching “uhlan”…");
    assert.equal(readProgress("t-progress-2", 2_000), null);
    clearReadProgress("t-progress-1");
    assert.equal(readProgress("t-progress-1", 2_000), null);
  });

  it("drops a line left behind by a read that never cleared it", () => {
    setReadProgress("t-progress-3", "comparing 2 catalogue pictures…", 0);
    assert.equal(readProgress("t-progress-3", 6 * 60_000), null);
  });
});

describe("the dialog's reading line", () => {
  const settings: TileAiSettings = {
    enabled: true,
    hasKey: true,
    runWhen: "after_cut",
    monthlyLimitCents: 500,
    model: "claude-haiku-5-5",
  };
  const read = (over: Partial<TileAiRead>): TileAiRead => ({
    status: "running",
    blockedReason: null,
    trigger: "asked",
    model: null,
    costMicroUsd: 0,
    readout: null,
    error: null,
    queuedAt: "2026-12-13T10:00:00.000Z",
    finishedAt: null,
    ...over,
  });
  const tile = (aiSuggestion: TileAiRead) => [{ state: "unidentified", aiSuggestion, frontPhotoId: "p" }];

  it("says what the read is doing when the worker has said", () => {
    assert.deepEqual(aiShortlistState({ settings, tiles: tile(read({ progress: "searching “uhlan”…" })) }), {
      kind: "reading",
      progress: "searching “uhlan”…",
    });
    assert.deepEqual(aiShortlistState({ settings, tiles: tile(read({ progress: null })) }), { kind: "reading" });
    assert.deepEqual(aiShortlistState({ settings, tiles: tile(read({ status: "queued" })) }), { kind: "reading" });
  });
});

describe("following the dialog's tiles", () => {
  const tileData = (id: string, status: string | null, candidates: ScanTileData["candidates"] = []) =>
    ({
      id,
      candidates,
      aiSuggestion: status
        ? {
            status,
            blockedReason: null,
            trigger: "asked",
            model: null,
            costMicroUsd: 0,
            readout: null,
            error: null,
            queuedAt: "2026-12-13T10:00:00.000Z",
            finishedAt: null,
          }
        : null,
    }) as unknown as ScanTileData;
  const data = (tiles: ScanTileData[][]) =>
    ({ batches: tiles.map((t, i) => ({ batchNo: i + 1, tiles: t })), uploads: [] }) as unknown as ScansData;

  it("follows only the tiles waiting for, or in, a read", () => {
    assert.deepEqual(
      followedTileIds([
        tileData("a", "queued"),
        tileData("b", "running"),
        tileData("c", "done"),
        tileData("d", null),
      ]),
      ["a", "b"]
    );
    assert.deepEqual(followedTileIds([tileData("c", "done")]), []);
  });

  it("reads the ids the route is asked about, each once and nothing that is not an id", () => {
    assert.deepEqual(parseFollowedTileIds("a1, b2,a1,,c3"), ["a1", "b2", "c3"]);
    assert.deepEqual(parseFollowedTileIds("x'; drop,ok_1"), ["ok_1"]);
    assert.deepEqual(parseFollowedTileIds(null), []);
    assert.equal(parseFollowedTileIds(Array.from({ length: 100 }, (_, i) => `t${i}`).join(",")).length, 60);
  });

  it("puts the answer into the order's read, and leaves everything else alone", () => {
    const before = data([[tileData("a", "running"), tileData("b", "queued")], [tileData("c", "done")]]);
    const done = tileData("a", "done");
    const row = { id: "a", candidates: done.candidates, aiSuggestion: done.aiSuggestion } as TileAiReadsRow;
    const after = patchTileAiReads(before, [row]);
    assert.notEqual(after, before);
    assert.equal(after.batches[0].tiles[0].aiSuggestion?.status, "done");
    assert.equal(after.batches[0].tiles[1], before.batches[0].tiles[1], "an untouched tile is the same object");
    assert.equal(after.batches[1], before.batches[1], "an untouched card is the same object");
  });

  it("gives the same read back when a second brought nothing new", () => {
    const before = data([[tileData("a", "running")]]);
    const same = before.batches[0].tiles[0];
    assert.equal(patchTileAiReads(before, [{ id: "a", candidates: same.candidates, aiSuggestion: same.aiSuggestion }]), before);
    assert.equal(patchTileAiReads(before, []), before);
    assert.equal(patchTileAiReads(before, [{ id: "zz", candidates: [], aiSuggestion: null }]), before);
  });
});

describe("how long a read typically takes", () => {
  it("is the middle of the month's reads", () => {
    assert.equal(medianMs([]), null);
    assert.equal(medianMs([5_000]), 5_000);
    assert.equal(medianMs([9_000, 4_000, 6_500]), 6_500);
    assert.equal(medianMs([4_000, 5_001]), 4_501);
  });

  it("is said in seconds, one decimal under ten", () => {
    assert.equal(aiTypicalReadText(null), null);
    assert.equal(aiTypicalReadText(6_440), "a read takes about 6.4 s");
    assert.equal(aiTypicalReadText(12_600), "a read takes about 13 s");
  });
});
