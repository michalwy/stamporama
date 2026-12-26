import "server-only";
import { collectionDb } from "./db-handles";
import { updateItem, type ItemUpdateInput } from "./holdings/copies";
import { applyItemTagChanges } from "./tags";
import { nextApiReview } from "./auction-review";
import { LIVE_OFFER_STATES } from "./offer-rules";
import { NOT_TRADED_AWAY } from "./trade-exit";
import { isPiece, isPieceKind } from "./piece-valuation";
import type { CopyReviewField } from "./copy-review";
import { NotFoundError } from "./platform/not-found";

// A copy's own fields and its filing, as the agent API edits them (#2985).
//
// #1390 kept the assistant away from copies, and #2551 opened them only for a purchase lot's copies
// still ordered. On 2026-12-11 the collector lifted that for the fields an assistant tidies in bulk —
// **condition, notes, the in collection / for sale / for trade flags, tags, and the location with its
// ref** (filing into a stockbook) — and for nothing else: a copy is not created, deleted, written off,
// sold, moved between documents or re-identified here, and its delivery state never moves.
//
// One write, a narrower door onto the copy form's own (`updateItem`, the item-tag write), with #1626's
// *to review* marker in the same transaction as each change, so no edit is ever visible unmarked.
// Only the collector's *Confirm* (`confirmCopyApiReviews`) takes it off.
//
// **What it refuses**, each a sentence the operations module relays as `invalid_request`:
// - a copy that has **left** — sold, traded away or written off: it is a record of what was;
// - **filing** a copy that is not in hand — still ordered, on its way, or never delivered;
// - a **condition** on a piece (a cover or a fragment has none, #2383), and a condition change on a
//   copy in a **live** listing (pending or active): the listing states the condition it went up with,
//   and what is published is the collector's (the agent never publishes, #711);
// - a **ref** with no location to be read in.
//
// The screen's bulk writer (`bulkUpdateLotItems`) and the copy form's writers stay off the operation
// modules: the boundary test holds them to this door.

/**
 * A write the agent API asked for that this module refuses, in a sentence written for the agent —
 * the operations module relays it as `invalid_request`. Anything else thrown here is a defect.
 */
export class CopyEditRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CopyEditRefusedError";
  }
}

/** What one call may change. Absent leaves a field alone. */
export interface CopyEditChanges {
  readonly conditionId?: string;
  /** Null or blank clears the notes. */
  readonly notes?: string | null;
  readonly inCollection?: boolean;
  readonly forSale?: boolean;
  readonly forTrade?: boolean;
  /** Tags put on, by id — already this collection's (the operations module resolves names). */
  readonly addTagIds?: readonly string[];
  /** Tags taken off, by id. Remove runs before add, as the bulk editor's pass does. */
  readonly removeTagIds?: readonly string[];
  /** An assignable location, or null to take the copy out of storage (its ref goes with it). */
  readonly locationId?: string | null;
  /** The ref inside the location; null or blank clears it. A location changed with no ref sent
   *  clears the old ref, which named a place in the location the copy has left. */
  readonly locationRef?: string | null;
}

/** The delivery states of a copy that is not in hand, so not filed anywhere. */
const NOT_IN_HAND: readonly string[] = ["ordered", "in_transit", "not_delivered"];

const LEFT =
  "This copy has left the collection — sold, traded away or written off — so it is a record of what was, and nothing on this surface changes it.";
const NOT_IN_HAND_REFUSAL = (state: string) =>
  `This copy is not in hand (it is ${state.replace(/_/g, " ")}), so it cannot be filed anywhere yet. Its location is set once it has arrived.`;
const PIECE_CONDITION =
  "This copy is a piece — a cover, a fragment, or several stamps on one piece of paper — and a piece has no condition; it is told by its franking and its faults.";
const LIVE_CONDITION =
  "This copy is in a live listing (pending or active), which went up stating its present condition; changing it is the collector's, in the app, with the listing in front of them.";
const REF_WITHOUT_LOCATION =
  'A ref names a place inside a location, and this copy has none. Send "location" with the ref.';

/** Text that is blank says nothing: stored as null, as the app's own fields store it (ADR-0055). */
function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/**
 * Edit one copy (#2985): only what is sent, each field compared with what the copy holds, so a field
 * sent as it already stands is not a change and is not named. Returns the fields that changed, in
 * the marker's words; empty when nothing did, and nothing is then written — the marker included.
 */
