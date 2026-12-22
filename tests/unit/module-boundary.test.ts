import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LAYERS,
  MARKETPLACE_NAMED_FROM_CORE,
  SHARED_CONTRACTS,
  layerOf,
  moduleOf,
} from "../../src/lib/modules";
import {
  importCycles,
  libPath,
  readImportGraph,
  type ImportGraph,
} from "./import-graph";
import {
  DATABASE_CLIENT_OUTSIDE_LIB,
  SHARED_SCREENS_IMPORT_FEATURES,
  UPWARD_IMPORTS,
} from "./module-boundary-baseline";

// **The module boundary ratchet** (#3299, ADR-0092). `src/lib/modules.ts` says which module every
// `src/lib` file is in and which layer every module sits on; `module-map.test.ts` proves the map
// covers the folder. This test reads the runtime import graph of `src/` and checks the imports
// against the map. It fails on:
//
// - a runtime import cycle anywhere under `src/` — it typechecks, passes every suite, and throws
//   `Cannot access 'X' before initialization` on whichever route webpack enters the ring at (#658);
// - the database client imported outside `src/lib` by a file not in the baseline;
// - an import from a lower module to a higher one that is neither a shared contract nor in a
//   baseline (`UPWARD_IMPORTS`, `MARKETPLACE_NAMED_FROM_CORE`);
// - a shared contract that reaches database code through any runtime import;
// - an import from the shared screens folder into a feature folder that is not in its baseline
//   (`SHARED_SCREENS_IMPORT_FEATURES`, #3317);
// - a baseline entry that is no longer true. The baselines only shrink: the pull request that
//   removes an import removes its entry.
//
// Modules on one layer are peers, and an import between peers is allowed. How to read a failure,
// and when a baseline entry may be added (never to make a new feature pass): `platform.md`,
// *Module boundaries*.

const DB_CLIENT = "src/lib/db.ts";
/** The client that says whom it acts for (#3462): a query on it belongs in `src/lib` just the same. */
const DB_HANDLES = "src/lib/db-handles.ts";
const PRISMA_PACKAGE = /^(@prisma\/client|\.prisma\/client)(\/|$)/;

const graph: ImportGraph = readImportGraph();

/** Does this file reach database code through runtime imports: the client, Prisma, generated code? */
function reachesDatabase(start: string): string[] | null {
  const seen = new Set<string>([start]);
  const queue: string[][] = [[start]];
  while (queue.length > 0) {
    const via = queue.shift()!;
    const file = via[via.length - 1]!;
    for (const target of graph.edges.get(file) ?? []) {
      if (target.kind === "generated") return [...via, target.file];
      if (target.kind === "package" && PRISMA_PACKAGE.test(target.name))
        return [...via, target.name];
      if (target.kind !== "file") continue;
      if (target.file === DB_CLIENT) return [...via, target.file];
      if (graph.edges.has(target.file) && !seen.has(target.file)) {
        seen.add(target.file);
        queue.push([...via, target.file]);
      }
    }
  }
  return null;
}

/** Every runtime import inside `src/lib` that goes up a layer to a file that is no shared contract. */
function upwardImports(): Map<string, string> {
  const found = new Map<string, string>();
  for (const [file, targets] of graph.edges) {
    const from = libPath(file);
    const fromModule = from === null ? null : moduleOf(from);
    if (from === null || fromModule === null) continue;
    for (const target of targets) {
      if (target.kind !== "file") continue;
      const to = libPath(target.file);
      const toModule = to === null ? null : moduleOf(to);
      if (to === null || toModule === null) continue;
      if (layerOf(fromModule) >= layerOf(toModule)) continue;
      if (SHARED_CONTRACTS.includes(to)) continue;
      found.set(
        key(from, to),
        `${from} (${fromModule}, layer ${layerOf(fromModule)}) → ${to} (${toModule}, layer ${layerOf(toModule)})`,
      );
    }
  }
  return found;
}

const key = (from: string, to: string) => `${from} → ${to}`;

const SCREENS = "src/app/c/[collectionSlug]/";
const SHARED_SCREENS = `${SCREENS}shared/`;

/**
 * Every runtime import from the shared screens folder into a feature folder — a folder directly
 * under `src/app/c/[collectionSlug]/` other than `shared` — as `shared file → feature file`, the
 * first below `shared/`, the second below `c/[collectionSlug]/`. A file directly in
 * `c/[collectionSlug]/` is the collection frame's, not a feature's, and is not counted.
 */
function sharedScreensImportingFeatures(): Set<string> {
  const found = new Set<string>();
  for (const [file, targets] of graph.edges) {
    if (!file.startsWith(SHARED_SCREENS)) continue;
    for (const target of targets) {
      if (target.kind !== "file") continue;
      if (
        !target.file.startsWith(SCREENS) ||
        target.file.startsWith(SHARED_SCREENS)
      )
        continue;
      const below = target.file.slice(SCREENS.length);
      if (!below.includes("/")) continue;
      found.add(key(file.slice(SHARED_SCREENS.length), below));
    }
  }
  return found;
}

