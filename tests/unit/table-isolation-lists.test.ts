import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { moduleOf } from "../../src/lib/modules";
import { readPrismaSchema } from "../fixtures/prisma-schema";
import {
  COMMANDS_WITHOUT_A_POLICY,
  FIRST_POLICIES,
  INSTALLATION_TABLES,
  WAITING_FILES,
  WAITING_MODULES,
  WAITING_TABLES,
  WHOLE_CLIENT_IN_MOVED_MODULES,
} from "../fixtures/table-isolation";

// **The three lists of the isolation in the database** (#3462, ADR-0095; the lists and what they mean
// are in `tests/fixtures/table-isolation.ts`). Whether a table has a policy is a question for the
// database, and `tests/integration/table-isolation.test.ts` asks it. What the source can answer is
// here: that no new table is put among the waiting ones, and which modules still use `prisma` for a
// collection's tables.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HOW = "docs/agents/platform-prisma.md, Acting for one collection";

// ── Reading the source ──

const DB_CLIENT = /(^|\/)db$/;

/** What `file` does with the client it imports from `db.ts`: the names it reads off it, and `whole`
 *  where the client itself is handed on or taken apart. */
function usesOfPrisma(text: string, file = "a.ts"): Set<string> {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const uses = new Set<string>();
  const names = new Set<string>();
  for (const statement of source.statements) {
    const specifier = ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) ? statement.moduleSpecifier : undefined;
    if (!specifier || !ts.isStringLiteral(specifier) || !DB_CLIENT.test(specifier.text)) continue;
    if (ts.isExportDeclaration(statement)) {
      if (!statement.isTypeOnly) uses.add("whole");
      continue;
    }
    const bindings = (statement as ts.ImportDeclaration).importClause?.namedBindings;
    if ((statement as ts.ImportDeclaration).importClause?.isTypeOnly || !bindings) continue;
    if (ts.isNamespaceImport(bindings)) uses.add("whole");
    else {
      for (const element of bindings.elements) {
        if (!element.isTypeOnly && (element.propertyName ?? element.name).text === "prisma") names.add(element.name.text);
      }
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments;
      if (target && ts.isStringLiteral(target) && DB_CLIENT.test(target.text)) uses.add("whole");
    }
    if (ts.isIdentifier(node) && names.has(node.text)) {
      const { parent } = node;
      const isAnotherName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        ts.isPropertySignature(parent);
      if (!isAnotherName) {
        uses.add(ts.isPropertyAccessExpression(parent) && parent.expression === node ? parent.name.text : "whole");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

/** The client's name for each of the installation's own tables. */
function installationModels(): Set<string> {
  const names = new Set<string>();
  for (const [, model, body] of readPrismaSchema().matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const table = /@@map\("([^"]+)"\)/.exec(body!)?.[1] ?? model!;
    if (table in INSTALLATION_TABLES) names.add(model![0]!.toLowerCase() + model!.slice(1));
  }
  return names;
}

const sources = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (file === "src/generated") return [];
    if (entry.isDirectory()) return sources(file);
    return /\.(ts|tsx|mts|mjs)$/.test(entry.name) ? [file] : [];
  });

function moduleOfSource(file: string): string {
  if (file.startsWith("src/lib/")) return moduleOf(file.slice("src/lib/".length)) ?? file;
  return file.startsWith("scripts/") ? "scripts" : file.startsWith("src/app/") ? "src/app" : file;
}

let read: Map<string, Map<string, string[]>> | undefined;

/** Every file that uses `prisma` for more than calls on the installation's own tables, by module. */
function usersOfPrisma(): Map<string, Map<string, string[]>> {
  return (read ??= readUsersOfPrisma());
}

function readUsersOfPrisma(): Map<string, Map<string, string[]>> {
  const own = installationModels();
  const found = new Map<string, Map<string, string[]>>();
  for (const file of [...sources("src"), ...sources("scripts")]) {
    const uses = [...usesOfPrisma(readFileSync(path.join(ROOT, file), "utf8"), file)].filter((use) => !own.has(use));
    if (uses.length === 0) continue;
    const name = moduleOfSource(file);
    if (!found.has(name)) found.set(name, new Map());
    found.get(name)!.set(file, uses.sort());
  }
  return found;
}

/** What a use that is no call on a table a reader can see looks like. */
const isWhole = (use: string) => use === "whole" || use.startsWith("$");

/** The tables each migration makes, under the name it leaves them with. */
function tablesOfMigrations(): Map<string, string> {
  const made = new Map<string, string>();
  const dir = path.join(ROOT, "prisma/migrations");
  for (const name of readdirSync(dir).filter((entry) => /^\d{14}_/.test(entry)).sort()) {
    const sql = readFileSync(path.join(dir, name, "migration.sql"), "utf8").replace(/--.*$/gm, "");
    const statements =
      /CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:"?public"?\.)?"?\w+"?\s+RENAME\s+TO\s+"?(\w+)"?/gi;
    for (const [, created, renamed] of sql.matchAll(statements)) made.set((created ?? renamed)!, name);
  }
  return made;
}

