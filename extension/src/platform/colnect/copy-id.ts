// **Copy ID** on Colnect pages (#3058; the owner's decision of 2026-12-12).
//
// For the unusual stamps the Assistant cannot link by itself, the collector enters the Colnect
// item-ID by hand in Stamporama. Finding that number on Colnect means reading it out of an address,
// so the Assistant puts a small *Copy ID 119781* button wherever the page states an item-ID:
//
//   • a single stamp's page — the ID leads the `/stamps/stamp/<ID>-…` path; beside the stamp's name;
//   • its *Minor variants* — each `li[data-id]`, beside the row's *More details* link;
//   • a list page — each `div.pl-it` card (`data-xid`, else its stamp link), beside the stamp link;
//   • the site-wide search — each stamp result anchor, inside it.
//
// It only reads the page: nothing is sent to Colnect or to the instance. Pure DOM over a Document,
// unit-tested under linkedom like `parse.ts`; the clipboard write is handed in.

import { COPY_ID_ATTR } from "../../core/marker-shell";

/** Marks a Copy ID button; `isAssistantNode` counts it as the Assistant's own, so the page watcher
 *  does not re-scan for the buttons it draws. */
export { COPY_ID_ATTR };

/** How long the button says *Copied* before it goes back to its number. */
const CONFIRM_MS = 1500;

const BUTTON_STYLE = [
  "all: initial",
  "display: inline-flex",
  "align-items: center",
  "gap: 4px",
  "margin: 0 0 0 6px",
  "padding: 1px 7px",
  "border-radius: 999px",
  "border: 1px solid #c7d2fe",
  "background: #eef2ff",
  "color: #3730a3",
  "font: 600 11px/1.5 system-ui, sans-serif",
  "white-space: nowrap",
  "vertical-align: middle",
  "cursor: pointer",
].join("; ");

/** The item-ID leading a `/stamps/stamp/<ID>-…` path or link, if there is one. */
export function colnectStampIdFromHref(href: string | null | undefined): string | null {
  const m = href?.match(/\/stamps\/stamp\/(\d+)(?:[-/?#]|$)/);
  return m ? m[1] : null;
}

/** Where one button goes: the ID it copies, and the element it is placed after (or appended to). */
export interface CopyIdTarget {
  id: string;
  kind: "page" | "variant" | "card" | "search";
  /** The button goes right after this element… */
  after?: Element;
  /** …or, where there is nothing to stand beside, at the end of this one. */
  inside?: Element;
  /** The element that holds at most one button: a re-scan finds it there and leaves it be. */
  scope: Element;
}

/** Every place on this Colnect page that states an item-ID, at most one per place. */
export function colnectCopyIdTargets(doc: Document, url: string): CopyIdTarget[] {
  const out: CopyIdTarget[] = [];
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    /* not a URL: no page ID */
  }

  // The stamp's own page: the ID is in the address, the button goes after the name in the heading.
  const pageId = colnectStampIdFromHref(path);
  const name = doc.querySelector("#name");
  if (pageId && name) {
    out.push({ id: pageId, kind: "page", after: name, scope: name.parentElement ?? name });
  }

  // Its minor variants.
  for (const li of Array.from(doc.querySelectorAll(".nested_items li[data-id]"))) {
    const more = li.querySelector('.variants_more a[href*="/stamps/stamp/"]');
    const id = li.getAttribute("data-id")?.trim() || colnectStampIdFromHref(more?.getAttribute("href"));
    if (!id || !/^\d+$/.test(id)) continue;
    const row = li.querySelector(".variant_row") ?? li;
    out.push(more ? { id, kind: "variant", after: more, scope: row } : { id, kind: "variant", inside: row, scope: row });
  }

  // List cards. On a stamp's own page the whole item is itself a `div.pl-it` — that one is the page's
  // button above, not a card.
  for (const card of Array.from(doc.querySelectorAll("div.pl-it"))) {
    if (card.querySelector("#name, .nested_items")) continue;
    const links = Array.from(card.querySelectorAll('a[href*="/stamps/stamp/"]'));
    const link = links.find((a) => (a.textContent ?? "").trim() !== "") ?? links[0];
    const xid = card.querySelector("[data-xid]")?.getAttribute("data-xid")?.trim();
    const id = xid && /^\d+$/.test(xid) ? xid : colnectStampIdFromHref(link?.getAttribute("href"));
    if (!id) continue;
    out.push(link ? { id, kind: "card", after: link, scope: card } : { id, kind: "card", inside: card, scope: card });
  }

  // Search results: bare anchors in a grid, so the button goes inside the anchor rather than between
  // two of them; its click is kept from following the link.
  for (const a of Array.from(doc.querySelectorAll('#search_box a[href*="/stamps/stamp/"]'))) {
    const id = colnectStampIdFromHref(a.getAttribute("href"));
    if (!id) continue;
    const text = Array.from(a.children).filter((c) => !c.classList.contains("wrapper")).pop() ?? a;
    out.push({ id, kind: "search", inside: text, scope: a });
  }
  return out;
}

/** One Copy ID button. `copy` writes the text to the clipboard and says whether it worked. */
export function copyIdButton(doc: Document, id: string, copy: (text: string) => Promise<boolean>): HTMLElement {
  const button = doc.createElement("button");
  button.setAttribute("type", "button");
  button.setAttribute(COPY_ID_ATTR, id);
  button.setAttribute("title", `Copy the Colnect item-ID ${id} — paste it into Enter ID in Stamporama`);
  button.style.cssText = BUTTON_STYLE;
  const label = `Copy ID ${id}`;
  button.textContent = label;
  let timer: ReturnType<typeof setTimeout> | null = null;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void copy(id).then((ok) => {
      button.textContent = ok ? "Copied ✓" : `Copy failed — ${id}`;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = label;
        timer = null;
      }, CONFIRM_MS);
    });
  });
  return button;
}

/**
 * Put a Copy ID button at every target that has none yet. Returns how many were added — a page the
 * watcher re-scans after its own redraw adds only what the redraw took away.
 */
export function renderCopyIdButtons(
  doc: Document,
  url: string,
  copy: (text: string) => Promise<boolean>
): number {
  let added = 0;
  for (const target of colnectCopyIdTargets(doc, url)) {
    if (target.scope.querySelector(`[${COPY_ID_ATTR}]`)) continue;
    const button = copyIdButton(doc, target.id, copy);
    if (target.after) target.after.insertAdjacentElement("afterend", button);
    else target.inside?.appendChild(button);
    added += 1;
  }
  return added;
}
