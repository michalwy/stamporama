import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-picture-jobs-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";

import { ClosedError } from "../../src/lib/db-handles";
import { PhotoAuthError, PhotoValidationError, discardStagedUploads, type StagedUpload } from "../../src/lib/photos";
import { pictureJobQueue } from "../../src/lib/picture-job-worker";
import {
  pictureJobAnswer,
  setPictureJobWait,
  sweepPictureJobs,
  takeUploadedPhoto,
  type PictureJobAnswer,
} from "../../src/lib/picture-jobs";
import { createPurchase } from "../../src/lib/purchases";
import type { Box } from "../../src/lib/scan-boxes";
import {
  askForBackTurnover,
  askForCut,
  askForPieceAt,
  askForProposedCut,
  askForTileTurn,
} from "../../src/lib/scan-picture-jobs";
import { ScanAuthError, ScanValidationError, uploadSheet, type ScanOwner } from "../../src/lib/scan-sheets";
import { doPictureJobs, takePictureJob } from "./fixtures/picture-jobs";
import { prisma } from "./owner-db";

// Work on pictures that a request asks for and the background work does (#3577). Nobody works the queue
// here unless a test does it, so a request that asks answers that the work waits, and what it left undone
// is seen.

const stamp = `${Date.now()}-${process.pid}`;
const user = `test-user-picture-jobs-${stamp}`;
const stranger = `${user}-stranger`;

const BOXES: Box[] = [
  { x: 50, y: 60, w: 236, h: 354 },
  { x: 350, y: 60, w: 236, h: 354 },
];

const flat = (width: number, height: number, red: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: red, g: 90, b: 60 } } }).png().toBuffer();

/** A black card with two pieces on it. */
const card = async (red = 200) =>
  sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite(await Promise.all(BOXES.map(async (b) => ({ input: await flat(b.w, b.h, red), left: b.x, top: b.y }))))
    .png()
    .toBuffer();

async function* inPieces(bytes: Buffer, size = 7): AsyncGenerator<Uint8Array> {
  // The first ones shorter than what a picture is known by.
  for (let at = 0; at < bytes.length; at += at < 21 ? size : 64_000) yield bytes.subarray(at, at + (at < 21 ? size : 64_000));
}

