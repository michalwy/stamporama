import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentOwnReportDetail, agentOwnReportRow, readFeedbackPictures } from "../../src/lib/agent-api/my-feedback-reads";
import { isApiError } from "../../src/lib/agent-api/errors";
import { MAX_MCP_FEEDBACK_BYTES } from "../../src/lib/feedback-attachment-rules";
import { FEEDBACK_REOPEN_DAYS } from "../../src/lib/feedback-lifecycle";
import { feedbackNumber } from "../../src/lib/feedback-number";

// A collector's own feedback reports through MCP, the pure half (#3638). The tools themselves are
// `tests/integration/feedback.test.ts`.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const file = (bytes: Buffer) => `name=a.png\ndata=${bytes.toString("base64")}`;
const png = (size: number) => file(Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]));
const refusal = (sentence: RegExp) => (error: unknown) =>
  isApiError(error) && error.code === "invalid_request" && sentence.test(error.message) && /was not sent/.test(error.message);

describe("the pictures of one call", () => {
  it("are decoded, a name being optional", () => {
    assert.deepEqual(readFeedbackPictures([file(PNG), `data=${PNG.toString("base64")}`]), [
      { name: "a.png", bytes: PNG },
      { name: "", bytes: PNG },
    ]);
    assert.deepEqual(readFeedbackPictures([]), []);
  });

  it("may weigh 6,000,000 bytes together before base64, one alone included, and not one more", () => {
    assert.equal(MAX_MCP_FEEDBACK_BYTES, 6_000_000);
    assert.equal(readFeedbackPictures([png(3_000_000), png(3_000_000)]).length, 2);
    assert.equal(readFeedbackPictures([png(6_000_000)]).length, 1);
    for (const over of [[png(3_000_000), png(3_000_001)], [png(6_000_001)], [png(11 * 1024 * 1024)]]) {
      assert.throws(() => readFeedbackPictures(over), refusal(/6,000,000 bytes together.*from the app/));
    }
  });

  it("are refused by their place when one is not a picture", () => {
    assert.throws(() => readFeedbackPictures([file(PNG), file(Buffer.from("%PDF-1.7"))]), refusal(/Attachment 2: Only pictures/));
    assert.throws(() => readFeedbackPictures(["a.png"]), refusal(/Attachment 1: /));
    assert.throws(() => readFeedbackPictures(Array.from({ length: 6 }, () => file(PNG))), refusal(/at most 5/));
  });
});

describe("a report as its sender reads it", () => {
  const at = new Date("2026-12-25T08:00:00Z");
  const standing = { statusBeforeWaiting: null, closedAt: at, fixCommitSha: "abc1234", fixCommittedAt: at, doneAt: at };
  const report = { id: "r1", kind: "idea", message: "More", status: "resolved", createdAt: at, updatedAt: at, ...standing };

  it("carries nothing it was not asked to, whatever the row holds", () => {
    const row = { ...report, issueUrl: "https://github.com/a/b/issues/1", adminNote: "ours", collectionId: "c1", attachments: [], comments: [] };
    assert.deepEqual(agentOwnReportRow({ ...row, lastCommentBy: null }), {
      id: "r1",
      number: feedbackNumber("r1"),
      kind: "idea",
      excerpt: "More",
      status: "done",
      createdAt: "2026-12-25T08:00:00.000Z",
      updatedAt: "2026-12-25T08:00:00.000Z",
      lastCommentBy: null,
    });
    const long = { ...row, message: "word ".repeat(100).trim() };
    assert.equal(agentOwnReportRow({ ...long, lastCommentBy: null }).excerpt.length <= 200, true);
    assert.equal(agentOwnReportDetail(long, at).message, long.message);
    assert.doesNotMatch(JSON.stringify(agentOwnReportDetail(row, at)), /github|ours|c1|abc1234/);
  });

  it("carries its conversation as between them and support, and what they may do now (#3639)", () => {
    const comments = [
      { author: "support", createdAt: at, message: "Which one?", reopened: false },
      { author: "reporter", createdAt: at, message: "Still there", reopened: true },
    ];
    const read = agentOwnReportDetail({ ...report, attachments: [], comments }, at);
    assert.deepEqual(read.comments, [
      { by: "support", createdAt: at.toISOString(), message: "Which one?" },
      { by: "you", createdAt: at.toISOString(), message: "Still there", reopened: true },
    ]);
    assert.equal(read.lastCommentBy, "you");
    assert.equal(agentOwnReportRow({ ...report, lastCommentBy: "support" }).lastCommentBy, "support");
    const until = new Date(at.getTime() + FEEDBACK_REOPEN_DAYS * 24 * 60 * 60 * 1000).toISOString();
    assert.deepEqual([read.canComment, read.canReopen, read.reopenUntil], [false, true, until]);
  });
});
