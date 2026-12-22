import { AsyncLocalStorage } from "node:async_hooks";

// Work that is no request's, though a request set it going (#3564). Pure, so the job list can use it.

// On `globalThis`, as the jobs are: Next.js may load this file more than once in one process.
const globalForScope = globalThis as unknown as { outsideRequests?: AsyncLocalStorage<true> };
const outside = (globalForScope.outsideRequests ??= new AsyncLocalStorage<true>());

/**
 * Do `work` as nobody's request. Without this, what a request sets going and does not wait for goes on
 * in that request's name for as long as it lasts: a queue woken by an action takes the next job, and
 * the one after it, from there.
 */
export function outsideRequest<T>(work: () => T): T {
  return outside.run(true, work);
}

/** Whether this runs inside {@link outsideRequest}. */
export function isOutsideRequest(): boolean {
  return outside.getStore() === true;
}
