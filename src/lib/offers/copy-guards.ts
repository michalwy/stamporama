import "server-only";
import { collectionDb } from "../db-handles";
import { type OfferState, isLiveState } from "../offer-rules";
import { offerCommitmentRefusal } from "../trade-reservations";
import { groupPosts } from "../platform-module-registry";
import { OfferActionBlockedError } from "./errors";

// Which copies may join an offer: the checks every write that composes one asks first. Split out of
// `offers.ts` (#3303).

/** A copy is in one active Facebook auction at a time (ADR-0061 §5), so a Facebook offer refuses a
 *  copy another Facebook auction that is up already holds — by name, the whole add, #639's shape:
 *  that auction may have ended without being closed here, and dropping the copy quietly would hide
 *  it. `offer.id` is null while the offer is still being created. */
export async function assertNotInAnotherFacebookAuction(
  collectionId: string,
  offer: { id: string | null; facebookGroupId: string | null },
  itemIds: readonly string[]
): Promise<void> {
  if (!offer.facebookGroupId) return;
  const refusal = await (await groupPosts()).auctionRefusal(collectionId, offer.id, itemIds);
  if (refusal) throw new OfferActionBlockedError("facebook-auction", refusal);
}

/** The copies an offer holds now — what its activation is asked about. */
export async function offerItemIds(collectionId: string, offerId: string): Promise<string[]> {
  const rows = await collectionDb(collectionId).offerSetItem.findMany({
    where: { offerSet: { offerId } },
    select: { itemId: true },
  });
  return rows.map((r) => r.itemId);
}

/** Verify copies are addable to a set: they belong to the collection, have not already sold, and —
 * when `excludeOfferId` is given — are not already listed elsewhere in that same offer (an offer
 * never lists the same copy twice). Returns the valid, addable ids **in the order they were asked
 * for**.
 *
 * That order is load-bearing rather than incidental: `addOfferSetsPerCopy` numbers a set per copy
 * from this list, and `sortOrder` on `OfferSet` is canonical — it is what a buyer reads as "the
 * second lot" (#306). Returning the ids in the order `findMany` handed the rows back made that
 * position **whatever Postgres felt like**, so a stock of duplicates ticked in one order could be
 * listed in another, with nothing anywhere saying why. Filtering the caller's own list is also what
 * makes the answer deterministic between two runs on the same data, which is how CI found this. */
export async function assertAddableCopies(
  collectionId: string,
  itemIds: string[],
  excludeOfferId?: string
): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const valid = await collectionDb(collectionId).item.findMany({
    // A copy the collector no longer holds cannot be listed (#394) — the listing would advertise
    // something they cannot ship. Enforced here rather than at each caller: this is the one
    // chokepoint every composition path goes through.
    where: { id: { in: itemIds }, collectionId, disposedAt: null },
    select: { id: true },
  });
  const validIds = new Set(valid.map((v) => v.id));
  const sold = await collectionDb(collectionId).saleLineItem.findMany({
    where: { itemId: { in: [...validIds] } },
    select: { itemId: true },
  });
  const soldIds = new Set(sold.map((r) => r.itemId));
  const inOffer = excludeOfferId ? await itemsInOffer(collectionId, excludeOfferId, [...validIds]) : new Set<string>();
  // The caller's list leads, deduplicated: a copy named twice is one copy, and one named first is
  // listed first.
  return [...new Set(itemIds)].filter(
    (id) => validIds.has(id) && !soldIds.has(id) && !inOffer.has(id)
  );
}

/** Which of `itemIds` are already held by some set of `offerId` (an offer never lists a copy
 * twice). */
async function itemsInOffer(
  collectionId: string,
  offerId: string,
  itemIds: string[]
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await collectionDb(collectionId).offerSetItem.findMany({
    where: { itemId: { in: itemIds }, offerSet: { offerId } },
    select: { itemId: true },
  });
  return new Set(rows.map((r) => r.itemId));
}

/** Refuse copies promised in an agreed trade from joining a listing that is **already live** (#639).
 *
 * The same collision the going-live gate refuses, arriving through the other door: adding a committed
 * copy to an active offer puts it in front of buyers just as surely as activating the offer around it
 * would. Asked only of a live offer — `active`, or `pending` its approval (#1778) — because those are
 * the only states that compete for anything —
 * composing a `preparing` or `ready` listing out of promised copies is how a collector gets ready for
 * a trade that may yet fall through.
 *
 * Refuses the whole add **by name** rather than dropping the offending copies the way
 * {@link assertAddableCopies} drops sold ones. A copy that has sold is gone and there is nothing to
 * decide; a copy that is promised is a decision the collector has already made and may want to
 * unmake, and silently leaving it out would hide the very fact they need. */
export async function assertNotCommittedElsewhere(
  collectionId: string,
  offerState: OfferState,
  itemIds: readonly string[]
): Promise<void> {
  if (!isLiveState(offerState)) return;
  const refusal = await offerCommitmentRefusal(collectionId, itemIds);
  if (refusal) throw new OfferActionBlockedError("trade-committed", refusal);
}
