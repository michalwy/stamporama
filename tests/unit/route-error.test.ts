import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter } from "eslint";
import { setReporter } from "../../src/lib/platform/error-reporter";
import { isNotFound, NotFoundError } from "../../src/lib/platform/not-found";
import { routeError, ROUTE_ERROR_MESSAGE } from "../../src/lib/platform/route-error";
import { missingFileAsNotFound } from "../../src/lib/storage/missing-file";

// A route answers 404 for what is not there and for nothing else: a fault is logged, reported where the
// installation asks for it, and answered 500 (#3686). The routes themselves, on a database, are in
// `tests/integration/route-error.test.ts`.

const root = fileURLToPath(new URL("../..", import.meta.url));

/** What an answer says, with the lines it left in the log and the errors it handed to a reporter. */
async function answered(give: () => Response) {
  const lines: string[] = [];
  const reported: unknown[] = [];
  mock.method(console, "error", (line: string) => lines.push(line));
  setReporter({ error: (error) => reported.push(error), browserError: () => {}, sent: async () => {} });
  const response = give();
  return { status: response.status, body: (await response.json()) as unknown, headers: response.headers, lines, reported };
}

describe("the answer to an error a route does not know", () => {
  afterEach(() => {
    mock.restoreAll();
    setReporter(null);
  });

  it("is 404 for what is not there, in the same words whatever the reason, and nothing is logged", async () => {
    class OfAnotherCollection extends NotFoundError {}
    for (const error of [new NotFoundError("Offer not found or access denied."), new OfAnotherCollection("Stamp not found in this collection.")]) {
      const { status, body, lines, reported } = await answered(() => routeError(error));
      assert.deepEqual([status, body, lines, reported], [404, { error: "Not found" }, [], []]);
    }
  });

  it("is 500 for anything else, with one line in the log and one report", async () => {
    const typed = "Anna Nowak, anna.nowak@example.test";
    const fault = new TypeError(`cannot read ${typed}`);
    const { status, body, lines, reported } = await answered(() => routeError(fault));
    assert.deepEqual([status, body, reported], [500, { error: ROUTE_ERROR_MESSAGE }, [fault]]);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[api\] a request failed, answered at tests\/unit\/route-error\.test\.ts:\d+:\d+.*: TypeError at /);
    assert.doesNotMatch(lines[0], /nowak/i);
  });

  it("is 500 for a plain error that only says so, and for something thrown that is no error", async () => {
    for (const thrown of [Object.assign(new Error("x"), { code: "P2025" }), "not found", null, undefined]) {
      assert.equal((await answered(() => routeError(thrown))).status, 500);
    }
  });

  it("takes the route's own sentence and headers", async () => {
    const { body, headers } = await answered(() => routeError(new Error("x"), { message: "Try later.", headers: { "X-Content-Type-Options": "nosniff" } }));
    assert.deepEqual([body, headers.get("X-Content-Type-Options")], [{ error: "Try later." }, "nosniff"]);
  });
});

describe("a file a storage does not give", () => {
  it("is not found when it is missing", () => {
    for (const error of [
      Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }),
      Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } }),
      Object.assign(new Error("No such object: bucket/key"), { code: 404 }),
    ]) {
      assert.ok(isNotFound(missingFileAsNotFound(error)), error.message);
    }
  });

  it("is a fault when the storage failed", () => {
    for (const error of [
      Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }),
      Object.assign(new Error("The specified bucket does not exist"), { name: "NoSuchBucket", $metadata: { httpStatusCode: 404 } }),
      Object.assign(new Error("The specified bucket does not exist."), { code: 404 }),
      Object.assign(new Error("Access Denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }),
      new TypeError("fetch failed"),
    ]) {
      assert.equal(missingFileAsNotFound(error), error);
      assert.equal(isNotFound(error), false);
    }
  });
});

describe("the guard on what a route does with an error", () => {
  /** The lint config's own last word on `no-restricted-syntax` for a file, as ESLint puts it together. */
  async function complaints(code: string, filename: string): Promise<number> {
    const { default: config } = (await import(pathToFileURL(path.join(root, "eslint.config.mjs")).href)) as { default: Linter.Config[] };
    const ours = config
      .filter(({ rules }) => rules && "no-restricted-syntax" in rules)
      .map(({ files, ignores = [], rules }) => ({ files, ignores, rules: { "no-restricted-syntax": rules!["no-restricted-syntax"] } }));
    const messages = new Linter().verify(code, ours, { filename });
    assert.ok(messages.every(({ ruleId }) => ruleId === "no-restricted-syntax"), JSON.stringify(messages));
    return messages.length;
  }
  const ROUTE = "src/app/api/collections/[collectionId]/offers/route.ts";
  const caught = (body: string) => `async function GET() { try { return await list(); } catch (error) { ${body} } }`;

  it("refuses a 404 for whatever was thrown", async () => {
    for (const body of [
      'return NextResponse.json({ error: "Not found" }, { status: 404 });',
      'if (error instanceof Refusal) return refused(error); return NextResponse.json({ error: "Not found" }, { status: 404 });',
      'logError("[x] failed", error); return refuse("Not found", 404);',
    ]) {
      assert.equal(await complaints(caught(body), ROUTE), 1, body);
    }
  });

  it("refuses a 500 that nobody logged", async () => {
    assert.equal(await complaints(caught('return NextResponse.json({ error: "Failed" }, { status: 500 });'), ROUTE), 1);
    assert.equal(await complaints(caught('logError("[x] failed", error); return NextResponse.json({ error: "Failed" }, { status: 500 });'), ROUTE), 0);
  });

  it("lets a known refusal be answered 404, and the rest go to the helper", async () => {
    assert.equal(await complaints(caught("if (error instanceof Refusal) return NextResponse.json({}, { status: 404 }); return routeError(error);"), ROUTE), 0);
    assert.equal(await complaints('function GET() { if (!found) return NextResponse.json({}, { status: 404 }); }', ROUTE), 0);
  });

  it('refuses a plain Error that says "not found", in a route and in the app\'s own modules', async () => {
    for (const file of [ROUTE, "src/lib/offers/access.ts"]) {
      assert.equal(await complaints('throw new Error("Offer not found or access denied.");', file), 1);
      assert.equal(await complaints("throw new Error(`${what} not found.`);", file), 1);
      assert.equal(await complaints('throw new NotFoundError("Offer not found or access denied.");', file), 0);
    }
  });

  it("keeps the rules on the log in a route", async () => {
    assert.equal(await complaints("logError(`[x] failed: ${error.message}`);", ROUTE), 1);
  });
});
