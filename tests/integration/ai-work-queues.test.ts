import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-work-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import { startNoHurrySuggestions } from "../../src/lib/ai-suggestions/batch-reads";
import { getCatalogueFillStatus, startCatalogueFill } from "../../src/lib/ai-suggestions/catalogue-fill";
import { getPhotoRead, startPhotoRead } from "../../src/lib/ai-suggestions/photo-identify";
import { prisma } from "../../src/lib/db";
import {
  aiCollection,
  aiUser,
  phonePhoto,
  removeAiUser,
  stampsToFill,
  waitingTiles,
  whileBatchWasUnknown,
} from "./fixtures/ai-collection";
import type { AiProcessEvent, AiProcessOptions } from "./fixtures/ai-process";
import { AiProvider, reachProviderAt } from "./fixtures/ai-provider";
import { BackgroundProcess, until, wait } from "./fixtures/background-workers";
import { SOON_OVER } from "./fixtures/shared-queue-workers";

// AI work a press starts (#3452; ADR-0094 §8), done by processes of its own with the provider played by
// a server they all reach: each kind is stopped in the middle, by a kill, and finished by another
// process, and nothing the provider took is sent twice. And several processes share it (#3537;
// ADR-0097): different collections side by side, one collection's work one by one. What becomes of a
// batch in each way its sending can fail is `ai-batch-sending.test.ts`'s.

const stamp = `${Date.now()}-${process.pid}`;
const ownerId = `test-user-ai-work-${stamp}`;
const otherId = `test-user-ai-work-other-${stamp}`;

/** Every file under the data folder whose path names `part`. */
const filesNaming = (part: string): string[] =>
  existsSync(DATA_DIR) ? readdirSync(DATA_DIR, { recursive: true }).map(String).filter((file) => file.includes(part) && path.extname(file)) : [];

