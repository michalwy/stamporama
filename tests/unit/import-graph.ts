import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// The runtime import graph of `src/`, read statically, for the module boundary test (#3299).
//
// It reads the same edges `unit-suite-purity.test.ts` does, off the real parse tree: static
// `import … from`, `export … from` and bare `import "…"`. `import type`, `export type` and a braces
// clause whose every binding is `type`-prefixed are erased before the module runs and are not
// edges; neither is a dynamic `import()`, which loads only when it is called. Parsing, never
// importing: running a module to find its imports would run the module.

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const SRC = path.join(ROOT, "src");
export const LIB = path.join(SRC, "lib");
const GENERATED = path.join(SRC, "generated");

/** Source files the walk reads; anything else an import names (CSS, JSON, fonts) is a leaf. */
const SOURCE = /\.(ts|tsx|mjs)$/;
const CANDIDATE_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".mjs",
  ".js",
  ".json",
  "/index.ts",
  "/index.tsx",
];

/** What one runtime import points at. */
export type Target =
  | { kind: "file"; file: string }
  /** The generated Prisma client, judged by where the specifier points, not by what is on disk. */
  | { kind: "generated"; file: string }
  | { kind: "package"; name: string }
  | { kind: "unresolved"; spec: string };

export type ImportGraph = {
  /** Every source file under `src/` but `src/generated/`, as a path relative to the root. */
  readonly files: readonly string[];
  /** Each file's runtime imports. */
  readonly edges: ReadonlyMap<string, readonly Target[]>;
};

/** The specifiers a file loads when it runs. */
export function runtimeSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    false,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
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
      const bindings = ts.isImportClause(clause)
        ? clause.namedBindings
        : clause;
      const named =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements
          : bindings && ts.isNamedExports(bindings)
            ? bindings.elements
            : undefined;
      const hasDefault = ts.isImportClause(clause) && clause.name !== undefined;
      if (
        named &&
        named.length > 0 &&
        !hasDefault &&
        named.every((element) => element.isTypeOnly)
      )
        continue;
    }
    found.push(specifier.text);
  }
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (full === GENERATED) return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return SOURCE.test(name) ? [full] : [];
  });
}

function resolveTarget(fromFile: string, spec: string): Target {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith("."))
    base = path.resolve(path.dirname(fromFile), spec);
  else return { kind: "package", name: spec };
  if (base === GENERATED || base.startsWith(GENERATED + path.sep))
    return { kind: "generated", file: path.relative(ROOT, base) };
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile())
      return { kind: "file", file: path.relative(ROOT, candidate) };
  }
  return { kind: "unresolved", spec };
}

/** Reads every source file under `src/` once. */
export function readImportGraph(): ImportGraph {
  const files = sourceFiles(SRC).sort();
  const edges = new Map<string, Target[]>();
  for (const full of files) {
    edges.set(
      path.relative(ROOT, full),
      runtimeSpecifiers(full).map((spec) => resolveTarget(full, spec)),
    );
  }
  return { files: files.map((full) => path.relative(ROOT, full)), edges };
}

/**
 * The strongly connected components of more than one file, plus any file importing itself: every
 * runtime import cycle, each as its files in path order (Tarjan's algorithm, iterative so a deep
 * chain cannot overflow the stack).
 */
export function importCycles(graph: ImportGraph): string[][] {
  const next = (file: string) =>
    (graph.edges.get(file) ?? []).flatMap((target) =>
      target.kind === "file" && graph.edges.has(target.file)
        ? [target.file]
        : [],
    );
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let counter = 0;

  for (const root of graph.files) {
    if (index.has(root)) continue;
    const work: { file: string; children: string[]; at: number }[] = [];
    const enter = (file: string) => {
      index.set(file, counter);
      low.set(file, counter);
      counter += 1;
      stack.push(file);
      onStack.add(file);
      work.push({ file, children: next(file), at: 0 });
    };
    enter(root);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      if (frame.at < frame.children.length) {
        const child = frame.children[frame.at]!;
        frame.at += 1;
        if (!index.has(child)) enter(child);
        else if (onStack.has(child))
          low.set(
            frame.file,
            Math.min(low.get(frame.file)!, index.get(child)!),
          );
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent)
        low.set(
          parent.file,
          Math.min(low.get(parent.file)!, low.get(frame.file)!),
        );
      if (low.get(frame.file) === index.get(frame.file)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.file);
        if (component.length > 1 || frame.children.includes(frame.file))
          cycles.push(component.sort());
      }
    }
  }
  return cycles;
}

/** A file's path below `src/lib`, with forward slashes, or `null` for a file outside it. */
export function libPath(file: string): string | null {
  const relative = path.relative(LIB, path.join(ROOT, file));
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}
