import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { onceEvery, queueMetricsText, workersWanted, type QueueFigures } from "../../src/lib/platform/metrics";

// What a worker says about the queues (#3540; ADR-0097 decision 10). That the figures are right is seen in
// `tests/integration/queue-load.test.ts`, and the worker saying them in `worker.test.ts`.

describe("queueMetricsText", () => {
  it("states three figures of each queue and one of them all, as Prometheus reads them", () => {
    const now = new Date("2026-12-22T12:00:00.000Z");
    const text = queueMetricsText(
      [
        { queue: "mail-worker", atOnce: 1, onPictures: false, waiting: 0, since: null, inHand: 1 },
        { queue: "scan-upload-worker", atOnce: 1, onPictures: true, waiting: 3, since: new Date("2026-12-22T11:58:29.600Z"), inHand: 2 },
        // The moment is another machine's, whose clock is ahead.
        { queue: "offer-photo-worker", atOnce: 1, onPictures: true, waiting: 1, since: new Date("2026-12-22T12:00:02.000Z"), inHand: 0 },
      ],
      now
    );
    assert.equal(
      text,
      `# HELP stamporama_queue_waiting_jobs Jobs that another worker could start now.
# TYPE stamporama_queue_waiting_jobs gauge
stamporama_queue_waiting_jobs{queue="mail-worker"} 0
stamporama_queue_waiting_jobs{queue="scan-upload-worker"} 3
stamporama_queue_waiting_jobs{queue="offer-photo-worker"} 1
# HELP stamporama_queue_oldest_waiting_seconds How long the first of the jobs that another worker could start now has been able to start, or 0.
# TYPE stamporama_queue_oldest_waiting_seconds gauge
stamporama_queue_oldest_waiting_seconds{queue="mail-worker"} 0
stamporama_queue_oldest_waiting_seconds{queue="scan-upload-worker"} 90
stamporama_queue_oldest_waiting_seconds{queue="offer-photo-worker"} 0
# HELP stamporama_queue_jobs_in_hand Jobs being done, by all workers together.
# TYPE stamporama_queue_jobs_in_hand gauge
stamporama_queue_jobs_in_hand{queue="mail-worker"} 1
stamporama_queue_jobs_in_hand{queue="scan-upload-worker"} 2
stamporama_queue_jobs_in_hand{queue="offer-photo-worker"} 0
# HELP stamporama_workers_wanted How many workers could be busy now.
# TYPE stamporama_workers_wanted gauge
stamporama_workers_wanted 6
`
    );
  });
});

describe("workersWanted", () => {
  const queue = (jobs: { waiting?: number; inHand?: number }, atOnce = 1, onPictures = false): QueueFigures => ({
    queue: "any",
    since: null,
    waiting: jobs.waiting ?? 0,
    inHand: jobs.inHand ?? 0,
    atOnce,
    onPictures,
  });

  it("is nothing when there is nothing to do", () => {
    assert.equal(workersWanted([]), 0);
    assert.equal(workersWanted([queue({}), queue({}, 5), queue({}, 1, true)]), 0);
  });

  it("does not ask for more workers than have work, where one does several jobs at once", () => {
    assert.equal(workersWanted([queue({ inHand: 5 }, 5)]), 1);
    assert.equal(workersWanted([queue({ inHand: 5, waiting: 1 }, 5)]), 2);
  });

  it("counts what is in hand, so that a busy worker is not taken for one too many", () => {
    assert.equal(workersWanted([queue({ inHand: 3 }, 1, true)]), 3);
  });

  it("takes the queue that needs most, since a worker does them side by side", () => {
    assert.equal(workersWanted([queue({ inHand: 1 }), queue({ waiting: 1 }), queue({ waiting: 7 }, 4)]), 2);
  });

  it("adds up the queues that work on pictures, each by what one worker does at once", () => {
    const pictures = [queue({ waiting: 1 }, 1, true), queue({ inHand: 1 }, 1, true), queue({ waiting: 2, inHand: 1 }, 2, true)];
    assert.equal(workersWanted(pictures), 4);
    assert.equal(workersWanted([...pictures, queue({ waiting: 3 })]), 4);
    assert.equal(workersWanted([...pictures, queue({ waiting: 5 })]), 5);
  });
});

describe("onceEvery", () => {
  it("reads once in so long, counted from when the last read ended", async () => {
    let at = 0;
    let reads = 0;
    let end: (value: number) => void = () => {};
    const ask = onceEvery(5_000, () => new Promise<number>((resolve) => ((reads += 1), (end = resolve))), () => at);

    const [first, second] = [ask(), ask()];
    at = 9_000;
    const third = ask(); // still being read
    end(1);
    assert.deepEqual(await Promise.all([first, second, third]), [1, 1, 1]);
    at = 13_999;
    assert.equal(await ask(), 1);
    assert.equal(reads, 1);
    at = 14_000;
    const next = ask();
    end(2);
    assert.equal(await next, 2);
    assert.equal(reads, 2);
  });

  it("does not ask a database in trouble more often", async () => {
    let at = 0;
    let reads = 0;
    const ask = onceEvery(5_000, async () => {
      reads += 1;
      if (reads === 1) throw new Error("away");
      return reads;
    }, () => at);
    await assert.rejects(ask(), /away/);
    at = 4_999;
    await assert.rejects(ask(), /away/);
    at = 5_000;
    assert.equal(await ask(), 2);
  });
});

describe("the list of queues", () => {
  it("has every queue of the app, so none is left out of the figures", async () => {
    const lib = path.join(process.cwd(), "src", "lib");
    const files = (await readdir(lib, { recursive: true })).filter((file) => file.endsWith(".ts"));
    const queues: string[] = [];
    for (const file of files) {
      const source = await readFile(path.join(lib, file), "utf8");
      queues.push(...[...source.matchAll(/^export const (\w+) = (?:sharedQueue|queueWorker)[<(]/gm)].map(([, name]) => name));
    }
    const list = await readFile(path.join(lib, "queue-workers.ts"), "utf8");
    const listed = /QUEUE_WORKERS[^=]*= \[(.*?)^\];/ms.exec(list)![1].match(/^ {2}\w+(?=,$)/gm)!.map((name) => name.trim());
    assert.ok(queues.length >= 9, `only ${queues} were found`);
    assert.deepEqual(listed.sort(), queues.sort());
  });
});
