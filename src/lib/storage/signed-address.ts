// How long the browser may keep a picture it opened straight from a bucket, and for how long the address
// it opened it by is the same (#3582, ADR-0011 §13). Shared by the remote bindings.

/** Addresses are signed as of the beginning of a window this long, so within it they are the same. */
export const WINDOW_SECONDS = 4 * 60 * 60;

/** The longest either protocol lets a signed address work. */
const PROTOCOL_MAX_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_TTL_SECONDS = 300;

/** What an object says of itself: the browser may keep it, and no cache that others share. A file never
 * changes under its key, and past a day no address asks for it any more. */
export const CACHE_CONTROL = "private, max-age=86400";

/** The least time an address works, from what the operator set. */
export function leastSeconds(setting: string | undefined): number {
  const seconds = Math.floor(Number(setting?.trim()));
  return seconds > 0 ? Math.min(seconds, PROTOCOL_MAX_SECONDS - WINDOW_SECONDS) : DEFAULT_TTL_SECONDS;
}

/** The moment an address is signed for, and how long it works from then. Every copy of the app comes to
 * the same answer, and one handed out as the window ends still works for `least`. */
export function signedPeriod(least: number): { from: Date; seconds: number } {
  const now = Math.floor(Date.now() / 1000);
  return { from: new Date((now - (now % WINDOW_SECONDS)) * 1000), seconds: WINDOW_SECONDS + least };
}
