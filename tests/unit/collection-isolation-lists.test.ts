import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { buyingActions } from "../integration/isolation/lists/actions/buying";
import { catalogActions } from "../integration/isolation/lists/actions/catalog";
import { holdingsActions } from "../integration/isolation/lists/actions/holdings";
import { marketplaceActions } from "../integration/isolation/lists/actions/marketplaces";
import { sellingActions } from "../integration/isolation/lists/actions/selling";
import { shellActions } from "../integration/isolation/lists/actions/shell";
import { collectionPages, linkPages, openPages, otherPages } from "../integration/isolation/lists/pages";
import { buyingOperations } from "../integration/isolation/lists/operations/buying";
import { catalogOperations, importRows } from "../integration/isolation/lists/operations/catalog";
import { holdingOperations } from "../integration/isolation/lists/operations/holdings";
import { openOperations, sellingOperations } from "../integration/isolation/lists/operations/selling";
import { collectionRoutes } from "../integration/isolation/lists/routes/collections";
import { linkRoutes, openRoutes, otherLinkRoutes, otherRoutes } from "../integration/isolation/lists/routes/shared";
import { IMPORT_KINDS } from "../../src/lib/agent-api/imports";

// **Every way into the app is in a list of the isolation suite (#3461).** The integration suite
// (`tests/integration/collection-isolation-*.test.ts`) asks each entry of its lists for another
// account's collection. A route, a page, an action or an operation in none of them is one nobody asked, so this
// reads what the app has off its source and fails until a new one is listed — or named, with the
// reason, among those open on purpose. How to write an entry: "Collection isolation" in
// `docs/agents/platform-auth.md`.

const SRC = path.join(process.cwd(), "src");
const APP = path.join(SRC, "app");
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));

const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

/** The names a file exports as values, however it spells it. */
function exportsOf(file: string): string[] {
  return parse(file).statements.flatMap((statement) => {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) return [];
      // `export *` would hide a name from this reading, so a route may not use it.
      assert.ok(statement.exportClause && ts.isNamedExports(statement.exportClause), `${file} exports names this test cannot read`);
      return statement.exportClause.elements.filter((element) => !element.isTypeOnly).map((element) => element.name.text);
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return [];
    if (ts.isFunctionDeclaration(statement)) return statement.name ? [statement.name.text] : [];
    if (!ts.isVariableStatement(statement)) return [];
    return statement.declarationList.declarations.flatMap(({ name }) =>
      ts.isIdentifier(name) ? [name.text] : name.elements.flatMap((element) => (ts.isBindingElement(element) ? [element.name.getText()] : []))
    );
  });
}

const relative = (file: string): string => path.relative(APP, file).split(path.sep).join("/").replace(/\.tsx?$/, "");

const routes = (): string[] =>
  filesUnder(APP)
    .filter((file) => /^route\.tsx?$/.test(path.basename(file)))
    .flatMap((file) =>
      exportsOf(file)
        .filter((name) => METHODS.has(name))
        .map((method) => `${method} ${path.dirname(relative(file))}`)
    );

const pages = (): string[] =>
  filesUnder(APP)
    .filter((file) => /^(page|layout|template|default)\.tsx?$/.test(path.basename(file)))
    .map(relative);

/** Every function a file of server actions exports, as `file name`. */
const actions = (): string[] => {
  const dir = path.join(APP, "actions");
  return filesUnder(dir).flatMap((file) => {
    const directive = parse(file).statements[0];
    if (!ts.isExpressionStatement(directive) || directive.expression.getText().slice(1, -1) !== "use server") return [];
    const name = path.relative(dir, file).split(path.sep).join("/").replace(/\.ts$/, "");
    return exportsOf(file).map((action) => `${name} ${action}`);
  });
};

/** Every operation the connected-app interface defines: an object with a name, a method and a path. */
function operations(): string[] {
  const names: string[] = [];
  const constants = new Map<string, string>();
  const files = filesUnder(path.join(SRC, "lib", "agent-api")).filter((file) => file.endsWith(".ts"));
  const sources = files.map(parse);
  const walk = (node: ts.Node, visit: (node: ts.Node) => void): void => {
    visit(node);
    node.forEachChild((child) => walk(child, visit));
  };
  for (const source of sources) {
    walk(source, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteral(node.initializer)) {
        constants.set(node.name.text, node.initializer.text);
      }
    });
  }
  for (const source of sources) {
    walk(source, (node) => {
      if (!ts.isObjectLiteralExpression(node)) return;
      const values = new Map(
        node.properties.filter(ts.isPropertyAssignment).map((property) => [property.name.getText(), property.initializer] as const)
      );
      const name = values.get("name");
      if (!name || !values.has("method") || !values.has("path") || !values.has("writes")) return;
      const text = ts.isStringLiteral(name) ? name.text : constants.get(name.getText());
      assert.ok(text, `${path.relative(process.cwd(), source.fileName)} names an operation this test cannot read: ${name.getText()}`);
      names.push(text);
    });
  }
  return names;
}

/** Hold the lists to what the app has: nothing missing, nothing twice, nothing that is gone. */
function assertListed(kind: string, has: readonly string[], ...lists: readonly Readonly<Record<string, unknown>>[]): void {
  const listed = lists.flatMap((list) => Object.keys(list));
  assert.deepEqual(has.filter((name) => !listed.includes(name)), [], `in no list of the isolation suite; add each ${kind} to one`);
  assert.deepEqual(listed.filter((name) => !has.includes(name)), [], `listed, and the app has no such ${kind}; take it out`);
  assert.deepEqual(listed.filter((name, at) => listed.indexOf(name) !== at), [], `listed twice; keep each ${kind} in one list`);
}

describe("the lists of the collection isolation suite (#3461)", () => {
  it("hold every route", () => {
    assertListed("route", routes(), collectionRoutes, linkRoutes, otherRoutes, openRoutes);
  });

  it("ask a shared link for another link's records wherever its address names one", () => {
    const naming = Object.keys(linkRoutes).filter((name) => /\[token\].*\[/.test(name));
    assert.deepEqual(naming.filter((name) => !(name in otherLinkRoutes)), []);
  });

  it("hold every page and layout", () => {
    assertListed("page", pages(), collectionPages, linkPages, otherPages, openPages);
  });

  it("hold every server action", () => {
    const listed = [buyingActions, catalogActions, holdingsActions, marketplaceActions, sellingActions, shellActions].flat();
    const lists = listed.flatMap(({ file, entries, open }) =>
      [entries, open ?? {}].map((names) => Object.fromEntries(Object.keys(names).map((name) => [`${file} ${name}`, true])))
    );
    assertListed("server action", actions(), ...lists);
  });

  it("hold no server action outside `src/app/actions`", () => {
    const elsewhere = filesUnder(SRC)
      .filter((file) => /\.tsx?$/.test(file) && !file.startsWith(path.join(APP, "actions") + path.sep))
      .filter((file) => /^\s*["']use server["']/m.test(readFileSync(file, "utf8")));
    assert.deepEqual(elsewhere.map((file) => path.relative(process.cwd(), file)), [], "the suite asks only the actions of that folder");
  });

  it("hold every operation of the connected-app interface", () => {
    assertListed("operation", operations(), catalogOperations, holdingOperations, buyingOperations, sellingOperations, openOperations);
  });

  it("hold every kind of file import", () => {
    assertListed("kind of import", IMPORT_KINDS, importRows);
  });
});
