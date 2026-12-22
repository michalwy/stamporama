import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { STORED_KINDS } from "../../scripts/stored-files/kinds";
import type { Direction } from "../../scripts/stored-files/args";
import {
  checkStoredFiles,
  moveStoredFiles,
  type KindChecked,
  type KindMoved,
  type MoveOptions,
} from "../../scripts/stored-files/mover";
import { prisma } from "./owner-db";
import { FilesystemStorage } from "../../src/lib/storage/filesystem";
import type {
  ResolveResult,
  Storage,
  StorageBackend,
  StorageInput,
  StorageObject,
  StorageStat,
} from "../../src/lib/storage/types";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-stored-files-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

const md5 = (bytes: Buffer) => createHash("md5").update(bytes).digest("hex");

/** The bucket's double. An absent object is refused the way the client library refuses it. */
class Bucket implements Storage {
  constructor(readonly backend: StorageBackend = "gcs") {}

  readonly objects = new Map<string, { bytes: Buffer; mime: string }>();
  puts = 0;
  deletes = 0;
  /** What it says an object's MD5 is. */
  tag: (bytes: Buffer) => string | null = md5;
  /** Called before each write; may throw. */
  beforePut: (key: string) => Promise<void> | void = () => {};
  /** What a write keeps of what it was given. */
  keep: (bytes: Buffer) => Buffer = (bytes) => bytes;

  async put(key: string, input: StorageInput, mime: string): Promise<void> {
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(input)) chunks.push(input);
    else for await (const chunk of input) chunks.push(Buffer.from(chunk));
    await this.beforePut(key);
    this.puts += 1;
    this.objects.set(key, { bytes: this.keep(Buffer.concat(chunks)), mime });
  }
  async stat(key: string): Promise<StorageStat> {
    const held = this.objects.get(key);
    if (!held) throw Object.assign(new Error(`No such object: ${key}`), { code: 404 });
    return { sizeBytes: held.bytes.byteLength, md5: this.tag(held.bytes) };
  }
  async get(key: string, mime: string): Promise<StorageObject> {
    const held = this.objects.get(key);
    if (!held) throw Object.assign(new Error(`No such object: ${key}`), { code: 404 });
    return { stream: Readable.from(held.bytes), sizeBytes: held.bytes.byteLength, mime };
  }
  async delete(key: string): Promise<void> {
    this.deletes += 1;
    this.objects.delete(key);
  }
  async move(): Promise<void> {
    throw new Error("not used");
  }
  async copy(): Promise<void> {
    throw new Error("not used");
  }
  async usage(): Promise<{ bytes: number; objects: number }> {
    throw new Error("not used");
  }
  async deletePrefix(): Promise<void> {
    throw new Error("not used");
  }
  async resolveUrl(key: string): Promise<ResolveResult> {
    return { kind: "redirect", url: `https://example.invalid/${key}` };
  }
  describe(): string {
    return "bucket (test)";
  }
  async healthCheck(): Promise<void> {}
}

const disk = new FilesystemStorage();
const onDisk = (key: string) => path.join(DATA_DIR, "photos", key);
const tag = `stored-files-${Date.now()}`;

interface Seeded {
  model: string;
  id: string;
  files: { key: string; bytes: Buffer; mime: string }[];
}

