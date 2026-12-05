import { findOrdersModuleForUrl } from "../platform/modules"; // also registers the shipped modules
import { describeRatingFailure, type RatingTask } from "../core/rating-handoff";
import type { RateBuyerResponse, RatingFillRequest, RatingFillResponse } from "../core/messages";
import { waitForLoad, watchNextLoad } from "./tab-loads";

// **Rating the buyer, started from the sale** (#2792) — the run behind **Rate buyer on Colnect**.
//
// Open the sale's transaction page beside the Stamporama tab, wait for it, and have the content
// script there fill the marketplace's own rating form (`PlatformOrders.rating.fill`, #2788) — and
// stop. The tab is left open and in front: the collector reviews the form, edits it if they want and
// presses the marketplace's own button. Nothing here or in the content script submits, clicks or
// posts the rating (the owner, 2026-12-04, #2788). Once the page states the rating as given, the
// content script's own reading of the order (#2788) reports it and the instance records it.

/** How many times the form is looked for again after the page reloaded under it — Colnect's
 *  anti-bot page reloads itself into the real one (#419), and may serve a second one. */
const FILL_ATTEMPTS = 4;

/** Sales being rated right now. A second press while the first tab is still loading would open a
 *  second tab for the same form. */
const inFlight = new Set<string>();

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Run one rating handoff and say how it went. Never throws. */
export async function runRateBuyer(
  task: RatingTask,
  sender: chrome.tabs.Tab | undefined
): Promise<RateBuyerResponse> {
  const failed = (what: string): RateBuyerResponse => ({ ok: false, error: describeRatingFailure(what) });

  // The address is the sale's own transaction link, which the collector can edit by hand: it must be
  // an order page of a marketplace whose ratings the Assistant knows, or there is no form to fill.
  const module = findOrdersModuleForUrl(task.orderUrl);
  if (!module?.orders.rating) {
    return failed("This sale's transaction link is not a marketplace order page the Assistant can rate from");
  }
  if (inFlight.has(task.saleId)) {
    return { ok: false, error: "This buyer's rating is already being opened. Wait for that tab." };
  }
  inFlight.add(task.saleId);
  try {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.create({
        url: task.orderUrl,
        active: true,
        openerTabId: sender?.id,
        windowId: sender?.windowId,
        index: sender?.index === undefined ? undefined : sender.index + 1,
      });
    } catch (e) {
      return failed(`Could not open the transaction on ${module.name} (${message(e)})`);
    }
    if (tab.id === undefined) return failed(`Could not open the transaction on ${module.name}`);

    try {
      await waitForLoad(tab.id, {
        closed: "The transaction tab was closed",
        timeout: "The transaction page did not finish loading",
      });
    } catch (e) {
      return failed(message(e));
    }

    const res = await fillThroughReloads(tab.id, task);
    return res.ok ? { ok: true, moduleName: module.name } : failed(res.error);
  } catch (e) {
    return failed(message(e));
  } finally {
    inFlight.delete(task.saleId);
  }
}

/** Fill the form in `tabId`, following the page through a reload it performs under us (#419), as the
 *  listing fill does: a page that is not the form yet is a wait, bounded twice over. */
async function fillThroughReloads(tabId: number, task: RatingTask): Promise<RatingFillResponse> {
  let last: RatingFillResponse = { ok: false, error: "The transaction page never loaded" };
  for (let attempt = 1; attempt <= FILL_ATTEMPTS; attempt += 1) {
    const reload = watchNextLoad(tabId);
    last = await fillOnce(tabId, task);
    if (last.ok || !last.retry) {
      reload.cancel();
      return last;
    }
    if (!(await reload.settled)) return last;
  }
  return last;
}

async function fillOnce(tabId: number, task: RatingTask): Promise<RatingFillResponse> {
  try {
    // A freshly opened tab normally runs the declared content script on its own; injecting covers an
    // Assistant reloaded since, and the script guards itself against running twice.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    const res = (await chrome.tabs.sendMessage(tabId, {
      type: "rating-fill",
      draft: { rating: task.rating, comment: task.comment },
    } satisfies RatingFillRequest)) as RatingFillResponse | undefined;
    return res ?? { ok: false, error: "The transaction page did not answer", retry: true };
  } catch (e) {
    return { ok: false, error: message(e), retry: true };
  }
}
