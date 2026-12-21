import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CacheDirectory } from "../../src/lib/storage/cache-directory";

const BASE = mkdtempSync(path.join(tmpdir(), "stamporama-cache-directory-"));
const KB = 1024;
/** Ten copies of 1 KB fit, and a pass goes down to eight. */
const CAP = 10 * KB;

let root = "";
let run = 0;

const directory = (at = root, cap = CAP) => new CacheDirectory(at, () => cap);
const keyOf = (name: string) => `col/${name}/full.jpg`;

/** Write a copy the way the cache does. */
async function add(dir: CacheDirectory, name: string, size = KB): Promise<void> {
  const partial = await dir.begin();
  await writeFile(partial.path, Buffer.alloc(size, 1));
  await partial.keep("gcs", keyOf(name));
}

/** Put a file there without the cache knowing, last used so many minutes from now. */
async function seed(dir: CacheDirectory, name: string, size: number, minutes: number): Promise<void> {
  const file = dir.pathOf("gcs", keyOf(name));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.alloc(size));
  const at = new Date(Date.now() + minutes * 60_000);
  await utimes(file, at, at);
}

async function names(at = root): Promise<string[]> {
  return (await readdir(path.join(at, "gcs", "col")).catch(() => [])).filter((name) =>
    existsSync(path.join(at, "gcs", "col", name, "full.jpg"))
  ).sort();
}

