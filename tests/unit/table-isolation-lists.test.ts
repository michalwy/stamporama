import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { readPrismaSchema } from "../fixtures/prisma-schema";
import {
  COMMANDS_WITHOUT_A_POLICY,
  INSTALLATION_TABLES,
  TABLES_OF_THE_ADMINISTRATION,
  WHOLE_CLIENT,
} from "../fixtures/table-isolation";

// **The lists of the isolation in the database** (#3462, #3473, ADR-0095; the lists and what they mean
// are in `tests/fixtures/table-isolation.ts`). Whether a table has a policy is a question for the
// database, and `tests/integration/table-isolation.test.ts` asks it. That `prisma` reads and writes the
// installation's own tables only is held by its type. What the type cannot see is here: statements written
// by hand, the client handed on whole, and a collection's rows asked for through a relation.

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

/** The fields of the installation's own models that lead to anybody else's. */
function waysOut(): Set<string> {
  const own = installationModels();
  const models = [...readPrismaSchema().matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, model, body]) => [model!, body!] as const);
  const isOwn = (model: string) => own.has(model[0]!.toLowerCase() + model.slice(1));
  const names = new Set(models.map(([model]) => model));
  return new Set(
    models
      .filter(([model]) => isOwn(model))
      .flatMap(([, body]) => [...body.matchAll(/^\s+(\w+)\s+(\w+)(?:\[\]|\?)?(?:\s|$)/gm)])
      .filter(([, , type]) => names.has(type!) && !isOwn(type!))
      .map(([, field]) => field!)
  );
}

/** The relations named inside calls on `prisma`, of those in `out`. */
function relationsNamed(text: string, out: ReadonlySet<string>, file = "a.ts"): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const named: string[] = [];
  const names = (node: ts.Node): void => {
    if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && out.has(node.name.getText(source))) {
      named.push(node.name.getText(source));
    }
    ts.forEachChild(node, names);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && /^prisma\s*\./.test(node.expression.getText(source))) node.arguments.forEach(names);
    else ts.forEachChild(node, visit);
  };
  visit(source);
  return named;
}

const SOURCES = [...sources("src"), ...sources("scripts")].map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")] as const);

/** What a use that is no call on a table a reader can see looks like. */
const isWhole = (use: string) => use === "whole" || use.startsWith("$");

/** Opening and closing the connections, as a script does at its end, reaches no row. */
const CONNECTIONS = new Set(["$connect", "$disconnect"]);

/** Every file that uses `prisma` for more than calls on the installation's own tables. */
const usersOfPrisma = new Map(
  SOURCES.flatMap(([file, text]) => {
    const own = installationModels();
    const uses = [...usesOfPrisma(text, file)].filter((use) => !own.has(use) && !CONNECTIONS.has(use)).sort();
    return uses.length > 0 ? [[file, uses] as const] : [];
  })
);

// ── The lists ──

describe("the lists of the isolation in the database (#3462)", () => {
  it("gives every reason, and names each table once", () => {
    const reasons = [
      ...Object.entries(INSTALLATION_TABLES),
      ...Object.entries(TABLES_OF_THE_ADMINISTRATION),
      ...Object.entries(WHOLE_CLIENT),
      ...Object.entries(COMMANDS_WITHOUT_A_POLICY).flatMap(([table, commands]) =>
        Object.entries(commands).map(([command, reason]) => [`${table} ${command}`, reason] as const)
      ),
    ];
    assert.deepEqual(reasons.filter(([, reason]) => reason.trim().split(/\s+/).length < 3).map(([name]) => name), []);
    const both = Object.keys(TABLES_OF_THE_ADMINISTRATION).filter((table) => table in INSTALLATION_TABLES);
    assert.deepEqual(both, [], "a table of the administration has a policy, and one of the installation has none");
  });

  it("finds no use of `prisma` its type does not hold to the installation's own tables", () => {
    const problems = [...usersOfPrisma].flatMap(([file, uses]) => {
      const seen = file in WHOLE_CLIENT ? uses.filter((use) => !isWhole(use)) : uses;
      return seen.length > 0 ? [`${file}: ${seen.join(", ")}`] : [];
    });
    assert.deepEqual(
      problems,
      [],
      `a collection's tables are reached through collectionDb, or one of the ways through, never through prisma (${HOW}). ` +
        "A file that needs the client whole for the installation's own tables is named, with the reason, in WHOLE_CLIENT"
    );
    assert.deepEqual(
      Object.keys(WHOLE_CLIENT).filter((file) => !usersOfPrisma.get(file)?.some(isWhole)),
      [],
      "these no longer use the client whole: take them off WHOLE_CLIENT"
    );
  });

  it("finds no collection's rows asked for through a relation of the installation's own", () => {
    const out = waysOut();
    assert.ok(out.has("collections"), [...out].join(", "));
    const problems = SOURCES.flatMap(([file, text]) => relationsNamed(text, out, file).map((name) => `${file}: ${name}`));
    assert.deepEqual(problems, [], `they are not there for a role the policies bind; read them through a handle (${HOW})`);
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

  it("sees a relation in what is asked for, however deep", () => {
    const named = (text: string) => relationsNamed(text, new Set(["collections"]));
    assert.deepEqual(named(`prisma.user.findMany({ where: { collections: { some: {} } }, select: { _count: { select: { collections: true } } } })`), ["collections", "collections"]);
    assert.deepEqual(named(`personDb(id).collection.findMany({ where: { collections } }); prisma.user.count({ where: { id } });`), []);
  });
});
