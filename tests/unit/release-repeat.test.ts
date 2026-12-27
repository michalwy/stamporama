import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A release that stopped is finished by re-running its failed jobs, and a re-run that comes too late changes
// nothing (#3693). The steps of the jobs that write names are taken from `release.yml` as they are and run
// against a stand-in for GitHub and the registry, which remembers what was written and can stop a job before
// or after any write. No real release can be tried: a version is permanent.

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const workflow = readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8");
const image = "ghcr.io/michalwy/stamporama";
const oldCommit = "a".repeat(40);
const newCommit = "b".repeat(40);

type Release = { version: string; sha: string };
type World = {
  /** Tag: the commit it is on. */
  tags: Record<string, string>;
  releases: { tag_name: string; draft: boolean; prerelease: boolean }[];
  /** The Release with the mark "latest". */
  latest: string;
  /** Image name: the digests it holds. */
  images: Record<string, string[]>;
  /** Tags the extension's run was started on. */
  extension: string[];
};
const start: World = {
  tags: { "v1.0.0": "0".repeat(40) },
  releases: [{ tag_name: "v1.0.0", draft: false, prerelease: false }],
  latest: "v1.0.0",
  images: { [`${image}:1.0.0`]: ["old"], [`${image}:1.0`]: ["old"], [`${image}:latest`]: ["old"] },
  extension: [],
};

// Both `gh` and `docker`. A stop kills the step, as a lost machine does; every call after it fails.
const standIn = `#!/usr/bin/env bash
set -euo pipefail
change() { jq "$@" < "$WORLD" > "$WORLD.new"; mv "$WORLD.new" "$WORLD"; }
stop() {
  touch "$WORLD.stopped"
  [ "$(ps -o comm= -p $PPID)" != bash ] || kill -9 $PPID
  exit 137
}
# write <jq arguments>: one thing somebody else can see
write() {
  echo x >> "$WORLD.writes"
  local n; n=$(wc -l < "$WORLD.writes")
  [ "\${STOP:-}" != "$((n)) before" ] || stop
  change "$@"
  [ "\${STOP:-}" != "$((n)) after" ] || stop
}
[ ! -e "$WORLD.stopped" ] || exit 1

if [ "\${0##*/}" = docker ]; then
  [ "$1 $2" = "buildx imagetools" ] || { echo "unexpected docker $*" >&2; exit 1; }
  action=$3; shift 3
  if [ "$action" = create ]; then
    names=() digests=()
    while [ $# -gt 0 ]; do
      case $1 in
        -t) names+=("$2"); shift 2 ;;
        *) digests+=("\${1##*@}"); shift ;;
      esac
    done
    for name in "\${names[@]}"; do
      write --arg name "$name" '.images[$name] = $ARGS.positional' --args "\${digests[@]}"
    done
  elif [ "$action $1" = "inspect --raw" ]; then
    case $2 in
      *@*) echo '{}' ;;
      *) jq -ec --arg name "$2" '.images[$name] | values | {manifests: map({digest: .})}' "$WORLD" ;;
    esac
  else
    echo "unexpected docker $action $*" >&2; exit 1
  fi
  exit 0
fi

[ "$1" = api ] && shift
method=GET url= filter=. fields='{}'
while [ $# -gt 0 ]; do
  case $1 in
    -X) method=$2; shift 2 ;;
    --jq) filter=$2; shift 2 ;;
    -f | -F) fields=$(jq -c --arg k "\${2%%=*}" --arg v "\${2#*=}" '.[$k] = $v' <<<"$fields"); shift 2 ;;
    *) url=\${1#repos/michalwy/stamporama/}; shift ;;
  esac
done
field() { jq -r --arg k "$1" '.[$k]' <<<"$fields"; }
answer() { jq -r "$filter" <<<"$1"; }
missing() { echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
[ "$url" != "\${REFUSE:-}" ] || { echo '{"message":"no"}'; echo "gh: no (HTTP 502)" >&2; exit 1; }
case "$method $url" in
  "GET git/ref/tags/"*)
    jq -e --arg tag "\${url##*/}" '.tags[$tag]' "$WORLD" >/dev/null || missing
    answer "{\\"ref\\":\\"refs/tags/\${url##*/}\\"}" ;;
  "GET commits/"*) answer "$(jq -e --arg tag "\${url##*/}" '{sha: (.tags[$tag] // error("no such tag"))}' "$WORLD")" ;;
  "GET releases/tags/"*)
    release=$(jq -ec --arg tag "\${url##*/}" '.releases[] | select(.tag_name == $tag)' "$WORLD") || missing
    answer "$release" ;;
  "GET releases?per_page=100") answer "$(jq -c .releases "$WORLD")" ;;
  "POST releases/generate-notes") answer '{"body":"notes"}' ;;
  "POST git/tags") write .; answer "{\\"sha\\":\\"object-$(field object)\\"}" ;;
  "POST git/refs")
    sha=$(field sha)
    write --arg tag "$(field ref | sed 's|refs/tags/||')" --arg sha "\${sha#object-}" '.tags[$tag] = $sha'
    answer "$fields" ;;
  "POST releases")
    [ "$(field make_latest)" = true ]
    write --arg tag "$(field tag_name)" '.releases |= [{tag_name: $tag, draft: false, prerelease: false}] + . | .latest = $tag'
    answer '{"html_url":"here"}' ;;
  "POST actions/workflows/ci.yml/dispatches") write --arg tag "$(field ref)" '.extension += [$tag]' ;;
  *) echo "unexpected $method $url" >&2; exit 1 ;;
esac
`;

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "release-repeat-"));
  mkdirSync(path.join(dir, "bin"));
  for (const name of ["gh", "docker"]) {
    writeFileSync(path.join(dir, "bin", name), standIn);
    chmodSync(path.join(dir, "bin", name), 0o755);
  }
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** The lines under `key:` at this depth, without their indent. */
function under(lines: string[], key: string, depth: number): string[] {
  const from = lines.findIndex((line) => line.startsWith(`${" ".repeat(depth)}${key}:`));
  if (from === -1) return [];
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((line) => line.trim() !== "" && line.search(/\S/) <= depth);
  return (end === -1 ? rest : rest.slice(0, end)).map((line) => line.slice(depth + 2));
}

