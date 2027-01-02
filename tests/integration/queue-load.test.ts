import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-queue-load-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";
process.env.STAMPORAMA_MAIL_PROVIDER = "resend";
process.env.STAMPORAMA_RESEND_API_KEY = "re_test";
process.env.STAMPORAMA_RESEND_FROM = "stamps@example.com";

import { batchRoundQueue } from "../../src/lib/ai-suggestions/batch-worker";
import { catalogueFillQueue } from "../../src/lib/ai-suggestions/catalogue-fill";
import { conditionQueue } from "../../src/lib/ai-suggestions/condition-check";
import { lotPhotoQueue } from "../../src/lib/ai-suggestions/lot-check";
import { photoReadQueue } from "../../src/lib/ai-suggestions/photo-identify";
import { ASKED_PRIORITY } from "../../src/lib/ai-suggestions/queue";
import { suggestionQueue } from "../../src/lib/ai-suggestions/worker";
import { prisma } from "./owner-db";
import { delcampeCategoryWorker } from "../../src/lib/delcampe-category-worker";
import { mailQueue } from "../../src/lib/mail/worker";
import { offerPhotoQueue } from "../../src/lib/offer-photo-worker";
import { createOffer } from "../../src/lib/offers/create";
import { pictureJobQueue } from "../../src/lib/picture-job-worker";
import { errorText } from "../../src/lib/platform/error-text";
import type { QueueWorker } from "../../src/lib/platform/jobs";
import { sharedQueue, type SharedQueueSpec } from "../../src/lib/platform/shared-queue";
import { createPurchase } from "../../src/lib/purchases";
import { workersWanted } from "../../src/lib/platform/metrics";
import { QUEUE_WORKERS, readQueueFigures, sampleQueues } from "../../src/lib/queue-workers";
import { scanUploadQueue } from "../../src/lib/scan-upload-worker";
import { aiUser, removeAiUser, waitingTiles } from "./fixtures/ai-collection";
import { waitingJobs } from "./fixtures/shared-queue-workers";

// What each queue says another worker could start now (#3540; ADR-0097 decision 10): not what is not due,
// is paused, waits for something else or would find its lane full, and all the rest, whosever it is and however
// much of it is in hand (#3724). How the room in a lane is counted is
// `turns.test.ts`'s, the queue of one that Delcampe has is `delcampe-category-pass.test.ts`'s, and what
// becomes of the figures is `worker.test.ts`'s.

const stamp = `${Date.now()}-${process.pid}`;
const user = `test-user-queue-load-${stamp}`;
const began = Date.now();
const minutesAgo = (minutes: number) => new Date(began - minutes * 60_000);
const inAnHour = minutesAgo(-60);

