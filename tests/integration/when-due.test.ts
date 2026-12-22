import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { leaseStore } from "../../src/lib/platform/leases";
import { whenDue } from "../../src/lib/platform/when-due";
import { wait } from "./fixtures/background-workers";

// Work that is due once in so long for the installation (#3537; ADR-0097 decision 6), asked for here as
// often as a few processes would.

const stamp = `${Date.now()}-${process.pid}`;
const TIMES = { lastsMs: 60_000, renewEveryMs: 10_000, askEveryMs: 100, stopBeforeEndMs: 5_000 };

describe("whenDue", () => {
  after(() => prisma.lease.deleteMany({ where: { name: { startsWith: "pass/", contains: stamp } } }));

  /** Ask for the work; the answers say whether it was done. */
  function work(what: string, everyMs: number, does: () => Promise<unknown> = async () => {}) {
    const name = `${what}-${stamp}`;
    let done = 0;
    return {
      row: `pass/${name}`,
      done: () => done,
      ask: () =>
        whenDue(
          name,
          everyMs,
          async () => {
            done += 1;
            await does();
          },
          TIMES
        ),
    };
  }

  it("does it once however many ask, and again once it is due", async () => {
    const { ask, done } = work("once", 1_500);
    const answers = await Promise.all(Array.from({ length: 8 }, ask));
    assert.deepEqual(answers.filter(Boolean), [true]);
    assert.equal(await ask(), false);
    assert.equal(done(), 1);
    await wait(1_600);
    assert.equal(await ask(), true);
    assert.equal(done(), 2);
  });

  it("counts from when it began, and is due at once after work that took longer", async () => {
    const { ask, done } = work("long", 300, () => wait(500));
    const first = ask();
    await wait(400);
    assert.equal(await ask(), false, "somebody is still at it");
    assert.equal(await first, true);
    assert.equal(await ask(), true);
    assert.equal(done(), 2);
  });

  it("lets work that failed wait its turn", async () => {
    const { ask, done } = work("failed", 60_000, async () => {
      throw new Error("Not today.");
    });
    await assert.rejects(ask(), /Not today/);
    assert.equal(await ask(), false);
    assert.equal(done(), 1);
  });

  it("is begun again by another once the lease of one that died has ended", async () => {
    const { row, ask, done } = work("died", 60_000);
    assert.ok("term" in (await leaseStore(row, { holder: "somebody", lastsMs: 700 }).take()));
    assert.equal(await ask(), false);
    await wait(800);
    assert.equal(await ask(), true);
    assert.equal(done(), 1);
  });
});
