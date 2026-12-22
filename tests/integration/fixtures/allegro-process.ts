import { allegroEventPasses, allegroSyncPasses } from "../../../src/lib/allegro-passes";
import { pollAllegroEventsInBackground, syncAllegroInBackground } from "../../../src/lib/allegro-sync";
import { periodicJobForEach, startBackgroundJobs, stopBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { answerAsAllegro, type AskedOfAllegro, type FakeAllegroOptions } from "./fake-allegro";
import { ownLeases } from "./own-leases";

// One process that reads Allegro in the background (#3539): the app's own two passes, narrowed to the
// test's collections and come round faster, and an Allegro that is in this process too.

export interface AllegroProcessOptions extends FakeAllegroOptions {
  lease: string;
  times: LeaseTimes;
  collectionIds: string[];
  /** How often each pass comes round; one that is not named is not made. */
  syncEveryMs?: number;
  pollEveryMs?: number;
}

export type AllegroProcessEvent =
  | ({ event: "asked" | "answered" } & AskedOfAllegro)
  /** It has the account and begins to read it. */
  | { event: "began"; collectionId: string; at: number }
  | { event: "stopped" };

const options = JSON.parse(process.argv[2]) as AllegroProcessOptions;
const say = (event: AllegroProcessEvent): void => void process.send?.(event);

answerAsAllegro(options, (event, request) => say({ event, ...request }));

const each = async () =>
  (await allegroSyncPasses.each()).filter((collectionId) => options.collectionIds.includes(collectionId));

const jobs = [
  { spec: allegroSyncPasses, everyMs: options.syncEveryMs, read: syncAllegroInBackground },
  { spec: allegroEventPasses, everyMs: options.pollEveryMs, read: pollAllegroEventsInBackground },
].flatMap(({ spec, everyMs, read }) =>
  everyMs === undefined
    ? []
    : [
        periodicJobForEach({
          ...spec,
          firstRunAfterMs: 0,
          everyMs,
          each,
          run: async (collectionId) => {
            say({ event: "began", collectionId, at: Date.now() });
            await read(collectionId, options.times);
          },
        }),
      ]
);

process.once("SIGTERM", () => {
  void stopBackgroundJobs(5_000).then(() => {
    say({ event: "stopped" });
    process.disconnect?.();
    process.exit(0);
  });
});
// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs(jobs, ownLeases(options.lease, options.times));
