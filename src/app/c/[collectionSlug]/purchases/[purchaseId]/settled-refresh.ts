import type { IntakeWriteScope } from "./lot-copies-keys";

// Tiles are identified one after another: a window closes on a saved tile and the next one is opened a
// moment later. What the save changed on the page **behind** the window — the order's figures, its lots,
// the notification centre — used to be read again at that very moment, over ten reads sharing the
// server with the next tile's picture, which waited among them (#3758). So those reads wait here until
// the collector has stopped going from tile to tile, and several saves are read again once.
//
// No React and no query client in this file: `use-settled-refresh.ts` binds it to the screen.

/** How long after the last window closed the page is read again. Longer than it takes to move to the
 *  next tile and click it; short enough that figures looked at after the last one have moved. */
export const SETTLE_MS = 1_500;

/** What is to be read again besides the order's own page. */
export interface PostponedRefresh {
  /** The copies the outcomes made or changed; `"all"` when one could not say which, null when none
   *  touched a copy (a discard, a note). */
  copies: IntakeWriteScope | "all" | null;
}

const union = (a?: readonly string[], b?: readonly string[]) => [...new Set([...(a ?? []), ...(b ?? [])])];

/** Two postponed refreshes as the one that covers both. */
export function mergePostponed(a: PostponedRefresh | null, b: PostponedRefresh): PostponedRefresh {
  if (!a || a.copies === null) return b;
  if (b.copies === null) return a;
  if (a.copies === "all" || b.copies === "all") return { copies: "all" };
  return {
    copies: {
      lotIds: union(a.copies.lotIds, b.copies.lotIds),
      itemIds: union(a.copies.itemIds, b.copies.itemIds),
      stampIds: union(a.copies.stampIds, b.copies.stampIds),
      orderChanged: true,
    },
  };
}

export interface SettledRefresh {
  /** What reads the page again; the screen gives its latest on every render. */
  onSettled: (run: (refresh: PostponedRefresh) => void) => void;
  /** Ask for a refresh once things have settled. */
  request: (refresh: PostponedRefresh) => void;
  /** Whether a window of the identification is open. Nothing is read again while one is. */
  setBusy: (busy: boolean) => void;
  /** Give up waiting: what is still to be read again, or null. */
  take: () => PostponedRefresh | null;
}

export function createSettledRefresh(delayMs: number = SETTLE_MS): SettledRefresh {
  let run: (refresh: PostponedRefresh) => void = () => {};
  let pending: PostponedRefresh | null = null;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const take = () => {
    clearTimeout(timer);
    const taken = pending;
    pending = null;
    return taken;
  };
  const arm = () => {
    clearTimeout(timer);
    if (busy || !pending) return;
    timer = setTimeout(() => {
      const due = take();
      if (due) run(due);
    }, delayMs);
  };
  return {
    onSettled: (next) => {
      run = next;
    },
    request: (refresh) => {
      pending = mergePostponed(pending, refresh);
      arm();
    },
    setBusy: (next) => {
      busy = next;
      arm();
    },
    take,
  };
}
