import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countsOffers,
  estimateMsLeft,
  formatTimeLeft,
  generationFraction,
  generationProgressLine,
  generationProgressView,
  isGenerationRunId,
} from "../../src/lib/offer-generation-progress-rules";

// Progress of a confirmed offer-generation pass (#3394): three counted steps, each a third of the
// bar, a time left from the rate once there is enough of it, and a line beside the bar.

describe("generationFraction", () => {
  it("has no fraction while the pass checks the preview again", () => {
    assert.equal(generationFraction({ step: "checking", done: 0, total: 0 }), null);
  });

  it("gives each counted step a third of the bar", () => {
    assert.equal(generationFraction({ step: "preparing", done: 0, total: 10 }), 0);
    assert.equal(generationFraction({ step: "preparing", done: 10, total: 10 }), 1 / 3);
    assert.equal(generationFraction({ step: "writing", done: 5, total: 10 }), 1.5 / 3);
    assert.equal(generationFraction({ step: "finishing", done: 10, total: 10 }), 1);
  });

  it("is full while the post photos are queued", () => {
    assert.equal(generationFraction({ step: "posts", done: 0, total: 2 }), 1);
  });

  it("never runs past its step", () => {
    assert.equal(generationFraction({ step: "writing", done: 12, total: 10 }), 2 / 3);
    assert.equal(generationFraction({ step: "writing", done: 3, total: 0 }), 1 / 3);
  });
});

describe("estimateMsLeft", () => {
  it("says nothing before there is enough to go on", () => {
    assert.equal(estimateMsLeft(null, 60_000), null);
    assert.equal(estimateMsLeft(0.01, 60_000), null);
    assert.equal(estimateMsLeft(0.5, 1_000), null);
    assert.equal(estimateMsLeft(1, 60_000), null);
  });

  it("projects the rate so far over what is left", () => {
    assert.equal(estimateMsLeft(0.25, 10_000), 30_000);
    assert.equal(estimateMsLeft(0.5, 20_000), 20_000);
  });
});

describe("formatTimeLeft", () => {
  it("rounds to what a collector waits by", () => {
    assert.equal(formatTimeLeft(4_000), "a few seconds left");
    assert.equal(formatTimeLeft(31_000), "about 35 s left");
    assert.equal(formatTimeLeft(60_000), "about 1 min left");
    assert.equal(formatTimeLeft(150_000), "about 3 min left");
  });
});

describe("generationProgressLine", () => {
  it("says what the pass is doing, how far and how long is left", () => {
    assert.equal(generationProgressLine(null), "Starting…");
    assert.equal(
      generationProgressLine({ step: "checking", done: 0, total: 0, fraction: null, msLeft: null }),
      "Checking the preview again…"
    );
    assert.equal(
      generationProgressLine({ step: "writing", done: 120, total: 259, fraction: 0.49, msLeft: 40_000 }),
      "Writing offers · 120 of 259 · about 40 s left"
    );
    assert.equal(
      generationProgressLine({ step: "preparing", done: 1, total: 259, fraction: 0, msLeft: null }),
      "Preparing offers · 1 of 259"
    );
  });
});

// Keeping the figure and reading it back is the integration suite's
// (`tests/integration/offer-generation-progress.test.ts`); this is what is made of a stored one.
describe("a stored report, as the dialog is given it", () => {
  it("has no fraction and no time left while the preview is checked", () => {
    assert.deepEqual(generationProgressView({ step: "checking", done: 0, total: 0 }, null), {
      step: "checking",
      done: 0,
      total: 0,
      fraction: null,
      msLeft: null,
    });
  });

  it("estimates from when counting began", () => {
    // A third done in ten seconds of counting: twenty more.
    const view = generationProgressView({ step: "preparing", done: 10, total: 10 }, 10_000);
    assert.equal(view?.fraction, 1 / 3);
    assert.equal(Math.round(view?.msLeft ?? 0), 20_000);
  });

  it("is nothing for a step this version does not know", () => {
    assert.equal(generationProgressView({ step: "polishing", done: 1, total: 2 }, 5_000), null);
  });

  it("counts offers in every step but the check", () => {
    assert.equal(countsOffers("checking"), false);
    for (const step of ["preparing", "writing", "finishing", "posts"] as const) assert.equal(countsOffers(step), true);
  });
});

describe("isGenerationRunId", () => {
  it("takes only a run id the dialog could have made", () => {
    assert.equal(isGenerationRunId("0b6c3c4e-6a2f-4f43-9d5c-2b1e0f7a9a11"), true);
    assert.equal(isGenerationRunId("short"), false);
    assert.equal(isGenerationRunId("a/b/../c-12345"), false);
    assert.equal(isGenerationRunId(42), false);
    assert.equal(isGenerationRunId(undefined), false);
  });
});
