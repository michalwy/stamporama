// The worker: the background work without the web server (#3459; ADR-0094 decision 5). The image runs it
// as `node build/worker.mjs`, which `scripts/build-worker.ts` makes of this file.
//
// It is the app's own job list, shared with every other process that works, and nothing about the work is different here.
// What a web server would bring along is below: the two health addresses, on a port of their own, the
// stop, and not dying of an error nobody caught. The port has a third address, `/metrics`, which says how
// much work waits that another worker could do (#3540).
//
// **Ready says that it could work, not that it does**: a version that must not work beside this one may
// still be at it. So a new worker can start, and be counted as started, before the old one has stopped.

import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { startBackgroundWork, stopBackgroundWork } from "./instrumentation-node";
import { isReady } from "./lib/platform/health";
import { healthServer } from "./lib/platform/health-server";
import { BACKGROUND_JOBS_ENV } from "./lib/platform/jobs";
import { reportsSent } from "./lib/platform/error-reporter";
import { workerPort } from "./lib/platform/process-settings";
import { logError, logInfo, takeOverConsole } from "./lib/platform/server-log";
import { STOP_WORKER_JOBS_WITHIN_MS } from "./lib/platform/shutdown";
import { startTelemetry } from "./lib/platform/telemetry";
import { queueMetrics } from "./lib/queue-workers";

async function main(): Promise<void> {
  // The command says what this process is for. The setting may come from an environment it shares with
  // the processes that serve, and there it is `off`.
  process.env[BACKGROUND_JOBS_ENV] = "on";

  takeOverConsole();
  startTelemetry("worker");
  // As in the server, where Next.js does it: a stray rejection in one job is logged, and the others go on.
  process.on("uncaughtException", (err) => logError("[worker] uncaught exception", err));
  process.on("unhandledRejection", (err) => logError("[worker] unhandled rejection", err));

  let stopping = false;
  const stop = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logInfo(`[worker] stopping on ${signal}`);
    await stopBackgroundWork(STOP_WORKER_JOBS_WITHIN_MS);
    await reportsSent(500);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  const server = healthServer(isReady, queueMetrics).listen(workerPort());
  await once(server, "listening"); // or throws: the port may be taken
  logInfo(`[worker] health addresses on port ${(server.address() as AddressInfo).port}`);

  await startBackgroundWork();
}

main().catch(async (err) => {
  logError("[worker] could not start", err);
  await reportsSent();
  process.exit(1);
});
