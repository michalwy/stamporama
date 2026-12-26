import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assistantActsOn,
  assistantRunsToPrepare,
  assistantRunLabel,
  assistantRunSummary,
  cancelQueued,
  createAssistantPreparation,
  enqueueRuns,
  liveRun,
  nextRun,
  offerAssistantFacts,
  patchRun,
  planAssistantRuns,
  queueBusy,
  type AssistantRun,
} from "../../src/lib/offer-assistant-runs";
import { needsActionRemedy } from "../../src/lib/offer-needs-action-remedy";

const colnect = {
  state: "active" as const,
  platformModule: "colnect",
  url: "https://colnect.com/en/sell/sale/abc",
  colnectSaleId: "abc",
  listingOutOfDate: false,
};
const forSale = { id: "s1", sold: false, soldElsewhere: false, needsAction: false };
const soldElsewhere = { id: "s2", sold: false, soldElsewhere: true, needsAction: true };
const biddingElsewhere = { id: "s3", sold: false, soldElsewhere: false, needsAction: true };

describe("offerAssistantFacts (#1969)", () => {
  it("is the offer screen's remedy, asked of the same sets", () => {
    for (const sets of [[soldElsewhere], [forSale, soldElsewhere], [forSale, biddingElsewhere], []]) {
      const facts = offerAssistantFacts({ ...colnect, sets });
      assert.deepEqual(
        facts?.remedy,
        needsActionRemedy({
          state: "active",
          needsAction: sets.some((s) => s.needsAction),
          listingOutOfDate: false,
          sets,
        })
      );
    }
  });

  it("highlights nothing on an offer in step", () => {
    assert.equal(offerAssistantFacts({ ...colnect, sets: [forSale] })?.remedy, null);
  });

  it("names the sets an update removes first", () => {
    assert.deepEqual(
      offerAssistantFacts({ ...colnect, sets: [forSale, soldElsewhere] })?.soldElsewhereSetIds,
      ["s2"]
    );
  });

  it("is null off Active and where the Assistant can do neither", () => {
    assert.equal(offerAssistantFacts({ ...colnect, state: "paused", sets: [soldElsewhere] }), null);
    assert.equal(
      offerAssistantFacts({ ...colnect, url: null, colnectSaleId: null, sets: [soldElsewhere] }),
      null
    );
    assert.equal(assistantActsOn({ ...colnect, platformModule: null }), false);
  });

  it("offers a highlight only where both actions are offered", () => {
    const noSale = offerAssistantFacts({ ...colnect, colnectSaleId: " ", sets: [soldElsewhere] });
    assert.equal(noSale?.closeSaleId, null);
    assert.equal(noSale?.update, true);
    assert.equal(noSale?.remedy, null);
  });
});

describe("planAssistantRuns (#1969)", () => {
  const close = { id: "a", assistant: offerAssistantFacts({ ...colnect, sets: [soldElsewhere] }) };
  const update = { id: "b", assistant: offerAssistantFacts({ ...colnect, sets: [forSale, soldElsewhere] }) };
  const inStep = { id: "c", assistant: offerAssistantFacts({ ...colnect, sets: [forSale] }) };
  const elsewhere = { id: "d", assistant: null };
  const ticked = [close, update, inStep, elsewhere];

  it("closes only what has nothing left to sell, and counts the rest", () => {
    const plan = planAssistantRuns(ticked, "close");
    assert.deepEqual(plan.run.map((o) => o.id), ["a"]);
    assert.equal(plan.skipped, 3);
  });

  it("updates only what still has something to sell and needs it", () => {
    const plan = planAssistantRuns(ticked, "update");
    assert.deepEqual(plan.run.map((o) => o.id), ["b"]);
    assert.equal(plan.skipped, 3);
  });
});

function run(offerId: string, act: "close" | "update" = "close") {
  return { offerId, offerNo: 1, label: offerId, act, saleId: "x", removeSetIds: [] };
}

