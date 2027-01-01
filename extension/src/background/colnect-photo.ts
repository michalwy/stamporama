import type { ColnectPhotoFetchRequest, ColnectPhotoFetchResponse, ColnectPhotoResponse } from "../core/messages";
import { colnectTab } from "./colnect-tab";
import { withTimeLimit } from "./time-limit";

// **Reading one stamp's Colnect picture** (#3788) — the market read's route (#2454) for a single page:
// the worker finds a Colnect tab, the content script there fetches the stamp's page and reads the
// picture's address off it. Nothing is written anywhere.

/** The least time between two stamps' pages. The page asks one at a time and only where the pointer
 *  rests, so this only holds back a hand faster than that — or two Stamporama tabs at once. */
export const COLNECT_PHOTO_INTERVAL_MS = 1_500;

/** How long the Colnect tab may take to answer: its own fetch is bounded (15 s), this covers a tab that
 *  has stopped answering (#2786). */
export const COLNECT_PHOTO_TIMEOUT_MS = 20_000;

/** The read before this one, whichever page asked for it: reads never overlap. */
let previous: Promise<unknown> = Promise.resolve();
let lastReadAt = -Infinity;

/** Read one stamp's picture address, after any read already under way. Never throws. */
export function runColnectPhoto(colnectId: string): Promise<ColnectPhotoResponse> {
  const read = previous.then(() => readPhoto(colnectId));
  previous = read;
  return read;
}

async function readPhoto(colnectId: string): Promise<ColnectPhotoResponse> {
  try {
    const wait = lastReadAt + COLNECT_PHOTO_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const tabId = await colnectTab();
    if (tabId === null) {
      return { ok: false, error: "The Assistant could not open a Colnect page in this browser." };
    }
    const res = (await withTimeLimit(
      chrome.tabs.sendMessage(tabId, { type: "colnect-photo-fetch", colnectId } satisfies ColnectPhotoFetchRequest),
      COLNECT_PHOTO_TIMEOUT_MS,
      "The Colnect page did not answer. Reload or close your open Colnect tabs, then try again."
    )) as ColnectPhotoFetchResponse | undefined;
    return res ?? { ok: false, error: "The Colnect page did not answer." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    lastReadAt = Date.now();
  }
}