export async function editCopyByApi(
  ownerId: string,
  collectionId: string,
  itemId: string,
  changes: CopyEditChanges
): Promise<CopyReviewField[]> {
  const item = await collectionDb(collectionId).item.findFirst({
    where: { id: itemId, collectionId, collection: { ownerId } },
    select: {
      conditionId: true,
      notes: true,
      inCollection: true,
      forSale: true,
      forTrade: true,
      locationId: true,
      locationRef: true,
      deliveryState: true,
      disposedAt: true,
      stampCount: true,
      format: { select: { pieceKind: true } },
      tags: { select: { tagId: true } },
      apiReviewAt: true,
      apiReviewCreated: true,
      apiReviewFields: true,
    },
  });
  if (!item) throw new NotFoundError("Copy not found or access denied.");

  const held = await collectionDb(collectionId).item.count({
    where: { id: itemId, disposedAt: null, saleLineItems: { none: {} }, ...NOT_TRADED_AWAY },
  });
  if (held === 0) throw new CopyEditRefusedError(LEFT);

  const data: ItemUpdateInput = {};
  const fields: CopyReviewField[] = [];

  if (changes.conditionId !== undefined && changes.conditionId !== item.conditionId) {
    const kind = item.format?.pieceKind ?? null;
    if (isPiece(item.stampCount, isPieceKind(kind) ? kind : null)) {
      throw new CopyEditRefusedError(PIECE_CONDITION);
    }
    const live = await collectionDb(collectionId).offerSetItem.count({
      where: { itemId, offerSet: { offer: { state: { in: [...LIVE_OFFER_STATES] } } } },
    });
    if (live > 0) throw new CopyEditRefusedError(LIVE_CONDITION);
    data.conditionId = changes.conditionId;
    fields.push("condition");
  }

  if (changes.notes !== undefined) {
    const notes = textOrNull(changes.notes);
    if (notes !== textOrNull(item.notes)) {
      data.notes = notes;
      fields.push("notes");
    }
  }

  for (const flag of ["inCollection", "forSale", "forTrade"] as const) {
    const value = changes[flag];
    if (value !== undefined && value !== item[flag]) {
      data[flag] = value;
      fields.push(flag);
    }
  }

  // Tags: the set the copy ends with — remove before add, as the bulk editor's pass — and what of it
  // actually differs from the set it has. A tag named on both sides ends on.
  const current = new Set(item.tags.map((tag) => tag.tagId));
  const final = new Set(current);
  for (const id of changes.removeTagIds ?? []) final.delete(id);
  for (const id of changes.addTagIds ?? []) final.add(id);
  const add = [...final].filter((id) => !current.has(id));
  const remove = [...current].filter((id) => !final.has(id));
  const tagsMoved = add.length > 0 || remove.length > 0;

  // Filing: the location the copy ends in, and the ref read inside it.
  const locationSent = changes.locationId !== undefined;
  const nextLocation = locationSent ? (changes.locationId ?? null) : item.locationId;
  const refSent = changes.locationRef !== undefined;
  const sentRef = textOrNull(changes.locationRef);
  if (refSent && sentRef !== null && nextLocation === null) {
    throw new CopyEditRefusedError(REF_WITHOUT_LOCATION);
  }
  const locationMoves = locationSent && nextLocation !== item.locationId;
  const nextRef =
    nextLocation === null ? null : refSent ? sentRef : locationMoves ? null : textOrNull(item.locationRef);
  const refMoves = nextRef !== textOrNull(item.locationRef);
  if ((locationMoves || refMoves) && nextLocation !== null && NOT_IN_HAND.includes(item.deliveryState)) {
    throw new CopyEditRefusedError(NOT_IN_HAND_REFUSAL(item.deliveryState));
  }
  if (locationMoves) {
    data.locationId = nextLocation;
    fields.push("location");
  }
  if (refMoves) {
    if (nextLocation !== null) {
      // `updateItem` writes the ref only beside a location; restate the location so it lands.
      data.locationId = nextLocation;
      data.locationRef = nextRef;
    }
    fields.push("ref");
  }

  if (tagsMoved) fields.push("tags");
  if (fields.length === 0) return [];

  const review = nextApiReview(item, { kind: "changed", fields }, new Date());
  if (tagsMoved) {
    // The tags and the marker in one transaction, before the other fields: the marker is on the copy
    // from the first moment anything it names is.
    await collectionDb(collectionId).$transaction(async (tx) => {
      await applyItemTagChanges(tx, collectionId, [itemId], { addTagIds: add, removeTagIds: remove });
      await tx.item.update({ where: { id: itemId }, data: review });
    });
  }
  if (Object.keys(data).length > 0) {
    // A move it makes is recorded as *Other change* in the location history (#2277): the history's
    // sources are a database enum, and the marker already says the API made it.
    await updateItem(ownerId, collectionId, itemId, data, { source: "other" }, review);
  }
  return fields;
}
