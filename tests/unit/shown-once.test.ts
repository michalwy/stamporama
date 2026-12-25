import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { SHOWN_ONCE_ATTRIBUTE } from "@/app/keep-what-is-there";

// **What is shown only once is not taken off the screen by the app itself** (#3659).
//
// A page left open across an update belongs to an older build. Such a page answers every refresh, and
// every action that revalidates, sets a cookie or redirects, by loading in full. If that action has
// just made a token whose value is stored nowhere, the token exists and nobody has seen it. So neither
// the action nor the screen that called it renews the page until the value has been read.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ACTIONS = "src/app/actions";

const ASSISTANT_PANEL = {
  value: "token",
  screen: "src/app/c/[collectionSlug]/settings/assistant-panel.tsx",
  // `closeShownToken`: the collector closed the window with a new token. `onDone`: a token was
  // revoked. `readVerdict`: the extension has used the code and said so.
  refreshes: ["closeShownToken", "onDone", "readVerdict"],
};

/** Actions whose answer is the only time its secret can be read, the one screen that calls them, and
 *  the functions there that may refresh the page. */
const SHOWN_ONCE: Record<string, { screen: string; value: string; refreshes: string[] }> = {
  createAssistantRegistrationAction: ASSISTANT_PANEL,
  createAssistantTokenAction: ASSISTANT_PANEL,
};

/** Actions that answer with a link or a token that can be had again, and how. */
const SHOWN_AGAIN: Record<string, string> = {
  createFacebookPostPreviewLinkAction: "kept sealed; a new link replaces it",
  createOfferSpecificationShareLinkAction: "kept sealed; a new link replaces it",
  createProposalShareLinkAction: "kept sealed; a new link replaces it",
  createSaleShareLinkAction: "kept sealed; a new link replaces it",
  createTradeShareLinkAction: "kept sealed; a new link replaces it",
  startAllegroCodeFlowAction: "the address of Allegro's sign-in; starting again gives another",
};

const SECRET_NAME = /(token|secret|password|passphrase|code|key|link|url)s?$/i;

function parse(file: string): ts.SourceFile {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, kind);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The name of the nearest function around a node: its own, or the prop or property it is given to. */
function enclosingFunction(node: ts.Node): string {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
    if (!ts.isArrowFunction(at) && !ts.isFunctionExpression(at) && !ts.isMethodDeclaration(at)) continue;
    const owner = ts.isMethodDeclaration(at) ? at : at.parent;
    if (ts.isVariableDeclaration(owner) || ts.isPropertyAssignment(owner) || ts.isMethodDeclaration(owner)) {
      return owner.name.getText();
    }
    if (ts.isJsxExpression(owner) && ts.isJsxAttribute(owner.parent)) return owner.parent.name.getText();
  }
  return "(module)";
}

/** Every action that answers a success with something named like a secret, with its file. */
function actionsAnsweringASecret(): Map<string, string> {
  const found = new Map<string, string>();
  for (const name of readdirSync(path.join(ROOT, ACTIONS)).filter((one) => one.endsWith(".ts"))) {
    const file = `${ACTIONS}/${name}`;
    walk(parse(file), (node) => {
      if (!ts.isObjectLiteralExpression(node)) return;
      const names = node.properties.flatMap((one) => (one.name ? [one.name.getText()] : []));
      const succeeds = node.properties.some(
        (one) => ts.isPropertyAssignment(one) && one.name.getText() === "status" && one.initializer.getText() === '"success"',
      );
      if (succeeds && names.some((one) => SECRET_NAME.test(one))) found.set(enclosingFunction(node), file);
    });
  }
  return found;
}

describe("what is shown only once (#3659)", () => {
  const answering = actionsAnsweringASecret();

  it("is known: every action that answers with a secret, a token or a link is on one list", () => {
    // A new one fails here until it is put on a list. Shown once: its screen comes under the rule below.
    assert.deepEqual([...answering.keys()].sort(), [...Object.keys(SHOWN_ONCE), ...Object.keys(SHOWN_AGAIN)].sort());
  });

  it("is not lost to a session that is renewed while it is read", () => {
    // Better Auth extends a session now and then while an action only reads it. Its `nextCookies` plugin
    // would write that into the action's answer, and a cookie written there renews the page.
    const files = readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" }).filter((one) => /\.tsx?$/.test(one));
    for (const file of files) {
      const text = readFileSync(path.join(ROOT, "src", file), "utf8");
      assert.doesNotMatch(text, /import[^;]*\bnextCookies\b[^;]*from/, file);
    }
  });

  for (const [action, { screen, value, refreshes }] of Object.entries(SHOWN_ONCE)) {
    it(`${action} renews nothing itself`, () => {
      const file = answering.get(action);
      assert.ok(file);
      walk(parse(file), (node) => {
        if (!ts.isImportDeclaration(node)) return;
        const from = (node.moduleSpecifier as ts.StringLiteral).text;
        const names = node.importClause?.namedBindings?.getText() ?? "";
        assert.notEqual(from, "next/cache", `${file} revalidates`);
        assert.ok(from !== "next/headers" || !/\bcookies\b/.test(names), `${file} sets cookies`);
      });
    });

    it(`${action}: its screen is refreshed only once the answer has been read`, () => {
      const callers = readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
        .filter((one) => /\.tsx?$/.test(one) && !`src/${one}`.startsWith(`${ACTIONS}/`))
        .map((one) => `src/${one}`)
        .filter((one) => readFileSync(path.join(ROOT, one), "utf8").includes(action));
      assert.deepEqual(callers, [screen]);
      const found: string[] = [];
      walk(parse(screen), (node) => {
        if (!ts.isCallExpression(node)) return;
        if (/^router\.\w+$|\breload$/.test(node.expression.getText())) found.push(enclosingFunction(node));
      });
      assert.deepEqual(found.sort(), refreshes);
    });

    it(`${action}: the value is marked, so that nothing else on the page takes it away either (#3666)`, () => {
      const marked: string[] = [];
      walk(parse(screen), (node) => {
        if (!ts.isJsxElement(node)) return;
        const has = node.openingElement.attributes.properties.some((one) => one.name?.getText() === SHOWN_ONCE_ATTRIBUTE);
        if (has) marked.push(node.children.map((child) => child.getText().trim()).join(""));
      });
      assert.deepEqual(marked, [`{${value}}`]);
    });
  }
});
