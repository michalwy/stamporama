import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// **The picked stamp's editor is drawn outside the condition step's form** (#3112). The step is one
// `<form>`; *Edit stamp…* opens `StampFormDialog`, which is a form of its own. React's synthetic
// `submit` bubbles through the React tree whether or not the editor is portalled, so an editor drawn
// inside the step's form would submit the whole identification on **Save**. The hook hands back
// the button and the dialog apart for exactly this; this test holds the step to placing them.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(
  HERE,
  "../../src/app/c/[collectionSlug]/shared/intake-condition-dialog.tsx"
);

function parse(): ts.SourceFile {
  return ts.createSourceFile(
    FILE,
    readFileSync(FILE, "utf8"),
    ts.ScriptTarget.ESNext,
    /* setParentNodes */ true,
    ts.ScriptKind.TSX
  );
}

/** Every `{editPickedStamp.<member>}` JSX expression in the file. */
function uses(sf: ts.SourceFile, member: string): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText() === "editPickedStamp" &&
      node.expression.name.getText() === member
    ) {
      out.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function insideForm(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) && p.openingElement.tagName.getText() === "form") return true;
  }
  return false;
}

describe("Edit stamp from the condition step (#3112)", () => {
  const sf = parse();

  it("draws the editor outside the step's form", () => {
    const dialogs = uses(sf, "dialog");
    assert.equal(dialogs.length, 1, "the editor is drawn exactly once");
    assert.equal(insideForm(dialogs[0]), false, "the editor must not be inside <form>");
  });

  it("offers the button beside the chips", () => {
    assert.ok(uses(sf, "button").length > 0, "the step shows Edit stamp…");
  });
});
