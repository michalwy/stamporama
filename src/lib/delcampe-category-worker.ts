import "server-only";
import { describeDelcampeRefresh, refreshDelcampeCategories } from "./delcampe-category-catalog";
import {
  beginDelcampePass,
  type DelcampePass,
  DELCAMPE_CATEGORY_WORKER,
  delcampePassLoad,
} from "./delcampe-category-pass";
import { queueWorker } from "./platform/jobs";
import { logInfo } from "./platform/server-log";

/**
 * Makes the pass that *Read it now* asks for (#3453; ADR-0094 decision 8): minutes of walking somebody
 * else's site, which a request should neither wait for nor take with it when it is cut off.
 *
 * A queue of one, taken by whichever process is first: the lease's row says that a pass was asked for
 * (`delcampe-category-pass.ts`), and that lease keeps it to one pass at a time, whoever began it. So it needs
 * no claim of its own.
 *
 * A pass left by a killed process is not begun again by itself: a server that restarts every few minutes
 * must not walk Delcampe every few minutes. The card says it was cut off.
 */
export const delcampeCategoryWorker = queueWorker<DelcampePass>({
  id: DELCAMPE_CATEGORY_WORKER,
  tag: "delcampe-categories",
  pollEveryMs: 15_000,
  // Somebody pressed *Read it now*, and it takes minutes.
  classes: ["soon"],
  giveBack: (pass) => pass.askAgain(),
  claim: () => beginDelcampePass({ onlyIfAsked: true }),
  async run(pass) {
    const result = await refreshDelcampeCategories(pass);
    if (result) logInfo(`[delcampe-categories] asked for: ${describeDelcampeRefresh(result)}`);
  },
  queueDepth: async () => (await delcampePassLoad()).waiting,
  load: delcampePassLoad,
  async line() {
    const { waiting, since } = await delcampePassLoad();
    return { waiting, next: since ? [{ class: "soon", queuedAt: since, attempt: 1 }] : [], later: 0, putOff: [] };
  },
});
