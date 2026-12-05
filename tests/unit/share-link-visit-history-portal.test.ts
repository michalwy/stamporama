import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// **The Visit history window is drawn above the share dialog that opens it, never inside it** (#2794).
// It is opened from a sale's, a trade's or a post's share dialog. Drawn in place, its fixed panel was
// positioned against that dialog's panel — `DialogShell` centres itself with a transform, which makes
// it the containing block — and clipped by its `overflow: hidden`: the larger window of #2784 took the
// share dialog's width and lost its title, filter and *Close*. The component's one `return` is
// `createPortal(<DialogShell …>, document.body)`.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(HERE, "../../src/app/c/[collectionSlug]/shared/share-link-visits.tsx");

function historyDialogReturns(): ts.Expression[] {
  const source = ts.createSourceFile(FILE, readFileSync(FILE, "utf8"), ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(
    (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "ShareLinkVisitHistoryDialog"
  );
  assert.ok(fn?.body, "ShareLinkVisitHistoryDialog is a function declaration in share-link-visits.tsx");
  const returns: ts.Expression[] = [];
  for (const statement of fn.body.statements) {
    if (ts.isReturnStatement(statement) && statement.expression) returns.push(statement.expression);
  }
  return returns;
}

function unwrap(expr: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(expr) ? unwrap(expr.expression) : expr;
}

describe("ShareLinkVisitHistoryDialog", () => {
  it("is portalled to the body, so the share dialog it opens from cannot size or clip it", () => {
    const returns = historyDialogReturns();
    assert.equal(returns.length, 1, "one top-level return");
    const call = unwrap(returns[0]);
    assert.ok(ts.isCallExpression(call) && call.expression.getText() === "createPortal", "returns createPortal(…)");
    const [content, target] = call.arguments;
    const element = unwrap(content);
    assert.ok(ts.isJsxElement(element) && element.openingElement.tagName.getText() === "DialogShell", "the portal draws the DialogShell");
    assert.equal(target.getText(), "document.body");
  });
});
