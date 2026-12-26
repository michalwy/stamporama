import { SALE_STATUS_ORDER, type SaleStatus } from "./sale-status";
import { saleShareLabelLanguage, saleShareLabels } from "./sale-share-labels";
import { formatItemNo } from "./item-number";
import type { ShareAddressRefusal } from "./share-address";

// **What the buyer's link is allowed to do** (#699; ADR-0013 §7) — the pure half, with no database
// and no `server-only`, so the rules can be reasoned about and tested on their own.
//
// `trade-share-rules.ts`'s job, one table over: whether a string is even one of our tokens, whether
// a resolved one may still be served, and — the question a trade does not have — whether the buyer
// may still answer.

/** Every raw token starts with this. `stmpa_` is the Assistant's and `stmpx_` a trade's share link;
 *  three credentials authorising three different things are told apart before anything is hashed. */
export const SALE_SHARE_TOKEN_PREFIX = "stmps_";

/** Cheap shape check, run before any lookup: anything not carrying our prefix is not ours, and
 *  hashing it to find that out would be a database round trip per stray request. */
export function isSaleShareTokenShape(raw: string): boolean {
  return raw.startsWith(SALE_SHARE_TOKEN_PREFIX) && raw.length > SALE_SHARE_TOKEN_PREFIX.length;
}

/**
 * Why a link is not being served at all: only an address that is not (or no longer) a live link —
 * invented, replaced by a newer one, or withdrawn.
 *
 * Everything else still opens. A parcel already packed still shows what was chosen; it just no longer
 * takes an answer (see {@link canChooseSaleSet}). So does a choice the seller has locked (#2802), and
 * so, since #2886, does a link whose expiry has passed: the owner wants an expired link to behave
 * like a locked one, not like a withdrawn one (the owner, 2026-12-08) — the buyer keeps the page and
 * the record of what they picked ({@link isSaleChoiceOpen}).
 */
export type SaleShareRefusal = "unknown";

export const SALE_SHARE_REFUSAL_MESSAGE: Record<SaleShareRefusal, string> = {
  unknown: saleShareLabels("en").refusalUnknown,
};

/** The refusal in a language (#2759). A refused link has no stored language, so the page passes the
 *  one the buyer's address asks for, or English. */
export function saleShareRefusalMessage(_reason: SaleShareRefusal, language?: string | null): string {
  return saleShareLabels(language).refusalUnknown;
}

/**
 * Whether the link's expiry has passed (#2886). It no longer refuses the link: it closes the choice,
 * the way the seller's lock does ({@link isSaleChoiceOpen}). The moment itself counts as passed, so
 * the countdown reaching zero and the server refusing a pick agree.
 */
export function isSaleShareExpired(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && expiresAt.getTime() <= now.getTime();
}

/**
 * The seller's expiry as sent by the *Ask the buyer* dialog → the instant it falls, or null for none
 * (#2893).
 *
 * Since #2893 the dialog takes a date **and a time** in the seller's own zone and sends the exact
 * instant (ISO with `Z` or an offset), converted in the browser — the only place that zone is known.
 * A bare day (`YYYY-MM-DD`), the only thing the dialog sent before, is still read the old way, as the
 * end of that day in UTC, so nothing that sends one changes meaning. Blank is no expiry. Anything
 * else — including a date and time with no zone, which the server could only guess at — is refused
 * rather than quietly saved as *no expiry*.
 */
export function parseSaleShareExpiry(
  raw: string
): { ok: true; value: Date | null } | { ok: false; message: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: null };
  const invalid = { ok: false as const, message: "Enter a valid expiry date and time." };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const endOfDay = new Date(`${value}T23:59:59.999Z`);
    return Number.isNaN(endOfDay.getTime()) ? invalid : { ok: true, value: endOfDay };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return invalid;
  }
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? invalid : { ok: true, value: instant };
}

/** The longest default a platform may give a buyer link (#2893): a year. Nothing sets one; this only
 *  stops a typo. */
export const BUYER_LINK_EXPIRY_HOURS_MAX = 24 * 365;

/** A platform's default buyer-link expiry (#2893) held to its shape: a whole number of hours from 1 to
 *  a year, or null for no default. */
