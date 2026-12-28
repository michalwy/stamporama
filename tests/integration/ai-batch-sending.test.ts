import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-ai-sending-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import {
  advanceBatchReads,
  cancelCompareRun,
  dueCollections,
  startNoHurrySuggestions,
} from "../../src/lib/ai-suggestions/batch-reads";
import { LOOKING_TEXT, UNKNOWN_BATCH_TEXT } from "../../src/lib/ai-suggestions/batch-send-rules";
import { AI_BATCH_HANDLERS, batchRoundQueue } from "../../src/lib/ai-suggestions/batch-worker";
import { pollAiBatches } from "../../src/lib/ai-suggestions/batches";
import {
  cancelCatalogueFill,
  catalogueFillQueue,
  getCatalogueFillStatus,
  startCatalogueFill,
} from "../../src/lib/ai-suggestions/catalogue-fill";
import { getPhotoRead, startPhotoRead } from "../../src/lib/ai-suggestions/photo-identify";
import { MAX_PHOTO_READS_KEPT, MAX_PHOTO_READ_ATTEMPTS, PHOTO_CUT_OFF_TEXT } from "../../src/lib/ai-suggestions/photo-identify-rules";
import { STOPPED_THE_APP_TEXT } from "../../src/lib/ai-suggestions/shortlist-rules";
import { prisma } from "./owner-db";
import { gcStaleUploads, uploadTtlMs } from "../../src/lib/photos";
import {
  claimNextCatalogueRun,
  claimNextPhotoRead,
  prepareCatalogueRun,
  requeueStalledCatalogueRuns,
  requeueStalledPhotoReads,
  runPhotoRead,
} from "./fixtures/ai-claims";
import {
  aiCollection,
  aiUser,
  phonePhoto,
  removeAiUser,
  spendTheLimit,
  stampsToFill,
  waitingTiles,
  whileBatchWasUnknown,
} from "./fixtures/ai-collection";
import { AiProvider, reachProviderAt } from "./fixtures/ai-provider";

// What becomes of AI work in each way its sending can go wrong, or be overtaken (#3452; ADR-0094 §8):
// a batch is sent once or known not to have been taken, and what nobody can tell is said and not
// repeated; the month's limit counts when the work is done; a picture goes with its read. Processes
// that are killed in the middle are `ai-work-queues.test.ts`'s.

const stamp = `${Date.now()}-${process.pid}`;
const ownerId = `test-user-ai-sending-${stamp}`;

let provider: AiProvider;
let restore = () => {};
let collectionId: string;
let n = 0;

before(() => aiUser(ownerId));

beforeEach(async () => {
  provider = await new AiProvider().start();
  restore = reachProviderAt(provider.url);
  collectionId = await aiCollection(ownerId, `ai-sending-${(n += 1)}-${stamp}`);
  // Every failure these tests arrange is logged.
  mock.method(console, "error", () => {});
});

afterEach(() => {
  mock.restoreAll();
  restore();
  provider.close();
});

after(async () => {
  await removeAiUser(ownerId);
  await rm(DATA_DIR, { recursive: true, force: true });
});

const look = () => pollAiBatches(AI_BATCH_HANDLERS, collectionId);
/** The collection, while its reads need a round. */
const due = async (now?: Date) => (await dueCollections({ collectionId: { in: [collectionId] } }, now)).map((row) => row.collectionId);
const batchRows = () => prisma.aiBatch.findMany({ where: { collectionId }, orderBy: { createdAt: "asc" } });
const reads = () => prisma.aiBatchRead.findMany({ where: { collectionId }, orderBy: { createdAt: "asc" } });
/** The minute goes by for which reads are left alone after a round could not go out. */
const afterTheHold = () => new Date(Date.now() + 61_000);

/** Two tiles' reads, waiting for their first round. */
async function twoReads(): Promise<void> {
  const tiles = await waitingTiles(ownerId, collectionId, 2);
  assert.deepEqual(await startNoHurrySuggestions(ownerId, collectionId, tiles), { ok: true, tiles: 2 });
}

