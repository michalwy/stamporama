import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { notYetReachable, waitForDatabase } from "../../scripts/migrate/wait-for-database";

// Migrating is a step of its own, before the new version starts (#3448, ADR-0094 decision 1).

const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");

/** The lines of one service of a compose file. */
function service(file: string, name: string): string {
  const services = read(file).split(/^services:$/m)[1];
  const block = new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n|  #.*\\n)*)`, "m").exec(services);
  assert.ok(block, `${file} has no service ${name}`);
  return block[1];
}
const line = (block: string, key: string) =>
  new RegExp(`^    ${key}: (.*)$`, "m").exec(block)?.[1];

describe("the compose files", () => {
  for (const file of ["docker-compose.prod.yml", "docker-compose.yml"]) {
    it(`${file} starts the app once the step has succeeded, and the app does not migrate`, () => {
      const app = service(file, "app");
      assert.match(app, /^      migrate:\n        condition: service_completed_successfully$/m);
      assert.equal(line(app, "command"), "node node_modules/next/dist/bin/next start");
      assert.match(line(service(file, "migrate"), "command")!, /pnpm migrate/);
      assert.equal(line(service(file, "migrate"), "restart"), '"no"');
    });
  }

  it("run the step from the app's own image and .env", () => {
    const migrate = service("docker-compose.prod.yml", "migrate");
    assert.equal(line(migrate, "image"), line(service("docker-compose.prod.yml", "app"), "image"));
    assert.match(migrate, /^    env_file:\n      - \.env$/m);
  });

  it("describe the same step in the network overlay, on the database's network", () => {
    const [shipped, overlay] = ["docker-compose.prod.yml", "docker-compose.network.yml"].map((file) =>
      service(file, "migrate"),
    );
    for (const key of ["image", "command", "restart"]) assert.equal(line(overlay, key), line(shipped, key));
    assert.match(overlay, /^    networks:\n      - default\n      - db$/m);
  });
});

describe("the step's command in an image", () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "migrate-step-"));
    writeFileSync(join(dir, "pnpm"), '#!/bin/sh\necho "$@"\n');
    chmodSync(join(dir, "pnpm"), 0o755);
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const run = (packageJson: string) => {
    writeFileSync(join(dir, "package.json"), packageJson);
    const command = line(service("docker-compose.prod.yml", "migrate"), "command")!;
    return spawnSync("sh", ["-c", command], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    }).stdout.trim();
  };

  it("is `pnpm migrate`", () => {
    assert.equal(run(read("package.json")), "migrate");
  });

  it("is the older command in an image from before it existed", () => {
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    delete scripts.migrate;
    assert.equal(run(JSON.stringify({ scripts }, null, 2)), "prisma:migrate:deploy");
  });
});

describe("scripts/update.sh", () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "update-script-"));
    // `docker` writes down what it was asked; the migration's outcome and the services are given.
    writeFileSync(
      join(dir, "docker"),
      `#!/bin/sh
echo "$@" >>"${dir}/calls"
case "$*" in
  "compose config --services") printf '%s\\n' $SERVICES ;;
  "compose run "*) exit "$MIGRATION" ;;
esac
`,
    );
    writeFileSync(join(dir, "curl"), `#!/bin/sh\necho "curl $*" >>"${dir}/calls"\n`);
    for (const file of ["docker", "curl"]) chmodSync(join(dir, file), 0o755);
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  function update({ env = "", services = "migrate app", migration = 0 } = {}) {
    writeFileSync(join(dir, "calls"), "");
    writeFileSync(join(dir, ".env"), env);
    const result = spawnSync("bash", [join(root, "scripts/update.sh")], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        STAMPORAMA_REF: "v0.0.0",
        SERVICES: services,
        MIGRATION: String(migration),
      },
    });
    const calls = readFileSync(join(dir, "calls"), "utf8").split("\n");
    return {
      ...result,
      steps: calls.filter((call) => /^compose (pull|run|up)/.test(call)),
      fetched: calls.flatMap((call) => /^curl .* (docker-compose\.\w+\.yml)$/.exec(call)?.[1] ?? []),
    };
  }

  it("pulls, migrates, then replaces the app", () => {
    const { status, steps, stderr } = update({ services: "migrate app worker" });
    assert.equal(status, 0, stderr);
    // The rest by name and without what it depends on: the step is not run again while the app is stopped.
    assert.deepEqual(steps, ["compose pull", "compose run --rm -T migrate", "compose up -d --no-deps app worker"]);
  });

  it("fetches the worker's overlay where it is in use, and only there (#3459)", () => {
    const always = ["docker-compose.prod.yml", "docker-compose.network.yml"];
    assert.deepEqual(update().fetched, always);
    const env = 'COMPOSE_FILE="docker-compose.prod.yml:docker-compose.worker.yml"\n';
    assert.deepEqual(update({ env }).fetched, [...always, "docker-compose.worker.yml"]);
  });

  it("stops at a failed migration and says that the old version still runs", () => {
    const { status, steps, stderr } = update({ migration: 1 });
    assert.notEqual(status, 0);
    assert.deepEqual(steps, ["compose pull", "compose run --rm -T migrate"]);
    assert.match(stderr, /could not be migrated.*the version that was running still is/);
  });

  it("leaves a compose file without the step, or of one's own, as it was", () => {
    const before = ["compose pull", "compose up -d"];
    assert.deepEqual(update({ services: "app" }).steps, before);
    assert.deepEqual(update({ env: 'COMPOSE_FILE="mine.yml:docker-compose.network.yml"\n' }).steps, before);
  });
});

describe("pnpm migrate, while the database does not answer", () => {
  const failure = (code: string) => Object.assign(new Error(code), { code });

  it("tells a server that is not there yet from one that answered", () => {
    assert.equal(notYetReachable(failure("ECONNREFUSED")), "ECONNREFUSED");
    assert.equal(notYetReachable(failure("57P03")), "57P03"); // starting up
    assert.equal(notYetReachable(new Error("timeout expired")), "ETIMEDOUT");
    assert.equal(notYetReachable(failure("28P01")), null); // wrong password
    assert.equal(notYetReachable(failure("3D000")), null); // no such database: Prisma creates it
    assert.equal(notYetReachable(new Error("self-signed certificate")), null);
  });

  it("waits until it does", async () => {
    let attempts = 0;
    const waiting: string[] = [];
    const reason = await waitForDatabase("postgresql://db", {
      everyMs: 1,
      connect: async () => {
        if (++attempts < 3) throw failure("ECONNREFUSED");
      },
      onWaiting: (why) => void waiting.push(why),
    });
    assert.equal(reason, null);
    assert.equal(attempts, 3);
    assert.deepEqual(waiting, ["ECONNREFUSED"]);
  });

  it("gives up when the time is over, and does not wait for an answer it has", async () => {
    const asked = { withinMs: 20, everyMs: 5 };
    const never = async () => {
      throw failure("ENOTFOUND");
    };
    assert.equal(await waitForDatabase("postgresql://db", { ...asked, connect: never }), "ENOTFOUND");
    let attempts = 0;
    const refused = async () => {
      attempts++;
      throw failure("28P01");
    };
    assert.equal(await waitForDatabase("postgresql://db", { ...asked, connect: refused }), null);
    assert.equal(attempts, 1);
  });
});