describe("the Assistant queue (#1969)", () => {
  it("runs one at a time, in order", () => {
    let q = enqueueRuns([], [run("a"), run("b")]);
    assert.equal(nextRun(q)?.offerId, "a");
    q = patchRun(q, "a", { status: "running" });
    assert.equal(nextRun(q), null, "nothing starts while one is running");
    q = patchRun(q, "a", { status: "failed", message: "boom" });
    assert.equal(nextRun(q)?.offerId, "b", "a failure stops nothing else");
  });

  it("does not queue an offer twice, and requeues a finished one", () => {
    let q = enqueueRuns([], [run("a")]);
    q = enqueueRuns(q, [run("a")]);
    assert.equal(q.length, 1);
    q = patchRun(q, "a", { status: "failed", message: "boom" });
    q = enqueueRuns(q, [run("a")]);
    assert.deepEqual(q.map((r) => [r.offerId, r.status]), [["a", "queued"]]);
  });

  it("cancels what has not started and lets the running one finish", () => {
    let q = enqueueRuns([], [run("a"), run("b"), run("c")]);
    q = patchRun(q, "a", { status: "running" });
    q = cancelQueued(q);
    assert.deepEqual(q.map((r) => r.offerId), ["a"]);
    assert.equal(queueBusy(q), true);
    q = patchRun(q, "a", { status: "done" });
    assert.equal(queueBusy(q), false);
  });

  it("labels and summarises in the issue's words", () => {
    const [a] = enqueueRuns([], [run("a")]);
    assert.equal(assistantRunLabel(a), "Queued");
    assert.equal(assistantRunLabel({ ...a, message: "1 set sold elsewhere removed" }), "Queued · 1 set sold elsewhere removed");
    assert.equal(assistantRunLabel({ ...a, status: "running" }), "Closing…");
    assert.equal(assistantRunLabel({ ...a, status: "done" }), "Closed");
    assert.equal(assistantRunLabel({ ...a, status: "failed", message: "no tab" }), "Failed: no tab");
    const q: AssistantRun[] = [
      { ...a, status: "done" },
      { ...a, offerId: "b", act: "update", status: "done" },
      { ...a, offerId: "c", status: "failed" },
    ];
    assert.equal(assistantRunSummary(q), "1 closed · 1 updated · 1 failed");
  });
});

describe("liveRun (#1969)", () => {
  const [queued] = enqueueRuns([], [run("a")]);
  const close: AssistantRun = { ...queued, status: "running" };
  const update: AssistantRun = { ...queued, act: "update", status: "running" };

  it("fails the run on its node's error, which starts the next", () => {
    const failed = liveRun(close, null, { offerId: "a", state: "error", message: "not signed in" });
    assert.equal(failed.status, "failed");
    assert.equal(failed.message, "not signed in");
    assert.equal(nextRun([failed, ...enqueueRuns([], [run("b")])])?.offerId, "b");
  });

  it("reads only the node the run follows, for its own offer", () => {
    const error = { offerId: "a", state: "error", message: "x" };
    assert.equal(liveRun(close, error, null).status, "running", "an update's node is not a close's");
    assert.equal(liveRun(update, null, error).status, "running", "a close's node is not an update's");
    assert.equal(liveRun(close, null, { ...error, offerId: "b" }).status, "running");
    assert.equal(liveRun({ ...close, status: "done" }, null, error).status, "done");
  });

  it("keeps a confirmed close running until the withdrawal settles it", () => {
    const closed = liveRun(close, null, { offerId: "a", state: "closed", message: "Closed." });
    assert.equal(closed.status, "running");
    assert.equal(closed.message, "Withdrawing…");
  });

  it("waits on the collector's Save", () => {
    const filled = liveRun(update, { offerId: "a", state: "filled", message: "Filled." }, null);
    assert.equal(filled.status, "running");
    assert.equal(filled.message, "Waiting for you to save it on Colnect");
  });
});

describe("assistantRunsToPrepare (#3080, #3681)", () => {
  const updates = (ids: string[]) => enqueueRuns([], ids.map((id) => run(id, "update")));
  const ids = (runs: AssistantRun[]) => runs.map((r) => r.offerId);

  it("asks nothing until a run is in progress", () => {
    assert.deepEqual(assistantRunsToPrepare(updates(["a", "b"])), []);
  });

  it("takes the next ten queued updates behind the running one", () => {
    const all = Array.from({ length: 13 }, (_, i) => `o${i}`);
    const q = patchRun(updates(all), "o0", { status: "running" });
    assert.deepEqual(ids(assistantRunsToPrepare(q)), all.slice(1, 11));
    assert.deepEqual(ids(assistantRunsToPrepare(q, 2)), ["o1", "o2"]);
  });

  it("takes updates that remove sets sold elsewhere first, and leaves out closes", () => {
    let q = enqueueRuns(
      [],
      [run("a", "update"), run("b", "close"), { ...run("c", "update"), removeSetIds: ["s1"] }, run("d", "update")]
    );
    q = patchRun(q, "a", { status: "running" });
    assert.deepEqual(ids(assistantRunsToPrepare(q)), ["c", "d"]);
  });

  it("asks nothing for finished or cancelled runs", () => {
    let q = patchRun(updates(["a", "b", "c"]), "a", { status: "done" });
    q = patchRun(q, "b", { status: "running" });
    assert.deepEqual(ids(assistantRunsToPrepare(q)), ["c"]);
    assert.deepEqual(assistantRunsToPrepare(cancelQueued(q)), []);
  });
});

