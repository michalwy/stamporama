import "server-only";
import { collectionDb } from "../db-handles";
import {
  type OfferState,
  isOfferState,
  isTerminalState,
  requiresSets,
  flagsSoldElsewhere,
  isPreparedState,
} from "../offer-rules";
import { evaluateSoldElsewhereReadiness, isSetSoldElsewhere, soldElsewhereRemoval } from "../offer-needs-action-remedy";
import { markListingContentChanged } from "../offer-listing-sync";
import { backfillOfferListingCategories } from "../platform-module-registry";
import { nextItemSortOrder } from "../offer-set-order";
import { assertOfferOwner, assertOfferSetOwner, assertPlatform } from "./access";
import { assertNotInAnotherFacebookAuction, assertAddableCopies, assertNotCommittedElsewhere } from "./copy-guards";
import { OfferActionBlockedError, transitionVerb } from "./errors";
import { generateConfiguredTitle } from "./listing-texts";
import { syncGeneratedTexts } from "./text-writes";
import { NotFoundError } from "../platform/not-found";

// An offer's sets, written: adding sets and copies, their order, a set's own fields, and removing a
// set — one at a time, or every set whose copies have sold elsewhere. Split out of `offers.ts`
// (#3303).

/** The position a set added to `offerId` takes (#306): the end of the offer's current order. */
export async function nextSetSortOrder(collectionId: string, offerId: string): Promise<number> {
  const last = await collectionDb(collectionId).offerSet.aggregate({
    where: { offerId },
    _max: { sortOrder: true },
  });
  return (last._max.sortOrder ?? -1) + 1;
}

/** Add one set (holding `itemIds`, sold together) to an offer. A single copy makes a single-item
 * set; several copies make a komplet. Returns the new set id. */
