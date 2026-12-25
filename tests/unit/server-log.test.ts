import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { errorText, LoggableError, logWord } from "../../src/lib/platform/error-text";
import { logError, logInfo, logWarning } from "../../src/lib/platform/server-log";
import { errorTextsIn } from "../../scripts/error-texts/collect";

// What a person typed never reaches the server's log (#3653). A made-up name and address stand for it.
// Errors of the database itself are in `tests/integration/server-log.test.ts`.

const TYPED = "Anna Nowak, anna.nowak@example.test";
const TYPED_ANYWHERE = /nowak|example\.test/i;
const HERE = String.raw`tests/unit/server-log\.test\.ts:\d+:\d+`;

describe("an error in the log", () => {
  it("is its type, its code and its place, without its message", () => {
    assert.match(errorText(new TypeError(`bad value: ${TYPED}`)), new RegExp(`^TypeError at ${HERE}`));
    assert.match(errorText(Object.assign(new Error(TYPED), { code: "ENOSPC" })), new RegExp(`^Error ENOSPC at ${HERE}`));
    assert.match(errorText(Object.assign(new Error(TYPED), { status: 422 })), new RegExp(`^Error 422 at ${HERE}`));
    assert.match(errorText(Object.assign(new Error(TYPED), { $metadata: { httpStatusCode: 403 } })), /^Error 403 at /);
  });

  it("has its message when the words stand in our own source, with the values left out", () => {
    assert.match(errorText(new Error("Collection not found or access denied.")), /^Error: Collection not found or access denied\. at /);
    assert.match(errorText(new Error(`A contact named "${TYPED}" already exists in this collection.`)), /^Error: A contact named "…" already exists in this collection\. at /);
    assert.match(errorText(new Error("Connection terminated unexpectedly")), /^Error: Connection terminated unexpectedly at /);
    assert.doesNotMatch(errorText(new Error(`fetch failed ${TYPED}`)), /fetch failed/);
  });

  it("has its message when it is made of settings", () => {
    class SettingError extends LoggableError {}
    assert.equal(errorText(new SettingError("STAMPORAMA_X must be a number.\nIt is “y”.")), "Error: STAMPORAMA_X must be a number. It is “y”.");
  });

  it("has the database's own names beside the code, and no value", () => {
    const refused = Object.assign(new Error(TYPED), {
      code: "23505",
      severity: "ERROR",
      detail: `Key (name)=(${TYPED}) already exists.`,
      table: "Contact",
      constraint: "Contact_collectionId_name_key",
    });
    assert.match(errorText(refused), /^Error 23505 \(table Contact, constraint Contact_collectionId_name_key\) at /);
  });

  it("is told with its causes, three at most", () => {
    const cause = Object.assign(new Error(TYPED), { code: "ECONNREFUSED" });
    assert.match(errorText(new Error(TYPED, { cause })), new RegExp(`^Error at ${HERE}.*; cause: Error ECONNREFUSED at ${HERE}`));
    const round = new Error(TYPED);
    round.cause = round;
    assert.equal(errorText(round).split("; cause: ").length, 4);
    assert.match(errorText(new Error("x", { cause: TYPED })), /; cause: not an error but string$/);
  });

  it("is told by its place in a build, and by a library's only when none is ours", () => {
    const at = (...calls: string[]) => errorText(Object.assign(new Error("x"), { stack: ["Error: x", ...calls.map((call) => `    at ${call}`)].join("\n") }));
    const library = "Client.query (/app/node_modules/.pnpm/pg@8.23.1/node_modules/pg/lib/client.js:545:17)";
    assert.equal(at(library, "async o (/app/.next/server/chunks/64000.js:12:99321)"), "Error at .next/server/chunks/64000.js:12:99321");
    assert.equal(at("async /app/.next/server/app/api/s/[token]/choice/route.js:1:2"), "Error at .next/server/app/api/s/[token]/choice/route.js:1:2");
    assert.equal(at("run (file:///app/build/worker.mjs:120:7)"), "Error at build/worker.mjs:120:7");
    assert.equal(at(library, "node:internal/process/task_queues:104:5"), "Error in pg/lib/client.js:545:17");
  });

  it("brings nothing typed in, whatever it is made of", () => {
    const named = new Error("x");
    named.name = TYPED;
    const coded = Object.assign(new Error("x"), { code: TYPED, severity: "ERROR", table: TYPED, constraint: `a ${TYPED}` });
    const viaPrisma = Object.assign(new Error("x"), {
      meta: { modelName: TYPED, target: [TYPED], driverAdapterError: { cause: { kind: TYPED, originalMessage: TYPED, constraint: { fields: [TYPED] } } } },
    });
    const changed = new Error(TYPED);
    changed.message = "changed";
    const emptied = new Error(TYPED);
    emptied.message = "";
    const likeACall = new Error(`x\n    at anna.nowak (/app/src/anna.nowak.ts:1:2)`);
    const noStack = Object.assign(new Error(TYPED), { stack: undefined });
    for (const thrown of [named, coded, viaPrisma, changed, emptied, likeACall, noStack, TYPED, { message: TYPED }, [TYPED], null, undefined]) {
      const text = errorText(thrown);
      assert.doesNotMatch(text, TYPED_ANYWHERE);
      assert.ok(!text.includes("\n"));
    }
    assert.equal(errorText(TYPED), "not an error but string");
    assert.equal(errorText(undefined), "not an error but undefined");
  });

  it("holds a word from outside to a form", () => {
    assert.equal(logWord("2025-03-26"), "2025-03-26");
    for (const wrong of [TYPED, "two words", "", "a".repeat(81), {}]) assert.equal(logWord(wrong), "other");
  });
});