type Step = { name: string; run: string; cwd?: string; env: Record<string, string> };

/** A job's steps as GitHub would run them, its values filled in. An expression this does not know is an error. */
function stepsOf(job: string, release: Release, temp: string): Step[] {
  const known: Record<string, string> = {
    "github.token": "a-token",
    "github.repository": "michalwy/stamporama",
    "inputs.version": release.version,
    "inputs.notes": "",
    "needs.gate.outputs.previous": "v1.0.0",
    "runner.temp": temp,
  };
  const fill = (text: string) =>
    text.replace(/\$\{\{ (.+?) \}\}/g, (_, expression: string) => {
      assert.ok(expression in known, `unknown expression ${expression}`);
      return known[expression]!;
    });
  const values = (lines: string[]) =>
    Object.fromEntries(lines.filter((line) => /^\w+: /.test(line)).map((line) => [line.slice(0, line.indexOf(":")), fill(line.slice(line.indexOf(":") + 2))]));

  const lines = under(workflow.split("\n"), job, 2);
  assert.notEqual(lines.length, 0, `no job ${job}`);
  const common = values(under(lines, "env", 0));
  const steps = under(lines, "steps", 0).join("\n").split(/^- (?=name: )/m).slice(1);
  return steps.map((text) => {
    const own = `  ${text}`.split("\n").map((line) => line.slice(2));
    const run = own.find((line) => line.startsWith("run: "))?.slice(5) ?? "";
    const cwd = own.find((line) => line.startsWith("working-directory: "))?.slice(19);
    return {
      name: own[0]!.slice(6),
      run: run === "|" ? under(own, "run", 0).join("\n") : run,
      cwd: cwd && fill(cwd),
      env: { ...common, ...values(under(own, "env", 0)) },
    };
  });
}

