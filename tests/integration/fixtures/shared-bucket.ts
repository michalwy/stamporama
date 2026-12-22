import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { withCache } from "../../../src/lib/storage/cache";
import type {
  ResolveResult,
  Storage,
  StorageInput,
  StorageObject,
  StorageStat,
  StorageUsage,
} from "../../../src/lib/storage/types";

/**
 * A stand-in for the remote backend that several processes reach (#3455): a directory that is no
 * process's data directory. It says which keys it was asked to write, and can be told to refuse a
 * deletion or to do something first when it is next given an object.
 */
export class SharedBucket implements Storage {
  readonly backend = "gcs" as const;
  readonly written: string[] = [];
  refusesToDelete = false;
  /** Runs once, before the next object is stored. */
  beforeNextPut: (() => Promise<void>) | null = null;

  constructor(private readonly root: string) {}

  private at(key: string): string {
    return path.join(this.root, key);
  }

  /** The keys of the objects held, under `prefix` or all of them. */
  async keys(prefix = ""): Promise<string[]> {
    const entries = await readdir(this.at(prefix), { recursive: true, withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(this.root, path.join(entry.parentPath, entry.name)))
      .sort();
  }

  async put(key: string, input: StorageInput): Promise<void> {
    const first = this.beforeNextPut;
    this.beforeNextPut = null;
    await first?.();
    this.written.push(key);
    await mkdir(path.dirname(this.at(key)), { recursive: true });
    if (Buffer.isBuffer(input)) await writeFile(this.at(key), input);
    else await pipeline(input, createWriteStream(this.at(key)));
  }

  async stat(key: string): Promise<StorageStat> {
    return { sizeBytes: (await stat(this.at(key))).size, md5: null };
  }

  async get(key: string, mime: string): Promise<StorageObject> {
    const { size } = await stat(this.at(key));
    return { stream: createReadStream(this.at(key)), sizeBytes: size, mime };
  }

  async delete(key: string): Promise<void> {
    await rm(this.at(key), { force: true });
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    await mkdir(path.dirname(this.at(toKey)), { recursive: true });
    await rename(this.at(fromKey), this.at(toKey));
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    await mkdir(path.dirname(this.at(toKey)), { recursive: true });
    await copyFile(this.at(fromKey), this.at(toKey));
  }

  async usage(prefix: string): Promise<StorageUsage> {
    const keys = await this.keys(prefix);
    const sizes = await Promise.all(keys.map(async (key) => (await stat(this.at(key))).size));
    return { bytes: sizes.reduce((sum, size) => sum + size, 0), objects: keys.length };
  }

  async deletePrefix(prefix: string): Promise<void> {
    if (this.refusesToDelete) throw new Error("The bucket is not answering.");
    await rm(this.at(prefix), { recursive: true, force: true });
  }

  async resolveUrl(key: string): Promise<ResolveResult> {
    return { kind: "redirect", url: `https://example.invalid/${key}` };
  }

  describe(): string {
    return "shared bucket (test)";
  }

  async healthCheck(): Promise<void> {}
}

/** Make it this process's remote backend, behind the local cache as the real one is. Whether it is the
 * one written to is `STAMPORAMA_STORAGE_BACKEND`'s to say, as always. */
export function installBucket(root: string): SharedBucket {
  const bucket = new SharedBucket(root);
  (globalThis as unknown as { gcsCached?: Storage }).gcsCached = withCache(bucket);
  return bucket;
}
