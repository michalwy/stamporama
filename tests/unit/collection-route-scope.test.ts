import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// **A read only token writes nothing through a collection route (#2743).** `resolveCollectionOwner`
// refuses a `read` token on every method but GET and HEAD, so a route that uses it is covered by its
// method alone. `resolveCollectionCaller` skips that rule for a route whose writing depends on its
// body, and such a route must decide with `canWrite` itself — this holds every one of them to it, so
// a new one cannot forget.

const ROOT = path.join(process.cwd(), "src", "app", "api", "collections");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

describe("collection routes and a token's scope (#2743)", () => {
  const files = routeFiles(ROOT);

  it("finds the collection routes", () => {
    assert.ok(files.length > 20, `only ${files.length} route files found under ${ROOT}`);
  });

  it("decides with canWrite wherever a route skips the method rule", () => {
    const skipping = files.filter((file) => readFileSync(file, "utf8").includes("resolveCollectionCaller("));
    assert.ok(skipping.length > 0, "the Colnect matcher asks resolveCollectionCaller");
    for (const file of skipping) {
      assert.match(readFileSync(file, "utf8"), /\.canWrite\b/, `${path.relative(process.cwd(), file)} never reads canWrite`);
    }
  });
});
