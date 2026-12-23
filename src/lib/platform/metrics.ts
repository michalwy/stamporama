import type { QueueLoad } from "./turns";

// What the queues hold, for whatever decides how many workers there should be (#3540; ADR-0097 decision
// 10): the text a worker answers at `/metrics`, in the format Prometheus reads. The figures are the
// installation's, the same from every worker, and they name nobody.
//
// Pure on purpose: the figures are read in `queue-workers.ts`.

/** A queue's id in the registry, and what it holds. */
export interface QueueFigures extends QueueLoad {
  queue: string;
  /** How many of its jobs one worker does at once. */
  atOnce: number;
  /** Its jobs work on pictures, and each of them uses several cores. */
  onPictures: boolean;
}

/**
 * How many workers could be busy now (#3595): the number to have, where one is to be had.
 *
 * A worker does different queues side by side, so what one queue needs is not added to what another does,
 * and the largest need counts. Work on pictures is the exception: it is the cores that are short there, and
 * one worker's pictures of two queues slow each other down.
 *
 * What is in hand counts like what waits. By the waiting jobs alone, the workers that took them would
 * look like too many.
 */
export function workersWanted(queues: readonly QueueFigures[]): number {
  let onPictures = 0;
  let largest = 0;
  for (const queue of queues) {
    const need = Math.ceil((queue.waiting + queue.inHand) / queue.atOnce);
    if (queue.onPictures) onPictures += need;
    else largest = Math.max(largest, need);
  }
  return Math.max(largest, onPictures);
}

/** For how many seconds the first of the waiting jobs has been able to start; 0 when none waits, and when
 * the moment is another machine's, whose clock is ahead. */
export const oldestWaitingSeconds = ({ since }: QueueLoad, now: Date): number =>
  since ? Math.max(0, Math.round((now.getTime() - since.getTime()) / 1000)) : 0;

const GAUGES: readonly { name: string; help: string; of: (figures: QueueFigures, now: Date) => number }[] = [
  {
    name: "stamporama_queue_waiting_jobs",
    help: "Jobs that another worker could start now.",
    of: ({ waiting }) => waiting,
  },
  {
    name: "stamporama_queue_oldest_waiting_seconds",
    help: "How long the first of the jobs that another worker could start now has been able to start, or 0.",
    of: oldestWaitingSeconds,
  },
  {
    name: "stamporama_queue_jobs_in_hand",
    help: "Jobs being done, by all workers together.",
    of: ({ inHand }) => inHand,
  },
];

const WANTED = "stamporama_workers_wanted";

export const METRICS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

export function queueMetricsText(queues: readonly QueueFigures[], now: Date): string {
  const gauge = (name: string, help: string, values: string[]) => [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, ...values];
  return [
    ...GAUGES.flatMap(({ name, help, of }) =>
      gauge(name, help, queues.map((figures) => `${name}{queue="${figures.queue}"} ${of(figures, now)}`))
    ),
    ...gauge(WANTED, "How many workers could be busy now.", [`${WANTED} ${workersWanted(queues)}`]),
  ]
    .map((line) => `${line}\n`)
    .join("");
}

/** Reads once in so long, however often it is asked, and answers what it read last. A read that failed
 * is an answer too: a database in trouble is not asked more often for it. */
export function onceEvery<T>(ms: number, read: () => Promise<T>, clock: () => number = () => performance.now()): () => Promise<T> {
  let last: Promise<T> | undefined;
  let goodUntil = 0;
  return () => {
    if (last && clock() < goodUntil) return last;
    goodUntil = Infinity; // while it is being read
    const reading = read();
    const done = () => void (goodUntil = clock() + ms);
    reading.then(done, done);
    return (last = reading);
  };
}
