// Keeping a long run of the page's own going while its tab is in the background (#3101).
//
// A bulk *Check Colnect market* run lives in the Listing screen's memory: its queue, the timer that
// paces it and the node the Assistant answers on. Chrome **freezes** a hidden tab (Energy Saver's
// freezing of a busy background tab, and the freezing policies behind it) — no timers, no promise
// callbacks, no answers from the Assistant until the collector comes back — and Memory Saver
// **discards** an inactive one, which reloads it on return with the run gone. Two of Chrome's own
// signals keep a page out of both, and a run that is going gives both:
//
//   • a page **holding a Web Lock** is never frozen (Chromium's `CannotFreezeReason::kHoldingWebLock`);
//   • a page whose **title changes while it is hidden** is not discarded by Memory Saver
//     (`CannotDiscardReason::kBackgroundActivity`) — and the title is where the collector, on another
//     tab, sees the run's progress anyway.
//
// Neither changes what the run does or how fast; both end with the run.

/** The part of the Web Locks API this uses — `navigator.locks` where the browser has it. */
export interface LockRequester {
  request(name: string, callback: (lock: unknown) => Promise<void>): Promise<unknown>;
}

/**
 * Hold a Web Lock named `name` until the returned function is called. Without the API (an older
 * browser, a page not served over HTTPS) nothing is held and the release does nothing: the run goes on
 * as before, only without the protection.
 */
export function holdWebLock(locks: LockRequester | undefined, name: string): () => void {
  if (!locks) return () => {};
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    // Granted at once — the name is the run's own — and held until `release`; a refusal only means no
    // protection.
    void locks.request(name, () => held).catch(() => {});
  } catch {
    return () => {};
  }
  return () => release();
}

/** A lock name of the run's own, so two tabs' runs each hold one rather than one waiting for the other. */
export function backgroundRunLockName(kind: string): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  return `stamporama-${kind}-${id}`;
}

/** The tab's title while a run goes: its progress first, where a narrow tab still shows it. */
export function runProgressTitle(title: string, what: string, done: number, total: number): string {
  return `(${done}/${total}) ${what} · ${title}`;
}
