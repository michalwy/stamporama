import type { Readable } from "node:stream";

// Storage abstraction for photo bytes (#112, ADR-0011). Two seams are locked in so a future
// GCS binding is purely additive:
//   1. Async + streaming — every method is `async` and reads/writes streams, never assuming
//      the whole object fits in a Buffer.
//   2. `resolveUrl` returns a discriminated result — `stream` (filesystem streams bytes
//      through the collection-scoped route) vs `redirect` (a GCS binding mints a short-lived
//      signed URL so bytes bypass the app). The serving route handles both.
// Writes always target the single active/configured backend (`getActiveStorage`); reads
// dispatch per-photo by its recorded `storageBackend` (`getStorage`), so photos can live on
// different backends simultaneously with no forced migration (write-one, read-many).

/** Which stored derivative to address. Both are written eagerly at upload time. */
export type PhotoVariant = "full" | "thumb";

/** Which stored derivative of a retained **scan sheet** to address (#566, ADR-0033). A closed
 * union of its own rather than two more members on `PhotoVariant`: a sheet is not a photo, and
 * `original` in particular is a promise no photo makes — the upload's own bytes, never resampled,
 * because the cut is taken from them and a stockbook cannot be re-scanned once broken up. `view`
 * is the `FULL_MAX_EDGE`-capped derivative the review editor displays. */
export type SheetVariant = "original" | "view";

/** Identifier of a storage binding, persisted per-photo in `storageBackend`. */
export type StorageBackend = "filesystem" | "gcs" | "s3";

/** Bytes to write, as a stream or a materialized buffer. */
export type StorageInput = Buffer | Readable;

/** A readable handle to stored bytes plus the metadata the serving route needs. */
export interface StorageObject {
  stream: Readable;
  sizeBytes: number;
  mime: string;
}

/** A stored file's size, and the MD5 of its bytes in hex where the backend knows it (#3581). */
export interface StorageStat {
  sizeBytes: number;
  md5: string | null;
}

/** The same of bytes about to be written, by a caller that has read them before. */
export interface StorageKnown {
  sizeBytes: number;
  md5: string;
}

/** Result of {@link Storage.resolveUrl}. `stream` means the app must stream the bytes itself
 * (filesystem); `redirect` means send the client to a pre-authorized URL (the GCS binding's
 * short-lived signed URL) so bytes bypass the app. */
export type ResolveResult =
  | { kind: "stream"; object: StorageObject }
  | { kind: "redirect"; url: string };

/**
 * What the bytes crossing this call are *for* (#591). The local cache in front of a remote
 * backend populates on `work` and never on `delivery`, and this is the argument that decides it.
 *
 * - `work` — the **server** wants the bytes in order to do something: cut a sheet, detect its
 *   regions, compose a collage, derive a thumbnail. These reads are few, large, and expensive to
 *   repeat, which is exactly what a cache is for.
 * - `delivery` — the bytes are on their way to a client. The photo-serving route runs once per
 *   thumbnail per list view; caching those would evict the handful of large objects the cache
 *   exists for and replace them with pictures nobody will ask the server about again.
 *
 * It is a **required argument rather than a default** so a new call site has to answer it, and so
 * every answer is greppable. It is not a property of the key: `readFullBytes` in
 * `offer-photo-generation.ts` is called both to compose a collage and to build the ZIP a browser
 * downloads, over the same photo.
 */
export type StorageAccess = "work" | "delivery";

/** What a backend holds under one prefix: the bytes and the number of objects (#2719). */
export interface StorageUsage {
  bytes: number;
  objects: number;
}

/** A file on its way in, in parts: where it will be, and what the backend calls the upload. */
export interface ArrivingObject {
  key: string;
  ref: string;
}

/** One part a backend holds of a file on its way in. Counted from 1. */
export interface HeldPart {
  part: number;
  sizeBytes: number;
  /** The backend's own word for it, handed back to {@link PartUploads.complete}. */
  tag?: string;
}

/**
 * How a backend takes a file from the browser itself, in parts and past the app where it can (#3579,
 * ADR-0011 §14). The object is at its key once every part is in and {@link complete} was called, and not
 * before. **Who asks does not learn who carries the bytes**: a backend that has no addresses of its own
 * answers null for one, and is handed what arrives at the app's.
 */
