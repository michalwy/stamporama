import {
  advanceBatchReads,
  finishRuns,
  holdReads,
  nextDueCollection,
} from "../../../src/lib/ai-suggestions/batch-reads";
import { AI_BATCH_HANDLERS } from "../../../src/lib/ai-suggestions/batch-worker";
import { pollAiBatches } from "../../../src/lib/ai-suggestions/batches";
import {
  claimNextCatalogueRun,
  prepareCatalogueRun,
  requeueStalledCatalogueRuns,
  type ClaimedCatalogueRun,
} from "../../../src/lib/ai-suggestions/catalogue-fill";
import {
  claimNextPhotoRead,
  requeueStalledPhotoReads,
  runPhotoRead,
  type ClaimedPhotoRead,
} from "../../../src/lib/ai-suggestions/photo-identify";
import { queueWorker, startBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { backgroundWorkLeases } from "../../../src/lib/platform/leases";
import { reachProviderAt } from "./ai-provider";

// One process that does the AI's background work (#3452), as `ai-process` tests start it: the app's own
// registry, lease and queues, with a lease of the test's own, each queue narrowed to the test's
// collection, and the test's provider. It looks at its queues and at the open batches all the time,
// where the app takes seconds and a minute.

export interface AiProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionId: string;
  providerUrl: string;
  /** How many stamps of a catalogue fill go in one batch. */
  stampsPerBatch: number;
}

export type AiProcessEvent = { event: "gained" };

const options = JSON.parse(process.argv[2]) as AiProcessOptions;
const { collectionId } = options;
const only = { collectionId };
const pollEveryMs = 50;

reachProviderAt(options.providerUrl);

let looking = false;

const batches = queueWorker<{ collectionId: string }>({
  id: "ai-batch-worker",
  tag: "ai-batches",
  pollEveryMs,
  requeueStalled: async () => void process.send?.({ event: "gained" } satisfies AiProcessEvent),
  giveBack: async () => {},
  claim: () => nextDueCollection(new Date(), collectionId),
  async run() {
    try {
      await advanceBatchReads(collectionId);
    } catch (err) {
      await holdReads({ collectionId });
      throw err;
    }
  },
  async onPoll() {
    if (looking) return;
    looking = true;
    await pollAiBatches(AI_BATCH_HANDLERS, collectionId)
      .then(() => finishRuns(collectionId))
      .finally(() => (looking = false));
  },
});

const catalogueFill = queueWorker<ClaimedCatalogueRun>({
  id: "ai-catalogue-fill-worker",
  tag: "ai-catalogue-fill",
  pollEveryMs,
  requeueStalled: async () => void (await requeueStalledCatalogueRuns(only)),
  giveBack: async ({ id, startedAt }) => void (await requeueStalledCatalogueRuns({ id, startedAt })),
  claim: () => claimNextCatalogueRun(collectionId),
  run: (run) => prepareCatalogueRun(run, options.stampsPerBatch),
});

const photos = queueWorker<ClaimedPhotoRead>({
  id: "ai-photo-worker",
  tag: "ai-photo-read",
  pollEveryMs,
  requeueStalled: async () => void (await requeueStalledPhotoReads(only)),
  giveBack: async ({ id, startedAt }) => void (await requeueStalledPhotoReads({ id, startedAt })),
  claim: () => claimNextPhotoRead(collectionId),
  run: runPhotoRead,
});

// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs([batches, catalogueFill, photos], {
  ...backgroundWorkLeases(options.lease, { lastsMs: options.times.lastsMs }),
  times: options.times,
});
