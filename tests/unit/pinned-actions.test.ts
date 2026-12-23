import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Every third-party action a workflow uses is pinned by its full commit SHA, with the tag it was
// taken from as a trailing comment (#2745). A tag can be moved to other code by whoever controls the
// action's repository; a commit cannot. The comment is what Renovate reads to offer the next release,
// and it rewrites the SHA and the comment together — so the pinned form costs nothing to keep current.
//
// This test is what keeps a newly added `uses:` from arriving as a bare tag. Local actions
// (`./…`) and container references (`docker://…`) are not tags and are not checked.

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const ACTIONS = path.join(repoRoot, ".github", "actions");
const WORKFLOWS = path.join(repoRoot, ".github", "workflows");

const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/;

function usesLines(): { file: string; line: number; ref: string }[] {
  const found: { file: string; line: number; ref: string }[] = [];
  const files = [
    ...readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name)).map((name) => path.join(WORKFLOWS, name)),
    ...readdirSync(ACTIONS).map((name) => path.join(ACTIONS, name, "action.yml")),
  ];
  for (const full of files) {
    const file = path.relative(repoRoot, full);
    readFileSync(full, "utf8")
      .split("\n")
      .forEach((text, index) => {
        const match = /^\s*(?:-\s+)?uses:\s*(.+?)\s*$/.exec(text);
        if (match) found.push({ file, line: index + 1, ref: match[1].replace(/^["']|["']$/g, "") });
      });
  }
  return found;
}

describe("GitHub Actions pinned by commit SHA (#2745)", () => {
  it("finds the workflows' actions at all", () => {
    assert.ok(usesLines().length > 0, "no `uses:` found — the test would pass anything");
  });

  it("pins every external action to a full SHA with its tag as a comment", () => {
    const unpinned = usesLines()
      .filter(({ ref }) => !ref.startsWith("./") && !ref.startsWith("docker://"))
      .filter(({ ref }) => !PINNED.test(ref))
      .map(({ file, line, ref }) => `${file}:${line} ${ref}`);
    assert.deepEqual(unpinned, [], "pin as `owner/repo@<40-hex sha> # vX.Y.Z`");
  });
});
