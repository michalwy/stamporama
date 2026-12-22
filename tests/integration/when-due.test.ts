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

  /** Ask for the work; the answers say whether it was done here, or for how long it is not to be. */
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

  const notFor = (answer: "done" | { heldForMs: number }) => {
    if (answer === "done") assert.fail("it was done");
    return answer.heldForMs;
  };

  it("does it once however many ask, and again once it is due", async () => {
    const { ask, done } = work("once", 3_000);
    const answers = await Promise.all(Array.from({ length: 8 }, ask));
    assert.equal(answers.filter((answer) => answer === "done").length, 1);
    const left = notFor(await ask());
    assert.ok(left > 0 && left <= 3_000);
    assert.equal(done(), 1);
    await wait(left + 50);
    assert.equal(await ask(), "done");
    assert.equal(done(), 2);
  });

  it("counts from when it began, and passes over the turns that went by meanwhile", async () => {
    const { ask, done } = work("long", 2_000, () => wait(2_500));
    const first = ask();
    await wait(400);
    assert.ok(notFor(await ask()) > 50_000, "somebody is still at it");
    assert.equal(await first, "done");
    const left = notFor(await ask());
    assert.ok(left > 0 && left <= 1_500, `due in ${left} ms, four seconds after it began`);
    await wait(left + 50);
    assert.equal(await ask(), "done");
    assert.equal(done(), 2);
  });

  it("is due whenever nobody is at it, with no interval: what comes in turn (#3538)", async () => {
    const { ask, done } = work("in-turn", 0, () => wait(1_000));
    const answers = await Promise.all([ask(), ask()]);
    assert.equal(answers.filter((answer) => answer === "done").length, 1);
    assert.equal(await ask(), "done");
    assert.equal(done(), 2);
  });

  it("is over when it was done, though its lease ended meanwhile, unless another has begun it", async () => {
    const { row, ask, done } = work("stalled", 60_000, () => prisma.lease.update({ where: { name: row }, data: { endsAt: new Date(0) } }));
    assert.equal(await ask(), "done");
    assert.ok(notFor(await ask()) > 50_000);
    assert.equal(done(), 1);
  });

  it("lets work that failed wait its turn", async () => {
    const { ask, done } = work("failed", 60_000, async () => {
      throw new Error("Not today.");
    });
    await assert.rejects(ask(), /Not today/);
    assert.ok(notFor(await ask()) > 0);
    assert.equal(done(), 1);
  });

  it("is begun again by another once the lease of one that died has ended", async () => {
    const { row, ask, done } = work("died", 60_000);
    assert.ok("term" in (await leaseStore(row, { holder: "somebody", lastsMs: 700 }).take()));
    assert.ok(notFor(await ask()) > 0);
    await wait(800);
    assert.equal(await ask(), "done");
    assert.equal(done(), 1);
  });
});
