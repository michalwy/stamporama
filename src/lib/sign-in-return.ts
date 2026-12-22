// Where signing in takes the collector, and how the screen they were dropped from gets there
// (#1176).
//
// Reaching the sign-in screen used to cost a collector their place as well as their session:
// signing back in always landed on the collections list, so whatever was open — an intake sheet, an
// offer, an album page — had to be found again through the sidebar. The screen they came from
// travels to `/sign-in` as a query parameter and signing in sends them back to it.
//
// **Every rule that decides anything is here, and pure, deliberately.** The two halves that cannot
// be are a line each: `src/proxy.ts` writes the current screen onto the request, and
// `src/lib/sign-in-redirect.ts` reads it back. What is worth a test is which destinations are
// allowed at all — an unchecked destination is the standard way this feature turns into an open
// redirect — and that decision is held below rather than at any of the ninety-odd places that
// redirect to the sign-in screen.

/** The query parameter carrying the screen to come back to. */
export const RETURN_TO_PARAM = "next";

/**
 * Where signing in lands with nowhere to return to: the app's start, which opens the collection last
 * used at the desk, or the collections list when none is remembered (#2765, `src/app/page.tsx`).
 *
 * It is also the answer whenever a destination is unusable. That is a deliberate choice over
 * telling the collector their return address was rejected: they did not type it, they cannot act on
 * it, and the collections list is one click from everywhere.
 */
export const SIGN_IN_LANDING = "/";

/** The sign-in screen. With an external provider (#3479) it passes the browser on to it. */
export const SIGN_IN_PATH = "/sign-in";

// The addresses an external provider's sign-in adds (#3479, ADR-0096 decisions 4 and 5). None of them
// is a screen to come back to.

/** Begins a sign-in at the provider. */
export const SIGN_IN_START_PATH = "/sign-in/start";
/** Says why somebody the provider signed in was not let in here. */
export const SIGN_IN_REFUSED_PATH = "/sign-in/refused";
/** *Use another account*: signs out at the provider first. */
export const SIGN_IN_SWITCH_PATH = "/sign-in/switch";
/** Where signing out ends. It sends the browser nowhere by itself. */
export const SIGNED_OUT_PATH = "/signed-out";
/** The query parameter that has it add: you may still be signed in at the provider. */
export const PROVIDER_SESSION_KEPT = "provider-session-kept";

/**
 * The request header `src/proxy.ts` writes the current screen onto.
 *
 * A server component knows its `params`, not the address the browser asked for, and a server action
 * knows neither. The proxy sees every request the collector makes, so it is the one place that can
 * say where they are — and because it **sets** the header on every request it matches, a value a
 * browser sends under this name is overwritten rather than trusted.
 */
export const CURRENT_SCREEN_HEADER = "x-stamporama-screen";

/**
 * The address of the screen a request is for: its path, plus the query the collector can see.
 *
 * `_rsc` is Next's own cache-busting parameter on a client-side navigation. It is on the URL the
 * proxy sees but not on the one in the address bar, and carrying it into a return address would
 * send the collector back to a request rather than to a screen.
 */
export function screenPath(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("_rsc");
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

/**
 * Whether a value names a screen inside this app that is worth returning to.
 *
 * The refusals, of which the first two are the whole of the security question:
 *
 * - **Anything that is not a path of this app.** `https://elsewhere/`, `elsewhere.com`, and the
 *   protocol-relative `//elsewhere` — which a browser reads as another site despite its leading
 *   slash — are all refused. `\` is checked alongside `/` because browsers normalise it to one, and
 *   a value that arrived percent-encoded has already been decoded by the time it reaches here.
 * - **Anything with a control character in it** (#3479). No address of a screen has one, and browsers
 *   drop some of them before they read an address, so what was checked would not be what is opened.
 * - **The screens about signing in, up and out**, which would send the collector back to something
 *   they have just finished with.
 * - **The app's start**, because it is where signing in lands anyway; saying so twice would put a
 *   return address on the sign-in URL that changes nothing. The collections list itself is a screen
 *   like any other since #2765 — signing in no longer lands there by default.
 */
export function isReturnableScreen(value: string | null | undefined): value is string {
  if (!value) return false;
  if (!value.startsWith("/")) return false;
  if (value[1] === "/" || value[1] === "\\") return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;

  const pathname = value.split(/[?#]/, 1)[0];
  if (pathname === SIGN_IN_PATH || pathname.startsWith(`${SIGN_IN_PATH}/`)) return false;
  return pathname !== "/sign-up" && pathname !== SIGNED_OUT_PATH && pathname !== SIGN_IN_LANDING;
}

/** The sign-in screen's address, carrying `screen` as the place to come back to when it is one. */
export function signInPathFrom(screen: string | null | undefined): string {
  return withReturn(SIGN_IN_PATH, screen);
}

/** The address that begins a sign-in at an external provider (#3479), carrying `screen` likewise. */
export function signInStartPath(screen: string | null | undefined): string {
  return withReturn(SIGN_IN_START_PATH, screen);
}

/** The page a sign-in at an external provider ends on when it did not work (#3479), likewise. */
export function signInRefusedPath(screen: string | null | undefined): string {
  return withReturn(SIGN_IN_REFUSED_PATH, screen);
}

function withReturn(path: string, screen: string | null | undefined): string {
  if (!isReturnableScreen(screen)) return path;
  return `${path}?${RETURN_TO_PARAM}=${encodeURIComponent(screen)}`;
}

/** Where this sign-in should land, given the return address on its URL. */
export function landingAfterSignIn(returnTo: string | null | undefined): string {
  return isReturnableScreen(returnTo) ? returnTo : SIGN_IN_LANDING;
}
