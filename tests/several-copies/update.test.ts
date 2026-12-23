import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { Collector, Installation, until, type Copy } from "./fixtures/installation";

// The moment of an update (#3460; ADR-0094 decisions 2, 3 and 13): copies of this version started
// before its migrations have run, and the previous release still serving after them. The previous
// release is its published image, so what runs beside the new code is what installations really have.

describe("copies started before the migrations have run (#3460)", () => {
  let installation: Installation;
  afterEach(() => installation?.end());

  const health = (copies: Copy[], which: "live" | "ready") => Promise.all(copies.map((copy) => copy.health(which)));

  it("wait for an empty database to be given its tables", async () => {
    installation = await Installation.create("empty");
    const copies = [await installation.web("web"), await installation.worker("worker")];
    await until("both are live", async () => (await health(copies, "live")).every((status) => status === 200));
    assert.deepEqual(await health(copies, "ready"), [503, 503]);

    assert.deepEqual(copies.map((copy) => copy.connectedAs()), [null, null], "the role may yet be made, so neither settles for the owner");

    await installation.migrate();
    assert.deepEqual(await health(copies, "ready"), [200, 200]);
    await until("the worker works", copies[1].hasTheWork);
    await connectedAsTheRole(copies);
  });

  it("leave everything to the previous release until then, and work beside it afterwards", async () => {
    installation = await Installation.create("update");
    await installation.migrateToPrevious();
    // One machine, one disk: how an installation that never chose otherwise is arranged.
    const disk = installation.disk();
    const old = await installation.previousWeb("previous release", disk);
    await until("the previous release answers", async () => (await old.health("live")) !== null, 60_000);
    const collector = await Collector.signUp(installation, old);
    const before = await collector.sendCard(() => [old]);

    const web = await installation.web("web", { STAMPORAMA_DATA_DIR: disk });
    const worker = await installation.worker("worker", { STAMPORAMA_DATA_DIR: disk });
    await until("both are live", async () => (await health([web, worker], "live")).every((status) => status === 200));
    // Just after a release the two versions have the same migrations, and nothing to wait for.
    const { rows } = await installation.db.query<{ name: string }>(`select migration_name as name from _prisma_migrations`);
    const ran = new Set(rows.map(({ name }) => name));
    const shipped = (await readdir("prisma/migrations", { withFileTypes: true })).filter((entry) => entry.isDirectory());
    const waits = shipped.some(({ name }) => !ran.has(name));
    assert.deepEqual(await health([web, worker], "ready"), waits ? [503, 503] : [200, 200]);
    assert.equal(worker.hasTheWork() && waits, false);
    await pages(collector, old);

    await installation.migrate();
    assert.deepEqual(await health([web, worker], "ready"), [200, 200]);
    // One session, and both versions answer it: the proxy sends a person to either.
    await pages(collector, old);
    await pages(collector, web);
    // What the previous release queued before and after is done by the new worker.
    const after = await collector.sendCard(() => [old]);
    for (const { id } of [before, after]) await installation.prepared(id);

    await connectedAsTheRole([web, worker]);

    await old.stop();
    await pages(collector, web);

    // Back to the previous release, which knows no role: it connects as the owner, as it always has.
    await Promise.all([web.stop(), worker.stop()]);
    const back = await installation.previousWeb("previous release again", disk);
    await until("the previous release answers again", async () => (await back.health("ready")) === 200, 60_000);
    await pages(collector, back);
  });

  it("do each job once beside the previous release's worker, and all of them when it has stopped", async () => {
    installation = await Installation.create("workers", { STAMPORAMA_ALLOW_REGISTRATION: "true" });
    await installation.migrateToPrevious();
    const disk = installation.disk();
    const old = await installation.previousWorker("previous worker", disk);
    await until("the previous worker works", old.hasTheWork, 60_000);

    await installation.migrate();
    const web = await (await installation.web("web", { STAMPORAMA_DATA_DIR: disk })).untilReady();
    const workers: Copy[] = [];
    for (const name of ["worker 1", "worker 2"]) {
      workers.push(await (await installation.worker(name, { STAMPORAMA_DATA_DIR: disk })).untilReady());
    }
    // Whether the two versions share the work or the new one waits differs from release to release.
    const people = [await Collector.signUp(installation, web), await Collector.signUp(installation, web, "d")];
    const cards = async () => {
      const sent = await Promise.all(people.map((person) => person.sendCard(() => [web])));
      for (const { id } of sent) await installation.prepared(id);
    };
    await cards();
    await cards();

    await old.stop();
    for (const worker of workers) await until(`${worker.name} works`, worker.hasTheWork);
    await cards();
    const done = () =>
      installation.one<{ sheets: number; runs: number; failed: number }>(
        `select (select count(*)::int from scan_sheet) as sheets, count(*)::int as runs, (count(*) filter (where outcome <> 'ok'))::int as failed
         from background_job_run where job = 'scan-upload-worker'`
      );
    // A run is written down just after its scan counts as prepared.
    await until("every run is written down", async () => (await done()).runs >= 6);
    assert.deepEqual(await done(), { sheets: 6, runs: 6, failed: 0 });
  });

  /** Each says so at the next look it takes, every two seconds. */
  async function connectedAsTheRole(copies: Copy[]): Promise<void> {
    for (const copy of copies) await until(`${copy.name} says as whom it is connected`, () => copy.connectedAs() !== null);
    assert.deepEqual(copies.map((copy) => copy.connectedAs()), copies.map(() => installation.role));
  }

  /** The screens that read the most, each answered whole. */
  async function pages(collector: Collector, copy: Copy): Promise<void> {
    for (const screen of ["purchases", "purchases/p-c", "inventory", "offers", "settings"]) {
      const response = await collector.ask(copy, `/c/c/${screen}`);
      const text = await response.text();
      assert.equal(response.status, 200, `${copy.name} /c/c/${screen}`);
      assert.doesNotMatch(text, /Application error|NEXT_REDIRECT/, `${copy.name} /c/c/${screen}`);
    }
  }
});
