import { callServer as callNextServer } from "next/dist/client/sequential-call-server";
import { answerUnlessStale } from "@/app/stale-page";

/**
 * Every call the browser makes to a server action. `next.config.mjs` puts this module in the place of
 * Next.js's `client/app-call-server`, which only re-exports the same function (#3458). Nothing imports
 * it by name.
 */
export function callServer(actionId: string, actionArgs: unknown[]): Promise<unknown> {
  return answerUnlessStale(callNextServer(actionId, actionArgs));
}
