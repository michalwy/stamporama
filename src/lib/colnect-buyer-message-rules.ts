import { normalizeColnectUserId } from "./colnect-order-rules";
import { COLNECT_PLATFORM_MODULE } from "./platform-modules";

// Writing to a Colnect buyer from *Ask the buyer* (#2919) — the addresses, pure so they are tested.
//
// Colnect's private-message compose page takes the recipient and the transaction the message is
// about in one `ask` parameter: base64 of `{"to_uid":"<buyer's user id>","mode":"trans","trans":
// "<transaction code>"}` — the address its own "send message" link on a transaction page carries
// (the owner, 2026-12-09). Opened with it, Colnect fills the recipient, a subject (`Transaction
// <code>`) and a line tying the message to the transaction. The Assistant then writes the message
// into it and **stops**: the collector presses Colnect's own *Submit* (the owner, 2026-12-09).
//
// The buyer's id comes from the transaction import (#2918). Where it is not known yet, there is no
// address to build: the Assistant opens the transaction page instead and follows Colnect's own link.

/** What the Assistant needs to write to this sale's buyer on Colnect, or null where it cannot. */
export interface ColnectMessageTarget {
  /** The sale's transaction page on Colnect — where the Assistant finds Colnect's own link when
   *  {@link composeUrl} is null. */
  orderUrl: string;
  /** Colnect's compose page for this buyer and transaction, or null while the buyer's id is not
   *  known. */
  composeUrl: string | null;
}

/** A transaction code as Colnect writes one (`hOSzs`): a short run of letters and digits. */
const TRANSACTION_CODE = /^[A-Za-z0-9_-]{1,32}$/;

/** Colnect's compose address for one buyer and one transaction, in the interface language `locale`. */
export function colnectComposeUrl(input: {
  buyerUserId: string;
  transactionCode: string;
  locale?: string;
}): string {
  const ask = btoa(
    JSON.stringify({ to_uid: input.buyerUserId, mode: "trans", trans: input.transactionCode })
  );
  const locale = /^[a-z]{2}$/.test(input.locale ?? "") ? input.locale : "en";
  return `https://colnect.com/${locale}/forums/ucp.php?i=pm&mode=compose&ask=${encodeURIComponent(ask)}`;
}

/**
 * Where *Write on Colnect* goes for a sale, or null where it is not offered: not a Colnect sale, no
 * transaction id, or a transaction link that is not a Colnect page (the link is editable by hand, and
 * the Assistant only ever opens Colnect's own pages for this).
 */
export function colnectMessageTarget(sale: {
  platformModule: string | null;
  externalRef: string | null;
  transactionUrl: string | null;
  buyerColnectUserId: string | null;
}): ColnectMessageTarget | null {
  if (sale.platformModule !== COLNECT_PLATFORM_MODULE) return null;
  const code = sale.externalRef?.trim() ?? "";
  const orderUrl = sale.transactionUrl?.trim() ?? "";
  if (!code || !orderUrl) return null;

  let url: URL;
  try {
    url = new URL(orderUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !/(^|\.)colnect\.com$/i.test(url.hostname)) return null;

  const locale = /^\/([a-z]{2})\//.exec(url.pathname)?.[1] ?? "en";
  const buyerUserId = normalizeColnectUserId(sale.buyerColnectUserId);
  const composeUrl =
    buyerUserId && TRANSACTION_CODE.test(code)
      ? colnectComposeUrl({ buyerUserId, transactionCode: code, locale })
      : null;
  return { orderUrl, composeUrl };
}