export interface PartUploads {
  /** How large every part but the last is, for a file whose upload begins now. */
  partBytes(): number;
  /** What to do where no part of `partBytes` gets through: smaller ones, or `"app"` for the way every
   * backend has, through the app. */
  otherwise(partBytes: number): number | "app";
  /** Begin, and answer what the backend calls the upload. */
  begin(key: string, mime: string): Promise<string>;
  /** Where the browser sends one part, for a while; null where that is the app. */
  address(file: ArrivingObject, part: number, sizeBytes: number): Promise<string | null>;
  /** Take a part that came to the app, as it comes in. Refuses one that is not `sizeBytes` long. */
  receive?(file: ArrivingObject, part: { part: number; start: number; sizeBytes: number }, body: Readable): Promise<void>;
  /** The parts that are there whole, or null when there is no such upload: completed, or given up. */
  held(file: ArrivingObject): Promise<HeldPart[] | null>;
  /** Make the object of these parts, which are all of it and in order. */
  complete(file: ArrivingObject, parts: readonly HeldPart[]): Promise<void>;
  /** Give it up, and what arrived of it. One that has ended already is not an error. */
  abort(file: ArrivingObject): Promise<void>;
}

/** A storage binding. Three implementations: filesystem, GCS (#138) and any S3-compatible store
 * (#3580); reads dispatch per-photo so they coexist, and any can be the active write backend. A
 * remote one is wrapped by the local cache (#591), which is why `backend` is the *inner* binding's identifier — that is the
 * value persisted in `storageBackend`, and a cache is not somewhere bytes live. */
export interface Storage {
  readonly backend: StorageBackend;
  /** How it takes a file from the browser itself. A backend without it is sent every file by the app. */
  readonly uploads?: PartUploads;
  /** Write bytes at `key`, creating any intermediate structure. Overwrites if present. A caller that
   * knows what the bytes are says so in `known`, and a backend that would otherwise forget the MD5 of a
   * large stream keeps it (#3581). */
  put(
    key: string,
    input: StorageInput,
    mime: string,
    access: StorageAccess,
    known?: StorageKnown
  ): Promise<void>;
  /** What is at `key`, without opening it. Throws if absent, as {@link get} does. */
  stat(key: string): Promise<StorageStat>;
  /** Open the bytes at `key` for reading. Throws if absent. */
  get(key: string, mime: string, access: StorageAccess): Promise<StorageObject>;
  /** Delete the bytes at `key`. Best-effort: absent keys are a no-op, not an error. */
  delete(key: string): Promise<void>;
  /** Move bytes from one key to another within this backend (staging → permanent). On
   * filesystem this is a cheap rename; the GCS binding pays a server-side-copy cost. */
  move(fromKey: string, toKey: string): Promise<void>;
  /** Duplicate the bytes at `fromKey` to `toKey` **within this backend**, leaving the source
   * where it is (#1134). Both backends already do this server-side — GCS with the same object
   * copy `move` is built on, the filesystem with `copyFile` — so the one caller that needs a
   * duplicate (`duplicatePhotoOntoStamp`, promoting a copy photo to its stamp) no longer has to
   * reach for `get` then `put` and stream every byte down and back up through this process.
   *
   * **Within this backend** is the whole of the contract, and it is why get-then-put survives at
   * that caller: there is no server-side path between two different backends, so a photo whose
   * recorded `storageBackend` is not the active write backend (write-one/read-many, ADR-0011)
   * still streams. That fallback is not dead code.
   *
   * It takes no {@link StorageAccess}, unlike `put` and `get`, and the omission is deliberate:
   * that argument exists so a caller says whether bytes crossing this process are wanted by the
   * server or by a browser, and a server-side copy moves no bytes through this process at all.
   * What the local cache does about its own entries is therefore the cache's decision and not a
   * caller's — `CachingStorage.copy` states it. */
  copy(fromKey: string, toKey: string): Promise<void>;
  /** How much is stored under `prefix` — every object whose key is `<prefix>/…` (#2719). A prefix
   * is a whole path segment, so `abc` never counts `abcd/…`; one with nothing under it answers
   * zeros rather than throwing. It reads what the backend holds, not what the database believes. */
  usage(prefix: string): Promise<StorageUsage>;
  /** Delete every object whose key is `<prefix>/…` (#2719) — a whole collection's bytes, when an
   * administrator deletes it. Best-effort like `delete`: nothing under the prefix is a no-op. */
  deletePrefix(prefix: string): Promise<void>;
  /** Resolve how the serving route should hand `key` to a client. */
  resolveUrl(key: string, mime: string): Promise<ResolveResult>;
  /** One-line, non-secret summary of this binding's effective config, for the startup log. */
  describe(): string;
  /** Quick connectivity/writability probe run at boot. Resolves if the backend looks usable;
   * throws (with a human-readable reason) otherwise. Must be cheap — no full object round-trip. */
  healthCheck(): Promise<void>;
}
