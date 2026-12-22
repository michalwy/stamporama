import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { prisma } from "../../src/lib/db";
import { refreshDelcampeCategories } from "../../src/lib/delcampe-category-catalog";
import {
  askForDelcampePass,
  beginDelcampePass,
  DelcampePassCutOffError,
  delcampePassState,
} from "../../src/lib/delcampe-category-pass";
import { delcampeCategoryWorker } from "../../src/lib/delcampe-category-worker";
import { until, wait } from "./fixtures/background-workers";
import { categoryIds, categoryPages } from "./fixtures/delcampe-pages";
import type { DelcampeProcessEvent, DelcampeProcessOptions } from "./fixtures/delcampe-process";

// One pass over Delcampe's category pages at a time, for the whole installation (#3453), with real
// processes on one database. Delcampe is four pages here and the pace between them is the real one, so
// a pass takes about four seconds. The lease and the list are the installation's own, so the tests run
// one after another.

const LEASE = "delcampe-categories";
const stamp = `${Date.now()}-${process.pid}`;
const background = `test-delcampe-${stamp}`;
/** The lease of the background work, and who is there. */
const backgroundLeases = { name: { startsWith: background } };

const stored = async () =>
  (await prisma.delcampeCategory.findMany({ orderBy: { id: "asc" }, select: { id: true } })).map((row) => row.id);
const YESTERDAY = ["101", "900"];
/** The rest of a pass's time goes by, as it does when its process is gone. */
const letItsTimePass = () => prisma.$executeRaw`UPDATE "lease" SET "endsAt" = now() WHERE "name" = ${LEASE}`;

class Installation {
  readonly processes: { child: ChildProcess; events: DelcampeProcessEvent[] }[] = [];

