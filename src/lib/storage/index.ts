import { FilesystemStorage } from "./filesystem";
import { GcsStorage } from "./gcs";
import { S3Storage } from "./s3";
import { withCache } from "./cache";
import { cacheMaxBytes, describeCacheMax } from "./cache-rules";
import type { Storage, StorageBackend } from "./types";

export type {
  ArrivingObject,
  HeldPart,
  PartUploads,
  PhotoVariant,
  SheetVariant,
  Storage,
  StorageAccess,
  StorageBackend,
  StorageObject,
  StorageStat,
  StorageUsage,
  ResolveResult,
} from "./types";
export { dataDir, toWebStream } from "./filesystem";
export {
  clearStorageCacheForCollection,
  collectionStorageCacheBytes,
  storageCacheUsage,
  sweepStorageCache,
  type StorageCacheSweep,
  type StorageCacheUsage,
} from "./cache";
export { describeCacheMax } from "./cache-rules";
// Key arithmetic lives in `keys.ts` so it can be unit-tested without this barrel's Prisma-backed
// cache coming with it (#861); re-exported here because every caller reaches it through `@/lib/storage`.
export {
  albumPictureKey,
  extForMime,
  ornamentKey,
  permanentPrefix,
  scanPartKey,
  SHEET_PIECE_EDGE,
  SHEET_PIECE_MIME,
  sheetPieceCount,
  sheetPieceKey,
  sheetPrefix,
  sheetVariantKey,
  stagingPrefix,
  variantKey,
} from "./keys";

const filesystem = new FilesystemStorage();

// A remote binding is created on first use so a filesystem-only deployment never constructs a
// client or needs bucket config. It's still a stable singleton once made.
//
// Pinned to `globalThis` (same pattern as the Prisma client in `db.ts`) so the instance
// survives Turbopack HMR module invalidation under `next dev`. A plain module-level `let`
// resets on every hot reload, so each recompile would build a fresh client — each one
// carrying its own auth client and keep-alive HTTP agents whose live sockets keep the old
// instance reachable. Over a dev session those accumulate and the heap climbs until OOM.
// In production this is just a per-process singleton, unchanged.
//
// What is handed out is the binding **wrapped in the local cache** (#591): a remote backend is
// where the app fetches back what it wrote seconds ago, and the cache is not something callers may
// learn about, so it goes on here rather than at any call site. The filesystem binding is never
// wrapped — `withCache` returns it unchanged — because those bytes are already local.
const globalForStorage = globalThis as unknown as {
  gcs?: GcsStorage;
  gcsCached?: Storage;
  s3Cached?: Storage;
};
function gcsBinding(): Storage {
  if (!globalForStorage.gcs) globalForStorage.gcs = new GcsStorage();
  if (!globalForStorage.gcsCached) {
    globalForStorage.gcsCached = withCache(globalForStorage.gcs);
  }
  return globalForStorage.gcsCached;
}
function s3Binding(): Storage {
  return (globalForStorage.s3Cached ??= withCache(new S3Storage()));
}

/** All known storage bindings, keyed by the identifier persisted in `storageBackend`. The
 * remote ones are resolved lazily (#138) so callers stay untouched and no client is built unless used. */
const BINDINGS: Record<StorageBackend, () => Storage> = {
  filesystem: () => filesystem,
  gcs: gcsBinding,
  s3: s3Binding,
};

/** The single active/configured backend that all *writes* go to, selected by
 * `STAMPORAMA_STORAGE_BACKEND` (`filesystem` default, `gcs` or `s3`). Reads still dispatch per-photo
 * by recorded `storageBackend` (write-one, read-many), so flipping this only affects new writes. */
export function getActiveStorage(): Storage {
  const configured = process.env.STAMPORAMA_STORAGE_BACKEND?.trim();
  if (configured === "gcs") return gcsBinding();
  return configured === "s3" ? s3Binding() : filesystem;
}

/**
 * Every binding that may hold bytes on this instance (#2719): the filesystem always, and a remote one
 * when it is the active backend or its bucket is configured. Writes go to one backend and reads follow
 * each object's recorded one (write-one, read-many), so a collection's bytes may sit on several —
 * measuring or deleting a collection has to ask each.
 */
export function getConfiguredStorages(): readonly Storage[] {
  const active = process.env.STAMPORAMA_STORAGE_BACKEND?.trim();
  const inUse = (backend: StorageBackend, bucket: string | undefined) =>
    active === backend || Boolean(bucket?.trim());
  return [
    filesystem,
    ...(inUse("gcs", process.env.STAMPORAMA_GCS_BUCKET) ? [gcsBinding()] : []),
    ...(inUse("s3", process.env.STAMPORAMA_S3_BUCKET) ? [s3Binding()] : []),
  ];
}

/** The binding that holds a given photo's bytes, for *reads*. Dispatches by the photo's
 * recorded `storageBackend` so photos on different backends coexist without migration. */
export function getStorage(backend: string): Storage {
  const resolve = BINDINGS[backend as StorageBackend];
  if (!resolve) throw new Error(`Unknown storage backend: ${backend}`);
  return resolve();
}

/** Log the configured active storage backend at boot and run its health-check probe. Called
 * from `instrumentation.ts`. Never throws: a failed probe is logged loudly but must not abort
 * startup (e.g. a transient GCS hiccup shouldn't take the whole app down). */
export async function logStorageStartup(): Promise<void> {
  const storage = getActiveStorage();
  console.log(`[storage] active write backend: ${storage.describe()}`);
  // Said once at boot whatever the answer is, the same way the retention sweeps state their
  // instance default (#577): the cap is the number that decides whether an operator has anything
  // to do about disk, and it is theirs to set. On the filesystem backend the cache is a no-op, so
  // the line says that instead of quoting a cap nothing will ever use.
  console.log(
    storage.backend === "filesystem"
      ? "[storage-cache] not used: the filesystem backend's bytes are already local"
      : `[storage-cache] local cache of remote objects, cap: ${describeCacheMax(cacheMaxBytes())} ` +
          `— instance-wide, set with STAMPORAMA_STORAGE_CACHE_MAX_MB`
  );
  try {
    await storage.healthCheck();
    console.log(`[storage] health check passed (${storage.backend})`);
  } catch (err) {
    console.error(
      `[storage] health check FAILED (${storage.backend}): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}
