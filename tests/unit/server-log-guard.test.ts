import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter } from "eslint";

// The server's log is written through `src/lib/platform/server-log.ts` only (#3653), and `eslint.config.mjs`
// says so. This holds its rules against the lines they are there for, and against being switched off.

const root = fileURLToPath(new URL("../..", import.meta.url));

type Rules = { files?: string[]; ignores?: string[]; rules?: Linter.RulesRecord };

async function guard(): Promise<Rules> {
  const { default: config } = (await import(pathToFileURL(path.join(root, "eslint.config.mjs")).href)) as { default: Rules[] };
  const found = config.filter(({ rules }) => rules && "no-console" in rules);
  assert.equal(found.length, 1, "one object of the lint config says how the log is written");
  return found[0];
}

async function complaints(code: string, filename = "src/lib/example.ts"): Promise<string[]> {
  const { files, ignores, rules } = await guard();
  // The second object matches the file the first leaves out, which would otherwise be a complaint of its own.
  const messages = new Linter().verify(code, [{ files, ignores, rules }, { files: ["**/*.ts"] }], { filename });
  return messages.map(({ ruleId, message }) => ruleId ?? message);
}

describe("the guard on the server's log", () => {
  it("refuses the console, with an error and without", async () => {
    for (const line of ['console.error("[x] failed", err);', 'console.warn("[x] failed", err);', 'console.log("[x] done");', "promise.catch(console.error);"]) {
      assert.deepEqual(await complaints(line), ["no-console"], line);
    }
    assert.deepEqual(await complaints("process.stderr.write(String(err));"), ["no-restricted-syntax"]);
  });

  it("refuses an error's words in the text of a line", async () => {
    for (const line of [
      "logError(`[x] failed: ${err.message}`);",
      'logWarning("[x] failed: " + error.message);',
      "logWarning(`[x] failed: ${String(err)}`);",
      "logInfo(`[x] failed: ${error instanceof Error ? error.message : 1}`);",
      "logError(err.message);",
      "logError(String(err));",
      "logError(`[x] failed: ${err}`);",
    ]) {
      assert.ok((await complaints(line)).includes("no-restricted-syntax"), line);
    }
  });

  it("lets the log's own functions be used, and itself use the console", async () => {
    assert.deepEqual(await complaints('logError(`[x] copy ${copy.id} failed`, err);\nlogInfo("[x] done");'), []);
    assert.deepEqual(await complaints("console.error(line);", "src/lib/platform/server-log.ts"), []);
  });

  it("is switched off in one place only, whose lines a browser writes", () => {
    const off = /eslint-disable[^\n]*(no-console|no-restricted-syntax)/;
    const read = (file: string) => readFileSync(path.join(root, "src", file), "utf8");
    const sources = readdirSync(path.join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !file.startsWith("generated")
    );
    const switched = sources.filter((file) => off.test(read(file)));
    assert.deepEqual(switched, ["app/c/[collectionSlug]/offers/assistant-handoff.ts"]);
    assert.match(read(switched[0]), /^"use client";/m);
  });
});