  /** Start a process; whichever is first of those with background work on makes the pass. */
  async start(backgroundJobs: "on" | "off") {
    const options: DelcampeProcessOptions = { lease: background, channel: `test_delcampe_${stamp}` };
    const child = fork(path.join(__dirname, "fixtures/delcampe-process.ts"), [JSON.stringify(options)], {
      env: { ...process.env, STAMPORAMA_BACKGROUND_JOBS: backgroundJobs },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const events: DelcampeProcessEvent[] = [];
    child.on("message", (event) => events.push(event as DelcampeProcessEvent));
    this.processes.push({ child, events });
    await until("the process is up", () => events.some((e) => e.event === "ready"));
    return { child, events, pages: () => events.filter((e) => e.event === "page").length };
  }

  /** Every page any of them read, in order of its path. */
  pages(): string[] {
    return this.processes.flatMap(({ events }) => events.flatMap((e) => (e.event === "page" ? [e.path] : []))).sort();
  }

  end(): void {
    for (const { child } of this.processes) child.kill("SIGKILL");
  }
}

const EVERY_PAGE = Object.keys(categoryPages).sort();

describe("reading Delcampe's category list once at a time (#3453)", () => {
  let installation: Installation;

  const forget = async () => {
    await prisma.lease.deleteMany({ where: { OR: [{ name: LEASE }, backgroundLeases] } });
    await prisma.delcampeCategory.deleteMany({});
  };

  beforeEach(async () => {
    await forget();
    const refreshedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.delcampeCategory.createMany({
      data: YESTERDAY.map((id) => ({ id, name: `n${id}`, path: `Stamps > n${id}`, refreshedAt })),
    });
    installation = new Installation();
  });

  afterEach(async () => {
    installation.end();
    mock.restoreAll();
  });

  after(forget);

  it("makes one pass for two processes that ask at once, and answers them at once", async () => {
    const working = await installation.start("on");
    const other = await installation.start("on");
    const serving = await installation.start("off");
    assert.deepEqual(await delcampePassState(), { state: "none" });
    for (const { child } of [working, serving]) child.send("ask");
    await until("both have their answer", () =>
      [working, serving].every(({ events }) => events.some((e) => e.event === "asked"))
    );
    assert.ok(installation.pages().length < EVERY_PAGE.length, "long before the pass is over");
    await until("the pass runs", async () => (await delcampePassState()).state === "running");
    // Asking in the middle of it is asking for this one, and beginning another does nothing.
    serving.child.send("ask");
    serving.child.send("refresh");
    await until("the other pass was not begun", () =>
      serving.events.some((e) => e.event === "refreshed" && e.read === null)
    );
    assert.deepEqual(await stored(), YESTERDAY, "the list is yesterday's until the pass is over");

    await until("the pass is over", async () => (await delcampePassState()).state === "done");
    assert.deepEqual(await delcampePassState(), {
      state: "done",
      report: {
        read: 5,
        changes: { added: 4, removed: 1, changed: 1, unchanged: 0 },
        complete: true,
        message: null,
      },
    });
    assert.deepEqual(await stored(), categoryIds);
    await wait(500);
    assert.deepEqual(installation.pages(), EVERY_PAGE, "each page once, in one process");
    assert.deepEqual([working.pages(), other.pages()].sort(), [0, EVERY_PAGE.length], "one that works");
  });

  it("makes one pass for two processes that begin one at once", async () => {
    const processes = [await installation.start("off"), await installation.start("off")];
    for (const { child } of processes) child.send("refresh");
    await until("both are done", () => processes.every(({ events }) => events.some((e) => e.event === "refreshed")));
    const read = processes.flatMap(({ events }) => events.flatMap((e) => (e.event === "refreshed" ? [e.read] : [])));
    assert.deepEqual(read.sort(), [5, null]);
    assert.deepEqual(installation.pages(), EVERY_PAGE);
  });

  it("leaves the list whole when a pass is killed, and the next waits for its lease and no longer", async () => {
    const first = await installation.start("on");
    first.child.send("ask");
    await until("it is in the middle of its pass", () => first.pages() === 2);
    first.child.kill("SIGKILL");
    await until("it is gone", () => first.child.signalCode !== null);
    assert.deepEqual(await stored(), YESTERDAY);
    const [{ leftMs }] = await prisma.$queryRaw<{ leftMs: number }[]>`
      SELECT (EXTRACT(EPOCH FROM "endsAt" - now()) * 1000)::double precision AS "leftMs" FROM "lease" WHERE "name" = ${LEASE}`;
    assert.ok(leftMs > 0 && leftMs <= 30_000, `${leftMs} ms of its time are left`);
    assert.equal(await beginDelcampePass(), null);

    await letItsTimePass();
    const second = await installation.start("on");
    await wait(500);
    assert.deepEqual(await delcampePassState(), { state: "cut-off" });
    assert.equal(second.pages(), 0, "not begun again by itself");
    second.child.send("ask");
    await until("the next pass is over", async () => (await delcampePassState()).state === "done");
    assert.deepEqual(await stored(), categoryIds);
  });

  describe("in one process", () => {
    const answer = (fetch: (path: string) => Promise<Response>) =>
      mock.method(globalThis, "fetch", (input: string) => fetch(new URL(input).pathname));

    before(() => void (process.env.STAMPORAMA_BACKGROUND_JOBS = "off"));

    it("writes nothing for a pass whose time was up while another began", async () => {
      answer(async (path) => new Response(categoryPages[path].replaceAll("<a ", "<b ")));
      const stalled = await beginDelcampePass();
      await letItsTimePass();
      const next = await beginDelcampePass();
      assert.ok(stalled && next);
      await assert.rejects(refreshDelcampeCategories(stalled), DelcampePassCutOffError);
      assert.deepEqual(await stored(), YESTERDAY);
      assert.deepEqual(await delcampePassState(), { state: "running" }, "the other one still is");
      await next.release();
      assert.deepEqual(await delcampePassState(), { state: "cut-off" });
    });

    it("keeps what a pass that stopped short had read, deletes nothing, and says why", async () => {
      answer(async (path) => {
        if (path.endsWith("/asia/")) throw new Error("Delcampe did not answer.");
        return new Response(categoryPages[path]);
      });
      const result = await refreshDelcampeCategories();
      assert.equal(result?.complete, false);
      assert.deepEqual(await stored(), ["101", "102", "900"]);
      assert.deepEqual(await delcampePassState(), {
        state: "done",
        report: {
          read: 2,
          changes: { added: 1, removed: 0, changed: 1, unchanged: 0 },
          complete: false,
          message: "Delcampe did not answer.",
        },
      });
    });

    it("asks again for a pass that a clean stop interrupted", async () => {
      const idle = { waiting: 0, since: null, inHand: 0 };
      assert.deepEqual([await delcampeCategoryWorker.queueDepth(), await delcampeCategoryWorker.load()], [0, idle]);
      const before = Date.now();
      await askForDelcampePass();
      assert.equal(await delcampeCategoryWorker.queueDepth(), 1);
      const asked = await delcampeCategoryWorker.load();
      assert.deepEqual({ ...asked, since: null }, { ...idle, waiting: 1 });
      assert.ok(Math.abs(asked!.since!.getTime() - before) < 60_000, "since it was asked for");
      const pass = await beginDelcampePass({ onlyIfAsked: true });
      assert.ok(pass);
      assert.deepEqual(await delcampeCategoryWorker.load(), { ...idle, inHand: 1 });
      assert.equal(await beginDelcampePass({ onlyIfAsked: true }), null, "one asked for is one made");
      await delcampeCategoryWorker.giveBack(pass);
      assert.equal(pass.held(), false, "so its walk ends before the next page");
      assert.deepEqual(await delcampePassState(), { state: "asked" });
      const daily = await beginDelcampePass();
      assert.ok(daily, "and any pass that begins is the one asked for");
      assert.equal(await delcampeCategoryWorker.queueDepth(), 0);
      await daily.release();
    });
  });
});
