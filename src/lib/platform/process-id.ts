import { randomUUID } from "node:crypto";

// A name for this process, so that a row can say which one it speaks of (#3450; ADR-0094 decision 6):
// the holder of a lease, or the process an event-loop sample measured. Random, because a process
// number and a host name repeat from one container to the next. On `globalThis`, like the job
// registry's state, so a `next dev` hot reload stays the same process.

const globalForProcess = globalThis as unknown as { stamporamaProcessId?: string };

export function processId(): string {
  return (globalForProcess.stamporamaProcessId ??= randomUUID());
}
