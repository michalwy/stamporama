import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AI_SYSTEM_PROMPT,
  AI_TOOLS,
  MAX_AI_CANDIDATES,
  MAX_REASON_CHARS,
  checkShortlist,
  maxTileCostMicroUsd,
  normalizeRef,
  tileIntroText,
} from "../../src/lib/ai-suggestions/shortlist-rules";
import {
  aiBlockedText,
  aiShortlistState,
  aiSuggestedByLine,
  asAiSuggestionStatus,
  asAiSuggestionTrigger,
  type TileAiRead,
  type TileAiSettings,
} from "../../src/lib/ai-suggestions/tile-ai";
import { tileCandidateAi } from "../../src/lib/tile-candidates";

// The rules of an AI tile read that need no database (#3181; ADR-0089): what the model is told and
// given, how its answer is checked before it reaches a tile, and what the tile dialog says.

describe("the model's answer is checked against what it was shown", () => {
  const seen = new Map([
    ["st 1", "stamp-1"],
    ["st 2", "stamp-2"],
    ["st 3", "stamp-3"],
    ["st 4", "stamp-4"],
    ["st 5", "stamp-5"],
    ["st 6", "stamp-6"],
  ]);

  it("keeps the refs it was shown, in its order, ranked from one", () => {
    const checked = checkShortlist(
      {
        reads: "  Poland,\n official ",
        candidates: [
          { ref: "ST2", likelihood: "most_likely", reason: "Same frame." },
          { ref: "st  1", likelihood: "less_likely", reason: "Colour." },
        ],
      },
      seen,
      new Set()
    );
    assert.equal(checked.readout, "Poland, official");
    assert.deepEqual(checked.rows, [
      { stampId: "stamp-2", rank: 1, likelihood: "most_likely", reason: "Same frame." },
      { stampId: "stamp-1", rank: 2, likelihood: "less_likely", reason: "Colour." },
    ]);
    assert.equal(checked.dropped, 0);
  });

  it("drops a ref it was never shown, a ruled-out stamp, a repeat and anything past five", () => {
    const checked = checkShortlist(
      {
        reads: "x",
        candidates: [
          { ref: "Mi 200", likelihood: "possible", reason: "" },
          { ref: "st 1", likelihood: "possible", reason: "" },
          { ref: "st 2", likelihood: "possible", reason: "" },
          { ref: "st 2", likelihood: "possible", reason: "" },
          { ref: "st 3", likelihood: "possible", reason: "" },
          { ref: "st 4", likelihood: "possible", reason: "" },
          { ref: "st 5", likelihood: "possible", reason: "" },
          { ref: "st 6", likelihood: "possible", reason: "" },
        ],
      },
      seen,
      new Set(["stamp-1"])
    );
    assert.deepEqual(
      checked.rows.map((r) => r.stampId),
      ["stamp-2", "stamp-3", "stamp-4", "stamp-5", "stamp-6"]
    );
    assert.equal(checked.rows.length, MAX_AI_CANDIDATES);
    assert.equal(checked.dropped, 3);
  });

  it("reads an unknown likelihood as possible, clips a long reason and survives a malformed answer", () => {
    const checked = checkShortlist(
      { reads: 7, candidates: [{ ref: "st 1", likelihood: "certain", reason: "x".repeat(400) }] },
      seen,
      new Set()
    );
    assert.equal(checked.readout, "");
    assert.equal(checked.rows[0].likelihood, "possible");
    assert.equal(checked.rows[0].reason.length, MAX_REASON_CHARS);
    assert.ok(checked.rows[0].reason.endsWith("…"));
    assert.deepEqual(checkShortlist(null, seen, new Set()), { rows: [], readout: "", dropped: 0 });
  });

  it("normalises refs the way the catalogue prints them", () => {
    assert.equal(normalizeRef(" ST 12 "), "st 12");
    assert.equal(normalizeRef("st12"), "st 12");
    assert.equal(normalizeRef("Mi  200"), "mi 200");
  });
});

describe("what the model is told and given", () => {
  it("is fixed text with the pilot's lessons, and three tools of which only the answer is strict", () => {
    assert.match(AI_SYSTEM_PROMPT, /main stamp/);
    assert.match(AI_SYSTEM_PROMPT, /lowest face value first/);
    assert.match(AI_SYSTEM_PROMPT, /never invent a catalogue number/);
    assert.deepEqual(
      AI_TOOLS.map((t) => [t.name, t.strict ?? false]),
      [
        ["search_catalogue", false],
        ["view_stamps", false],
        ["submit_shortlist", true],
      ]
    );
  });

  it("states the measured cut and the catalogue's areas", () => {
    const text = tileIntroText({ boxMm: { width: 22.4, height: 26.6 }, areas: ["Poland", "Danzig"] });
    assert.match(text, /about 22 × 27 mm/);
    assert.match(text, /Poland; Danzig/);
    assert.match(tileIntroText({ boxMm: null, areas: [] }), /No measured size/);
  });

  it("caps one read at cents on the cheap model and more on the dear one", () => {
    assert.equal(maxTileCostMicroUsd("claude-haiku-5-5"), 20_000);
    assert.equal(maxTileCostMicroUsd("claude-sonnet-5-5"), 300_000);
  });
});

