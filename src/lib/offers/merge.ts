import "server-only";
import { collectionDb } from "../db-handles";
import { normalizeRole, sortPhotos } from "../photos";
import { type OfferState, isTerminalState } from "../offer-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "../offer-labels";
import { markListingContentChanged } from "../offer-listing-sync";
import { catalogueMarket } from "../platform-module-registry";
import { assertOfferOwner } from "./access";
import { assertNotCommittedElsewhere } from "./copy-guards";
import { OfferActionBlockedError } from "./errors";
import { deleteOffer } from "./lifecycle";
import { loadColnectEntryPeersOf } from "./ready-blockers";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT } from "./set-rows";
import { nextSetSortOrder } from "./sets";
import { syncGeneratedTexts } from "./text-writes";

// Merging offers (#3055, #3073): moving one offer's sets into another and deleting what is left of
// it, and the group of offers on one Colnect entry that the Merge window reads. Split out of
// `offers.ts` (#3303).

/**
 * Move every set of `fromOfferId` into `intoOfferId` (#3055; used by Merge, #3073), the offer kept
 * by the owner, and delete the offer left empty. Only on the collector's click — the
 * owner's decision of 2026-12-12 is that nothing is merged on its own.
 *
 * Both offers are the collector's, in one collection and on one platform; the one joined is still
 * being prepared (`preparing` or `ready`, nothing sold through it) and the one joined into is not
 * closed. A copy the target already lists is not listed twice: it stays out of the moved set, and a
 * set left with nothing is dropped. The target's generated texts follow its new composition, and a
 * target already on the platform is marked as selling something its listing does not say yet (#542).
 */
export async function joinOfferInto(
  ownerId: string,
  collectionId: string,
  fromOfferId: string,
  intoOfferId: string
): Promise<{ movedSets: number }> {
  if (fromOfferId === intoOfferId) {
    throw new OfferActionBlockedError("not-joinable", "An offer cannot be joined into itself.");
  }
  const from = await assertOfferOwner(ownerId, collectionId, fromOfferId);
  const into = await assertOfferOwner(ownerId, collectionId, intoOfferId);
  if (from.platformId !== into.platformId) {
    throw new OfferActionBlockedError("not-joinable", "Only an offer on the same platform can be joined into.");
  }
  if (from.state !== "preparing" && from.state !== "ready") {
    throw new OfferActionBlockedError("not-joinable", "Only an offer still being prepared can be joined into another.");
  }
  if (isTerminalState(into.state)) {
    throw new OfferActionBlockedError("terminal", `A ${into.state} offer is read-only.`);
  }
  if ((await collectionDb(collectionId).saleLine.count({ where: { offerSet: { offerId: fromOfferId } } })) > 0) {
    throw new OfferActionBlockedError("sold-set", "This offer has sold sets and cannot be joined into another.");
  }
  const [sets, targetItems] = await Promise.all([
    collectionDb(collectionId).offerSet.findMany({
      where: { offerId: fromOfferId },
      orderBy: OFFER_SETS_ORDER_BY,
      select: { id: true, items: { select: { itemId: true } } },
    }),
    collectionDb(collectionId).offerSetItem.findMany({ where: { offerSet: { offerId: intoOfferId } }, select: { itemId: true } }),
  ]);
  const already = new Set(targetItems.map((i) => i.itemId));
  const moving = sets.flatMap((set) => set.items.map((i) => i.itemId)).filter((id) => !already.has(id));
  await assertNotCommittedElsewhere(collectionId, into.state, moving); // #639
  const firstSortOrder = await nextSetSortOrder(collectionId, intoOfferId);
  let movedSets = 0;
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const set of sets) {
      const dropped = set.items.filter((i) => already.has(i.itemId)).map((i) => i.itemId);
      if (dropped.length === set.items.length) continue;
      if (dropped.length > 0) {
        await tx.offerSetItem.deleteMany({ where: { offerSetId: set.id, itemId: { in: dropped } } });
      }
      await tx.offerSet.update({
        where: { id: set.id },
        data: { offerId: intoOfferId, sortOrder: firstSortOrder + movedSets },
      });
      movedSets += 1;
    }
  });
  // What is left behind is an offer with no set worth keeping; it goes the way a deleted one does.
  await deleteOffer(ownerId, collectionId, fromOfferId);
  await syncGeneratedTexts(ownerId, collectionId, intoOfferId); // #380, as in addOfferSet
  await markListingContentChanged(collectionId, intoOfferId); // #542, as in addOfferSet
  return { movedSets };
}

