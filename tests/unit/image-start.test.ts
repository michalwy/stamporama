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
    it(`${file} runs the server itself and allows it 30 seconds to stop`, () => {
      const text = read(file);
      assert.match(text, new RegExp(`^    command: ${SERVER}$`, "m"));
      assert.match(text, /^    stop_grace_period: 30s$/m);
    });
  }

  it("asks the ready address whether the container is healthy, and the front page of an older image", () => {
    const text = read("docker-compose.prod.yml");
    assert.match(text, /\/api\/health\/ready/);
    assert.match(text, /r\.status === 404 \? fetch\(u \+ '\/'\)/);
  });

  it("has the worker, and one container unless somebody asks for two (#3459)", () => {
    const runner = read("Dockerfile").split(" AS runner")[1];
    assert.match(runner, /^COPY --from=builder \/app\/build\/worker\.mjs \.\/build\/worker\.mjs$/m);
    const overlay = read("docker-compose.worker.yml");
    assert.match(overlay, /^    command: node build\/worker\.mjs$/m);
    assert.match(overlay, /^    stop_grace_period: 40s$/m);
    const image = /^    image: .*$/m;
    assert.equal(image.exec(overlay)![0], image.exec(read("docker-compose.prod.yml"))![0]);
    assert.match(overlay, /^  app:\n    environment:\n(?:      #.*\n)*      STAMPORAMA_BACKGROUND_JOBS: "off"$/m);
    // The files of `app`, wherever an overlay mounts them from: the cloud storage's key too.
    assert.match(overlay, /^    volumes_from:\n      - app$/m);
    for (const file of ["docker-compose.yml", "docker-compose.prod.yml", "docker-compose.network.yml"]) {
      assert.doesNotMatch(read(file), /worker\.mjs|STAMPORAMA_BACKGROUND_JOBS/);
    }
  });

  it("keeps the commands that compose files of people's own already call", () => {
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    assert.equal(scripts.start, "next start");
    assert.equal(scripts["prisma:migrate:deploy"], "prisma migrate deploy");
  });
});
