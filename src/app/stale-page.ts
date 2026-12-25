import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * A page left open across an update (#3458, ADR-0094 decision 14).
 *
 * A page belongs to the build that served it. After an update its buttons call actions the new build
 * does not know, and load files it does not have, because every build names both anew. Those failures
 * are told apart here from every other one, once for the whole app, and `UpdateNotice` says what to do
 * about them.
 *
 * Plain functions and no React, so `call-server.ts`, the notice and the router's hook share one state
 * and a unit test can run it.
 */

let stale = false;
const listeners = new Set<() => void>();

/** Whether this page has found out that the server runs another build. Never goes back: the page is as
 * old as it is until it is loaded again. */
export function isPageStale(): boolean {
  return stale;
}

export function subscribeToStalePage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function markPageStale(): void {
  if (stale) return;
  stale = true;
  for (const listener of listeners) listener();
}

/** What came of a call this page made to its own build: marks the page and **never settles** when it
 * failed because the server runs another build.
 *
 * Neither ending would do. Rejecting takes the screen down with it (an error inside a transition goes
 * to the nearest error boundary, and what was typed goes with the form), and resolving would hand
 * every caller an answer it did not get. Left waiting, the form stays as it is with its button busy,
 * and the notice says what to do. Every other failure is passed on untouched. */
async function unlessStale<T>(
  outcome: Promise<T>,
  isOtherBuild: (error: unknown) => boolean | Promise<boolean>,
): Promise<T> {
  try {
    return await outcome;
  } catch (error) {
    if (!(await isOtherBuild(error))) throw error;
    markPageStale();
    return new Promise<T>(() => {});
  }
}

/** The answer of a server action, unless the server does not know the action. */
export function answerUnlessStale<T>(answer: Promise<T>): Promise<T> {
  // Next.js may rename this one, as its name says; it is used nowhere else.
  return unlessStale(answer, unstable_isUnrecognizedActionError);
}

/**
 * A part of the page's script or style that is fetched when it is first needed, unless the server no
 * longer has it. Much of the app calls its actions through `await import("@/app/actions/…")`, so on a
 * page that has not called one yet this fails before the action is even asked for.
 *
 * The browser reports a missing file and a lost connection alike, so the file is asked for once more:
 * only a server that answers *404* is another build's.
 */
export function loadedUnlessStale<T>(
  loading: Promise<T>,
  statusOf: (url: string) => Promise<number> = async (url) =>
    (await fetch(url, { method: "HEAD", cache: "no-store" })).status,
): Promise<T> {
  return unlessStale(loading, async (error) => {
    // Set by webpack on both of its errors, for a script and for a style sheet.
    const url = error instanceof Error && "request" in error ? error.request : undefined;
    if (typeof url !== "string") return false;
    return statusOf(url).then(
      (status) => status === 404,
      () => false,
    );
  });
}

/**
 * Leaves a stale page by loading the address from the server. The router cannot: an action still
 * waiting holds back every transition of the page, a navigation included. On `traverse`, the browser's
 * Back or Forward, the address has already changed when the router says so.
 */
export function leaveStalePage(
  url: string,
  type: "push" | "replace" | "traverse",
  location: Pick<Location, "assign" | "replace" | "reload"> = window.location,
): void {
  if (!stale) return;
  if (type === "traverse") location.reload();
  else if (type === "replace") location.replace(url);
  else location.assign(url);
}
