import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  keepLease,
  LEASE_TIMES,
  takeLease,
  type LeaseKeeper,
  type LeaseStore,
  type LeaseWords,
} from "../../src/lib/platform/lease-keeper";
import { deferred, FakeLeaseTable, pass, settle } from "./fake-lease";

// Holding the lease on background work (#3450; ADR-0094 decision 6): one holder at a time, a holder
// that stops counting on it before its time ends, and a next one that waits no longer than it must.

const { lastsMs, askEveryMs, stopBeforeEndMs } = LEASE_TIMES;

const WORDS: LeaseWords = { lease: "the lease", othersAre: "another's", gained: "this process has it" };

let keepers: LeaseKeeper[] = [];

/** One process keeping the lease, and what it was told. */
function process_(
  store: LeaseStore,
  ended: () => Promise<void> = async () => {},
  ready?: () => Promise<boolean>,
  under?: LeaseKeeper
) {
  const told: string[] = [];
  const keeper = keepLease({
    store,
    words: WORDS,
    ready,
    under,
    gained: () => void told.push("gained"),
    async lost() {
      told.push("lost");
      await ended();
    },
  });
  keepers.push(keeper);
  return { keeper, told };
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
});

afterEach(async () => {
  // Not awaited: one whose question is never answered has only the caller's own limit on a stop.
  for (const keeper of keepers) void keeper.stop();
  await settle();
  keepers = [];
  mock.restoreAll();
  mock.timers.reset();
});