describe("what the tile dialog says", () => {
  const settings: TileAiSettings = {
    enabled: true,
    hasKey: true,
    runWhen: "after_cut",
    monthlyLimitCents: 500,
    model: "claude-haiku-5-5",
  };
  const read = (over: Partial<TileAiRead> = {}): TileAiRead => ({
    status: "done",
    blockedReason: null,
    trigger: "cut",
    model: "claude-haiku-5-5",
    costMicroUsd: 1_000,
    readout: null,
    error: null,
    queuedAt: "2026-12-13T10:00:00.000Z",
    finishedAt: "2026-12-13T10:00:40.000Z",
    ...over,
  });
  const one = (aiSuggestion: TileAiRead | null, frontPhotoId: string | null = "p", state = "unidentified") => [
    { state, aiSuggestion, frontPhotoId },
  ];

  it("says who suggested it, how long after the cut, and what it cost", () => {
    assert.equal(aiSuggestedByLine(read()), "Suggested by Claude Haiku 5.5 · 40 s after the cut · 0.1 ¢");
    assert.equal(
      aiSuggestedByLine(read({ trigger: "asked", costMicroUsd: 20_000 })),
      "Suggested by Claude Haiku 5.5 · 2 ¢"
    );
    assert.match(aiSuggestedByLine(read({ finishedAt: "2026-12-13T10:05:00.000Z" })), /5 min after the cut/);
  });

  it("is silent without a key, switched off, on a tile set aside or with no front", () => {
    assert.deepEqual(aiShortlistState({ settings: null, tiles: one(null) }), { kind: "none" });
    assert.deepEqual(aiShortlistState({ settings: { ...settings, enabled: false }, tiles: one(read()) }), { kind: "none" });
    assert.deepEqual(aiShortlistState({ settings: { ...settings, hasKey: false }, tiles: one(null) }), { kind: "none" });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(null, null) }), { kind: "none" });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read(), "p", "parked") }), { kind: "none" });
  });

  it("offers a read, says it is reading, and says what came of it", () => {
    assert.deepEqual(aiShortlistState({ settings, tiles: one(null) }), { kind: "offer" });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "skipped" })) }), { kind: "offer" });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "queued" })) }), { kind: "reading" });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "running" })) }), { kind: "reading" });
    assert.equal(aiShortlistState({ settings, tiles: one(read()) }).kind, "done");
    const nothing = aiShortlistState({ settings, tiles: one(read({ status: "nothing", readout: "Poland, red" })) });
    assert.equal(nothing.kind, "nothing");
    assert.equal(nothing.kind === "nothing" && nothing.readout, "Poland, red");
    const failed = aiShortlistState({ settings, tiles: one(read({ status: "failed", error: "The model declined." })) });
    assert.deepEqual(failed, { kind: "failed", text: "The AI could not suggest anything. The model declined." });
  });

  it("says why it is paused, with where to fix it", () => {
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "paused", blockedReason: "limit" })) }), {
      kind: "blocked",
      text: "AI suggestions are paused: this month's limit of 5.00 USD is reached.",
      fix: "change",
    });
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "paused", blockedReason: "refused" })) }), {
      kind: "blocked",
      text: "AI suggestions are not working: the provider refused the API key.",
      fix: "check",
    });
    // Paused because it was off, and switched back on since: the offer, not a stale sentence.
    assert.deepEqual(aiShortlistState({ settings, tiles: one(read({ status: "paused", blockedReason: "off" })) }), {
      kind: "offer",
    });
    assert.equal(aiBlockedText(null, 500), null);
    assert.match(aiBlockedText("billing", 500) ?? "", /no credit left/);
  });

  it("over a ticked run: reading while any is read, otherwise the offer", () => {
    const tiles = [
      { state: "unidentified", aiSuggestion: read(), frontPhotoId: "a" },
      { state: "unidentified", aiSuggestion: read({ status: "running" }), frontPhotoId: "b" },
    ];
    assert.deepEqual(aiShortlistState({ settings, tiles }), { kind: "reading" });
    assert.deepEqual(aiShortlistState({ settings, tiles: [tiles[0], { ...tiles[0], frontPhotoId: "c" }] }), { kind: "offer" });
  });

  it("reads the stored rows and states safely", () => {
    assert.deepEqual(tileCandidateAi({ source: "ai", likelihood: "most_likely", reason: "Frame.", rank: 1 }), {
      likelihood: "most_likely",
      reason: "Frame.",
      rank: 1,
    });
    assert.equal(tileCandidateAi({ source: "manual", likelihood: null, reason: null, rank: null }), null);
    assert.equal(tileCandidateAi({ source: "ai", likelihood: "odd", reason: null, rank: null })?.likelihood, "possible");
    assert.equal(asAiSuggestionStatus("running"), "running");
    assert.equal(asAiSuggestionStatus("weird"), "failed");
    assert.equal(asAiSuggestionTrigger("asked"), "asked");
    assert.equal(asAiSuggestionTrigger("weird"), "cut");
  });
});