export function cleanBuyerLinkExpiryHours(value: number | null | undefined): number | null {
  if (value == null || Number.isNaN(value)) return null;
  if (!Number.isInteger(value) || value < 1 || value > BUYER_LINK_EXPIRY_HOURS_MAX) {
    throw new Error(
      `Buyer link expires after must be a whole number of hours between 1 and ${BUYER_LINK_EXPIRY_HOURS_MAX}, or empty for no default.`
    );
  }
  return value;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Where a new buyer link's *Expires* starts (#2893; the owner, 2026-12-08): now plus the platform's
 * default hours, **rounded up to a full hour** so the seller sees 21:00 rather than 20:47, or null
 * when the platform has no default — the link then starts with no expiry, as before. Rounded on the
 * hour in UTC, which is the full hour in every zone offset by whole hours (Europe/Warsaw among them).
 */
export function defaultSaleShareExpiry(now: number, hours: number | null): Date | null {
  if (hours == null || hours <= 0) return null;
  return new Date(Math.ceil((now + hours * HOUR_MS) / HOUR_MS) * HOUR_MS);
}

/** The first status at which the copies are in the envelope. */
const PACKED_INDEX = SALE_STATUS_ORDER.indexOf("packed");

/**
 * **Whether the buyer may still choose** — `ordered` and `paid`, and nothing after.
 *
 * The question is *which of these identical copies do you want*, and it is answered at the packing
 * table. From `packed` on it has been answered in the physical world: the copies are in the
 * envelope, and a pick landing afterwards would rewrite the record to say a different one left while
 * also dropping the packing marks the seller made (`swapSaleLineSet`'s rule — a different copy has
 * not been packed).
 *
 * The seller keeps their own override in every status, as they always did: correcting the record of
 * what actually went is a different act from being asked which one should go.
 */
export function canChooseSaleSet(status: SaleStatus): boolean {
  const index = SALE_STATUS_ORDER.indexOf(status);
  return index >= 0 && index < PACKED_INDEX;
}

/**
 * **Whether the buyer may still choose on this link** — the sale's status ({@link canChooseSaleSet}),
 * the seller's own lock (#2802) and the link's expiry (#2886), all of which must leave it open. The
 * buyer's own confirmation (#2910) sets the lock, so it needs no argument of its own here.
 *
 * The lock is the seller saying *I have started packing* before the status says so: the link keeps
 * working and keeps showing what was picked, it just takes no new pick. A passed expiry closes it the
 * same way. The status still closes the question on its own once the parcel is packed.
 */
export function isSaleChoiceOpen(status: SaleStatus, choiceLocked: boolean, expired = false): boolean {
  return !choiceLocked && !expired && canChooseSaleSet(status);
}

/** Said in place of the picker once the window has closed, so a buyer is told why rather than left
 *  looking for a control that is not there. Names the step that closed it, since *packed* and *sent*
 *  are different news about the same parcel. A status that has closed the question is the more
 *  telling news, so it wins over the buyer's confirmation (#2910), the seller's lock (#2802) and the
 *  expiry (#2886), which are said only while the status alone would still have taken a pick. The
 *  buyer's own confirmation comes first of those — it is what set the lock, and the buyer should
 *  recognise their own act — then the lock, being the seller's, then the expiry. */
export function describeSaleChoiceClosed(
  status: SaleStatus,
  language?: string | null,
  choiceLocked = false,
  expired = false,
  confirmed = false
): string {
  const labels = saleShareLabels(language);
  if (status === "packed") return labels.closedPacked;
  if (status === "sent" || status === "received") return labels.closedSent;
  if (confirmed && canChooseSaleSet(status)) return labels.closedConfirmed;
  if (choiceLocked && canChooseSaleSet(status)) return labels.closedLocked;
  if (expired && canChooseSaleSet(status)) return labels.closedExpired;
  // Not reachable while `canChooseSaleSet` and this function agree on the lifecycle, and stated
  // rather than left to a cast: a status added later should read as closed until somebody decides
  // otherwise.
  return labels.closedSettled;
}

/** The closed banner's title (#2828): *Choice confirmed* where the buyer's own confirmation closed
 *  the question (#2910), *Choice locked* where the seller's lock or the link's expiry (#2886) did —
 *  the cases `describeSaleChoiceClosed` names them in — and *Choice closed* otherwise. */
export function describeSaleChoiceClosedTitle(
  status: SaleStatus,
  language?: string | null,
  choiceLocked = false,
  expired = false,
  confirmed = false
): string {
  const labels = saleShareLabels(language);
  if (!canChooseSaleSet(status)) return labels.closedTitle;
  if (confirmed) return labels.closedTitleConfirmed;
  return choiceLocked || expired ? labels.closedTitleLocked : labels.closedTitle;
}

/**
 * The time left on an open link with an expiry, as the countdown shows it (#2886): `HH:MM:SS`, with
 * the whole days in front when there are any — *2 days 03:14:05*, *1 dzień 00:00:09*. The day word
 * follows the language's plural rules, since Polish and Czech have more than two forms. Never
 * negative: a passed expiry reads as zero, and the page refreshes into its closed state.
 */
export function formatSaleChoiceCountdown(msLeft: number, language?: string | null): string {
  const total = Math.max(0, Math.floor(msLeft / 1000));
  const days = Math.floor(total / 86_400);
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(Math.floor((total % 86_400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  if (days === 0) return clock;
  const labels = saleShareLabels(language);
  const category = new Intl.PluralRules(saleShareLabelLanguage(language)).select(days);
  const word =
    category === "one"
      ? labels.dayOne
      : category === "few"
        ? labels.dayFew
        : category === "many"
          ? labels.dayMany
          : labels.dayOther;
  return `${days} ${word} ${clock}`;
}

/**
 * When the buyer's choice closes, as the *Time left to choose* box writes it: the weekday and the
 * day, then the time apart, joined by a comma, and the time zone it is written in after the time
 * (*Thursday, December 17, 2026, 5:00 PM GMT+1*; #2910, #3157, #3169). Run together, as `dateStyle` +
 * `timeStyle` give them in several languages, the time reads like part of the date. In `timeZone`, the
 * runtime's own when left out (the buyer's browser once hydrated); the zone's name is the page
 * language's own short one (*CET* in Polish, *MEZ* in German, *GMT+1* in English).
 */
export function formatSaleChoiceDeadline(closesAt: number, language: string, timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {};
  const at = new Date(closesAt);
  const day = new Intl.DateTimeFormat(language, { dateStyle: "full", ...zone }).format(at);
  const time = new Intl.DateTimeFormat(language, { timeStyle: "short", ...zone }).format(at);
  const zoneName = new Intl.DateTimeFormat(language, { timeZoneName: "short", ...zone })
    .formatToParts(at)
    .find((part) => part.type === "timeZoneName")?.value;
  return zoneName ? `${day}, ${time} ${zoneName}` : `${day}, ${time}`;
}

/**
 * What one option is called on the buyer's page: its copies' own numbers, `#1234`, as the seller
 * sees them in the app (#2772), so a buyer can name the copy they mean in a question. A set of
 * several copies lists each, in the set's order.
 *
 * The number is the one fact about a copy the page adds (the owner, 2026-12-04): the seller's set
 * titles, offer numbers, shelf positions and costs stay out of the payload, as they always did.
 */
export function saleChoiceOptionLabel(itemNos: readonly number[]): string {
  return itemNos.map(formatItemNo).join(" · ");
}

/** What a line says above its copies: only a line with one copy left says anything, since that is
 *  a confirmation rather than a choice. A line with several copies says nothing of its own; the page
 *  asks once, at the top (#2770). */
export function saleChoicePrompt(count: number, language?: string | null): string | null {
  return count === 1 ? saleShareLabels(language).promptOne : null;
}

/** Said once at the top of the page: a pick is not final until the parcel is packed, which is the one thing a
 *  buyer cannot tell from the page. */
export const SALE_CHOICE_HINT = saleShareLabels("en").hint;

/** What a line the buyer has already answered says. The picture is still the statement; this is the
 *  word beside it. */
export const SALE_CHOICE_PICKED_LABEL = saleShareLabels("en").picked;

/** Why an existing link cannot be shown — each sentence ending in the step that follows from it,
 *  because *generate a new one* is right for two of these three and wrong for the third, where it
 *  would break the buyer's address and change nothing else. Said by the *Ask the buyer* dialog and by
 *  `get_buyer_choice_link` (#3678), in the same words. */
export const SALE_SHARE_UNREADABLE_MESSAGE: Record<ShareAddressRefusal, string> = {
  legacy:
    "This link was generated before Stamporama kept a copy it could show you, so its address is gone from here. The buyer's copy still works. Generate a new link to see the address — the old one stops working.",
  unreadable:
    "This link cannot be opened with the key this install is running now, which has changed since the link was generated. The buyer's copy still works. Generate a new link to see the address — the old one stops working.",
  unconfigured:
    "This link cannot be shown because this install has no STAMPORAMA_SECRET_KEY set, so there is nothing to unlock it with. The buyer's copy still works, and a new link would be just as unreadable — set the key first.",
};
