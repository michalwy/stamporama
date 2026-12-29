import { describe, it, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  createSettledRefresh,
  mergePostponed,
  SETTLE_MS,
  type PostponedRefresh,
} from "../../src/app/c/[collectionSlug]/purchases/[purchaseId]/settled-refresh";

// The page behind the identification windows is read again once the collector has stopped going from
// tile to tile (#3758), not after every save: those reads are what the next tile's picture waited among.

const copy = (id: string): PostponedRefresh => ({
  copies: { itemIds: [`item-${id}`], stampIds: [`stamp-${id}`], orderChanged: true, whenSettled: true },
});

describe("the postponed re-read of the order (#3758)", () => {
  let runs: PostponedRefresh[];
  const settled = () => {
    const s = createSettledRefresh();
    s.onSettled((refresh) => runs.push(refresh));
    return s;
  };
  beforeEach(() => {
    runs = [];
    mock.timers.enable({ apis: ["setTimeout"] });
  });
  afterEach(() => mock.timers.reset());

  it("runs a moment after the last window closed, and once", () => {
    const s = settled();
    s.setBusy(true);
    s.request(copy("a"));
    s.setBusy(false);
    mock.timers.tick(SETTLE_MS - 1);
    assert.equal(runs.length, 0);
    mock.timers.tick(1);
    assert.equal(runs.length, 1);
    s.setBusy(true);
    s.setBusy(false);
    mock.timers.tick(SETTLE_MS * 10);
    assert.equal(runs.length, 1, "nothing new to read");
  });

  it("does not run while a window is open, however long, and reads several saves once", () => {
    const s = settled();
    for (const id of ["a", "b", "c"]) {
      s.setBusy(true);
      mock.timers.tick(SETTLE_MS * 3);
      s.request(copy(id));
      s.setBusy(false);
      mock.timers.tick(SETTLE_MS / 2);
    }
    assert.equal(runs.length, 0);
    mock.timers.tick(SETTLE_MS);
    assert.equal(runs.length, 1);
    const { copies } = runs[0];
    assert.ok(copies && copies !== "all");
    assert.deepEqual(copies.itemIds, ["item-a", "item-b", "item-c"]);
    assert.deepEqual(copies.stampIds, ["stamp-a", "stamp-b", "stamp-c"]);
  });

  it("runs for a save that was answered after the window had closed", () => {
    const s = settled();
    s.request(copy("a"));
    mock.timers.tick(SETTLE_MS);
    assert.equal(runs.length, 1);
  });

  it("hands over what was waiting when the page is left, and then does not run", () => {
    const s = settled();
    s.request(copy("a"));
    assert.deepEqual(s.take(), copy("a"));
    assert.equal(s.take(), null);
    mock.timers.tick(SETTLE_MS * 2);
    assert.equal(runs.length, 0);
  });
});

describe("two postponed re-reads as one", () => {
  it("covers both, and an outcome that cannot say what it touched covers everything", () => {
    const none: PostponedRefresh = { copies: null };
    assert.deepEqual(mergePostponed(null, none), none);
    assert.deepEqual(mergePostponed(none, copy("a")), copy("a"));
    assert.deepEqual(mergePostponed(copy("a"), none), copy("a"));
    assert.deepEqual(mergePostponed(copy("a"), { copies: "all" }), { copies: "all" });
    assert.deepEqual(mergePostponed({ copies: "all" }, copy("a")), { copies: "all" });
  });

  it("names a lot, a copy or a stamp once", () => {
    const merged = mergePostponed({ copies: { lotIds: ["l"], stampIds: ["s"] } }, { copies: { lotIds: ["l"], stampIds: ["s"] } });
    assert.deepEqual(merged.copies, { lotIds: ["l"], itemIds: [], stampIds: ["s"], orderChanged: true });
  });
});