// ── The lists ──

describe("the lists of the isolation in the database (#3462)", () => {
  it("names each table and module once, in order, and gives every reason", () => {
    for (const list of [WAITING_TABLES, WAITING_MODULES, WAITING_FILES]) assert.deepEqual([...list], [...new Set(list)].sort());
    const both = WAITING_TABLES.filter((table) => table in INSTALLATION_TABLES);
    assert.deepEqual(both, [], "a table waits for a policy or never gets one, not both");
    const reasons = [
      ...Object.entries(INSTALLATION_TABLES),
      ...Object.entries(WHOLE_CLIENT_IN_MOVED_MODULES),
      ...Object.entries(COMMANDS_WITHOUT_A_POLICY).flatMap(([table, commands]) =>
        Object.entries(commands).map(([command, reason]) => [`${table} ${command}`, reason] as const)
      ),
    ];
    assert.deepEqual(reasons.filter(([, reason]) => reason.trim().split(/\s+/).length < 3).map(([name]) => name), []);
  });

  it("lets no table that came after the first policies wait for one", () => {
    const made = tablesOfMigrations();
    assert.ok(made.size > 200, `read ${made.size} tables off the migrations`);
    assert.ok(readdirSync(path.join(ROOT, "prisma/migrations")).includes(FIRST_POLICIES));
    const late = WAITING_TABLES.filter((table) => !made.has(table) || made.get(table)! > FIRST_POLICIES).map(
      (table) => `${table} (${made.get(table) ?? "no migration makes it"})`
    );
    assert.deepEqual(
      late,
      [],
      `a migration that adds or renames a table gives it its policy, or its place and reason in INSTALLATION_TABLES (${HOW})`
    );
  });

  it("knows every module that still uses `prisma` for a collection's tables", () => {
    const problems: string[] = [];
    for (const [name, files] of usersOfPrisma()) {
      if (WAITING_MODULES.includes(name)) continue;
      for (const [file, uses] of files) {
        if (WAITING_FILES.includes(file)) continue;
        const seen = file in WHOLE_CLIENT_IN_MOVED_MODULES ? uses.filter((use) => !isWhole(use)) : uses;
        if (seen.length > 0) problems.push(`${file} (${name}): ${seen.join(", ")}`);
      }
    }
    assert.deepEqual(
      problems,
      [],
      "these modules have been moved: a collection's tables are reached through collectionDb, or one of the ways " +
        `through, never through prisma (${HOW}). A file that needs the client whole for the installation's own ` +
        "tables is named, with the reason, in WHOLE_CLIENT_IN_MOVED_MODULES"
    );
  });

  it("keeps no module or file on a list that no longer needs it", () => {
    const users = usersOfPrisma();
    assert.deepEqual(
      WAITING_MODULES.filter((name) => !users.has(name)),
      [],
      "these no longer use prisma for a collection's tables: take them off WAITING_MODULES, which only gets shorter"
    );
    assert.deepEqual(
      WAITING_FILES.filter((file) => WAITING_MODULES.includes(moduleOfSource(file)) || !users.get(moduleOfSource(file))?.has(file)),
      [],
      "these no longer use prisma for a collection's tables, or their module still waits: take them off WAITING_FILES, which only gets shorter"
    );
    assert.deepEqual(
      Object.keys(WHOLE_CLIENT_IN_MOVED_MODULES).filter(
        (file) => WAITING_MODULES.includes(moduleOfSource(file)) || !users.get(moduleOfSource(file))?.get(file)?.some(isWhole)
      ),
      [],
      "these no longer use the client whole, or their module still waits: take them off WHOLE_CLIENT_IN_MOVED_MODULES"
    );
  });
});

describe("reading what a file does with `prisma`", () => {
  const uses = (text: string) => [...usesOfPrisma(text)].sort();

  it("sees the tables, the statements written by hand, and the client handed on", () => {
    assert.deepEqual(uses(`import { prisma } from "./db"; prisma.stamp.count(); prisma.$queryRaw\`x\`;`), ["$queryRaw", "stamp"]);
    assert.deepEqual(uses(`import { prisma, type Db } from "@/lib/db"; const read = (db: Db = prisma) => db.stamp;`), ["whole"]);
    assert.deepEqual(uses(`import { prisma as client } from "../db"; client["stamp"]; client.item;`), ["item", "whole"]);
    assert.deepEqual(uses(`import * as db from "./db"; db.prisma.stamp;`), ["whole"]);
    assert.deepEqual(uses(`export { prisma } from "./db";`), ["whole"]);
    assert.deepEqual(uses(`const { prisma } = await import("./db");`), ["whole"]);
  });

  it("sees nothing in a type, another client or another name", () => {
    assert.deepEqual(uses(`import type { Db } from "./db"; const a = { prisma: 1 }; a.prisma;`), []);
    assert.deepEqual(uses(`import { type Db, databaseUrl } from "./db"; databaseUrl;`), []);
    assert.deepEqual(uses(`import { collectionDb } from "./db-handles"; collectionDb("a").stamp;`), []);
  });
});