/** What the catalogue fill's worker does with the run that waits, two stamps to a batch. */
async function prepareWaitingRun() {
  const run = await claimNextCatalogueRun(collectionId);
  assert.ok(run, "no run waits");
  return prepareCatalogueRun(run, 2);
}

describe("sending a round of tile reads (#3452)", () => {
  it("sends it once when two take it at the same moment, lease or none", async () => {
    await twoReads();
    await Promise.all([advanceBatchReads(collectionId), advanceBatchReads(collectionId), advanceBatchReads(collectionId)]);
    assert.equal(provider.batchRequests, 1);
    const [batch, ...rest] = await batchRows();
    assert.deepEqual(rest, []);
    assert.deepEqual([batch.status, batch.providerBatchId, batch.requestCount], ["in_progress", provider.batches[0].id, 2]);
    assert.ok((await reads()).every((r) => r.status === "sent" && r.batchId === batch.id));
  });

  it("collects it once when two look at the same moment", async () => {
    await twoReads();
    await advanceBatchReads(collectionId);
    const collected = await Promise.all([look(), look()]);
    assert.deepEqual(collected.sort(), [0, 1]);
    assert.deepEqual((await reads()).map((r) => [r.status, r.turn, r.costMicroUsd]), [
      ["answered", 1, 150],
      ["answered", 1, 150],
    ]);
  });

  it("keeps a refused round waiting, saying why, and tries again after a while", async () => {
    await twoReads();
    provider.onBatch = () => ({ taken: false, answer: 400 });
    await advanceBatchReads(collectionId);
    assert.deepEqual(await batchRows(), [], "nothing was sent, so nothing is on record");
    assert.ok((await reads()).every((r) => r.status === "waiting" && r.error));
    assert.deepEqual(await due(), []);
    await advanceBatchReads(collectionId);
    assert.equal(provider.batchRequests, 1);

    provider.onBatch = () => ({ taken: true, answer: "yes" });
    assert.deepEqual(await due(afterTheHold()), [collectionId]);
    await advanceBatchReads(collectionId, afterTheHold());
    assert.ok((await reads()).every((r) => r.status === "sent" && r.error === null));
  });

  for (const answer of ["drop", 500] as const) {
    it(`finds a round the provider took though its answer was ${answer === "drop" ? "lost" : "an error of its own"}`, async () => {
      await twoReads();
      provider.onBatch = () => ({ taken: true, answer });
      provider.ended = false;
      await advanceBatchReads(collectionId);
      assert.equal(provider.batchRequests, 1, "nothing repeats a request whose answer was not seen");
      assert.equal((await batchRows())[0].status, "sending");
      assert.ok((await reads()).every((r) => r.status === "sent"));

      // Too early to look: the request could still be on its way.
      await look();
      assert.equal((await batchRows())[0].error, null);
      await whileBatchWasUnknown(collectionId);
      // The provider has one that may be it, and shows whose it is only once it has ended.
      await look();
      assert.deepEqual((await batchRows()).map((b) => [b.status, b.error]), [["sending", LOOKING_TEXT]]);
      provider.ended = true;
      await look();
      const [batch] = await batchRows();
      assert.deepEqual([batch.status, batch.providerBatchId, batch.error], ["collected", provider.batches[0].id, null]);
      assert.ok((await reads()).every((r) => r.status === "answered"));
      assert.equal(provider.batchRequests, 1);
    });
  }

  it("sends again a round the provider certainly never took", async () => {
    await twoReads();
    provider.onBatch = () => ({ taken: false, answer: "drop" });
    await advanceBatchReads(collectionId);
    await whileBatchWasUnknown(collectionId);
    await look();
    assert.deepEqual(await batchRows(), []);
    assert.ok((await reads()).every((r) => r.status === "waiting" && r.batchId === null));
    provider.onBatch = () => ({ taken: true, answer: "yes" });
    await advanceBatchReads(collectionId);
    assert.equal(provider.batches.length, 1);
  });

  it("does not take another collection's batch for its own", async () => {
    await twoReads();
    // Of the same size, on the same key, and not on record here.
    await advanceBatchReads(collectionId);
    await prisma.aiBatchRead.deleteMany({ where: { collectionId } });
    await prisma.aiBatch.deleteMany({ where: { collectionId } });
    collectionId = await aiCollection(ownerId, `ai-sending-other-${stamp}`);
    await twoReads();
    provider.onBatch = () => ({ taken: false, answer: "drop" });
    await advanceBatchReads(collectionId);
    await whileBatchWasUnknown(collectionId);
    await look();
    assert.deepEqual(await batchRows(), []);
    assert.ok((await reads()).every((r) => r.status === "waiting"));
  });

  it("says it is not known, and sends nothing again, when the key has been replaced since", async () => {
    await twoReads();
    provider.onBatch = () => ({ taken: false, answer: "drop" });
    await advanceBatchReads(collectionId);
    await whileBatchWasUnknown(collectionId);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { keyAddedAt: new Date() } });
    await look();
    assert.deepEqual((await batchRows()).map((b) => [b.status, b.error]), [["failed", UNKNOWN_BATCH_TEXT]]);
    await advanceBatchReads(collectionId);
    assert.ok((await reads()).every((r) => r.status === "failed" && r.error === UNKNOWN_BATCH_TEXT));
    assert.equal(provider.batchRequests, 1);
  });

  it("ends the reads of a round that stopped every process it was in, and says so", async () => {
    await twoReads();
    assert.equal(await prisma.$transaction((tx) => batchRoundQueue.giveUp(tx, collectionId)), true);
    await advanceBatchReads(collectionId);
    assert.ok((await reads()).every((r) => r.status === "failed" && r.error === STOPPED_THE_APP_TEXT));
    const tiles = await prisma.scanTileSuggestion.findMany({ where: { tileId: { in: (await reads()).map((r) => r.tileId) } } });
    assert.deepEqual(tiles.map((t) => [t.status, t.error]), Array(2).fill(["failed", STOPPED_THE_APP_TEXT]));
    assert.equal(provider.batchRequests, 0);
    assert.deepEqual(await due(), []);
  });

  it("sends nothing once the round is another process's", async () => {
    await twoReads();
    await advanceBatchReads(collectionId, new Date(), () => false);
    assert.equal(provider.batchRequests, 0);
    assert.deepEqual(await due(), [collectionId]);
  });

  it("asks for the month's limit before each round, not only at the press", async () => {
    await twoReads();
    await spendTheLimit(collectionId);
    await advanceBatchReads(collectionId);
    assert.equal(provider.batchRequests, 0);
    assert.ok((await reads()).every((r) => r.status === "waiting" && /limit/.test(r.error ?? "")));
  });

  it("drops the answers of a comparison stopped while its round was on its way, and keeps what they cost", async () => {
    await twoReads();
    const run = await prisma.aiCompareRun.create({ data: { collectionId, model: "claude-haiku-5-5", tileCount: 2, status: "running" } });
    await prisma.aiBatchRead.updateMany({ where: { collectionId }, data: { kind: "compare", runId: run.id } });
    provider.onBatch = () => ({ taken: true, answer: "drop" });
    await advanceBatchReads(collectionId);
    await cancelCompareRun(ownerId, collectionId, run.id);
    await whileBatchWasUnknown(collectionId);
    await look();
    assert.ok((await reads()).every((r) => r.status === "canceled"));
    assert.equal(await prisma.aiUsage.count({ where: { collectionId, purpose: "compare" } }), 2);
    await advanceBatchReads(collectionId);
    assert.equal(provider.batchRequests, 1);
  });
});

