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

    await installation.migrate();
    assert.deepEqual(await health(copies, "ready"), [200, 200]);
    await until("the worker has the work", copies[1].hasTheWork);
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

    await old.stop();
    await pages(collector, web);
  });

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
