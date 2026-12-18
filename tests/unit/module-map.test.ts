import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FILES,
  FOLDERS,
  LAYERS,
  MARKETPLACE_NAMED_FROM_CORE,
  MODULES,
  SHARED_CONTRACTS,
  layerOf,
  moduleOf,
  patternMatches,
  type ModuleName,
} from "../../src/lib/modules";

// **Every file under `src/lib` belongs to exactly one module** (#3297, ADR-0092). The module map in
// `src/lib/modules.ts` is only worth something while it covers the whole folder: a file it does not
// know is a file the boundary ratchet (#3299) cannot judge. So a new file with an unknown prefix
// fails here, and the fix is a pattern or an entry in `FILES` — never a catch-all.
//
// This checks the map itself, not imports. Which module may import which is the ratchet test's job.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.resolve(HERE, "../../src/lib");

/** Every file under `src/lib`, as its path below it with forward slashes. */
function libFiles(dir = LIB): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return libFiles(full);
    return [path.relative(LIB, full).split(path.sep).join("/")];
  });
}

const MARKETPLACES: readonly ModuleName[] = [
  "colnect",
  "allegro",
  "delcampe",
  "facebook",
];

describe("the module map of src/lib", () => {
  const files = libFiles();

  it("finds the folder", () => {
    assert.ok(
      files.length > 500,
      `expected src/lib, found ${files.length} files`,
    );
  });

  it("assigns every file to a module", () => {
    const unassigned = files.filter((file) => moduleOf(file) === null);
    assert.deepEqual(
      unassigned,
      [],
      "these files belong to no module: add a pattern to the module in src/lib/modules.ts, " +
        "or an entry to FILES (or FOLDERS for a new folder)",
    );
  });

  it("never lets two patterns of the same length name different modules for one file", () => {
    const ties: string[] = [];
    for (const file of files) {
      if (file.includes("/") || FILES[file]) continue;
      const [first, second] = patternMatches(file);
      if (
        first &&
        second &&
        first.pattern.length === second.pattern.length &&
        first.module !== second.module
      ) {
        ties.push(
          `${file}: ${first.pattern} (${first.module}) and ${second.pattern} (${second.module})`,
        );
      }
    }
    assert.deepEqual(ties, []);
  });

  it("lists every pattern once", () => {
    const seen = new Map<string, ModuleName>();
    const repeated: string[] = [];
    for (const definition of MODULES) {
      for (const pattern of definition.patterns) {
        const earlier = seen.get(pattern);
        if (earlier)
          repeated.push(`${pattern} in ${earlier} and ${definition.name}`);
        seen.set(pattern, definition.name);
      }
    }
    assert.deepEqual(repeated, []);
  });

  it("puts every module on exactly one layer", () => {
    const onLayers = LAYERS.flat();
    assert.equal(
      new Set(onLayers).size,
      onLayers.length,
      "a module is on two layers",
    );
    assert.deepEqual(
      [...onLayers].sort(),
      MODULES.map((definition) => definition.name).sort(),
    );
  });

  it("names only files and folders that exist", () => {
    for (const file of Object.keys(FILES)) {
      assert.ok(
        !file.includes("/"),
        `${file}: FILES is for flat files; a folder file goes by FOLDERS`,
      );
      assert.ok(
        existsSync(path.join(LIB, file)),
        `FILES names ${file}, which is not in src/lib`,
      );
    }
    for (const folder of Object.keys(FOLDERS)) {
      assert.ok(
        statSync(path.join(LIB, folder)).isDirectory(),
        `FOLDERS names ${folder}, not a folder`,
      );
    }
    for (const file of SHARED_CONTRACTS) {
      assert.ok(
        existsSync(path.join(LIB, file)),
        `SHARED_CONTRACTS names ${file}, not in src/lib`,
      );
    }
  });

  it("keeps shared contracts above layer 1, where the list means something", () => {
    for (const file of SHARED_CONTRACTS) {
      const owner = moduleOf(file);
      assert.ok(owner, `${file} has no module`);
      assert.ok(
        layerOf(owner) > 1,
        `${file} is in ${owner}, on layer 1: every module may import it already`,
      );
    }
  });

  it("names no marketplace from the offers and sales cores (#3313)", () => {
    assert.deepEqual(
      MARKETPLACE_NAMED_FROM_CORE,
      [],
      "a core reaches a marketplace through the platform module registry (ADR-0093); the list of exceptions is empty and takes no new entry",
    );
  });

  it("records only offers and sales files naming a marketplace's files", () => {
    for (const [from, to] of MARKETPLACE_NAMED_FROM_CORE) {
      assert.ok(existsSync(path.join(LIB, from)), `${from} is not in src/lib`);
      assert.ok(existsSync(path.join(LIB, to)), `${to} is not in src/lib`);
      const fromModule = moduleOf(from);
      const toModule = moduleOf(to);
      assert.ok(
        fromModule === "offers" || fromModule === "sales",
        `${from} is in ${fromModule}`,
      );
      assert.ok(
        toModule && MARKETPLACES.includes(toModule),
        `${to} is in ${toModule}`,
      );
      assert.ok(
        !SHARED_CONTRACTS.includes(to),
        `${to} is a shared contract, not an exception`,
      );
    }
  });

  it("reads the lots the way the code means them", () => {
    assert.equal(moduleOf("lots.ts"), "intake");
    assert.equal(moduleOf("lot-builder.ts"), "offers");
    assert.equal(moduleOf("lot-catalogue-fill.ts"), "auctions");
    assert.equal(moduleOf("item-valuation.ts"), "valuation");
    assert.equal(moduleOf("items.ts"), "holdings");
    assert.equal(moduleOf("trade-colnect-lists.ts"), "colnect");
    assert.equal(moduleOf("agent-api/registry.ts"), "agent-api");
    assert.equal(moduleOf("ai-suggestions/read-tile.ts"), "ai");
  });

  it("puts a file in a module folder in that module", () => {
    // The owner, 2026-12-17: new files from splitting a big file go into `src/lib/<module>/`.
    assert.equal(moduleOf("storage/index.ts"), "platform");
    assert.equal(moduleOf("nowhere/file.ts"), null);
  });

  it("keeps offers and sales two modules, and Facebook a marketplace", () => {
    // The owner, 2026-12-17.
    assert.equal(moduleOf("offers.ts"), "offers");
    assert.equal(moduleOf("sales.ts"), "sales");
    assert.equal(moduleOf("proposals.ts"), "sales");
    assert.equal(moduleOf("facebook-posts.ts"), "facebook");
    assert.equal(layerOf("facebook"), layerOf("colnect"));
    assert.ok(layerOf("facebook") > layerOf("offers"));
  });
});
