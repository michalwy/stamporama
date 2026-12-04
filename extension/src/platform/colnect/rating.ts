import type { BuyerRatingDraft, BuyerRatingValue, PlatformBuyerRating } from "../orders";

// The buyer rating on a Colnect transaction's own page (#2788).
//
// After a marketplace sale Colnect lets the seller rate the buyer — *Positive*, *Neutral* or
// *Negative*, with a public comment — from the transaction's details page, and **a rating once given
// cannot be changed** (Colnect's help, *Transaction process › Ratings*). The owner decided on
// 2026-12-04 that the Assistant **fills Colnect's own form and stops**: the collector reads it, edits
// it if they want, and presses Colnect's own button. So this module has a `fill` and no `submit`, and
// nothing in it presses a button, posts the form or calls `form.submit()` — a unit test holds it to
// that. What Colnect does with the rating is exactly what it does when it is typed by hand.
//
// The form, as served on 2026-12-04 (read-only, on the owner's live transaction):
//
//   <form action="/en/transaction/comment/id/<id>" method="post">
//     <input type="radio" name="transaction_comment[rating]" value="1">   Positive
//     <input type="radio" name="transaction_comment[rating]" value="0">   Neutral
//     <input type="radio" name="transaction_comment[rating]" value="-1">  Negative
//     <textarea name="transaction_comment[comment]" maxlength="4000">
//
// Named fields rather than classes, for every other Colnect reader's reason: a class is what the page
// looked like the day it was written, a field name is what Colnect's own server reads.
//
// Once given, the page states it under **Rating by seller** (it says *Rate now* until then). The
// shape of a given rating was not seen — the one eligible transaction was not rated while this was
// written — so the reading is deliberately loose about *where* the word is (the value's text, then an
// `alt`/`title`, then a class token) and strict about *what* it is: one of Colnect's three words, or
// nothing. The instance decides again what the word means (`buyer-rating-rules.ts`).

const RATING_FIELD = "transaction_comment[rating]";
const COMMENT_FIELD = "transaction_comment[comment]";

/** Colnect's own value for each rating, as its radio buttons carry them. */
const RADIO_VALUE: Record<BuyerRatingValue, string> = {
  positive: "1",
  neutral: "0",
  negative: "-1",
};

/** The comment field's own limit. A longer draft is cut rather than refused: the collector reads it
 *  in the form before anything is sent. */
const COMMENT_MAX = 4000;

const RATING_WORD = /\b(positive|neutral|negative)\b/i;
/** The same word as part of a class token — `rating_positive`, `rate-neutral`. */
const RATING_CLASS = /(^|[\s_-])(positive|neutral|negative)(?=$|[\s_-])/i;
const SELLER_RATING_LABEL = /^\s*rating by seller\s*[::]?\s*$/i;
const LABEL_TAGS = "h1, h2, h3, h4, h5, h6, b, strong, dt, th, label, span, div";

function ratingInputs(root: ParentNode): HTMLInputElement[] {
  return Array.from(root.querySelectorAll("input")).filter(
    (input) => input.getAttribute("name") === RATING_FIELD && input.getAttribute("type") === "radio"
  ) as HTMLInputElement[];
}

function commentField(root: ParentNode): HTMLTextAreaElement | null {
  return (
    (Array.from(root.querySelectorAll("textarea")).find(
      (field) => field.getAttribute("name") === COMMENT_FIELD
    ) as HTMLTextAreaElement | undefined) ?? null
  );
}

/**
 * The form Colnect offers for rating the buyer, or null.
 *
 * It must carry **all three** rating buttons and the comment field: a form missing one is not the
 * form this module knows, and filling part of something unknown is how a rating goes out wrong.
 */
export function findColnectRatingForm(doc: Document): Element | null {
  const first = ratingInputs(doc)[0];
  const form = first?.closest("form") ?? null;
  if (!form) return null;
  const values = new Set(ratingInputs(form).map((input) => input.getAttribute("value")));
  if (!Object.values(RADIO_VALUE).every((value) => values.has(value))) return null;
  if (!commentField(form)) return null;
  return form;
}

function fire(element: Element, type: string): void {
  const view = element.ownerDocument?.defaultView;
  const EventCtor = (view as unknown as { Event?: typeof Event } | null)?.Event ?? Event;
  element.dispatchEvent(new EventCtor(type, { bubbles: true }));
}

/**
 * Select the rating and write the comment, as the collector would, and **submit nothing**.
 *
 * `input`/`change` are fired so the page's own script sees what it would see from a person —
 * Colnect draws its radio list as clickable boxes and styles the chosen one itself. No `click` is
 * dispatched on anything: a click is the one event that can reach a submit button.
 */
export function fillColnectRatingForm(form: Element, draft: BuyerRatingDraft): boolean {
  const radio = ratingInputs(form).find(
    (input) => input.getAttribute("value") === RADIO_VALUE[draft.rating]
  );
  const comment = commentField(form);
  if (!radio || !comment) return false;

  for (const other of ratingInputs(form)) other.checked = other === radio;
  fire(radio, "input");
  fire(radio, "change");

  comment.value = draft.comment.slice(0, COMMENT_MAX);
  fire(comment, "input");
  fire(comment, "change");
  return true;
}

/** The rating word an element states — its text first, then what it says in `alt`/`title` (a
 *  rating drawn as an icon), then its class tokens — or null. */
function ratingWordIn(element: Element): string | null {
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  const leading = text.match(/^(positive|neutral|negative)\b/i);
  if (leading) return leading[1];

  for (const node of [element, ...Array.from(element.querySelectorAll("[alt], [title]"))]) {
    for (const attr of ["alt", "title"]) {
      const word = node.getAttribute(attr)?.match(RATING_WORD);
      if (word) return word[1];
    }
  }
  for (const node of [element, ...Array.from(element.querySelectorAll("[class]"))]) {
    const word = (node.getAttribute("class") ?? "").match(RATING_CLASS);
    if (word) return word[2];
  }
  return null;
}

/**
 * The rating the seller gave the buyer, as the page states it under **Rating by seller**, or null.
 *
 * The value is the element after the label; Colnect prints *Rate now* there until the rating is given,
 * which states no rating word and so reads as none.
 */
export function readColnectSellerRating(doc: Document): string | null {
  const label = Array.from(doc.querySelectorAll(LABEL_TAGS)).find((element) =>
    SELLER_RATING_LABEL.test(element.textContent ?? "")
  );
  const value = label?.nextElementSibling;
  if (!value) return null;
  const word = ratingWordIn(value);
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : null;
}

export const colnectBuyerRating: PlatformBuyerRating = {
  findForm: findColnectRatingForm,
  fill: fillColnectRatingForm,
  readGiven: readColnectSellerRating,
};
