import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Who tested these files (#3568, #3611)? `scripts/ci/main-run.sh` asks it for a release and
// `scripts/ci/tested-tree.sh` for `main`. They are run here against a `gh` that answers what each case says.
// Three answers are possible, and mixing them up is how an unchecked commit would be released: a run's id,
// nothing (the suites run now), a refusal.

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const scripts = path.join(repoRoot, "scripts", "ci");
const sha = "0123456789abcdef0123456789abcdef01234567";
const tree = "89abcdef0123456789abcdef0123456789abcdef";
const suites = ["Static checks", "Unit tests", "Integration tests", "Extension checks"];
const MAIN = 7;
const PULL = 9;

type Job = { name: string; conclusion: string };
type Artifact = { workflow_run: { id: number; repository_id: number; head_repository_id: number } };
/** What `gh` answers; null is a refusal. */
type Answers = {
  runs?: object[] | null;
  jobs?: Job[] | null;
  artifacts?: Artifact[] | null;
  pull?: object | null;
  pullJobs?: Job[] | null;
};

const run = (conclusion: string | null, startedAt = "2026-12-22T10:00:00Z") => ({
  id: MAIN,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
  run_started_at: startedAt,
});
const pullRun = (change: object = {}) => ({
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  ...change,
});
const jobs = (change: Record<string, string> = {}): Job[] =>
  ["Detect changes", ...suites].map((name) => ({ name, conclusion: change[name] ?? "success" }));
const nothingRan = jobs(Object.fromEntries(suites.map((suite) => [suite, "skipped"])));
const left = (change: object = {}): Artifact => ({
  workflow_run: { id: PULL, repository_id: 1, head_repository_id: 1, ...change },
});

let dir: string;

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "main-run-"));
  // `gh api [--paginate] <path> --jq <filter>`
  const gh = path.join(dir, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env bash
set -euo pipefail
shift
[ "$1" != --paginate ] || shift
case $1 in
  *"/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}"*) answer=$STUB_RUNS ;;
  *"/actions/runs/${MAIN}/jobs"*) answer=$STUB_JOBS ;;
  *"/git/commits/${sha}") answer='{"tree":{"sha":"${tree}"}}' ;;
  *"/actions/artifacts?name=tested-tree-${tree}&"*) answer=$STUB_ARTIFACTS ;;
  *"/actions/runs/${PULL}") answer=$STUB_PULL ;;
  *"/actions/runs/${PULL}/jobs"*) answer=$STUB_PULL_JOBS ;;
  *) echo "unexpected $1" >&2; exit 1 ;;
esac
[ "$answer" != null ] || { echo '{"message":"no"}'; echo "gh: no (HTTP 502)" >&2; exit 1; }
jq -r "$3" <<<"$answer"
`,
  );
  chmodSync(gh, 0o755);
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

function ask(script: string, of: string, answers: Answers) {
  const { runs = [run("success")], jobs: ran = jobs(), artifacts = [], pull = pullRun(), pullJobs = jobs() } = answers;
  const said = (key: string, value: unknown) => (value === null ? "null" : JSON.stringify({ [key]: value }));
  const result = spawnSync("bash", [path.join(scripts, script), of], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}`,
      NODE_ENV: "test",
      STUB_RUNS: said("workflow_runs", runs),
      STUB_JOBS: said("jobs", ran),
      STUB_ARTIFACTS: said("artifacts", artifacts),
      STUB_PULL: JSON.stringify(pull),
      STUB_PULL_JOBS: said("jobs", pullJobs),
    },
  });
  return [result.status, result.stdout.trim()];
}
const release = (answers: Answers = {}, commit = sha) => ask("main-run.sh", commit, answers);
const main = (answers: Answers = {}, of = tree) => ask("tested-tree.sh", of, answers);

