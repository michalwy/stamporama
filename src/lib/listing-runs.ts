/**
 * **List on <platform> (N)** — the ticked rows of the Listing screen listed one after another (#2816),
 * pure and Prisma-free. Modelled on the Offers list's update queue (#1969): each run is the row's own
 * listing handoff (#407), and the next form opens **only once the collector has saved the last one**
 * on the marketplace — the owner's rule that nothing is ever submitted for him (2026-12-06). The
 * queue is one at a time because the Assistant handles one marketplace task at a time.
 */

import type { QueuedListingPhotos } from "./listing-row-settle";

export type ListingRunStatus = "queued" | "running" | "done" | "failed" | "skipped";

export interface ListingRun {
  offerId: string;
  offerNo: number;
  status: ListingRunStatus;
  /** What a running one is doing, or why a finished one ended as it did. */
  message: string | null;
}

/** Add offers to the end of the queue. One already queued or running is not added twice; one that
 *  finished is asked again, which is what a retry is. */
export function enqueueListingRuns(
  runs: readonly ListingRun[],
  added: readonly Pick<ListingRun, "offerId" | "offerNo">[]
): ListingRun[] {
  const busy = new Set(runs.filter((r) => r.status === "queued" || r.status === "running").map((r) => r.offerId));
  const fresh = added.filter((a) => !busy.has(a.offerId));
  const replaced = new Set(fresh.map((a) => a.offerId));
  return [
    ...runs.filter((r) => !replaced.has(r.offerId)),
    ...fresh.map((a) => ({ offerId: a.offerId, offerNo: a.offerNo, status: "queued" as const, message: null })),
  ];
}

/** The run to start now: the first queued one, and none while another is running. */
export function nextListingRun(runs: readonly ListingRun[]): ListingRun | null {
  if (runs.some((r) => r.status === "running")) return null;
  return runs.find((r) => r.status === "queued") ?? null;
}

/** How many offers waiting in the queue get their listing photos made ahead (#2832), and in the Offers
 *  list's update queue their whole preparation (#3681): 2 at first, 5 since 2026-12-09 (#2930), 10 since
 *  the owner asked for it on 2026-12-26. The server's photo worker takes them one after another, behind
 *  the photos somebody waits for, so this is how far ahead it may run, not how many run at once. */
export const LISTING_PHOTO_LOOKAHEAD = 10;

/**
 * How many offers one request reads while the screen gathers the rest of the list (#3093). Each
 * request builds full Listing rows and works its narrowings out over the whole filtered list once,
 * so a list read 25 at a time paid for that narrowing once per 25 offers, one request after another:
 * a few hundred offers took a dozen round trips. A hundred keeps a request's answer a few hundred
 * kilobytes and a few hundred offers to two or three requests.
 */
export const GATHER_PAGE_SIZE = 100;

/** The `pageSize` a Listing request asks for, read and capped at {@link GATHER_PAGE_SIZE}; undefined
 *  when none is asked or it is not a positive whole number — the list's own page size then holds. */
export function readGatherPageSize(value: string | null | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return n >= 1 ? Math.min(n, GATHER_PAGE_SIZE) : undefined;
}

/**
 * Every offer of a list from `loaded` on (#2930): the pages after `cursor`, asked one after another
 * with `fetchPage`, appended in order, an offer met twice (pages shift as offers leave the list)
 * kept once. *List all* gathers its queue this way rather than through the list's infinite query —
 * loading every page into that query made each re-read of the list during the queue (every Save,
 * every mark-ready, the 3 s photo poll) re-read the whole tab. A page that fails fails the whole
 * gathering: half a list is not "all".
 */
export async function gatherRemainingPages<T extends { id: string }>(
  loaded: readonly T[],
  cursor: string | null | undefined,
  fetchPage: (cursor: string) => Promise<{ items: readonly T[]; nextCursor: string | null }>
): Promise<T[]> {
  const all = [...loaded];
  const seen = new Set(all.map((o) => o.id));
  let next = cursor ?? null;
  while (next) {
    const page = await fetchPage(next);
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      all.push(item);
    }
    next = page.nextCursor;
  }
  return all;
}

/**
 * The waiting offers whose photos should start now (#2832): the first `lookahead` queued after the
 * one running, minus those already asked for. Only while a run is open — the first offer's photos are
 * its own handoff's to make — so the next form opens as soon as the collector has saved this one,
 * instead of after a photo run.
 */
export function listingRunsToPrefetch(
  runs: readonly ListingRun[],
  asked: ReadonlySet<string>,
  lookahead: number = LISTING_PHOTO_LOOKAHEAD
): string[] {
  if (!runs.some((r) => r.status === "running")) return [];
  return runs
    .filter((r) => r.status === "queued")
    .slice(0, lookahead)
    .map((r) => r.offerId)
    .filter((id) => !asked.has(id));
}

export function patchListingRun(
  runs: readonly ListingRun[],
  offerId: string,
  patch: Partial<Pick<ListingRun, "status" | "message">>
): ListingRun[] {
  return runs.map((r) => (r.offerId === offerId ? { ...r, ...patch } : r));
}

/** What the page's listing handoff node last said, as far as a run needs to know it. */
export interface ListingHandoffView {
  offerId: string;
  state: string;
  message: string | null;
}

/**
 * A running run as it stands, read off the handoff it follows — derived rather than copied, so the
 * queue cannot fall out of step with the node. It ends when the listing went live here (`activated`),
 * when it was saved but its address could not be read (`unread` — the offer is then recorded with
 * **Publish…**), or when the handoff failed; it stays running through the collector's Save.
 */