describe("sending a catalogue fill (#3452)", () => {
  it("has one run to two presses at the same moment", async () => {
    await stampsToFill(collectionId, 2);
    const answers = await Promise.all([startCatalogueFill(ownerId, collectionId), startCatalogueFill(ownerId, collectionId)]);
    assert.deepEqual(answers.map((a) => a.ok).sort(), [false, true]);
    assert.equal(await prisma.aiCatalogueFillRun.count({ where: { collectionId } }), 1);
    assert.ok(await claimNextCatalogueRun(collectionId));
    assert.equal(await claimNextCatalogueRun(collectionId), null, "nor is it prepared by two");
  });

  it("asks for the month's limit again before it sends, and says so", async () => {
    await stampsToFill(collectionId, 2);
    assert.equal((await startCatalogueFill(ownerId, collectionId)).ok, true);
    await spendTheLimit(collectionId);
    await prepareWaitingRun();
    assert.equal(provider.batchRequests, 0);
    const status = await getCatalogueFillStatus(ownerId, collectionId);
    assert.equal(status.preparing, null);
    assert.match(status.problem ?? "", /limit/);
  });

  it("sends nothing more once it is stopped", async () => {
    await stampsToFill(collectionId, 4);
    await startCatalogueFill(ownerId, collectionId);
    provider.onBatch = async () => {
      await cancelCatalogueFill(ownerId, collectionId);
      return { taken: true, answer: "yes" };
    };
    await prepareWaitingRun();
    assert.equal(provider.batchRequests, 1);
    assert.equal((await prisma.aiCatalogueFillRun.findFirstOrThrow({ where: { collectionId } })).status, "canceled");
    // What was out comes back as proposals.
    await look();
    assert.equal(await prisma.aiCatalogueProposal.count({ where: { collectionId } }), 2);
  });

  it("is left by a process that stood still while another took it over", async () => {
    await stampsToFill(collectionId, 4);
    await startCatalogueFill(ownerId, collectionId);
    provider.onBatch = async (nth) => {
      if (nth === 1) {
        await requeueStalledCatalogueRuns({ collectionId });
        assert.ok(await claimNextCatalogueRun(collectionId, new Date(Date.now() + 1_000)) === null, "the batch on its way comes first");
      }
      return { taken: true, answer: "yes" };
    };
    await prepareWaitingRun();
    assert.equal(provider.batchRequests, 1, "the one that lost the run goes no further");
    await prepareWaitingRun();
    assert.equal(provider.batchRequests, 2);
    assert.equal(new Set(provider.sent()).size, 4);
  });

  it("is given up when it stopped every process that prepared it, and says so", async () => {
    await stampsToFill(collectionId, 2);
    await startCatalogueFill(ownerId, collectionId);
    const run = await claimNextCatalogueRun(collectionId);
    assert.ok(run);
    assert.equal(await prisma.$transaction((tx) => catalogueFillQueue.giveUp(tx, run.id)), true);
    assert.equal(await claimNextCatalogueRun(collectionId), null);
    const status = await getCatalogueFillStatus(ownerId, collectionId);
    assert.equal(status.preparing, null);
    assert.match(status.problem ?? "", /stopped the app/);
  });

  it("waits while a batch is looked for, and puts back what the provider never took", async () => {
    const stamps = await stampsToFill(collectionId, 3);
    await startCatalogueFill(ownerId, collectionId);
    provider.onBatch = () => ({ taken: false, answer: "drop" });
    await prepareWaitingRun();
    const waiting = await getCatalogueFillStatus(ownerId, collectionId);
    assert.deepEqual([waiting.preparing, waiting.problem], [{ done: 2, total: 3 }, LOOKING_TEXT]);
    assert.equal(await claimNextCatalogueRun(collectionId), null);

    await whileBatchWasUnknown(collectionId);
    await look();
    assert.deepEqual((await getCatalogueFillStatus(ownerId, collectionId)).preparing, { done: 0, total: 3 });
    provider.onBatch = () => ({ taken: true, answer: "yes" });
    await prepareWaitingRun();
    assert.deepEqual(provider.batches.flatMap((b) => b.requests.map((r) => r.custom_id)).sort(), [...stamps].sort());
    const sent = await getCatalogueFillStatus(ownerId, collectionId);
    assert.deepEqual([sent.preparing, sent.problem], [null, null]);
  });

  it("stops and says so when nobody can tell whether a batch was taken", async () => {
    await stampsToFill(collectionId, 3);
    await startCatalogueFill(ownerId, collectionId);
    provider.onBatch = () => ({ taken: false, answer: "drop" });
    await prepareWaitingRun();
    await whileBatchWasUnknown(collectionId);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { keyAddedAt: new Date() } });
    await look();
    const status = await getCatalogueFillStatus(ownerId, collectionId);
    assert.deepEqual([status.preparing, status.problem, status.open], [null, UNKNOWN_BATCH_TEXT, []]);
    assert.equal(await claimNextCatalogueRun(collectionId), null);
    assert.equal(provider.batchRequests, 1);
    assert.equal(status.candidates, 3, "a new run may send them, on the collector's word");
  });
});