describe("the words of our own errors", () => {
  it("are read from the sources as the pieces between the values", () => {
    const source = `
      export class TakenError extends Error { constructor(name: string) { super(\`A goal called "\${name}" is there.\`); } }
      class Base { constructor() { super("not an error's"); } }
      if (a) throw new Error("Not found " + "here.");
      if (b) throw new ApiError(\`\${a}: \${b}\`);
      if (c) throw new Error(message);
      if (d) reject(new TypeError(\`No \${a} and no \${b} given.\`));`;
    assert.deepEqual(errorTextsIn(source, "x.ts"), [['A goal called "', '" is there.'], ["Not found here."], ["No ", " and no ", " given."]]);
  });
});

/** What `tests/fixtures/loud-process.ts` writes, and how it ends. */
function loudProcess(how: string, env: Record<string, string> = {}): Promise<{ code: unknown; lines: string[] }> {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--import", "tsx", path.join(root, "tests/fixtures/loud-process.ts"), how],
      { cwd: root, env: { ...process.env, ...env } },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, lines: (stdout + stderr).trim().split("\n") })
    );
  });
}

describe("the server's log", () => {
  it("writes a line with the error behind it", (t) => {
    const lines: unknown[][] = [];
    for (const method of ["log", "warn", "error"] as const) t.mock.method(console, method, (...said: unknown[]) => void lines.push([method, ...said]));
    logInfo("[x] done");
    logWarning("[x] copy c1 left alone");
    logError("[x] copy c1 failed", new Error(TYPED));
    logError("[x] failed", undefined);
    assert.deepEqual(lines[0], ["log", "[x] done"]);
    assert.deepEqual(lines[1], ["warn", "[x] copy c1 left alone"]);
    assert.match(String(lines[2][1]), new RegExp(`^\\[x\\] copy c1 failed: Error at ${HERE}`));
    assert.deepEqual(lines[3], ["error", "[x] failed: not an error but undefined"]);
    assert.ok(lines.every((line) => line.length === 2));
  });

  it("takes the text off what a library prints, and says where it is written", async () => {
    const { code, lines } = await loudProcess("print");
    assert.equal(code, 0);
    assert.doesNotMatch(lines.join("\n"), TYPED_ANYWHERE);
    const place = String.raw`written at tests/fixtures/loud-process\.ts:\d+:\d+`;
    const expected = [
      String.raw`\[library\] a text that is left out, ${place}`,
      String.raw`\[library\] Invalid origin, ${place}`,
      String.raw`\[library\] an error \(digest 1234567\), ${place}.*: RangeError at tests/fixtures/loud-process\.ts:\d+:\d+`,
      String.raw`\[library\] a text that is left out, ${place}`,
      String.raw`\[own\] a line of ours`,
      String.raw`\[own\] another: RangeError at tests/fixtures/loud-process\.ts:\d+:\d+`,
    ];
    assert.equal(lines.length, expected.length, lines.join("\n"));
    // Standard output and standard error are two streams, so their order is not one.
    for (const pattern of expected) assert.ok(lines.some((line) => new RegExp(`^${pattern}`).test(line)), `${pattern}\n${lines.join("\n")}`);
  });

  it("leaves the console alone in development, and shows the whole error there", async () => {
    const { lines } = await loudProcess("print", { NODE_ENV: "development" });
    assert.equal(lines.filter((line) => line.includes("[library]")).length, 0);
    assert.match(lines.join("\n"), TYPED_ANYWHERE);
  });
});