export function liveListingRun(run: ListingRun, node: ListingHandoffView | null): ListingRun {
  if (run.status !== "running" || !node || node.offerId !== run.offerId) return run;
  switch (node.state) {
    case "error":
      return { ...run, status: "failed", message: node.message ?? "the Assistant could not list it." };
    case "activated":
      return { ...run, status: "done", message: null };
    case "unread":
      return {
        ...run,
        status: "done",
        message: "saved, but its address could not be read — record it with Publish…",
      };
    case "filled":
      return { ...run, message: "Waiting for you to save it on the platform" };
    case "listed":
      return { ...run, message: "Saved — activating it here…" };
    default:
      return { ...run, message: node.message ?? run.message };
  }
}

/** Move on without the running one: its form stays open on the platform, the offer as it was. */
export function skipRunningListing(runs: readonly ListingRun[]): ListingRun[] {
  return runs.map((r) =>
    r.status === "running" ? { ...r, status: "skipped" as const, message: "not saved — the queue moved on" } : r
  );
}

/** Drop the runs not yet started; those offers stay as they were. */
export function cancelQueuedListings(runs: readonly ListingRun[]): ListingRun[] {
  return runs.filter((r) => r.status !== "queued");
}

export function listingQueueBusy(runs: readonly ListingRun[]): boolean {
  return runs.some((r) => r.status === "queued" || r.status === "running");
}

/** The finished runs in one line: *3 listed · 1 skipped · 1 failed*. */
export function listingRunSummary(runs: readonly ListingRun[]): string {
  const count = (s: ListingRunStatus) => runs.filter((r) => r.status === s).length;
  const listed = count("done");
  const skipped = count("skipped");
  const failed = count("failed");
  return [
    ...(listed > 0 ? [`${listed} listed`] : []),
    ...(skipped > 0 ? [`${skipped} skipped`] : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
  ].join(" · ");
}

/** The row's own line about its run. A waiting one says how far its listing photos are (#3398): the
 *  queue makes them ahead of an offer's turn (#2832), and the row did not say so. */
export function listingRunLabel(run: ListingRun, photos: QueuedListingPhotos | null = null): string {
  switch (run.status) {
    case "queued":
      return photos === "ready"
        ? "Queued to list · photos ready"
        : photos === "making"
          ? "Queued to list · making its photos…"
          : "Queued to list";
    case "running":
      return run.message ?? "Listing…";
    case "done":
      return run.message ? `Listed — ${run.message}` : "Listed";
    case "skipped":
      return `Skipped: ${run.message ?? "not saved"}`;
    case "failed":
      return `Failed: ${run.message ?? "unknown error"}`;
  }
}

/**
 * How far ahead of the open form the queue's photos are (#3398): how many of the offers waiting,
 * counted **from the next one in line**, have their listing photos made — the form of each of those
 * opens as soon as its turn comes — and whether photos of a waiting offer are being made right now.
 */
export function listingPhotosAhead(
  runs: readonly ListingRun[],
  photosOf: (offerId: string) => QueuedListingPhotos | null
): { ready: number; making: boolean } {
  const queued = runs.filter((r) => r.status === "queued");
  let ready = 0;
  while (ready < queued.length && photosOf(queued[ready].offerId) === "ready") ready++;
  return { ready, making: queued.slice(ready).some((r) => photosOf(r.offerId) === "making") };
}

/** {@link listingPhotosAhead} in the queue strip's words; null when there is nothing to say. */
export function listingPhotosAheadLabel(ahead: { ready: number; making: boolean }): string | null {
  if (ahead.ready > 0) return `photos ready for the next ${ahead.ready}${ahead.making ? ", making more…" : ""}`;
  return ahead.making ? "making the next photos…" : null;
}

/**
 * What the page says when a listing was **posted** on the platform but could not be recorded on its
 * offer (#3245) — the activation refused it, or never answered at all. The listing exists and the
 * offer does not know, so the message names the listing's own address and the one act that records
 * it: without the address the collector has to go and find the entry on the platform first, and
 * posting the offer again is refused there as a duplicate.
 */
export function postedNotRecordedMessage(moduleName: string | null | undefined, listedUrl: string, reason: string): string {
  const where = moduleName?.trim() || "the platform";
  const why = reason.trim() || "unknown error";
  return `Posted on ${where} at ${listedUrl}, but this offer could not be activated: ${why}. Record it with Publish… and that address.`;
}

/** The reason a call that **threw** gives (#3245) — a network failure, or a page left over from an
 *  earlier deployment whose server actions are gone — in a form a message can carry. */
export function thrownReason(e: unknown): string {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return text.trim() ? `${text.trim()} (reload the page)` : "Stamporama did not answer (reload the page)";
}

/**
 * Whether a listing handoff in this state is still under way on the page's side (#3245): photos or
 * kit being made, the form being filled, waiting for the collector's Save, or the Save's answer being
 * recorded. While it is, the page holds a Web Lock so that Chrome does not freeze it in the background
 * — the collector is on the platform's tab exactly then, and a frozen page is one that cannot record
 * the listing it is handed.
 */
export function listingHandoffUnderWay(state: string | null | undefined): boolean {
  return (
    state === "generating" || state === "loading" || state === "running" || state === "filled" || state === "listed"
  );
}

/** How far the queue has got, for the tab title (#3245): finished runs of all runs. */
export function listingQueueProgress(runs: readonly ListingRun[]): { done: number; total: number } {
  return {
    done: runs.filter((r) => r.status === "done" || r.status === "failed" || r.status === "skipped").length,
    total: runs.length,
  };
}
