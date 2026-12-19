import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LISTING_ROWS_READ_LIMIT,
  listingRowsAwaitingPhotos,
  listingRowsDoneWaiting,
  queuedListingPhotos,
  readListingRowIds,
  withListingRows,
  type ListingRowsPage,
} from "../../src/lib/listing-row-settle";
import type { PrepareOffer } from "../../src/lib/offers/prepare";

// Listing rows settled in place (#3398): a step of a run changes its own rows, and the loaded pages
// take those rows as read by id instead of the whole list being read again.

const row = (id: string, state: "preparing" | "ready", more: Partial<PrepareOffer> = {}) =>
  ({ id, state, readyAfterPhotos: false, photosRendering: false, readyBlockers: [], ...more }) as unknown as PrepareOffer;

const counts = (preparing: number, ready: number, listable?: number) =>
  ({ preparing, ready, review: 7, ...(listable === undefined ? {} : { listable }) }) as ListingRowsPage["counts"];

const ids = (pages: readonly ListingRowsPage[]) => pages.map((page) => page.items.map((o) => o.id));

describe("readListingRowIds", () => {
  it("reads the ids a request names, each once, in the order given", () => {
    assert.deepEqual(readListingRowIds("a, b,,a ,c"), ["a", "b", "c"]);
    assert.deepEqual(readListingRowIds(""), []);
    assert.deepEqual(readListingRowIds(null), []);
  });

  it("reads no more than the limit", () => {
    const many = Array.from({ length: LISTING_ROWS_READ_LIMIT + 20 }, (_, i) => `o${i}`).join(",");
    assert.equal(readListingRowIds(many).length, LISTING_ROWS_READ_LIMIT);
  });
});

describe("withListingRows", () => {
  const pages = (): ListingRowsPage[] => [
    { items: [row("a", "preparing"), row("b", "preparing")], nextCursor: "2", counts: counts(3, 1, 4) },
    { items: [row("c", "preparing"), row("d", "ready")], nextCursor: "4" },
  ];

  it("writes a row's fresh reading in its place, and leaves every other row as it was", () => {
    const before = pages();
    const after = withListingRows(before, "both", ["b"], [row("b", "ready")]);
    assert.deepEqual(ids(after), [["a", "b"], ["c", "d"]]);
    assert.equal(after[0].items[1].state, "ready");
    assert.equal(after[0].items[0], before[0].items[0]);
    // The second page held none of them: the very same page.
    assert.equal(after[1], before[1]);
  });

  it("moves the tab counts with the row's state", () => {
    const after = withListingRows(pages(), "both", ["b"], [row("b", "ready")]);
    assert.deepEqual(after[0].counts, counts(2, 2, 4));
  });

  it("takes out a row whose offer is neither preparing nor ready any more", () => {
    // Listed: the rows read has no row for it.
    const after = withListingRows(pages(), "listable", ["d"], []);
    assert.deepEqual(ids(after), [["a", "b"], ["c"]]);
    assert.deepEqual(after[0].counts, counts(3, 0, 3));
  });

  it("takes out a row that left the tab, and keeps it on a tab that holds both states", () => {
    const marked = [row("a", "ready")];
    assert.deepEqual(ids(withListingRows(pages(), "preparing", ["a"], marked)), [["b"], ["c", "d"]]);
    assert.deepEqual(ids(withListingRows(pages(), "both", ["a"], marked)), [["a", "b"], ["c", "d"]]);
    assert.deepEqual(ids(withListingRows(pages(), "listable", ["a"], marked)), [["a", "b"], ["c", "d"]]);
    assert.deepEqual(ids(withListingRows(pages(), "ready", ["d"], [row("d", "preparing")])), [["a", "b"], ["c"]]);
  });

  it("steps the next page's offset back by the rows taken out before it", () => {
    // The list is paged by offset: with two offers gone from the loaded pages, the page that
    // started at 4 starts at 2 — asked at 4, it would skip two offers.
    const after = withListingRows(pages(), "both", ["a", "c"], []);
    assert.equal(after[1].nextCursor, "2");
    // A page that is not the last keeps its own cursor; nothing reads it again.
    assert.equal(after[0].nextCursor, "2");
    // A row only replaced moves nothing.
    assert.equal(withListingRows(pages(), "both", ["a"], [row("a", "ready")])[1].nextCursor, "4");
  });

  it("leaves a list with no further page without one, and never counts below zero", () => {
    const last: ListingRowsPage[] = [{ items: [row("a", "ready")], nextCursor: null, counts: counts(0, 0, 0) }];
    const after = withListingRows(last, "ready", ["a"], []);
    assert.equal(after[0].nextCursor, null);
    assert.deepEqual(after[0].counts, counts(0, 0, 0));
  });

  it("never puts in a row the pages do not hold", () => {
    const before = pages();
    const after = withListingRows(before, "both", ["z"], [row("z", "preparing")]);
    // The same pages back: nothing for the cache to write.
    assert.equal(after, before);
  });
});

describe("the rows that wait on their photos", () => {
  const waitingPages: ListingRowsPage[] = [
    {
      items: [
        row("a", "preparing"),
        row("b", "preparing", { readyAfterPhotos: true }),
        row("c", "preparing", { photosRendering: true }),
      ],
      nextCursor: null,
    },
  ];

  it("are those marked ready and waiting, or having their photos made", () => {
    assert.deepEqual(listingRowsAwaitingPhotos(waitingPages), ["b", "c"]);
    assert.deepEqual(listingRowsAwaitingPhotos(undefined), []);
  });

  it("are done waiting once their row no longer waits, or is gone", () => {
    const fresh = [row("b", "ready"), row("c", "preparing", { photosRendering: true })];
    assert.deepEqual(listingRowsDoneWaiting(["b", "c", "x"], fresh), ["b", "x"]);
  });
});

describe("queuedListingPhotos", () => {
  const photoBlocker = { code: "photos-missing", title: "", message: "", subjects: [], stampIds: [] };

  it("says a queued offer's photos are being made", () => {
    assert.equal(queuedListingPhotos(row("a", "preparing", { photosRendering: true })), "making");
  });

  it("says they are ready once nothing about the photos stands on the row", () => {
    assert.equal(queuedListingPhotos(row("a", "preparing")), "ready");
    assert.equal(queuedListingPhotos(row("a", "ready")), "ready");
  });

  it("says nothing while they are not started, or the row is not loaded", () => {
    const waiting = row("a", "preparing", { readyBlockers: [photoBlocker] as PrepareOffer["readyBlockers"] });
    assert.equal(queuedListingPhotos(waiting), null);
    assert.equal(queuedListingPhotos(undefined), null);
  });
});