describe("a photo waiting to be read (#3452)", () => {
  async function pressed(): Promise<string> {
    const started = await startPhotoRead(ownerId, collectionId, { bytes: await phonePhoto() });
    assert.ok(started.ok);
    return started.readId;
  }
  const pictures = () => prisma.photoUpload.count({ where: { collectionId } });
  const view = async (readId: string) => {
    const read = await getPhotoRead(ownerId, collectionId, readId);
    return [read?.status, read?.message];
  };

  it("is not read once the month's limit is reached, and says so", async () => {
    const readId = await pressed();
    await spendTheLimit(collectionId);
    const claimed = await claimNextPhotoRead(collectionId);
    assert.ok(claimed);
    assert.equal(await claimNextPhotoRead(collectionId), null, "one process reads it");
    await runPhotoRead(claimed);
    assert.equal(provider.messageRequests, 0);
    const [status, message] = await view(readId);
    assert.equal(status, "failed");
    assert.match(message ?? "", /limit/);
    assert.equal(await pictures(), 0);
  });

  it("is let go by a process that stood still, at the next request it would pay for", async () => {
    const readId = await pressed();
    const slow = await claimNextPhotoRead(collectionId);
    assert.ok(slow);
    await requeueStalledPhotoReads({ collectionId });
    const next = await claimNextPhotoRead(collectionId, new Date(Date.now() + 1_000));
    assert.ok(next);
    await runPhotoRead(slow);
    assert.equal(provider.messageRequests, 0);
    assert.equal(await pictures(), 1, "the picture is the other one's to delete");
    await runPhotoRead(next);
    assert.equal((await view(readId))[0], "done");
    assert.equal(provider.messageRequests, 2);
  });

  it("is given up after it was cut off every time", async () => {
    const readId = await pressed();
    for (let i = 0; i < MAX_PHOTO_READ_ATTEMPTS; i += 1) {
      assert.ok(await claimNextPhotoRead(collectionId));
      await requeueStalledPhotoReads({ collectionId });
    }
    const last = await claimNextPhotoRead(collectionId);
    assert.ok(last);
    await runPhotoRead(last);
    assert.deepEqual(await view(readId), ["failed", PHOTO_CUT_OFF_TEXT]);
    assert.equal(provider.messageRequests, 0);
    assert.equal(await pictures(), 0);
  });

  it("is failed, not left waiting, once the sweep of unsaved uploads took its picture", async () => {
    const readId = await pressed();
    const long = new Date(Date.now() - uploadTtlMs() - 60_000);
    await prisma.photoUpload.updateMany({ where: { collectionId }, data: { createdAt: long } });
    await prisma.aiPhotoRead.update({ where: { id: readId }, data: { createdAt: long } });
    assert.equal((await view(readId))[0], "reading");
    await gcStaleUploads(Date.now(), { collectionId });
    assert.equal(await pictures(), 0);
    assert.equal(await claimNextPhotoRead(collectionId), null);
    assert.deepEqual(await view(readId), ["failed", PHOTO_CUT_OFF_TEXT]);
  });

  it("takes its picture along when the read is pruned", async () => {
    const oldest = await pressed();
    const at = Date.now() + 1_000;
    await prisma.aiPhotoRead.createMany({
      data: Array.from({ length: MAX_PHOTO_READS_KEPT - 1 }, (_, i) => ({ collectionId, status: "failed", createdAt: new Date(at + i) })),
    });
    await prisma.aiPhotoRead.update({ where: { id: oldest }, data: { createdAt: new Date(at - 60_000) } });
    await pressed();
    assert.equal(await prisma.aiPhotoRead.findUnique({ where: { id: oldest } }), null);
    assert.equal(await pictures(), 1);
  });
});
