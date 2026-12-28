import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attachmentChosenAt } from "../../src/lib/conversation-attachment-rules";

describe("when a file sent beside others was chosen (#3725)", () => {
  const now = Date.UTC(2026, 11, 28, 16);
  it("takes the page's word for the last day", () => {
    assert.deepEqual(attachmentChosenAt(String(now - 5_000), now), new Date(now - 5_000));
    assert.deepEqual(attachmentChosenAt(String(now), now), new Date(now));
  });
  it("leaves the moment it arrived for anything else", () => {
    for (const said of [null, "", "soon", "-1", "1e3", String(now + 1), String(now - 25 * 3_600_000), new File([], "x")]) {
      assert.equal(attachmentChosenAt(said, now), null);
    }
  });
});