describe("what another worker could start (#3540)", () => {
  /** Two collections, so that one can have a full lane beside the other's free one. */
  let one: string;
  let two: string;
  let tiles: string[];

  before(async () => {
    await aiUser(user);
    const collection = async (slug: string) =>
      (await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId: user } })).id;
    one = await collection(`load-one-${stamp}`);
    two = await collection(`load-two-${stamp}`);
    tiles = await waitingTiles(user, one, 8);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: one } });
  });

  after(async () => {
    for (const id of [one, two]) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
    await removeAiUser(user);
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** Jobs that could start, for how many minutes the first of them has been able to, and jobs in hand. */
  async function load<T>(queue: SharedQueueSpec<T>) {
    const said = await sharedQueue(queue, { collectionId: { in: [one, two] } }).load();
    assert.ok(said);
    // A job of a class that its queue does not name would be taken as any other, and the list would be wrong (#3623).
    for (const row of await queue.waiting({ collectionId: { in: [one, two] } })) {
      assert.ok(queue.classes.includes(row.class), `${queue.id} holds a ${row.class} job`);
    }
    return [said.waiting, said.since && Math.round((began - said.since.getTime()) / 60_000), said.inHand];
  }

  /** The same queue job by job (#3636): what waits, and what is put off, each by its class, for how many
   * minutes it has been asked for, and which attempt it is; and for how many minutes yet it is put off. */
  async function line<T>(queue: SharedQueueSpec<T>) {
    const only = { collectionId: { in: [one, two] } };
    const said = await sharedQueue(queue, only).line(10);
    assert.ok(said);
    const minutes = (time: Date) => Math.round((began - time.getTime()) / 60_000);
    const counted = (await queue.waiting(only)).reduce((sum, row) => sum + row.jobs, 0);
    assert.equal(said.waiting, counted, "it counts what the queue says is waiting, lanes or not");
    assert.equal(said.next.length, said.waiting);
    assert.equal(said.putOff.length, said.later);
    return {
      next: said.next.map((job) => [job.class, minutes(job.queuedAt), job.attempt]),
      putOff: said.putOff.map((job) => [job.class, minutes(job.queuedAt), job.attempt, job.until && -minutes(job.until)]),
    };
  }

  /** A process somewhere has this many jobs of the collection in hand. */
  async function take(queue: { id: string }, collectionId: string, count: number): Promise<void> {
    await prisma.lease.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        name: `job/${queue.id}/${collectionId}/in-hand-${i}`,
        holder: `elsewhere/${i}`,
        term: 1,
        endsAt: inAnHour,
      })),
    });
  }

  it("tiles the AI is to read: due and not paused, however many of the collection are being read", async () => {
    const row = (i: number, data: object) => ({ tileId: tiles[i], collectionId: one, queuedAt: minutesAgo(50), ...data });
    await prisma.scanTileSuggestion.createMany({
      data: [
        row(0, { queuedAt: minutesAgo(9) }),
        row(1, { queuedAt: minutesAgo(5) }),
        // It was tried, and could be again from four minutes ago.
        row(2, { notBefore: minutesAgo(4) }),
        row(3, { priority: ASKED_PRIORITY, queuedAt: minutesAgo(2) }),
        row(4, { notBefore: inAnHour }),
        row(5, { status: "paused", blockedReason: "limit" }),
        row(6, { status: "done" }),
      ],
    });
    assert.deepEqual(await load(suggestionQueue), [4, 9, 0]);
    await prisma.scanTileSuggestion.updateMany({ where: { tileId: { in: [tiles[2], tiles[4]] } }, data: { attempts: 1 } });
    assert.deepEqual(await line(suggestionQueue), {
      next: [
        ["interactive", 2, 1],
        ["background", 50, 2],
        ["background", 9, 1],
        ["background", 5, 1],
      ],
      putOff: [
        ["background", 50, 2, 60],
        ["background", 50, 1, null],
      ],
    });
    await prisma.scanTileSuggestion.updateMany({ where: { tileId: tiles[0] }, data: { status: "done" } });
    assert.deepEqual(await load(suggestionQueue), [3, 5, 0]);
    await prisma.scanTileSuggestion.updateMany({ where: { tileId: tiles[1] }, data: { status: "done" } });
    assert.deepEqual(await load(suggestionQueue), [2, 4, 0], "one that is tried again waits since it was due");
    await take(suggestionQueue, one, 20);
    assert.deepEqual(await load(suggestionQueue), [2, 4, 20]);
  });

  it("condition marks: due and not paused, however many of the collection are being read", async () => {
    const row = (i: number, data: object) => ({ tileId: tiles[i], collectionId: one, queuedAt: minutesAgo(50), ...data });
    await prisma.scanTileConditionRead.createMany({
      data: [
        row(0, { queuedAt: minutesAgo(8) }),
        row(1, { notBefore: minutesAgo(3) }),
        row(2, { notBefore: inAnHour }),
        row(3, { status: "paused", blockedReason: "off" }),
        row(4, { status: "failed" }),
      ],
    });
    assert.deepEqual(await load(conditionQueue), [2, 8, 0]);
    assert.deepEqual(await line(conditionQueue), {
      next: [
        ["soon", 50, 1],
        ["soon", 8, 1],
      ],
      putOff: [
        ["soon", 50, 1, 60],
        ["soon", 50, 1, null],
      ],
    });
    await prisma.scanTileConditionRead.updateMany({ where: { tileId: tiles[0] }, data: { status: "done" } });
    assert.deepEqual(await load(conditionQueue), [1, 3, 0]);
    await take(conditionQueue, one, 20);
    assert.deepEqual(await load(conditionQueue), [1, 3, 20]);
  });

  it("photos to be read: not one that is being read, nor one whose picture is gone", async () => {
    const [first] = await waitingJobs(one, 1);
    await prisma.aiPhotoRead.update({ where: { id: first }, data: { createdAt: minutesAgo(6) } });
    await waitingJobs(one, 1, { startedAt: new Date() });
    await prisma.aiPhotoRead.create({ data: { collectionId: one, createdAt: minutesAgo(30) } });
    assert.deepEqual(await load(photoReadQueue), [1, 6, 0]);
    assert.deepEqual(await line(photoReadQueue), { next: [["interactive", 6, 1]], putOff: [] });
    await take(photoReadQueue, one, 20);
    assert.deepEqual(await load(photoReadQueue), [1, 6, 20]);
  });

  it("photos of a lot: not one that is being read, nor one whose picture is gone", async () => {
    const { id: checkId } = await prisma.lotCheck.create({ data: { collectionId: one, currency: "EUR" } });
    const photo = async (minutes: number, more: object = {}) => {
      const { id: photoId } = await prisma.photo.create({
        data: { lotCheckId: checkId, storageBackend: "filesystem", storageKey: `test/${checkId}/${minutes}`, mime: "image/jpeg", width: 1, height: 1, sizeBytes: 1 },
      });
      return prisma.lotCheckPhoto.create({ data: { collectionId: one, checkId, position: minutes, photoId, createdAt: minutesAgo(minutes), ...more } });
    };
    await photo(4);
    await photo(9, { startedAt: new Date() });
    await photo(30, { photoId: null });
    assert.deepEqual(await load(lotPhotoQueue), [1, 4, 0]);
    assert.deepEqual(await line(lotPhotoQueue), { next: [["interactive", 4, 1]], putOff: [] });
    await take(lotPhotoQueue, one, 20);
    assert.deepEqual(await load(lotPhotoQueue), [1, 4, 20]);
  });

  it("catalogue fills to be prepared: not one that is being prepared, nor one in a collection that has one in hand", async () => {
    const run = (collectionId: string, data: object) => ({ collectionId, model: "m", total: 1, ...data });
    await prisma.aiCatalogueFillRun.createMany({
      data: [
        run(one, { createdAt: minutesAgo(7) }),
        run(two, { createdAt: minutesAgo(2) }),
        run(two, { createdAt: minutesAgo(90), status: "sent" }),
      ],
    });
    assert.deepEqual(await load(catalogueFillQueue), [2, 7, 0]);
    const next = [
      ["soon", 7, 1],
      ["soon", 2, 1],
    ];
    assert.deepEqual(await line(catalogueFillQueue), { next, putOff: [] });
    const { id: runId } = await prisma.aiCatalogueFillRun.findFirstOrThrow({ where: { collectionId: two, status: "preparing" } });
    const sending = await prisma.aiBatch.create({
      data: { collectionId: two, purpose: "catalogue", model: "m", status: "sending", requestCount: 1, runId },
    });
    assert.deepEqual(await line(catalogueFillQueue), { next: next.slice(0, 1), putOff: [["soon", 2, 1, null]] });
    await prisma.aiBatch.delete({ where: { id: sending.id } });
    await take(catalogueFillQueue, one, 1);
    assert.deepEqual(await load(catalogueFillQueue), [1, 2, 1]);
    await prisma.aiCatalogueFillRun.updateMany({ where: { collectionId: two }, data: { startedAt: new Date() } });
    assert.deepEqual(await load(catalogueFillQueue), [0, null, 1]);
  });

  it("batch reads: a collection's round, since its answers were there or its reads could go out", async () => {
    const batch = await prisma.aiBatch.create({
      data: {
        collectionId: one,
        providerBatchId: `batch-${stamp}`,
        purpose: "suggest_batch",
        model: "m",
        status: "collected",
        requestCount: 1,
        collectedAt: minutesAgo(3),
      },
    });
    const read = (i: number, data: object) => ({
      collectionId: one,
      kind: "suggest_batch",
      model: "m",
      tileId: tiles[i],
      createdAt: minutesAgo(600),
      ...data,
    });
    await prisma.aiBatchRead.createMany({
      data: [
        read(0, { status: "sent", batchId: "at-the-provider" }),
        read(1, { status: "waiting", notBefore: inAnHour }),
        read(2, { status: "done" }),
      ],
    });
    assert.deepEqual(await load(batchRoundQueue), [0, null, 0]);
    assert.deepEqual(await line(batchRoundQueue), { next: [], putOff: [["soon", 600, 1, 60]] });
    await prisma.aiBatchRead.createMany({
      data: [read(3, { status: "answered", batchId: batch.id }), read(4, { status: "answered", batchId: batch.id })],
    });
    assert.deepEqual(await load(batchRoundQueue), [1, 3, 0]);
    await prisma.aiBatchRead.create({ data: read(5, { notBefore: minutesAgo(5) }) });
    assert.deepEqual(await load(batchRoundQueue), [1, 5, 0]);
    assert.deepEqual(await line(batchRoundQueue), { next: [["soon", 600, 1]], putOff: [] }, "one round for all of them");
    await take(batchRoundQueue, one, 1);
    assert.deepEqual(await load(batchRoundQueue), [0, null, 1]);
    // The round itself is in hand, though its reads say nothing of it.
    const round = { name: `job/${batchRoundQueue.id}/${one}/${one}`, holder: "elsewhere/round", term: 1, endsAt: inAnHour };
    await prisma.lease.create({ data: round });
    assert.equal((await sharedQueue(batchRoundQueue, { collectionId: { in: [one] } }).line(10))?.waiting, 0);
  });

  it("work on pictures: what waits, however much of the collection's is being done", async () => {
    const job = (collectionId: string, data: object) => ({ collectionId, kind: "photo", input: {}, ...data });
    await prisma.pictureJob.createMany({
      data: [
        job(one, { createdAt: minutesAgo(3) }),
        job(one, { createdAt: minutesAgo(2) }),
        job(one, { createdAt: minutesAgo(1) }),
        job(one, { createdAt: minutesAgo(30), status: "running", startedAt: minutesAgo(29) }),
        job(one, { createdAt: minutesAgo(30), status: "done" }),
        job(two, { createdAt: minutesAgo(1) }),
      ],
    });
    assert.deepEqual(await load(pictureJobQueue), [4, 3, 0]);
    const next = [3, 1, 2, 1].map((minutes) => ["interactive", minutes, 1]);
    assert.deepEqual(await line(pictureJobQueue), { next, putOff: [] }, "a person's collections take turns");
    await take(pictureJobQueue, one, 20);
    assert.deepEqual(await load(pictureJobQueue), [4, 3, 20]);
  });

  it("card scans: all but a back whose front is on its way, and a card's second scan", async () => {
    const purchaseOf = async (id: string) =>
      (await createPurchase(user, id, { currency: "EUR", purchasedAt: "2026-12-01" })).id;
    const [ofOne, ofTwo] = [await purchaseOf(one), await purchaseOf(two)];
    const scan = (collectionId: string, data: object) =>
      prisma.scanUpload.create({
        data: {
          collectionId,
          purchaseId: collectionId === one ? ofOne : ofTwo,
          side: "front",
          mime: "image/png",
          totalBytes: 1,
          chunkBytes: 1,
          ...data,
        },
      });
    const front = await scan(one, { status: "preparing" });
    await scan(one, { side: "back", status: "queued", queuedAt: minutesAgo(20), frontUploadId: front.id });
    await scan(one, { status: "uploading" });
    assert.deepEqual(await load(scanUploadQueue), [0, null, 0]);
    await scan(one, { status: "queued", queuedAt: minutesAgo(10) });
    await scan(one, { status: "queued", queuedAt: minutesAgo(9) });
    await scan(two, { status: "queued", queuedAt: minutesAgo(4) });
    // Two backs of one card, the second to take the first one's place.
    await scan(two, { side: "back", batchNo: 7, status: "queued", queuedAt: minutesAgo(3) });
    await scan(two, { side: "back", batchNo: 7, status: "queued", queuedAt: minutesAgo(2) });
    assert.deepEqual(await load(scanUploadQueue), [4, 10, 0]);
    assert.deepEqual(await line(scanUploadQueue), {
      next: [
        ["interactive", 10, 1],
        ["interactive", 4, 1],
        ["interactive", 9, 1],
        ["interactive", 3, 1],
      ],
      putOff: [
        ["interactive", 20, 1, null],
        ["interactive", 2, 1, null],
      ],
    });
    await take(scanUploadQueue, one, 5);
    assert.deepEqual(await load(scanUploadQueue), [4, 10, 5], "however many are in hand");
    await prisma.scanUpload.update({ where: { id: front.id }, data: { status: "done" } });
    assert.deepEqual(await load(scanUploadQueue), [5, 20, 5]);
  });

  it("asks for more workers when one collection has more than one worker does at once (#3724)", async () => {
    const wanted = async <T>(queue: SharedQueueSpec<T>) =>
      workersWanted(await readQueueFigures([sharedQueue(queue, { collectionId: { in: [one] } }) as QueueWorker]));
    await prisma.lease.deleteMany({ where: { name: { startsWith: `job/${suggestionQueue.id}/${one}/` } } });
    await prisma.scanTileSuggestion.updateMany({ where: { collectionId: one }, data: { status: "queued", notBefore: null } });
    assert.equal(await prisma.scanTileSuggestion.count({ where: { collectionId: one } }), 7);
    assert.equal(await wanted(suggestionQueue), 2);
    await take(suggestionQueue, one, 5);
    assert.equal(await wanted(suggestionQueue), 3, "the tiles that are being read count too");
  });

  it("listing photos: offers and lot photos, but never two of one offer", async () => {
    const { id: platformId } = await prisma.platform.create({
      data: { collectionId: one, name: "By hand", platformCurrency: "EUR" },
    });
    const offers: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      offers.push(
        await createOffer(user, one, { platformId, url: null, price: "9.00", currency: "EUR", listingDate: null })
      );
    }
    await prisma.offerPhotoGeneration.deleteMany({ where: { offerId: { in: offers } } });
    await prisma.offerPhotoGeneration.createMany({
      data: [
        { offerId: offers[0], queuedAt: minutesAgo(6) },
        { offerId: offers[1], queuedAt: minutesAgo(12) },
        { offerId: offers[2], status: "running", startedAt: new Date(), queuedAt: minutesAgo(15) },
        { offerId: offers[3], status: "ready" },
      ],
    });
    await prisma.facebookLotPhoto.createMany({
      data: [
        // Behind its offer's own photos, which are being made or wait to be.
        { offerId: offers[0], queuedAt: minutesAgo(30) },
        { offerId: offers[2], queuedAt: minutesAgo(30) },
        // The other way round: the offer waits for this one.
        { offerId: offers[1], status: "running", startedAt: new Date() },
        { offerId: offers[3], queuedAt: minutesAgo(8) },
        { offerId: offers[4], queuedAt: minutesAgo(7) },
      ],
    });
    assert.deepEqual(await line(offerPhotoQueue), {
      // The offers go before the lot photos of their class, however long those have waited.
      next: [
        ["soon", 6, 1],
        ["soon", 8, 1],
        ["soon", 7, 1],
      ],
      putOff: [
        ["soon", 12, 1, null],
        ["soon", 30, 1, null],
        ["soon", 30, 1, null],
      ],
    });
    await take(offerPhotoQueue, one, 2);
    assert.deepEqual(await load(offerPhotoQueue), [3, 8, 2], "however many are in hand");
  });

  it("mail: one message of the whole installation, once it is due", async () => {
    const message = (collectionId: string, data: object) => ({ collectionId, subject: "s", text: "t", ...data });
    await prisma.mailMessage.createMany({
      data: [
        message(one, { nextAttemptAt: inAnHour, createdAt: minutesAgo(60) }),
        message(one, { status: "sent", nextAttemptAt: minutesAgo(60) }),
      ],
    });
    assert.deepEqual(await load(mailQueue), [0, null, 0]);
    assert.deepEqual(await line(mailQueue), { next: [], putOff: [] }, "one queued for a time that has not come is not there yet");
    await prisma.mailMessage.updateMany({ where: { collectionId: one, status: "queued" }, data: { attempts: 2 } });
    const createdAt = minutesAgo(12);
    await prisma.mailMessage.createMany({
      data: [
        message(one, { nextAttemptAt: minutesAgo(2), createdAt }),
        message(two, { nextAttemptAt: minutesAgo(11), createdAt, attempts: 1 }),
      ],
    });
    assert.deepEqual(await load(mailQueue), [1, 11, 0]);
    assert.deepEqual(await line(mailQueue), {
      next: [
        ["soon", 12, 2],
        ["soon", 12, 1],
      ],
      putOff: [["soon", 60, 3, 60]],
    });
    await take(mailQueue, one, 1);
    assert.deepEqual(await load(mailQueue), [0, null, 1], "the other collection's waits for it as well");
    await prisma.lease.deleteMany({ where: { name: { startsWith: `job/${mailQueue.id}/${one}/` } } });
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    assert.deepEqual(await load(mailQueue), [0, null, 0], "none can be sent without a provider");
    const { next, putOff } = await line(mailQueue);
    assert.deepEqual([next.length, putOff.map((job) => job[3])], [0, [60, null, null]], "and they are on hold");
  });
});

