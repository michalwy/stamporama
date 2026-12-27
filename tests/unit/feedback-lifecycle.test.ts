import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REOPENED,
  buildHasFix,
  parseFeedbackComment,
  parseFeedbackFix,
  reporterMoves,
  reporterStatus,
  standingAfter,
  standingAfterAnswer,
  type FeedbackStanding,
} from "../../src/lib/feedback-lifecycle";
import { FEEDBACK_STATUSES } from "../../src/lib/feedback-rules";

// Where a feedback report stands and what moves it (#3639), without a database. The tools and the panel's
// writes are `tests/integration/feedback.test.ts`.

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const NEW = REOPENED;
const clock = (now: Date, buildCommittedAt: Date | null = null) => ({ now, buildCommittedAt });
const fix = { sha: "abc1234", committedAt: day(10) };
const resolvedWithFix = (build: Date | null) => standingAfter(NEW, { status: "resolved", fix }, clock(day(12), build));

describe("what the sender is told", () => {
  it("is each status in their own words", () => {
    const told = FEEDBACK_STATUSES.map((status) => reporterStatus({ status, fixCommittedAt: null, doneAt: null }));
    assert.deepEqual(told, ["new", "accepted", "in_progress", "waiting", "done", "closed"]);
    assert.throws(() => reporterStatus({ status: "urgent", fixCommittedAt: null, doneAt: null }), /not a status/);
  });

  it("is that the fix is ready until it is here", () => {
    const report = resolvedWithFix(day(9));
    assert.equal(reporterStatus(report), "fix_ready");
    assert.equal(reporterStatus({ ...report, doneAt: day(13) }), "done");
    // A fix named on a report that is not resolved says nothing yet.
    assert.equal(reporterStatus({ ...report, status: "in_progress" }), "in_progress");
  });

  it("is what they may do: write while it is open, reopen for thirty days once it is not", () => {
    for (const status of ["new", "triaged", "in_progress", "waiting"]) {
      assert.deepEqual(reporterMoves({ ...NEW, status }, day(1)), { canComment: true, canReopen: false, reopenUntil: null }, status);
    }
    assert.equal(reporterMoves(resolvedWithFix(day(9)), day(12)).canComment, true);

    const dismissed: FeedbackStanding = { ...NEW, status: "dismissed", closedAt: day(1) };
    assert.deepEqual(reporterMoves(dismissed, day(31)), { canComment: false, canReopen: true, reopenUntil: day(31) });
    const late = new Date(day(31).getTime() + 1);
    assert.deepEqual(reporterMoves(dismissed, late), { canComment: false, canReopen: false, reopenUntil: null });
    // From when it was done here, and not from when it was resolved.
    const done: FeedbackStanding = { ...NEW, status: "resolved", closedAt: day(1), doneAt: day(5) };
    assert.deepEqual(reporterMoves(done, late).reopenUntil, day(35));
    assert.equal(reporterMoves({ ...NEW, status: "resolved" }, day(1)).canReopen, false, "closed before it was written down");
  });
});

