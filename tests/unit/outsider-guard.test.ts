import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// `scripts/outsider-guard.mjs` decides, from an event's author fields only, whether
// `.github/workflows/outsider-guard.yml` closes an issue or hides a comment (#3341). The script is
// run rather than imported (`allowJs` is off), the way the workflow runs it.

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = path.join(repoRoot, "scripts", "outsider-guard.mjs");
const dir = mkdtempSync(path.join(tmpdir(), "outsider-guard-"));

function decide(eventName: string, event: unknown): string {
  const file = path.join(dir, `${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(event));
  const run = spawnSync(process.execPath, [SCRIPT, eventName, file], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

const owner = { user: { login: "michalwy", type: "User" }, author_association: "OWNER" };
const collaborator = { user: { login: "someone", type: "User" }, author_association: "COLLABORATOR" };
const stranger = { user: { login: "someone-else", type: "User" }, author_association: "NONE" };
const contributor = { user: { login: "past-contributor", type: "User" }, author_association: "CONTRIBUTOR" };
const bot = (login: string) => ({ user: { login, type: "Bot" }, author_association: "NONE" });

function opened(author: object) {
  return { action: "opened", issue: { number: 42, title: "ignored", body: "ignored", ...author } };
}
function commented(author: object) {
  return { action: "created", issue: { number: 7, ...owner }, comment: { node_id: "IC_kwDOabc123", body: "x", ...author } };
}

describe("outsider guard", () => {
  it("leaves the owner, a collaborator and the repository's bots alone", () => {
    for (const author of [owner, collaborator, bot("renovate[bot]"), bot("github-actions[bot]"), bot("dependabot[bot]")]) {
      assert.equal(decide("issues", opened(author)), "none");
      assert.equal(decide("issue_comment", commented(author)), "none");
    }
  });

  it("closes an issue and hides a comment from anyone else", () => {
    for (const author of [stranger, contributor, bot("some-app[bot]")]) {
      assert.equal(decide("issues", opened(author)), "close-issue 42");
      assert.equal(decide("issue_comment", commented(author)), "hide-comment 7 IC_kwDOabc123");
    }
  });

  it("does not trust a user account named like a bot", () => {
    const fake = { user: { login: "renovate[bot]", type: "User" }, author_association: "NONE" };
    assert.equal(decide("issues", opened(fake)), "close-issue 42");
  });

  it("acts only on new issues and new comments", () => {
    assert.equal(decide("issues", { ...opened(stranger), action: "edited" }), "none");
    assert.equal(decide("issue_comment", { ...commented(stranger), action: "edited" }), "none");
  });

  it("prints nothing but validated ids", () => {
    const odd = { action: "created", issue: { number: 7 }, comment: { ...stranger, node_id: "x; rm -rf /" } };
    assert.equal(decide("issue_comment", odd), "none");
    assert.equal(decide("issues", { action: "opened", issue: { ...stranger, number: "1 2" } }), "none");
  });
});
