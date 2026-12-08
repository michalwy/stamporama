import type { PlatformBuyerMessage } from "../orders";
import { composeAskOf } from "./orders";

// A private message to a Colnect transaction's buyer (#2919).
//
// Colnect's forum is phpBB, and its private-message compose page (`/<lang>/forums/ucp.php?i=pm&
// mode=compose`) takes the recipient and the transaction in one `ask` parameter — the address its
// own "send message" link on a transaction page carries. The owner decided on 2026-12-09 that the
// Assistant **fills the form and stops**: it writes the message, and the collector presses Colnect's
// own *Submit*. So this module has a `fill` and no `send`; nothing in it presses a button, posts the
// form or calls `form.submit()`, and a unit test holds it to that.
//
// The form, as served on 2026-12-09 (read-only, on the owner's account, nothing typed or sent):
//
//   <form id="postform" method="post">
//     <input type="hidden" name="address_list[u][<uid>]" value="to">
//     <input type="text" name="subject" id="subject" value="Transaction <code>">
//     <textarea name="message" id="message">I have a question about [tr]<code>[/tr]
//     </textarea>
//     <input type="submit" name="post" value="Submit">   (and `preview`, `save`)
//
// Colnect's own opening line is a question and the message is not one, so the body replaces it; the
// `[tr]<code>[/tr]` tag it carried — Colnect's link to the transaction — is kept at the end. The
// subject Colnect writes is kept; one is written only into an empty field.

/** The compose page: phpBB's user control panel under `/forums/`, in compose mode. */
function isCompose(url: URL): boolean {
  return (
    /(^|\.)colnect\.com$/i.test(url.hostname) &&
    /^(?:\/[a-z]{2})?\/forums\/ucp\.php$/i.test(url.pathname) &&
    url.searchParams.get("i") === "pm" &&
    url.searchParams.get("mode") === "compose"
  );
}

export function matchesColnectCompose(url: string): boolean {
  try {
    return isCompose(new URL(url));
  } catch {
    return false;
  }
}

/** A compose address this module opens for a transaction: https, Colnect, compose mode, and an `ask`
 *  naming a recipient and a transaction. */
export function isColnectComposeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !isCompose(parsed)) return false;
    const ask = composeAskOf(url);
    return !!ask && typeof ask.trans === "string" && /^\d+$/.test(String(ask.to_uid ?? ""));
  } catch {
    return false;
  }
}

/** Colnect's own "send message" link on transaction `orderId`'s page, absolute, or null. */
export function colnectComposeLink(doc: Document, pageUrl: string, orderId: string): string | null {
  for (const anchor of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = anchor.getAttribute("href") ?? "";
    const ask = composeAskOf(href);
    if (!ask || ask.trans !== orderId) continue;
    try {
      const url = new URL(href, pageUrl).toString();
      if (isColnectComposeUrl(url)) return url;
    } catch {
      // Not an address: the next link.
    }
  }
  return null;
}

function field<T extends Element>(form: ParentNode, tag: string, name: string): T | null {
  return (
    (Array.from(form.querySelectorAll(tag)).find((el) => el.getAttribute("name") === name) as
      | T
      | undefined) ?? null
  );
}

/** The private-message form, or null. It must carry the message box, the subject and a recipient:
 *  a form missing one is not the form this module knows. */
export function findColnectComposeForm(doc: Document): Element | null {
  const message = field<HTMLTextAreaElement>(doc, "textarea", "message");
  const form = message?.closest("form") ?? null;
  if (!form) return null;
  if (!field(form, "input", "subject")) return null;
  const hasRecipient = Array.from(form.querySelectorAll("input")).some((input) =>
    /^address_list\[u\]\[\d+\]$/.test(input.getAttribute("name") ?? "")
  );
  return hasRecipient ? form : null;
}

function fire(element: Element, type: string): void {
  const view = element.ownerDocument?.defaultView;
  const EventCtor = (view as unknown as { Event?: typeof Event } | null)?.Event ?? Event;
  element.dispatchEvent(new EventCtor(type, { bubbles: true }));
}

/** Colnect's own link to the transaction inside its prefilled line, `[tr]hOSzs[/tr]`. */
const TRANSACTION_TAG = /\[tr\][A-Za-z0-9_-]+\[\/tr\]/;

/**
 * Write `body` into the message box — Colnect's `[tr]…[/tr]` transaction link kept under it — and a
 * subject only where the field is empty, as the collector would type them. **Sends nothing**: only
 * `input`/`change` are fired, never a `click`, the one event that could reach a submit button.
 */
export function fillColnectComposeForm(form: Element, body: string): boolean {
  const message = field<HTMLTextAreaElement>(form, "textarea", "message");
  const subject = field<HTMLInputElement>(form, "input", "subject");
  if (!message || !subject) return false;

  const tag = TRANSACTION_TAG.exec(message.value)?.[0];
  const text = body.trim();
  message.value = tag && !text.includes(tag) ? `${text}\n\n${tag}` : text;
  fire(message, "input");
  fire(message, "change");

  if (!subject.value.trim()) {
    const code = tag?.replace(/\[\/?tr\]/g, "");
    subject.value = code ? `Transaction ${code}` : "Your order";
    fire(subject, "input");
    fire(subject, "change");
  }
  return true;
}

export const colnectBuyerMessage: PlatformBuyerMessage = {
  matchesCompose: matchesColnectCompose,
  isComposeUrl: isColnectComposeUrl,
  composeLink: colnectComposeLink,
  findForm: findColnectComposeForm,
  fill: fillColnectComposeForm,
};
