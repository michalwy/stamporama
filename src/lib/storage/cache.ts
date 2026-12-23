import { createReadStream, createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
  CacheDirectory,
  type CacheDirectoryUsage,
  type PartialCopy,
  type StorageCacheSweep,
} from "./cache-directory";
import { cacheMaxBytes } from "./cache-rules";
import { dataDir } from "./filesystem";
import type {
  ResolveResult,
  Storage,
  StorageAccess,
  StorageInput,
  StorageKnown,
  StorageObject,
  StorageStat,
  StorageUsage,
} from "./types";

export type { StorageCacheSweep } from "./cache-directory";

/**
 * A size-bounded local cache in front of a **remote** storage backend (#591).
 *
 * With a remote backend the app fetches back bytes it wrote seconds earlier: a card scan goes up to
 * the bucket and the very next thing that happens is detection reading it to propose the cut — 200
 * MB up and 200 MB down — and an offer's collages re-read the same copy scans on every
 * regeneration while the collector tunes the parameters. Nothing there is a correctness problem; it
 * is bandwidth, latency and per-operation cost paid over and over for bytes that were on this
 * machine a moment earlier.
 *
 * ## Not the chunk staging
 *
 * `scan-upload-parts.ts` also writes bytes to local disk, and the two must not be merged by anyone
 * who sees local copies and assumes one mechanism. An upload chunk (#590) **is not a copy of
 * anything**: it is written once, read once and deleted, and its lifecycle is explicit (finalize,
 * abort, or the sweep). Where the parts are kept in storage (#3455) they pass this cache by. Every
 * object here is a *copy of something that still exists remotely*, held on the chance it is wanted
 * again and discardable at any moment
 * without losing anything — which is what makes eviction, a cap and an LRU meaningful here and
 * meaningless there.
 *
 * ## What it is, and what it deliberately is not
 *
 * A **read-through, write-through LRU with a size cap**, not a TTL. The objects are immutable under
 * their key — a photo variant, a sheet's `original` and `view`, written once and never modified —
 * so staleness, the usual job of a TTL, does not exist and there is nothing to invalidate. What is
 * left to protect is disk, and a TTL cannot bound that; a size cap can. The access pattern is
 * *written a moment ago* or *read a moment ago*, which is exactly what least-recently-used keeps.
 *
 * **One cap for the instance**, never one per collection: the resource is a single disk, and a cap
 * per collection makes the total *N* × cap, which an operator cannot bound without knowing how many
 * collections there will be. Several collections worked at once is the case *for* a global LRU —
 * what matters then is the combined working set, which is what the LRU keeps whichever collection
 * each object belongs to. Clearing is per collection all the same and needs no partitioning to be:
 * keys are collection-scoped (ADR-0011), so it is a delete by prefix.
 *
 * **Work, not delivery.** Only reads and writes that pass {@link StorageAccess} `"work"` populate.
 * A read serving bytes to a browser must not: the photo route runs once per thumbnail per list
 * view, and letting it populate would evict the handful of large objects the cache exists for.
 * `resolveUrl` never populates either, arrived at from the other side — the bytes bypass the app
 * entirely, so nothing server-side ever wanted them.
 *
 * **No-op on the filesystem backend.** Those bytes are already local; a copy would be a second one
 * of every object on the same disk, doubling the storage figure the collector reads. `withCache`
 * below never wraps it.
 *
 * ## The directory is the index
 *
 * What is held, how large it is and when it was last used are read from the files themselves
 * (#3456, ADR-0094 §11; `cache-directory.ts`), so each process describes only what it has and two
 * may share a directory. `storage_cache_entry`, the table that held this until then, is not used.
 *
 * **No failure in here is a caller's.** A copy that has gone is a miss and the object is fetched; a
 * cache that cannot write returns the backend's bytes rather than an error, because otherwise
 * every caller has to handle a failure unrelated to what it asked for.
 *
 * With a directory per process, *delete-through* reaches this process's copy alone. Another's
 * stays until it is evicted: nothing asks for it, the row that named the object being gone.
 */
export class CachingStorage implements Storage {
  constructor(
    private readonly inner: Storage,
    private readonly directory: () => CacheDirectory = cacheDirectory
  ) {}

  /** The **inner** binding's identifier — that is what is persisted in `storageBackend`, and a
   * cache is not somewhere bytes live. */
  get backend() {
    return this.inner.backend;
  }

  /** What a browser sends goes past this cache: nothing here has read it. */
  get uploads() {
    return this.inner.uploads;
  }

