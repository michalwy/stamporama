import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "../../src/lib/db-handles";
import { getStorage, type Storage, type StorageStat } from "../../src/lib/storage";
import type { Direction } from "./args";
import { STORED_KINDS, type StoredFile, type StoredKind, type StoredRow } from "./kinds";

// Moving an installation's stored files from one storage to another, and checking that every row's
// files are where it says (#138, #3457, #3581; ADR-0011 §7 and §12, ADR-0094 §12). `command.ts` is the
// command line; this is its work, apart so that the integration suite can run it.
//
// The app may be running meanwhile, so nothing here trusts a row for longer than it has to:
//
// - a row is pointed at the target only once **every** file it names is there with the size and the MD5
//   of the original, and only if the row still names those files. A photo replaced or deleted during its
//   copy keeps what the app made of it, and the copies go again;
// - a file is deleted at the source only after that, and only when that was asked for. Nothing else is
//   written there, so a key that may only read is enough.

/** How many rows are moved or checked at once. */
const CONCURRENCY = 8;
const PAGE = 500;

export interface StoredFilesOptions {
  log?: (line: string) => void;
  storageFor?: (backend: string) => Storage;
  /** Only these rows of each model, and no model that is not named. For the integration suite, whose
   * files share one database; the command never passes it. */
  only?: Readonly<Record<string, readonly string[]>>;
}

/** What Prisma's delegates have in common, as far as this needs it. */
interface Rows {
  findMany(args: object): Promise<StoredRow[]>;
  updateMany(args: object): Promise<{ count: number }>;
  count(args: object): Promise<number>;
}

/** The rows of a kind that belong together: one collection's, or the administration's. */
interface Share {
  rows: Rows;
  where: object;
}

/** A kind's rows, one collection after another. The handles reach no further than one at a time. The closed
 *  ones too (#3485): one that is restored needs its files where the others have theirs. */
async function sharesOf(kind: StoredKind): Promise<Share[]> {
  const name = kind.model[0]!.toLowerCase() + kind.model.slice(1);
  const rowsOn = (handle: object) => (handle as Record<string, Rows>)[name]!;
  const { of } = kind;
  if (!of) return [{ rows: rowsOn(instanceTaskDb("administration")), where: {} }];
  const collections = await instanceTaskDb("background_work", CLOSED_TOO).collection.findMany({ orderBy: { id: "asc" }, select: { id: true } });
  return collections.map(({ id }) => ({ rows: rowsOn(collectionDb(id, CLOSED_TOO)), where: of(id) }));
}

/** How many of a kind's rows `where` finds. */
async function countRows(shares: readonly Share[], where: object): Promise<number> {
  let found = 0;
  for (const share of shares) found += await share.rows.count({ where: { AND: [share.where, where] } });
  return found;
}

function selectOf(kind: StoredKind): Record<string, true> {
  return Object.fromEntries(["id", "storageBackend", ...kind.columns].map((name) => [name, true]));
}

/** The row exactly as it was read. */
function asRead(kind: StoredKind, row: StoredRow): Record<string, unknown> {
  return Object.fromEntries(
    ["id", "storageBackend", ...kind.columns].map((name) => [name, row[name]])
  );
}

function whereOf(kind: StoredKind, options: StoredFilesOptions, backend?: string): object {
  return {
    AND: [
      kind.where ?? {},
      backend ? { storageBackend: backend } : {},
      options.only ? { id: { in: [...(options.only[kind.model] ?? [])] } } : {},
    ],
  };
}

/** Run `work` over a kind's rows, a page at a time and a few at once. */
async function eachRow(
  kind: StoredKind,
  shares: readonly Share[],
  where: object,
  work: (row: StoredRow, rows: Rows) => Promise<void>
): Promise<void> {
  for (const share of shares) {
    await eachRowOf(kind, share.rows, { AND: [share.where, where] }, (row) => work(row, share.rows));
  }
}