const jobs = ["publish-image", "release"];
const digestsOf = (release: Release) => ["1", "2"].map((platform) => `sha256:${platform}${release.sha.slice(1)}${release.sha.slice(0, 24)}`);

let runs = 0;
class Trial {
  file = path.join(dir, `world-${++runs}.json`);
  said = "";
  constructor() {
    writeFileSync(this.file, JSON.stringify(start));
  }
  get world(): World {
    return JSON.parse(readFileSync(this.file, "utf8"));
  }
  /** Runs the jobs in order from this one. Returns the one that failed, or nothing. */
  run(release: Release, from = jobs[0]!, stop = ""): string | undefined {
    for (const mark of [".stopped", ".writes"]) rmSync(this.file + mark, { force: true });
    writeFileSync(`${this.file}.writes`, "");
    return jobs.slice(jobs.indexOf(from)).find((job) => !this.job(job, release, stop));
  }
  private job(job: string, release: Release, stop: string): boolean {
    // A machine of its own, empty until the repository is checked out.
    const temp = mkdtempSync(path.join(dir, "runner-"));
    let here = temp;
    const [major, minor] = release.version.split(".");
    const names = [release.version, `${major}.${minor}`, `sha-${release.sha.slice(0, 7)}`, "latest"];
    for (const step of stepsOf(job, release, temp)) {
      if (step.name === "Check out repository") here = repoRoot;
      if (step.name === "Download digests") {
        mkdirSync(path.join(temp, "digests"));
        for (const digest of digestsOf(release)) writeFileSync(path.join(temp, "digests", digest.slice(7)), "");
      }
      if (step.run === "") continue;
      const script = path.join(temp, "step.sh");
      writeFileSync(script, step.run);
      const result = spawnSync("bash", ["-e", script], {
        cwd: step.cwd ?? here,
        encoding: "utf8",
        timeout: 30_000,
        env: {
          PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH ?? ""}`,
          NODE_ENV: "test",
          GITHUB_REPOSITORY: "michalwy/stamporama",
          GITHUB_SHA: release.sha,
          RUNNER_TEMP: temp,
          DOCKER_METADATA_OUTPUT_JSON: JSON.stringify({ tags: names.map((name) => `${image}:${name}`) }),
          WORLD: this.file,
          STOP: stop,
          ...step.env,
        },
      });
      this.said = `${step.name}: ${result.stdout}${result.stderr}`;
      if (result.status !== 0) return false;
    }
    return true;
  }
  get writes(): number {
    return readFileSync(`${this.file}.writes`, "utf8").length / 2;
  }
}

const older: Release = { version: "1.1.0", sha: oldCommit };
const newer: Release = { version: "1.1.1", sha: newCommit };
const again: Release = { version: "1.1.0", sha: newCommit };

/** Every place a job can stop: before and after each thing it writes. */
const stops = Array.from({ length: 8 }, (_, n) => [`${n + 1} before`, `${n + 1} after`]).flat();
/** Those that leave something different behind, or another job to repeat: the fifth write is the second job's first. */
const different = stops.filter((stop) => /after|^[15] /.test(stop));
/** Until the sixth write, the tag, the number is free. */
const untagged = different.filter((stop) => Number.parseInt(stop) < 6);
const inWords = (stop: string) => stop.replace(/(\d) (\w+)/, "$2 write $1");
/** What an extension's run started twice does not change. */
const seen = ({ extension, ...world }: World) => ({ ...world, extension: [...new Set(extension)] });

describe("a release run from the first name on (#3693)", () => {
  let whole: World;
  before(() => {
    const trial = new Trial();
    assert.equal(trial.run(older), undefined, trial.said);
    assert.equal(trial.writes * 2, stops.length, "every write has its two stops");
    whole = trial.world;
  });

  it("gives the version all its names", () => {
    for (const name of ["1.1.0", "1.1", "latest", "sha-aaaaaaa"]) assert.deepEqual(whole.images[`${image}:${name}`], digestsOf(older), name);
    assert.equal(whole.tags["v1.1.0"], oldCommit);
    assert.equal(whole.latest, "v1.1.0");
    assert.deepEqual(whole.extension, ["v1.1.0"]);
  });

  for (const stop of stops) {
    it(`ends the same when it stops ${inWords(stop)} and its failed jobs run again`, () => {
      const trial = new Trial();
      const failed = trial.run(older, undefined, stop);
      assert.ok(failed, "it did not stop");
      assert.equal(trial.run(older, failed), undefined, trial.said);
      assert.deepEqual(seen(trial.world), seen(whole));
    });
  }

  for (const stop of different) {
    it(`changes nothing when it stopped ${inWords(stop)} and a newer version is out`, () => {
      const trial = new Trial();
      const failed = trial.run(older, undefined, stop)!;
      assert.equal(trial.run(newer), undefined, trial.said);
      const { world } = trial;
      assert.equal(trial.run(older, failed), failed);
      assert.match(trial.said, /::error::v1\.1\.1 is published/);
      assert.deepEqual(trial.world, world);
      assert.equal(world.latest, "v1.1.1");
    });
  }

  it("changes nothing when its number was released from another commit", () => {
    for (const stop of untagged) {
      const trial = new Trial();
      const failed = trial.run(older, undefined, stop)!;
      assert.equal(trial.run(again), undefined, trial.said);
      const { world } = trial;
      assert.equal(trial.run(older, failed), failed, stop);
      assert.match(trial.said, /::error::v1\.1\.0 was released from another commit/);
      assert.deepEqual(trial.world, world);
      assert.deepEqual(world.images[`${image}:1.1.0`], digestsOf(again));
    }
  });
});

describe("may-write-names.sh", () => {
  const ask = (change: Partial<World>, refuse = "", args = ["1.10.0", oldCommit]) => {
    const file = path.join(dir, `world-${++runs}.json`);
    writeFileSync(file, JSON.stringify({ ...start, ...change }));
    const result = spawnSync("bash", [path.join(repoRoot, "scripts", "ci", "may-write-names.sh"), ...args], {
      encoding: "utf8",
      env: { PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH ?? ""}`, NODE_ENV: "test", WORLD: file, REFUSE: refuse },
    });
    return result.status;
  };
  const release = (tag_name: string, more: object = {}) => ({ tag_name, draft: false, prerelease: false, ...more });

