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
import { BackgroundProcess, until } from "./fixtures/background-workers";

// AI work a press starts (#3452; ADR-0094 §8), done by processes of its own with the provider played by
// a server they all reach: each kind is stopped in the middle, by a kill, and finished by another
// process, and nothing the provider took is sent twice. What becomes of a batch in each way its
// sending can fail is `ai-batch-sending.test.ts`'s.

const stamp = `${Date.now()}-${process.pid}`;
const ownerId = `test-user-ai-work-${stamp}`;

/** Every file under the data folder whose path names `part`. */
const filesNaming = (part: string): string[] =>
  existsSync(DATA_DIR) ? readdirSync(DATA_DIR, { recursive: true }).map(String).filter((file) => file.includes(part) && path.extname(file)) : [];

describe("AI work started by a press, with several processes (#3452)", () => {
  let provider: AiProvider;
  let restore = () => {};
  let running: BackgroundProcess<AiProcessEvent>[] = [];
  const leases: string[] = [];

  before(() => aiUser(ownerId));

  afterEach(async () => {
    await Promise.all(running.map((p) => p.end()));
    running = [];
    restore();
    provider.close();
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { in: leases } } });
    await removeAiUser(ownerId);
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A collection, a provider, and processes that share the collection's AI work. */
  async function setUp(what: string) {
    provider = await new AiProvider().start();
    restore = reachProviderAt(provider.url);
    const collectionId = await aiCollection(ownerId, `ai-work-${what}-${stamp}`);
    const options: AiProcessOptions = {
      lease: `test-ai-${what}-${stamp}`,
      times: { lastsMs: 2_000, renewEveryMs: 500, askEveryMs: 100, stopBeforeEndMs: 500 },
      collectionId,
      providerUrl: provider.url,
      stampsPerBatch: 2,
    };
    leases.push(options.lease);
    return {
      collectionId,
      /** Start a process; the first one gets the lease before this answers. */
      async start(): Promise<BackgroundProcess<AiProcessEvent>> {
        const started = new BackgroundProcess<AiProcessEvent>("ai-process.ts", options, { STAMPORAMA_BACKGROUND_JOBS: "on" });
        running.push(started);
        if (running.length === 1) await until("the first process gains the lease", () => started.has("gained"));
        return started;
      },
    };
  }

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

    const second = await start();
    await until("the other process takes over", () => second.has("gained"));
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
    await until("every tile is read", async () => (await prisma.aiBatchRead.count({ where: { collectionId, status: "done" } })) === 3);
    assert.deepEqual(provider.batches.map((b) => b.requests.length), [3, 3], "two rounds, one batch each");
    once(provider.sent());
  });

  it("goes on with the rounds of a tile read whose process was killed after the provider took one", async () => {
    const { collectionId, start } = await setUp("rounds-taken");
    const tiles = await waitingTiles(ownerId, collectionId, 2);
    provider.onBatch = (n) => ({ taken: true, answer: n === 1 ? "hold" : "yes" });
    const first = await start();
    assert.equal((await startNoHurrySuggestions(ownerId, collectionId, tiles)).ok, true);
    await until("the provider has the first round", () => provider.batches.length === 1);
    await first.end();

    await start();
    await whileBatchWasUnknown(collectionId);
    await until("every tile is read", async () => (await prisma.aiBatchRead.count({ where: { collectionId, status: "done" } })) === 2);
    assert.equal(provider.batchRequests, 2);
    once(provider.sent());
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
