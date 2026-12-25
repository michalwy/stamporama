import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A self-hosted app does not call out on its own, and the Prisma CLI would, to ask for updates.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("the Prisma CLI's update check", () => {
  it("is off in the published image", () => {
    assert.match(read("Dockerfile"), /^ENV CHECKPOINT_DISABLE=1$/m);
  });

  it("is off for every command that reads prisma.config.ts", () => {
    assert.match(read("prisma.config.ts"), /^process\.env\.CHECKPOINT_DISABLE = "1";$/m);
  });
});
