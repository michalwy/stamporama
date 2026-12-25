// After `next build` (#3661, ADR-0094 decision 14): the id of every server action is made of the key in
// `src/lib/server-action-key.mjs`, the path of its file and its name, and of nothing else. That is what
// lets a page of one build call the next one. It fails when Next.js makes ids in another way, or
// invented a key of its own after all: then every update refuses the open pages again, unnoticed.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SERVER_ACTION_KEY } from "../../src/lib/server-action-key.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = path.join(root, process.env.NEXT_DIST_DIR ?? ".next", "server/server-reference-manifest.json");
const { node, edge, encryptionKey } = JSON.parse(readFileSync(manifest, "utf8"));

const actions = Object.entries({ ...node, ...edge });
// The first two characters say how many arguments the action uses.
const wrong = actions.filter(([id, { filename, exportedName }]) => {
  const made = createHash("sha1").update(`${SERVER_ACTION_KEY}${path.join(root, "src", filename)}:${exportedName}`);
  return id.slice(2) !== made.digest("hex");
});

if (encryptionKey !== SERVER_ACTION_KEY || actions.length === 0 || wrong.length > 0) {
  console.error(
    `${wrong.length} of ${actions.length} server actions have an id that another build may not have, such as ` +
      `${wrong[0]?.[1].exportedName ?? "none"}. A page left open across an update could not call them (scripts/server-actions/check-ids.mjs).`,
  );
  process.exit(1);
}
console.log(`The ids of ${actions.length} server actions stay the same in every build.`);
