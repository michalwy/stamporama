import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// `.github/workflows/release.yml` cuts a release (#2704, #3016, #3568). What keeps it safe is pinned here:
// only a manual dispatch from `main` starts it, it runs on GitHub-hosted runners, nothing is tagged or
// published before the commit is checked and the image was started, no job waits for another run, and
// no input reaches a `run:` script except through `env:`. Read as text: there is no YAML parser among
// this repository's dependencies.

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const text = readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8");
const lines = text.split("\n").filter((line) => !/^\s*#/.test(line));
const has = (re: RegExp) => lines.some((line) => re.test(line));

function childrenOf(key: string) {
  const start = lines.findIndex((line) => line === `${key}:`);
  assert.notEqual(start, -1, `no top-level "${key}:"`);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const match = line.match(/^ {2}([A-Za-z_-]+):/);
    if (match) out.push(match[1]);
  }
  return out;
}

function job(name: string) {
  const start = lines.indexOf(`  ${name}:`, lines.indexOf("jobs:"));
  assert.notEqual(start, -1, `no job "${name}"`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {0,2}\S/.test(line));
  return end === -1 ? rest : rest.slice(0, end);
}

describe("release workflow", () => {
  it("starts only by a manual dispatch", () => {
    assert.deepEqual(childrenOf("on"), ["workflow_dispatch"]);
  });

  it("runs only in michalwy/stamporama, from main, on GitHub-hosted runners", () => {
    // Every other job needs this one's success, by name.
    assert.ok(job("gate").includes("    if: github.repository == 'michalwy/stamporama' && github.ref == 'refs/heads/main'"));
    const runners = lines.filter((line) => /runs-on:|^ {12}runner:/.test(line)).map((line) => line.split(": ")[1]);
    assert.deepEqual([...new Set(runners)].sort(), ["${{ matrix.runner }}", "ubuntu-24.04-arm", "ubuntu-latest"]);
  });

  it("is never cancelled halfway", () => {
    assert.ok(has(/^ {2}cancel-in-progress: false$/));
  });

  it("checks the commit, builds, publishes, and only then tags and releases", () => {
    assert.deepEqual(childrenOf("jobs"), ["gate", "checks", "build-image", "start-image", "publish-image", "release"]);
    const needs = (name: string) => job(name).find((line) => /^ {4}needs: /.test(line))?.trim();
    assert.equal(needs("checks"), "needs: [gate]");
    assert.equal(needs("build-image"), "needs: [gate, checks]");
    assert.equal(needs("start-image"), "needs: [build-image]");
    assert.equal(needs("publish-image"), "needs: [build-image, start-image]");
    assert.equal(needs("release"), "needs: [gate, publish-image]");

    const steps = (name: string) => job(name).filter((line) => /^ {6}- name: /.test(line)).map((line) => line.slice(14));
    assert.deepEqual(steps("release"), [
      "Check out repository",
      "Check that this run may still write the version's names",
      "Create the annotated tag",
      "Publish the GitHub Release",
      "Start the extension's submission on the tag",
    ]);
    for (const name of ["gate", "build-image", "start-image", "publish-image"]) {
      assert.ok(!job(name).some((line) => /-X POST|contents: write/.test(line)), `${name} writes to the repository`);
    }
    assert.ok(!has(/latest"? ?-f sha|refs\/tags\/latest/), "no moving latest tag (#3375)");
  });

  it("starts the image it built, by its digest, in a job that may only read (#3611)", () => {
    const start = job("start-image");
    assert.ok(!start.some((line) => /: write$/.test(line)));
    assert.ok(start.includes("        uses: ./.github/actions/start-image"));
    assert.ok(start.includes("          image: ${{ steps.pull.outputs.ref }}"));
    // What the build leaves is what is started, on the same platforms.
    const platforms = (name: string) => job(name).filter((line) => /^ {10}- platform: |^ {12}runner: /.test(line));
    assert.deepEqual(platforms("start-image"), platforms("build-image"));
    for (const digests of start.filter((line) => line.startsWith("            digests: "))) {
      assert.match(digests, /digests-linux-(amd64|arm64)$/);
    }
    // And what gets the names is compared with it.
    assert.ok(job("publish-image").some((line) => line.includes("scripts/ci/check-published.sh")));
  });

  // A job after a skipped one runs only if its `if:` says so, and then the `if:` alone keeps an
  // unchecked commit out: a skipped `checks` counts only beside a run that tested the same files.
  it("lets nothing through on a skipped or failed check", () => {
    const condition = (name: string) => {
      const from = job(name).findIndex((line) => /^ {4}if:/.test(line));
      const rest = job(name).slice(from + 1);
      return [job(name)[from], ...rest.slice(0, rest.findIndex((line) => !/^ {6}/.test(line)))].map((line) => line.trim()).join(" ");
    };
    assert.equal(condition("checks"), "if: needs.gate.outputs.tested_run == '' && needs.gate.outputs.released != 'true'");
    assert.equal(
      condition("build-image"),
      "if: >- !cancelled() && needs.gate.result == 'success' && needs.gate.outputs.released != 'true' " +
        "&& (needs.checks.result == 'success' || (needs.checks.result == 'skipped' && needs.gate.outputs.tested_run != ''))",
    );
    assert.equal(condition("start-image"), "if: ${{ !cancelled() && needs.build-image.result == 'success' }}");
    assert.equal(
      condition("publish-image"),
      "if: ${{ !cancelled() && needs.build-image.result == 'success' && needs.start-image.result == 'success' }}",
    );
    assert.equal(
      condition("release"),
      "if: >- !cancelled() && needs.gate.result == 'success' " +
        "&& (needs.publish-image.result == 'success' || needs.gate.outputs.released == 'true')",
    );
  });

  it("has no job that waits for another run", () => {
    assert.ok(!has(/^\s*(sleep|while|until)\b/));
  });

  it("puts no expression inside a run: script, where free-text notes could become shell", () => {
    let indent = -1;
    for (const line of lines) {
      if (indent >= 0) {
        if (line.trim() !== "" && line.search(/\S/) <= indent) indent = -1;
        else assert.ok(!line.includes("${{"), `expression inside run: ${line.trim()}`);
      }
      if (/^\s*run: \|$/.test(line)) indent = line.search(/\S/);
    }
  });
});

describe("a run of the image by hand (#3611)", () => {
  const image = readFileSync(path.join(repoRoot, ".github", "workflows", "image.yml"), "utf8");

  it("starts by hand only, tries what a release tries and publishes nothing", () => {
    assert.match(image, /^on:\n {2}workflow_dispatch:\n\npermissions:\n {2}contents: read\n/m);
    assert.match(image, /^ {8}uses: \.\/\.github\/actions\/start-image$/m);
    assert.doesNotMatch(image, /: write$|push: true|push=true|login-action/m);
  });
});

// The one thing of a release that runs on the tag (#3568). It skips the suites, so a published Release
// has to stand for them.
describe("the extension's submission", () => {
  const ci = readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
  const submission = ci.slice(ci.indexOf("\n  publish-extension:\n"));

  it("needs the published Release before anything else when the suites are skipped", () => {
    const first = submission.slice(submission.indexOf("    steps:\n"));
    assert.match(first, /^ {4}steps:\n {6}- name: Require the published Release that stands for the suites\n {8}if: inputs\.extension_only\n/);
  });

  it("needs every suite when they are not", () => {
    for (const suite of ["static-checks", "unit", "integration", "extension"]) {
      assert.ok(submission.includes(`needs.${suite}.result == 'success'`), suite);
    }
  });
});
