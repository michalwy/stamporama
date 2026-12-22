import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createReadStream, mkdtempSync } from "node:fs";
import { mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  CachingStorage,
  cacheRoot,
  clearStorageCacheForCollection,
  storageCacheUsage,
  sweepStorageCache,
  withCache,
} from "../../src/lib/storage/cache";
import { CacheDirectory } from "../../src/lib/storage/cache-directory";
import { FilesystemStorage } from "../../src/lib/storage/filesystem";
import type {
  ResolveResult,
  Storage,
  StorageInput,
  StorageObject,
} from "../../src/lib/storage/types";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-storage-cache-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// The size-bounded local cache in front of a remote backend (#591). Its arithmetic is unit-tested;
// what needs a real disk is the contract the issue is written against:
//
//   - with a remote backend, detection reads a scan the app has just written **without fetching it
//     back**, and regenerating an offer's collages twice fetches its sources **once**;
//   - the filesystem backend stores **nothing twice**;
//   - disk is bounded by the **cap**, not by how much was written in an hour;
//   - a read that delivers bytes to a client populates nothing;
//   - the directory is the index (#3456): a file that has gone is a miss and never an error.

/** A stand-in for a remote backend that counts what it is asked for. Every `get` it records is a
 * fetch the cache failed to save, which is the whole measurement here. */
class CountingStorage implements Storage {
  readonly backend = "gcs" as const;
  readonly objects = new Map<string, { bytes: Buffer; mime: string }>();
  gets = 0;
  puts = 0;
  copies = 0;

  async put(key: string, input: StorageInput, mime: string): Promise<void> {
    this.puts += 1;
    const bytes = Buffer.isBuffer(input) ? input : await collect(input);
    this.objects.set(key, { bytes, mime });
  }

  async stat(key: string): Promise<{ sizeBytes: number; md5: null }> {
    const held = this.objects.get(key);
    if (!held) throw new Error(`No such object: ${key}`);
    return { sizeBytes: held.bytes.byteLength, md5: null };
  }

  async get(key: string, mime: string): Promise<StorageObject> {
    this.gets += 1;
    const held = this.objects.get(key);
    if (!held) throw new Error(`No such object: ${key}`);
    return { stream: Readable.from(held.bytes), sizeBytes: held.bytes.byteLength, mime };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const held = this.objects.get(fromKey);
    if (held) {
      this.objects.set(toKey, held);
      this.objects.delete(fromKey);
    }
  }

  /** Counted apart from `gets` and `puts` on purpose: a server-side copy is the backend moving
   * bytes inside itself, and the whole claim of #1134 is that it costs neither of the other two. */
  async copy(fromKey: string, toKey: string): Promise<void> {
    this.copies += 1;
    const held = this.objects.get(fromKey);
    if (!held) throw new Error(`No such object: ${fromKey}`);
    this.objects.set(toKey, { ...held });
  }

  async usage(prefix: string): Promise<{ bytes: number; objects: number }> {
    let bytes = 0;
    let objects = 0;
    for (const [key, held] of this.objects) {
      if (!key.startsWith(`${prefix}/`)) continue;
      bytes += held.bytes.byteLength;
      objects += 1;
    }
    return { bytes, objects };
  }

  async deletePrefix(prefix: string): Promise<void> {
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(`${prefix}/`)) this.objects.delete(key);
    }
  }

  async resolveUrl(key: string): Promise<ResolveResult> {
    return { kind: "redirect", url: `https://example.invalid/${key}` };
  }

  describe(): string {
    return "counting (test)";
  }

  async healthCheck(): Promise<void> {}
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function readAll(object: StorageObject): Promise<Buffer> {
  return collect(object.stream);
}

/** Every file currently held in the cache directory. */
async function cachedFiles(dir = cacheRoot()): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => null);
  if (!entries) return [];
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await cachedFiles(full)));
    else found.push(full);
  }
  return found;
}

/** The keys of the copies held, read off the directory. */
async function cachedKeys(): Promise<string[]> {
  const root = path.join(cacheRoot(), "gcs");
  return (await cachedFiles()).map((file) => path.relative(root, file)).sort();
}

const COLLECTION = "col-one";
const OTHER = "col-two";
const MIME = "image/jpeg";
const MB = 1024 * 1024;

/** A stand-in for a card scan: large enough that the cap is a real constraint in the test. */
function blob(size: number, fill = 7): Buffer {
  return Buffer.alloc(size, fill);
}

