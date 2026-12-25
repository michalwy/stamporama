import { randomUUID } from "node:crypto";
import {
  close,
  createReadStream,
  fstat,
  futimes,
  open,
  type ReadStream,
  type Stats,
} from "node:fs";
import { mkdir, readdir, rename, rm, rmdir, stat, unlink, utimes } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { bytesToEvict, cacheLowWaterBytes, cacheMaxBytes } from "./cache-rules";
import { scheduleEviction, type EvictionSchedule } from "./cache-eviction-queue";
import { logInfo } from "../platform/server-log";

/**
 * One directory of the local storage cache (#591), and everything known about what is in it.
 *
 * **The directory is the index** (#3456, ADR-0094 §11). A file's size is its size and its
 * modification time is when it was last *used*: the objects are immutable under their key, so the
 * time of writing says nothing worth keeping, and the cache sets the time itself on every hit
 * rather than count on `atime`, which most mounts do not keep. So the index survives a restart
 * exactly as long as the files do, and it cannot name a file this process does not have.
 *
 * **One process bounds one directory, and two may share one.** Nothing here is believed for longer
 * than a pass takes: the directory is read again whenever a decision needs it, and a file that has
 * gone in the meantime was removed by somebody entitled to. What makes sharing safe is that
 *
 * - a copy is written under a name of its own and **renamed** into place, so nobody ever opens half
 *   a file;
 * - a copy being served is **open**, so removing it takes the name and not the bytes being read;
 * - two passes choose the same oldest files, and the one that comes second finds nothing to free.
 *
 * No Prisma and no backend in here, so the unit suite can hold it.
 */

const openFd = promisify(open);
const statFd = promisify(fstat);
const closeFd = promisify(close);
const setFdTimes = promisify(futimes);

/** Copies being written, beside the backends' folders. No backend's name begins with a dot. */
const PARTIAL_DIR = ".partial";

/** A partial file nobody has written to for this long belongs to a process that died. */
const PARTIAL_STALE_MS = 60 * 60 * 1000;

/** What one eviction or sweep pass freed. */
export interface StorageCacheSweep {
  /** Cached copies deleted. */
  files: number;
  bytes: number;
}

/** A copy being written, under a name nobody else knows. */
export interface PartialCopy {
  /** Where to write it. */
  path: string;
  /** Open what was written, to read it whatever happens to its name afterwards. */
  open(): Promise<OpenCopy | null>;
  /** Put it in place under its key, as used now. Best-effort: a copy that cannot be kept is gone,
   * and so is an older one under that key. */
  keep(backend: string, key: string): Promise<void>;
  discard(): Promise<void>;
}

export interface CacheDirectoryUsage {
  bytes: number;
  entries: number;
}

interface CachedFile {
  path: string;
  sizeBytes: number;
  lastUsedMs: number;
}

/** A cached copy held open. Whoever gets one reads it or closes it. */
export interface OpenCopy {
  sizeBytes: number;
  /** Nobody has used this copy since this process began with the directory, so what wrote it is
   * unknown — see {@link CacheDirectory.open}. */
  unproven: boolean;
  /** The bytes. Closes the copy when it ends or is destroyed. */
  stream(): ReadStream;
  /** Say it was used now, which is what the eviction order is read from. */
  touch(): Promise<void>;
  close(): Promise<void>;
}

export class CacheDirectory {
  private readonly startedMs = Date.now();
  private readonly schedule: EvictionSchedule<StorageCacheSweep> = {};
  /** What the last pass found, and what this process has written since. */
  private lastPass: { usedBytes: number } | null = null;
  private writtenBytes = 0;

  constructor(
    readonly root: string,
    private readonly maxBytes: () => number = cacheMaxBytes
  ) {}

