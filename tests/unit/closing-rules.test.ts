import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountClosing, collectionClosing, isWholeIdentifier } from "@/lib/shell/closing-rules";

// What is said about a closed collection or a deleted account (#3485, ADR-0098).

const marked = new Date("2026-03-20T10:00:00.000Z");
const later = new Date("2026-03-25T08:00:00.000Z");
const thirtyDaysOn = new Date("2026-04-19T10:00:00.000Z");
const none = { archivedAt: null, deletionRequestedAt: null, deletionStartedAt: null };

describe("what is to become of a collection", () => {
  it("is nothing while it carries no date", () => {
    assert.equal(collectionClosing(none), null);
  });

  it("is restored until thirty times twenty-four hours have passed, or deleted from then on", () => {
    assert.deepEqual(collectionClosing({ ...none, archivedAt: marked }), {
      state: "archived",
      deletedFrom: thirtyDaysOn,
      restorable: true,
    });
  });

  it("is deleted at once when that was asked for or has begun, archived or not", () => {
    for (const archivedAt of [null, marked]) {
      assert.deepEqual(collectionClosing({ ...none, archivedAt, deletionRequestedAt: later }), {
        state: "deleting",
        deletedFrom: later,
        restorable: false,
      });
      assert.deepEqual(collectionClosing({ ...none, archivedAt, deletionStartedAt: later }), {
        state: "deleting",
        deletedFrom: later,
        restorable: false,
      });
    }
  });
});

describe("what is to become of an account", () => {
  it("is nothing, a deletion that can be taken back, or one that has begun", () => {
    assert.equal(accountClosing({ deletedAt: null, deletionStartedAt: null }), null);
    assert.deepEqual(accountClosing({ deletedAt: marked, deletionStartedAt: null }), {
      state: "deleted",
      deletedFrom: thirtyDaysOn,
      restorable: true,
    });
    assert.deepEqual(accountClosing({ deletedAt: marked, deletionStartedAt: later }), {
      state: "deleting",
      deletedFrom: later,
      restorable: false,
    });
  });
});

describe("a whole identifier", () => {
  it("is one that the app or the database made", () => {
    for (const id of ["cmc3w9k2f0000l508a1b2c3d4", "0b5a8a0e-6c7e-4c53-9d1a-3f1d1a0c9e55", "zK3v9QeWq1T8uYb5N0sLr2Xc7Hd4Fg6J"]) {
      assert.ok(isWholeIdentifier(id), id);
    }
  });

  it("is nothing empty, cut short, or made of anything else", () => {
    for (const id of ["", " ", "c", "cmc3w9k2f", "0b5a8a0e", "..", "/", "staging/0b5a8a0e-6c7e-4c53-9d1a", "../../../../../../../../etc", "cmc3w9k2f0000l508a1b2c3d4/", "cmc3w9k2f0000l508a1b2c3d4\n", "--------------------"]) {
      assert.equal(isWholeIdentifier(id), false, JSON.stringify(id));
    }
  });
});
