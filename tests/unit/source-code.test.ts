import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sourceCodeLabel } from "../../src/lib/source-code";

// The licence and the offer of the source (#3441).

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("sourceCodeLabel", () => {
  it("follows the page's language and falls back to English", () => {
    assert.equal(sourceCodeLabel("pl-PL"), "Kod źródłowy");
    assert.equal(sourceCodeLabel("DE"), "Quellcode");
    assert.equal(sourceCodeLabel("fr"), "Source code");
    assert.equal(sourceCodeLabel(null), "Source code");
    assert.equal(sourceCodeLabel(), "Source code");
  });
});

describe("the project's licence", () => {
  it("is stated the same in both packages", () => {
    for (const path of ["package.json", "extension/package.json"]) {
      assert.equal(JSON.parse(read(path)).license, "AGPL-3.0-only", path);
    }
  });

  it("offers the source on sign-in, in the sidebar and on shared pages", () => {
    for (const path of [
      "src/app/sign-in/sign-in-form.tsx",
      "src/app/c/[collectionSlug]/collection-sidebar.tsx",
      "src/app/feedback/report-problem.tsx",
    ]) {
      assert.match(read(path), /<SourceCodeLink\b/, path);
    }
  });
});
