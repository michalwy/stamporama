import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import { actionModules } from "../../scripts/server-actions/inputs";
import { USE_EVENTS, marketplaceWord, used, type UseEventName } from "../../src/lib/platform/use-events";
import { ROOT } from "./import-graph";
import uncounted from "../fixtures/uncounted-use.json";

// What may be said of a use of a feature, and that no feature is forgotten (#3685; ADR-0103).

const TYPED = "Anna Nowak, anna.nowak@example.test";
/** As a caller that got past the compiler. */
const usedAnyhow = used as (event: UseEventName, given?: Record<string, unknown>) => ReturnType<typeof used>;

describe("a use of a feature", () => {
  it("is a word of the list, with a count told as a range", () => {
    assert.deepEqual(used("trade_created"), { event: "trade_created", properties: {} });
    const told = (count: number) => used("offers_created", { how_many: count })?.properties.how_many;
    assert.deepEqual([1, 2, 5, 6, 20, 21, 100, 101, 5000].map(told), ["1", "2-5", "2-5", "6-20", "6-20", "21-100", "21-100", "over-100", "over-100"]);
  });

  it("is none when nothing was done", () => {
    for (const how_many of [0, -1, NaN, undefined, TYPED]) assert.equal(usedAnyhow("offers_created", { how_many }), null);
  });

  it("holds nothing beside it that is not on a list", () => {
    for (const [event, { with: lists }] of Object.entries(USE_EVENTS as Record<string, { with?: Record<string, readonly string[]> }>)) {
      const given = Object.fromEntries([...Object.keys(lists ?? {}), "note"].map((name) => [name, name === "how_many" ? 3 : TYPED]));
      const told = usedAnyhow(event as UseEventName, given);
      assert.deepEqual(Object.keys(told!.properties), Object.keys(lists ?? {}), event);
      assert.doesNotMatch(JSON.stringify(told), /nowak/i, event);
    }
  });

  it("names a marketplace the app has a module for, and no other", () => {
    assert.equal(marketplaceWord("allegro"), "allegro");
    assert.equal(marketplaceWord(null), "other");
    assert.equal(marketplaceWord(TYPED), "other");
  });

  it("is named in small letters, a thing and what became of it", () => {
    for (const [event, { says }] of Object.entries(USE_EVENTS)) {
      assert.match(event, /^[a-z]+(_[a-z]+)+$/);
      assert.match(says, /^[A-Z].*\.$/, event);
    }
  });
});

// The agent operations are held to the same list by `tests/integration/agent-api-use-events.test.ts`: the registry
// brings the database with it.
describe("a feature somebody can use", () => {
  const COUNTS = /\bcount\w*Use\(/;
  /** Reads, by their name. */
  const READS = /^(get|list|read|preview|count)[A-Z]/;
  const listed = Object.values(uncounted).flat();

  /** Every exported action, with whether its own body counts a use. */
  const actions = new Map<string, boolean>();
  for (const file of actionModules().modules) {
    const source = ts.createSourceFile(file, readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      const exported = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);
      if (!exported || !ts.isFunctionDeclaration(statement) || !statement.name) continue;
      actions.set(`action ${file.replace("src/app/actions/", "")}#${statement.name.text}`, COUNTS.test(statement.getText(source)));
    }
  }

  /** Every address that takes something. */
  const routes = new Map<string, boolean>();
  for (const file of globSync("src/app/**/route.ts", { cwd: ROOT }).map((file) => file.replaceAll(path.sep, "/"))) {
    const text = readFileSync(path.join(ROOT, file), "utf8");
    if (!/export (async )?(function|const) (POST|PUT|PATCH|DELETE)\b/.test(text)) continue;
    routes.set(`route ${file.replace("src/app", "").replace("/route.ts", "")}`, COUNTS.test(text));
  }

  it("has an event, or stands on the list with the reason for having none", () => {
    assert.ok(actions.size > 700 && routes.size > 40, "the actions and the routes were found");
    const forgotten = [...actions, ...routes]
      .filter(([name, counts]) => !counts && !READS.test(name.split("#")[1] ?? "") && !listed.includes(name))
      .map(([name]) => name);
    assert.deepEqual(forgotten, [], "count it with `countUse`, or say in tests/fixtures/uncounted-use.json why not");
  });

  it("is on that list once, only while it exists, and not when it is counted", () => {
    assert.deepEqual(listed.filter((name, at) => listed.indexOf(name) !== at), []);
    const known = new Map([...actions, ...routes]);
    assert.deepEqual(listed.filter((name) => !name.startsWith("operation ") && known.get(name) !== false), []);
  });

  it("uses every event of the list", () => {
    const code = globSync("src/{app,lib}/**/*.{ts,tsx}", { cwd: ROOT })
      .filter((file) => !file.endsWith("platform/use-events.ts"))
      .map((file) => readFileSync(path.join(ROOT, file), "utf8"))
      .filter((text) => text.includes("used("))
      .join("\n");
    assert.deepEqual(Object.keys(USE_EVENTS).filter((event) => !code.includes(`used("${event}"`)), []);
  });
});
