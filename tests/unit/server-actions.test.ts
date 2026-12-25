import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  inlineActions,
  readActionInputs,
  readRecord,
  actionModules,
  whatOlderPagesCannotFollow,
} from "../../scripts/server-actions/inputs";
import { ROOT } from "./import-graph";

// A page left open across an update goes on calling the server (#3661, ADR-0094 decision 14). Three
// things make that safe, and each has its test: the ids of the actions do not change, no action takes a
// value the public key would protect, and an action still understands what the older page sends.

const { modules, inline } = actionModules();

describe("the ids of the server actions", () => {
  it("are made with one key in every build, whatever the environment says", () => {
    const print = 'import("./next.config.mjs").then(() => console.log(process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY))';
    for (const NEXT_SERVER_ACTIONS_ENCRYPTION_KEY of ["", "another"]) {
      const env = { ...process.env, NEXT_SERVER_ACTIONS_ENCRYPTION_KEY };
      const key = execFileSync(process.execPath, ["-e", print], { cwd: ROOT, env, encoding: "utf8" }).trim();
      // Another one refuses every open page once: a decision, not a tidying.
      assert.equal(key, "yWKZ5FZM0zrf1tPkyi18GNQYbBi5XzYH2DTWoPIyfWE=");
    }
  });

  it("are checked after every build", () => {
    // They exist only there. The same script fails when Next.js makes them in another way.
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    assert.match(scripts.postbuild ?? "", /&& node scripts\/server-actions\/check-ids\.mjs$/);
  });

  it("hold the folder the image is built in, so it stays /app", () => {
    const stage = readFileSync(path.join(ROOT, "Dockerfile"), "utf8").split(/^FROM /m).find((one) => one.startsWith("base AS builder"));
    assert.deepEqual(stage?.match(/^WORKDIR .*$/gm), ["WORKDIR /app"]);
  });
});

describe("an inline server action", () => {
  it("is not in the app: Next.js encrypts what it takes from its component with the public key", () => {
    assert.deepEqual(inline, [], "write the action in a file of src/app/actions and pass it what it needs");
    assert.ok(modules.length > 50, "the search found the app's actions");
  });

  it("is found wherever it is written", () => {
    const text = `
      async function declared() { "use server"; }
      const arrow = async () => { 'use server'; await save(); };
      const object = { async method() { "use server"; } };
      const words = "use server"; // no action
      function page() { return <form action={async () => { "use server"; }} />; }
    `;
    const found = inlineActions(ts.createSourceFile("page.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    assert.deepEqual(found, ["page.tsx:2", "page.tsx:3", "page.tsx:4", "page.tsx:6"]);
  });
});

describe("what a page of the version before sends", () => {
  it("is still understood, and the record says what is sent now", () => {
    const [recorded, now] = [readRecord(), readActionInputs(modules)];
    assert.deepEqual(
      whatOlderPagesCannotFollow(recorded, now),
      [],
      "an older page would be misread: make the new part optional, or give the action a new name",
    );
    const changed = [...new Set([...Object.keys(recorded), ...Object.keys(now)])].filter(
      (name) => JSON.stringify(recorded[name]) !== JSON.stringify(now[name]),
    );
    assert.deepEqual(changed, [], "run `pnpm actions:record` and commit scripts/server-actions/inputs.json");
  });

  const save = (...inputs: string[]) => ({ "src/app/actions/things.ts#saveAction": inputs });
  const wrong = (before: string, after: string) => whatOlderPagesCannotFollow(save(before), save(after));

  it("is followed by an input that asks for no more, and takes no less", () => {
    const pairs = [
      ["id: string", "id: string"],
      ["id: string", "thing: string"],
      ["id: string", "id: null | string"],
      ['kind: "a" | "b"', 'kind: "a" | "b" | "c"'],
      ['kind: "a"', "kind: string"],
      ["on: true", "on: boolean"],
      ["id: string", "id: unknown"],
      ["input: { name: string }", "input: { name: string; note?: string }"],
      ["input: { name: string }", "input: { name: string; note: string | undefined }"],
      ["input: { lines: Array<{ id: string }> }", "input: { lines: Array<{ id: string; note?: null | string }> }"],
      ["input: null | { id: string }", "input: null | undefined | { id: string; note?: string }"],
      ["formData: Form{name}", "formData: Form{name, note}"],
      ["limit?: number", "limit?: null | number"],
    ] as const;
    for (const [before, after] of pairs) assert.deepEqual(wrong(before, after), [], `${before} → ${after}`);
  });

  it("is misread by any other, and the reason names what", () => {
    const pairs = [
      ["id: string", "id: number", "id is no longer string"],
      ['kind: "a" | "b"', 'kind: "a"', 'kind is no longer "b"'],
      ["id: null | string", "id: string", "id is no longer null"],
      ["input: { name: string }", "input: { name: string; note: string }", "input needs note, which is new"],
      ["input: { name: string; note?: string }", "input: { name: string }", "input loses note"],
      ["input: { note?: string }", "input: { note: string }", "input needs note, which could be left out"],
      ["input: { lines: Array<{ id: string }> }", "input: { lines: Array<{ id: number }> }", "input has another lines: it has another id: it is no longer string"],
      ["formData: Form{name, note}", "formData: Form{name}", "formData loses \"note\""],
      ["limit?: number", "limit: number", "limit? is no longer undefined"],
    ] as const;
    for (const [before, after, reason] of pairs) {
      assert.deepEqual(wrong(before, after), [`src/app/actions/things.ts#saveAction: ${reason}`], `${before} → ${after}`);
    }
  });

  it("is refused by the id itself when the action is gone, has moved, or takes another number of arguments", () => {
    assert.deepEqual(whatOlderPagesCannotFollow(save("id: string"), {}), []);
    assert.deepEqual(whatOlderPagesCannotFollow(save("id: string"), save("id: string", "note: string")), []);
    // The id counts the first six only.
    const seven = ["a: string", "b: string", "c: string", "d: string", "e: string", "f: string", "g: string"];
    assert.deepEqual(whatOlderPagesCannotFollow(save(...seven), save(...seven.slice(0, 6))), ["src/app/actions/things.ts#saveAction: g is gone"]);
  });
});
