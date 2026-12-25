import { markPageStale } from "@/app/stale-page";

/**
 * On a page left open across an update, **no button takes away what another part of the page holds**
 * (#3666, ADR-0094 decision 14): a value that is shown only once, or text typed somewhere else.
 *
 * A page answers `router.refresh()`, and an action that revalidates, by asking the server for itself
 * again. If another build answers, Next.js loads the page in full. The action has done its work by
 * then, so that answer is held back here, once for the whole app: everything stays as it is and
 * `UpdateNotice` says to reload. With nothing to lose the page loads the new version, as before.
 *
 * In doubt a text counts as not saved. The person then sees the message once more than needed.
 *
 * Plain functions and no React, so a unit test can run them.
 */

/** Put on the element that shows a value nobody can look up again. */
export const SHOWN_ONCE_ATTRIBUTE = "data-shown-once";

/** Next.js's own names (`next/dist/client/components/app-router-headers`, `next/dist/lib/constants`);
 *  the unit test compares them. */
export const NEXT_HEADERS = {
  action: "next-action",
  page: "rsc",
  prefetch: "next-router-prefetch",
  segmentPrefetch: "next-router-segment-prefetch",
  /** The build a request comes from, and the build that answers. */
  from: "x-deployment-id",
  by: "x-nextjs-deployment-id",
} as const;

type TextField = Pick<HTMLInputElement, "value" | "isConnected"> & EventTarget;

const TEXT_FIELDS =
  'textarea, input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="file"], [type="range"], [type="color"])';

function asTextField(target: EventTarget | null): TextField | null {
  return target instanceof Element && target.matches(TEXT_FIELDS) ? (target as HTMLInputElement) : null;
}

/** The form, or the dialog, that something pressed or typed in belongs to; else the field itself. */
function scopeOf(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const form = target instanceof HTMLButtonElement ? target.form : null;
  return form ?? target.closest("form") ?? target.closest('[role="dialog"]') ?? (asTextField(target) ? target : null);
}

/**
 * The texts typed on the page that are not known to be saved.
 *
 * Nothing says which text an action takes along, so it is read from what was pressed: the texts in the
 * same form or dialog go out with it. They count as saved once the page refreshes afterwards, which
 * screens do only after a success. If another action goes out first, they are typed text again.
 */
export class TypedTexts {
  /** What a field said when the person came to it. */
  private readonly before = new WeakMap<TextField, string>();
  private typed = new Set<TextField>();
  private sent = new Set<TextField>();

  entered(field: TextField): void {
    if (!this.typed.has(field) && !this.sent.has(field)) this.before.set(field, field.value);
  }

  changed(field: TextField): void {
    this.sent.delete(field);
    this.typed.add(field);
  }

  /** An action goes out from the part of the page that `isIn` describes. */
  actionSent(isIn: (field: TextField) => boolean): void {
    for (const field of this.sent) this.typed.add(field);
    this.sent = new Set([...this.typed].filter(isIn));
    for (const field of this.sent) this.typed.delete(field);
  }

  /** The page asks for itself again. */
  refreshed(): void {
    this.sent.clear();
  }

  /** A field that is gone, was emptied or says again what it said is no loss. */
  areThere(): boolean {
    for (const field of this.typed) {
      if (!field.isConnected) this.typed.delete(field);
      else if (field.value !== "" && field.value !== (this.before.get(field) ?? "")) return true;
    }
    return false;
  }
}

/** Whether this is a page asking for itself again: not for another page, and not ahead of time. */
function asksForItself(url: string, headers: Headers, pathname: string): boolean {
  return (
    headers.has(NEXT_HEADERS.page) &&
    !headers.has(NEXT_HEADERS.action) &&
    !headers.has(NEXT_HEADERS.prefetch) &&
    !headers.has(NEXT_HEADERS.segmentPrefetch) &&
    new URL(url, "http://page.invalid").pathname === pathname
  );
}

/** The browser's `fetch`, which holds back a page's own new version while something would be lost. */
export function fetchUnlessLost(
  fetch: typeof globalThis.fetch,
  page: {
    readonly pathname: () => string;
    readonly actionSent: () => void;
    readonly refreshed: () => void;
    readonly holdsSomething: () => boolean;
  },
): typeof globalThis.fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.has(NEXT_HEADERS.action)) page.actionSent();
    const url = input instanceof Request ? input.url : String(input);
    if (!asksForItself(url, headers, page.pathname())) return fetch(input, init);
    page.refreshed();
    const response = await fetch(input, init);
    const from = headers.get(NEXT_HEADERS.from);
    const by = response.headers.get(NEXT_HEADERS.by);
    // A build without a stamp names itself nowhere, and is left to Next.js.
    if (from === null || by === null || from === by || !page.holdsSomething()) return response;
    markPageStale();
    return new Promise<Response>(() => {});
  };
}

/** The same for the page the browser shows. Called once, before the app starts. */
export function keepWhatIsThere(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  const texts = new TypedTexts();
  let pressed: EventTarget | null = null;
  const on = (type: string, listener: (target: EventTarget | null) => void) =>
    document.addEventListener(type, ({ target }) => listener(target), true);

  on("focusin", (target) => {
    const field = asTextField(target);
    if (field) texts.entered(field);
  });
  on("input", (target) => {
    pressed = target;
    const field = asTextField(target);
    if (field) texts.changed(field);
  });
  // Leaving a field for a button is `pointerdown`, `change` of the field, `click`. A field that saves
  // when it is left sends its action before the last of them, and the button after it.
  for (const type of ["pointerdown", "keydown", "change", "click", "submit"]) on(type, (target) => (pressed = target));

  return fetchUnlessLost(fetch, {
    pathname: () => window.location.pathname,
    actionSent: () => {
      const scope = scopeOf(pressed);
      texts.actionSent((field) => scope !== null && scope.contains(field as unknown as Node));
    },
    refreshed: () => texts.refreshed(),
    holdsSomething: () => document.querySelector(`[${SHOWN_ONCE_ATTRIBUTE}]`) !== null || texts.areThere(),
  });
}
