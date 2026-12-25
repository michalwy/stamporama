// Finishing work before the process exits (#3447; ADR-0094 decision 4).
//
// On `SIGTERM` Next.js stops accepting connections, finishes the requests in hand and then calls
// `process.exit` (`next/dist/server/lib/start-server.js`). It knows nothing of the background jobs,
// and an `exit` listener cannot wait for anything, so without this a job in hand would be cut off the
// moment the last request is answered. Next.js has no hook for it either: its one setting,
// `NEXT_MANUAL_SIG_HANDLE`, hands over the whole stop, the HTTP server included, which this process
// has no handle on.
//
// So once the signal has arrived, and only then, `process.exit` waits for `work` before it exits
// with the code it was given. Both run side by side: requests finish while the jobs do. If a later
// Next.js ends the process some other way, nothing breaks: the jobs are cut off as a kill would cut
// them, and they go back in their queues when their claims have ended.
//
// Pure on purpose, like `jobs.ts`: the process is a parameter so the unit suite can hand it another.

import { logError } from "./server-log";

/**
 * How long a stop gives the jobs in hand. The compose files allow the container 30 seconds
 * (`stop_grace_period`), and giving unfinished jobs back needs a few of them.
 */
export const STOP_JOBS_WITHIN_MS = 20_000;

/** The same in the worker, which has no requests to finish and is allowed 40 seconds (#3459). */
export const STOP_WORKER_JOBS_WITHIN_MS = 30_000;

type StoppingProcess = Pick<NodeJS.Process, "once"> & { exit: NodeJS.Process["exit"] };

/** Do `work` once when `signal` arrives, and hold the process's exit until it is done. */
export function stopBeforeExit(
  signal: NodeJS.Signals,
  work: () => Promise<unknown>,
  proc: StoppingProcess = process
): void {
  proc.once(signal, () => {
    const exit = proc.exit;
    const done = work().catch((err) => logError(`[jobs] stopping on ${signal} failed`, err));
    const exitWhenDone = (code?: Parameters<NodeJS.Process["exit"]>[0]) => {
      void done.then(() => exit.call(proc, code));
    };
    // `exit` is declared never to return, and here it does; the caller has nothing after it.
    proc.exit = exitWhenDone as NodeJS.Process["exit"];
  });
}