describe("work on pictures in the background (#3577)", () => {
  let collectionId: string;
  let owner: ScanOwner;

  before(async () => {
    setPictureJobWait(0);
    for (const id of [user, stranger]) {
      const at = new Date();
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
      });
    }
  });

  beforeEach(async () => {
    const slug = `picture-jobs-${stamp}-${Math.random().toString(36).slice(2)}`;
    collectionId = (await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId: user } })).id;
    const purchase = await createPurchase(user, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
    owner = { collectionId, purchaseId: purchase.id };
  });

  after(async () => {
    await prisma.purchase.deleteMany({ where: { collection: { ownerId: user } } });
    await prisma.collection.deleteMany({ where: { ownerId: user } });
    await prisma.user.deleteMany({ where: { id: { in: [user, stranger] } } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  const work = () => doPictureJobs({ collectionId: { in: [collectionId] } });
  const uploads = () => prisma.photoUpload.findMany({ where: { collectionId } });
  const jobs = () => prisma.pictureJob.findMany({ where: { collectionId }, orderBy: { createdAt: "asc" } });
  /** Files of unsaved uploads, whoever's; every test leaves its own behind only in a row. */
  const stagedFiles = async () =>
    (await readdir(path.join(DATA_DIR, "photos", "staging"), { recursive: true, withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isFile())
      .map((entry) => path.basename(entry.parentPath));

  /** The job a request left waiting. */
  async function waits<T>(asked: Promise<PictureJobAnswer<T>>): Promise<string> {
    const answer = await asked;
    assert.equal(answer.status, "waiting", JSON.stringify(answer));
    return (answer as { jobId: string }).jobId;
  }

  /** What becomes of work once somebody does it. */
  async function done<T>(asked: Promise<PictureJobAnswer<T>>): Promise<T> {
    const id = await waits(asked);
    assert.deepEqual(await work(), [id]);
    const answer = await pictureJobAnswer<T>(collectionId, id);
    assert.equal(answer?.status, "success", JSON.stringify(answer));
    return (answer as { result: T }).result;
  }

  const sheet = async (side: "front" | "back", batchNo?: number) =>
    (await uploadSheet(user, owner, { source: await card(), mime: "image/png", side, batchNo })).id;

  describe("an uploaded photo", () => {
    it("is put away as it came, and made into its sizes by whoever works the queue", async () => {
      const file = await sharp(await flat(3000, 1500, 120)).jpeg().toBuffer();
      const id = await waits(takeUploadedPhoto(user, collectionId, inPieces(file)));
      const [raw] = await uploads();
      assert.deepEqual([raw.mime, raw.sizeBytes, raw.width, raw.height], ["image/jpeg", file.length, 0, 0], "nothing has read it");
      assert.deepEqual(await pictureJobAnswer(collectionId, id), { status: "waiting", jobId: id });

      await work();
      const answer = (await pictureJobAnswer<StagedUpload>(collectionId, id)) as { result: StagedUpload };
      const [staged, ...others] = await uploads();
      assert.equal(others.length, 0, "the file as it came is gone");
      assert.equal(staged.id, answer.result.id);
      assert.deepEqual([staged.originalWidth, staged.originalHeight], [3000, 1500]);
      assert.deepEqual([answer.result.width, answer.result.height], [staged.width, staged.height]);
      assert.deepEqual((await stagedFiles()).filter((dir) => dir === raw.id), []);
      assert.equal((await stagedFiles()).filter((dir) => dir === staged.id).length, 2, "the photo and its thumbnail");
    });

    it("is what its bytes say, and refused at once when they are no picture", async () => {
      const png = await flat(40, 50, 90);
      assert.equal((await done(takeUploadedPhoto(user, collectionId, inPieces(png)))).mime, "image/png");
      const before = await stagedFiles();
      for (const bytes of [Buffer.from("GIF89a, or so it says"), Buffer.from("no"), Buffer.alloc(0)]) {
        await assert.rejects(takeUploadedPhoto(user, collectionId, inPieces(bytes)), PhotoValidationError);
      }
      assert.equal((await jobs()).length, 1);
      assert.deepEqual(await stagedFiles(), before);
    });

    it("leaves nothing when it is too large or stops coming", async () => {
      const head = await flat(4, 4, 90);
      async function* endless() {
        yield head;
        for (;;) yield Buffer.alloc(8 * 1024 * 1024);
      }
      async function* cutOff() {
        yield head;
        throw new Error("The connection is gone.");
      }
      const before = await stagedFiles();
      await assert.rejects(takeUploadedPhoto(user, collectionId, endless()), /too large/);
      await assert.rejects(takeUploadedPhoto(user, collectionId, cutOff()), /connection is gone/);
      assert.deepEqual([await uploads(), await jobs(), await stagedFiles()], [[], [], before]);
    });

    it("says why it cannot be made into one", async () => {
      const broken = (await flat(400, 400, 90)).subarray(0, 300);
      const id = await waits(takeUploadedPhoto(user, collectionId, inPieces(broken)));
      await work();
      const answer = await pictureJobAnswer(collectionId, id);
      assert.equal(answer?.status, "error");
      assert.deepEqual(await uploads(), [], "the file is not kept for it");
    });

    it("says so when it was swept while it waited", async () => {
      const id = await waits(takeUploadedPhoto(user, collectionId, inPieces(await flat(40, 50, 90))));
      await discardStagedUploads(collectionId, (await uploads()).map((u) => u.id));
      await work();
      assert.deepEqual(await pictureJobAnswer(collectionId, id), {
        status: "error",
        message: "The uploaded picture is no longer there. Please upload it again.",
      });
    });

    it("is refused for another's collection", async () => {
      await assert.rejects(takeUploadedPhoto(stranger, collectionId, inPieces(await flat(40, 50, 90))), PhotoAuthError);
      assert.deepEqual([await uploads(), await jobs()], [[], []]);
    });
  });

  describe("a card scan", () => {
    it("is proposed, cut, turned and paired by whoever works the queue", async () => {
      const front = await sheet("front");
      const proposed = await done(askForProposedCut(user, collectionId, front));
      assert.equal(proposed.length, 2);
      const at = { x: BOXES[1].x + 100, y: BOXES[1].y + 100 };
      const piece = await done(askForPieceAt(user, collectionId, front, at));
      assert.ok(piece && Math.abs(piece.x - BOXES[1].x) < 10, JSON.stringify(piece));

      const cut = await waits(askForCut(user, collectionId, front, BOXES));
      assert.equal(await prisma.scanTile.count({ where: { collectionId } }), 0, "not by the request");
      await work();
      assert.equal(((await pictureJobAnswer<{ created: number }>(collectionId, cut)) as { result: { created: number } }).result.created, 2);

      const { batchNo } = await prisma.scanSheet.findUniqueOrThrow({ where: { id: front } });
      const report = await done(askForCut(user, collectionId, await sheet("back", batchNo), BOXES));
      assert.deepEqual([report.side, report.backCount, report.frontCount], ["back", 2, 2]);
      const turned = await done(askForBackTurnover(user, owner, batchNo, "card_left_right"));
      assert.equal(turned.cut, true);

      const tile = await prisma.scanTile.findFirstOrThrow({ where: { frontSheetId: front }, include: { photos: true } });
      const before = tile.photos.find((p) => p.role === "front")!;
      await done(askForTileTurn(user, collectionId, tile.id, "front", 90));
      const now = await prisma.photo.findFirstOrThrow({ where: { tileId: tile.id, role: "front" } });
      assert.deepEqual([now.width, now.height], [before.height, before.width]);
      // Asked for again, there is nothing to turn, and the work ends all the same.
      await done(askForTileTurn(user, collectionId, tile.id, "front", 90));
      assert.equal((await prisma.photo.findFirstOrThrow({ where: { tileId: tile.id, role: "front" } })).id, now.id);
    });

    it("is refused before anything is queued, in the words of the work itself", async () => {
      const front = await sheet("front");
      await assert.rejects(askForCut(user, collectionId, front, []), /at least one box/);
      await assert.rejects(askForCut(user, collectionId, front, [{ x: 600, y: 0, w: 400, h: 10 }]), ScanValidationError);
      await assert.rejects(askForProposedCut(stranger, collectionId, front), ScanAuthError);
      await assert.rejects(askForPieceAt(user, collectionId, "no-such-scan", { x: 1, y: 1 }), ScanAuthError);
      await assert.rejects(askForBackTurnover(user, owner, 1, "card_left_right"), /no back scan/);
      await assert.rejects(askForTileTurn(user, collectionId, "no-such-tile", "front", 90), ScanAuthError);
      assert.deepEqual(await jobs(), []);
    });

    it("cut by somebody else while the job waited says so", async () => {
      const front = await sheet("front");
      const [first, second] = [
        await waits(askForCut(user, collectionId, front, BOXES)),
        await waits(askForCut(user, collectionId, front, BOXES)),
      ];
      await work();
      assert.equal((await pictureJobAnswer(collectionId, first))?.status, "success");
      assert.deepEqual(await pictureJobAnswer(collectionId, second), {
        status: "error",
        message: "This scan has already been cut. Re-cut the batch to start again.",
      });
      assert.equal(await prisma.scanTile.count({ where: { collectionId } }), 2);
    });
  });

  describe("a job of a process that is gone", () => {
    /** Taken by one process, put back when it was thought gone, and taken by another. */
    async function takenOver() {
      const slow = await takePictureJob(collectionId, new Date(Date.now() - 60_000));
      assert.ok(slow);
      await prisma.$transaction((tx) => pictureJobQueue.putBack(tx, slow.id));
      const next = await takePictureJob(collectionId);
      assert.ok(next);
      return { slow, next };
    }

    it("leaves one photo, however many do it", async () => {
      const id = await waits(takeUploadedPhoto(user, collectionId, inPieces(await flat(40, 50, 90))));
      const [raw] = await uploads();
      const { slow, next } = await takenOver();
      await pictureJobQueue.run(slow, () => true);
      assert.deepEqual((await uploads()).map((u) => u.id), [raw.id], "the first one writes nothing, and leaves the file");
      assert.equal(await pictureJobQueue.goesOn(next), true);
      await pictureJobQueue.run(next, () => true);
      const answer = (await pictureJobAnswer<StagedUpload>(collectionId, id)) as { result: StagedUpload };
      assert.deepEqual((await uploads()).map((u) => u.id), [answer.result.id]);
    });

    it("leaves one cut, however many do it", async () => {
      const id = await waits(askForCut(user, collectionId, await sheet("front"), BOXES));
      const { slow, next } = await takenOver();
      await pictureJobQueue.run(slow, () => true);
      assert.equal(await prisma.scanTile.count({ where: { collectionId } }), 0);
      await pictureJobQueue.run(next, () => true);
      assert.equal(await prisma.scanTile.count({ where: { collectionId } }), 2);
      assert.equal((await pictureJobAnswer(collectionId, id))?.status, "success");
      assert.equal(await prisma.photo.count({ where: { tile: { collectionId } } }), 2);
    });

    it("is given up with a sentence when it stops every one of them", async () => {
      const id = await waits(askForProposedCut(user, collectionId, await sheet("front")));
      await takePictureJob(collectionId);
      await prisma.$transaction((tx) => pictureJobQueue.giveUp(tx, id));
      const answer = await pictureJobAnswer(collectionId, id);
      assert.match((answer as { message: string }).message, /stopped the app more than once/);
    });
  });

  it("waits while its collection is closed", async () => {
    const id = await waits(askForProposedCut(user, collectionId, await sheet("front")));
    const job = await takePictureJob(collectionId);
    assert.ok(job);
    await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: new Date() } });
    await assert.rejects(async () => pictureJobQueue.run(job, () => true), ClosedError);
    assert.equal((await prisma.pictureJob.findUniqueOrThrow({ where: { id } })).status, "running", "it has not failed");
    await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: null } });
  });

  it("is forgotten with the unsaved uploads, once it has ended", async () => {
    const front = await sheet("front");
    const ended = await waits(askForProposedCut(user, collectionId, front));
    await work();
    const waiting = await waits(askForProposedCut(user, collectionId, front));
    await sweepPictureJobs();
    assert.equal((await jobs()).length, 2);
    await sweepPictureJobs(Date.now() + 1000 * 24 * 3600_000);
    assert.deepEqual((await jobs()).map((job) => job.id), [waiting]);
    assert.equal(await pictureJobAnswer(collectionId, ended), null);
  });
});
