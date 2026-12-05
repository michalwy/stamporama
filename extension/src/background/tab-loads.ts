// Waiting for a tab the Assistant opened to load (#409), and for a page that is not what it was
// asked for yet to reload into it (#419). Shared by the listing fill and the buyer-rating fill
// (#2792): both open a marketplace page beside Stamporama and fill a form on it.

/** How long to wait for the page to load before giving up. Generous — a marketplace form is a
 *  heavy page and the collector may be signing in — but finite, so a tab that never settles reports
 *  a timeout instead of leaving the offer card spinning for ever. */
const LOAD_TIMEOUT_MS = 90_000;

/** How long to wait for a page that is **not the form yet** to turn into it (#419) — an anti-bot
 *  interstitial reloads itself after a moment, and a sign-in page never does. Short, because this is
 *  a wait the collector is watching, and the error the page already has is the honest answer once it
 *  runs out. */
const RELOAD_TIMEOUT_MS = 20_000;

/** Resolve once the tab has finished loading a document. Rejects when the collector closes it, and
 *  when nothing has settled inside {@link LOAD_TIMEOUT_MS} — both being answers the page can state,
 *  unlike a promise that never resolves. */
export function waitForLoad(tabId: number, say: { closed: string; timeout: string }): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const done = (fn: () => void) => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      fn();
    };
    const onUpdated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (id === tabId && change.status === "complete") done(resolve);
    };
    const onRemoved = (id: number) => {
      if (id === tabId) done(() => reject(new Error(say.closed)));
    };
    const timer = setTimeout(
      () => done(() => reject(new Error(say.timeout))),
      LOAD_TIMEOUT_MS
    );
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    // The tab may already have settled between `create` and this listener going on.
    void chrome.tabs.get(tabId).then(
      (t) => {
        if (t.status === "complete") done(resolve);
      },
      () => done(() => reject(new Error(say.closed)))
    );
  });
}

/**
 * Watch for the tab finishing a **further** document load: `settled` resolves `true` when one lands,
 * and `false` when nothing does inside {@link RELOAD_TIMEOUT_MS} or the collector closes the tab
 * (#419).
 *
 * Deliberately without {@link waitForLoad}'s "it may already be complete" shortcut: the page this is
 * armed on is *already* complete and is exactly the one being waited out, so reading its state would
 * answer instantly and turn the retry into a spin. Deliberately not a rejection either — a page that
 * stays put is the normal outcome here, and the caller has the page's own error to report.
 *
 * `cancel()` is what a run that no longer needs it calls, so a listing that filled first time leaves
 * no listener and no timer behind in a worker that goes on serving other work.
 */
export function watchNextLoad(tabId: number): { settled: Promise<boolean>; cancel: () => void } {
  let finish: (value: boolean) => void = () => {};
  const settled = new Promise<boolean>((resolve) => {
    finish = (value: boolean) => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      resolve(value);
    };
    const onUpdated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (id === tabId && change.status === "complete") finish(true);
    };
    const onRemoved = (id: number) => {
      if (id === tabId) finish(false);
    };
    const timer = setTimeout(() => finish(false), RELOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
  return { settled, cancel: () => finish(false) };
}