describe("what moves a report", () => {
  it("keeps what a question interrupted, and gives it back with the answer", () => {
    const triaged = standingAfter(NEW, { status: "triaged" }, clock(day(1)));
    const waiting = standingAfter(triaged, { status: "waiting" }, clock(day(2)));
    assert.equal(waiting.statusBeforeWaiting, "triaged");
    assert.deepEqual(standingAfter(waiting, { status: "waiting" }, clock(day(3))), waiting);
    assert.deepEqual(standingAfterAnswer(waiting, clock(day(4))), triaged);
    assert.deepEqual(standingAfterAnswer(triaged, clock(day(4))), triaged);
    // A status written by a version that did not keep what it interrupted.
    assert.equal(standingAfterAnswer({ ...waiting, statusBeforeWaiting: null }, clock(day(4))).status, "triaged");
  });

  it("keeps when it was closed, until it is open again", () => {
    const closed = standingAfter(NEW, { status: "dismissed" }, clock(day(1)));
    assert.deepEqual([closed.closedAt, closed.doneAt], [day(1), null]);
    assert.deepEqual(standingAfter(closed, { status: "dismissed" }, clock(day(2))), closed);
    assert.deepEqual(standingAfter(closed, { status: "resolved" }, clock(day(2))).closedAt, day(2));
    assert.equal(standingAfter(closed, { status: "triaged" }, clock(day(2))).closedAt, null);
  });

  it("is closed again, as of the answer, once a question asked on a closed report is answered", () => {
    for (const status of ["resolved", "dismissed"] as const) {
      const closed = standingAfter(NEW, { status }, clock(day(1)));
      const waiting = standingAfter(closed, { status: "waiting" }, clock(day(2)));
      const answered = standingAfterAnswer(waiting, clock(day(4)));
      assert.deepEqual([answered.status, answered.closedAt], [status, day(4)], status);
    }
  });

  it("is done at once without a fix, with one this build has, and where the build does not know", () => {
    assert.deepEqual(standingAfter(NEW, { status: "resolved" }, clock(day(12), day(1))).doneAt, day(12));
    assert.equal(resolvedWithFix(day(9)).doneAt, null);
    for (const build of [day(10), day(11), null]) assert.deepEqual(resolvedWithFix(build).doneAt, day(12));
    assert.deepEqual([buildHasFix(day(2), day(1)), buildHasFix(day(1), day(1)), buildHasFix(day(2), null)], [false, true, true]);
  });

  it("asks again about a fix that is named, changed or cleared later, and about nothing else", () => {
    const done = standingAfter(NEW, { status: "resolved" }, clock(day(1), day(1)));
    const late = standingAfter(done, { fix }, clock(day(12), day(9)));
    assert.equal(reporterStatus(late), "fix_ready");
    assert.deepEqual(standingAfter(late, { fix: null }, clock(day(13), day(9))).doneAt, day(13));
    const here = resolvedWithFix(day(10));
    assert.deepEqual(standingAfter(here, { status: "resolved", fix }, clock(day(14), day(9))), here, "an older build again");
    assert.deepEqual(standingAfter(here, { fix: { sha: "def5678", committedAt: day(8) } }, clock(day(14), day(9))).doneAt, day(12));
  });

  it("forgets the fix of a report that is not resolved after all, but not for a question", () => {
    const report = resolvedWithFix(day(9));
    const waiting = standingAfter(report, { status: "waiting" }, clock(day(13), day(9)));
    assert.deepEqual([waiting.fixCommitSha, waiting.closedAt], ["abc1234", null]);
    assert.equal(reporterStatus(standingAfterAnswer(waiting, clock(day(14), day(9)))), "fix_ready");
    assert.equal(standingAfter(report, { status: "in_progress" }, clock(day(13), day(9))).fixCommitSha, null);
    const another = { sha: "def5678", committedAt: day(11) };
    assert.equal(standingAfter(report, { status: "in_progress", fix: another }, clock(day(13), day(9))).fixCommitSha, "def5678");
  });
});

describe("what is typed", () => {
  it("is a fix with both of its parts, or none", () => {
    const now = day(20);
    assert.deepEqual(parseFeedbackFix(undefined, undefined, now), { ok: true, fix: undefined });
    assert.deepEqual(parseFeedbackFix(" ", "", now), { ok: true, fix: null });
    assert.deepEqual(parseFeedbackFix(" ABC1234 ", "2026-12-10T01:00:00+01:00", now), { ok: true, fix });
    for (const [sha, at] of [
      ["abc1234", undefined],
      [undefined, "2026-12-10T00:00:00Z"],
      ["abc", "2026-12-10T00:00:00Z"],
      ["abc1234", "2026-12-10T00:00:00"],
      ["abc1234", "2026-13-10T00:00:00Z"],
      ["abc1234", "2026-12-20T00:06:00Z"],
    ]) {
      assert.equal(parseFeedbackFix(sha, at, now).ok, false, `${sha} ${at}`);
    }
  });

  it("is a comment as long as a report's message", () => {
    assert.deepEqual(parseFeedbackComment(" yes "), { ok: true, text: "yes" });
    assert.equal(parseFeedbackComment(" \n").ok, false);
    assert.equal(parseFeedbackComment("x".repeat(4000)).ok, true);
    assert.equal(parseFeedbackComment("x".repeat(4001)).ok, false);
  });
});