describe("local storage cache (#591)", () => {
  before(() => {
    process.env.STAMPORAMA_STORAGE_CACHE_MAX_MB = "8";
  });

  beforeEach(async () => {
    await rm(cacheRoot(), { recursive: true, force: true });
    process.env.STAMPORAMA_STORAGE_CACHE_MAX_MB = "8";
  });

  after(async () => {
    delete process.env.STAMPORAMA_STORAGE_CACHE_MAX_MB;
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("detection reads the scan the app just wrote without fetching it back", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/sheets/sheet-1/original.jpg`;
    const bytes = blob(64 * 1024, 3);

    // The sheet's own write path: a stream, because nothing may hold a 200 MB card whole (#590).
    await storage.put(key, Readable.from(bytes), MIME, "work");
    assert.equal(remote.puts, 1);

    const read = await storage.get(key, MIME, "work");
    assert.deepEqual(await readAll(read), bytes);
    assert.equal(remote.gets, 0, "the detection read must not go back to the backend");
  });

  it("regenerating an offer's collages twice fetches its sources once", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/photo-1/full.jpg`;
    const bytes = blob(32 * 1024, 5);
    // Written by the copy-photo path as `delivery`, so the cache holds nothing yet.
    await storage.put(key, bytes, MIME, "delivery");

    const first = await storage.get(key, MIME, "work");
    assert.deepEqual(await readAll(first), bytes);
    const second = await storage.get(key, MIME, "work");
    assert.deepEqual(await readAll(second), bytes);

    assert.equal(remote.gets, 1, "the second regeneration must be served locally");
  });

  it("a delivery read populates nothing, whatever the object is", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/photo-2/thumb.jpg`;
    await storage.put(key, blob(4096), MIME, "delivery");

    await readAll(await storage.get(key, MIME, "delivery"));
    await readAll(await storage.get(key, MIME, "delivery"));

    assert.equal(remote.gets, 2);
    assert.equal((await storageCacheUsage()).entries, 0);
    assert.deepEqual(await cachedFiles(), []);
  });

  it("a copy keeps the source's cached entry and drops the destination's (#1134)", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const from = `${COLLECTION}/photo-copy-src/full.jpg`;
    const to = `${COLLECTION}/photo-copy-dst/full.jpg`;
    const bytes = blob(16 * 1024, 9);

    // The source is warm because something did real work over it.
    await storage.put(from, bytes, MIME, "work");
    assert.equal((await storageCacheUsage()).entries, 1);
    // And the destination key is stale from an earlier life, which a copy must not let survive.
    await storage.put(to, blob(16 * 1024, 1), MIME, "work");
    assert.equal((await storageCacheUsage()).entries, 2);

    await storage.copy(from, to);

    assert.deepEqual(
      await cachedKeys(),
      [from],
      "the source survives — unlike a move, the object it copies is still there"
    );
    assert.deepEqual(await cachedFiles(), [
      path.join(cacheRoot(), "gcs", from),
    ]);

    // The source is still served locally: a copy must not cost the warm object a fetch.
    assert.deepEqual(await readAll(await storage.get(from, MIME, "work")), bytes);
    assert.equal(remote.gets, 0);

    // The destination is a miss and comes back with the copied bytes, not the stale ones.
    assert.deepEqual(await readAll(await storage.get(to, MIME, "work")), bytes);
    assert.equal(remote.gets, 1);
  });

  it("resolveUrl never populates — the bytes bypass the app entirely", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/photo-3/full.jpg`;
    await storage.put(key, blob(4096), MIME, "delivery");

    const resolved = await storage.resolveUrl(key, MIME);
    assert.equal(resolved.kind, "redirect");
    assert.equal((await storageCacheUsage()).entries, 0);
  });

  it("stores nothing twice on the filesystem backend", async () => {
    // `withCache` hands the binding straight back: those bytes are already local, and a copy would
    // double the storage figure the collector reads in Settings.
    const filesystem: Storage = new FilesystemStorage();
    assert.equal(withCache(filesystem), filesystem);

    const key = `${COLLECTION}/photo-4/full.jpg`;
    await filesystem.put(key, blob(2048), MIME, "work");
    await readAll(await filesystem.get(key, MIME, "work"));

    assert.equal((await storageCacheUsage()).entries, 0);
    assert.deepEqual(await cachedFiles(), []);
  });

  it("bounds disk by the cap, not by how much was written", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);

    // Twelve 1 MB objects against an 8 MB cap — the shape of a working session that writes far more
    // than the cache may hold. Written one at a time so their `lastUsedAt` order is the write order.
    for (let i = 0; i < 12; i += 1) {
      await storage.put(`${COLLECTION}/big-${i}/full.jpg`, blob(MB, i), MIME, "work");
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await sweepStorageCache();

    const usage = await storageCacheUsage();
    assert.ok(
      usage.bytes <= usage.maxBytes,
      `held ${usage.bytes} B against a ${usage.maxBytes} B cap`
    );
    // And what survived is the most recently used, which is what least-recently-used means.
    const keys = await cachedKeys();
    assert.ok(keys.includes(`${COLLECTION}/big-11/full.jpg`));
    assert.ok(!keys.includes(`${COLLECTION}/big-0/full.jpg`));

    // And the figure Settings shows is what the disk holds.
    const files = await cachedFiles();
    assert.equal(files.length, usage.entries);
  });

  it("bounds disk when the populates overlap, not only when they are one at a time", async () => {
    // A collage run populates several sources at once, and that is where the cap used to slip: an
    // eviction pass takes its total at the start, so a populate arriving mid-pass was answered by a
    // pass that could not see the object it had just added. The bound is over the cache once every
    // populate has returned and a sweep has run — no window, whatever the order.
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        storage.put(`${COLLECTION}/burst-${i}/full.jpg`, blob(MB, i), MIME, "work")
      )
    );
    await sweepStorageCache();

    const usage = await storageCacheUsage();
    assert.ok(
      usage.bytes <= usage.maxBytes,
      `held ${usage.bytes} B against a ${usage.maxBytes} B cap`
    );
  });

  it("keeps the object that was used most recently, not the one written most recently", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const oldest = `${COLLECTION}/lru-0/full.jpg`;
    for (let i = 0; i < 6; i += 1) {
      await storage.put(`${COLLECTION}/lru-${i}/full.jpg`, blob(MB, i), MIME, "work");
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    // Touch the oldest, then write past the cap — by enough for a pass to run, and not by so much
    // that everything written before the touch would have gone anyway.
    await readAll(await storage.get(oldest, MIME, "work"));
    for (let i = 6; i < 10; i += 1) {
      await storage.put(`${COLLECTION}/lru-${i}/full.jpg`, blob(MB, i), MIME, "work");
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await sweepStorageCache();

    const held = await cachedKeys();
    assert.ok(
      held.includes(oldest),
      "the touched object must outlive the ones written before the touch"
    );
    assert.ok(!held.includes(`${COLLECTION}/lru-1/full.jpg`));
  });

  it("treats a file that has gone as a miss, not an error", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/drift-1/full.jpg`;
    const bytes = blob(8192, 9);
    await storage.put(key, bytes, MIME, "work");

    // The volume was restored, or someone tidied up.
    for (const file of await cachedFiles()) await rm(file, { force: true });

    const read = await storage.get(key, MIME, "work");
    assert.deepEqual(await readAll(read), bytes);
    assert.equal(remote.gets, 1, "a copy that has gone is a miss, and the object is fetched");
  });

  it("adopts a file an earlier version left, and collects one a dead writer left half done", async () => {
    // Until #3456 a file no row claimed was garbage. The directory is the index now, so the file is
    // a copy like any other; garbage is what a writer that died had not finished.
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    await storage.put(`${COLLECTION}/kept/full.jpg`, blob(4096), MIME, "work");

    const adopted = path.join(cacheRoot(), "gcs", COLLECTION, "adopted", "full.jpg");
    await mkdir(path.dirname(adopted), { recursive: true });
    await writeFile(adopted, blob(2048));
    const abandoned = path.join(cacheRoot(), ".partial", "abandoned");
    await writeFile(abandoned, blob(2048));
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(abandoned, old, old);
    const inHand = path.join(cacheRoot(), ".partial", "in-hand");
    await writeFile(inHand, blob(2048));

    const swept = await sweepStorageCache();
    assert.deepEqual(swept, { files: 1, bytes: 2048 });
    assert.equal(await stat(abandoned).catch(() => null), null);
    assert.ok(await stat(inHand), "a copy being written now is somebody's");
    assert.ok(await stat(adopted));
    // The figure counts copies, not what is being written.
    assert.equal((await storageCacheUsage()).entries, 2);
  });

  it("deletes through, so a cached copy cannot outlive its object", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/swept/original.jpg`;
    await storage.put(key, blob(4096), MIME, "work");
    assert.deepEqual(await cachedKeys(), [key]);

    // What a retention sweep does (#578).
    await storage.delete(key);

    assert.deepEqual(await cachedFiles(), []);
  });

  it("clears one collection's entries and leaves the rest alone", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    await storage.put(`${COLLECTION}/a/full.jpg`, blob(4096), MIME, "work");
    await storage.put(`${COLLECTION}/b/full.jpg`, blob(4096), MIME, "work");
    await storage.put(`${OTHER}/c/full.jpg`, blob(4096), MIME, "work");

    const cleared = await clearStorageCacheForCollection(COLLECTION);
    assert.equal(cleared.files, 2);

    assert.deepEqual(await cachedKeys(), [`${OTHER}/c/full.jpg`]);
  });

  it("holds nothing at all when the operator has switched it off", async () => {
    process.env.STAMPORAMA_STORAGE_CACHE_MAX_MB = "off";
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/disabled/original.jpg`;
    const bytes = blob(4096, 1);

    await storage.put(key, Readable.from(bytes), MIME, "work");
    assert.deepEqual(await readAll(await storage.get(key, MIME, "work")), bytes);

    assert.equal(remote.gets, 1, "with no cache, a work read is a fetch");
    assert.equal((await storageCacheUsage()).entries, 0);
    assert.deepEqual(await cachedFiles(), []);
  });

  it("gives the disk back when the cache is switched off after having been on", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    await storage.put(`${COLLECTION}/leftover/full.jpg`, blob(4096), MIME, "work");
    assert.equal((await cachedFiles()).length, 1);

    process.env.STAMPORAMA_STORAGE_CACHE_MAX_MB = "0";
    await sweepStorageCache();

    assert.equal((await storageCacheUsage()).entries, 0);
    assert.deepEqual(await cachedFiles(), []);
  });

  it("does not let a failed remote write leave a local copy behind", async () => {
    const remote = new CountingStorage();
    const failing: Storage = {
      ...remote,
      backend: "gcs",
      put: async () => {
        throw new Error("bucket unreachable");
      },
      stat: (key: string) => remote.stat(key),
      get: (key: string, mime: string) => remote.get(key, mime),
      delete: (key: string) => remote.delete(key),
      move: (from: string, to: string) => remote.move(from, to),
      copy: (from: string, to: string) => remote.copy(from, to),
      usage: (prefix: string) => remote.usage(prefix),
      deletePrefix: (prefix: string) => remote.deletePrefix(prefix),
      resolveUrl: (key: string) => remote.resolveUrl(key),
      describe: () => remote.describe(),
      healthCheck: () => remote.healthCheck(),
    };
    const storage = new CachingStorage(failing);

    await assert.rejects(
      storage.put(`${COLLECTION}/failed/original.jpg`, Readable.from(blob(4096)), MIME, "work"),
      /bucket unreachable/
    );
    // A copy of an object that is not there would be a lie the next reader believes.
    assert.equal((await storageCacheUsage()).entries, 0);
    assert.deepEqual(await cachedFiles(), []);
  });

  it("serves a cached copy from a real file, not from memory", async () => {
    // Not an implementation detail: the point of the cache is that a 200 MB card is never resident,
    // so a hit has to be a stream off the disk.
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/streamed/original.jpg`;
    const bytes = blob(128 * 1024, 4);
    await storage.put(key, Readable.from(bytes), MIME, "work");

    const files = await cachedFiles();
    assert.equal(files.length, 1);
    assert.deepEqual(await collect(createReadStream(files[0]!)), bytes);

    const hit = await storage.get(key, MIME, "work");
    assert.equal(hit.sizeBytes, bytes.byteLength);
    assert.deepEqual(await readAll(hit), bytes);
  });

  /** A copy as an earlier process left it: in place, and not used since this one began. */
  async function leftBehind(key: string, bytes: Buffer): Promise<void> {
    const file = path.join(cacheRoot(), "gcs", key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    const before = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await utimes(file, before, before);
  }

  it("serves a copy an earlier process left, reading none of the original's bytes (#3456)", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/before-update/original.jpg`;
    const bytes = blob(32 * 1024, 6);
    await remote.put(key, bytes, MIME);
    await leftBehind(key, bytes);

    let opened: Readable | null = null;
    const get = remote.get.bind(remote);
    remote.get = async (k, mime) => {
      const object = await get(k, mime);
      opened = object.stream;
      return object;
    };
    assert.deepEqual(await readAll(await storage.get(key, MIME, "work")), bytes);
    assert.ok(opened);
    assert.equal((opened as Readable).readableDidRead, false, "only the size is asked for");
    assert.equal((opened as Readable).destroyed, true);

    // Once is enough: from here on it is a copy like any other.
    assert.deepEqual(await readAll(await storage.get(key, MIME, "work")), bytes);
    assert.equal(remote.gets, 1);
  });

  it("fetches an object whose copy was left cut short (#3456)", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/cut-short/original.jpg`;
    const bytes = blob(32 * 1024, 6);
    await remote.put(key, bytes, MIME);
    await leftBehind(key, bytes.subarray(0, 1000));

    assert.deepEqual(await readAll(await storage.get(key, MIME, "work")), bytes);
    assert.equal((await storageCacheUsage()).bytes, bytes.byteLength, "and the whole one is held");
  });

  it("never serves half of a copy another read is still fetching (#3456)", async () => {
    const remote = new CountingStorage();
    const storage = new CachingStorage(remote);
    const key = `${COLLECTION}/slow/original.jpg`;
    const bytes = blob(64 * 1024, 2);
    await remote.put(key, bytes, MIME);
    const slow = async (): Promise<StorageObject> => ({
      stream: Readable.from(
        (async function* () {
          yield bytes.subarray(0, 1000);
          await new Promise((resolve) => setTimeout(resolve, 50));
          yield bytes.subarray(1000);
        })()
      ),
      sizeBytes: bytes.byteLength,
      mime: MIME,
    });
    remote.get = slow;
    const first = storage.get(key, MIME, "work");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = storage.get(key, MIME, "work");
    assert.deepEqual(await readAll(await second), bytes);
    assert.deepEqual(await readAll(await first), bytes);
  });

  it("two processes with a directory each keep, evict and clear their own (#3456)", async () => {
    const remote = new CountingStorage();
    const directories = ["a", "b"].map((name) => new CacheDirectory(path.join(DATA_DIR, "two", name)));
    const [one, two] = directories.map((dir) => new CachingStorage(remote, () => dir));
    const key = `${COLLECTION}/both/original.jpg`;
    const bytes = blob(4096, 8);
    await one!.put(key, bytes, MIME, "work");
    assert.deepEqual(await readAll(await two!.get(key, MIME, "work")), bytes);
    assert.equal(remote.gets, 1, "the other process's copy is not this one's");

    // The first fills past the cap; the second keeps what it has.
    for (let i = 0; i < 12; i += 1) {
      await one!.put(`${COLLECTION}/fill-${i}/full.jpg`, blob(MB, i), MIME, "work");
    }
    await directories[0]!.sweep();
    assert.ok((await directories[0]!.usage()).bytes <= 8 * MB);
    assert.deepEqual(await directories[1]!.usage(), { bytes: 4096, entries: 1 });
    await directories[0]!.clear(COLLECTION);
    assert.deepEqual(await readAll(await two!.get(key, MIME, "work")), bytes);
    assert.equal(remote.gets, 1);
  });

  it("two processes on one directory share its copies and its cap (#3456)", async () => {
    const remote = new CountingStorage();
    const root = path.join(DATA_DIR, "shared");
    const directories = [new CacheDirectory(root), new CacheDirectory(root)];
    const [one, two] = directories.map((dir) => new CachingStorage(remote, () => dir));
    await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        (i % 2 ? one! : two!).put(`${COLLECTION}/s-${i}/full.jpg`, blob(MB, i), MIME, "work")
      )
    );
    await Promise.all(directories.map((dir) => dir.sweep()));
    const held = await directories[0]!.usage();
    assert.ok(held.bytes <= 8 * MB, `held ${held.bytes} B`);

    const key = `${COLLECTION}/handed-over/original.jpg`;
    await one!.put(key, blob(4096, 3), MIME, "work");
    await readAll(await two!.get(key, MIME, "work"));
    assert.equal(remote.gets, 0, "written by one, read by the other");
    // A copy the other removes is a miss here, never an error.
    await two!.delete(key);
    await assert.rejects(one!.get(key, MIME, "work"), /No such object/);
  });
});
