// Pure fulfillment-status constants for a sale (#191), safe to import from both server and client
// code (no `server-only`, no Prisma). The server domain module (`sales/sale-core.ts`) and the client UI both
// build on these so the token set + order stay in one place.

/** A sale's fulfillment status in lifecycle order: ordered → paid → packed → sent → received. */
export type SaleStatus = "ordered" | "paid" | "packed" | "sent" | "received";

/** The fixed lifecycle order, for the inline status select + one-click advance (#191). */
export const SALE_STATUS_ORDER: SaleStatus[] = [
  "ordered",
  "paid",
  "packed",
  "sent",
  "received",
];

const VALID_SALE_STATUS = new Set<SaleStatus>(SALE_STATUS_ORDER);

export function isSaleStatus(value: string): value is SaleStatus {
  return VALID_SALE_STATUS.has(value as SaleStatus);
}

/**
 * A **cancelled** sale (#2500, ADR-0082): the buyer never paid, and the sale is kept as a record.
 * Not a place in the fulfilment lifecycle — it is never chosen from the status select, only reached
 * by cancelling a sale not yet sent, and never left — so it is a token of its own beside
 * {@link SaleStatus} rather than one of them.
 */
export const SALE_CANCELLED = "cancelled";

/** Every status a sale's row can carry: a place in the lifecycle, or cancelled. */
export type SaleRecordStatus = SaleStatus | typeof SALE_CANCELLED;

/** The Sales list's status chips (#392, #2500): the lifecycle, then *Cancelled*. */
export const SALE_RECORD_STATUSES: readonly SaleRecordStatus[] = [...SALE_STATUS_ORDER, SALE_CANCELLED];

export function isSaleRecordStatus(value: string): value is SaleRecordStatus {
  return value === SALE_CANCELLED || isSaleStatus(value);
}

export function isSaleCancelled(status: string): boolean {
  return status === SALE_CANCELLED;
}

/** Whether a sale in `status` can be cancelled (#2500): only while it is not yet sent. A parcel
 *  already gone is a return, not a cancellation. */
export function canCancelSale(status: string): boolean {
  return (UNSENT_SALE_STATUSES as readonly string[]).includes(status);
}

/** A sale not yet sent: everything before *Sent* — the sales still open to more sold sets (#1950).
 * Read by the contact page's *Not yet sent* figure and by the *Sell* dialog's list of sales. */
export const UNSENT_SALE_STATUSES: readonly SaleStatus[] = ["ordered", "paid", "packed"];

/** The statuses of a sale whose parcel has gone. */
export const SENT_SALE_STATUSES: readonly SaleStatus[] = SALE_STATUS_ORDER.filter((s) => !UNSENT_SALE_STATUSES.includes(s));

/** Whether the sale's parcel has gone — *Sent* or *Delivered*. An unknown token is not sent. */
export function isSaleSent(status: string): boolean {
  return isSaleStatus(status) && !UNSENT_SALE_STATUSES.includes(status);
}

/**
 * Whether moving a sale from `from` to `to` first asks what to do about the copies not marked
 * packed (#973): a move **forward** to *Packed* or past it while any copy is unmarked. Decided by the
 * collector on 2026-09-08 against asking only on *Packed* — a jump to *Sent* is the same situation
 * and the worse one. Putting a sale back is a correction and asks nothing; a sale with no unmarked
 * copy asks nothing either. The desk's sale screen and the phone's sales to do (#2007) both ask
 * through this.
 */
export function asksAboutUnpackedCopies(
  from: string,
  to: SaleStatus,
  unpackedItemCount: number
): boolean {
  const fromIdx = SALE_STATUS_ORDER.indexOf(from as SaleStatus);
  const toIdx = SALE_STATUS_ORDER.indexOf(to);
  return unpackedItemCount > 0 && toIdx >= SALE_STATUS_ORDER.indexOf("packed") && toIdx > fromIdx;
}

/**
 * Whether moving a sale to `to` asks for the parcel's carrier and tracking number (#491): on the
 * way to *Sent*, the moment the number is in hand, and only while the sale carries none — one
 * already recorded has answered, and asking again would invite overwriting it. Skipping is a
 * first-class answer. Shared by the desk's sale screen and the phone (#2007).
 */
export function asksForShipment(to: string, trackingCode: string | null): boolean {
  return to === "sent" && trackingCode == null;
}

/** One sold copy as the packing counts read it (#192, #3162, #3718). */
export interface PackingCopyState {
  packed: boolean;
  /** Found missing at the packing table (#3162). */
  missing: boolean;
  /** Found damaged at the packing table (#3718). */
  damaged: boolean;
}

/** How a sale's copies stand at the packing table (#192, #973, #3162). */
export interface PackingCounts {
  /** Every copy that can go in the parcel is packed, and at least one is — the *all packed* hint. */
  allPacked: boolean;
  /** Copies still to pack: neither packed, missing nor damaged. What the "N copies are not packed" question
   *  counts. */
  unpacked: number;
  /** Copies marked missing (#3162). */
  missing: number;
  /** Copies marked damaged (#3718). */
  damaged: number;
}

/**
 * What a sold copy's row says about the parcel: packed, missing (#3162), damaged (#3718), or none of
 * them — never two. `packed` wins, because it is the last thing said of the copy wherever it was
 * written by something that knows no other mark.
 */
export function packingMarks(row: { packed: boolean; missingAt: Date | null; damagedAt: Date | null }): {
  packed: boolean;
  missing: boolean;
  damaged: boolean;
} {
  const missing = !row.packed && row.missingAt !== null;
  return { packed: row.packed, missing, damaged: !row.packed && !missing && row.damagedAt !== null };
}

/**
 * Count a sale's copies for the packing hints (#3162). **A missing copy is neither packed nor to
 * pack**, and neither is a damaged one (#3718): it does not go in the parcel, so it neither holds back
 * the *all packed* hint nor is counted by the question asked on the way to *Packed*. A sale with every
 * copy missing or damaged is not *all packed* — there is no parcel to speak of.
 */
export function packingCounts(copies: readonly PackingCopyState[]): PackingCounts {
  let packed = 0;
  let missing = 0;
  let damaged = 0;
  for (const copy of copies) {
    if (copy.missing) missing += 1;
    else if (copy.damaged) damaged += 1;
    else if (copy.packed) packed += 1;
  }
  const unpacked = copies.length - packed - missing - damaged;
  return { allPacked: packed > 0 && unpacked === 0, unpacked, missing, damaged };
}
