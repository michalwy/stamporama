import { monitorEventLoopDelay } from "node:perf_hooks";

// How long the server's event loop was blocked (#3315): Node's own delay histogram, read and reset
// once per sampling window by the `event-loop-sample` job. While the loop is blocked no request is
// answered, which is the cost of heavy background work running in the app process (ADR-0018).
//
// The histogram is kept on `globalThis`, like the job registry's state, so a `next dev` hot reload
// does not start a second one.

export interface EventLoopReading {
  windowMs: number;
  maxMs: number;
  p99Ms: number;
  meanMs: number;
}

const globalForLoop = globalThis as unknown as {
  eventLoopMonitor?: { histogram: ReturnType<typeof monitorEventLoopDelay>; since: number };
};

const NS_PER_MS = 1e6;

/**
 * The reading since the last one, and the histogram reset for the next window. The first call
 * starts the monitor and has nothing to report yet: null.
 */
export function takeEventLoopReading(now: number = Date.now()): EventLoopReading | null {
  const monitor = globalForLoop.eventLoopMonitor;
  if (!monitor) {
    const histogram = monitorEventLoopDelay({ resolution: 20 });
    histogram.enable();
    globalForLoop.eventLoopMonitor = { histogram, since: now };
    return null;
  }
  const { histogram } = monitor;
  const reading: EventLoopReading = {
    windowMs: Math.max(0, now - monitor.since),
    maxMs: histogram.count > 0 ? histogram.max / NS_PER_MS : 0,
    p99Ms: histogram.count > 0 ? histogram.percentile(99) / NS_PER_MS : 0,
    meanMs: histogram.count > 0 ? histogram.mean / NS_PER_MS : 0,
  };
  histogram.reset();
  monitor.since = now;
  return reading;
}
