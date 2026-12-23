import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// The release image's `pnpm` (#2761): a stand-in that runs package.json scripts with `node --run`,
// because the real pnpm re-installed the dependencies on every container start and could not do so
// as the unprivileged user — 1.5.0 never came up.

const root = process.cwd();
const script = join(root, "scripts/docker-pnpm.sh");

describe("scripts/docker-pnpm.sh", () => {
  let app: string;

  before(() => {
    app = mkdtempSync(join(tmpdir(), "docker-pnpm-"));
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        scripts: {
          hello: "echo hello from $(basename \"$PWD\")",
          args: "node -e \"console.log(process.argv.slice(1).join('|'))\"",
          fails: "exit 7",
          tool: "local-tool",
        },
      })
    );
    mkdirSync(join(app, "node_modules/.bin"), { recursive: true });
    writeFileSync(join(app, "node_modules/.bin/local-tool"), "#!/bin/sh\necho local-tool \"$@\"\n");
    chmodSync(join(app, "node_modules/.bin/local-tool"), 0o755);
  });

  after(() => rmSync(app, { recursive: true, force: true }));

  const run = (...args: string[]) =>
    spawnSync("sh", [script, ...args], {
      encoding: "utf8",
      cwd: tmpdir(),
      env: { ...process.env, STAMPORAMA_APP_DIR: app },
    });

  it("runs a package.json script from the application directory", () => {
    const result = run("hello");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /hello from docker-pnpm-/);
  });

  it("accepts `run <script>` and passes arguments on", () => {
    const result = run("run", "args", "one", "two words");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "one|two words");
  });

  it("finds a script's command in node_modules/.bin", () => {
    const result = run("tool");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "local-tool");
  });

  it("fails when the script fails, so `migrate && start` stops on a failed migration", () => {
    // `node --run` reports a failed script as a failure; which number is its own business.
    assert.notEqual(run("fails").status, 0);
  });

  it("runs `exec <command>` from node_modules/.bin", () => {
    const result = run("exec", "local-tool", "a", "b");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "local-tool a b");
  });

  it("refuses to install anything, and says why", () => {
    for (const command of ["install", "add", "update"]) {
      const result = run(command);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /nothing is installed inside this image/);
    }
  });

  it("explains itself when given no script", () => {
    assert.equal(run().status, 2);
    assert.equal(run("--version").status, 2);
  });
});

describe("the Dockerfile's runner stage", () => {
  const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
  const runner = dockerfile.slice(dockerfile.indexOf("FROM base AS runner"));

  it("puts the stand-in where corepack's pnpm shim was", () => {
    assert.match(runner, /^RUN rm -f \/usr\/local\/bin\/pnpm \/usr\/local\/bin\/pnpx$/m);
    assert.match(runner, /^COPY --chmod=0755 scripts\/docker-pnpm\.sh \/usr\/local\/bin\/pnpm$/m);
  });

  it("does not shadow it with a pnpm from PNPM_HOME, which is first on the PATH", () => {
    assert.doesNotMatch(runner, /corepack (prepare|install)/);
  });
});

describe("the release build", () => {
  const start = readFileSync(join(root, ".github/actions/start-image/action.yml"), "utf8");

  // That a release does so before any name is given: release-workflow.test.ts.
  it("starts the image in every arrangement", () => {
    const runs = start.split("\n").filter((line) => line.includes("scripts/ci/smoke-image.sh \"$IMAGE_REF\""));
    assert.deepEqual(runs.map((line) => line.trim().replace(/scripts.*/, "").trim()), [
      "",
      "SMOKE_WORKER=1",
      "SMOKE_WORKER=1 SMOKE_READ_ONLY=1",
      'SMOKE_PREVIOUS="$PREVIOUS"',
      "SMOKE_NO_ROLES=1 SMOKE_WORKER=1",
    ]);
  });

  it("leaves the image where it is, because the next smoke test of the step runs the same one (#3525)", () => {
    const script = readFileSync(join(root, "scripts/ci/smoke-image.sh"), "utf8");
    assert.doesNotMatch(script, /docker (tag|rmi|image (tag|rm|prune)|system prune)\b|--rmi\b/);
  });
});
