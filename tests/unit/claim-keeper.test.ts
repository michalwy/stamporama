import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { claimKeeper, type RenewClaims } from "../../src/lib/platform/claim-keeper";
import { LEASE_TIMES, now } from "../../src/lib/platform/lease-keeper";
import { pass, settle } from "./fake-lease";

// Keeping the claims on the jobs a process has in hand (#3534; ADR-0097 decision 1).

const { lastsMs, renewEveryMs, stopBeforeEndMs } = LEASE_TIMES;

describe("claimKeeper (#3534)", () => {
  /** The claims the database has, each until when. */
  let table: Map<string, number>;
  let asked: string[][];
  let away: boolean;

  const renew: RenewClaims = async (holders, ms) => {
    asked.push([...holders]);
    if (away) throw new Error("the database is away");
    const renewed = holders.filter((holder) => (table.get(holder) ?? 0) > Date.now());
    for (const holder of renewed) table.set(holder, Date.now() + ms);
    return renewed;
  };
  const take = (keeper: ReturnType<typeof claimKeeper>, holder: string) => {
    table.set(holder, Date.now() + lastsMs);
    return keeper.keep(holder, now());
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
    mock.method(console, "error", () => {});
    table = new Map();
    asked = [];
    away = false;
  });

  afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
  });

  it("keeps every claim for as long as its job takes, with one question for all of them", async () => {
    const keeper = claimKeeper(renew);
    const a = take(keeper, "a");
    const b = take(keeper, "b");
    await pass(5 * 60_000, 1_000);
    assert.deepEqual([a.held(), b.held()], [true, true]);
    assert.ok(asked.every((holders) => holders.join() === "a,b"));
    assert.equal(asked.length, (5 * 60_000) / renewEveryMs);
  });

  it("asks nothing while there are no claims, and again once there is one", async () => {
    const keeper = claimKeeper(renew);
    await pass(60_000, 1_000);
    const a = take(keeper, "a");
    a.drop();
    assert.equal(a.held(), false);
    await pass(60_000, 1_000);
    assert.deepEqual([asked, keeper.holders()], [[], []]);
    const b = take(keeper, "b");
    await pass(60_000, 1_000);
    assert.equal(b.held(), true);
    assert.ok(asked.every((holders) => holders.join() === "b"));
  });

  it("gives up one that is gone, for good, and keeps the others", async () => {
    const keeper = claimKeeper(renew);
    const a = take(keeper, "a");
    const b = take(keeper, "b");
    table.delete("a");
    await pass(renewEveryMs);
    assert.deepEqual([a.held(), b.held()], [false, true]);
    table.set("a", Date.now() + lastsMs);
    await pass(60_000, 1_000);
    assert.deepEqual([a.held(), b.held()], [false, true]);
    assert.deepEqual(keeper.holders(), ["a", "b"], "its job is still being run here");
  });

  it("counts on none for the last seconds while the database is away, and goes on once it is back in time", async () => {
    const keeper = claimKeeper(renew);
    const a = take(keeper, "a");
    away = true;
    await pass(lastsMs - stopBeforeEndMs - 1_000);
    assert.equal(a.held(), true);
    await pass(1_000);
    assert.equal(a.held(), false);
    away = false;
    await pass(3_000);
    assert.equal(a.held(), true, "it had not ended yet");
  });

  it("knows on waking from standing still that the time is over, before it asks anybody", async () => {
    const keeper = claimKeeper(renew);
    const a = take(keeper, "a");
    const later = Date.now() + lastsMs;
    const clock = mock.method(Date, "now", () => later);
    assert.equal(a.held(), false);
    clock.mock.restore();
    await settle();
  });
});