describe("keepLease (#3450)", () => {
  it("gains a free lease at once and keeps it for as long as it runs", async () => {
    const table = new FakeLeaseTable();
    const { keeper, told } = process_(table.store("a"));
    assert.equal(keeper.held(), false, "not before the database said so");
    await settle();
    assert.equal(keeper.held(), true);
    await pass(10 * 60_000, 1_000);
    assert.equal(keeper.held(), true);
    assert.deepEqual(told, ["gained"]);
    assert.equal(table.row!.term, 1);
  });

  it("lets one of two processes hold it, and the other wait", async () => {
    const table = new FakeLeaseTable();
    const a = process_(table.store("a"));
    const b = process_(table.store("b"));
    await settle();
    for (let i = 0; i < 120; i += 1) {
      assert.deepEqual([a.keeper.held(), b.keeper.held()], [true, false]);
      await pass(1_000);
    }
    assert.deepEqual(b.told, []);
  });

  it("is not asked for by a process that is not ready, and ready once is enough (#3460)", async () => {
    const table = new FakeLeaseTable();
    let answer = false;
    let asked = 0;
    const early = process_(table.store("early"), undefined, async () => (asked++, answer));
    await settle();
    await pass(5 * askEveryMs, askEveryMs);
    assert.equal(asked, 6);
    assert.equal(table.row, null, "the lease is left alone");

    answer = true;
    await pass(askEveryMs, askEveryMs);
    assert.deepEqual([early.keeper.held(), early.told], [true, ["gained"]]);
    await pass(10 * lastsMs, 1_000);
    assert.equal(asked, 7);
  });

  it("goes to the next process as soon as a holder that stops has given it back", async () => {
    const table = new FakeLeaseTable();
    const a = process_(table.store("a"));
    const b = process_(table.store("b"));
    await pass(15_000);
    await a.keeper.stop();
    assert.equal(a.keeper.held(), false);
    assert.equal(table.heldBy(), null);
    await pass(askEveryMs);
    assert.equal(b.keeper.held(), true);
    assert.equal(table.row!.term, 2);
    const { renew } = table.asked;
    await pass(9_000);
    assert.equal(table.asked.renew, renew, "the one that stopped asks nothing more");
  });

  it("goes to the next process when a holder that was killed has run out of time, and not before", async () => {
    const table = new FakeLeaseTable();
    // A process that took it and was never heard of again.
    await table.store("killed").take();
    const b = process_(table.store("b"));
    await pass(lastsMs - 500);
    assert.equal(b.keeper.held(), false);
    await pass(500);
    assert.equal(b.keeper.held(), true);
  });

  it("is taken anew by its own holder without a wait", async () => {
    const table = new FakeLeaseTable();
    await table.store("a").take();
    const a = process_(table.store("a"));
    await settle();
    assert.equal(a.keeper.held(), true);
    assert.equal(table.row!.term, 2);
  });

  for (const [how, answer] of [
    ["refuses every question", () => Promise.reject(new Error("connection refused"))],
    ["never answers", () => new Promise<void>(() => {})],
  ] as const) {
    it(`stops counting on it before its time ends when the database ${how}`, async () => {
      const table = new FakeLeaseTable();
      let away = false;
      const a = process_(table.store("a", () => (away ? answer() : Promise.resolve())));
      const b = process_(table.store("b"));
      await pass(12_000);
      away = true;
      const endsAt = table.row!.endsAt;
      while (a.keeper.held()) {
        assert.ok(Date.now() < endsAt - stopBeforeEndMs + 500, "it should have stopped by now");
        await pass(500);
      }
      assert.equal(table.heldBy(), "a", "by the database it still has the lease, so nobody else has it");
      await pass(500);
      assert.deepEqual(a.told, ["gained", "lost"]);
      await pass(stopBeforeEndMs + askEveryMs);
      assert.equal(b.keeper.held(), true);

      // Back on the line, it waits like any other.
      away = false;
      await pass(2 * lastsMs, 1_000);
      assert.deepEqual([a.keeper.held(), b.keeper.held()], [false, true]);
    });
  }

  it("rides out a database that is away for less than that", async () => {
    const table = new FakeLeaseTable();
    let away = false;
    const a = process_(table.store("a", async () => {
      if (away) throw new Error("connection refused");
    }));
    await pass(9_500);
    away = true;
    await pass(12_000);
    away = false;
    await pass(60_000);
    assert.equal(a.keeper.held(), true);
    assert.deepEqual(a.told, ["gained"]);
  });

  it("knows it is lost the moment it wakes from standing still, before any timer has fired", async () => {
    const table = new FakeLeaseTable();
    const a = process_(table.store("a"));
    await settle();
    // A clock that ran on while no timer did: what a process sees that was stopped for a minute.
    const later = Date.now() + 60_000;
    mock.method(Date, "now", () => later);
    assert.equal(a.keeper.held(), false);
  });

  it("does not count on an answer that took longer to come than the lease lasts", async () => {
    const table = new FakeLeaseTable();
    const real = table.store("a");
    let slow = true;
    const a = process_({
      ...real,
      take: async () => {
        const answer = await real.take();
        if (slow) await new Promise((resolve) => setTimeout(resolve, lastsMs - 1_000));
        slow = false;
        return answer;
      },
    });
    await settle();
    await pass(lastsMs - 1_500);
    assert.deepEqual(a.told, []);
    await pass(500);
    assert.deepEqual(a.told, ["gained"], "only the second, prompt answer counted");
    assert.equal(table.asked.take, 2);
  });

  it("asks again only once what it began under the lease has ended", async () => {
    const table = new FakeLeaseTable();
    const inHand = deferred();
    const a = process_(table.store("a"), () => inHand.promise);
    await settle();
    table.row!.term += 1; // Somebody else's now.
    table.row!.holder = "b";
    await pass(60_000);
    assert.deepEqual(a.told, ["gained", "lost"]);
    assert.equal(table.asked.take, 1);
    inHand.resolve();
    await settle();
    assert.equal(a.keeper.held(), true);
    assert.deepEqual(a.told, ["gained", "lost", "gained"]);
  });

  it("stops at once whatever it is waiting for, and never fails for a database that is away", async () => {
    const table = new FakeLeaseTable();
    let away = false;
    const reach = async () => {
      if (away) throw new Error("connection refused");
    };
    const a = process_(table.store("a", reach));
    const b = process_(table.store("b", reach));
    await settle();
    away = true;
    await Promise.all([a.keeper.stop(), b.keeper.stop()]);
    assert.deepEqual([a.keeper.held(), b.keeper.held()], [false, false]);
    assert.equal(table.heldBy(), "a", "it ends by itself");
  });
});