  /** Where a copy lives: `<root>/<backend>/<key>`. The traversal guard is the filesystem binding's;
   * keys are app-generated, so it is belt and braces. */
  pathOf(backend: string, key: string): string {
    const root = path.join(this.root, backend);
    const resolved = path.resolve(root, key);
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error(`Storage key escapes cache root: ${key}`);
    }
    return resolved;
  }

  /**
   * Open the copy held under a key, or `null` when there is none.
   *
   * `unproven` marks a copy not used since this process began with the directory. It may have been
   * left cut short: by a power cut, or by a version of the app that wrote copies straight into
   * place and was killed doing it. The caller compares its size with the original's once, and
   * {@link OpenCopy.touch} makes it an ordinary copy.
   */
  async open(backend: string, key: string): Promise<OpenCopy | null> {
    return this.openPath(this.pathOf(backend, key));
  }

  private async openPath(file: string): Promise<OpenCopy | null> {
    const fd = await openFd(file, "r").catch(() => null);
    if (fd === null) return null;
    let info: Stats;
    try {
      info = await statFd(fd);
    } catch {
      await closeFd(fd).catch(() => {});
      return null;
    }
    if (!info.isFile()) {
      await closeFd(fd).catch(() => {});
      return null;
    }
    return {
      sizeBytes: info.size,
      // Rounded: a time set in milliseconds comes back from the file system a fraction short.
      unproven: Math.round(info.mtimeMs) < this.startedMs,
      stream: () => createReadStream(file, { fd, autoClose: true }),
      touch: async () => {
        const now = new Date();
        await setFdTimes(fd, now, now).catch(() => {});
      },
      close: () => closeFd(fd).catch(() => {}),
    };
  }

  /** A new copy: a name of its own to write to, kept or thrown away once written. */
  async begin(): Promise<PartialCopy> {
    const dir = path.join(this.root, PARTIAL_DIR);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, randomUUID());
    return {
      path: file,
      open: () => this.openPath(file),
      keep: (backend, key) => this.keep(file, backend, key),
      discard: () => rm(file, { force: true }).catch(() => {}),
    };
  }

  private async keep(file: string, backend: string, key: string): Promise<void> {
    const target = this.pathOf(backend, key);
    try {
      const { size } = await stat(file);
      const now = new Date();
      await utimes(file, now, now);
      await mkdir(path.dirname(target), { recursive: true });
      await rename(file, target);
      this.writtenBytes += size;
    } catch {
      // A copy that cannot be kept costs a later fetch. What must not stay is an older one.
      await rm(file, { force: true }).catch(() => {});
      await rm(target, { force: true }).catch(() => {});
      return;
    }
    // Not awaited: the writer must not wait on the bookkeeping. Caught all the same, because an
    // unhandled rejection from a cache is a process-level failure over scratch bytes.
    void this.evictIfNeeded().catch(() => {});
  }

  async forget(backend: string, key: string): Promise<void> {
    await rm(this.pathOf(backend, key), { force: true }).catch(() => {});
  }

  /** Every copy whose key is `<prefix>/…`, on one backend. */
  async forgetPrefix(backend: string, prefix: string): Promise<void> {
    await rm(this.pathOf(backend, prefix), { recursive: true, force: true }).catch(() => {});
  }

  /** What is held: all of it, or the copies whose key is `<prefix>/…` whatever their backend. */
  async usage(prefix?: string): Promise<CacheDirectoryUsage> {
    const files = await this.list(prefix);
    return { bytes: total(files), entries: files.length };
  }

  /** Empty what {@link usage} counts for the same prefix. */
  async clear(prefix: string): Promise<StorageCacheSweep> {
    return remove(await this.list(prefix));
  }

  /** Everything, partial files included: the operator has switched the cache off. */
  async clearAll(): Promise<StorageCacheSweep> {
    const files = await this.list();
    await rm(this.root, { recursive: true, force: true }).catch(() => {});
    this.lastPass = null;
    return { files: files.length, bytes: total(files) };
  }

  /**
   * Run a pass if what this process has written since the last one could have filled the directory.
   *
   * Reading the directory is a `stat` per copy, cheap once and not cheap after each of a collage
   * run's hundred writes. So a pass is skipped while the writes since the last one are less than
   * **half** of the room it found: alone in its directory a process can then never pass the cap
   * unseen. The other half is for a process sharing the directory, whose writes are not counted
   * here; the two can pass the cap between them, until the next pass of either. Near the cap this
   * is a pass per write.
   */
  private async evictIfNeeded(): Promise<void> {
    const room = this.lastPass ? this.maxBytes() - this.lastPass.usedBytes : 0;
    if (this.lastPass && this.writtenBytes * 2 < room) return;
    await this.evict();
  }

  /**
   * Bring the directory back inside its cap if it has grown past it, freeing down to the low-water
   * mark so a run of writes pays for one pass rather than one per write.
   *
   * Scheduled rather than merely serialized, and `cache-eviction-queue.ts` carries the reasoning.
   * Awaiting what this returns means *the directory has been measured since I called*.
   */
  evict(): Promise<StorageCacheSweep> {
    return scheduleEviction(this.schedule, () => this.evictOnce());
  }

  private async evictOnce(): Promise<StorageCacheSweep> {
    // Before the reading, so a write landing during it is counted again rather than not at all.
    this.writtenBytes = 0;
    const files = await this.list();
    const used = total(files);
    const maxBytes = this.maxBytes();
    const target = bytesToEvict(used, maxBytes);
    const doomed: CachedFile[] = [];
    if (target > 0) {
      files.sort((a, b) => a.lastUsedMs - b.lastUsedMs || (a.path < b.path ? -1 : 1));
      let freed = 0;
      for (const file of files) {
        if (freed >= target) break;
        doomed.push(file);
        freed += file.sizeBytes;
      }
    }
    const swept = await remove(doomed);
    this.lastPass = { usedBytes: used - swept.bytes };
    if (swept.files > 0) {
      logInfo(
        `[storage-cache] evicted ${swept.files} cached object(s), freeing ${swept.bytes} B ` +
          `(cap ${maxBytes} B, low-water ${cacheLowWaterBytes(maxBytes)} B)`
      );
    }
    return swept;
  }

  /** The hourly pass: the cap, then what writers that died and evictions left behind. */
  async sweep(): Promise<StorageCacheSweep> {
    const evicted = await this.evict();
    const partial = await walk(path.join(this.root, PARTIAL_DIR));
    const stale = await remove(
      partial.filter((file) => file.lastUsedMs < Date.now() - PARTIAL_STALE_MS)
    );
    for (const backend of await this.backends()) await pruneEmpty(path.join(this.root, backend));
    return { files: evicted.files + stale.files, bytes: evicted.bytes + stale.bytes };
  }

  /** The folders of the backends whose objects are held. */
  private async backends(): Promise<string[]> {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name);
  }

  private async list(prefix?: string): Promise<CachedFile[]> {
    const found = await Promise.all(
      (await this.backends()).map((backend) =>
        walk(
          prefix === undefined ? path.join(this.root, backend) : this.pathOf(backend, prefix)
        )
      )
    );
    return found.flat();
  }
}