describe("the module boundaries of src", () => {
  it("reads the whole of src, and every import resolves", () => {
    assert.ok(
      graph.files.length > 1500,
      `expected src/, found ${graph.files.length} files`,
    );
    const unresolved = [...graph.edges].flatMap(([file, targets]) =>
      targets.flatMap((target) =>
        target.kind === "unresolved" ? [`${file} imports ${target.spec}`] : [],
      ),
    );
    // A specifier the walk cannot follow is a hole in the graph, not a pass.
    assert.deepEqual(
      unresolved,
      [],
      "the import walk could not resolve these, so it saw less than the runtime does: extend " +
        "tests/unit/import-graph.ts",
    );
  });

  it("has no runtime import cycle", () => {
    const cycles = importCycles(graph);
    assert.deepEqual(
      cycles,
      [],
      `runtime import cycles under src/ (type-only imports are not edges). Break each ring: move ` +
        `what both sides read into a lower pure file, take ids instead of the read that makes ` +
        `them, or make the import \`import type\` if only a type crosses:\n  ${cycles
          .map((cycle) => cycle.join("\n    "))
          .join("\n  ")}`,
    );
  });

  it("imports the database client outside src/lib only where it did on 2026-12-17", () => {
    const outside = [...graph.edges]
      .filter(
        ([file, targets]) =>
          libPath(file) === null &&
          targets.some(
            (target) =>
              (target.kind === "file" &&
                [DB_CLIENT, DB_HANDLES].includes(target.file)) ||
              (target.kind === "package" && target.name.startsWith("@prisma/")),
          ),
      )
      .map(([file]) => file);
    const added = outside.filter(
      (file) => !DATABASE_CLIENT_OUTSIDE_LIB.includes(file),
    );
    const gone = DATABASE_CLIENT_OUTSIDE_LIB.filter(
      (file) => !outside.includes(file),
    );
    assert.deepEqual(
      added,
      [],
      "these files outside src/lib import the database client: put the query in a src/lib module " +
        "and call that",
    );
    assert.deepEqual(
      gone,
      [],
      "these no longer import the database client: remove them from DATABASE_CLIENT_OUTSIDE_LIB " +
        "in tests/unit/module-boundary-baseline.ts",
    );
  });

  it("adds no import from a lower module to a higher one", () => {
    const upward = upwardImports();
    const allowed = new Set([
      ...UPWARD_IMPORTS.map(([from, to]) => key(from, to)),
      ...MARKETPLACE_NAMED_FROM_CORE.map(([from, to]) => key(from, to)),
    ]);
    const added = [...upward]
      .filter(([edge]) => !allowed.has(edge))
      .map(([, described]) => described);
    assert.deepEqual(
      added,
      [],
      `these src/lib imports go up a layer (${LAYERS.map((layer) => layer.join(", ")).join(" < ")}). ` +
        `Move the code to the module that owns it, pass the value down instead of reading it ` +
        `up, or — for a small pure fact read low — propose it as a shared contract. Never add it ` +
        `to a baseline to make a feature pass (platform.md, Module boundaries)`,
    );
  });

  it("keeps no baseline entry that is no longer true", () => {
    const upward = upwardImports();
    const stale = [
      ...UPWARD_IMPORTS.map(([from, to]) => ({
        list: "UPWARD_IMPORTS",
        edge: key(from, to),
      })),
      ...MARKETPLACE_NAMED_FROM_CORE.map(([from, to]) => ({
        list: "MARKETPLACE_NAMED_FROM_CORE",
        edge: key(from, to),
      })),
    ]
      .filter(({ edge }) => !upward.has(edge))
      .map(({ list, edge }) => `${list}: ${edge}`);
    assert.deepEqual(
      stale,
      [],
      "these baseline entries are no longer an upward import (the import is gone, or the map " +
        "moved a file): remove them in this pull request — the baselines only shrink",
    );
  });

  it("keeps the two upward baselines apart, each entry once", () => {
    const marketplace = new Set(
      MARKETPLACE_NAMED_FROM_CORE.map(([from, to]) => key(from, to)),
    );
    const seen = new Set<string>();
    const problems: string[] = [];
    for (const [from, to] of UPWARD_IMPORTS) {
      const edge = key(from, to);
      if (seen.has(edge)) problems.push(`${edge} is listed twice`);
      if (marketplace.has(edge))
        problems.push(`${edge} is in MARKETPLACE_NAMED_FROM_CORE too`);
      seen.add(edge);
    }
    assert.deepEqual(problems, []);
  });

  it("lets no shared contract reach database code", () => {
    const reaching = SHARED_CONTRACTS.flatMap((file) => {
      const chain = reachesDatabase(`src/lib/${file}`);
      return chain ? [chain.join("\n    → ")] : [];
    });
    assert.deepEqual(
      reaching,
      [],
      "a shared contract may be imported by any module, so it must stay pure (ADR-0092 §4). Take " +
        "the database code out of it, or take the file off SHARED_CONTRACTS:\n  " +
        reaching.join("\n  "),
    );
  });

  it("lets the shared screens folder import a feature folder only where it did on 2026-12-17", () => {
    const found = sharedScreensImportingFeatures();
    const allowed = new Set(
      SHARED_SCREENS_IMPORT_FEATURES.map(([from, to]) => key(from, to)),
    );
    assert.deepEqual(
      [...found].filter((edge) => !allowed.has(edge)),
      [],
      `these files in ${SHARED_SCREENS} import a feature folder. shared is the screens' base: put a ` +
        `feature's own screen in its feature folder, and move what shared needs from a feature ` +
        `down into shared (platform.md, Module boundaries)`,
    );
    assert.deepEqual(
      [...allowed].filter((edge) => !found.has(edge)),
      [],
      "these no longer import a feature folder: remove them from SHARED_SCREENS_IMPORT_FEATURES in " +
        "tests/unit/module-boundary-baseline.ts — the baseline only shrinks",
    );
    assert.equal(
      allowed.size,
      SHARED_SCREENS_IMPORT_FEATURES.length,
      "SHARED_SCREENS_IMPORT_FEATURES lists an import twice",
    );
  });
});