  it("says yes to a number that is free or this commit's, with nothing newer published", () => {
    assert.equal(ask({}), 0);
    assert.equal(ask({ releases: [] }), 0);
    assert.equal(ask({ tags: { "v1.10.0": oldCommit }, releases: [release("v1.10.0"), release("v1.9.9")] }), 0);
  });

  it("does not take a draft, a prerelease, another kind of tag or a lost number for a newer version", () => {
    assert.equal(ask({ releases: [release("v2.0.0", { draft: true }), release("v2.0.0", { prerelease: true }), release("nightly-9")] }), 0);
    assert.equal(ask({ tags: { "v1.11.0": newCommit } }), 0);
  });

  it("says no to a number on another commit, and to one older than a published version, whatever is marked latest", () => {
    assert.equal(ask({ tags: { "v1.10.0": newCommit } }), 1);
    assert.equal(ask({ releases: [release("v1.9.0"), release("v1.11.0")], latest: "v1.9.0" }), 1);
  });

  it("takes no answer for a no", () => {
    assert.equal(ask({}, "git/ref/tags/v1.10.0"), 1);
    assert.equal(ask({ tags: { "v1.10.0": oldCommit } }, "commits/v1.10.0"), 1);
    assert.equal(ask({}, "releases?per_page=100"), 1);
  });

  it("wants a version and a full commit", () => {
    assert.equal(ask({}, "", ["v1.10.0", oldCommit]), 2);
    assert.equal(ask({}, "", ["1.10.0", oldCommit.slice(0, 7)]), 2);
  });
});