async function eachRowOf(
  kind: StoredKind,
  rows: Rows,
  where: object,
  work: (row: StoredRow) => Promise<void>
): Promise<void> {
  let after: string | null = null;
  for (;;) {
    const page: StoredRow[] = await rows.findMany({
      where: { AND: [where, after === null ? {} : { id: { gt: after } }] },
      orderBy: { id: "asc" },
      take: PAGE,
      select: selectOf(kind),
    });
    if (page.length === 0) return;
    after = page[page.length - 1]!.id;
    const queue = [...page];
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) await work(row);
      })
    );
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Whether a backend said there is no such file, rather than that it could not say. */
function isAbsent(err: unknown): boolean {
  const said = err as { code?: unknown; name?: unknown } | null;
  return said?.code === "ENOENT" || said?.code === 404 || said?.code === "404" || said?.name === "NoSuchKey";
}

/** What is there, or `null` when nothing is. */
async function statOf(storage: Storage, file: StoredFile): Promise<StorageStat | null> {
  try {
    return await storage.stat(file.key);
  } catch (err) {
    if (isAbsent(err)) return null;
    throw err;
  }
}

/** The MD5 of a file's bytes, by reading them. `delivery` (#591): filling the local cache with every file
 * as it went past would evict the working set to hold a backlog nobody asked for. */
async function md5Of(storage: Storage, file: StoredFile): Promise<string> {
  const { stream } = await storage.get(file.key, file.mime, "delivery");
  const hash = createHash("md5");
  await pipeline(stream, async (chunks) => {
    for await (const chunk of chunks) hash.update(chunk as Buffer);
  });
  return hash.digest("hex");
}

/** How a copy differs from its original. */
interface Difference {
  what: "missing" | "size" | "content";
  detail: string;
}

/** Compare a copy with what is known of its original. The bytes are read only where the backend cannot
 * say their MD5, or says another: with some settings a store's tag looks like one and is not. */
async function differenceOf(
  storage: Storage,
  file: StoredFile,
  original: { sizeBytes: number; md5: string }
): Promise<Difference | null> {
  const copy = await statOf(storage, file);
  if (!copy) return { what: "missing", detail: "not there" };
  if (copy.sizeBytes !== original.sizeBytes) {
    return { what: "size", detail: `${copy.sizeBytes} B, the original has ${original.sizeBytes} B` };
  }
  if (copy.md5 === original.md5 || (await md5Of(storage, file)) === original.md5) return null;
  return { what: "content", detail: "as long as the original, and not the same" };
}

// ── Moving ────────────────────────────────────────────────────────────────────────────────────

export interface KindMoved {
  model: string;
  label: string;
  moved: number;
  failed: number;
  /** Rows the app changed or deleted while their files were being copied. */
  changed: number;
  /** Rows still at the source when the kind was done. In a dry run, what would move. */
  left: number;
  /** Rows whose files were copied and that stay where they are, as `copyOnly` asks. */
  copied: number;
  /** Files that were sent, and files that were there already. */
  filesSent: number;
  filesThere: number;
}

export interface MoveOptions extends StoredFilesOptions {
  /** From disk to Google Cloud Storage when it is not said. */
  direction?: Direction;
  dryRun?: boolean;
  /** Copy and check, and point no row anywhere. The move that follows sends only what is new. */
  copyOnly?: boolean;
  deleteSource?: boolean;
}

const DISK_TO_GCS: Direction = { from: "filesystem", to: "gcs" };

/** A file is sent again once when its copy is not what it should be. The second time its MD5 is read off
 * its bytes, whatever the source said. */
const ATTEMPTS = 2;

export async function moveStoredFiles(options: MoveOptions = {}): Promise<KindMoved[]> {
  const log = options.log ?? (() => {});
  const { from } = options.direction ?? DISK_TO_GCS;
  const results: KindMoved[] = [];
  for (const kind of STORED_KINDS) {
    const where = whereOf(kind, options, from);
    const shares = await sharesOf(kind);
    const result: KindMoved = {
      model: kind.model,
      label: kind.label,
      moved: 0,
      failed: 0,
      changed: 0,
      left: await countRows(shares, where),
      copied: 0,
      filesSent: 0,
      filesThere: 0,
    };
    results.push(result);
    if (result.left === 0) continue;
    log(`${kind.label}: ${result.left} row(s) on ${from}`);

    if (options.dryRun) {
      await eachRow(kind, shares, where, async (row) => {
        log(`  would ${options.copyOnly ? "copy" : "move"} ${kind.model} ${row.id} (${kind.files(row).map((f) => f.key).join(", ")})`);
      });
      continue;
    }

    const done = options.copyOnly ? "copied" : "moved";
    await eachRow(kind, shares, where, async (row, rows) => {
      try {
        if (await moveRow(kind, rows, row, options, result, log)) {
          result[done] += 1;
          log(`  ${done} ${kind.model} ${row.id} (${result[done]}/${result.left})`);
        } else {
          result.changed += 1;
          log(`  left ${kind.model} ${row.id}: it changed while it was being copied`);
        }
      } catch (err) {
        result.failed += 1;
        log(`  FAILED ${kind.model} ${row.id}: ${message(err)}`);
      }
    });
    result.left = await countRows(shares, where);
  }
  return results;
}

