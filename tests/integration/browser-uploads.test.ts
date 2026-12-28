import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import sharp from "sharp";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-browser-uploads-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

import {
  completePhotoUpload,
  openPhotoUpload,
  planUpload,
  receiveUploadPart,
  sendAnotherWay,
} from "../../src/lib/browser-uploads";
import { FileUploadError, NoSuchFileUploadError } from "../../src/lib/file-uploads";
import { PhotoAuthError, gcStaleUploads } from "../../src/lib/photos";
import { setPictureJobWait } from "../../src/lib/picture-jobs";
import { createPurchase } from "../../src/lib/purchases";
import { ScanValidationError, type ScanOwner } from "../../src/lib/scan-sheets";
import {
  abortScanUpload,
  finalizeScanUpload,
  gcStaleScanUploads,
  interruptScanUploads,
  openScanUpload,
  prepareScanUpload,
  receiveScanChunk,
} from "../../src/lib/scan-uploads";
import { scanUploadQueue } from "../../src/lib/scan-upload-worker";
import { getStorage, sheetVariantKey } from "../../src/lib/storage";
import { S3Bucket } from "../fixtures/outside/s3-bucket";
import { doPictureJobs } from "./fixtures/picture-jobs";
import { takeJob } from "./fixtures/queue-by-hand";
import { prisma } from "./owner-db";

// Photos and card scans that the browser sends to storage by itself (#3579). The browser here is a few lines
// that do what the server says; what a page does about a line that drops is `send-file.test.ts`. The same
// must hold for both kinds of storage, though one gives addresses of its own and the other the app's.

const MB = 1024 * 1024;
const stamp = `${Date.now()}-${process.pid}`;
const user = `test-user-browser-uploads-${stamp}`;
const stranger = `${user}-stranger`;
const md5 = (bytes: Buffer) => createHash("md5").update(bytes).digest("hex");

