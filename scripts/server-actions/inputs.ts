import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// What the browser sends to each server action, read from the source with the compiler's types, and
// whether a page of the version before can still be answered (#3661, ADR-0094 decision 14).
// `tests/unit/server-actions.test.ts` compares it with the record beside this file, `inputs.json`;
// `pnpm actions:record` writes that record.
//
// Two things it cannot see, so they are the author's to remember: what stands behind `unknown` and
// inside a field that holds JSON, and a change of meaning under the same name.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * `src/app/actions/tags.ts#createTagAction` → `["collectionId: string", "formData: Form{color, name}"]`.
 * Types are written out in full, so a change anywhere below an input is a change here. A form is the
 * names of the fields the action reads, itself or through a function it hands the form to.
 */
export type ActionInputs = Record<string, string[]>;

export const RECORD = path.join(ROOT, "scripts/server-actions/inputs.json");

export function readRecord(): ActionInputs {
  return JSON.parse(readFileSync(RECORD, "utf8")) as ActionInputs;
}

/** One action per line, so that two pull requests rarely meet in one. */
export function formatRecord(inputs: ActionInputs): string {
  const lines = Object.keys(inputs)
    .sort()
    .map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify(inputs[name])}`);
  return `{\n${lines.join(",\n")}\n}\n`;
}

const isUseServer = (statement: ts.Statement | undefined): boolean =>
  statement !== undefined &&
  ts.isExpressionStatement(statement) &&
  ts.isStringLiteral(statement.expression) &&
  statement.expression.text === "use server";

function parse(file: string): ts.SourceFile {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, kind);
}

/** The files of `src/` that say `"use server"`: at their top, and anywhere else, as `file:line`. */
export function actionModules(): { modules: string[]; inline: string[] } {
  const modules: string[] = [];
  const inline: string[] = [];
  for (const file of globSync("src/**/*.{ts,tsx}", { cwd: ROOT }).sort()) {
    if (!readFileSync(path.join(ROOT, file), "utf8").includes("use server")) continue;
    const source = parse(file);
    if (isUseServer(source.statements[0])) modules.push(file);
    inline.push(...inlineActions(source));
  }
  return { modules, inline };
}

/** Every `"use server"` that opens a function rather than the file. */
export function inlineActions(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isBlock(node) && node.statements.some(isUseServer)) {
      found.push(`${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The inputs of every action the given modules export. Builds one program, which takes some seconds. */
export function readActionInputs(modules: readonly string[]): ActionInputs {
  const config = ts.readConfigFile(path.join(ROOT, "tsconfig.json"), ts.sys.readFile).config as object;
  const { options } = ts.parseJsonConfigFileContent({ ...config, include: [], files: [...modules] }, ts.sys, ROOT);
  const program = ts.createProgram(modules.map((file) => path.join(ROOT, file)), { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const inputs: ActionInputs = {};
  for (const file of modules) {
    const source = program.getSourceFile(path.join(ROOT, file));
    const exports = source && checker.getSymbolAtLocation(source);
    if (!source || !exports) throw new Error(`${file} exports nothing`);
    for (const exported of checker.getExportsOfModule(exports)) {
      const [signature] = checker.getTypeOfSymbolAtLocation(exported, source).getCallSignatures();
      if (!signature) continue;
      const declaration = signature.getDeclaration();
      inputs[`${file}#${exported.name}`] = signature.parameters.map((parameter, at) => {
        const type = checker.getTypeOfSymbolAtLocation(parameter, source);
        const written = declaration.parameters[at]!;
        if (type.symbol?.name === "FormData") {
          return `${parameter.name}: Form{${[...formFields(checker, declaration, written)].sort().join(", ")}}`;
        }
        const optional = written.questionToken || written.initializer ? "?" : "";
        return `${written.dotDotDotToken ? "..." : ""}${parameter.name}${optional}: ${describe(checker, type, source, [])}`;
      });
    }
  }
  return inputs;
}

/** Types the browser sends whole, written by name. */
const WHOLE = new Set(["Date", "File", "Blob", "FormData", "Decimal", "Uint8Array", "ArrayBuffer"]);

function describe(checker: ts.TypeChecker, type: ts.Type, at: ts.Node, above: readonly ts.Type[]): string {
  if (type.isUnion()) {
    const members = [...new Set(type.types.map((one) => describe(checker, one, at, above)))].sort();
    const both = members.includes("true") && members.includes("false");
    const written = both ? [...members.filter((one) => one !== "true" && one !== "false"), "boolean"].sort() : members;
    return written.join(" | ");
  }
  if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return checker.typeToString(type, at);
  const name = type.symbol?.name;
  if (name && WHOLE.has(name)) return name;
  if (above.includes(type)) return `Again<${above.length - above.indexOf(type)}>`;
  const inside = [...above, type];
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const elements = checker.getTypeArguments(type as ts.TypeReference).map((one) => describe(checker, one, at, inside));
    return checker.isTupleType(type) ? `[${elements.join(", ")}]` : `Array<${elements.join(", ")}>`;
  }
  if (name === "Map" || name === "Set" || name === "ReadonlySet" || name === "ReadonlyMap") {
    const elements = checker.getTypeArguments(type as ts.TypeReference).map((one) => describe(checker, one, at, inside));
    return `${name.replace("Readonly", "")}<${elements.join(", ")}>`;
  }
  const properties = checker
    .getPropertiesOfType(type)
    .map((property) => {
      const optional = property.flags & ts.SymbolFlags.Optional;
      const written = describe(checker, checker.getTypeOfSymbolAtLocation(property, at), at, inside);
      return `${/^\w+$/.test(property.name) ? property.name : JSON.stringify(property.name)}${optional ? "?" : ""}: ${optional ? written.replace(/ \| undefined$/, "") : written}`;
    })
    .sort();
  for (const { keyType, type: value } of checker.getIndexInfosOfType(type)) {
    properties.push(`[key: ${checker.typeToString(keyType)}]: ${describe(checker, value, at, inside)}`);
  }
  return `{ ${properties.join("; ")} }`;
}

/**
 * The names of the fields a function reads from a form, followed into every function the form is
 * handed to. A name put together at run time has `*` for the part that is not known; `*` alone stands
 * for names this does not find out, such as those a callback reads.
 */
function formFields(checker: ts.TypeChecker, reader: ts.SignatureDeclaration, form: ts.ParameterDeclaration): Set<string> {
  const fields = new Set<string>();
  const seen = new Set<string>();

  const follow = (fn: ts.SignatureDeclaration, parameter: ts.ParameterDeclaration, names: ReadonlyMap<ts.Symbol, string>): void => {
    const body = "body" in fn ? (fn.body as ts.Node | undefined) : undefined;
    const target = checker.getSymbolAtLocation(parameter.name);
    const where = `${fn.getSourceFile().fileName}:${fn.pos}:${[...names.values()].join()}`;
    if (!body || !target) throw new Error(`the form of ${fn.getText().slice(0, 80)} cannot be followed`);
    if (seen.has(where)) return;
    seen.add(where);

    /** The names an argument stands for: usually one. */
    const namesOf = (argument: ts.Expression | undefined): string[] => {
      if (!argument) return ["*"];
      if (ts.isTemplateExpression(argument)) {
        const parts = argument.templateSpans.map((span) => namesOf(span.expression).join("|") + span.literal.text);
        return [argument.head.text + parts.join("")];
      }
      const symbol = ts.isIdentifier(argument) ? checker.getSymbolAtLocation(argument) : undefined;
      const known = symbol && names.get(symbol);
      if (known !== undefined) return known.split("|");
      const type = checker.getTypeAtLocation(argument);
      if (type.isStringLiteral()) return [type.value];
      if (type.isUnion() && type.types.every((one) => one.isStringLiteral())) {
        return type.types.map((one) => (one as ts.StringLiteralType).value);
      }
      // `const str = (key: string) => formData.get(key)`: the names are in its calls.
      const own = symbol?.valueDeclaration;
      if (own && ts.isParameter(own) && ts.isVariableDeclaration(own.parent.parent)) {
        const helper = checker.getSymbolAtLocation(own.parent.parent.name);
        const at = own.parent.parameters.indexOf(own);
        const calls: ts.CallExpression[] = [];
        const collect = (node: ts.Node): void => {
          if (ts.isCallExpression(node) && checker.getSymbolAtLocation(node.expression) === helper) calls.push(node);
          ts.forEachChild(node, collect);
        };
        collect(body);
        return calls.flatMap((call) => namesOf(call.arguments[at]));
      }
      return ["*"];
    };
    const nameOf = (argument: ts.Expression | undefined): string => namesOf(argument).join("|");

    /** A form gone through field by field: what the names it takes start with. */
    const starts = (): string[] => {
      const found: string[] = [];
      const collect = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "startsWith") {
          const type = node.arguments[0] && checker.getTypeAtLocation(node.arguments[0]);
          if (type?.isStringLiteral()) found.push(`${type.value}*`);
        }
        ts.forEachChild(node, collect);
      };
      collect(body);
      return found.length > 0 ? found : ["*"];
    };

    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === target && node.parent !== parameter) {
        const use = node.parent;
        if (ts.isPropertyAccessExpression(use) && use.expression === node && ts.isCallExpression(use.parent)) {
          const one = ["get", "getAll", "has"].includes(use.name.text);
          for (const name of one ? namesOf(use.parent.arguments[0]) : starts()) fields.add(name);
        } else if (ts.isCallExpression(use) && use.arguments.includes(node)) {
          const called = checker.getResolvedSignature(use)?.getDeclaration();
          const next = called?.parameters[use.arguments.indexOf(node)];
          if (!called || !next || !("body" in called)) fields.add("*");
          else {
            const known = new Map<ts.Symbol, string>();
            called.parameters.forEach((one, at) => {
              const symbol = checker.getSymbolAtLocation(one.name);
              const argument = use.arguments[at];
              if (symbol && argument && one !== next && checker.getTypeAtLocation(argument).flags & ts.TypeFlags.StringLike) {
                known.set(symbol, nameOf(argument));
              }
            });
            follow(called, next, known);
          }
        } else {
          fields.add("*");
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
  };

  follow(reader, form, new Map());
  return fields;
}

/** What the recorded inputs, sent by a page of the version before, would run into now: one line for
 * each, empty when nothing does. */
export function whatOlderPagesCannotFollow(recorded: ActionInputs, now: ActionInputs): string[] {
  const reasons: string[] = [];
  for (const [action, before] of Object.entries(recorded)) {
    const after = now[action];
    // Gone, renamed or moved: its id is unknown, and the page says that Stamporama was updated.
    if (!after) continue;
    // Next.js writes the number of the first six arguments an action uses into its id, so another
    // number is refused the same way.
    if (before.length !== after.length && Math.max(before.length, after.length) <= 6) continue;
    before.forEach((input, at) => {
      const reason = after[at] === undefined ? "is gone" : follows(typeOf(input), typeOf(after[at]!));
      if (reason) reasons.push(`${action}: ${input.slice(0, input.indexOf(":"))} ${reason}`);
    });
  }
  return reasons;
}

/** The type of a recorded input as the compiler's tree; a form is an object whose every field may be missing. */
function typeOf(input: string): ts.TypeNode {
  let written = input.slice(input.indexOf(": ") + 2);
  const form = /^Form\{(.*)\}$/.exec(written);
  if (form) {
    const fields = form[1] ? form[1].split(", ") : [];
    written = `{ ${fields.map((one) => `${JSON.stringify(one)}?: string`).join("; ")} }`;
  }
  // An argument that may be left out may be `undefined`.
  if (/^\w+\?: /.test(input)) written += " | undefined";
  const source = ts.createSourceFile("input.ts", `type Input = ${written};`, ts.ScriptTarget.Latest, true);
  return (source.statements[0] as ts.TypeAliasDeclaration).type;
}

const membersOf = (type: ts.TypeNode): readonly ts.TypeNode[] => (ts.isUnionTypeNode(type) ? type.types : [type]);
const saysNothing = (type: ts.TypeNode): boolean => type.getText() === "unknown" || type.getText() === "any";

/** Why a value of the type `before` is not understood where `after` is read, or null when it is. */
function follows(before: ts.TypeNode, after: ts.TypeNode): string | null {
  if (before.getText() === after.getText() || saysNothing(after)) return null;
  for (const member of membersOf(before)) {
    const reasons = membersOf(after).map((one) => followsOne(member, one));
    if (reasons.includes(null)) continue;
    // Of an object, what differs in it says more than that it is another one.
    return reasons.find((one) => !one!.startsWith("is no longer")) ?? `is no longer ${member.getText()}`;
  }
  return null;
}

function followsOne(before: ts.TypeNode, after: ts.TypeNode): string | null {
  const [was, is] = [before.getText(), after.getText()];
  if (was === is || saysNothing(after)) return null;
  if (ts.isLiteralTypeNode(before)) {
    const kind = before.literal.kind;
    if (kind === ts.SyntaxKind.StringLiteral && is === "string") return null;
    if (kind === ts.SyntaxKind.NumericLiteral && is === "number") return null;
    if ((kind === ts.SyntaxKind.TrueKeyword || kind === ts.SyntaxKind.FalseKeyword) && is === "boolean") return null;
  }
  if (ts.isTypeReferenceNode(before) && ts.isTypeReferenceNode(after) && before.typeName.getText() === after.typeName.getText()) {
    const [inside, now] = [before.typeArguments ?? [], after.typeArguments ?? []];
    if (inside.length > 0 && inside.length === now.length) {
      return inside.map((one, at) => follows(one, now[at]!)).find((one) => one !== null) ?? null;
    }
  }
  if (ts.isTypeLiteralNode(before) && ts.isTypeLiteralNode(after)) {
    const now = new Map(after.members.map((one) => [one.name?.getText() ?? "[key]", one]));
    for (const member of before.members) {
      const name = member.name?.getText() ?? "[key]";
      const same = now.get(name);
      now.delete(name);
      if (!same) return `loses ${name}`;
      if (member.questionToken && !same.questionToken && !mayBeMissing(same)) return `needs ${name}, which could be left out`;
      const reason = follows(valueOf(member), valueOf(same));
      if (reason) return `has another ${name}: it ${reason}`;
    }
    for (const [name, member] of now) if (!member.questionToken && !mayBeMissing(member) && name !== "[key]") return `needs ${name}, which is new`;
    return null;
  }
  return `is no longer ${was}`;
}

const valueOf = (member: ts.TypeElement): ts.TypeNode => (member as ts.PropertySignature | ts.IndexSignatureDeclaration).type!;
const mayBeMissing = (member: ts.TypeElement): boolean =>
  !ts.isIndexSignatureDeclaration(member) && membersOf(valueOf(member)).some((one) => one.getText() === "undefined");