/** One offer in the **Merge** window (#3073): what the owner reads to pick the one to keep. */
export interface ColnectMergeCandidate {
  offerId: string;
  offerNo: number;
  /** `name ?? label`, as rows name an offer. */
  title: string;
  state: OfferState;
  /** Already on Colnect (`active`, or `pending` approval): never merged into another, the natural
   *  one to keep. */
  posted: boolean;
  price: string;
  currency: string;
  /** The copies' catalogue labels, in set order. */
  items: string[];
  copyCount: number;
  /** The copies' condition abbreviations, distinct, in order of first use. */
  conditions: string[];
  /** The first copy's first photo, or null. */
  photoId: string | null;
}

/**
 * The group of offers on the same Colnect entry as `offerId` (#3073), this one included, by offer
 * number — empty when it shares its entry with no other offer. Read for the Merge window only.
 */
export async function listColnectMergeGroup(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<ColnectMergeCandidate[]> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const peers = await loadColnectEntryPeersOf(collectionId, offerId);
  if (peers.length === 0) return [];
  const ids = [offerId, ...peers.map((p) => p.offerId)];
  const { postedStates } = await catalogueMarket();
  const [rows, labeller] = await Promise.all([
    collectionDb(collectionId).offer.findMany({
      where: { id: { in: ids }, collectionId },
      select: {
        id: true,
        offerNo: true,
        name: true,
        state: true,
        price: true,
        currency: true,
        sets: {
          orderBy: OFFER_SETS_ORDER_BY,
          select: {
            ...OFFER_SETS_SELECT,
            items: {
              orderBy: { sortOrder: "asc" },
              select: {
                itemId: true,
                sortOrder: true,
                item: {
                  select: {
                    ...STAMP_LABEL_SELECT,
                    condition: { select: { abbreviation: true, name: true } },
                    photos: { select: { id: true, role: true, sortOrder: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    makeOfferLabeller(collectionId),
  ]);
  return rows
    .map((row) => {
      const items = row.sets.flatMap((set) => set.items);
      const photo = items
        .map((li) => li.item.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0])
        .find(Boolean);
      const conditions = [
        ...new Set(
          items.map((li) => li.item.condition?.abbreviation || li.item.condition?.name || "").filter(Boolean)
        ),
      ];
      return {
        offerId: row.id,
        offerNo: row.offerNo,
        title: row.name?.trim() || labeller.offer(row.sets),
        state: row.state as OfferState,
        posted: postedStates.has(row.state),
        price: row.price.toFixed(2),
        currency: row.currency,
        items: items.map((li) => labeller.copyOf(li.item)),
        copyCount: items.length,
        conditions,
        photoId: photo?.id ?? null,
      };
    })
    .sort((a, b) => a.offerNo - b.offerNo);
}

/**
 * Merge offers into the one the owner kept (#3073): each of `otherIds` is joined into `keepId`
 * ({@link joinOfferInto} — its sets move, copies already there are dropped, the emptied offer goes).
 * An offer already on Colnect is never merged into another; it is skipped and named in the answer.
 */
export async function mergeOffersInto(
  ownerId: string,
  collectionId: string,
  keepId: string,
  otherIds: readonly string[]
): Promise<{ merged: number; skippedPosted: number[] }> {
  let merged = 0;
  const skippedPosted: number[] = [];
  const { postedStates } = await catalogueMarket();
  for (const otherId of otherIds) {
    if (otherId === keepId) continue;
    const other = await assertOfferOwner(ownerId, collectionId, otherId);
    if (postedStates.has(other.state)) {
      const { offerNo } = await collectionDb(collectionId).offer.findUniqueOrThrow({ where: { id: otherId, collectionId }, select: { offerNo: true } });
      skippedPosted.push(offerNo);
      continue;
    }
    await joinOfferInto(ownerId, collectionId, otherId, keepId);
    merged += 1;
  }
  return { merged, skippedPosted };
}