/** Copy a row's files, check them, point the row at them. `false` when the row was not the same any
 * more by then. */
async function moveRow(
  kind: StoredKind,
  rows: Rows,
  row: StoredRow,
  options: MoveOptions,
  counts: KindMoved,
  log: (line: string) => void
): Promise<boolean> {
  const storageFor = options.storageFor ?? getStorage;
  const direction = options.direction ?? DISK_TO_GCS;
  const from = storageFor(direction.from);
  const to = storageFor(direction.to);
  const files = kind.files(row);

  for (const file of files) {
    const { sent, sizeBytes } = await copyFile(from, to, file);
    counts[sent ? "filesSent" : "filesThere"] += 1;
    if (file.expectedBytes !== null && file.expectedBytes !== sizeBytes) {
      log(
        `  note: ${file.key} has ${sizeBytes} B on ${direction.from} and its row says ` +
          `${file.expectedBytes} B; copied as it is`
      );
    }
  }

  const same = options.copyOnly
    ? await rows.count({ where: asRead(kind, row) })
    : (await rows.updateMany({ where: asRead(kind, row), data: { storageBackend: direction.to } })).count;
  if (same === 0) {
    await dropCopies(kind, rows, row, files, to);
    return false;
  }

  if (options.deleteSource) {
    for (const file of files) {
      await from.delete(file.key).catch((err: unknown) => {
        log(`  note: ${file.key} was moved but could not be deleted from ${direction.from}: ${message(err)}`);
      });
    }
  }
  return true;
}

/** Bring one file over, unless it is there already. Throws when what arrived is not the original. */
async function copyFile(
  from: Storage,
  to: Storage,
  file: StoredFile
): Promise<{ sent: boolean; sizeBytes: number }> {
  const { sizeBytes, md5: said } = await from.stat(file.key);
  for (let attempt = 1; ; attempt += 1) {
    try {
      const original = { sizeBytes, md5: (attempt === 1 && said) || (await md5Of(from, file)) };
      if (!(await differenceOf(to, file, original))) return { sent: attempt > 1, sizeBytes };
      const { stream } = await from.get(file.key, file.mime, "delivery");
      await to.put(file.key, stream, file.mime, "delivery", original);
      const wrong = await differenceOf(to, file, original);
      if (wrong) throw new Error(`the copy of ${file.key} is wrong: ${wrong.detail}`);
      return { sent: true, sizeBytes };
    } catch (err) {
      if (attempt === ATTEMPTS || isAbsent(err)) throw err;
    }
  }
}

/** The row changed under its copies, so nothing names them — unless another run of this command
 * moved the row first, and then they are the row's files. */
async function dropCopies(
  kind: StoredKind,
  rows: Rows,
  row: StoredRow,
  files: readonly StoredFile[],
  to: Storage
): Promise<void> {
  const [now] = await rows.findMany({ where: { id: row.id }, select: selectOf(kind) });
  const inUse = new Set(
    now?.storageBackend === to.backend ? kind.files(now).map((file) => file.key) : []
  );
  for (const file of files) {
    if (!inUse.has(file.key)) await to.delete(file.key).catch(() => {});
  }
}

// ── Checking ──────────────────────────────────────────────────────────────────────────────────

export interface FileProblem {
  id: string;
  backend: string;
  key: string;
  /** Findings about the file, or `unchecked`: a backend that did not answer. */
  what: Difference["what"] | "unchecked";
  detail: string;
}