export async function addOfferSet(
  ownerId: string,
  collectionId: string,
  offerId: string,
  itemIds: string[],
  title?: string | null,
  language?: string | null
): Promise<string> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy to the set.");
  }
  await assertNotCommittedElsewhere(collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Set/lot title (#210): an explicit title wins; otherwise pre-fill from the platform's configured
  // template over this set's copies. Null (no template) leaves the label derived from the copies.
  const explicit = title?.trim() || null;
  const { titleTemplate, titleLanguage } = await assertPlatform(collectionId, ref.platformId);
  // `language` (#297) is the compose dialog's per-add override; without one the platform's own
  // listing language applies. Nothing about the choice is stored — the title it produced is.
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const setTitle = explicit ?? (await generateConfiguredTitle(ownerId, collectionId, addable, titleTemplate, effectiveLanguage));
  const set = await collectionDb(collectionId).offerSet.create({
    data: {
      offerId,
      title: setTitle,
      sortOrder: await nextSetSortOrder(collectionId, offerId),
      items: { create: addable.map((itemId) => ({ itemId })) },
    },
    select: { id: true },
  });
  // The composition changed — re-render the texts still following the platform's templates (#380),
  // which is also what gives an offer created empty the title it could not be generated with (#365).
  await syncGeneratedTexts(ownerId, collectionId, offerId);
  // A live listing now sells something its entry does not mention (#542) — this is the case #513 is
  // the trigger for, and the one the flag was added to catch.
  await markListingContentChanged(collectionId, offerId);
  // …and, on an Allegro offer, work out what it is being listed as (#494). A backfill, never a
  // refresh: it writes only while the offer has no category, so a correction is never undone by
  // adding a set. It cannot fail this mutation — see `backfillAllegroCategory`. Then Delcampe's
  // (#609), as above — an offer is on one platform, so one of the two is always a no-op.
  await backfillOfferListingCategories(ownerId, collectionId, offerId);
  return set.id;
}

/** Add each copy as its **own** single-item set — the fast path for a stock of duplicates (a
 * "quantity" listing of interchangeable singles). Returns the new set ids. */
export async function addOfferSetsPerCopy(
  ownerId: string,
  collectionId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<string[]> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy.");
  }
  await assertNotCommittedElsewhere(collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Pre-fill each single-copy set's title from the platform's configured template (#210), computed
  // per copy so each stands alone. Null (no template) leaves each label derived from its copy.
  const { titleTemplate, titleLanguage } = await assertPlatform(collectionId, ref.platformId);
  const effectiveLanguage = language === undefined ? titleLanguage : language; // per-add override (#297)
  const titles = new Map<string, string | null>();
  for (const itemId of addable) {
    titles.set(itemId, await generateConfiguredTitle(ownerId, collectionId, [itemId], titleTemplate, effectiveLanguage));
  }
  const ids: string[] = [];
  const firstSortOrder = await nextSetSortOrder(collectionId, offerId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [index, itemId] of addable.entries()) {
      const set = await tx.offerSet.create({
        data: {
          offerId,
          title: titles.get(itemId) ?? null,
          sortOrder: firstSortOrder + index,
          items: { create: [{ itemId }] },
        },
        select: { id: true },
      });
      ids.push(set.id);
    }
  });
  await syncGeneratedTexts(ownerId, collectionId, offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(collectionId, offerId); // #542, as in addOfferSet
  await backfillOfferListingCategories(ownerId, collectionId, offerId); // #494 and #609, as in addOfferSet
  return ids;
}

/** Add copies to an **existing** set, turning a single into a series / komplet (#188). The owning
 * offer must be non-terminal; each copy must belong to the collection, be unsold, and not already
 * be listed anywhere in that offer. Copies that fail those checks are dropped rather than rejecting
 * the whole add — the selection may have been made before one of them sold — and the number
 * actually added is returned so the caller can say so. */
export async function addItemsToOfferSet(
  ownerId: string,
  collectionId: string,
  setId: string,
  itemIds: string[]
): Promise<number> {
  const ref = await assertOfferSetOwner(ownerId, collectionId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const addable = await assertAddableCopies(collectionId, itemIds, ref.offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError(
      "empty",
      itemIds.length === 1
        ? "That copy can't be added — it may have sold or already be in this offer."
        : "None of those copies can be added — they may have sold or already be in this offer."
    );
  }
  await assertNotCommittedElsewhere(collectionId, ref.offerState, addable); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: ref.offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Where the copies land (#306): a derived set stays derived (they slot into their catalog
  // positions), a hand-corrected one appends them at the end, in the order they were picked.
  const existing = await collectionDb(collectionId).offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { sortOrder: true },
  });
  // `null` is a derived set staying derived, so it must be carried, never counted up from.
  const base = nextItemSortOrder(existing);
  await collectionDb(collectionId).offerSetItem.createMany({
    data: addable.map((itemId, i) => ({
      offerSetId: setId,
      itemId,
      sortOrder: base === null ? null : base + i,
    })),
  });
  await syncGeneratedTexts(ownerId, collectionId, ref.offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(collectionId, ref.offerId); // #542, as in addOfferSet
  await backfillOfferListingCategories(ownerId, collectionId, ref.offerId); // #494 and #609, as in addOfferSet
  return addable.length;
}

/** Reorder an offer's sets (#306). `setIds` must be a **full permutation** of the offer's current
 * sets — a partial list is rejected rather than silently applied, so a stale client (a set added or
 * removed in another tab) cannot half-write an order. Positions are rewritten dense and 0-based. */
export async function reorderOfferSets(
  ownerId: string,
  collectionId: string,
  offerId: string,
  setIds: string[]
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const current = await collectionDb(collectionId).offerSet.findMany({ where: { offerId }, select: { id: true } });
  assertPermutation(
    current.map((s) => s.id),
    setIds,
    "The offer's sets changed — reload and try reordering again."
  );
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [index, id] of setIds.entries()) {
      await tx.offerSet.update({ where: { id }, data: { sortOrder: index } });
    }
  });
  // Order is part of the composition the texts are rendered over (#380) — a description enumerating
  // the listing lists it in this order.
  await syncGeneratedTexts(ownerId, collectionId, offerId);
  // …and for the same reason it is drift (#542): the live entry enumerates the old order.
  await markListingContentChanged(collectionId, offerId);
}

/** Reorder the copies inside one set (#306), hand-correcting it away from derived catalog order.
 * `itemIds` must be a full permutation of the set's current copies; every copy gets an explicit
 * position, so the set becomes hand-corrected as a whole. */
