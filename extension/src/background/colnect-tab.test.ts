import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { COLNECT_INJECT_TIMEOUT_MS, colnectTab } from "./colnect-tab";

// #1292: a Colnect tab open from before the Assistant was loaded has no content script, and a message
// to it has nobody to answer. What is asserted is that no tab is handed back without the script having
// been put into it — through a `chrome` double holding only the calls `colnectTab` makes.

interface FakeTab {
  id?: number;
  status?: string;
  discarded?: boolean;
}

function installChrome(open: FakeTab[], refuse: number[] = [], hang: number[] = []) {
  const seen = { injected: [] as number[], created: 0 };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      query: async () => open,
      create: async () => {
        seen.created += 1;
        return { id: 99, status: "loading" };
      },
      get: async (id: number) => ({ id, status: "complete" }),
      onUpdated: { addListener() {}, removeListener() {} },
    },
    scripting: {
      executeScript: async ({ target }: { target: { tabId: number } }) => {
        if (refuse.includes(target.tabId)) throw new Error("Cannot access contents of the page.");
        if (hang.includes(target.tabId)) return new Promise(() => {});
        seen.injected.push(target.tabId);
        return [];
      },
    },
  };
  return seen;
}

afterEach(() => {
  mock.timers.reset();
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});

describe("colnectTab (#1292)", () => {
  it("puts the content script into a Colnect tab that was already open", async () => {
    const seen = installChrome([{ id: 5, status: "complete" }]);
    assert.equal(await colnectTab(), 5);
    assert.deepEqual(seen.injected, [5]);
    assert.equal(seen.created, 0);
  });

  it("passes over a discarded tab, which has no document to run in", async () => {
    const seen = installChrome([
      { id: 5, status: "unloaded", discarded: true },
      { id: 6, status: "complete" },
    ]);
    assert.equal(await colnectTab(), 6);
    assert.deepEqual(seen.injected, [6]);
  });

  it("opens a new tab when no open one will take the script", async () => {
    const seen = installChrome([{ id: 5, status: "complete" }], [5]);
    assert.equal(await colnectTab(), 99);
    assert.deepEqual(seen.injected, [99]);
    assert.equal(seen.created, 1);
  });

  it("hands back no tab at all rather than one nothing is listening in", async () => {
    installChrome([], [99]);
    assert.equal(await colnectTab(), null);
  });

  // #2786: a tab whose renderer has stopped answering never settles the injection, and a run that
  // waited on it waited for ever. It is passed over like a refusing one once the limit is up.
  it("passes over a tab that does not take the script in time", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const seen = installChrome([{ id: 5, status: "complete" }, { id: 6, status: "complete" }], [], [5]);
    const found = colnectTab();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    mock.timers.tick(COLNECT_INJECT_TIMEOUT_MS);
    assert.equal(await found, 6);
    assert.deepEqual(seen.injected, [6]);
  });
});
