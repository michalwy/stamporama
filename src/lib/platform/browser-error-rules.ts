import { reportWord, type ErrorFacts } from "./error-text";
import { PAGE_ROUTES } from "./generated-page-routes";

// What the server takes of an error that somebody's browser sends (#3674; ADR-0102): known fields only, each held
// to a form, and the address that was open only as the pattern of one of our own pages.

/** Far more than a report needs. */
export const MAX_BROWSER_ERROR_BYTES = 8 * 1024;
export const BROWSER_ERRORS_PER_ACCOUNT = 20;
export const BROWSER_ERRORS_WINDOW_MS = 60 * 60 * 1000;

const PLACES_TAKEN = 10;
/** A file of our own build, as the browser names it. */
const PLACE = /^static\/[\w.~%[\]/-]{1,200}\.js:\d{1,7}:\d{1,7}$/;

export interface BrowserError {
  readonly facts: ErrorFacts;
  readonly route: string | undefined;
}

/** Null when it is not a report. */
export function parseBrowserError(body: unknown): BrowserError | null {
  if (typeof body !== "object" || body === null) return null;
  const { type, code, places, path } = body as Record<string, unknown>;
  if (typeof type !== "string" || !Array.isArray(places)) return null;
  const taken = places.filter((place): place is string => typeof place === "string" && PLACE.test(place)).slice(0, PLACES_TAKEN);
  if (taken.length === 0) return null;
  return {
    facts: {
      type: reportWord(type),
      code: typeof code === "string" ? reportWord(code) : null,
      message: null,
      places: taken.map((at) => ({ at, ours: true })),
    },
    route: typeof path === "string" ? pageRouteOf(path) : undefined,
  };
}

/** The pattern of the page at an address. A part written out goes before a place for a value, as in Next.js. */
export function pageRouteOf(path: string, routes: readonly string[] = PAGE_ROUTES): string | undefined {
  const parts = path.split("/");
  const isValue = (part: string) => part.startsWith("[");
  return routes
    .map((route) => ({ route, pattern: route.split("/") }))
    .filter(({ pattern }) => pattern.length === parts.length && pattern.every((part, i) => part === parts[i] || (isValue(part) && parts[i] !== "")))
    .sort((a, b) => {
      const at = a.pattern.findIndex((part, i) => isValue(part) !== isValue(b.pattern[i]));
      return at < 0 ? 0 : Number(isValue(a.pattern[at])) - Number(isValue(b.pattern[at]));
    })[0]?.route;
}
