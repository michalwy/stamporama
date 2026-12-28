import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { deleteCollectionAsAdmin } from "../../src/lib/admin";
import { prisma } from "./owner-db";
import { deletePurchase } from "../../src/lib/purchases";
import { ScanAuthError, ScanValidationError } from "../../src/lib/scan-sheets";
import {
  abortScanUpload,
  failScanUpload,
  finalizeScanUpload,
  gcStaleScanUploads,
  interruptScanUploads,
  openScanUpload,
  prepareScanUpload,
  receiveScanChunk,
  retryScanUpload,
  sendInSmallerParts,
  ScanTakenOverError,
} from "../../src/lib/scan-uploads";
import { scanUploadQueue } from "../../src/lib/scan-upload-worker";
import { putJobsBack } from "./fixtures/queue-by-hand";
import { getStorage, sheetVariantKey } from "../../src/lib/storage";
import { inAnotherProcess } from "./fixtures/in-another-process";
import { installBucket } from "./fixtures/shared-bucket";

// Where the parts of a card scan wait (#3455; ADR-0094 §10). In every arrangement of processes and
// storage the same things hold: the scan becomes the card that was sent, and nothing is left behind,
// neither on a disk nor in the bucket. Two of the four prepare the scan in a process of its own.

const ROOT = mkdtempSync(path.join(tmpdir(), "stamporama-scan-parts-"));
/** The machine that receives, the one that prepares, and what both reach. */
const HERE = path.join(ROOT, "here");
const THERE = path.join(ROOT, "there");
const BUCKET = path.join(ROOT, "bucket");
process.env.STAMPORAMA_DATA_DIR = HERE;
process.env.STAMPORAMA_UPLOAD_CHUNK_KB = "64";
const bucket = installBucket(BUCKET);

interface Arrangement {
  name: string;
  storage: "filesystem" | "gcs";
  /** The receiving process leaves the background work to another, whose data directory this is. */
  preparedIn: string | null;
  partsIn: "disk" | "storage";
}

const ONE_PROCESS_REMOTE: Arrangement = { name: "one process, remote storage", storage: "gcs", preparedIn: null, partsIn: "disk" };
const APART_REMOTE: Arrangement = { name: "prepared on another machine, remote storage", storage: "gcs", preparedIn: THERE, partsIn: "storage" };
const ARRANGEMENTS: Arrangement[] = [
  { name: "one process, files on disk", storage: "filesystem", preparedIn: null, partsIn: "disk" },
  ONE_PROCESS_REMOTE,
  { name: "prepared by another process, files on the disk they share", storage: "filesystem", preparedIn: HERE, partsIn: "disk" },
  APART_REMOTE,
];

function arrange({ storage, preparedIn }: Arrangement): void {
  process.env.STAMPORAMA_STORAGE_BACKEND = storage;
  process.env.STAMPORAMA_BACKGROUND_JOBS = preparedIn ? "off" : "on";
  bucket.written.length = 0;
}

