import { CLOSED_TOO, collectionDb, instanceTaskDb } from "../../src/lib/db-handles";
import { getStorage, type Storage } from "../../src/lib/storage";
import { STORED_KINDS, type StoredFile, type StoredKind, type StoredRow } from "./kinds";

// Moving an installation's stored files from disk to a bucket, and checking that every row's files
// are where it says (#138, #3457; ADR-0011 §7, ADR-0094 §12). `migrate-photos-to-gcs.ts` is the
// command; this is its work, apart so that the integration suite can run it.
//
// The app may be running meanwhile, so nothing here trusts a row for longer than it has to:
//
// - a row is pointed at the bucket only once **every** file it names is there, as long as the one on
//   disk, and only if the row still names those files. A photo replaced or deleted during its copy
//   keeps what the app made of it, and the copies go again;
// - a file on disk is deleted only after that, when no row names it any more.

/** How many rows are moved or checked at once. */
const CONCURRENCY = 4;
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

/** A stored file's size. Opens it and reads nothing: a remote binding asks for the bytes only when
 * its stream is read. */
async function sizeOf(storage: Storage, file: StoredFile): Promise<number> {
  const object = await storage.get(file.key, file.mime, "delivery");
  object.stream.destroy();
  return object.sizeBytes;
}

// ── Moving ────────────────────────────────────────────────────────────────────────────────────

export interface KindMoved {
  model: string;
  label: string;
  moved: number;
  failed: number;
  /** Rows the app changed or deleted while their files were being copied. */
  changed: number;
  /** Rows still on disk when the kind was done. In a dry run, what would move. */
  left: number;
}

export interface MoveOptions extends StoredFilesOptions {
  dryRun?: boolean;
  deleteSource?: boolean;
}

const FROM = "filesystem";
const TO = "gcs";

export async function moveStoredFiles(options: MoveOptions = {}): Promise<KindMoved[]> {
  const log = options.log ?? (() => {});
  const results: KindMoved[] = [];
  for (const kind of STORED_KINDS) {
    const where = whereOf(kind, options, FROM);
    const shares = await sharesOf(kind);
    const result: KindMoved = {
      model: kind.model,
      label: kind.label,
      moved: 0,
      failed: 0,
      changed: 0,
      left: await countRows(shares, where),
    };
    results.push(result);
    if (result.left === 0) continue;
    log(`${kind.label}: ${result.left} on disk`);

    if (options.dryRun) {
      await eachRow(kind, shares, where, async (row) => {
        log(`  would move ${kind.model} ${row.id} (${kind.files(row).map((f) => f.key).join(", ")})`);
      });
      continue;
    }

    await eachRow(kind, shares, where, async (row, rows) => {
      try {
        if (await moveRow(kind, rows, row, options, log)) {
          result.moved += 1;
          log(`  moved ${kind.model} ${row.id} (${result.moved}/${result.left})`);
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
  log: (line: string) => void
): Promise<boolean> {
  const storageFor = options.storageFor ?? getStorage;
  const from = storageFor(FROM);
  const to = storageFor(TO);
  const files = kind.files(row);

  // `delivery` on both halves (#591): a move is a byte copy, and filling the local cache with every
  // file as it went past would evict the working set to hold a backlog nobody asked for.
  for (const file of files) {
    const source = await from.get(file.key, file.mime, "delivery");
    await to.put(file.key, source.stream, file.mime, "delivery");
    const copied = await sizeOf(to, file);
    if (copied !== source.sizeBytes) {
      throw new Error(`the copy of ${file.key} has ${copied} B and the original ${source.sizeBytes} B`);
    }
    if (file.expectedBytes !== null && file.expectedBytes !== source.sizeBytes) {
      log(
        `  note: ${file.key} has ${source.sizeBytes} B on disk and its row says ` +
          `${file.expectedBytes} B; moved as it is`
      );
    }
  }

  const { count } = await rows.updateMany({
    where: asRead(kind, row),
    data: { storageBackend: TO },
  });
  if (count === 0) {
    await dropCopies(kind, rows, row, files, to);
    return false;
  }

  if (options.deleteSource) {
    for (const file of files) {
      await from.delete(file.key).catch((err: unknown) => {
        log(`  note: ${file.key} was moved but could not be deleted from disk: ${message(err)}`);
      });
    }
  }
  return true;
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
    now?.storageBackend === TO ? kind.files(now).map((file) => file.key) : []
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
  /** `missing` and `size` are findings about the file; `unchecked` is a backend that did not answer. */
  what: "missing" | "size" | "unchecked";
  detail: string;
}

export interface KindChecked {
  model: string;
  label: string;
  rows: number;
  files: number;
  /** Rows whose files are on disk. */
  onDisk: number;
  problems: FileProblem[];
}

/** Compare every row with what is stored, on whichever backend it names. Changes nothing. */
export async function checkStoredFiles(options: StoredFilesOptions = {}): Promise<KindChecked[]> {
  const log = options.log ?? (() => {});
  const results: KindChecked[] = [];
  for (const kind of STORED_KINDS) {
    const result: KindChecked = {
      model: kind.model,
      label: kind.label,
      rows: 0,
      files: 0,
      onDisk: 0,
      problems: [],
    };
    results.push(result);
    await eachRow(kind, await sharesOf(kind), whereOf(kind, options), async (read, rows) => {
      let row = read;
      let problems = await checkRow(kind, row, options);
      if (problems.length > 0) {
        // The app may have replaced or deleted it since the page was read: look at it as it is now.
        const [now] = await rows.findMany({
          where: { AND: [kind.where ?? {}, { id: row.id }] },
          select: selectOf(kind),
        });
        if (!now) return;
        row = now;
        problems = await checkRow(kind, row, options);
      }
      result.rows += 1;
      result.files += kind.files(row).length;
      if (row.storageBackend === FROM) result.onDisk += 1;
      result.problems.push(...problems);
      for (const p of problems) {
        log(`  ${p.what.toUpperCase()} ${kind.model} ${p.id}: ${p.key} on ${p.backend} (${p.detail})`);
      }
    });
    log(
      `${kind.label}: ${result.rows} row(s), ${result.files} file(s), ` +
        `${result.problems.length} problem(s), ${result.onDisk} row(s) on disk`
    );
  }
  return results;
}

async function checkRow(
  kind: StoredKind,
  row: StoredRow,
  options: StoredFilesOptions
): Promise<FileProblem[]> {
  const problems: FileProblem[] = [];
  for (const file of kind.files(row)) {
    const at = { id: row.id, backend: row.storageBackend, key: file.key };
    try {
      const size = await sizeOf((options.storageFor ?? getStorage)(row.storageBackend), file);
      if (file.expectedBytes !== null && size !== file.expectedBytes) {
        problems.push({ ...at, what: "size", detail: `${size} B, expected ${file.expectedBytes} B` });
      } else if (size === 0) {
        problems.push({ ...at, what: "size", detail: "empty" });
      }
    } catch (err) {
      problems.push({ ...at, what: isAbsent(err) ? "missing" : "unchecked", detail: message(err) });
    }
  }
  return problems;
}
