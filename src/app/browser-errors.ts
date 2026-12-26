/**
 * What the browser of somebody signed in says about an error that nobody caught (#3674; ADR-0102). It goes to
 * this installation's own address, and only where the page carries the marker (`browser-error-marker.tsx`).
 *
 * **The error's message stays here**: it may hold what the page holds. An error with no place in the app's own
 * script is somebody else's, a browser extension's most often, and is left out.
 *
 * Plain functions and no React, so a unit test can run them.
 */

export const BROWSER_ERRORS_MARKER = "stamporama-browser-errors";
export const BROWSER_ERRORS_ADDRESS = "/api/browser-errors";

/** What is sent. `browser-error-rules.ts` reads it, and knows no other field. */
export interface BrowserErrorReport {
  readonly type: string;
  readonly code: string | null;
  /** Nearest first: file of the script, line and column. */
  readonly places: readonly string[];
  /** The address that was open. The server makes its pattern of it and forgets it. */
  readonly path: string;
}

export const PLACES_SENT = 10;
/** One broken page must not send without end. */
const REPORTS_A_PAGE = 5;

/** The browser did not reach the server, or gave a request up: nothing is wrong with the app. */
const NO_ANSWER = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|network error)$/;

/** The calls of a stack. Chrome begins one with the message, which can hold a line that looks like a call. */
function callsOf(stack: string, message: string): string {
  const at = message === "" ? -1 : stack.indexOf(message);
  if (at >= 0) return stack.slice(at + message.length);
  // Firefox and Safari write calls only. In Chrome's form the message was changed since, and nothing is certain.
  return message !== "" && /^\s+at /m.test(stack) ? "" : stack;
}

const PLACE = /(?:^|[\s(@])(https?:\/\/[^/\s]+)\/_next\/(static\/[\w.~%/-]+\.js)(?:\?[^\s:)]*)?:(\d+):(\d+)\)?$/;

export function browserErrorReport(thrown: unknown, page: { readonly origin: string; readonly pathname: string }): BrowserErrorReport | null {
  if (!(thrown instanceof Error) || typeof thrown.stack !== "string") return null;
  // The server said this one itself: the browser got only its number.
  if ("digest" in thrown) return null;
  const message = String(thrown.message);
  if (thrown.name === "AbortError" || NO_ANSWER.test(message)) return null;
  const places = callsOf(thrown.stack, message)
    .split("\n")
    .flatMap((line) => {
      const [, origin, file, row, column] = PLACE.exec(line.trimEnd()) ?? [];
      return origin === page.origin ? [`${file.replaceAll("%5B", "[").replaceAll("%5D", "]")}:${row}:${column}`] : [];
    })
    .slice(0, PLACES_SENT);
  if (places.length === 0) return null;
  // React says which of its errors it is by a number, and puts the page's own words behind it.
  const react = /^Minified React error #(\d+)/.exec(message)?.[1];
  return { type: thrown.name, code: react ? `react-${react}` : null, places, path: page.pathname };
}

/** From here on what nobody caught in this page is reported, once each. Called once, before the app starts. */
export function reportBrowserErrors(): void {
  const marked = () => document.querySelector(`meta[name="${BROWSER_ERRORS_MARKER}"]`) !== null;
  // Remembered, because an error of the whole page takes the marker away with everything else.
  let on = marked();
  const sent = new Set<string>();
  const met = (thrown: unknown) => {
    on ||= marked();
    if (!on || sent.size >= REPORTS_A_PAGE) return;
    const report = browserErrorReport(thrown, window.location);
    const body = report && JSON.stringify(report);
    if (!body || sent.has(body)) return;
    sent.add(body);
    // Kept alive: an error may come as the page is left. If it is lost, it is lost.
    fetch(BROWSER_ERRORS_ADDRESS, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
  };
  window.addEventListener("error", ({ error }) => met(error));
  window.addEventListener("unhandledrejection", ({ reason }) => met(reason));
}