export async function reorderOfferSetItems(
  ownerId: string,
  collectionId: string,
  setId: string,
  itemIds: string[]
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, collectionId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const current = await collectionDb(collectionId).offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { itemId: true },
  });
  assertPermutation(
    current.map((li) => li.itemId),
    itemIds,
    "The set's copies changed — reload and try reordering again."
  );
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [index, itemId] of itemIds.entries()) {
      await tx.offerSetItem.update({
        where: { offerSetId_itemId: { offerSetId: setId, itemId } },
        data: { sortOrder: index },
      });
    }
  });
  await syncGeneratedTexts(ownerId, collectionId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(collectionId, ref.offerId); // #542, as in reorderOfferSets
}

/** Drop a set's hand-corrected copy order (#306): every position back to null, so the set derives
 * its order from the catalog sort key again. */
export async function resetOfferSetItemOrder(
  ownerId: string,
  collectionId: string,
  setId: string
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, collectionId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  await collectionDb(collectionId).offerSetItem.updateMany({ where: { offerSetId: setId }, data: { sortOrder: null } });
  await syncGeneratedTexts(ownerId, collectionId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(collectionId, ref.offerId); // #542, as in reorderOfferSets
}

/** Guard for the reorder mutations: `next` must contain exactly the ids in `current`, once each. */
function assertPermutation(current: string[], next: string[], message: string): void {
  const have = new Set(current);
  const seen = new Set<string>();
  for (const id of next) {
    if (!have.has(id) || seen.has(id)) throw new OfferActionBlockedError("bad-order", message);
    seen.add(id);
  }
  if (seen.size !== have.size) throw new OfferActionBlockedError("bad-order", message);
}

/** Rename a set (its label falls back to its copies when blank). */
export async function updateOfferSet(
  ownerId: string,
  collectionId: string,
  setId: string,
  title: string | null
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, collectionId, setId);
  await collectionDb(collectionId).offerSet.update({ where: { id: setId }, data: { title: title?.trim() || null } });
  // A set's title is what `{setTitle}` renders (#266), so it is composition as far as the texts are
  // concerned (#380), and drift as far as the live listing is (#542).
  await syncGeneratedTexts(ownerId, collectionId, ref.offerId);
  await markListingContentChanged(collectionId, ref.offerId);
}

/**
 * Each of an offer's sets with whether it sold here and whether it **sold elsewhere** — the question
 * {@link isSetSoldElsewhere} answers, over the sale lines that took its copies. Asked only of an offer
 * in a state that flags it ({@link flagsSoldElsewhere}); for any other, no set is sold elsewhere.
 * Shared by the removal (#1805) and the gate that holds a prepared offer back (#1876), so the sets the
 * one refuses over are the sets the other takes off.
 */
async function readSoldElsewhereSets(
  collectionId: string,
  state: OfferState,
  sets: readonly {
    id: string;
    saleLines: readonly unknown[];
    items: readonly { itemId: string }[];
  }[]
): Promise<{ id: string; sold: boolean; soldElsewhere: boolean }[]> {
  const allIds = sets.flatMap((s) => s.items.map((li) => li.itemId));
  const soldRows =
    flagsSoldElsewhere(state) && allIds.length > 0
      ? await collectionDb(collectionId).saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : [];
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  return sets.map((s) => {
    const sold = s.saleLines.length > 0;
    const itemIds = s.items.map((li) => li.itemId);
    return { id: s.id, sold, soldElsewhere: isSetSoldElsewhere({ id: s.id, sold, itemIds }, soldVia) };
  });
}

/**
 * Why moving a prepared offer `from → to` is refused over its sets sold elsewhere (#1876), or null
 * when it is not: the step goes to Ready, Pending or Active out of `preparing` / `ready`, and a set
 * has sold elsewhere. {@link setOfferState} asks it of every such step; a Facebook post asks it of
 * each of its lots **before** moving any, so a post never goes up with half its lots.
 */
export async function readSoldElsewhereRefusal(
  collectionId: string,
  offerId: string,
  from: OfferState,
  to: OfferState
): Promise<string | null> {
  if (!requiresSets(to) || !isPreparedState(from)) return null;
  const count = await countSetsSoldElsewhere(collectionId, offerId, from);
  return evaluateSoldElsewhereReadiness(count, transitionVerb(to))[0]?.message ?? null;
}