describe("the length of the queues, written down (#3509)", () => {
  const owner = `test-user-queue-sample-${stamp}`;
  // Moments of this file's own: whoever else samples this database does it now.
  const at = new Date(began + 400 * 24 * 60 * 60_000);
  const later = new Date(at.getTime() + 60_000);
  let mine: string;
  let queues: QueueWorker[];

  before(async () => {
    await aiUser(owner);
    mine = (await prisma.collection.create({ data: { slug: owner, name: owner, baseCurrency: "EUR", ownerId: owner } })).id;
    const only = <T>(spec: SharedQueueSpec<T>) => sharedQueue(spec, { collectionId: { in: [mine] } }) as QueueWorker;
    queues = [
      only(offerPhotoQueue),
      only(mailQueue),
      only(pictureJobQueue),
      only(scanUploadQueue),
      only(suggestionQueue),
      only(conditionQueue),
      only(photoReadQueue),
      only(lotPhotoQueue),
      only(catalogueFillQueue),
      only(batchRoundQueue),
      // No collection's, so what it holds is not this file's to say.
      delcampeCategoryWorker,
    ];
    const since = (seconds: number) => new Date(at.getTime() - seconds * 1000);
    await prisma.pictureJob.createMany({
      data: [90, 40].map((seconds) => ({ collectionId: mine, kind: "photo", input: {}, createdAt: since(seconds) })),
    });
    await prisma.aiCatalogueFillRun.create({ data: { collectionId: mine, model: "m", total: 1, createdAt: since(600) } });
    await prisma.lease.create({
      data: { name: `job/${scanUploadQueue.id}/${mine}/in-hand`, holder: "elsewhere", term: 1, endsAt: inAnHour },
    });
  });

  after(async () => {
    await prisma.queueDepthSample.deleteMany({ where: { sampledAt: { in: [at, later] } } });
    await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${mine}/` } } });
    await removeAiUser(owner);
  });

  const written = async (sampledAt: Date) =>
    new Map(
      (await prisma.queueDepthSample.findMany({ where: { sampledAt } })).map((row) => [
        row.queue,
        [row.waiting, row.oldestWaitingSeconds, row.inHand],
      ])
    );

  it("is one row for every queue there is, with 0 where nothing waits", async () => {
    assert.equal(await sampleQueues(queues, at), undefined);
    const rows = await written(at);
    assert.deepEqual([...rows.keys()].sort(), QUEUE_WORKERS.map(({ id }) => id).sort());
    assert.equal(await prisma.queueDepthSample.count({ where: { sampledAt: at } }), QUEUE_WORKERS.length);
    rows.delete(delcampeCategoryWorker.id);
    const holds: Record<string, number[]> = {
      [pictureJobQueue.id]: [2, 90, 0],
      [catalogueFillQueue.id]: [1, 600, 0],
      [scanUploadQueue.id]: [0, 0, 1],
    };
    for (const [queue, figures] of rows) assert.deepEqual(figures, holds[queue] ?? [0, 0, 0], queue);
  });

  it("leaves out a queue that cannot be counted, writes the others and says so", async () => {
    const error = mock.method(console, "error", () => {});
    const broken = (worker: QueueWorker): QueueWorker => ({ ...worker, load: () => Promise.reject(new Error("away")) });
    const answer = await sampleQueues(
      queues.map((worker) => (worker.id === mailQueue.id ? broken(worker) : worker)),
      later
    );
    error.mock.restore();
    assert.equal(errorText(answer?.failedBy), `Could not be counted: ${mailQueue.id}.`);
    assert.equal(error.mock.calls.length, 1);
    const rows = await written(later);
    assert.equal(rows.size, QUEUE_WORKERS.length - 1);
    assert.ok(!rows.has(mailQueue.id));
    assert.deepEqual(rows.get(pictureJobQueue.id), [2, 150, 0]);
  });
});
