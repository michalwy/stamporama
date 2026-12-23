import { constants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { fallbackUploadChunkBytes, resolveUploadChunkBytes } from "../upload-chunk-rules";
import type {
  ArrivingObject,
  HeldPart,
  PartUploads,
  Storage,
  StorageInput,
  StorageObject,
  StorageStat,
  StorageUsage,
  ResolveResult,
} from "./types";

/** Root of the filesystem storage, a mounted Docker volume in production. Configured via
 * `STAMPORAMA_DATA_DIR` (default `/data`), falling back to `./.data` for local dev where
 * `/data` is typically not writable. Documented in docker-compose.prod.yml + the installer. */
export function dataDir(): string {
  const configured = process.env.STAMPORAMA_DATA_DIR?.trim();
  if (configured) return configured;
  return process.env.NODE_ENV === "production"
    ? "/data"
    : path.join(process.cwd(), ".data");
}

/** All photo bytes live under `<dataDir>/photos/…`, keeping the volume namespaced in case
 * other on-disk data lands here later. */
function photosRoot(): string {
  return path.join(dataDir(), "photos");
}

/** Resolve a storage key to an absolute path, guarding against traversal: the resolved path
 * must stay within the photos root. Keys are app-generated (never user input), so this is a
 * belt-and-braces check rather than the primary defense. */
function keyToPath(key: string): string {
  const root = photosRoot();
  const resolved = path.resolve(root, key);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Storage key escapes root: ${key}`);
  }
  return resolved;
}

/** The directory a prefix names. Never the photos root itself: an empty prefix would measure — or
 * delete — every collection's bytes at once, and no caller means that. */
function prefixToPath(prefix: string): string {
  const resolved = keyToPath(prefix);
  if (prefix.trim().length === 0 || resolved === photosRoot()) {
    throw new Error("A storage prefix must name something under the root.");
  }
  return resolved;
}

/** Where a file on its way in is written, beside its place: the file itself, and one empty file for each
 * part that is in it whole, named `<part>-<bytes>`. */
function arrivingDir(key: string): string {
  return `${keyToPath(key)}.arriving`;
}

const ARRIVING = "file";

/**
 * Files a browser sends in parts, on this disk (#3579). The addresses are the app's own, so
 * {@link receive} takes what comes to them. Every part is written straight to its place in one file, as it
 * arrives and in any order, so nothing has to be joined, and a part counts only once it is there whole.
 */
class ArrivingFiles implements PartUploads {
  /** The operator's dial for what their proxy passes (#590), as for every file that goes through the app. */
  partBytes(): number {
    return resolveUploadChunkBytes(process.env.STAMPORAMA_UPLOAD_CHUNK_KB);
  }

  otherwise(partBytes: number): number {
    return Math.min(partBytes, fallbackUploadChunkBytes(process.env.STAMPORAMA_UPLOAD_CHUNK_KB) ?? partBytes);
  }

  async begin(key: string): Promise<string> {
    await mkdir(arrivingDir(key), { recursive: true });
    return "disk";
  }

  async address(): Promise<null> {
    return null;
  }

  async receive(
    { key }: ArrivingObject,
    { part, start, sizeBytes }: { part: number; start: number; sizeBytes: number },
    body: Readable
  ): Promise<void> {
    const dir = arrivingDir(key);
    let arrived = 0;
    await pipeline(
      body,
      async function* (pieces: AsyncIterable<Buffer>) {
        for await (const piece of pieces) {
          arrived += piece.byteLength;
          if (arrived > sizeBytes) throw new Error(`Part ${part} is longer than ${sizeBytes} B.`);
          yield piece;
        }
        if (arrived < sizeBytes) throw new Error(`Part ${part} broke off after ${arrived} of ${sizeBytes} B.`);
      },
      // Made by whichever part comes first, and never emptied by another.
      createWriteStream(path.join(dir, ARRIVING), { flags: constants.O_WRONLY | constants.O_CREAT, start } as never)
    );
    await writeFile(path.join(dir, `${part}-${sizeBytes}`), "");
  }

  async held({ key }: ArrivingObject): Promise<HeldPart[] | null> {
    const names = await readdir(arrivingDir(key)).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (!names) return null;
    return names
      .map((name) => /^(\d+)-(\d+)$/.exec(name))
      .filter((name) => name !== null)
      .map(([, part, sizeBytes]) => ({ part: Number(part), sizeBytes: Number(sizeBytes) }));
  }

  async complete({ key }: ArrivingObject): Promise<void> {
    await rename(path.join(arrivingDir(key), ARRIVING), keyToPath(key)).catch(async (err: NodeJS.ErrnoException) => {
      // Put in its place before, by a completion that got no further.
      if (err.code !== "ENOENT") throw err;
      await stat(keyToPath(key));
    });
    await rm(arrivingDir(key), { recursive: true, force: true });
  }

  async abort({ key }: ArrivingObject): Promise<void> {
    await rm(arrivingDir(key), { recursive: true, force: true });
  }
}

/** Filesystem storage binding (#112, ADR-0011). Async + streaming throughout; `resolveUrl`
 * always returns `{ kind: "stream" }` so the collection-scoped route pipes bytes itself. */
export class FilesystemStorage implements Storage {
  readonly backend = "filesystem" as const;
  readonly uploads: PartUploads = new ArrivingFiles();

  // `mime` is part of the Storage contract (a GCS binding sets Content-Type on write) but the
  // filesystem binding doesn't need it, so it's omitted here — structural typing still matches.
  async put(key: string, input: StorageInput): Promise<void> {
    const filePath = keyToPath(key);
    await mkdir(path.dirname(filePath), { recursive: true });
    if (Buffer.isBuffer(input)) {
      await writeFile(filePath, input);
    } else {
      // Stream to disk without buffering the whole object in memory.
      await pipeline(input, createWriteStream(filePath));
    }
  }

  async stat(key: string): Promise<StorageStat> {
    return { sizeBytes: (await stat(keyToPath(key))).size, md5: null };
  }

  async get(key: string, mime: string): Promise<StorageObject> {
    const filePath = keyToPath(key);
    const info = await stat(filePath);
    return {
      stream: createReadStream(filePath),
      sizeBytes: info.size,
      mime,
    };
  }

  async delete(key: string): Promise<void> {
    // Best-effort: absent bytes are a no-op. `rm` with `force` swallows ENOENT.
    await rm(keyToPath(key), { force: true });
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const from = keyToPath(fromKey);
    const to = keyToPath(toKey);
    await mkdir(path.dirname(to), { recursive: true });
    try {
      await rename(from, to);
    } catch (err) {
      // rename fails across devices/mounts (EXDEV); fall back to copy + delete.
      if ((err as NodeJS.ErrnoException).code === "EXDEV") {
        await copyFile(from, to);
        await rm(from, { force: true });
        return;
      }
      throw err;
    }
  }

  /** A copy on this backend is a file copy, and there is nothing cheaper available: the bytes
   * are already on this disk, so no round trip is saved and none was ever paid (#1134). It
   * exists so that the caller does not have to know which backend it is talking to — the whole
   * point of this interface — and so that the GCS binding, where the saving is real, is reached
   * through a method every binding has. */
  async copy(fromKey: string, toKey: string): Promise<void> {
    const from = keyToPath(fromKey);
    const to = keyToPath(toKey);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }

  /** Walk the directory the prefix names. A file that goes while it is being measured is skipped:
   * the figure is a reading of a live disk, not a transaction. A directory's entries are measured
   * together rather than one `stat` after another (#2731) — a collection holds thousands of files,
   * and waiting on each in turn is what made `/admin` slow. */
  async usage(prefix: string): Promise<StorageUsage> {
    const total: StorageUsage = { bytes: 0, objects: 0 };
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      await Promise.all(
        entries.map(async (entry) => {
          const entryPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(entryPath);
          } else if (entry.isFile()) {
            const info = await stat(entryPath).catch(() => null);
            if (info) {
              total.bytes += info.size;
              total.objects += 1;
            }
          }
        })
      );
    };
    await walk(prefixToPath(prefix));
    return total;
  }

  async deletePrefix(prefix: string): Promise<void> {
    await rm(prefixToPath(prefix), { recursive: true, force: true });
  }

  async resolveUrl(key: string, mime: string): Promise<ResolveResult> {
    return { kind: "stream", object: await this.get(key, mime) };
  }

  describe(): string {
    return `filesystem (dataDir=${dataDir()})`;
  }

  async healthCheck(): Promise<void> {
    // Prove the photos root is creatable and writable — the actual failure operators hit is a
    // volume that isn't mounted or is read-only. Write and delete a tiny probe file.
    const root = photosRoot();
    await mkdir(root, { recursive: true });
    const probe = path.join(root, ".health-probe");
    await writeFile(probe, "ok");
    await rm(probe, { force: true });
  }
}

/** Bridge a Node `Readable` to a web `ReadableStream` for a Next route `Response` body. */
export function toWebStream(nodeStream: Readable): ReadableStream {
  return Readable.toWeb(nodeStream) as ReadableStream;
}
