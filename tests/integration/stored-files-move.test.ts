import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { STORED_KINDS } from "../../scripts/stored-files/kinds";
import { checkStoredFiles, moveStoredFiles, type MoveOptions } from "../../scripts/stored-files/mover";
import { prisma } from "../../src/lib/db";
import { FilesystemStorage } from "../../src/lib/storage/filesystem";
import type { ResolveResult, Storage, StorageInput, StorageObject } from "../../src/lib/storage/types";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-stored-files-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

/** The bucket's double. An absent object is refused the way the client library refuses it. */
class Bucket implements Storage {
  readonly backend = "gcs" as const;
  readonly objects = new Map<string, { bytes: Buffer; mime: string }>();
  puts = 0;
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
  async get(key: string, mime: string): Promise<StorageObject> {
    const held = this.objects.get(key);
    if (!held) throw Object.assign(new Error(`No such object: ${key}`), { code: 404 });
    return { stream: Readable.from(held.bytes), sizeBytes: held.bytes.byteLength, mime };
  }
  async delete(key: string): Promise<void> {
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
    await add("ScanSheet", [file(`${at}/s/original.png`, "image/png", 200_000), file(`${at}/s/view.png`, "image/png", 800)], (sizeBytes) =>
      prisma.scanSheet.create({ data: { ...sheet, batchNo: round * 2, side: "front", storageKey: `${at}/s`, sizeBytes } })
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
      assert.equal(kinds.reduce((sum, kind) => sum + kind.onDisk, 0), where === "gcs" ? 0 : seeded.length);
      assert.equal(bucket.puts, puts);
      for (const row of seeded) assert.equal(await backendOf(row), where);
      await assertNothingLost();
    }
  });

  it("does not call a file missing when the bucket could not be asked", async () => {
    await moveStoredFiles(options());
    bucket.get = async () => {
      throw Object.assign(new Error("denied"), { code: 403 });
    };
    assert.ok((await problemsIn()).every((problem) => problem.what === "unchecked"));
    assert.ok((await problemsIn()).length > 0);
  });
});
