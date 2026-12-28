import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// **Who reaches what is closed** (#3485, ADR-0098). An archived collection, one that is to be deleted and a
// deleted account with its collections are closed in the database's handles, so whoever asks for one is
// refused without having thought of it. `CLOSED_TOO` is the way past that, and this is everybody who takes
// it, with the reason. It is for deleting, restoring and bookkeeping: a file that shows a collection, works
// on it or sends anything for it has no place here.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const REACHES_WHAT_IS_CLOSED: Record<string, string> = {
  "scripts/stored-files/mover.ts": "moves every stored file to another storage: a restored collection needs its own",
  "src/lib/admin-deleted-files.ts": "asks whether a collection is there, closed or not, so as to delete no file of one",
  "src/lib/admin-due-deletion.ts": "deletes what is due",
  "src/lib/admin.ts": "the administrator deletes at once, closed or not",
  "src/lib/ai-suggestions/batches.ts": "asks which batches at the AI service are known here, so as to take none for a stranger's",
  "src/lib/allegro-pending-flows.ts": "its statement leaves the closed ones out by itself, with the view",
  "src/lib/auth-grant.ts": "the address of a closed collection stays taken",
  "src/lib/db-handles.ts": "makes the handles",
  "src/lib/feedback-news.ts": "counts the day's mails about feedback, and takes back one that waits in a closed collection",
  "src/lib/mail/attempts.ts": "writes down an attempt that was already on its way, and deletes the old lines of every collection",
  "src/lib/mail/messages.ts": "writes down what became of a message that was already on its way",
  "src/lib/oauth-server.ts": "tells a grant whose collections are gone from one whose collections are closed, and lets an app give up its own",
  "src/lib/platform/shared-queue.ts": "puts back a job that was being done when its collection was closed, and counts what is in hand",
  "src/lib/scan-upload-parts.ts": "asks which uploads there are, so as to delete the parts of none of them",
  "src/lib/scan-uploads.ts": "its statement leaves the closed ones out by itself, with the view",
  "src/lib/shell/closing.ts": "closes and restores",
  "src/lib/shell/collection-setup.ts": "the address of a closed collection stays taken",
};

const filesUsingIt = ["src", "scripts"]
  .flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && /\.(ts|tsx|mjs)$/.test(entry.name) && !entry.parentPath.includes("generated"))
  .map((entry) => path.join(entry.parentPath, entry.name))
  .filter((file) => /\bCLOSED_TOO\b/.test(readFileSync(file, "utf8")))
  .map((file) => path.relative(ROOT, file).split(path.sep).join("/"));

describe("who reaches what is closed", () => {
  it("is on the list, with its reason", () => {
    assert.deepEqual(
      filesUsingIt.sort(),
      Object.keys(REACHES_WHAT_IS_CLOSED).sort(),
      "A file uses CLOSED_TOO and is not listed in tests/unit/closed-too.test.ts, or the other way round."
    );
  });
});
