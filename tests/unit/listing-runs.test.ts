import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cancelQueuedListings,
  enqueueListingRuns,
  GATHER_PAGE_SIZE,
  gatherRemainingPages,
  readGatherPageSize,
  LISTING_PHOTO_LOOKAHEAD,
  listingHandoffUnderWay,
  listingPhotosAhead,
  listingPhotosAheadLabel,
  listingQueueBusy,
  listingQueueProgress,
  listingRunLabel,
  listingRunSummary,
  listingRunsToPrefetch,
  liveListingRun,
  nextListingRun,
  patchListingRun,
  postedNotRecordedMessage,
  skipRunningListing,
  thrownReason,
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
  it("asks for the next waiting offers up to the lookahead while one is open, once each", () => {
    let runs = enqueueListingRuns([], [a, b, c, d]);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(), 2), [], "nothing before the first form opens");
    runs = patchListingRun(runs, "a", { status: "running" });
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(), 2), ["b", "c"]);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(["b"]), 2), ["c"]);
    runs = patchListingRun(patchListingRun(runs, "a", { status: "done" }), "b", { status: "running" });
    assert.deepEqual(listingRunsToPrefetch(runs, new Set(["b", "c"]), 2), ["d"]);
  });
  it("runs ten offers ahead by default (#3681, the owner on 2026-12-26)", () => {
    assert.equal(LISTING_PHOTO_LOOKAHEAD, 10);
    const more = Array.from({ length: 12 }, (_, i) => ({ offerId: `o${i}`, offerNo: 5 + i }));
    const runs = patchListingRun(enqueueListingRuns([], [a, ...more]), "a", { status: "running" });
    assert.deepEqual(listingRunsToPrefetch(runs, new Set()), more.slice(0, 10).map((o) => o.offerId));
  });
  it("asks for nothing once the waiting ones are cancelled", () => {
    let runs = patchListingRun(enqueueListingRuns([], [a, b, c]), "a", { status: "running" });
    runs = cancelQueuedListings(runs);
    assert.deepEqual(listingRunsToPrefetch(runs, new Set()), []);
  });
});

describe("how far ahead the photos are (#3398)", () => {
  const d = { offerId: "d", offerNo: 4 };
  const photos = (known: Record<string, "making" | "ready">) => (offerId: string) => known[offerId] ?? null;

  it("says on a waiting row whether its photos are made, or being made", () => {
    const [run] = enqueueListingRuns([], [a]);
    assert.equal(listingRunLabel(run), "Queued to list");
    assert.equal(listingRunLabel(run, "ready"), "Queued to list · photos ready");
    assert.equal(listingRunLabel(run, "making"), "Queued to list · making its photos…");
    // Only a waiting row: a run that is open or over says what it always said.
    assert.equal(listingRunLabel({ ...run, status: "done" }, "ready"), "Listed");
  });

  it("counts the offers with photos made from the next one in line", () => {
    const runs = patchListingRun(enqueueListingRuns([], [a, b, c, d]), "a", { status: "running" });
    assert.deepEqual(listingPhotosAhead(runs, photos({ b: "ready", c: "ready", d: "making" })), {
      ready: 2,
      making: true,
    });
    // Photos made further back do not count while the next in line has none: its form waits on them.
    assert.deepEqual(listingPhotosAhead(runs, photos({ c: "ready", d: "ready" })), { ready: 0, making: false });
    assert.deepEqual(listingPhotosAhead(runs, photos({ b: "making", c: "ready" })), { ready: 0, making: true });
    // The open run's own photos are its handoff's to make: not ahead of anything.
    assert.deepEqual(listingPhotosAhead(runs, photos({ a: "ready" })), { ready: 0, making: false });
  });

  it("says so in the queue strip's words, and nothing when there is nothing to say", () => {
    assert.equal(listingPhotosAheadLabel({ ready: 3, making: false }), "photos ready for the next 3");
    assert.equal(listingPhotosAheadLabel({ ready: 3, making: true }), "photos ready for the next 3, making more…");
    assert.equal(listingPhotosAheadLabel({ ready: 0, making: true }), "making the next photos…");
    assert.equal(listingPhotosAheadLabel({ ready: 0, making: false }), null);
  });
});

