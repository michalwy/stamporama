import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// How the app is started in a container (#3447; ADR-0094 decisions 1, 2 and 4). A shell or a package
// manager in front of the server keeps the SIGTERM of a stop from it, and nothing fails when one
// comes back: the container just takes its whole grace period and is killed. The image itself is
// stopped and timed by `scripts/ci/smoke-image.sh`, which runs on a release.

const root = join(__dirname, "..", "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const SERVER = "node node_modules/next/dist/bin/next start";

describe("starting the app in a container", () => {
  it("runs the server itself as the image's default command", () => {
    const command = /^CMD (\[.*\])$/m.exec(read("Dockerfile"));
    assert.deepEqual(JSON.parse(command![1]), SERVER.split(" "));
  });

  it("has the configuration the server reads when it starts, and what that imports (#3458)", () => {
    const runner = read("Dockerfile").split(" AS runner")[1];
    assert.match(runner, /^COPY --from=builder \/app\/next\.config\.mjs \.\/next\.config\.mjs$/m);
    assert.match(runner, /^COPY --from=builder \/app\/src \.\/src$/m);
    const imports = [...read("next.config.mjs").matchAll(/from "(\.[^"]+)"/g)].map((m) => m[1]);
    assert.ok(imports.length > 0);
    for (const file of imports) assert.match(file, /^\.\/src\//);
  });

  for (const file of ["docker-compose.yml", "docker-compose.prod.yml"]) {
    it(`${file} hands the process over to the server and allows it 30 seconds to stop`, () => {
      const text = read(file);
      assert.match(text, new RegExp(`^    command: sh -c ".* && exec ${SERVER}"$`, "m"));
      assert.match(text, /^    stop_grace_period: 30s$/m);
    });
  }

  it("asks the ready address whether the container is healthy, and the front page of an older image", () => {
    const text = read("docker-compose.prod.yml");
    assert.match(text, /\/api\/health\/ready/);
    assert.match(text, /r\.status === 404 \? fetch\(u \+ '\/'\)/);
  });

  it("keeps the commands that compose files of people's own already call", () => {
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    assert.equal(scripts.start, "next start");
    assert.equal(scripts["prisma:migrate:deploy"], "prisma migrate deploy");
  });
});