/** The sets of an offer that a {@link readSoldElsewhereSets} would report sold elsewhere, counted. */
async function countSetsSoldElsewhere(
  collectionId: string,
  offerId: string,
  state: OfferState
): Promise<number> {
  const sets = await collectionDb(collectionId).offerSet.findMany({
    where: { offerId },
    select: {
      id: true,
      saleLines: { select: { id: true }, take: 1 },
      items: { select: { itemId: true } },
    },
  });
  return (await readSoldElsewhereSets(collectionId, state, sets)).filter((s) => s.soldElsewhere).length;
}

/**
 * Remove from an offer every set sold elsewhere (#1805) — the hand-run errand of #700 in one
 * action. A live offer, or one still being prepared (#1876), which may not move on until they go. `setIds` is what the collector confirmed: only those of them **still** sold elsewhere go,
 * so the action removes exactly what the confirmation listed and nothing it did not. **Asked again
 * for sets already gone from the offer it answers as done, with none removed** (#3681): the Assistant
 * queue removes ahead of an offer's turn, and an answer lost on the way or a row not read since must
 * not turn that into a failure. A set sold
 * through this offer is never one of them — it is this offer's own sale record. Refused when the
 * removal would leave nothing to sell: that listing can only come down (#1277), and emptying it
 * here would only hide the sets that say why.
 *
 * Afterwards it is any change of sets: the texts follow (#380), the listing is out of step (#542),
 * and the photo fingerprint no longer matches whatever was rendered from the old composition.
 */
export async function removeOfferSetsSoldElsewhere(
  ownerId: string,
  collectionId: string,
  offerId: string,
  setIds: readonly string[]
): Promise<{ removed: number }> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      state: true,
      collection: { select: { ownerId: true } },
      sets: {
        select: {
          id: true,
          saleLines: { select: { id: true }, take: 1 },
          items: { select: { itemId: true } },
        },
      },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new NotFoundError("Offer not found or access denied.");
  }
  const state = (isOfferState(offer.state) ? offer.state : "active") as OfferState;
  const sets = await readSoldElsewhereSets(collectionId, state, offer.sets);
  const { remove, leftToSell } = soldElsewhereRemoval(sets);
  const confirmed = new Set(setIds);
  if (confirmed.size > 0 && !sets.some((s) => confirmed.has(s.id))) {
    // The texts again, in case the call that removed them ended before writing them.
    await syncGeneratedTexts(ownerId, collectionId, offerId);
    return { removed: 0 };
  }
  const ids = remove.filter((s) => confirmed.has(s.id)).map((s) => s.id);
  if (ids.length === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      "No set in this offer has sold elsewhere any more — reload the offer."
    );
  }
  if (leftToSell === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      isPreparedState(state)
        ? "Nothing would be left to sell — withdraw the offer instead."
        : "Nothing would be left to sell — close the listing instead."
    );
  }
  // `saleLines: none` restates the guard `removeOfferSet` makes: a set with a sale line is a record.
  // One transaction with the mark (#3681): these sets are what kept the offer on *Needs action*, so an
  // offer that lost them without being marked out of date would leave it with its listing still wrong.
  const count = await collectionDb(collectionId).$transaction(async (tx) => {
    const removed = await tx.offerSet.deleteMany({
      where: { id: { in: ids }, offerId, saleLines: { none: {} } },
    });
    await markListingContentChanged(collectionId, offerId, tx);
    return removed.count;
  });
  await syncGeneratedTexts(ownerId, collectionId, offerId);
  return { removed: count };
}

/** Remove a set from its offer (its copies stay in inventory). This is the coordination action —
 * removing a set whose copy sold elsewhere decrements the listing. Blocked once the set itself has
 * sold (`sale_line.offerSetId` is `Restrict`). */
export async function removeOfferSet(
  ownerId: string,
  collectionId: string,
  setId: string
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, collectionId, setId);
  const soldLines = await collectionDb(collectionId).saleLine.count({ where: { offerSetId: setId } });
  if (soldLines > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This set has sold and cannot be removed — its sale record references it."
    );
  }
  await collectionDb(collectionId).offerSet.delete({ where: { id: setId } });
  // The listing lists one set fewer — the texts still following the template say so (#380), and the
  // live entry still offers it until somebody goes and takes it down (#542).
  await syncGeneratedTexts(ownerId, collectionId, ref.offerId);
  await markListingContentChanged(collectionId, ref.offerId);
}
