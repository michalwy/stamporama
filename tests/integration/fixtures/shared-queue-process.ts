import { conditionQueue } from "../../../src/lib/ai-suggestions/condition-check";
import { photoReadQueue, type ClaimedPhotoRead } from "../../../src/lib/ai-suggestions/photo-identify";
import { suggestionQueue } from "../../../src/lib/ai-suggestions/worker";
import { collectionDb } from "../../../src/lib/db-handles";
import { offerPhotoQueue } from "../../../src/lib/offer-photo-worker";
import { scanUploadQueue } from "../../../src/lib/scan-upload-worker";
import { startBackgroundJobs, stopBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { setClaimTimes, sharedQueue, type SharedQueueSpec } from "../../../src/lib/platform/shared-queue";
import type { Lane, Places } from "../../../src/lib/platform/turns";
import { reachProviderAt } from "./ai-provider";
import { ownLeases } from "./own-leases";

// One of several processes that take jobs from shared queues (#3534 to #3536), as `shared-queue.test.ts`,
// `ai-reads-in-parallel.test.ts`, `scan-uploads-in-parallel.test.ts` and `offer-photos-in-parallel.test.ts`
// start them: the app's own registry, leases and claims, narrowed to the test's collections, and looking
// all the time where the app takes seconds.

export interface SharedQueueProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionIds: string[];
  /** The card scans to prepare, as they are. */
  scans?: true;
  /** Or the listing photos to make, as they are. */
  offerPhotos?: true;
  /** Or the AI's reads, as they are, with the provider at this address. */
  providerUrl?: string;
  /**
   * Or jobs that do nothing but take their time: rows of `ai_photo_read`, with places of the test's own.
   * Each ends after `takesMs`, or when the test says so.
   */
  jobs?: { slots: Places; lane?: Lane; takesMs?: number };
  /** Or the same with the tiles the AI is to read, whose rows say who waits for them (#3623). */
  tiles?: { slots: Places; lane?: Lane; takesMs?: number };
}

export type SharedQueueProcessEvent =
  | { event: "begun"; job: string; at: number }
  /** `held` is what the claim said then, and `wrote` whether the outcome was still this process's to write. */
  | { event: "ended"; job: string; at: number; held: boolean; wrote: boolean }
  | { event: "stopped" };

/** What a test tells it: end this job, or stand still for so long. */
export type SharedQueueProcessOrder = { end: string } | { standStillMs: number };

const options = JSON.parse(process.argv[2]) as SharedQueueProcessOptions;
const say = (event: SharedQueueProcessEvent): void => void process.send?.(event);
const only = { collectionId: { in: options.collectionIds } };
const pollEveryMs = 50;

setClaimTimes(options.times);

const toEnd = new Map<string, () => void>();

process.on("message", (order: SharedQueueProcessOrder) => {
  if ("end" in order) toEnd.get(order.end)?.();
  else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, order.standStillMs);
});

/** A job is begun, and ends after its time or when the test says so. */
async function takeTime(id: string, takesMs?: number): Promise<void> {
  say({ event: "begun", job: id, at: Date.now() });
  await new Promise<void>((resolve) => {
    toEnd.set(id, resolve);
    if (takesMs !== undefined) setTimeout(resolve, takesMs);
  });
}

type TileRead = Parameters<(typeof suggestionQueue)["run"]>[0];

const tiles = ({ slots, lane, takesMs }: NonNullable<SharedQueueProcessOptions["tiles"]>): SharedQueueSpec<TileRead> => ({
  ...suggestionQueue,
  onPoll: undefined,
  slots,
  lane,
  async run({ tileId, collectionId, startedAt }, held) {
    await takeTime(tileId, takesMs);
    const at = Date.now();
    const { count } = await collectionDb(collectionId).scanTileSuggestion.updateMany({
      where: { tileId, status: "running", startedAt },
      data: { status: "done", finishedAt: new Date() },
    });
    say({ event: "ended", job: tileId, at, held: held(), wrote: count === 1 });
  },
});

const jobs = ({ slots, lane, takesMs }: NonNullable<SharedQueueProcessOptions["jobs"]>): SharedQueueSpec<ClaimedPhotoRead> => ({
  ...photoReadQueue,
  // A lane of the installation's would be shared with the other files' processes.
  id: lane?.of ? options.lease : photoReadQueue.id,
  slots,
  lane,
  async run({ id, collectionId, startedAt }, held) {
    await takeTime(id, takesMs);
    const at = Date.now();
    const { count } = await collectionDb(collectionId).aiPhotoRead.updateMany({
      where: { id, status: "reading", startedAt },
      data: { status: "done", finishedAt: new Date() },
    });
    say({ event: "ended", job: id, at, held: held(), wrote: count === 1 });
  },
});

if (options.providerUrl) reachProviderAt(options.providerUrl);
const queues = () => {
  if (options.jobs) return [sharedQueue({ ...jobs(options.jobs), pollEveryMs }, only)];
  if (options.tiles) return [sharedQueue({ ...tiles(options.tiles), pollEveryMs }, only)];
  if (options.scans) return [sharedQueue({ ...scanUploadQueue, pollEveryMs }, only)];
  if (options.offerPhotos) return [sharedQueue({ ...offerPhotoQueue, pollEveryMs }, only)];
  return [
    sharedQueue({ ...suggestionQueue, onPoll: undefined, pollEveryMs }, only),
    sharedQueue({ ...conditionQueue, onPoll: undefined, pollEveryMs }, only),
    sharedQueue({ ...photoReadQueue, pollEveryMs }, only),
  ];
};

process.once("SIGTERM", () => {
  void stopBackgroundJobs(200).then(() => {
    say({ event: "stopped" });
    process.disconnect?.();
    process.exit(0);
  });
});
// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs(queues(), {
  ...ownLeases(options.lease, options.times),
});
