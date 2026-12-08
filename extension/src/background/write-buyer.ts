import { findOrdersModuleForUrl } from "../platform/modules"; // also registers the shipped modules
import { describeBuyerMessageFailure, type BuyerMessageTask } from "../core/buyer-message-handoff";
import type {
  MessageFillRequest,
  MessageFillResponse,
  MessageLinkRequest,
  MessageLinkResponse,
  WriteBuyerResponse,
} from "../core/messages";
import { waitForLoad, watchNextLoad } from "./tab-loads";

// **Writing to the buyer, started from *Ask the buyer*** (#2919) — the run behind **Write on Colnect**.
//
// Open the marketplace's own private-message form to the buyer beside the Stamporama tab, wait for
// it, and have the content script there write the message into it (`PlatformOrders.message.fill`) —
// and stop. The tab is left open and in front: the collector reads the message and presses the
// marketplace's own *Submit*. Nothing here or in the content script sends it (the owner, 2026-12-09).
//
// The form is reached one of two ways. Where the instance knows the buyer's marketplace id (#2918) it
// hands over the compose address itself, and that is opened directly. Otherwise the transaction page
// is opened, its own "message the buyer" link read, and the same tab taken there — one page more, and
// nothing about the address guessed.

/** How many times a page is asked again after it reloaded under us — Colnect's anti-bot page reloads
 *  itself into the real one (#419). */
const ATTEMPTS = 4;

/** Sales being written about right now: a second press while the first tab is loading would open a
 *  second form. */
const inFlight = new Set<string>();

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Run one message handoff and say how it went. Never throws. */
export async function runWriteBuyer(
  task: BuyerMessageTask,
  sender: chrome.tabs.Tab | undefined
): Promise<WriteBuyerResponse> {
  const failed = (what: string): WriteBuyerResponse => ({
    ok: false,
    error: describeBuyerMessageFailure(what),
  });

  // The transaction link is editable by hand: it must be an order page of a marketplace the Assistant
  // writes messages on, and a compose address handed over must be that marketplace's own.
  const module = findOrdersModuleForUrl(task.orderUrl);
  const writer = module?.orders.message;
  if (!module || !writer) {
    return failed("This sale's transaction link is not a marketplace order page the Assistant can write to the buyer from");
  }
  if (task.composeUrl && !writer.isComposeUrl(task.composeUrl)) {
    return failed(`The message address is not ${module.name}'s own message form`);
  }
  if (inFlight.has(task.saleId)) {
    return { ok: false, error: "A message to this buyer is already being opened. Wait for that tab." };
  }
  inFlight.add(task.saleId);
  try {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.create({
        url: task.composeUrl ?? task.orderUrl,
        active: true,
        openerTabId: sender?.id,
        windowId: sender?.windowId,
        index: sender?.index === undefined ? undefined : sender.index + 1,
      });
    } catch (e) {
      return failed(`Could not open ${module.name} (${message(e)})`);
    }
    if (tab.id === undefined) return failed(`Could not open ${module.name}`);
    const tabId = tab.id;

    try {
      await waitForLoad(tabId, {
        closed: "The tab was closed",
        timeout: `The ${module.name} page did not finish loading`,
      });
    } catch (e) {
      return failed(message(e));
    }

    if (!task.composeUrl) {
      // The buyer's id is not known here yet: take the transaction page's own link.
      const link = await askThroughReloads<MessageLinkResponse>(tabId, {
        type: "message-link",
      } satisfies MessageLinkRequest);
      if (!link.ok) return failed(link.error);
      if (!writer.isComposeUrl(link.url)) {
        return failed(`The transaction page's message link is not ${module.name}'s own message form`);
      }
      try {
        await chrome.tabs.update(tabId, { url: link.url });
        await waitForLoad(tabId, {
          closed: "The tab was closed",
          timeout: `${module.name}'s message form did not finish loading`,
        });
      } catch (e) {
        return failed(message(e));
      }
    }

    const res = await askThroughReloads<MessageFillResponse>(tabId, {
      type: "message-fill",
      body: task.body,
    } satisfies MessageFillRequest);
    return res.ok ? { ok: true, moduleName: module.name } : failed(res.error);
  } catch (e) {
    return failed(message(e));
  } finally {
    inFlight.delete(task.saleId);
  }
}

type Answer = { ok: true } | { ok: false; error: string; retry?: boolean };

/** Ask the content script in `tabId`, following the page through a reload it performs under us (#419),
 *  as the rating fill does: a page that is not the expected one yet is a wait, bounded twice over. */
async function askThroughReloads<R extends Answer | MessageLinkResponse>(
  tabId: number,
  request: MessageLinkRequest | MessageFillRequest
): Promise<R> {
  let last = { ok: false, error: "The page never loaded" } as R;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const reload = watchNextLoad(tabId);
    last = await askOnce<R>(tabId, request);
    if (last.ok || !("retry" in last && last.retry)) {
      reload.cancel();
      return last;
    }
    if (!(await reload.settled)) return last;
  }
  return last;
}

async function askOnce<R>(tabId: number, request: MessageLinkRequest | MessageFillRequest): Promise<R> {
  try {
    // A freshly opened tab normally runs the declared content script on its own; injecting covers an
    // Assistant reloaded since, and the script guards itself against running twice.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    const res = (await chrome.tabs.sendMessage(tabId, request)) as R | undefined;
    return res ?? ({ ok: false, error: "The page did not answer", retry: true } as R);
  } catch (e) {
    return { ok: false, error: message(e), retry: true } as R;
  }
}
