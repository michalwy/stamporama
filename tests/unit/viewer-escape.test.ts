import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// **One Escape closes the photo viewer's window** (#2993, the owner, 2026-12-11). The viewer's
// tools used to hold Escape layers of their own — the line, then the tool, then a selected mark and
// the watermark view — so a window with a measurement on it took three presses to close. Now only
// what is half done holds the key: a note being typed and a drag still under the button. Every
// other `useEscapeLayer` in the viewer is the window's own.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(HERE, "../../src/app/c/[collectionSlug]/shared/tile-zoom-view.tsx");

function escapeLayerConditions(): (string | null)[] {
  const source = ts.createSourceFile(
    FILE,
    readFileSync(FILE, "utf8"),
    ts.ScriptTarget.ESNext,
    /* setParentNodes */ true,
    ts.ScriptKind.TSX
  );
  const found: (string | null)[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "useEscapeLayer"
    ) {
      found.push(node.arguments[1]?.getText(source) ?? null);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("photo viewer Escape (#2993)", () => {
  it("only a note being typed, a drag in progress and the window itself hold Escape", () => {
    assert.deepEqual(escapeLayerConditions().sort(), ["drawing", "editing !== null", null].sort());
  });
});
