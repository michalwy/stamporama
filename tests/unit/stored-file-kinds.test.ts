import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import packageJson from "../../package.json";
import { NOT_MOVED, STORED_KINDS, type StoredRow } from "../../scripts/stored-files/kinds";
import { parseArgs } from "../../scripts/stored-files/args";
import { readPrismaSchema } from "../fixtures/prisma-schema";

// The command that moves an installation's files to a bucket has to know every kind there is (#3457):
// one it does not know stays on a disk its owner has been told is free to go. So the schema is asked.

/** Every model with its scalar columns, read off the schema's text. */
function models(): Map<string, Map<string, string>> {
  const found = new Map<string, Map<string, string>>();
  for (const [, name, body] of readPrismaSchema().matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)) {
    const columns = new Map<string, string>();
    for (const [, column, type] of body!.matchAll(/^ {2}(\w+) +(\w+[?[\]]*)/gm)) {
      columns.set(column!, type!);
    }
    found.set(name!, columns);
  }
  return found;
}

describe("the kinds of stored files the mover knows (#3457)", () => {
  const schema = models();

  it("are every model that names a storage backend, moved or left on purpose", () => {
    const naming = [...schema].filter(([, columns]) => columns.has("storageBackend")).map(([name]) => name);
    assert.ok(naming.includes("Photo"), "the schema is being read");
    assert.deepEqual(
      [...STORED_KINDS.map((kind) => kind.model), ...Object.keys(NOT_MOVED)].sort(),
      naming.sort(),
      "a model with a storage backend belongs in scripts/stored-files/kinds.ts"
    );
  });

  it("read every column of theirs that names a file, and only columns there are", () => {
    for (const kind of STORED_KINDS) {
      const columns = schema.get(kind.model)!;
      const keys = [...columns.keys()].filter((name) => /Key$/.test(name));
      assert.ok(keys.includes("storageKey"), kind.model);
      for (const key of keys) {
        assert.ok(kind.columns.includes(key), `${kind.model}.${key} names a file the mover would leave`);
      }
      for (const column of [...kind.columns, ...Object.keys(kind.where ?? {})]) {
        assert.ok(columns.has(column), `${kind.model}.${column} is not in the schema`);
      }
    }
  });

  it("name each file under its own key, and the size where a column says it", () => {
    const row = (model: string, values: Record<string, unknown>) =>
      STORED_KINDS.find((kind) => kind.model === model)!.files({
        id: "x",
        storageBackend: "filesystem",
        ...values,
      } as StoredRow);

    assert.deepEqual(row("Photo", { storageKey: "c/p", mime: "image/png", sizeBytes: 9 }), [
      { key: "c/p/full.png", mime: "image/png", expectedBytes: 9 },
      { key: "c/p/thumb.png", mime: "image/png", expectedBytes: null },
    ]);
    const scan = { storageKey: "c/sheets/s", mime: "image/jpeg", sizeBytes: 9, width: 2049, height: 4096 };
    assert.deepEqual(row("ScanSheet", { ...scan, piecesBytes: null }), [
      { key: "c/sheets/s/original.jpg", mime: "image/jpeg", expectedBytes: 9 },
      { key: "c/sheets/s/view.jpg", mime: "image/jpeg", expectedBytes: null },
    ]);
    assert.deepEqual(
      row("ScanSheet", { ...scan, mime: "image/png", piecesBytes: 5 }).slice(2),
      [0, 1, 2, 3].map((i) => ({ key: `c/sheets/s/pieces/${i}.jpg`, mime: "image/jpeg", expectedBytes: null }))
    );
    const pdf = { storageKey: "c/sale/1/original.pdf", thumbKey: null, contentType: "application/pdf", sizeBytes: 9 };
    assert.deepEqual(row("SaleAttachment", pdf), [
      { key: "c/sale/1/original.pdf", mime: "application/pdf", expectedBytes: 9 },
    ]);
    const svg = { storageKey: "c/a/original.svg", rasterKey: "c/a/raster.png", contentType: "image/svg+xml", sizeBytes: 9 };
    assert.deepEqual(
      row("AlbumPicture", svg).map((file) => [file.key, file.mime]),
      [["c/a/original.svg", "image/svg+xml"], ["c/a/raster.png", "image/png"]]
    );
  });
});

describe("the mover's command line (#3457)", () => {
  const gcs = { from: "filesystem", to: "gcs" } as const;
  const nothing = { dryRun: false, copyOnly: false, deleteSource: false, verify: false, content: false };

  it("moves when asked nothing, and takes its options", () => {
    assert.deepEqual(parseArgs([], gcs), { direction: gcs, ...nothing });
    assert.equal(parseArgs(["--", "--dry-run"], gcs).dryRun, true);
    assert.equal(parseArgs(["--delete-source"], gcs).deleteSource, true);
    assert.equal(parseArgs(["--copy-only"], gcs).copyOnly, true);
    assert.equal(parseArgs(["--verify"], gcs).verify, true);
    assert.equal(parseArgs(["--verify", "--content"], gcs).content, true);
  });

  it("is told both storages, unless it only looks (#3581)", () => {
    const direction = { from: "s3", to: "gcs" };
    assert.deepEqual(parseArgs(["--to", "gcs", "--from", "s3"]), { direction, ...nothing });
    assert.deepEqual(parseArgs(["--verify"]), { direction: null, ...nothing, verify: true });
    assert.throws(() => parseArgs([]), /both --from and --to/);
    assert.throws(() => parseArgs(["--from", "s3"]), /both --from and --to/);
    assert.throws(() => parseArgs(["--verify", "--content"]), /both --from and --to/);
    assert.throws(() => parseArgs(["--from", "s3", "--to", "s3"]), /the same storage/);
    assert.throws(() => parseArgs(["--from", "disk", "--to", "s3"]), /--from takes one of/);
    assert.throws(() => parseArgs(["--from", "s3", "--to"]), /--to takes one of/);
    assert.throws(() => parseArgs(["--from", "s3"], gcs), /unknown argument --from/);
  });

  it("refuses what it does not know rather than move files on a typo", () => {
    assert.throws(() => parseArgs(["--dryrun"], gcs), /unknown argument --dryrun/);
    assert.throws(() => parseArgs(["--verify", "--delete-source"], gcs), /only looks/);
    assert.throws(() => parseArgs(["--copy-only", "--delete-source"], gcs), /cannot be deleted/);
    assert.throws(() => parseArgs(["--content"], gcs), /goes with --verify/);
  });
});

describe("the mover's commands as they are run", () => {
  // A module they import may refuse to be loaded outside the app, and only starting them shows it.
  for (const name of ["files:move", "photos:migrate:gcs"] as const) {
    it(`${name} gets as far as reading its command line`, () => {
      const { status, stderr } = spawnSync("sh", ["-c", `${packageJson.scripts[name]} --dryrun`], {
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: "postgresql://nobody@127.0.0.1:1/nothing" },
      });
      assert.match(stderr, /fatal: unknown argument --dryrun/);
      assert.equal(status, 1);
    });
  }
});
