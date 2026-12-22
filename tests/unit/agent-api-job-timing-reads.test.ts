import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readMoment, toJobRunRow, toJobTimingAnswer } from "../../src/lib/agent-api/job-timing-reads";

// The admin job timing tools' projections (#3316): the moments an agent may send, and the summary
// and a run as the agent reads them — flat, absent rather than null.

describe("readMoment", () => {
  it("reads a day as its start in UTC and a time with Z or an offset", () => {
    assert.equal(readMoment(null, "since"), null);
    assert.equal(readMoment("2026-12-17", "since")?.toISOString(), "2026-12-17T00:00:00.000Z");
    assert.equal(readMoment(" 2026-12-17T08:30:00Z ", "since")?.toISOString(), "2026-12-17T08:30:00.000Z");
    assert.equal(readMoment("2026-12-17T09:30+01:00", "since")?.toISOString(), "2026-12-17T08:30:00.000Z");
  });

  it("refuses anything else in a sentence naming the parameter", () => {
    for (const value of ["yesterday", "2026-02-30", "2026-12-17T08:30:00", "17.12.2026", ""]) {
      assert.throws(() => readMoment(value, "until"), /"until" is .* not a moment/, value);
    }
  });
});

describe("toJobTimingAnswer", () => {
  it("states each job's figures flat and leaves out what there is nothing to say about", () => {
    const at = new Date("2026-12-17T12:00:00.000Z");
    const answer = toJobTimingAnswer({
      at,
      processes: 2,
      windowMs: 24 * 60 * 60 * 1000,
      jobs: [
        {
          job: "photo-gc",
          kind: "periodic",
          lastRun: { startedAt: new Date("2026-12-17T11:00:00.000Z"), durationMs: 420, outcome: "failed", error: "boom" },
          window: {
            runs: 24,
            averageMs: 300,
            longestMs: 900,
            failures: 1,
            lastFailure: { startedAt: new Date("2026-12-17T11:00:00.000Z"), error: "boom" },
          },
          queueDepth: null,
          load: null,
        },
        {
          job: "mail-worker",
          kind: "queue",
          lastRun: null,
          window: { runs: 0, averageMs: null, longestMs: null, failures: 0, lastFailure: null },
          queueDepth: 0,
          load: { waiting: 0, since: null, inHand: 1 },
        },
        {
          job: "scan-upload-worker",
          kind: "queue",
          lastRun: null,
          window: { runs: 0, averageMs: null, longestMs: null, failures: 0, lastFailure: null },
          queueDepth: 5,
          load: { waiting: 2, since: new Date("2026-12-17T11:59:15.000Z"), inHand: 3 },
        },
      ],
      eventLoop: {
        latest: { sampledAt: at, windowMs: 300_000, maxMs: 123.456, p99Ms: 20.04, meanMs: 10.51 },
        longest: { sampledAt: at, maxMs: 456.789 },
        samples: 12,
      },
    });
    assert.deepEqual(answer, {
      at: "2026-12-17T12:00:00.000Z",
      windowHours: 24,
      retentionDays: 30,
      processesAtWork: 2,
      jobs: [
        {
          job: "photo-gc",
          kind: "periodic",
          lastRunAt: "2026-12-17T11:00:00.000Z",
          lastDurationMs: 420,
          lastOutcome: "failed",
          runs: 24,
          averageMs: 300,
          longestMs: 900,
          failures: 1,
          lastFailureAt: "2026-12-17T11:00:00.000Z",
          lastError: "boom",
        },
        { job: "mail-worker", kind: "queue", runs: 0, failures: 0, queueDepth: 0, canStart: 0, inHand: 1 },
        {
          job: "scan-upload-worker",
          kind: "queue",
          runs: 0,
          failures: 0,
          queueDepth: 5,
          canStart: 2,
          canStartForMs: 45_000,
          inHand: 3,
        },
      ],
      eventLoop: {
        latestAt: "2026-12-17T12:00:00.000Z",
        latestMaxMs: 123.5,
        latestP99Ms: 20,
        latestMeanMs: 10.5,
        longestMs: 456.8,
        longestAt: "2026-12-17T12:00:00.000Z",
        samples: 12,
      },
    });
  });

  it("says only the sample count before the first event-loop sample, and that nobody works", () => {
    const answer = toJobTimingAnswer({
      at: new Date("2026-12-17T12:00:00.000Z"),
      windowMs: 24 * 60 * 60 * 1000,
      jobs: [],
      processes: 0,
      eventLoop: { latest: null, longest: null, samples: 0 },
    });
    assert.deepEqual(answer.eventLoop, { samples: 0 });
    assert.equal(answer.processesAtWork, 0);
  });
});

describe("toJobRunRow", () => {
  it("carries the error of a failed run only", () => {
    const startedAt = new Date("2026-12-17T11:00:00.000Z");
    assert.deepEqual(
      toJobRunRow({ id: "r1", job: "mail-worker", kind: "queue", startedAt, durationMs: 12, outcome: "ok", error: null }),
      { id: "r1", job: "mail-worker", kind: "queue", startedAt: "2026-12-17T11:00:00.000Z", durationMs: 12, outcome: "ok" }
    );
    assert.equal(
      toJobRunRow({ id: "r2", job: "mail-worker", kind: "queue", startedAt, durationMs: 12, outcome: "failed", error: "refused" }).error,
      "refused"
    );
  });
});
