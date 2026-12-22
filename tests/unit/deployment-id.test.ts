import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// The build's identifier (#3458). Loaded by URL because the module is plain JavaScript, for
// `next.config.mjs`.
interface DeploymentId {
  deploymentIdToBuild: (env: Record<string, string | undefined>) => string | undefined;
  deploymentIdOfBuild: (distDir: string) => string | undefined;
}
const load = async () =>
  (await import(
    pathToFileURL(path.resolve(process.cwd(), "src/lib/deployment-id.mjs")).href
  )) as DeploymentId;

describe("the identifier of a build (#3458)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "deployment-id-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("is the version and the build's moment, in characters Next.js takes", async () => {
    const { deploymentIdToBuild } = await load();
    const id = deploymentIdToBuild({
      STAMPORAMA_VERSION: "1.55.1",
      STAMPORAMA_BUILD_DATE: "2026-12-21T10:20:30.000Z",
    });
    assert.equal(id, "1-55-1_2026-12-21T10-20-30-000Z");
    assert.match(id, /^[a-zA-Z0-9_-]*$/);
    assert.equal(deploymentIdToBuild({ STAMPORAMA_VERSION: "1.55.1" }), "1-55-1");
  });

  it("is absent for an unstamped build, so that two of them are not taken for one", async () => {
    const { deploymentIdToBuild } = await load();
    assert.equal(deploymentIdToBuild({}), undefined);
    assert.equal(deploymentIdToBuild({ STAMPORAMA_VERSION: " " }), undefined);
    assert.equal(
      deploymentIdToBuild({
        STAMPORAMA_VERSION: "dev",
        STAMPORAMA_BUILD_DATE: "2026-12-21T10:20:30.000Z",
      }),
      undefined,
    );
  });

  it("is read from the build when the server starts", async () => {
    const { deploymentIdOfBuild } = await load();
    const manifest = path.join(dir, "required-server-files.json");
    assert.equal(deploymentIdOfBuild(dir), undefined);
    writeFileSync(manifest, JSON.stringify({ config: { deploymentId: "1-55-1" } }));
    assert.equal(deploymentIdOfBuild(dir), "1-55-1");
    writeFileSync(manifest, JSON.stringify({ config: { deploymentId: "" } }));
    assert.equal(deploymentIdOfBuild(dir), undefined);
  });
});