describe("files the browser sends to storage (#3579)", () => {
  let bucket: S3Bucket;
  let picture: Buffer;
  let collectionId: string;
  let order: ScanOwner;

  before(async () => {
    setPictureJobWait(0);
    bucket = await new S3Bucket().open();
    Object.assign(process.env, bucket.env);
    // Not compressed, so that it is of more than one part, and no two of them alike.
    const raw = Buffer.alloc(2000 * 1600 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + (i >> 9) + (i >> 16) * 37) & 0xff;
    picture = await sharp(raw, { raw: { width: 2000, height: 1600, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    assert.ok(picture.length > 8 * MB, "more than one part in either storage");
    for (const id of [user, stranger]) {
      const at = new Date();
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
      });
    }
  });

  beforeEach(async () => {
    const slug = `browser-uploads-${stamp}-${Math.random().toString(36).slice(2)}`;
    collectionId = (await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId: user } })).id;
    order = { collectionId, purchaseId: (await createPurchase(user, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" })).id };
    bucket.objects.clear();
    bucket.uploads.clear();
    bucket.asked.length = 0;
    await rm(path.join(DATA_DIR, "photos"), { recursive: true, force: true });
  });

  after(async () => {
    await prisma.purchase.deleteMany({ where: { collection: { ownerId: user } } });
    await prisma.collection.deleteMany({ where: { ownerId: user } });
    await prisma.user.deleteMany({ where: { id: { in: [user, stranger] } } });
    await prisma.$disconnect();
    bucket.close();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  const announced = (bytes = picture) => ({ mime: "image/png", totalBytes: bytes.length });
  const openScan = (side: "front" | "back" = "front", frontUploadId?: string) =>
    openScanUpload(user, order, { ...announced(), side, frontUploadId }, { direct: true });

  /** Send one part to where the server says, as a browser would. */
  async function put(id: string, url: string, bytes: Uint8Array): Promise<number> {
    if (/^https?:/.test(url)) {
      const headers = { "content-type": "application/octet-stream", origin: "https://stamps.example" };
      return (await fetch(url, { method: "PUT", headers, body: Buffer.from(bytes) })).status;
    }
    const own = new RegExp(`^/api/collections/${collectionId}/uploads/${id}/parts/(\\d+)$`).exec(url);
    assert.ok(own, url);
    await receiveUploadPart(user, collectionId, id, Number(own[1]), Readable.from([bytes]));
    return 204;
  }

  /** Send what is missing, the last part first, or only the first `atMost` of that. */
  async function sendMissing(id: string, bytes = picture, atMost = Infinity): Promise<number[]> {
    const { partBytes, missing } = await planUpload(user, collectionId, id);
    const sent = missing.reverse().slice(0, atMost);
    for (const { part, url } of sent) {
      const status = await put(id, url, bytes.subarray((part - 1) * partBytes, part * partBytes));
      assert.ok(status < 300, `part ${part}: ${status}`);
    }
    return sent.map(({ part }) => part);
  }

  const leftOnDisk = async () => {
    const names = await readdir(DATA_DIR, { recursive: true, withFileTypes: true });
    return names.filter((one) => one.isFile() && one.parentPath.includes("staging")).map((one) => one.name);
  };
  /** Nothing of an upload is left, in the storage or on the way to it. */
  async function assertNothingLeft(): Promise<void> {
    assert.deepEqual([...bucket.objects.keys()].filter((key) => key.startsWith("staging/")), []);
    assert.equal(bucket.uploads.size, 0);
    assert.deepEqual(await leftOnDisk(), []);
  }

  for (const backend of ["filesystem", "s3"] as const) {
    describe(backend, () => {
      beforeEach(() => {
        process.env.STAMPORAMA_STORAGE_BACKEND = backend;
      });

      it("makes a photo of parts that came in any order, and goes on from the ones that are there", async () => {
        const opened = await openPhotoUpload(user, collectionId, announced());
        const { id } = opened!;
        const first = await sendMissing(id, picture, 1);
        await assert.rejects(completePhotoUpload(user, collectionId, id), FileUploadError);
        const rest = await sendMissing(id);
        assert.ok(rest.length > 0 && !rest.includes(first[0]), "what is there is not sent again");
        assert.deepEqual((await planUpload(user, collectionId, id)).missing, []);

        const answer = await completePhotoUpload(user, collectionId, id);
        assert.equal(answer.status, "waiting");
        await doPictureJobs({ collectionId: { in: [collectionId] } });
        const made = await completePhotoUpload(user, collectionId, id);
        assert.ok(made.status === "success", "asked again, it answers the same photo");
        assert.equal(made.result.width, 2000);
        assert.equal(await prisma.pictureJob.count({ where: { collectionId } }), 1);
        assert.deepEqual(
          (await prisma.photoUpload.findMany({ where: { collectionId } })).map((row) => row.id),
          [made.result.id],
          "the file as it was sent is gone, and the photo is there"
        );
        assert.equal(bucket.uploads.size, 0);
      });

      it("makes a card of a scan, whose original storage copies by itself", async () => {
        const front = await openScan();
        assert.ok("direct" in front);
        const back = await openScan("back", front.id);
        await sendMissing(front.id, picture, 1);
        await assert.rejects(finalizeScanUpload(user, collectionId, front.id), ScanValidationError);
        await sendMissing(front.id);
        assert.equal((await finalizeScanUpload(user, collectionId, front.id)).status, "queued");
        assert.equal((await finalizeScanUpload(user, collectionId, front.id)).status, "queued", "asked twice");
        await sendMissing(back.id);
        await finalizeScanUpload(user, collectionId, back.id);
        bucket.asked.length = 0;

        for (const upload of [front, back]) {
          const claimed = await takeJob(scanUploadQueue, collectionId);
          assert.equal(claimed?.id, upload.id);
          const { id } = await prepareScanUpload(claimed!);
          const sheet = await prisma.scanSheet.findUniqueOrThrow({ where: { id } });
          assert.deepEqual([sheet.batchNo, sheet.sizeBytes, sheet.storageBackend], [1, picture.length, backend]);
          const original = sheetVariantKey(sheet.storageKey, "original", sheet.mime);
          const { stream } = await getStorage(backend).get(original, sheet.mime, "delivery");
          assert.equal(md5(await buffer(stream)), md5(picture));
          if (backend === "s3") {
            assert.equal(bucket.objects.get(original)!.type, "image/png");
            assert.equal(bucket.asked.filter((one) => one === `PUT ${original}`).length, 1, "one copy, and no parts");
          }
        }
        assert.equal(bucket.asked.filter((one) => one.startsWith("POST ")).length, 0, "nothing large was sent again");
        await assertNothingLeft();
      });

      it("refuses what is no picture, before and after it was sent", async () => {
        await assert.rejects(openPhotoUpload(user, collectionId, { mime: "application/pdf", totalBytes: 5 }), /Unsupported/);
        await assert.rejects(openPhotoUpload(user, collectionId, { mime: "image/png", totalBytes: 201 * MB }), /too large/);
        await assert.rejects(openPhotoUpload(user, collectionId, { mime: "image/png", totalBytes: 0 }), /No file/);
        const text = Buffer.from("not a picture at all");
        const { id } = (await openPhotoUpload(user, collectionId, announced(text)))!;
        await sendMissing(id, text);
        await assert.rejects(completePhotoUpload(user, collectionId, id), /Unsupported image type/);
        assert.equal(await prisma.photoUpload.count({ where: { collectionId } }), 0);
        await assertNothingLeft();
      });

      it("takes no part that is longer or shorter than it should be", async () => {
        const { id } = (await openPhotoUpload(user, collectionId, announced()))!;
        const { missing, partBytes } = await planUpload(user, collectionId, id);
        for (const length of [partBytes - 1, partBytes + 1]) {
          const refused = await put(id, missing[0].url, picture.subarray(0, length)).catch(() => 500);
          if (backend === "filesystem") assert.equal(refused, 500);
        }
        assert.equal((await planUpload(user, collectionId, id)).missing.length, missing.length);
      });

      it("is nobody else's to look at, send to or finish", async () => {
        const { id } = (await openPhotoUpload(user, collectionId, announced()))!;
        await assert.rejects(openPhotoUpload(stranger, collectionId, announced()), PhotoAuthError);
        await assert.rejects(planUpload(stranger, collectionId, id), PhotoAuthError);
        await assert.rejects(receiveUploadPart(stranger, collectionId, id, 1, Readable.from([])), PhotoAuthError);
        await assert.rejects(sendAnotherWay(stranger, collectionId, id), PhotoAuthError);
        await assert.rejects(completePhotoUpload(stranger, collectionId, id), PhotoAuthError);
        const slug = `browser-uploads-other-${stamp}-${backend}`;
        const other = await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId: user } });
        await assert.rejects(planUpload(user, other.id, id), NoSuchFileUploadError);
        await assert.rejects(completePhotoUpload(user, other.id, id), NoSuchFileUploadError);
      });

      it("leaves nothing of an upload that was given up", async () => {
        const long = new Date(Date.now() - 24 * 60 * 60_000);
        const photo = (await openPhotoUpload(user, collectionId, announced()))!;
        const [closed, discarded, swept, whole] = [await openScan(), await openScan(), await openScan(), await openScan()];
        for (const { id } of [photo, closed, discarded, swept]) await sendMissing(id, picture, 1);
        await sendMissing(whole.id);
        await finalizeScanUpload(user, collectionId, whole.id);

        await interruptScanUploads(user, collectionId, [closed.id]);
        await assert.rejects(planUpload(user, collectionId, closed.id), NoSuchFileUploadError);
        await abortScanUpload(user, collectionId, discarded.id);
        await abortScanUpload(user, collectionId, whole.id);
        await prisma.photoUpload.update({ where: { id: photo.id }, data: { createdAt: long } });
        await prisma.scanUpload.update({ where: { id: swept.id }, data: { updatedAt: long } });
        await gcStaleUploads(Date.now(), { collectionId });
        await gcStaleScanUploads(Date.now(), { collectionId });
        assert.equal(await prisma.photoUpload.count({ where: { collectionId } }), 0);
        assert.deepEqual((await prisma.scanUpload.findMany({ where: { collectionId } })).map((row) => row.id), [closed.id]);
        await assertNothingLeft();
      });
    });
  }

  it("goes on in 512 KB on disk when nothing larger gets through, unless a part has or the size is set", async () => {
    process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";
    const { id } = (await openPhotoUpload(user, collectionId, announced()))!;
    const smaller = await sendAnotherWay(user, collectionId, id);
    assert.ok("plan" in smaller);
    assert.deepEqual([smaller.plan.partBytes, smaller.plan.missing.length], [512 * 1024, Math.ceil(picture.length / (512 * 1024))]);
    await sendMissing(id);
    await completePhotoUpload(user, collectionId, id);

    const scan = await openScan();
    await sendMissing(scan.id, picture, 1);
    const same = await sendAnotherWay(user, collectionId, scan.id);
    assert.ok("plan" in same && same.plan.partBytes === 4 * MB);

    process.env.STAMPORAMA_UPLOAD_CHUNK_KB = "2048";
    try {
      const set = await openScan();
      const kept = await sendAnotherWay(user, collectionId, set.id);
      assert.ok("plan" in kept && kept.plan.partBytes === 2 * MB);
    } finally {
      delete process.env.STAMPORAMA_UPLOAD_CHUNK_KB;
    }
  });

  it("goes through the app when the bucket cannot be reached, a card scan as the same upload", async () => {
    process.env.STAMPORAMA_STORAGE_BACKEND = "s3";
    const photo = (await openPhotoUpload(user, collectionId, announced()))!;
    assert.deepEqual(await sendAnotherWay(user, collectionId, photo.id), { through: "app", scan: null });
    assert.equal(await prisma.photoUpload.count({ where: { collectionId } }), 0);

    const { id } = await openScan();
    const other = await sendAnotherWay(user, collectionId, id);
    assert.ok("through" in other && other.scan);
    const { chunkBytes, chunks } = other.scan;
    assert.equal(other.scan.id, id);
    for (let index = 0; index < chunks; index++) {
      await receiveScanChunk(user, collectionId, id, index, picture.subarray(index * chunkBytes, (index + 1) * chunkBytes));
    }
    await finalizeScanUpload(user, collectionId, id);
    const claimed = await takeJob(scanUploadQueue, collectionId);
    await prepareScanUpload(claimed!);
    assert.equal(await prisma.scanSheet.count({ where: { collectionId } }), 1);
    await assertNothingLeft();
  });

  it("sends every file through the app where the storage takes none from a browser", async () => {
    process.env.STAMPORAMA_STORAGE_BACKEND = "gcs";
    assert.equal(await openPhotoUpload(user, collectionId, announced()), null);
    assert.ok("chunks" in (await openScan()));
  });

  it("does not let a page that sends through the app write into an upload that goes to storage", async () => {
    process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";
    const { id } = await openScan();
    await assert.rejects(receiveScanChunk(user, collectionId, id, 0, picture.subarray(0, 4 * MB)), ScanValidationError);
  });
});
