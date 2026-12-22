import { prisma } from "../../../src/lib/db";
import { LEASE_TIMES, type LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { BackgroundProcess } from "./background-workers";
import type { SharedQueueProcessEvent, SharedQueueProcessOptions, SharedQueueProcessOrder } from "./shared-queue-process";

/** The app's times but for the waiting: nobody loses a claim here because the machine is busy. */
const TIMES: LeaseTimes = { ...LEASE_TIMES, askEveryMs: 100 };
/** For a test that waits until the claims of a process that is gone have ended. */
export const SOON_OVER: LeaseTimes = { lastsMs: 4_000, renewEveryMs: 500, askEveryMs: 100, stopBeforeEndMs: 500 };

type Of<E extends SharedQueueProcessEvent["event"]> = Extract<SharedQueueProcessEvent, { event: E }>;

/** One of several processes that take jobs from the same queues (`shared-queue-process.ts`). */
export class QueueProcess extends BackgroundProcess<SharedQueueProcessEvent> {
  constructor(options: Omit<SharedQueueProcessOptions, "times">, times = TIMES) {
    super("shared-queue-process.ts", { ...options, times }, { STAMPORAMA_BACKGROUND_JOBS: "on" });
  }

  /** The jobs it began, in order. */
  begun(): string[] {
    return this.events.filter((e): e is Of<"begun"> => e.event === "begun").map((e) => e.job);
  }

  ended(): Of<"ended">[] {
    return this.events.filter((e): e is Of<"ended"> => e.event === "ended");
  }

  tell(order: SharedQueueProcessOrder): void {
    this.child.send(order);
  }
}

/** How many of these jobs were in hand at once at most, in all the processes together. */
export function mostAtOnce(processes: readonly QueueProcess[], jobs: readonly string[]): number {
  const steps = processes
    .flatMap((p) => p.events)
    .flatMap((e) => (e.event !== "stopped" && jobs.includes(e.job) ? [{ at: e.at, by: e.event === "begun" ? 1 : -1 }] : []))
    .sort((a, b) => a.at - b.at || a.by - b.by);
  let inHand = 0;
  return Math.max(0, ...steps.map(({ by }) => (inHand += by)));
}

let made = 0;

/** Jobs that wait: photos to be read, the first one longest. There is no picture behind them. */
export async function waitingJobs(collectionId: string, count: number, data: { startedAt?: Date } = {}): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    made += 1;
    const upload = await prisma.photoUpload.create({
      data: { collectionId, storageKey: `test/none-${process.pid}-${made}`, mime: "image/jpeg", width: 1, height: 1, sizeBytes: 1 },
    });
    const { id } = await prisma.aiPhotoRead.create({
      data: { collectionId, uploadId: upload.id, createdAt: new Date(Date.now() - 60_000 + made), ...data },
    });
    ids.push(id);
  }
  return ids;
}

