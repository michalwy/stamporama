import type { QueueLoad } from "./turns";

// What the queues hold, for whatever decides how many workers there should be (#3540; ADR-0097 decision
// 10): the text a worker answers at `/metrics`, in the format Prometheus reads. The figures are the
// installation's, the same from every worker, and they name nobody.
//
// Pure on purpose: the figures are read in `queue-workers.ts`.

/** A queue's id in the registry, and what it holds. */
export interface QueueFigures extends QueueLoad {
  queue: string;
}

const GAUGES: readonly { name: string; help: string; of: (figures: QueueFigures, now: Date) => number }[] = [
  {
    name: "stamporama_queue_waiting_jobs",
    help: "Jobs that another worker could start now.",
    of: ({ waiting }) => waiting,
  },
  {
    name: "stamporama_queue_oldest_waiting_seconds",
    help: "How long the first of the jobs that another worker could start now has been able to start, or 0.",
    of: ({ since }, now) => (since ? Math.max(0, Math.round((now.getTime() - since.getTime()) / 1000)) : 0),
  },
  {
    name: "stamporama_queue_jobs_in_hand",
    help: "Jobs being done, by all workers together.",
    of: ({ inHand }) => inHand,
  },
];

export const METRICS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

export function queueMetricsText(queues: readonly QueueFigures[], now: Date): string {
  return GAUGES.flatMap(({ name, help, of }) => [
    `# HELP ${name} ${help}`,
    `# TYPE ${name} gauge`,
    ...queues.map((figures) => `${name}{queue="${figures.queue}"} ${of(figures, now)}`),
  ])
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