  async put(
    key: string,
    input: StorageInput,
    mime: string,
    access: StorageAccess,
    known?: StorageKnown
  ): Promise<void> {
    if (access !== "work" || !cacheEnabled()) {
      await this.inner.put(key, input, mime, access, known);
      return;
    }

    // A buffer is already in memory, so the backend write is unchanged and the local copy is a
    // best-effort afterthought — a failed copy costs a later fetch and nothing else.
    if (Buffer.isBuffer(input)) {
      await this.inner.put(key, input, mime, access);
      const partial = await this.directory().begin().catch(() => null);
      try {
        if (!partial) throw new Error("The cache directory is not writable.");
        await writeFile(partial.path, input);
        await partial.keep(this.backend, key);
      } catch {
        await partial?.discard();
        await this.forget(key);
      }
      return;
    }

    // A stream is written to the cache **first** and uploaded from there. Not an optimisation: a
    // retained card scan arrives as a stream precisely because nothing may hold it whole (#590),
    // so the alternatives are buffering 200 MB to tee it or reading it twice from a source that
    // may not be re-readable. Landing it on disk once and uploading from the file does neither,
    // and the copy the operation is about to read is already there.
    const partial = await this.directory().begin();
    try {
      await pipeline(input, createWriteStream(partial.path));
      await this.inner.put(key, createReadStream(partial.path), mime, access, known);
    } catch (err) {
      // The remote write is the one that mattered; a local copy of an object that is not there
      // would be a lie the next reader believes.
      await partial.discard();
      await this.forget(key);
      throw err;
    }
    await partial.keep(this.backend, key);
  }

  /** The backend's own answer: what is held here is only a copy of it. */
  async stat(key: string): Promise<StorageStat> {
    return this.inner.stat(key);
  }

  async get(
    key: string,
    mime: string,
    access: StorageAccess
  ): Promise<StorageObject> {
    if (access !== "work" || !cacheEnabled()) {
      return this.inner.get(key, mime, access);
    }

    // Opened rather than looked at: from here on an eviction, this process's or another's, takes
    // the file's name and not the bytes being read.
    const held = await this.directory().open(this.backend, key);
    if (held && !held.unproven) {
      await held.touch();
      return { stream: held.stream(), sizeBytes: held.sizeBytes, mime };
    }

    let object: StorageObject;
    try {
      object = await this.inner.get(key, mime, access);
    } catch (err) {
      await held?.close();
      throw err;
    }
    if (held) {
      // Left by an earlier process, and used for the first time by this one: it is served if it is
      // as long as the original. That costs a question about the object and none of its bytes — a
      // remote binding opens the object only once its stream is read.
      if (held.sizeBytes === object.sizeBytes) {
        object.stream.destroy();
        await held.touch();
        return { stream: held.stream(), sizeBytes: held.sizeBytes, mime };
      }
      await held.close();
    }

    let partial: PartialCopy | null = null;
    try {
      partial = await this.directory().begin();
      await pipeline(object.stream, createWriteStream(partial.path));
      const copy = await partial.open();
      if (!copy) throw new Error("The copy just written has gone.");
      await partial.keep(this.backend, key);
      return { stream: copy.stream(), sizeBytes: copy.sizeBytes, mime };
    } catch {
      // Populating failed and the backend's stream is spent, so ask for it again rather than fail
      // a caller over a cache. Rare, and one extra fetch is the whole cost.
      object.stream.destroy();
      await partial?.discard();
      return this.inner.get(key, mime, access);
    }
  }

  /** Delete-through: a cached copy must not outlive the object it copies, or a retention sweep
   * would leave the bytes it deleted readable from here. */
  async delete(key: string): Promise<void> {
    await this.inner.delete(key);
    await this.forget(key);
  }

  /** The backend's own figure: a cached copy is a second copy of bytes already counted. */
  async usage(prefix: string): Promise<StorageUsage> {
    return this.inner.usage(prefix);
  }

  /** The backend's objects, then every local copy under the same prefix (#2719). */
  async deletePrefix(prefix: string): Promise<void> {
    await this.inner.deletePrefix(prefix);
    await this.directory().forgetPrefix(this.backend, prefix);
  }

  /** A move is a delete at the source, so the copy there is dropped rather than renamed. The
   * destination's copy is dropped too — anything held under a key being written is now stale. */
  async move(fromKey: string, toKey: string): Promise<void> {
    await this.inner.move(fromKey, toKey);
    await this.forget(fromKey);
    await this.forget(toKey);
  }

