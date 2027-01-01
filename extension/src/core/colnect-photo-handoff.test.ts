import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parsePhotoHandoff } from "./colnect-photo-handoff";

const raw = (task: unknown, over: object = {}) => JSON.stringify({ v: 1, requestId: "r1", task, ...over });

describe("parsePhotoHandoff (#3788)", () => {
  it("reads one item id", () => {
    assert.deepEqual(parsePhotoHandoff(raw({ colnectId: " 1133075 " })), {
      v: 1,
      requestId: "r1",
      task: { colnectId: "1133075" },
    });
  });

  it("refuses an id that is not a plain Colnect item id — it goes into a path", () => {
    for (const colnectId of ["", "12/../../sell", "12?x=1", "abc", 12, null]) {
      assert.equal(parsePhotoHandoff(raw({ colnectId })), null, String(colnectId));
    }
  });

  it("refuses another version, a missing request id and anything that is not the contract", () => {
    assert.equal(parsePhotoHandoff(raw({ colnectId: "1" }, { v: 2 })), null);
    assert.equal(parsePhotoHandoff(raw({ colnectId: "1" }, { requestId: " " })), null);
    assert.equal(parsePhotoHandoff(raw(null)), null);
    for (const text of [null, "", "{", "[]", "null"]) assert.equal(parsePhotoHandoff(text), null);
  });
});
