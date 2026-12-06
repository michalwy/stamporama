import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cancelQueuedListings,
  enqueueListingRuns,
  listingQueueBusy,
  listingRunLabel,
  listingRunSummary,
  listingRunsToPrefetch,
  liveListingRun,
  nextListingRun,
  patchListingRun,
  skipRunningListing,
  type ListingRun,
} from "../../src/lib/listing-runs";

// List on <platform> (N) on the Listing screen (#2816): one form at a time, the next only after Save.

const a = { offerId: "a", offerNo: 1 };
const b = { offerId: "b", offerNo: 2 };
const c = { offerId: "c", offerNo: 3 };

describe("the listing queue (#2816)", () => {
  it("queues in order, never twice, and starts one at a time", () => {
    let runs = enqueueListingRuns([], [a, b]);
    runs = enqueueListingRuns(runs, [b, c]);
    assert.deepEqual(runs.map((r) => r.offerId), ["a", "b", "c"]);
    assert.equal(nextListingRun(runs)?.offerId, "a");
    runs = patchListingRun(runs, "a", { status: "running" });
    assert.equal(nextListingRun(runs), null);
    assert.ok(listingQueueBusy(runs));
  });

  it("stays running through the fill and the wait for Save, and ends when the offer goes live", () => {
    const running: ListingRun = { ...a, status: "running", message: null };
    const at = (state: string, message: string | null = null) =>
      liveListingRun(running, { offerId: "a", state, message });
    assert.equal(at("running").status, "running");
    assert.deepEqual([at("filled").status, at("filled").message], ["running", "Waiting for you to save it on the platform"]);
    assert.equal(at("listed").status, "running");
    assert.deepEqual([at("activated").status, at("activated").message], ["done", null]);
    assert.equal(at("unread").status, "done");
    assert.match(at("unread").message ?? "", /Publish/);
    assert.deepEqual([at("error", "Signed out").status, at("error", "Signed out").message], ["failed", "Signed out"]);
    // Another offer's node says nothing about this run.
    assert.equal(liveListingRun(running, { offerId: "b", state: "error", message: null }).status, "running");
  });

  it("skips the one waiting for Save, cancels what has not started, and sums it up", () => {
    let runs = enqueueListingRuns([], [a, b, c]);
    runs = patchListingRun(runs, "a", { status: "done" });
    runs = patchListingRun(runs, "b", { status: "running" });
    runs = skipRunningListing(runs);
    assert.equal(runs[1].status, "skipped");
    assert.equal(nextListingRun(runs)?.offerId, "c");
    runs = cancelQueuedListings(runs);
    assert.deepEqual(runs.map((r) => r.offerId), ["a", "b"]);
    assert.ok(!listingQueueBusy(runs));
    assert.equal(listingRunSummary(runs), "1 listed · 1 skipped");
    assert.equal(listingRunLabel(runs[0]), "Listed");
  });

  it("asks a finished offer again on a retry", () => {
    let runs = enqueueListingRuns([], [a]);
    runs = patchListingRun(runs, "a", { status: "failed", message: "x" });
    runs = enqueueListingRuns(runs, [a]);
    assert.deepEqual(runs.map((r) => [r.offerId, r.status]), [["a", "queued"]]);
  });
});

describe("the photos made ahead (#2832)", () => {
  const d = { offerId: "d", offerNo: 4 };
  it("asks for the next two waiting offers while one is open, once each", () => {
    let runs = enqueueListingRuns([], [a, b, c, d]);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set()), [], "nothing before the first form opens");
    runs = patchListingRun(runs, "a", { status: "running" });
    assert.deepEqual(listingRunsToPrefetch(runs, new Set()), ["b", "c"]);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(["b"])), ["c"]);
    runs = patchListingRun(patchListingRun(runs, "a", { status: "done" }), "b", { status: "running" });
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(["b", "c"])), ["d"]);
  });
  it("asks for nothing once the waiting ones are cancelled", () => {
    let runs = patchListingRun(enqueueListingRuns([], [a, b, c]), "a", { status: "running" });
    runs = cancelQueuedListings(runs);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set()), []);
  });
});
