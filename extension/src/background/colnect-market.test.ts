import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { COLNECT_MARKET_ITEM_TIMEOUT_MS, runColnectMarket } from "./colnect-market";

// #2786: a Colnect tab that never answers the read held the offer's card on *Reading Colnect…* and
// the worker's in-flight guard with it. Asserted through a `chrome` double holding only the calls the
// run makes, with the tab's answer under the test's control.

function installChrome(answer: (...args: unknown[]) => Promise<unknown>) {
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

const noWait = async () => {};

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

describe("runColnectMarket — lots that could be the offer (#3087)", () => {
  it("reads each candidate lot's page once and hands back its items, not the lists' lots", async () => {
    const lot = { saleCode: "hMQKvF", amount: "2.97", currency: "EUR", originalPrice: null, seller: "x", note: null, grades: ["1", "1"], count: 2 };
    const item = (colnectId: string) => ({ colnectId, offers: [], lots: 1, lotListings: [lot], unreadable: 0, pages: 1, truncated: false });
    const asked: string[] = [];
    installChrome(async (...args: unknown[]) => {
      const msg = args[1] as { type: string; colnectId?: string; saleCode?: string };
      asked.push(msg.type);
      if (msg.type === "colnect-sale-fetch") {
        return { ok: true, items: [{ colnectId: "1", grade: "1" }, { colnectId: "2", grade: "1" }] };
      }
      return { ok: true, signedInAs: "me", item: item(msg.colnectId!) };
    });
    const res = await runColnectMarket(
      {
        offerId: "o2",
        collectionId: "c1",
        items: [{ colnectId: "1", label: "a" }, { colnectId: "2", label: "b" }],
        wholeOffer: { grades: ["1", "1"] },
      },
      { wait: noWait }
    );
    assert.ok(res.ok);
    assert.deepEqual(asked, ["colnect-market-fetch", "colnect-market-fetch", "colnect-sale-fetch"]);
    assert.deepEqual(res.read.lots, [
      { saleCode: "hMQKvF", amount: "2.97", currency: "EUR", originalPrice: null, seller: "x", note: null, items: [{ colnectId: "1", grade: "1" }, { colnectId: "2", grade: "1" }] },
    ]);
    assert.equal(res.read.lotsUnchecked, 0);
    assert.equal("lotListings" in res.read.items[0], false);
  });
});

describe("runColnectMarket — Colnect's Human Challenge (#3247)", () => {
  const challenged = { ok: false, error: "Colnect showed its Human Challenge page", challenged: true };
  const lot = (saleCode: string, amount: string) => ({ saleCode, amount, currency: "EUR", originalPrice: null, seller: "x", note: null, grades: ["1", "1"], count: 2 });
  const item = (colnectId: string) => ({
    colnectId,
    offers: [],
    lots: 2,
    lotListings: [lot("A", "1.00"), lot("B", "2.00")],
    unreadable: 0,
    pages: 1,
    truncated: false,
  });
  const setTask = {
    offerId: "o3",
    collectionId: "c1",
    items: [{ colnectId: "1", label: "a" }, { colnectId: "2", label: "b" }, { colnectId: "3", label: "c" }],
    wholeOffer: { grades: ["1", "1"] },
  };

  it("ends the read at the stamp it met the challenge on, and asks Colnect nothing more", async () => {
    const asked: string[] = [];
    installChrome(async (...args: unknown[]) => {
      const msg = args[1] as { colnectId?: string };
      asked.push(msg.colnectId!);
      return msg.colnectId === "2" ? challenged : { ok: true, signedInAs: "me", item: item(msg.colnectId!) };
    });
    const res = await runColnectMarket(setTask, { wait: noWait });
    assert.deepEqual(res, { ok: false, error: "Colnect showed its Human Challenge page" });
    assert.deepEqual(asked, ["1", "2"]);
  });

  it("ends the read on a lot page that meets it, rather than counting one lot unchecked and going on", async () => {
    const asked: string[] = [];
    installChrome(async (...args: unknown[]) => {
      const msg = args[1] as { type: string; colnectId?: string; saleCode?: string };
      asked.push(msg.saleCode ?? msg.colnectId!);
      if (msg.type === "colnect-sale-fetch") return challenged;
      return { ok: true, signedInAs: "me", item: item(msg.colnectId!) };
    });
    const res = await runColnectMarket(setTask, { wait: noWait });
    assert.equal(res.ok, false);
    assert.deepEqual(asked, ["1", "2", "3", "A"]);
  });

  it("pauses 2–4 s before every request after the first, stamps and lot pages alike", async () => {
    const waits: number[] = [];
    installChrome(async (...args: unknown[]) => {
      const msg = args[1] as { type: string; colnectId?: string };
      if (msg.type === "colnect-sale-fetch") return { ok: true, items: [{ colnectId: "1", grade: "1" }, { colnectId: "2", grade: "1" }] };
      return { ok: true, signedInAs: "me", item: item(msg.colnectId!) };
    });
    const res = await runColnectMarket(setTask, { wait: async (ms) => void waits.push(ms) });
    assert.ok(res.ok);
    // Two more stamps, then two lot pages.
    assert.equal(waits.length, 4);
    for (const ms of waits) assert.ok(ms >= 2_000 && ms <= 4_000, `${ms}`);
  });
});