export interface KindChecked {
  model: string;
  label: string;
  rows: number;
  files: number;
  /** How many rows name each backend. */
  rowsOn: Record<string, number>;
  /** With `compare`: files that were compared, and files with no original left to compare with. */
  compared: number;
  noOriginal: number;
  problems: FileProblem[];
}

export interface CheckOptions extends StoredFilesOptions {
  /** Compare the content too: every file of a row on either of the two, as it is at `to`, with the same
   * file at `from`. So it can be asked before the rows are moved and after. */
  compare?: Direction;
}

/** Compare every row with what is stored, on whichever backend it names. Changes nothing. */
export async function checkStoredFiles(options: CheckOptions = {}): Promise<KindChecked[]> {
  const log = options.log ?? (() => {});
  const results: KindChecked[] = [];
  for (const kind of STORED_KINDS) {
    const result: KindChecked = {
      model: kind.model,
      label: kind.label,
      rows: 0,
      files: 0,
      rowsOn: {},
      compared: 0,
      noOriginal: 0,
      problems: [],
    };
    results.push(result);
    await eachRow(kind, await sharesOf(kind), whereOf(kind, options), async (read, rows) => {
      let row = read;
      let checked = await checkRow(kind, row, options);
      if (checked.problems.length > 0) {
        // The app may have replaced or deleted it since the page was read: look at it as it is now.
        const [now] = await rows.findMany({
          where: { AND: [kind.where ?? {}, { id: row.id }] },
          select: selectOf(kind),
        });
        if (!now) return;
        row = now;
        checked = await checkRow(kind, row, options);
      }
      result.rows += 1;
      result.files += kind.files(row).length;
      result.rowsOn[row.storageBackend] = (result.rowsOn[row.storageBackend] ?? 0) + 1;
      result.compared += checked.compared;
      result.noOriginal += checked.noOriginal;
      result.problems.push(...checked.problems);
      for (const p of checked.problems) {
        log(`  ${p.what.toUpperCase()} ${kind.model} ${p.id}: ${p.key} on ${p.backend} (${p.detail})`);
      }
    });
    log(
      `${kind.label}: ${result.rows} row(s), ${result.files} file(s), ` +
        `${result.problems.length} problem(s)` +
        Object.entries(result.rowsOn).map(([backend, rows]) => `, ${rows} row(s) on ${backend}`).join("")
    );
  }
  return results;
}

async function checkRow(
  kind: StoredKind,
  row: StoredRow,
  options: CheckOptions
): Promise<{ problems: FileProblem[]; compared: number; noOriginal: number }> {
  const storageFor = options.storageFor ?? getStorage;
  const { compare } = options;
  const comparing = compare && [compare.from, compare.to].some((backend) => backend === row.storageBackend);
  const problems: FileProblem[] = [];
  let compared = 0;
  let noOriginal = 0;
  for (const file of kind.files(row)) {
    const at = { id: row.id, backend: row.storageBackend, key: file.key };
    try {
      const { sizeBytes: size } = await storageFor(row.storageBackend).stat(file.key);
      if (file.expectedBytes !== null && size !== file.expectedBytes) {
        problems.push({ ...at, what: "size", detail: `${size} B, expected ${file.expectedBytes} B` });
        continue;
      }
      if (size === 0) {
        problems.push({ ...at, what: "size", detail: "empty" });
        continue;
      }
    } catch (err) {
      problems.push({ ...at, what: isAbsent(err) ? "missing" : "unchecked", detail: message(err) });
      continue;
    }
    if (!comparing) continue;
    try {
      const from = storageFor(compare.from);
      const to = storageFor(compare.to);
      const original = await statOf(from, file);
      if (!original) {
        noOriginal += 1;
        continue;
      }
      const { sizeBytes, md5 } = original;
      let wrong = await differenceOf(to, file, { sizeBytes, md5: md5 ?? (await md5Of(from, file)) });
      if (wrong?.what === "content" && md5) {
        wrong = await differenceOf(to, file, { sizeBytes, md5: await md5Of(from, file) });
      }
      compared += 1;
      if (wrong) problems.push({ ...at, backend: compare.to, ...wrong });
    } catch (err) {
      problems.push({ ...at, backend: compare.to, what: "unchecked", detail: message(err) });
    }
  }
  return { problems, compared, noOriginal };
}