describe("AI work started by a press, with several processes (#3452)", () => {
  let provider: AiProvider;
  let restore = () => {};
  let running: BackgroundProcess<AiProcessEvent>[] = [];

  before(async () => {
    await aiUser(ownerId);
    await aiUser(otherId);
  });

  afterEach(async () => {
    await Promise.all(running.map((p) => p.end()));
    running = [];
    restore();
    provider.close();
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    for (const person of [ownerId, otherId]) {
      const collections = await prisma.collection.findMany({ where: { ownerId: person }, select: { id: true } });
      for (const { id } of collections) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
      await removeAiUser(person);
    }
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A collection, another person's beside it, a provider, and processes that share the AI work of both. */
  async function setUp(what: string, { lookEveryMs = 50 } = {}) {
    provider = await new AiProvider().start();
    restore = reachProviderAt(provider.url);
    const collectionId = await aiCollection(ownerId, `ai-work-${what}-${stamp}`);
    const otherCollectionId = await aiCollection(otherId, `ai-work-${what}-other-${stamp}`);
    const options: AiProcessOptions = {
      lease: `test-ai-${what}-${stamp}`,
      times: SOON_OVER,
      collectionIds: [collectionId, otherCollectionId],
      providerUrl: provider.url,
      stampsPerBatch: 2,
      lookEveryMs,
    };
    return {
      collectionId,
      otherCollectionId,
      /** Start a process, and wait until it works. */
      async start(): Promise<BackgroundProcess<AiProcessEvent>> {
        const started = new BackgroundProcess<AiProcessEvent>("ai-process.ts", options, { STAMPORAMA_BACKGROUND_JOBS: "on" });
        running.push(started);
        await until("the process works", () => started.has("working"));
        return started;
      },
    };
  }

  /** The provider takes every batch, and lets nobody know until `open` is called. */
  function keepWaiting(): () => void {
    let open = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    provider.onBatch = async () => {
      await opened;
      return { taken: true, answer: "yes" };
    };
    return open;
  }

  /** So many batches are on their way to the provider, and no more while both processes look again and again. */
  async function onTheirWay(count: number): Promise<void> {
    await until(`${count} batch(es) are on their way`, () => provider.batchRequests === count);
    await wait(500);
    assert.equal(provider.batchRequests, count);
  }

  const readsDone = (collectionId: string) => prisma.aiBatchRead.count({ where: { collectionId, status: "done" } });
  const proposals = (collectionId: string) => prisma.aiCatalogueProposal.count({ where: { collectionId } });
  const once = (sent: readonly string[]) => assert.equal(new Set(sent).size, sent.length, `sent twice: ${sent.join(", ")}`);

  it("finishes a catalogue fill whose process was killed between its batches", async () => {
    const { collectionId, start } = await setUp("fill");
    const stamps = await stampsToFill(collectionId, 5);
    // The second batch never reaches the provider's books, and nobody answers.
    provider.onBatch = (n) => (n === 2 ? { taken: false, answer: "hold" } : { taken: true, answer: "yes" });
    provider.ended = false;
    const first = await start();
    assert.deepEqual(await startCatalogueFill(ownerId, collectionId), { ok: true, stamps: 5 });
    await until("the second batch is on its way", () => provider.batchRequests === 2);
    assert.deepEqual((await getCatalogueFillStatus(ownerId, collectionId)).preparing, { done: 4, total: 5 });
    await first.end();

    await start();
    await whileBatchWasUnknown(collectionId);
    await until("the run is sent", async () => (await prisma.aiCatalogueFillRun.count({ where: { collectionId, status: "sent" } })) === 1);
    assert.deepEqual(provider.batches.map((b) => b.requests.length), [2, 2, 1]);
    const sent = provider.batches.flatMap((b) => b.requests.map((r) => r.custom_id));
    assert.deepEqual([...sent].sort(), [...stamps].sort(), "every stamp once");
    const status = await getCatalogueFillStatus(ownerId, collectionId);
    assert.deepEqual([status.preparing, status.problem, status.open.length], [null, null, 3]);

    provider.ended = true;
    await until("every answer is a proposal", async () => (await proposals(collectionId)) === 5);
  });

  it("sends nothing of a catalogue fill twice when its process was killed after the provider took a batch", async () => {
    const { collectionId, start } = await setUp("fill-taken");
    await stampsToFill(collectionId, 3);
    provider.onBatch = (n) => ({ taken: true, answer: n === 1 ? "hold" : "yes" });
    const first = await start();
    assert.equal((await startCatalogueFill(ownerId, collectionId)).ok, true);
    await until("the provider has the first batch", () => provider.batches.length === 1);
    await first.end();

    await start();
    await whileBatchWasUnknown(collectionId);
    await until("every answer is a proposal", async () => (await proposals(collectionId)) === 3);
    assert.equal(provider.batchRequests, 2);
    once(provider.sent());
    // Two batches, each paid for once.
    assert.equal(await prisma.aiUsage.count({ where: { collectionId, purpose: "catalogue" } }), 2);
  });

  it("sends each round of a tile read once with two processes at it", async () => {
    const { collectionId, start } = await setUp("rounds");
    const tiles = await waitingTiles(ownerId, collectionId, 3);
    // Slow enough for the other process to look many times while a round is on its way.
    provider.onBatch = async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { taken: true, answer: "yes" };
    };
    await start();
    await start();
    assert.deepEqual(await startNoHurrySuggestions(ownerId, collectionId, tiles), { ok: true, tiles: 3 });
    await until("every tile is read", async () => (await readsDone(collectionId)) === 3);
    assert.deepEqual(provider.batches.map((b) => b.requests.length), [3, 3], "two rounds, one batch each");
    once(provider.sent());
  });

  // Each arranges that the process gets no further than this point, and waits until it is there.
  const POINTS: Record<string, { requests: number; stop(collectionId: string): Promise<{ reached(): Promise<void>; letGo(): void }> }> = {
    "while it wrote the round down": {
      requests: 2,
      async stop(collectionId) {
        let letGo = () => {};
        const kept = new Promise<void>((resolve) => (letGo = resolve));
        await new Promise<void>((locked) => {
          void prisma.$transaction(
            async (tx) => {
              await tx.$queryRaw`SELECT "id" FROM "ai_batch_read" WHERE "collectionId" = ${collectionId} FOR UPDATE`;
              locked();
              await kept;
            },
            { timeout: 60_000 }
          );
        });
        const reached = () =>
          until("the round is being written down", async () => {
            const waits = await prisma.$queryRaw<unknown[]>`
              SELECT 1 FROM pg_stat_activity
              WHERE "datname" = current_database() AND "wait_event_type" = 'Lock' AND "query" LIKE 'UPDATE "public"."ai_batch_read"%'`;
            return waits.length > 0;
          });
        return { reached, letGo };
      },
    },
    "before the provider took the batch": {
      requests: 3,
      async stop() {
        provider.onBatch = (n) => (n === 1 ? { taken: false, answer: "hold" } : { taken: true, answer: "yes" });
        return { reached: () => until("the first round is on its way", () => provider.batchRequests === 1), letGo: () => {} };
      },
    },
    "after the provider took the batch": {
      requests: 2,
      async stop() {
        provider.onBatch = (n) => ({ taken: true, answer: n === 1 ? "hold" : "yes" });
        return { reached: () => until("the provider has the first round", () => provider.batches.length === 1), letGo: () => {} };
      },
    },
    "while it collected the answers": {
      requests: 2,
      async stop() {
        provider.holdResults = true;
        return {
          reached: () => until("the answers are asked for", () => provider.resultRequests === 1),
          letGo: () => void (provider.holdResults = false),
        };
      },
    },
  };

  for (const [i, [point, { requests, stop }]] of Object.entries(POINTS).entries()) {
    it(`goes on with the rounds of a tile read whose process was killed ${point}`, async () => {
      const { collectionId, start } = await setUp(`rounds-killed-${i}`);
      const tiles = await waitingTiles(ownerId, collectionId, 2);
      assert.equal((await startNoHurrySuggestions(ownerId, collectionId, tiles)).ok, true);
      const { reached, letGo } = await stop(collectionId);
      try {
        const first = await start();
        await reached();
        await first.end();
      } finally {
        letGo();
      }

      await start();
      await whileBatchWasUnknown(collectionId);
      await until("every tile is read", async () => (await readsDone(collectionId)) === 2);
      assert.equal(provider.batchRequests, requests);
      assert.equal(provider.batches.length, 2, "two rounds, one batch each");
      once(provider.sent());
      // What a read cost is written down just after the read counts as done.
      const paid = () => prisma.aiUsage.count({ where: { collectionId, purpose: "suggest_batch" } });
      await until("what each tile cost is written down", async () => (await paid()) >= 2);
      assert.equal(await paid(), 2, "each tile is paid for once");
    });
  }

  it("does the rounds of two people's collections at the same time, and a collection's one by one", async () => {
    const { collectionId, otherCollectionId, start } = await setUp("rounds-at-once");
    const [first, second, third] = await waitingTiles(ownerId, collectionId, 3);
    const others = await waitingTiles(otherId, otherCollectionId, 1);
    const open = keepWaiting();
    await start();
    await start();
    assert.equal((await startNoHurrySuggestions(ownerId, collectionId, [first, second])).ok, true);
    await onTheirWay(1);
    assert.equal((await startNoHurrySuggestions(ownerId, collectionId, [third])).ok, true);
    await onTheirWay(1);
    assert.equal((await startNoHurrySuggestions(otherId, otherCollectionId, others)).ok, true);
    await onTheirWay(2);

    open();
    await until("every tile is read", async () => (await readsDone(collectionId)) + (await readsDone(otherCollectionId)) === 4);
    once(provider.sent());
  });

  it("prepares the catalogue fills of two people at the same time, and each of them once", async () => {
    const { collectionId, otherCollectionId, start } = await setUp("fills-at-once");
    await stampsToFill(collectionId, 4);
    await stampsToFill(otherCollectionId, 2);
    const open = keepWaiting();
    await start();
    await start();
    assert.equal((await startCatalogueFill(ownerId, collectionId)).ok, true);
    await onTheirWay(1);
    assert.equal((await startCatalogueFill(otherId, otherCollectionId)).ok, true);
    await onTheirWay(2);

    open();
    await until("every answer is a proposal", async () => (await proposals(collectionId)) + (await proposals(otherCollectionId)) === 6);
    assert.equal(provider.batchRequests, 3);
    once(provider.sent());
  });

  it("asks how a batch is getting on as often with two processes as with one", async () => {
    const { collectionId, start } = await setUp("look", { lookEveryMs: 1_000 });
    await stampsToFill(collectionId, 1);
    provider.ended = false;
    await start();
    await start();
    assert.equal((await startCatalogueFill(ownerId, collectionId)).ok, true);
    await until("the batch is looked at", () => provider.looks.size === 1);
    await wait(5_000);
    const [looks] = provider.looks.values();
    const often = looks.filter((at) => at < looks[0] + 5_000).length;
    assert.ok(often >= 3 && often <= 6, `asked ${often} times in five seconds`);
  });

  it("reads a photo whose process was killed in the middle, and lets its picture go", async () => {
    const { collectionId, start } = await setUp("photo");
    provider.onMessage = (n) => ({ taken: true, answer: n === 1 ? "hold" : "yes" });
    const first = await start();
    const started = await startPhotoRead(ownerId, collectionId, { bytes: await phonePhoto() });
    assert.ok(started.ok);
    const { uploadId } = await prisma.aiPhotoRead.findUniqueOrThrow({ where: { id: started.readId } });
    assert.ok(uploadId);
    assert.equal(filesNaming(uploadId).length, 1);
    await until("the photo is being read", () => provider.messageRequests === 1);
    await first.end();
    assert.equal((await getPhotoRead(ownerId, collectionId, started.readId))?.status, "reading");

    await start();
    await until("the photo is read", async () => (await getPhotoRead(ownerId, collectionId, started.readId))?.status === "done");
    // The two turns of the read, after the one that was cut off.
    assert.equal(provider.messageRequests, 3);
    assert.equal((await prisma.aiPhotoRead.findUniqueOrThrow({ where: { id: started.readId } })).attempts, 2);
    await until("the picture is gone", async () => (await prisma.photoUpload.count({ where: { collectionId } })) === 0);
    assert.deepEqual(filesNaming(uploadId), []);
  });
});
