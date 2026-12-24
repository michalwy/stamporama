import "server-only";
import { prisma } from "./db";
import { deleteExpiredAllegroFlows } from "./allegro-pending-flows";
import {
  collectionsReadOnAllegro,
  pollAllegroEventsInBackground,
  syncAllegroInBackground,
} from "./allegro-sync";
import { EVENT_POLL_INTERVAL_MS, SYNC_INTERVAL_MS } from "./allegro-sync-rules";
import { periodicJob, periodicJobForEach, type EachSpec } from "./platform/jobs";

// What is read from Allegro in the background (#467, #481), **each connected account by itself** (#3539;
// ADR-0097 decision 6): it is due when its own interval is over, any process takes it, and one with a
// long list of orders holds up no other. What each asks of Allegro, and how often, is the same as if it
// were the only one.
//
// The two passes over one account keep out of each other's way with the claim on its sync state
// (`allegro-sync-claim.ts`), which *Sync now* takes too.

/** How many accounts a process reads at a time in each pass. It mostly waits for Allegro meanwhile. */
const ACCOUNTS_AT_ONCE = 3;

/**
 * The sold-listing sync (#467), which is what makes the worklist fill itself. A failed one is already
 * latched onto the collection's own sync state, which the worklist reads and shows.
 */
export const allegroSyncPasses: EachSpec = {
  id: "allegro-sync",
  tag: "allegro-sync",
  class: "soon",
  firstRunAfterMs: 60_000,
  everyMs: SYNC_INTERVAL_MS,
  failure: "pass failed",
  atOnce: ACCOUNTS_AT_ONCE,
  each: collectionsReadOnAllegro,
  async run(collectionId) {
    const outcome = await syncAllegroInBackground(collectionId);
    if (outcome?.status === "failed") {
      console.log(`[allegro-sync] collection ${collectionId}: failed, ${outcome.message}`);
    } else if (outcome && outcome.linesWritten + outcome.rematched > 0) {
      console.log(
        `[allegro-sync] collection ${collectionId}: ${outcome.linesWritten} order line(s), ${outcome.rematched} rematched`
      );
    }
  },
};

/**
 * The event poll (#481): both of Allegro's event streams, so a bid on one of your auctions, and an
 * order landing, show within minutes. Its own pass rather than a faster sync: it reads what *changed*,
 * two requests when nothing did. Quiet unless something moved: at thirty polls an hour, anything else
 * would bury the lines that matter.
 */
export const allegroEventPasses: EachSpec = {
  id: "allegro-events",
  tag: "allegro-events",
  class: "soon",
  firstRunAfterMs: 90_000,
  everyMs: EVENT_POLL_INTERVAL_MS,
  failure: "poll failed",
  atOnce: ACCOUNTS_AT_ONCE,
  each: collectionsReadOnAllegro,
  async run(collectionId) {
    const outcome = await pollAllegroEventsInBackground(collectionId);
    if (outcome?.status === "failed") {
      console.log(`[allegro-events] collection ${collectionId}: failed, ${outcome.message}`);
    } else if (outcome && outcome.biddingFlagged + outcome.bidsRefreshed + outcome.linesWritten > 0) {
      console.log(
        `[allegro-events] collection ${collectionId}: ${outcome.biddingFlagged} auction(s) marked in bidding, ` +
          `${outcome.bidsRefreshed} bid(s) refreshed, ${outcome.linesWritten} order line(s)`
      );
    }
  },
};

export const allegroSync = periodicJobForEach(allegroSyncPasses);
export const allegroEventPoll = periodicJobForEach(allegroEventPasses);

/**
 * Delete what connections leave behind: those somebody began and never finished (#3451), which live ten
 * minutes, and the leases on the two passes above of an account that is no longer read.
 */
export async function clearAllegroLeftovers(): Promise<void> {
  await deleteExpiredAllegroFlows();
  for (const { id } of [allegroSyncPasses, allegroEventPasses]) {
    await prisma.$executeRaw`
      DELETE FROM "lease" WHERE starts_with("name", ${`pass/${id}/`}) AND "endsAt" < now() - interval '1 day'`;
  }
}

export const allegroLeftovers = periodicJob({
  id: "allegro-leftovers",
  tag: "allegro",
  class: "housekeeping",
  firstRunAfterMs: 95_000,
  everyMs: 10 * 60 * 1000,
  failure: "clearing up after connections failed",
  run: clearAllegroLeftovers,
});
