// When a batch may be sent, and what is known of one whose sending was cut off (#3452; ADR-0094 §8).
//
// The provider has no key that would make sending a batch twice harmless, so the app keeps its own
// account: the batch is a row (`sending`) before the request leaves, and the row learns the provider's
// id after it. A row left without one means nobody saw the answer: the process went away, or the
// connection did. Such a batch is **looked for** among the provider's, never sent again on a guess.
//
// Pure (no database, no `server-only`), so the unit suite holds it.

/** A batch recorded longer ago than this is not sent any more: the process stood still in between, and
 *  another may be looking for the batch already. */
export const SEND_WITHIN_MS = 30_000;
/** How long the request that sends a batch may take. */
export const SEND_TIMEOUT_MS = 60_000;
/** When a batch without an answer is first looked for. By then no request for it can still be on its
 *  way: it had to leave within {@link SEND_WITHIN_MS} and be over {@link SEND_TIMEOUT_MS} later. */
export const LOOK_FOR_AFTER_MS = 3 * 60_000;
/** How far before its row's own time a batch is looked for. Wide on purpose: this server's clock may be
 *  wrong, and what is found is recognised by the requests in it, not by its time. */
export const LOOK_FOR_FROM_MS = 24 * 3600_000;
/** How long an answer is waited for when nothing can be asked (no working key). The provider keeps a
 *  batch's results for 29 days; after that there is nothing left to find. */
export const LOOK_FOR_UNTIL_MS = 29 * 24 * 3600_000;

/** Shown on a batch while it is not known whether the provider has it. */
export const LOOKING_TEXT = "The connection was lost while sending. Checking whether the provider has it.";
/** What a batch ends with when that can never be told. */
export const UNKNOWN_BATCH_TEXT =
  "Sending was interrupted, and it is not known whether the provider took it. It was not sent again, so nothing is paid for twice.";

interface RequestCounts {
  processing: number;
  succeeded: number;
  errored: number;
  canceled: number;
  expired: number;
}

/** How many requests a batch at the provider holds, whatever has become of each. */
export function requestTotal(counts: RequestCounts): number {
  return counts.processing + counts.succeeded + counts.errored + counts.canceled + counts.expired;
}

/**
 * Whether a refused request certainly did nothing: the provider answered, and with an error of the
 * request's own (4xx). A server error, a timeout or a lost connection says nothing about what happened
 * to the batch, nor do the two 4xx that stand for a request cut short.
 */
export function certainlyRefused(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 499;
}

/** What to do about a batch without an answer, from what the provider lists. */
export type LookUp =
  /** It is the provider's `providerBatchId`. */
  | { verdict: "found"; providerBatchId: string }
  /** One that may be it is still being read; its requests can be seen only once it ends. */
  | { verdict: "wait" }
  /** The provider never took it: it may be sent. */
  | { verdict: "never_taken" }
  /** It is not there, but the key has been replaced since, perhaps by another account's. */
  | { verdict: "unknown" };

/**
 * Read the provider's batches of the right size that this app has no row for. `firstRequestId` is the
 * id of one request in an ended batch, null while the batch is being read. A batch's requests are
 * named by rows of ours, so one id tells whose it is.
 */
export function lookUp(
  candidates: readonly { providerBatchId: string; firstRequestId: string | null }[],
  sent: { requestIds: readonly string[]; keyReplaced: boolean }
): LookUp {
  const ids = new Set(sent.requestIds);
  const ours = candidates.find((c) => c.firstRequestId !== null && ids.has(c.firstRequestId));
  if (ours) return { verdict: "found", providerBatchId: ours.providerBatchId };
  if (candidates.some((c) => c.firstRequestId === null)) return { verdict: "wait" };
  return sent.keyReplaced ? { verdict: "unknown" } : { verdict: "never_taken" };
}
