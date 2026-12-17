import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { LIB, ROOT, SRC, readImportGraph } from "./import-graph";

// **The lazy imports of `src/lib`** (#3311, ADR-0093). The module boundary test reads static
// imports only: an `import()` loads when it is called, so it closes no ring at module load and the
// test does not count it as an edge. That makes `import()` a way round every boundary, and this
// test is what keeps it from becoming one: it finds every `import()` of a project file under
// `src/lib` and fails on one that is not listed below, with its reason.
//
// A package or a Node built-in loaded on demand (`node:fs/promises` in the storage code) is not a
// module boundary and is not looked at.

/**
 * Every `import()` of a project file under `src/lib`, as `[importing file, imported file]` below
 * `src/lib`. **An entry is added only with a decision recorded in its issue**, named beside it; an
 * entry whose import is gone fails the test and is removed.
 */
const LAZY_IMPORTS: readonly (readonly [from: string, to: string])[] = [
  // The Goal filter's reads go through `stamps.ts`, `pricing.ts` and `replacements.ts`, which the
  // lists that take the filter are part of (#3128).
  ["collecting-goal-filter.ts", "collecting-goal-reads.ts"],
  // The server-side platform module registry loads its list, which imports every marketplace, and
  // the marketplaces import the offers core that calls the registry (#3311, ADR-0093).
  ["platform-module-registry.ts", "platform-module-list.ts"],
];

/** The file nothing may import statically: only the registry loads it. */
const REGISTRY_LIST = "src/lib/platform-module-list.ts";

const SOURCE = /\.(ts|tsx|mjs)$/;
const SUFFIXES = ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return SOURCE.test(name) ? [full] : [];
  });
}

/** The argument of every `import()` call in a file: its text, or null when it is not a literal. */
function dynamicSpecifiers(file: string): (string | null)[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    false,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: (string | null)[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const [argument] = node.arguments;
      found.push(
        argument && ts.isStringLiteralLike(argument) ? argument.text : null,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The project file a specifier names, below `src/lib`; null for a package or a built-in. */
function projectTarget(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith("."))
    base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const suffix of SUFFIXES) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile())
      return path.relative(LIB, candidate);
  }
  return path.relative(LIB, base);
}

const found: [from: string, to: string][] = [];
const computed: string[] = [];
let calls = 0;
for (const file of sourceFiles(LIB)) {
  for (const spec of dynamicSpecifiers(file)) {
    calls += 1;
    const from = path.relative(LIB, file);
    if (spec === null) {
      computed.push(from);
      continue;
    }
    const to = projectTarget(file, spec);
    if (to !== null) found.push([from, to]);
  }
}

const key = ([from, to]: readonly [string, string]) => `${from} → ${to}`;

describe("the lazy imports of src/lib", () => {
  it("finds the import() calls", () => {
    // The storage code loads Node built-ins on demand, so a scan that sees fewer calls than the
    // list has entries is reading nothing.
    assert.ok(
      calls > LAZY_IMPORTS.length,
      `the scan saw ${calls} import() call(s)`,
    );
  });

  it("loads a project file on demand only where it is listed", () => {
    const listed = new Set(LAZY_IMPORTS.map(key));
    assert.deepEqual(
      found.map(key).filter((entry) => !listed.has(entry)),
      [],
      "these files load a project file with import(). The boundary test cannot see that import, " +
        "so it is allowed only with a decision recorded in its issue (ADR-0093): import the file " +
        "statically, or ask the platform module registry",
    );
  });

  it("keeps no entry that is no longer true", () => {
    const seen = new Set(found.map(key));
    assert.deepEqual(
      LAZY_IMPORTS.map(key).filter((entry) => !seen.has(entry)),
      [],
      "these import() calls are gone: remove them from LAZY_IMPORTS",
    );
  });

  it("never loads a file named by an expression", () => {
    assert.deepEqual(
      computed,
      [],
      "an import() of a computed path cannot be checked against the module map",
    );
  });

  it("lets nothing import the registry's list statically", () => {
    const graph = readImportGraph();
    const importers = [...graph.edges]
      .filter(([, targets]) =>
        targets.some(
          (target) => target.kind === "file" && target.file === REGISTRY_LIST,
        ),
      )
      .map(([file]) => file);
    assert.ok(
      existsSync(path.join(ROOT, REGISTRY_LIST)),
      `${REGISTRY_LIST} is gone`,
    );
    assert.deepEqual(
      importers,
      [],
      "the list imports every marketplace, and the marketplaces import the cores: a static " +
        "import of it closes a ring at module load. Ask platform-module-registry.ts instead",
    );
  });
});