describe("a run as a release's check", () => {
  it("is main's own when that is green and ran every suite", () => {
    assert.deepEqual(release(), [0, "7"]);
  });

  for (const suite of suites) {
    it(`is not enough when "${suite}" was skipped, on main or on a pull request`, () => {
      const without = jobs({ [suite]: "skipped" });
      assert.deepEqual(release({ jobs: without }), [0, ""]);
      assert.deepEqual(main({ artifacts: [left()], pullJobs: without }), [0, ""]);
    });
  }

  const noVerdict: [string, Answers][] = [
    ["main skipped the suites", { jobs: nothingRan }],
    ["a suite is missing on main", { jobs: jobs().slice(0, -1) }],
    ["main's run was cancelled", { runs: [run("cancelled")] }],
    ["main has no run", { runs: [] }],
  ];
  for (const [when, answers] of noVerdict) {
    it(`is the pull request's for the same files when ${when}, and nobody's without one`, () => {
      assert.deepEqual(release({ ...answers, artifacts: [left()] }), [0, "9"]);
      assert.deepEqual(release(answers), [0, ""]);
    });
  }

  const refused: [string, Answers][] = [
    ["main is red", { runs: [run("failure")] }],
    ["main timed out", { runs: [run("timed_out")] }],
    ["main is still going", { runs: [run(null)] }],
    ["main's newest run is red", { runs: [run("failure", "2026-12-22T11:00:00Z"), run("success")] }],
    ["GitHub does not name main's runs", { runs: null }],
    ["GitHub does not name the jobs of main's run", { jobs: null }],
  ];
  for (const [when, answers] of refused) {
    it(`stops the release when ${when}, whatever a pull request says`, () => {
      assert.deepEqual(release({ ...answers, artifacts: [left()] }), [1, ""]);
    });
  }

  it("refuses an abbreviated commit, which GitHub would answer with no run (#1147)", () => {
    assert.deepEqual(release({}, sha.slice(0, 7)), [2, ""]);
    assert.deepEqual(main({}, tree.slice(0, 7)), [2, ""]);
  });
});

describe("a pull request's run in place of main's (#3611)", () => {
  it("counts when it is green, ran every suite and had the same files", () => {
    assert.deepEqual(main({ artifacts: [left()] }), [0, "9"]);
  });

  const untested: [string, Answers][] = [
    ["nobody had these files", {}],
    ["it is a fork's", { artifacts: [left({ head_repository_id: 2 })] }],
    ["it is red", { artifacts: [left()], pull: pullRun({ conclusion: "failure" }) }],
    ["it is still going", { artifacts: [left()], pull: pullRun({ status: "in_progress", conclusion: null }) }],
    ["it is not a pull request's", { artifacts: [left()], pull: pullRun({ event: "workflow_dispatch" }) }],
    ["it is another workflow's", { artifacts: [left()], pull: pullRun({ path: ".github/workflows/other.yml" }) }],
  ];
  for (const [when, answers] of untested) {
    it(`does not count when ${when}`, () => {
      assert.deepEqual(main(answers), [0, ""]);
    });
  }

  const silent: [string, Answers][] = [
    ["who had these files", { artifacts: null }],
    ["what became of the run", { artifacts: [left()], pull: null }],
    ["what the run did", { artifacts: [left()], pullJobs: null }],
  ];
  for (const [what, answers] of silent) {
    it(`is not assumed when GitHub does not say ${what}`, () => {
      assert.deepEqual(main(answers), [1, ""]);
      assert.deepEqual(release({ ...answers, runs: [] }), [1, ""]);
    });
  }
});

describe("ci.yml", () => {
  const ci = readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");

  it("has the suites that are asked for", () => {
    const listed = readFileSync(path.join(scripts, "ran-every-suite.sh"), "utf8").match(/^suites=\((.*)\)$/m)?.[1];
    assert.equal(listed, suites.map((suite) => `"${suite}"`).join(" "));
    for (const suite of suites) assert.ok(ci.includes(`\n    name: ${suite}\n`), `ci.yml has no job "${suite}"`);
  });

  it("asks only on a push to main, and leaves a tree's name only for a pull request of this repository", () => {
    assert.ok(ci.includes("        if: github.event_name == 'push' && github.ref == 'refs/heads/main' && steps.detect.outputs.code != 'false'\n"));
    assert.ok(
      ci.includes("        if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository\n"),
    );
    assert.ok(ci.includes("      code: ${{ steps.tested.outputs.code || steps.detect.outputs.code }}\n"));
  });
});