describe("a lease that processes hold together (#3533)", () => {
  it("is held by all of one generation at once, in one term, and joining takes it from nobody", async () => {
    const table = new FakeLeaseTable();
    const a = process_(table.sharedStore("a"));
    await pass(5_000);
    const b = process_(table.sharedStore("b"));
    await pass(10 * 60_000, 1_000);
    assert.deepEqual([a.keeper.held(), b.keeper.held()], [true, true]);
    assert.deepEqual([a.told, b.told], [["gained"], ["gained"]]);
    assert.equal(table.row!.term, 1);
  });

  /** What cannot share it with the present generation, and how many such processes hold it at once. */
  const OTHERS = {
    "an older version, which holds it under a process's id": {
      names: ["old"],
      store: (table: FakeLeaseTable, name: string) => table.store(name),
    },
    "another generation": {
      names: ["old 1", "old 2"],
      store: (table: FakeLeaseTable, name: string) => table.sharedStore(name, 2),
    },
  };
  const PRESENT = {
    names: ["new 1", "new 2"],
    store: (table: FakeLeaseTable, name: string) => table.sharedStore(name, 1),
  };

  for (const [which, other] of Object.entries(OTHERS)) {
    for (const [how, first, next] of [
      ["waits for the ones that share it", PRESENT, other],
      ["is waited for by them", other, PRESENT],
    ] as const) {
      it(`${which}, ${how}`, async () => {
        const table = new FakeLeaseTable();
        const holding = first.names.map((name) => process_(first.store(table, name)));
        await settle();
        const waiting = next.names.map((name) => process_(next.store(table, name)));
        await pass(3 * lastsMs, 1_000);
        assert.ok(holding.every(({ keeper }) => keeper.held()));

        // They have it once the last of the others has stopped, and not before.
        for (const { keeper } of holding) {
          assert.ok(waiting.every(({ told }) => told.length === 0));
          await keeper.stop();
          await pass(askEveryMs);
        }
        assert.ok(waiting.every(({ keeper }) => keeper.held()));
        assert.equal(table.row!.term, 2);
      });
    }
  }

  it("ends by itself when the last process that held it was killed, and not while another lives", async () => {
    const table = new FakeLeaseTable();
    await table.sharedStore("killed").take();
    const b = process_(table.sharedStore("b"));
    const older = process_(table.store("older"));
    await pass(3 * lastsMs, 1_000);
    assert.deepEqual([b.keeper.held(), older.keeper.held()], [true, false]);
    await b.keeper.stop();
    await pass(askEveryMs);
    assert.equal(older.keeper.held(), true, "the killed one is not taken for one that is there");
  });
});

describe("a lease under another (#3533)", () => {
  it("is asked for only while the other is held", async () => {
    const [outer, inner] = [new FakeLeaseTable(), new FakeLeaseTable()];
    await outer.store("other").take();
    const over = process_(outer.store("me"));
    const under = process_(inner.store("me"), undefined, undefined, over.keeper);
    await pass(lastsMs - 1_000);
    assert.equal(inner.asked.take, 0);
    await pass(1_000 + askEveryMs);
    assert.deepEqual([over.keeper.held(), under.keeper.held()], [true, true]);
  });

  it("is lost with the other at once, and also when the other is back before it was looked at", async () => {
    const [outer, inner] = [new FakeLeaseTable(), new FakeLeaseTable()];
    const over = process_(outer.store("me"));
    await settle();
    const under = process_(inner.store("me"), undefined, undefined, over.keeper);
    await pass(3_000);
    assert.equal(under.keeper.held(), true);
    // Somebody else had it for a moment.
    outer.row = { holder: "other", term: 7, endsAt: Date.now() + 1 };
    await pass(LEASE_TIMES.renewEveryMs - 3_000);
    assert.deepEqual(over.told, ["gained", "lost", "gained"]);
    assert.equal(over.keeper.held(), true);
    assert.equal(under.keeper.held(), false, "what it was taken under is gone");
    await pass(LEASE_TIMES.renewEveryMs);
    assert.deepEqual(under.told, ["gained", "lost", "gained"]);
    assert.equal(under.keeper.held(), true);
  });
});

describe("takeLease (#3453)", () => {
  it("answers null when the lease is another's, and holds it until it is released when it is free", async () => {
    const table = new FakeLeaseTable();
    const mine = await takeLease(table.store("me"));
    assert.ok(mine);
    assert.equal(await takeLease(table.store("other")), null);
    await pass(5 * LEASE_TIMES.lastsMs);
    assert.equal(mine.held(), true);
    assert.equal(table.heldBy(), "me", "renewed all along");
    await mine.release();
    assert.equal(mine.held(), false);
    assert.equal(table.heldBy(), null);
    const { renew } = table.asked;
    await pass(LEASE_TIMES.lastsMs);
    assert.equal(table.asked.renew, renew, "and asked for no more");
  });

  it("is not held any more once another has it, and leaves it alone", async () => {
    const table = new FakeLeaseTable();
    const mine = await takeLease(table.store("me"));
    table.row = { holder: "other", term: 2, endsAt: Date.now() + LEASE_TIMES.lastsMs };
    await pass(LEASE_TIMES.renewEveryMs);
    assert.equal(mine!.held(), false);
    await mine!.release();
    assert.equal(table.heldBy(), "other");
  });

  it("outlives a renewal that fails, and not a database that stays away", async () => {
    const table = new FakeLeaseTable();
    let away = false;
    const mine = await takeLease(
      table.store("me", async () => {
        if (away) throw new Error("no database");
      })
    );
    away = true;
    await pass(LEASE_TIMES.renewEveryMs);
    away = false;
    await pass(LEASE_TIMES.renewEveryMs);
    assert.equal(mine!.held(), true);
    away = true;
    await pass(LEASE_TIMES.lastsMs - LEASE_TIMES.stopBeforeEndMs);
    assert.equal(mine!.held(), false);
    await mine!.release();
  });
});
