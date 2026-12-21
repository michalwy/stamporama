import { describe, it } from "node:test";
import assert from "node:assert/strict";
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
    assert.deepEqual(row("ScanSheet", { storageKey: "c/sheets/s", mime: "image/jpeg", sizeBytes: 9 }), [
      { key: "c/sheets/s/original.jpg", mime: "image/jpeg", expectedBytes: 9 },
      { key: "c/sheets/s/view.jpg", mime: "image/jpeg", expectedBytes: null },
    ]);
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
  it("moves when asked nothing, and takes its three options", () => {
    assert.deepEqual(parseArgs([]), { dryRun: false, deleteSource: false, verify: false });
    assert.equal(parseArgs(["--", "--dry-run"]).dryRun, true);
    assert.equal(parseArgs(["--delete-source"]).deleteSource, true);
    assert.equal(parseArgs(["--verify"]).verify, true);
  });

  it("refuses what it does not know rather than move files on a typo", () => {
    assert.throws(() => parseArgs(["--dryrun"]), /unknown argument --dryrun/);
    assert.throws(() => parseArgs(["--verify", "--delete-source"]), /only looks/);
  });
});
