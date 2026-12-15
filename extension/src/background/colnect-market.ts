import {
  lotCandidates,
  MARKET_MAX_LOT_PAGES,
  type MarketItemRead,
  type MarketLotRead,
  type MarketRead,
  type MarketTask,
} from "../core/colnect-market-handoff";
import type {
  ColnectMarketFetchRequest,
  ColnectMarketFetchResponse,
  ColnectMarketResponse,
  ColnectSaleFetchRequest,
  ColnectSaleFetchResponse,
} from "../core/messages";
import { colnectMarketPauseMs } from "../platform/colnect/market";
import { colnectTab } from "./colnect-tab";
import { TimeLimitError, withTimeLimit } from "./time-limit";

// **Reading Colnect's market for an offer** (#2454) — one item after another, from one Colnect tab.
//
// The worker finds the tab and walks the items; the content script there fetches and reads each
// item's pages, because Colnect answers only the collector's own browser session (#419) and a service
// worker has no DOM to read a page with. Nothing is written anywhere: the read goes back to the page,
// which records it.

/** Offers being read right now. A second press while the first is under way would read the same
 *  pages twice for nothing. */
const inFlight = new Set<string>();

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** How long one item's read may take in the Colnect tab (#2786). A read is 2–4 s a page (#3247) and ten
 *  pages at most, each fetch bounded on its own (`COLNECT_MARKET_FETCH_TIMEOUT_MS`); a tab that has
 *  not answered by then is not going to, and waiting on it held the offer's card on *Reading Colnect…*
 *  and this run's in-flight guard with it. Mirrored by the page's own wait. */
export const COLNECT_MARKET_ITEM_TIMEOUT_MS = 60_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long the lot pages of one read may take together (#3087). Past it the rest are counted as not
 *  checked rather than holding the read: the page's own wait allows for this and no more. */
export const COLNECT_LOT_PAGES_TIMEOUT_MS = 120_000;

/** One lot page's own limit — a fetch is bounded already; this covers a tab that stopped answering. */
const LOT_PAGE_TIMEOUT_MS = 30_000;

/** How the run waits between two requests — a test's own clock in its place. */
export interface ColnectMarketRunOptions {
  wait?: (ms: number) => Promise<unknown>;
}

/**
 * Read every item of the task. Never throws: every branch is an answer the page can show.
 *
 * **Every request of the read is paced alike** (#3247): `colnectMarketPauseMs()` (2–4 s) before each
 * stamp after the first and before each lot page — the content script keeps the same pause between a
 * stamp's own pages. **Colnect's Human Challenge (or a `429`) on any page ends the read at once** with
 * the content script's words: the page stops the run there and keeps the offers not read (#3101).
 */
export async function runColnectMarket(task: MarketTask, options: ColnectMarketRunOptions = {}): Promise<ColnectMarketResponse> {
  const wait = options.wait ?? pause;
  if (inFlight.has(task.offerId)) {
    return { ok: false, error: "Colnect's market is already being read for this offer. Wait for that to finish." };
  }
  inFlight.add(task.offerId);
  try {
    const tabId = await colnectTab();
    if (tabId === null) {
      return { ok: false, error: "The Assistant could not open a Colnect page in this browser to read the market from." };
    }

    const items: MarketItemRead[] = [];
    let signedInAs: string | null = null;
    for (const [i, item] of task.items.entries()) {
      if (i > 0) await wait(colnectMarketPauseMs());
      let res: ColnectMarketFetchResponse;
      try {
        res = (await withTimeLimit(
          chrome.tabs.sendMessage(tabId, {
            type: "colnect-market-fetch",
            colnectId: item.colnectId,
          } satisfies ColnectMarketFetchRequest),
          COLNECT_MARKET_ITEM_TIMEOUT_MS,
          `The Colnect page did not answer while reading ${item.label}.`
        )) as ColnectMarketFetchResponse;
      } catch (e) {
        if (e instanceof TimeLimitError) {
          return {
            ok: false,
            error: `${e.message} Reload or close your open Colnect tabs, then try again.`,
          };
        }
        return { ok: false, error: `The Assistant lost touch with the Colnect page while reading ${item.label} (${message(e)}).` };
      }
      if (res && !res.ok && res.challenged) return { ok: false, error: res.error };
      if (!res?.ok) {
        return { ok: false, error: `Colnect's market for ${item.label} could not be read: ${res?.error ?? "the Colnect page did not answer"}.` };
      }
      signedInAs ??= res.signedInAs;
      items.push(res.item);
    }

    // The lots that could be the offer (#3087), each read once off its own page. A lot page that
    // cannot be read is one lot not checked, never the end of the read: the singles stand on their own —
    // save Colnect's challenge (#3247), which ends it.
    let lots: MarketLotRead[] | undefined;
    let lotsUnchecked = 0;
    if (task.wholeOffer) {
      lots = [];
      const candidates = lotCandidates(items, task.wholeOffer);
      const deadline = Date.now() + COLNECT_LOT_PAGES_TIMEOUT_MS;
      for (const [i, lot] of candidates.entries()) {
        if (i >= MARKET_MAX_LOT_PAGES || Date.now() >= deadline) {
          lotsUnchecked = candidates.length - i;
          break;
        }
        await wait(colnectMarketPauseMs());
        if (Date.now() >= deadline) {
          lotsUnchecked = candidates.length - i;
          break;
        }
        let res: ColnectSaleFetchResponse | undefined;
        try {
          res = (await withTimeLimit(
            chrome.tabs.sendMessage(tabId, { type: "colnect-sale-fetch", saleCode: lot.saleCode! } satisfies ColnectSaleFetchRequest),
            LOT_PAGE_TIMEOUT_MS,
            "The Colnect page did not answer while reading a lot."
          )) as ColnectSaleFetchResponse;
        } catch {
          res = undefined;
        }
        // Colnect has challenged the browser: one more lot page would be one more suspicious request.
        if (res && !res.ok && res.challenged) return { ok: false, error: res.error };
        if (!res?.ok) {
          lotsUnchecked += 1;
          continue;
        }
        lots.push({
          saleCode: lot.saleCode,
          amount: lot.amount,
          currency: lot.currency,
          originalPrice: lot.originalPrice,
          seller: lot.seller,
          note: lot.note,
          items: res.items,
        });
      }
    }

    // The lots each item's list held went into picking the pages to read; the page needs none of them.
    const read: MarketRead = {
      signedInAs,
      items: items.map((item) => {
        const sent = { ...item };
        delete sent.lotListings;
        return sent;
      }),
      ...(lots ? { lots, lotsUnchecked } : {}),
    };
    return { ok: true, read };
  } catch (e) {
    return { ok: false, error: `Colnect's market was not read (${message(e)}).` };
  } finally {
    inFlight.delete(task.offerId);
  }
}
