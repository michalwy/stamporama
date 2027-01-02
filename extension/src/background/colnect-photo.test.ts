import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { COLNECT_PHOTO_INTERVAL_MS, COLNECT_PHOTO_TIMEOUT_MS, runColnectPhoto } from "./colnect-photo";

// #3788, through a `chrome` double holding only the calls the read makes.

function installChrome(answer: (tabId: number, msg: { colnectId: string }) => Promise<unknown>) {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      query: async () => [{ id: 5, status: "complete" }],
      get: async (id: number) => ({ id, status: "complete" }),
      onUpdated: { addListener() {}, removeListener() {} },
      sendMessage: answer,
    },
    scripting: { executeScript: async () => [] },
  };
}

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** Each test starts an hour on, so the pause after the test before it is over. */
let hour = 0;
const startClock = () => mock.timers.enable({ apis: ["setTimeout", "Date"], now: ++hour * 3_600_000 });

afterEach(() => {
  mock.timers.reset();
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});

describe("runColnectPhoto (#3788)", () => {
  it("hands the content script's answer back as it is, a challenge included", async () => {
    startClock();
    const answer = { ok: false, error: "Human Challenge", challenged: true };
    installChrome(async () => answer);
    assert.deepEqual(await runColnectPhoto("1"), answer);
  });

  it("reads one at a time, a pause apart", async () => {
    startClock();
    const asked: string[] = [];
    let release = (): void => {};
    installChrome((_tab, msg) => {
      asked.push(msg.colnectId);
      return new Promise((resolve) => (release = () => resolve({ ok: true, imageUrl: null, variants: null })));
    });
    const first = runColnectPhoto("1");
    const second = runColnectPhoto("2");
    await flush();
    assert.deepEqual(asked, ["1"], "the second waits for the first");
    release();
    await first;
    await flush();
    mock.timers.tick(COLNECT_PHOTO_INTERVAL_MS - 1);
    await flush();
    assert.deepEqual(asked, ["1"], "and for the pause after it");
    mock.timers.tick(1);
    await flush();
    assert.deepEqual(asked, ["1", "2"]);
    release();
    await second;
  });

  it("gives up on a tab that never answers, and the next read still runs", async () => {
    startClock();
    installChrome(() => new Promise(() => {}));
    const stuck = runColnectPhoto("1");
    await flush();
    mock.timers.tick(COLNECT_PHOTO_TIMEOUT_MS);
    const res = await stuck;
    assert.match(!res.ok ? res.error : "", /did not answer/);

    const answer = {
      ok: true,
      imageUrl: "https://i.colnect.net/f/1.jpg",
      variants: { variants: true, minorVariants: 3, minorVariantOf: null },
    };
    installChrome(async () => answer);
    const next = runColnectPhoto("2");
    await flush();
    mock.timers.tick(COLNECT_PHOTO_INTERVAL_MS);
    assert.deepEqual(await next, answer);
  });
});