function total(files: readonly CachedFile[]): number {
  return files.reduce((sum, file) => sum + file.sizeBytes, 0);
}

/** Every file under a directory. One that goes while it is being measured is skipped: this is a
 * reading of a live disk, not a transaction. */
async function walk(dir: string): Promise<CachedFile[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    entries.map(async (entry): Promise<CachedFile[]> => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(full);
      if (!entry.isFile()) return [];
      const info = await stat(full).catch(() => null);
      return info ? [{ path: full, sizeBytes: info.size, lastUsedMs: info.mtimeMs }] : [];
    })
  );
  return found.flat();
}

/** Delete these files. Counts what this call removed, not what somebody else did first. */
async function remove(files: readonly CachedFile[]): Promise<StorageCacheSweep> {
  const removed = await Promise.all(
    files.map((file) =>
      unlink(file.path).then(
        () => file,
        () => null
      )
    )
  );
  const gone = removed.filter((file) => file !== null);
  return { files: gone.length, bytes: total(gone) };
}

/** Remove the folders evictions have emptied, from the inside out. `rmdir` refuses one that is not
 * empty, so a copy arriving meanwhile is safe. */
async function pruneEmpty(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => pruneEmpty(path.join(dir, entry.name)))
  );
  await rmdir(dir).catch(() => {});
}