describe("createAssistantPreparation (#3681)", () => {
  const update = (offerId: string, ...removeSetIds: string[]): AssistantRun => ({
    ...run(offerId, "update"),
    removeSetIds,
    status: "queued",
    message: null,
  });
  /** Everything already due has run: each step below ends by itself unless a test holds it. */
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  /** A preparation over recorded steps. `hold` keeps an offer's removal open until it is let go;
   *  `refuse` answers it with an error, `lose` throws. */
  function setUp(opts: { hold?: string; refuse?: string[]; lose?: string[] } = {}) {
    const log: string[] = [];
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const preparation = createAssistantPreparation({
      removeSets: async (offerId, setIds) => {
        log.push(`remove ${offerId}: ${setIds.join(",")}`);
        if (opts.hold === offerId) await held;
        if (opts.lose?.includes(offerId)) throw new Error("no answer");
        return { status: opts.refuse?.includes(offerId) ? "error" : "success" };
      },
      makePhotos: async (offerId) => {
        log.push(`photos ${offerId}`);
      },
      onRemoved: (offerId, count) => log.push(`removed ${offerId}: ${count}`),
      onWorking: (working) => log.push(working ? "working" : "idle"),
    });
    return { preparation, log, letGo: () => letGo() };
  }

  it("removes first, then makes the photos, one offer after another, each once", async () => {
    const { preparation, log } = setUp();
    preparation.ahead([update("b", "s1", "s2"), update("c")]);
    preparation.ahead([update("b", "s1", "s2"), update("c"), update("d", "s3")]);
    await settled();
    preparation.ahead([update("c"), update("d", "s3")]);
    await settled();
    assert.deepEqual(log, [
      "working",
      "remove b: s1,s2",
      "removed b: 2",
      "photos b",
      "photos c",
      "remove d: s3",
      "removed d: 1",
      "photos d",
      "idle",
    ]);
  });

  it("leaves a prepared offer's turn nothing to remove", async () => {
    const { preparation } = setUp();
    preparation.ahead([update("b", "s1")]);
    await settled();
    assert.deepEqual(await preparation.turn(update("b", "s1")), []);
    assert.deepEqual(await preparation.turn(update("b", "s1", "s9")), ["s9"], "only what it has not removed");
  });

  it("makes a turn wait for the preparation under way, and removes nothing twice", async () => {
    const { preparation, log, letGo } = setUp({ hold: "b" });
    preparation.ahead([update("b", "s1"), update("c", "s2")]);
    let toRemove: string[] | null = null;
    const turn = preparation.turn(update("b", "s1")).then((ids) => (toRemove = ids));
    await settled();
    assert.equal(toRemove, null, "the turn waits");
    letGo();
    await turn;
    assert.deepEqual(toRemove, []);
    assert.equal(log.filter((l) => l.startsWith("remove b")).length, 1);
    assert.ok(log.includes("photos b"), "its photos were asked for before the turn goes on");
  });

  it("leaves a preparation not started yet to the turn", async () => {
    const { preparation, log, letGo } = setUp({ hold: "b" });
    preparation.ahead([update("b", "s1"), update("c", "s2")]);
    assert.deepEqual(await preparation.turn(update("c", "s2")), ["s2"], "without waiting for b");
    letGo();
    await settled();
    assert.ok(!log.some((l) => l.startsWith("remove c")), "nobody else removes them meanwhile");
  });

  it("starts nothing more once the queue is stopped, and finishes the one under way", async () => {
    const { preparation, log, letGo } = setUp({ hold: "b" });
    preparation.ahead([update("b", "s1"), update("c", "s2"), update("d")]);
    preparation.stop();
    letGo();
    await settled();
    assert.deepEqual(log, ["working", "remove b: s1", "removed b: 1", "photos b", "idle"]);
  });

  it("prepares an offer queued again after a stop, without removing its sets again", async () => {
    const { preparation, log } = setUp();
    preparation.ahead([update("b", "s1")]);
    await settled();
    preparation.stop();
    log.length = 0;
    preparation.ahead([update("b", "s1"), update("c", "s2")]);
    await settled();
    assert.deepEqual(log, ["working", "photos b", "remove c: s2", "removed c: 1", "photos c", "idle"]);
  });

  it("leaves a failed preparation to the turn, and goes on with the next offer", async () => {
    // `b` is refused, as when the sale that took its set was cancelled meanwhile; `c` gets no answer.
    const { preparation, log } = setUp({ refuse: ["b"], lose: ["c"] });
    preparation.ahead([update("b", "s1"), update("c", "s2"), update("d", "s3")]);
    await settled();
    assert.deepEqual(await preparation.turn(update("b", "s1")), ["s1"]);
    assert.deepEqual(await preparation.turn(update("c", "s2")), ["s2"]);
    assert.deepEqual(await preparation.turn(update("d", "s3")), []);
    assert.ok(!log.includes("photos b") && !log.includes("photos c"), "no photos of sets still to go");
  });
});
