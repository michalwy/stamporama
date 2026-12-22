import { batchRoundQueue, lookAtBatches } from "../../../src/lib/ai-suggestions/batch-worker";
import { catalogueFillQueue, prepareCatalogueRun } from "../../../src/lib/ai-suggestions/catalogue-fill";
import { photoReadQueue } from "../../../src/lib/ai-suggestions/photo-identify";
import { startBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { backgroundWorkLeases } from "../../../src/lib/platform/leases";
import { setClaimTimes, sharedQueue } from "../../../src/lib/platform/shared-queue";
import { whenDue } from "../../../src/lib/platform/when-due";
import { reachProviderAt } from "./ai-provider";

// One process that does the AI's background work (#3452), as `ai-work-queues` tests start it: the app's
// own registry, leases and queues, with leases of the test's own, each queue narrowed to the test's
// collections, and the test's provider. It looks at its queues all the time and at the open batches as
// often as the test says, where the app takes seconds and a minute.

export interface AiProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionIds: string[];
  providerUrl: string;
  /** How many stamps of a catalogue fill go in one batch. */
  stampsPerBatch: number;
  /** How often the open batches are looked at, by all the processes together. */
  lookEveryMs: number;
}

export type AiProcessEvent = { event: "working" };

const options = JSON.parse(process.argv[2]) as AiProcessOptions;
const only = { collectionId: { in: options.collectionIds } };
const pollEveryMs = 50;

reachProviderAt(options.providerUrl);
setClaimTimes(options.times);

let said = false;

const rounds = sharedQueue(
  {
    ...batchRoundQueue,
    pollEveryMs,
    async onPoll() {
      if (!said) process.send?.({ event: "working" } satisfies AiProcessEvent);
      said = true;
      const look = async () => {
        for (const collectionId of options.collectionIds) await lookAtBatches(collectionId);
      };
      await whenDue(`${options.lease}/look`, options.lookEveryMs, look, options.times);
    },
  },
  only
);

const catalogueFill = sharedQueue(
  { ...catalogueFillQueue, pollEveryMs, run: (run, held) => prepareCatalogueRun(run, held, options.stampsPerBatch) },
  only
);

const photos = sharedQueue({ ...photoReadQueue, pollEveryMs }, only);

// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs([rounds, catalogueFill, photos], {
  ...backgroundWorkLeases(options.lease, { lastsMs: options.times.lastsMs }),
  times: options.times,
});
