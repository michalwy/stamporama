import ts from "typescript";

/**
 * The words our own code gives its errors (#3653): the text of every `new …Error("…")` in a source, and of
 * every `super("…")` in an error class. A template is given as the pieces between its values, so a list of
 * them holds nothing but what stands in the source.
 */
export function errorTextsIn(source: string, fileName: string): string[][] {
  const texts: string[][] = [];
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node: ts.Node, inErrorClass: boolean): void => {
    if (ts.isClassLike(node)) inErrorClass = extendsAnError(node);
    const says =
      (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text.endsWith("Error")) ||
      (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword && inErrorClass);
    for (const argument of says ? (node.arguments ?? []) : []) {
      const pieces = piecesOf(argument);
      if (pieces && saysSomething(pieces)) texts.push(pieces);
    }
    ts.forEachChild(node, (child) => visit(child, inErrorClass));
  };
  visit(file, false);
  return texts;
}

function extendsAnError(node: ts.ClassLikeDeclaration): boolean {
  return (node.heritageClauses ?? []).some(({ types }) =>
    types.some(({ expression }) => ts.isIdentifier(expression) && expression.text.endsWith("Error"))
  );
}

/** A fixed text as one piece, a template as those between its values; null for anything else. */
function piecesOf(node: ts.Expression): string[] | null {
  if (ts.isParenthesizedExpression(node)) return piecesOf(node.expression);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [piecesOf(node.left), piecesOf(node.right)];
    return left && right && [...left.slice(0, -1), left[left.length - 1] + right[0], ...right.slice(1)];
  }
  return null;
}

/** Two words together, or it would fit too much of what others say. */
const saysSomething = (pieces: readonly string[]) =>
  pieces.some((piece) => /[A-Za-z]{2,}[^A-Za-z]+[A-Za-z]{2,}/.test(piece)) || (pieces.length === 1 && /[A-Za-z]{3,}/.test(pieces[0]));
