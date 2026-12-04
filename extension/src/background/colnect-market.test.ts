import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { COLNECT_MARKET_ITEM_TIMEOUT_MS, runColnectMarket } from "./colnect-market";

// #2786: a Colnect tab that never answers the read held the offer's card on *Reading Colnect…* and
// the worker's in-flight guard with it. Asserted through a `chrome` double holding only the calls the
// run makes, with the tab's answer under the test's control.

function installChrome(answer: () => Promise<unknown>) {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      query: async () => [{ id: 5, status: "complete" }],
      create: async () => ({ id: 99, status: "complete" }),
      get: async (id: number) => ({ id, status: "complete" }),
      onUpdated: { addListener() {}, removeListener() {} },
      sendMessage: answer,
    },
    scripting: { executeScript: async () => [] },
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const task = { offerId: "o1", collectionId: "c1", items: [{ colnectId: "122553", label: "Fi·PL 2177" }] };

afterEach(() => {
  mock.timers.reset();
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});

describe("runColnectMarket (#2786)", () => {
  it("ends with an error naming the item when the Colnect tab never answers", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    installChrome(() => new Promise(() => {}));
    const run = runColnectMarket(task);
    await flush();
    mock.timers.tick(COLNECT_MARKET_ITEM_TIMEOUT_MS);
    const res = await run;
    assert.equal(res.ok, false);
    assert.match(!res.ok ? res.error : "", /did not answer while reading Fi·PL 2177/);
  });

  it("releases the in-flight guard, so pressing again reads again", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    installChrome(() => new Promise(() => {}));
    const first = runColnectMarket(task);
    await flush();
    mock.timers.tick(COLNECT_MARKET_ITEM_TIMEOUT_MS);
    await first;
    mock.timers.reset();

    const item = { colnectId: "122553", offers: [], lots: 0, unreadable: 0, pages: 1, truncated: false };
    installChrome(async () => ({ ok: true, signedInAs: "someone", item }));
    const again = await runColnectMarket(task);
    assert.deepEqual(again, { ok: true, read: { signedInAs: "someone", items: [item] } });
  });
});
