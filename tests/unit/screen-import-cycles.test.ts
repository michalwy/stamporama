import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// **No runtime import cycle under `src/app`** (#3298).
//
// A cycle between two modules means one of them runs while the other is half-initialised, and it
// glues files together so that neither can move without the other. The 2026-12-17 module-boundary
// review found exactly two such cycles in `src/`, both in screens (seven files around the inventory
// pickers, two on the buyer page); #3298 removed them, and this keeps the count at zero until the
// boundary test (#3299) takes the rule over for the whole of `src/`.
//
// It walks the static import graph the same way `unit-suite-purity.test.ts` does: `import type`,
// `export type` and a braces clause whose every binding is `type`-prefixed are erased before the
// module runs and are not edges; a dynamic `import()` is not an edge either, because it does not
// load until it is called. Every file reachable from `src/app` is in the graph, so a cycle that
// passes through `src/lib` and back into a screen is found too.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SRC = path.join(ROOT, "src");
const APP = path.join(SRC, "app") + path.sep;
const GENERATED = path.join(SRC, "generated") + path.sep;

const CANDIDATE_SUFFIXES = ["", ".ts", ".tsx", ".js", ".mjs", ".json", "/index.ts", "/index.tsx"];
const SOURCE_FILE = /\.(ts|tsx)$/;

function basePath(fromFile: string, spec: string): string | null {
  if (spec.startsWith("@/")) return path.join(SRC, spec.slice(2));
  if (spec.startsWith(".")) return path.resolve(path.dirname(fromFile), spec);
  return null;
}

function resolve(base: string): string | undefined {
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

/** The specifiers a file loads when it runs, read off the parse tree (see the comment above). */
function edges(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    /* setParentNodes */ false,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const found: string[] = [];
  for (const statement of source.statements) {
    let clause: ts.ImportClause | ts.NamedExportBindings | undefined;
    let specifier: ts.Expression | undefined;
    if (ts.isImportDeclaration(statement)) {
      clause = statement.importClause;
      specifier = statement.moduleSpecifier;
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      clause = statement.exportClause;
      specifier = statement.moduleSpecifier;
    } else continue;
    if (!specifier || !ts.isStringLiteral(specifier)) continue;
    if (clause) {
      if (ts.isImportClause(clause) && clause.isTypeOnly) continue;
      const bindings = ts.isImportClause(clause) ? clause.namedBindings : clause;
      const named =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements
          : bindings && ts.isNamedExports(bindings)
            ? bindings.elements
            : undefined;
      const hasValueBinding = ts.isImportClause(clause) && clause.name !== undefined;
      if (named && named.length > 0 && !hasValueBinding && named.every((e) => e.isTypeOnly)) continue;
    }
    found.push(specifier.text);
  }
  return found;
}

const rel = (file: string) => path.relative(ROOT, file);

/** Strongly connected components with more than one file, or one file that imports itself. */
function cycles(graph: Map<string, string[]>): string[][] {
  // Tarjan's algorithm, iterative so a deep import chain cannot overflow the stack.
  let next = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found: string[][] = [];

  for (const root of graph.keys()) {
    if (index.has(root)) continue;
    const work: { node: string; i: number }[] = [{ node: root, i: 0 }];
    index.set(root, next);
    low.set(root, next++);
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const targets = graph.get(frame.node) ?? [];
      if (frame.i < targets.length) {
        const target = targets[frame.i++];
        if (!index.has(target)) {
          index.set(target, next);
          low.set(target, next++);
          stack.push(target);
          onStack.add(target);
          work.push({ node: target, i: 0 });
        } else if (onStack.has(target)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(target)!));
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1].node;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.node)!));
      }
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        const selfLoop = component.length === 1 && targets.includes(frame.node);
        if (component.length > 1 || selfLoop) found.push(component.map(rel).sort());
      }
    }
  }
  return found;
}

describe("the screens' import graph", () => {
  it("has no runtime import cycle that reaches a file under src/app", () => {
    const appFiles = readdirSync(APP, { recursive: true })
      .map(String)
      .filter((name) => SOURCE_FILE.test(name))
      .map((name) => path.join(APP, name));
    assert.ok(appFiles.length > 100, "expected to find the screens, found almost nothing");

    const graph = new Map<string, string[]>();
    const queue = [...appFiles];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (graph.has(file)) continue;
      const targets: string[] = [];
      for (const spec of edges(file)) {
        const base = basePath(file, spec);
        if (base === null || base.startsWith(GENERATED)) continue;
        const target = resolve(base);
        if (target === undefined || !SOURCE_FILE.test(target)) continue;
        targets.push(target);
        if (!graph.has(target)) queue.push(target);
      }
      graph.set(file, targets);
    }

    const throughScreens = cycles(graph).filter((component) =>
      component.some((file) => path.join(ROOT, file).startsWith(APP))
    );
    assert.deepEqual(
      throughScreens,
      [],
      `runtime import cycles through src/app — move what both sides need into a file of its own, ` +
        `or make the import type-only if only a type crosses:\n  ${throughScreens
          .map((component) => component.join("\n    "))
          .join("\n  ")}`
    );
  });
});
