import { reportBrowserErrors } from "@/app/browser-errors";
import { keepWhatIsThere } from "@/app/keep-what-is-there";
import { leaveStalePage, loadedUnlessStale } from "@/app/stale-page";

/** webpack's own object, there in every module it bundles; `e` loads a part of the script. */
declare const __webpack_require__: { e: (chunkId: string | number) => Promise<unknown> };

// Every `import()` of the app, wherever it stands, goes through this one function (#3458). Next.js
// wraps its neighbour `u` the same way (`next/dist/client/app-webpack.js`).
const loadChunk = __webpack_require__.e;
__webpack_require__.e = (chunkId) => loadedUnlessStale(loadChunk(chunkId));

// Every action and every refresh of a page goes through the browser's own `fetch` (#3666).
window.fetch = keepWhatIsThere(window.fetch.bind(window));

// Before the page is drawn, so that an error of its first drawing is met too (#3674).
reportBrowserErrors();

/** Next.js calls this at the start of every navigation, before the router acts on it. On a page left
 * open across an update the navigation loads the new version (#3458). */
export function onRouterTransitionStart(url: string, type: "push" | "replace" | "traverse"): void {
  leaveStalePage(url, type);
}