describe("the cache's directory is its index (#3456)", () => {
  beforeEach(() => {
    root = path.join(BASE, String(++run));
  });
  after(() => rmSync(BASE, { recursive: true, force: true }));

  it("evicts what was used longest ago, down to the low-water mark", async () => {
    const dir = directory();
    await seed(dir, "a", 2 * KB, -60);
    await seed(dir, "b", 2 * KB, -50);
    await seed(dir, "c", 2 * KB, -40);
    await seed(dir, "d", 2 * KB, -30);
    await seed(dir, "e", 2 * KB, -20);
    await seed(dir, "f", KB, -10);
    // `a` was written first and is used now, so it is `b` that has waited longest.
    const a = await dir.open("gcs", keyOf("a"));
    await a!.touch();
    await a!.close();

    const swept = await dir.evict();
    assert.deepEqual(swept, { files: 2, bytes: 4 * KB });
    assert.deepEqual(await names(), ["a", "d", "e", "f"]);
  });

  it("reads sizes and last use from files it did not write", async () => {
    // What an update finds: the copies are there, and nothing has said anything about them.
    for (let i = 0; i < 11; i += 1) {
      await seed(directory(), `f${String(i).padStart(2, "0")}`, KB, i - 100);
    }
    const dir = directory();
    assert.deepEqual(await dir.usage(), { bytes: 11 * KB, entries: 11 });
    await dir.evict();
    assert.deepEqual(await names(), ["f03", "f04", "f05", "f06", "f07", "f08", "f09", "f10"]);
  });

  it("takes a file that has gone as one it does not have", async () => {
    const dir = directory();
    await add(dir, "gone");
    await rm(dir.pathOf("gcs", keyOf("gone")));
    assert.equal(await dir.open("gcs", keyOf("gone")), null);
    assert.deepEqual(await dir.usage(), { bytes: 0, entries: 0 });
    await dir.forget("gcs", keyOf("gone"));
    assert.deepEqual(await dir.sweep(), { files: 0, bytes: 0 });
  });

  it("keeps serving a copy evicted while it is being read", async () => {
    const dir = directory();
    await add(dir, "read", 256 * KB);
    const copy = await dir.open("gcs", keyOf("read"));
    await dir.clear("col");
    assert.deepEqual(await names(), []);
    let read = 0;
    for await (const chunk of copy!.stream()) read += (chunk as Buffer).byteLength;
    assert.equal(read, 256 * KB);
  });

  it("two caches with a directory each never touch each other", async () => {
    const one = directory(path.join(root, "one"));
    const two = directory(path.join(root, "two"));
    for (let i = 0; i < 9; i += 1) await add(one, `f${i}`);
    for (let i = 0; i < 9; i += 1) await add(two, `f${i}`);
    // Eighteen between them against a cap of ten, and each is inside its own.
    assert.deepEqual(await one.evict(), { files: 0, bytes: 0 });
    assert.deepEqual(await two.evict(), { files: 0, bytes: 0 });

    await one.clear("col");
    assert.deepEqual(await one.usage(), { bytes: 0, entries: 0 });
    assert.deepEqual(await two.usage(), { bytes: 9 * KB, entries: 9 });
    await one.sweep();
    await one.clearAll();
    assert.deepEqual(await two.usage(), { bytes: 9 * KB, entries: 9 });
  });

  it("two caches on one directory see each other's copies and keep one cap", async () => {
    const one = directory();
    const two = directory();
    await Promise.all(
      Array.from({ length: 30 }, (_, i) => add(i % 2 ? one : two, `f${String(i).padStart(2, "0")}`))
    );
    await Promise.all([one.evict(), two.evict()]);
    const held = await one.usage();
    assert.deepEqual(await two.usage(), held);
    assert.ok(held.bytes <= CAP, `held ${held.bytes} B against ${CAP} B`);
    // Two passes at once pick the same oldest files, so they do not free twice what was needed.
    assert.ok(held.entries >= 8, `only ${held.entries} copies left`);

    await add(one, "shared");
    const seen = await two.open("gcs", keyOf("shared"));
    assert.equal(seen?.sizeBytes, KB);
    await seen!.close();
  });

  it("a copy is not there until it is whole", async () => {
    const dir = directory();
    const partial = await dir.begin();
    await writeFile(partial.path, Buffer.alloc(10));
    assert.equal(await dir.open("gcs", keyOf("half")), null);
    assert.deepEqual(await dir.usage(), { bytes: 0, entries: 0 });
    await partial.discard();
    assert.equal(existsSync(partial.path), false);
  });

  it("marks a copy unproven until this process has used it", async () => {
    await seed(directory(), "old", KB, -5);
    const dir = directory();
    const first = await dir.open("gcs", keyOf("old"));
    assert.equal(first!.unproven, true);
    await first!.touch();
    await first!.close();
    const second = await dir.open("gcs", keyOf("old"));
    assert.equal(second!.unproven, false);
    await second!.close();
    await add(dir, "new");
    const fresh = await dir.open("gcs", keyOf("new"));
    assert.equal(fresh!.unproven, false);
    await fresh!.close();
  });

  it("removes the folders evictions emptied, and no other", async () => {
    const dir = directory();
    await add(dir, "kept");
    await add(dir, "dropped");
    await dir.forget("gcs", keyOf("dropped"));
    await dir.sweep();
    assert.deepEqual(await readdir(path.join(root, "gcs", "col")), ["kept"]);
  });

  it("refuses a key or a prefix outside its own folder", () => {
    const dir = directory();
    for (const key of ["../x", "", ".", "col/../../x"]) {
      assert.throws(() => dir.pathOf("gcs", key), /escapes cache root/);
    }
  });

  it("reads a full directory of several thousand files at its start", async (t) => {
    // What 2 GB of copy scans comes to. The bound is only there to catch a reading that has become
    // something else altogether; the figure measured is in the diagnostic.
    const count = 5_000;
    const files = Array.from({ length: count }, (_, i) => path.join(root, "gcs", "col", `p${i}`, "full.jpg"));
    for (let at = 0; at < count; at += 250) {
      await Promise.all(
        files.slice(at, at + 250).map(async (file) => {
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, "x");
        })
      );
    }
    const dir = directory(root, count);
    const began = performance.now();
    assert.deepEqual(await dir.evict(), { files: 0, bytes: 0 });
    const took = performance.now() - began;
    t.diagnostic(`read ${count} files in ${Math.round(took)} ms`);
    assert.equal((await dir.usage()).entries, count);
    assert.ok(took < 10_000, `took ${Math.round(took)} ms`);
    assert.ok(await stat(files[0]!));
  });
});