describe("moving every kind of stored file to the bucket (#3457)", () => {
  const userId = `user-${tag}`;
  let collectionId = "";
  let purchaseId = "";
  let saleId = "";
  let entryId = "";
  let reportId = "";
  let bucket: Bucket;
  let seeded: Seeded[];
  let purgedId = "";
  let round = 0;

  before(async () => {
    const now = new Date();
    await prisma.user.create({
      data: { id: userId, name: tag, email: `${tag}@example.com`, emailVerified: true, createdAt: now, updatedAt: now },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: tag, name: "Move", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    purchaseId = (
      await prisma.purchase.create({ data: { collectionId, purchaseNo: 1, purchasedAt: now, currency: "EUR" } })
    ).id;
    const platform = await prisma.platform.create({ data: { collectionId, name: "Shop" } });
    saleId = (
      await prisma.sale.create({
        data: { collectionId, saleNo: 1, platformId: platform.id, soldAt: now, currency: "EUR" },
      })
    ).id;
    const contact = await prisma.contact.create({ data: { collectionId, name: "Anna" } });
    entryId = (
      await prisma.conversationEntry.create({
        data: {
          collectionId,
          contactId: contact.id,
          occurredAt: now,
          channel: "email",
          direction: "in",
          summary: "Files",
          author: "user",
        },
      })
    ).id;
    reportId = (
      await prisma.feedbackReport.create({
        data: { source: "app", kind: "problem", message: tag, route: "/", appVersion: "test" },
      })
    ).id;
  });

  beforeEach(async () => {
    await clearRows();
    await rm(path.join(DATA_DIR, "photos"), { recursive: true, force: true });
    bucket = new Bucket();
    round += 1;
    seeded = await seedEveryKind();
  });

  after(async () => {
    await clearRows();
    await prisma.feedbackReport.delete({ where: { id: reportId } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  async function clearRows(): Promise<void> {
    await prisma.photo.deleteMany({ where: { purchaseId } });
    await prisma.scanSheet.deleteMany({ where: { collectionId } });
    await prisma.albumOrnament.deleteMany({ where: { collectionId } });
    await prisma.albumPicture.deleteMany({ where: { collectionId } });
    await prisma.conversationAttachment.deleteMany({ where: { collectionId } });
    await prisma.saleAttachment.deleteMany({ where: { collectionId } });
    await prisma.feedbackAttachment.deleteMany({ where: { feedbackReportId: reportId } });
  }

  /** One row of each kind with its files on disk, and a scan whose files were swept. */
  async function seedEveryKind(): Promise<Seeded[]> {
    const all: Seeded[] = [];
    const at = `${collectionId}/${round}`;
    const file = (key: string, mime: string, size: number) => ({ key, mime, bytes: Buffer.alloc(size, all.length + 1) });
    const sized = { width: 10, height: 10 };
    const add = async (model: string, files: Seeded["files"], create: (sizeBytes: number) => Promise<{ id: string }>) => {
      for (const f of files) await disk.put(f.key, f.bytes);
      all.push({ model, files, id: (await create(files[0]!.bytes.byteLength)).id });
    };
    const base = { storageBackend: "filesystem" };

    await add("Photo", [file(`${at}/p/full.jpg`, "image/jpeg", 900), file(`${at}/p/thumb.jpg`, "image/jpeg", 90)], (sizeBytes) =>
      prisma.photo.create({ data: { ...base, ...sized, purchaseId, storageKey: `${at}/p`, mime: "image/jpeg", sizeBytes } })
    );
    const sheet = { ...base, ...sized, collectionId, purchaseId, mime: "image/png", viewWidth: 5, viewHeight: 5 };
    await add("ScanSheet", [file(`${at}/s/original.png`, "image/png", 200_000), file(`${at}/s/view.png`, "image/png", 800), file(`${at}/s/pieces/0.jpg`, "image/jpeg", 600)], (sizeBytes) =>
      prisma.scanSheet.create({ data: { ...sheet, batchNo: round * 2, side: "front", storageKey: `${at}/s`, sizeBytes, piecesBytes: 600, piecesOrientation: 1 } })
    );
    await add("AlbumOrnament", [file(`${at}/o/original.svg`, "image/svg+xml", 300)], (sizeBytes) =>
      prisma.albumOrnament.create({ data: { ...base, collectionId, name: "O", storageKey: `${at}/o/original.svg`, sizeBytes, drawing: {} } })
    );
    await add("AlbumPicture", [file(`${at}/a/original.svg`, "image/svg+xml", 400), file(`${at}/a/raster.png`, "image/png", 700)], (sizeBytes) =>
      prisma.albumPicture.create({
        data: { ...base, collectionId, name: "A", storageKey: `${at}/a/original.svg`, rasterKey: `${at}/a/raster.png`, contentType: "image/svg+xml", sizeBytes },
      })
    );
    const attached = (kind: string) => ({ ...base, fileName: "f.jpg", contentType: "image/jpeg", storageKey: `${at}/${kind}/original.jpg`, thumbKey: `${at}/${kind}/thumb.webp` });
    const pair = (kind: string) => [file(`${at}/${kind}/original.jpg`, "image/jpeg", 500), file(`${at}/${kind}/thumb.webp`, "image/webp", 50)];
    await add("ConversationAttachment", pair("c"), (sizeBytes) =>
      prisma.conversationAttachment.create({ data: { ...attached("c"), collectionId, entryId, sizeBytes } })
    );
    await add("SaleAttachment", pair("sale"), (sizeBytes) =>
      prisma.saleAttachment.create({ data: { ...attached("sale"), collectionId, saleId, sizeBytes } })
    );
    await add("FeedbackAttachment", pair("f"), (sizeBytes) =>
      prisma.feedbackAttachment.create({ data: { ...attached("f"), feedbackReportId: reportId, sizeBytes } })
    );
    purgedId = (
      await prisma.scanSheet.create({
        data: { ...sheet, batchNo: round * 2 + 1, side: "front", storageKey: `${at}/purged`, sizeBytes: 0, purgedAt: new Date() },
      })
    ).id;
    return all;
  }

  /** The command's work, on this file's rows and no others: the database is shared. */
  function options(extra: MoveOptions = {}): MoveOptions {
    const only: Record<string, string[]> = {};
    for (const row of seeded) (only[row.model] ??= []).push(row.id);
    only.ScanSheet!.push(purgedId);
    return { only, storageFor: (backend) => (backend === "gcs" ? bucket : disk), ...extra };
  }

  async function backendOf(row: { model: string; id: string }): Promise<string> {
    const name = row.model[0]!.toLowerCase() + row.model.slice(1);
    const rows = prisma as unknown as Record<string, { findUniqueOrThrow(a: object): Promise<{ storageBackend: string }> }>;
    return (await rows[name]!.findUniqueOrThrow({ where: { id: row.id } })).storageBackend;
  }

  const total = (kinds: { moved: number }[]) => kinds.reduce((sum, kind) => sum + kind.moved, 0);
  const problemsIn = async () => (await checkStoredFiles(options())).flatMap((kind) => kind.problems);

  /** Every row's files are wherever its row says, byte for byte. */
  async function assertNothingLost(): Promise<void> {
    for (const row of seeded) {
      const backend = await backendOf(row);
      for (const file of row.files) {
        const bytes = backend === "gcs" ? bucket.objects.get(file.key)?.bytes : await readFile(onDisk(file.key));
        assert.ok(bytes?.equals(file.bytes), `${row.model} ${file.key} on ${backend}`);
      }
    }
  }

  it("covers every kind there is", () => {
    assert.deepEqual(seeded.map((row) => row.model).sort(), STORED_KINDS.map((kind) => kind.model).sort());
  });

  it("moves each kind with all its files and keeps the ones on disk", async () => {
    const kinds = await moveStoredFiles(options());
    for (const kind of kinds) assert.deepEqual([kind.moved, kind.failed, kind.left], [1, 0, 0], kind.model);
    for (const row of seeded) {
      assert.equal(await backendOf(row), "gcs", row.model);
      for (const file of row.files) {
        assert.equal(bucket.objects.get(file.key)?.mime, file.mime, file.key);
        assert.ok(existsSync(onDisk(file.key)), file.key);
      }
    }
    await assertNothingLost();
    assert.equal(await backendOf({ model: "ScanSheet", id: purgedId }), "filesystem", "a swept scan has nothing to move");
    assert.deepEqual(await problemsIn(), []);
  });

  it("does nothing the second time", async () => {
    await moveStoredFiles(options());
    const puts = bucket.puts;
    assert.equal(total(await moveStoredFiles(options({ deleteSource: true }))), 0);
    assert.equal(bucket.puts, puts);
  });

  it("changes nothing in a dry run, and says what would move", async () => {
    const lines: string[] = [];
    const kinds = await moveStoredFiles(options({ dryRun: true, deleteSource: true, log: (line) => lines.push(line) }));
    assert.equal(kinds.reduce((sum, kind) => sum + kind.left, 0), seeded.length);
    assert.equal(total(kinds), 0);
    assert.equal(bucket.puts, 0);
    for (const row of seeded) {
      assert.equal(await backendOf(row), "filesystem");
      assert.ok(lines.some((line) => line.includes(row.id)));
    }
    await assertNothingLost();
  });

  it("deletes a file from disk only once its row points at a checked copy", async () => {
    // Asked at every write to the bucket: nothing of the row being copied has gone from disk yet.
    bucket.beforePut = (key) => {
      const row = seeded.find((r) => r.files.some((file) => file.key === key))!;
      for (const file of row.files) assert.ok(existsSync(onDisk(file.key)), `${file.key} went early`);
    };
    assert.equal(total(await moveStoredFiles(options({ deleteSource: true }))), seeded.length);
    for (const file of seeded.flatMap((row) => row.files)) assert.equal(existsSync(onDisk(file.key)), false, file.key);
    await assertNothingLost();
    assert.deepEqual(await problemsIn(), []);
  });

  it("keeps the row and the disk when a copy comes out short", async () => {
    bucket.keep = (bytes) => bytes.subarray(0, bytes.byteLength - 1);
    const kinds = await moveStoredFiles(options({ deleteSource: true }));
    for (const kind of kinds) assert.deepEqual([kind.moved, kind.failed, kind.left], [0, 1, 1], kind.model);
    for (const row of seeded) assert.equal(await backendOf(row), "filesystem", row.model);
    await assertNothingLost();
  });

  it("resumes after an interruption, wherever it fell", async () => {
    // Every point at which the bucket can stop answering, the middle of a row included.
    const writes = seeded.flatMap((row) => row.files).length;
    for (let stopAt = 0; stopAt < writes; stopAt += 1) {
      let left = stopAt;
      bucket.beforePut = () => {
        if (left-- <= 0) throw new Error("connection lost");
      };
      await moveStoredFiles(options({ deleteSource: true }));
      await assertNothingLost();
    }
    bucket.beforePut = () => {};
    await moveStoredFiles(options({ deleteSource: true }));
    for (const row of seeded) assert.equal(await backendOf(row), "gcs", row.model);
    await assertNothingLost();
    assert.deepEqual(await problemsIn(), []);
  });

  it("leaves a row the app changed while it was being copied, and drops the copies", async () => {
    const photo = seeded.find((row) => row.model === "Photo")!;
    const replaced = `${collectionId}/${round}/replaced`;
    bucket.beforePut = async (key) => {
      if (key !== photo.files[1]!.key) return;
      await disk.put(`${replaced}/full.jpg`, Buffer.alloc(10));
      await disk.put(`${replaced}/thumb.jpg`, Buffer.alloc(5));
      await prisma.photo.update({ where: { id: photo.id }, data: { storageKey: replaced, sizeBytes: 10 } });
    };
    const kinds = await moveStoredFiles(options({ deleteSource: true }));
    const photos = kinds.find((kind) => kind.model === "Photo")!;
    assert.deepEqual([photos.moved, photos.changed, photos.left], [0, 1, 1]);
    assert.equal(await backendOf(photo), "filesystem");
    for (const file of photo.files) assert.equal(bucket.objects.has(file.key), false, "no copy nobody names");
    assert.deepEqual(await problemsIn(), []);
  });

  it("two runs at once do not take each other's copies", async () => {
    await Promise.all([moveStoredFiles(options()), moveStoredFiles(options())]);
    for (const row of seeded) assert.equal(await backendOf(row), "gcs", row.model);
    await assertNothingLost();
  });

  it("the check finds a missing and a cut-off file of every kind, on either backend, and changes nothing", async () => {
    for (const where of ["filesystem", "gcs"]) {
      if (where === "gcs") await moveStoredFiles(options());
      for (const row of seeded) {
        const [main, second] = row.files;
        const put = async (key: string, bytes: Buffer | null) => {
          if (where === "gcs") {
            if (bytes) bucket.objects.set(key, { bytes, mime: "x/y" });
            else bucket.objects.delete(key);
          } else if (bytes) await writeFile(onDisk(key), bytes);
          else await rm(onDisk(key));
        };
        await put(main!.key, main!.bytes.subarray(0, 100));
        assert.deepEqual(
          (await problemsIn()).map((p) => [p.what, p.id, p.key, p.backend]),
          [["size", row.id, main!.key, where]]
        );
        await put(main!.key, null);
        assert.deepEqual((await problemsIn()).map((p) => [p.what, p.key]), [["missing", main!.key]]);
        await put(main!.key, main!.bytes);
        if (second) {
          await put(second.key, null);
          assert.deepEqual((await problemsIn()).map((p) => [p.what, p.key]), [["missing", second.key]]);
          await put(second.key, Buffer.alloc(0));
          assert.deepEqual((await problemsIn()).map((p) => [p.what, p.key]), [["size", second.key]]);
          await put(second.key, second.bytes);
        }
      }
      const puts = bucket.puts;
      const kinds = await checkStoredFiles(options());
      assert.ok(kinds.every((kind) => kind.rows === 1 && kind.problems.length === 0));
      assert.equal(kinds.reduce((sum, kind) => sum + (kind.rowsOn.filesystem ?? 0), 0), where === "gcs" ? 0 : seeded.length);
      assert.equal(bucket.puts, puts);
      for (const row of seeded) assert.equal(await backendOf(row), where);
      await assertNothingLost();
    }
  });

  it("does not call a file missing when the bucket could not be asked", async () => {
    await moveStoredFiles(options());
    bucket.stat = async () => {
      throw Object.assign(new Error("denied"), { code: 403 });
    };
    assert.ok((await problemsIn()).every((problem) => problem.what === "unchecked"));
    assert.ok((await problemsIn()).length > 0);
  });

  describe("between two remote backends (#3581)", () => {
    const there: Direction = { from: "gcs", to: "s3" };
    const back: Direction = { from: "s3", to: "gcs" };
    let other: Bucket;

    beforeEach(async () => {
      await moveStoredFiles(options());
      other = new Bucket("s3");
      bucket.puts = 0;
      bucket.deletes = 0;
    });

    const remote = (direction: Direction, extra: MoveOptions = {}): MoveOptions =>
      options({ direction, storageFor: (backend) => ({ gcs: bucket, s3: other })[backend] ?? disk, ...extra });
    const sum = (kinds: KindMoved[], what: "filesSent" | "filesThere" | "copied" | "failed") =>
      kinds.reduce((total, kind) => total + kind[what], 0);
    const files = () => seeded.flatMap((row) => row.files);
    const allOn = async (backend: string) => {
      for (const row of seeded) assert.equal(await backendOf(row), backend, row.model);
    };
    const check = async (compare: Direction) => checkStoredFiles({ ...remote(compare), compare });
    const found = (kinds: KindChecked[]) => kinds.flatMap((kind) => kind.problems).map((p) => [p.what, p.key, p.backend]);

    it("moves each kind there and back, and sends nothing that is still where it goes", async () => {
      const kinds = await moveStoredFiles(remote(there));
      for (const kind of kinds) assert.deepEqual([kind.moved, kind.failed, kind.left], [1, 0, 0], kind.model);
      assert.equal(sum(kinds, "filesSent"), files().length);
      await allOn("s3");
      for (const file of files()) {
        assert.ok(other.objects.get(file.key)!.bytes.equals(file.bytes), file.key);
        assert.equal(other.objects.get(file.key)!.mime, file.mime);
      }
      const again = await moveStoredFiles(remote(back));
      assert.deepEqual([total(again), sum(again, "filesSent"), sum(again, "filesThere")], [seeded.length, 0, files().length]);
      await allOn("gcs");
      await assertNothingLost();
    });

    it("needs no right to write or delete at the source", async () => {
      bucket.beforePut = () => {
        throw new Error("denied");
      };
      bucket.delete = async () => {
        throw new Error("denied");
      };
      assert.equal(sum(await moveStoredFiles(remote(there)), "failed"), 0);
      await allOn("s3");
    });

    it("copies beforehand without touching a row, and the move then sends only what is new", async () => {
      const copied = await moveStoredFiles(remote(there, { copyOnly: true }));
      assert.deepEqual([sum(copied, "copied"), total(copied), sum(copied, "failed")], [seeded.length, 0, 0]);
      await allOn("gcs");
      const at = `${collectionId}/${round}/new`;
      for (const name of ["full", "thumb"]) await bucket.put(`${at}/${name}.jpg`, Buffer.from(name), "image/jpeg");
      const { id } = await prisma.photo.create({
        data: { storageBackend: "gcs", purchaseId, storageKey: at, mime: "image/jpeg", sizeBytes: 4, width: 1, height: 1 },
      });
      const only = { ...remote(there).only, Photo: [seeded.find((row) => row.model === "Photo")!.id, id] };
      const moved = await moveStoredFiles(remote(there, { only }));
      assert.deepEqual([total(moved), sum(moved, "filesSent"), sum(moved, "filesThere")], [seeded.length + 1, 2, files().length]);
      await allOn("s3");
    });

    it("drops the copies of a row deleted while they were made, though no row is to be moved", async () => {
      const photo = seeded.find((row) => row.model === "Photo")!;
      other.beforePut = async (key) => {
        if (key === photo.files[1]!.key) await prisma.photo.delete({ where: { id: photo.id } });
      };
      const kinds = await moveStoredFiles(remote(there, { copyOnly: true }));
      assert.equal(kinds.find((kind) => kind.model === "Photo")!.changed, 1);
      for (const file of photo.files) assert.equal(other.objects.has(file.key), false, file.key);
    });

    it("refuses a file damaged on the way, though it is as long as it was", async () => {
      other.keep = (bytes) => Buffer.concat([Buffer.from([bytes[0]! ^ 1]), bytes.subarray(1)]);
      for (const tag of [md5, () => null]) {
        other.tag = tag;
        const kinds = await moveStoredFiles(remote(there, { deleteSource: true }));
        assert.deepEqual([total(kinds), sum(kinds, "failed")], [0, seeded.length]);
        await allOn("gcs");
        await assertNothingLost();
      }
      assert.equal(bucket.deletes, 0);
      other.keep = (bytes) => bytes;
      assert.equal(sum(await moveStoredFiles(remote(there)), "filesSent"), files().length, "each is sent again");
    });

    it("sends a file once more when a single copy goes wrong", async () => {
      const spoilt = new Set<string>();
      other.beforePut = (key) => {
        if (spoilt.size < files().length && !spoilt.has(key)) {
          spoilt.add(key);
          throw new Error("connection lost");
        }
      };
      assert.equal(sum(await moveStoredFiles(remote(there)), "failed"), 0);
      await allOn("s3");
    });

    it("reads the bytes where a store does not say their MD5, or says something else", async () => {
      for (const tag of [() => null, () => "0".repeat(32)]) {
        bucket.tag = tag;
        other.tag = tag;
        assert.equal(sum(await moveStoredFiles(remote(there)), "failed"), 0);
        await allOn("s3");
        assert.deepEqual(found(await check(there)), []);
        assert.equal(sum(await moveStoredFiles(remote(back)), "filesSent"), 0);
        await allOn("gcs");
      }
    });

    it("resumes after an interruption in the middle of a row", async () => {
      let left = 3;
      other.beforePut = () => {
        if (left-- <= 0) throw new Error("connection lost");
      };
      assert.ok(sum(await moveStoredFiles(remote(there, { deleteSource: true })), "failed") > 0);
      other.beforePut = () => {};
      other.puts = 0;
      await moveStoredFiles(remote(there, { deleteSource: true }));
      assert.equal(other.puts, files().length - 3, "what had arrived is not sent again");
      await allOn("s3");
      for (const file of files()) assert.ok(other.objects.get(file.key)!.bytes.equals(file.bytes), file.key);
    });

    it("compares the content of the copies, before the rows are moved and after", async () => {
      const [first, second] = files();
      assert.equal(found(await check(there)).length, files().length, "nothing is copied yet");
      await moveStoredFiles(remote(there, { copyOnly: true }));
      for (const moved of [false, true]) {
        if (moved) await moveStoredFiles(remote(there));
        const whole = await check(there);
        assert.deepEqual(found(whole), []);
        assert.equal(whole.reduce((n, kind) => n + kind.compared, 0), files().length);
        const kept = other.objects.get(first!.key)!;
        other.objects.set(first!.key, { ...kept, bytes: Buffer.alloc(kept.bytes.byteLength, 99) });
        assert.deepEqual(found(await check(there)), [["content", first!.key, "s3"]]);
        other.objects.set(first!.key, kept);
      }
      bucket.objects.delete(second!.key);
      const later = await check(there);
      assert.deepEqual([found(later), later.reduce((n, kind) => n + kind.noOriginal, 0)], [[], 1]);
    });
  });
});
