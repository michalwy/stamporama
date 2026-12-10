// Whether a click on a link leaves the screen for another screen of the app (#2952) — what a screen
// holding an unsaved draft asks about before it lets the click through. Pure, so the cases are
// tested here rather than found by losing a draft.

export interface ClickedLink {
  /** The link's resolved address (`HTMLAnchorElement.href`). */
  href: string;
  /** Its `target`, empty when it has none. */
  target: string;
  /** Whether it downloads rather than navigates. */
  download: boolean;
}

export interface LinkClick {
  /** `MouseEvent.button`: 0 is the main button. */
  button: number;
  /** Whether Ctrl, Cmd, Shift or Alt was held — a click that opens the link somewhere else. */
  modified: boolean;
}

/**
 * Where a click on a link would take this window, as an in-app path with its query and fragment —
 * or null when the click does not take the screen away: it opens a new tab or window, downloads,
 * goes to another site (the browser's own unload question covers that), or stays on the page it is
 * on (a tab or a row of the same screen, a fragment).
 */
export function inAppLeave(here: string, link: ClickedLink, click: LinkClick): string | null {
  if (click.button !== 0 || click.modified) return null;
  if (link.download || (link.target !== "" && link.target !== "_self")) return null;
  let from: URL;
  let to: URL;
  try {
    from = new URL(here);
    to = new URL(link.href, here);
  } catch {
    return null;
  }
  if (to.origin !== from.origin) return null;
  if (to.pathname === from.pathname) return null;
  return `${to.pathname}${to.search}${to.hash}`;
}