describe("List all gathers the rest of the list outside the list's query (#2930)", () => {
  const o = (id: string) => ({ id });
  it("appends the pages after the cursor in order", async () => {
    const pages: Record<string, { items: { id: string }[]; nextCursor: string | null }> = {
      "2": { items: [o("c"), o("d")], nextCursor: "4" },
      "4": { items: [o("e")], nextCursor: null },
    };
    const asked: string[] = [];
    const all = await gatherRemainingPages([o("a"), o("b")], "2", async (cursor) => {
      asked.push(cursor);
      return pages[cursor];
    });
    assert.deepEqual(all.map((x) => x.id), ["a", "b", "c", "d", "e"]);
    assert.deepEqual(asked, ["2", "4"]);
  });
  it("asks nothing when the list is all loaded", async () => {
    const all = await gatherRemainingPages([o("a")], null, async () => assert.fail("no page to ask"));
    assert.deepEqual(all.map((x) => x.id), ["a"]);
  });
  it("keeps an offer met twice once, where the pages shifted", async () => {
    const all = await gatherRemainingPages([o("a"), o("b")], "2", async () => ({
      items: [o("b"), o("c")],
      nextCursor: null,
    }));
    assert.deepEqual(all.map((x) => x.id), ["a", "b", "c"]);
  });
  it("fails as a whole when a page fails", async () => {
    await assert.rejects(
      gatherRemainingPages([o("a")], "1", async () => {
        throw new Error("down");
      }),
      /down/
    );
  });
});

describe("Gathering the list asks for larger pages, capped (#3093)", () => {
  it("reads a positive whole number, capped at the gathering size", () => {
    assert.equal(readGatherPageSize("100"), 100);
    assert.equal(readGatherPageSize("40"), 40);
    assert.equal(readGatherPageSize("5000"), GATHER_PAGE_SIZE);
  });
  it("leaves the list's own page size where none is asked or it is not a page size", () => {
    for (const value of [null, undefined, "", "0", "-5", "2.5", "abc", "10x"]) {
      assert.equal(readGatherPageSize(value), undefined, String(value));
    }
  });
});

describe("a listing posted but not recorded (#3245)", () => {
  it("names the listing's address, the reason and the act that records it", () => {
    const m = postedNotRecordedMessage("Colnect", "https://colnect.com/en/market/sale/h3gy3g", "network error");
    assert.match(m, /^Posted on Colnect at https:\/\/colnect\.com\/en\/market\/sale\/h3gy3g/);
    assert.match(m, /could not be activated: network error\./);
    assert.match(m, /Publish…/);
  });

  it("falls back to neutral words for a missing platform name or reason", () => {
    const m = postedNotRecordedMessage(null, "https://example.test/x", "  ");
    assert.match(m, /^Posted on the platform at https:\/\/example\.test\/x/);
    assert.match(m, /unknown error/);
  });

  it("turns a thrown error into a reason that asks for a reload", () => {
    assert.equal(thrownReason(new Error("Failed to fetch")), "Failed to fetch (reload the page)");
    assert.equal(thrownReason("boom"), "boom (reload the page)");
    assert.equal(thrownReason(undefined), "Stamporama did not answer (reload the page)");
  });

  it("ends the queue's run as failed with that message, so the next form opens", () => {
    const message = postedNotRecordedMessage("Colnect", "https://colnect.com/en/market/sale/x", "boom");
    const run: ListingRun = { offerId: "a", offerNo: 1, status: "running", message: null };
    const ended = liveListingRun(run, { offerId: "a", state: "error", message });
    assert.equal(ended.status, "failed");
    assert.equal(ended.message, message);
    assert.equal(nextListingRun([ended, { offerId: "b", offerNo: 2, status: "queued", message: null }])?.offerId, "b");
  });
});

describe("keeping a listing handoff awake (#3245)", () => {
  it("holds while the handoff is under way and lets go once it has ended", () => {
    for (const s of ["generating", "loading", "running", "filled", "listed"]) assert.equal(listingHandoffUnderWay(s), true, s);
    for (const s of ["activated", "unread", "updated", "error", null, undefined]) assert.equal(listingHandoffUnderWay(s), false, String(s));
  });

  it("counts finished runs of all runs for the tab title", () => {
    const runs: ListingRun[] = [
      { offerId: "a", offerNo: 1, status: "done", message: null },
      { offerId: "b", offerNo: 2, status: "failed", message: "x" },
      { offerId: "c", offerNo: 3, status: "skipped", message: null },
      { offerId: "d", offerNo: 4, status: "running", message: null },
      { offerId: "e", offerNo: 5, status: "queued", message: null },
    ];
    assert.deepEqual(listingQueueProgress(runs), { done: 3, total: 5 });
  });
});