describe("the parts of a card scan (#3455)", () => {
  const userId = `test-user-parts-${Date.now()}`;
  let collectionId: string;
  let purchaseId: string;
  let card: Buffer;
  let nextPurchaseNo = 1;

  before(async () => {
    await prisma.user.create({
      data: { id: userId, name: "Parts", email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = await newCollection("main");
    purchaseId = await newOrder(collectionId);
    // Not compressed, so that it is some 25 parts, and no two parts of it alike.
    const raw = Buffer.alloc(900 * 600 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + (i >> 9) + (i >> 16) * 37) & 0xff;
    card = await sharp(raw, { raw: { width: 900, height: 600, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  });

  after(async () => {
    await prisma.purchase.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(ROOT, { recursive: true, force: true });
  });

  async function newCollection(name: string): Promise<string> {
    const { id } = await prisma.collection.create({
      data: { slug: `${userId}-${name}`, name, baseCurrency: "EUR", ownerId: userId },
    });
    return id;
  }

  async function newOrder(collection: string): Promise<string> {
    const { id } = await prisma.purchase.create({
      data: { collectionId: collection, purchaseNo: nextPurchaseNo++, purchasedAt: new Date("2026-08-01"), currency: "EUR" },
    });
    return id;
  }

  const open = (order = purchaseId, collection = collectionId) =>
    openScanUpload(userId, { collectionId: collection, purchaseId: order }, { mime: "image/png", side: "front", totalBytes: card.byteLength });
  type Opened = Awaited<ReturnType<typeof open>>;
  const send = ({ id, chunkBytes }: Opened, index: number, collection = collectionId) =>
    receiveScanChunk(userId, collection, id, index, card.subarray(index * chunkBytes, (index + 1) * chunkBytes));
  const row = (id: string) => prisma.scanUpload.findUnique({ where: { id } });
  const age = (id: string) =>
    prisma.scanUpload.update({ where: { id }, data: { updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });

  /** Sent whole and claimed. Out of the queue at once: it is the instance's, and other test files stand
   * in for the worker at the same time. */
  async function sendWhole(order = purchaseId): Promise<Opened> {
    const opened = await open(order);
    for (let i = 0; i < opened.chunks; i++) await send(opened, i);
    await finalizeScanUpload(userId, collectionId, opened.id);
    await claim(opened.id);
    return opened;
  }

  async function claim(id: string): Promise<void> {
    // The same card again and again; holding a lookalike is `scan-duplicates.test.ts`' matter.
    const data = { status: "preparing", allowDuplicate: true };
    assert.equal((await prisma.scanUpload.updateMany({ where: { id, status: "queued" }, data })).count, 1);
  }

  async function prepare(arrangement: Arrangement, uploadId: string): Promise<string | null> {
    if (!arrangement.preparedIn) return (await prepareScanUpload({ id: uploadId, collectionId })).id;
    const { sheetId } = await inAnotherProcess<{ sheetId: string | null }>({
      do: "prepare-scan",
      collectionId,
      uploadId,
      dataDir: arrangement.preparedIn,
      bucket: arrangement.storage === "gcs" ? BUCKET : null,
    });
    return sheetId;
  }

  const onDisk = (dataDir: string, id: string) => readdir(path.join(dataDir, "scan-uploads", id)).catch(() => null);
  const inBucket = (id: string) => bucket.keys(`staging/${id}`);

  /** Not a file of this upload anywhere: neither machine, nor the bucket. */
  async function assertNothingLeft(id: string): Promise<void> {
    assert.equal(await onDisk(HERE, id), null, "on the machine that received it");
    assert.equal(await onDisk(THERE, id), null, "on the machine that prepared it");
    assert.deepEqual(await inBucket(id), [], "in the bucket");
  }

  async function storedOriginal(sheetId: string): Promise<Buffer> {
    const sheet = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheetId } });
    const key = sheetVariantKey(sheet.storageKey, "original", sheet.mime);
    const object = await getStorage(sheet.storageBackend).get(key, sheet.mime, "delivery");
    return Buffer.concat(await object.stream.toArray());
  }

  for (const arrangement of ARRANGEMENTS) {
    describe(arrangement.name, () => {
      before(() => arrange(arrangement));

      it("makes the card that was sent, a part sent twice included, and leaves nothing behind", async () => {
        const opened = await open();
        assert.ok(opened.chunks > 8, "more parts than are read at once");
        assert.equal((await row(opened.id))?.storageBackend, arrangement.partsIn === "storage" ? "gcs" : null);
        for (let i = 0; i < opened.chunks; i++) {
          assert.equal((await send(opened, i)).received, i + 1);
          // The answer was lost, and the page sends it again.
          if (i === 2) assert.equal((await send(opened, i)).received, i + 1);
        }
        const held = arrangement.partsIn === "storage" ? await inBucket(opened.id) : await onDisk(HERE, opened.id);
        assert.equal(held?.length, opened.chunks);

        await finalizeScanUpload(userId, collectionId, opened.id);
        await claim(opened.id);
        const sheetId = await prepare(arrangement, opened.id);
        assert.ok(sheetId);
        assert.equal((await row(opened.id))?.status, "done");
        assert.ok((await storedOriginal(sheetId)).equals(card), "the retained original is the file that was sent");
        await assertNothingLeft(opened.id);
        if (arrangement.partsIn === "disk") {
          assert.deepEqual(bucket.written.filter((key) => key.startsWith("staging/")), [], "no part went to storage");
        }
      });

      it("stores one part of two deliveries at once, and counts it once", async () => {
        const opened = await open();
        await Promise.all([send(opened, 0), send(opened, 0)]);
        assert.equal((await row(opened.id))?.receivedChunks, 1);
        await abortScanUpload(userId, collectionId, opened.id);
        await assertNothingLeft(opened.id);
      });

      it("leaves nothing of an upload interrupted, discarded or swept", async () => {
        const [interrupted, discarded, swept] = [await open(), await open(), await open()];
        for (const upload of [interrupted, discarded, swept]) {
          await send(upload, 0);
          await send(upload, 1);
        }

        assert.equal(await interruptScanUploads(userId, collectionId, [interrupted.id]), 1);
        assert.equal((await row(interrupted.id))?.status, "interrupted", "the report stays");
        assert.equal((await row(interrupted.id))?.storageBackend, null);
        await assertNothingLeft(interrupted.id);
        await assert.rejects(send(interrupted, 2), ScanValidationError);

        await abortScanUpload(userId, collectionId, discarded.id);
        assert.equal(await row(discarded.id), null);
        await assertNothingLeft(discarded.id);

        await age(swept.id);
        await gcStaleScanUploads(Date.now(), { collectionId });
        assert.equal(await row(swept.id), null);
        await assertNothingLeft(swept.id);
      });

      it("keeps the parts of a scan that could not be prepared, for another try", async () => {
        const opened = await sendWhole();
        await failScanUpload({ id: opened.id, collectionId }, new Error("The disk was full."));
        assert.equal((await row(opened.id))?.status, "failed");
        await retryScanUpload(userId, collectionId, opened.id);
        await claim(opened.id);
        assert.ok(await prepare(arrangement, opened.id));
        await assertNothingLeft(opened.id);
      });

      it("deletes the parts with their order", async () => {
        const order = await newOrder(collectionId);
        const opened = await open(order);
        await send(opened, 0);
        await deletePurchase(userId, collectionId, order);
        assert.equal(await row(opened.id), null);
        await assertNothingLeft(opened.id);
      });
    });
  }

  describe("where they are is the upload's, not the process's", () => {
    it("finishes an upload from before the column, or begun by one process alone, on the disk it is on", async () => {
      arrange(ONE_PROCESS_REMOTE);
      const opened = await open();
      await send(opened, 0);
      // The process is started again, and leaves the background work to another now.
      arrange(APART_REMOTE);
      for (let i = 1; i < opened.chunks; i++) await send(opened, i);
      assert.equal((await onDisk(HERE, opened.id))?.length, opened.chunks);
      assert.deepEqual(await inBucket(opened.id), []);
      await finalizeScanUpload(userId, collectionId, opened.id);
      await claim(opened.id);
      assert.ok(await prepareScanUpload({ id: opened.id, collectionId }));
      await assertNothingLeft(opened.id);
    });

    it("finishes an upload begun in storage there, whichever process receives the rest and prepares it", async () => {
      arrange(APART_REMOTE);
      const opened = await open();
      await send(opened, 0);
      arrange(ONE_PROCESS_REMOTE);
      for (let i = 1; i < opened.chunks; i++) await send(opened, i);
      assert.equal((await inBucket(opened.id)).length, opened.chunks);
      await finalizeScanUpload(userId, collectionId, opened.id);
      await claim(opened.id);
      const { id } = await prepareScanUpload({ id: opened.id, collectionId });
      assert.ok((await storedOriginal(id)).equals(card));
      await assertNothingLeft(opened.id);
    });
  });

  it("says what to set when a process cannot reach the parts of the scan it prepares (#3535)", async () => {
    // This one works too, so it keeps the parts on its own disk; the other has the scan to prepare.
    arrange(ONE_PROCESS_REMOTE);
    const opened = await sendWhole();
    assert.equal(await prepare(APART_REMOTE, opened.id), null);
    assert.match((await row(opened.id))?.error ?? "", /need the same STAMPORAMA_DATA_DIR.*STAMPORAMA_BACKGROUND_JOBS=off/);
    assert.equal(await onDisk(THERE, opened.id), null);
    await retryScanUpload(userId, collectionId, opened.id);
    await claim(opened.id);
    assert.ok(await prepare(ONE_PROCESS_REMOTE, opened.id), "nothing of it is lost");
    await assertNothingLeft(opened.id);
  });

  describe("in smaller parts, when a proxy will not pass the first one (#3592)", () => {
    const KB = 1024;
    /** With the size left to the app, a card of 1.6 MB is one part of up to 4 MB, or four of 512 KB. */
    async function withNoSizeSet(step: () => Promise<void>): Promise<void> {
      const set = process.env.STAMPORAMA_UPLOAD_CHUNK_KB;
      delete process.env.STAMPORAMA_UPLOAD_CHUNK_KB;
      try {
        await step();
      } finally {
        process.env.STAMPORAMA_UPLOAD_CHUNK_KB = set;
      }
    }

    async function becomesTheCard(opened: Opened): Promise<void> {
      await finalizeScanUpload(userId, collectionId, opened.id);
      await claim(opened.id);
      const sheetId = await prepare(ONE_PROCESS_REMOTE, opened.id);
      assert.ok(sheetId);
      assert.ok((await storedOriginal(sheetId)).equals(card), "the card that was sent");
      await assertNothingLeft(opened.id);
    }

    it("goes on as the same upload", () =>
      withNoSizeSet(async () => {
        arrange(ONE_PROCESS_REMOTE);
        const opened = await open();
        assert.deepEqual([opened.chunkBytes, opened.chunks], [4096 * KB, 1]);
        const smaller = await sendInSmallerParts(userId, collectionId, opened.id);
        assert.deepEqual(smaller, { id: opened.id, chunkBytes: 512 * KB, chunks: 4 });
        for (let i = 0; i < smaller.chunks; i++) await send(smaller, i);
        await becomesTheCard(smaller);
      }));

    it("keeps the size once a part is in, and where the operator set it", async () => {
      arrange(ONE_PROCESS_REMOTE);
      await withNoSizeSet(async () => {
        const opened = await open();
        await send(opened, 0);
        assert.deepEqual(await sendInSmallerParts(userId, collectionId, opened.id), opened);
        await abortScanUpload(userId, collectionId, opened.id);
      });
      process.env.STAMPORAMA_UPLOAD_CHUNK_KB = "1024";
      try {
        const opened = await open();
        assert.deepEqual(await sendInSmallerParts(userId, collectionId, opened.id), opened);
        await abortScanUpload(userId, collectionId, opened.id);
      } finally {
        process.env.STAMPORAMA_UPLOAD_CHUNK_KB = "64";
      }
    });

    it("is not open to somebody else", () =>
      withNoSizeSet(async () => {
        const opened = await open();
        await assert.rejects(sendInSmallerParts("somebody-else", collectionId, opened.id), ScanAuthError);
        await abortScanUpload(userId, collectionId, opened.id);
      }));

    it("is not spoiled by the large part arriving late after all", () =>
      withNoSizeSet(async () => {
        arrange(APART_REMOTE);
        const opened = await open();
        let smaller = opened;
        bucket.beforeNextPut = async () => {
          smaller = await sendInSmallerParts(userId, collectionId, opened.id);
          await send(smaller, 0);
        };
        assert.deepEqual(await send(opened, 0), { received: 1, chunks: 4 });
        for (let i = 1; i < smaller.chunks; i++) await send(smaller, i);
        await becomesTheCard(smaller);
      }));
  });

  describe("in storage, when something goes wrong", () => {
    before(() => arrange(APART_REMOTE));

    it("fails a scan with a part missing or cut short, keeps the rest, and leaves no joined copy", async () => {
      const opened = await sendWhole();
      const third = path.join(BUCKET, "staging", opened.id, "part-000002");
      await writeFile(third, "short");
      assert.equal(await prepare(APART_REMOTE, opened.id), null);
      assert.match((await row(opened.id))?.error ?? "", /Part 2 of the scan is 5 bytes long/);
      assert.equal((await inBucket(opened.id)).length, opened.chunks);
      assert.equal(await onDisk(THERE, opened.id), null);
      await rm(third);
      await retryScanUpload(userId, collectionId, opened.id);
      await claim(opened.id);
      assert.equal(await prepare(APART_REMOTE, opened.id), null);
      await abortScanUpload(userId, collectionId, opened.id);
      await assertNothingLeft(opened.id);
    });

    it("deletes a part that lands after its upload was stopped or thrown away", async () => {
      const stopped = await open();
      await send(stopped, 0);
      bucket.beforeNextPut = async () => void (await interruptScanUploads(userId, collectionId, [stopped.id]));
      await send(stopped, 1);
      assert.equal((await row(stopped.id))?.receivedChunks, 0);
      await assertNothingLeft(stopped.id);

      const discarded = await open();
      await send(discarded, 0);
      bucket.beforeNextPut = () => abortScanUpload(userId, collectionId, discarded.id);
      await assert.rejects(send(discarded, 1), ScanAuthError);
      await assertNothingLeft(discarded.id);
    });

    it("comes back for what the bucket would not delete", async () => {
      const [interrupted, stale, finished] = [await open(), await open(), await sendWhole()];
      await send(interrupted, 0);
      await send(stale, 0);
      bucket.refusesToDelete = true;
      try {
        await interruptScanUploads(userId, collectionId, [interrupted.id]);
        assert.equal((await row(interrupted.id))?.storageBackend, "gcs", "the row still says where they are");
        // The card is made all the same.
        assert.ok(await prepareScanUpload({ id: finished.id, collectionId }));
        assert.equal((await row(finished.id))?.status, "done");
        for (const upload of [interrupted, stale, finished]) await age(upload.id);
        await gcStaleScanUploads(Date.now(), { collectionId });
        assert.ok(await row(stale.id), "kept, to be tried again");
      } finally {
        bucket.refusesToDelete = false;
      }
      await age(interrupted.id);
      await gcStaleScanUploads(Date.now(), { collectionId });
      assert.equal((await row(interrupted.id))?.status, "interrupted");
      assert.equal(await row(stale.id), null);
      assert.equal(await row(finished.id), null);
      for (const upload of [interrupted, stale, finished]) await assertNothingLeft(upload.id);
    });

    it("makes one card of a scan another machine took over, and leaves nothing on either", async () => {
      const opened = await sendWhole();
      const sheets = () => prisma.scanSheet.count({ where: { purchaseId } });
      const before = await sheets();
      // This one stands still while it stores the sheet; the other prepares the scan meanwhile.
      bucket.beforeNextPut = async () => {
        assert.equal(await putJobsBack(scanUploadQueue, { job: opened.id }), 1);
        await claim(opened.id);
        assert.ok(await prepare(APART_REMOTE, opened.id));
      };
      await assert.rejects(prepareScanUpload({ id: opened.id, collectionId }), ScanTakenOverError);
      assert.equal(await sheets(), before + 1);
      assert.equal((await row(opened.id))?.status, "done");
      await assertNothingLeft(opened.id);
    });

    it("sweeps the joined copy a killed preparation left on a machine that never saw the scan again", async () => {
      const uploads = path.join(HERE, "scan-uploads");
      const leftover = async (id: string, old: boolean) => {
        await mkdir(path.join(uploads, id), { recursive: true });
        await writeFile(path.join(uploads, id, "scan-half"), "half");
        const at = new Date(Date.now() - (old ? 24 : 0) * 60 * 60 * 1000);
        await utimes(path.join(uploads, id), at, at);
      };
      const inHand = await open();
      await leftover("gone", true);
      await leftover("gone-lately", false);
      await leftover(inHand.id, true);
      await gcStaleScanUploads(Date.now(), { collectionId });
      assert.equal(await onDisk(HERE, "gone"), null);
      assert.ok(await onDisk(HERE, "gone-lately"));
      assert.ok(await onDisk(HERE, inHand.id), "an upload there is a row for is never touched");
      await abortScanUpload(userId, collectionId, inHand.id);
      await rm(path.join(uploads, "gone-lately"), { recursive: true });
    });

    it("keeps the parts out of the local cache of remote objects", async () => {
      const opened = await sendWhole();
      await prepareScanUpload({ id: opened.id, collectionId });
      const cached = await readdir(path.join(HERE, "cache"), { recursive: true });
      assert.ok(cached.length > 0, "the sheet itself is in it");
      assert.deepEqual(cached.filter((name) => name.includes("staging")), []);
    });

    it("deletes the parts with their collection", async () => {
      const collection = await newCollection("doomed");
      const opened = await open(await newOrder(collection), collection);
      await send(opened, 0, collection);
      const admins = process.env.ADMIN_EMAILS;
      process.env.ADMIN_EMAILS = `${userId}@example.com`;
      try {
        assert.deepEqual(await deleteCollectionAsAdmin(userId, collection), { collections: 1, bytesDeleted: true });
      } finally {
        if (admins === undefined) delete process.env.ADMIN_EMAILS;
        else process.env.ADMIN_EMAILS = admins;
      }
      await assertNothingLeft(opened.id);
    });
  });
});
