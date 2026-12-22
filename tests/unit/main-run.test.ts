import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// `scripts/ci/main-run.sh` decides whether a release may trust main's own CI run (#3568). It is run here
// against a `gh` that answers what each case says. Three answers are possible, and mixing them up is how
// an unchecked commit would be released: a run's id, nothing (the release runs the suites itself), a
// refusal (the release stops).

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const script = path.join(repoRoot, "scripts", "ci", "main-run.sh");
const sha = "0123456789abcdef0123456789abcdef01234567";
const suites = ["Static checks", "Unit tests", "Integration tests", "Extension checks"];

type Job = { name: string; conclusion: string };
type Answers = { runs?: unknown[] | null; jobs?: Job[] | null };

const run = (conclusion: string | null, startedAt = "2026-12-22T10:00:00Z") => ({
  id: 7,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
  run_started_at: startedAt,
});
const jobs = (change: Record<string, string> = {}): Job[] =>
  ["Detect changes", ...suites].map((name) => ({ name, conclusion: change[name] ?? "success" }));

let dir: string;

before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "main-run-"));
  // `gh api [--paginate] <path> --jq <filter>`; an answer that is null is a refusal.
  const gh = path.join(dir, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env bash
set -euo pipefail
shift
[ "$1" != --paginate ] || shift
case $1 in
  *"/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}"*) answer=$STUB_RUNS ;;
  *"/actions/runs/7/jobs"*) answer=$STUB_JOBS ;;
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

function ask({ runs = [run("success")], jobs: ran = jobs() }: Answers = {}, commit = sha) {
  const said = (key: string, value: unknown) => (value === null ? "null" : JSON.stringify({ [key]: value }));
  const result = spawnSync("bash", [script, commit], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}`,
      NODE_ENV: "test",
      STUB_RUNS: said("workflow_runs", runs),
      STUB_JOBS: said("jobs", ran),
    },
  });
  return [result.status, result.stdout.trim()];
}

describe("main's run as a release's check", () => {
  it("is trusted when it is green and ran every suite", () => {
    assert.deepEqual(ask(), [0, "7"]);
  });

  for (const suite of suites) {
    it(`is not enough when "${suite}" was skipped`, () => {
      assert.deepEqual(ask({ jobs: jobs({ [suite]: "skipped" }) }), [0, ""]);
    });
  }

  it("is not enough when a suite is missing, the run was cancelled or there is none", () => {
    assert.deepEqual(ask({ jobs: jobs().slice(0, -1) }), [0, ""]);
    assert.deepEqual(ask({ runs: [run("cancelled")] }), [0, ""]);
    assert.deepEqual(ask({ runs: [] }), [0, ""]);
  });

  it("stops the release when it is red or still going", () => {
    assert.deepEqual(ask({ runs: [run("failure")] }), [1, ""]);
    assert.deepEqual(ask({ runs: [run("timed_out")] }), [1, ""]);
    assert.deepEqual(ask({ runs: [run(null)] }), [1, ""]);
    assert.deepEqual(ask({ runs: [run("failure", "2026-12-22T11:00:00Z"), run("success")] }), [1, ""]);
  });

  it("stops the release when GitHub does not answer", () => {
    assert.deepEqual(ask({ runs: null }), [1, ""]);
    assert.deepEqual(ask({ jobs: null }), [1, ""]);
  });

  it("refuses an abbreviated commit, which GitHub would answer with no run (#1147)", () => {
    assert.deepEqual(ask({}, sha.slice(0, 7)), [2, ""]);
  });

  it("asks for the suites ci.yml has", () => {
    const listed = readFileSync(script, "utf8").match(/^suites=\((.*)\)$/m)?.[1];
    assert.equal(listed, suites.map((suite) => `"${suite}"`).join(" "));
    const ci = readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    for (const suite of suites) assert.ok(ci.includes(`\n    name: ${suite}\n`), `ci.yml has no job "${suite}"`);
  });
});
