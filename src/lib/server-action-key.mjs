// The key the ids of the server actions are made with (#3661, ADR-0094 decision 14). Plain `.mjs` for
// the reason `security-headers.mjs` is.

import { createHash } from "node:crypto";

/**
 * **Public on purpose, and no secret.** Without one, Next.js invents a key for each build, and a page
 * left open across an update calls ids the new version does not know. With one key for every build the
 * ids stay the same, and the page goes on saving.
 *
 * It protects nothing here. What an action may do is decided by the session and the rights it checks,
 * never by knowing its id. The key would also encrypt what an *inline* server action takes from the
 * component around it, so **there must be none**: `tests/unit/server-actions.test.ts` refuses them.
 *
 * Changing it refuses every open page once, as an update did before.
 */
export const SERVER_ACTION_KEY = createHash("sha256")
  .update("the ids of Stamporama's server actions: public on purpose")
  .digest("base64");