  /**
   * A copy is **not** a move, and the two cached entries go opposite ways (#1134).
   *
   * **The source keeps its copy.** `move` drops it because the object it copies is gone, and that
   * is the only reason; after a `copy` the source object is exactly where it was, so the local
   * copy is still a true copy of something that still exists remotely — which is the whole
   * condition for holding anything here. Dropping it would throw away a warm object *because
   * something else was written*, and the caller doing this is `duplicatePhotoOntoStamp`, which
   * copies the same source once per photoless ancestor: the source is precisely the object most
   * likely to be wanted again in the next second.
   *
   * **The destination loses its copy**, for the reason `move` drops its destination: anything held
   * under a key that has just been written is stale, and a cache that serves it is a lie.
   *
   * **And nothing is populated**, which is the `work`/`delivery` rule (#591) rather than an
   * omission. A copy is not an operation over the image — nothing decodes it, and with a
   * server-side copy the bytes never reach this machine at all, so there is nothing here to
   * populate *from* without inventing a fetch the fix exists to remove. The destination's first
   * read is a thumbnail on its way to a browser, which is the read this cache must not populate
   * on; if something later does real work over it, that read populates then, on its own merits.
   */
  async copy(fromKey: string, toKey: string): Promise<void> {
    await this.inner.copy(fromKey, toKey);
    await this.forget(toKey);
  }

  /** Never populates: on a redirect the bytes bypass the app entirely, and on a stream this is the
   * serving route handing them to a browser. Neither is work. */
  async resolveUrl(key: string, mime: string): Promise<ResolveResult> {
    return this.inner.resolveUrl(key, mime);
  }

  describe(): string {
    const max = cacheMaxBytes();
    return (
      this.inner.describe() +
      (max > 0
        ? ` + local cache (${Math.round(max / (1024 * 1024))} MB cap)`
        : " + local cache disabled")
    );
  }

  async healthCheck(): Promise<void> {
    await this.inner.healthCheck();
  }

  private async forget(key: string): Promise<void> {
    await this.directory().forget(this.backend, key);
  }
}

/**
 * Wrap a binding in the cache — unless it is the filesystem, which is a no-op by design: those
 * bytes are already local, and a second copy on the same disk would double the storage figure the
 * collector reads in Settings. The default deployment must not pay for a problem it does not have.
 */
export function withCache(storage: Storage): Storage {
  if (storage.backend === "filesystem") return storage;
  return new CachingStorage(storage);
}

function cacheEnabled(): boolean {
  return cacheMaxBytes() > 0;
}

/** Where the copies live: `<dataDir>/cache/<backend>/<key>`. Beside the photos root rather than
 * inside it, so nothing measuring the collection's stored bytes on disk can mistake scratch for
 * data. */
export function cacheRoot(): string {
  return path.join(dataDir(), "cache");
}

// One per directory and pinned to `globalThis`, for the reason `db.ts` and the GCS binding are: a
// module-level variable resets on every `next dev` hot reload, which would let a second eviction
// pass start beside the one already running.
const globalForCache = globalThis as unknown as {
  storageCacheDirectories?: Map<string, CacheDirectory>;
};

/** This process's cache directory. */
function cacheDirectory(): CacheDirectory {
  const root = cacheRoot();
  const directories = (globalForCache.storageCacheDirectories ??= new Map());
  let directory = directories.get(root);
  if (!directory) {
    directory = new CacheDirectory(root);
    directories.set(root, directory);
  }
  return directory;
}

/** What this process's directory holds, against the cap it is bounded by. */
export interface StorageCacheUsage extends CacheDirectoryUsage {
  maxBytes: number;
}

export async function storageCacheUsage(): Promise<StorageCacheUsage> {
  return { ...(await cacheDirectory().usage()), maxBytes: cacheMaxBytes() };
}

/** This collection's share of the figure above. The cap stays whole — only the breakdown is per
 * collection — and it is one folder per backend because keys are collection-scoped. */
export async function collectionStorageCacheBytes(
  collectionId: string
): Promise<number> {
  return (await cacheDirectory().usage(collectionId)).bytes;
}

/**
 * Empty one collection's share of the cache. Safe by construction — every object in it is
 * re-fetchable, that being what makes it a cache — so an operator who needs the disk back now does
 * not have to wait for eviction to arrive at it.
 */
export async function clearStorageCacheForCollection(
  collectionId: string
): Promise<StorageCacheSweep> {
  return cacheDirectory().clear(collectionId);
}

/**
 * The hourly pass (#591): evict to the cap, then collect what a writer that died left half written.
 * The cap itself is kept on every populate; an hourly pass alone would leave disk bounded by *how
 * much was written in an hour*, which for card scans is the whole problem.
 */
export async function sweepStorageCache(): Promise<StorageCacheSweep> {
  // Switched off after having been on: hold nothing rather than leave the last cap's worth of
  // scratch on the disk of the operator who just said they had none to spare.
  if (!cacheEnabled()) return cacheDirectory().clearAll();
  return cacheDirectory().sweep();
}
