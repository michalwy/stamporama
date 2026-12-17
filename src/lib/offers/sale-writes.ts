// An offer's (`Offer`) writes on behalf of a sale or a proposal (#3310, ADR-0092): the offers
// module owns the offer table, so the sales module (`sales/sale-core.ts`, `proposals.ts`,
// `proposal-handout.ts`) decides *what* happens to an offer — which ones sold out, which open again
// when a sale lets go of them, which are a proposal's lots and under which number — and calls these
// to write it. A proposal made from a Facebook post follows the post's lots through the same
// functions (`post-proposal-lots.ts`, `facebook-posts.ts`, #3311).
//
// Each takes the caller's transaction: every one of these writes is a step of a sale's or a
// proposal's own transaction, and stands or falls with it. None of them checks ownership, a
// proposal's status or what a sale still holds; the caller has done that before it calls, exactly
// as it did when the writes were inline. `withdrawOpenOffersTx` (`lifecycle.ts`) is the same kind of
// function, kept beside the transition it mirrors.

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "../db";

// ---------------------------------------------------------------------------
// What a sale does to the offers it sells
// ---------------------------------------------------------------------------

/**
 * Flip an offer to `sold`, once every set has sold through it (#166) — the caller has asked that.
 *
 * `closedAt` (#512) is stamped with the state, as it is on a withdrawal: it is what the
 * generated-photo purge measures the grace period from. The sale also **resolves the bidding**
 * (#215, #469), so the flag goes down in the same write.
 *
 * `listingLeftUp` says the listing is still up on its own platform (#2343) — the offer sold out
 * through a sale on another one — and stamps `listingToCloseAt`, the Needs action flag that asks the
 * collector to close it there. Every other flip writes null, so a stamp left from an earlier sale
 * taken back cannot outlive it.
 */
export async function markOfferSoldTx(
  tx: DbTransaction,
  offerId: string,
  now: Date,
  options: { listingLeftUp: boolean }
): Promise<void> {
  await tx.offer.update({
    where: { id: offerId },
    data: {
      state: "sold",
      stateChangedAt: now,
      inActiveBidding: false,
      closedAt: now,
      listingToCloseAt: options.listingLeftUp ? now : null,
    },
  });
}

/**
 * Open again the offers a sale had closed (`sold`), now that the sale no longer holds them: `active`,
 * with `closedAt` (#512) cleared, which takes them back out of the generated-photo purge's reach.
 *
 * A lot sold **before its Facebook post went up** (#2560) is withdrawn instead (settled with the
 * collector on 2026-11-17): it never went up, and its post may have gone up without it since, which
 * is no longer edited — its stamps are listed again in a new offer. It stays in its post, closed, so
 * nothing of it goes up there either way.
 */
export async function reopenSoldOffersTx(
  tx: DbTransaction,
  offerIds: readonly string[],
  now: Date
): Promise<void> {
  if (offerIds.length === 0) return;
  await tx.offer.updateMany({
    where: {
      id: { in: [...offerIds] },
      state: "sold",
      facebookPostId: { not: null },
      facebookPostSnapshot: { equals: Prisma.DbNull },
    },
    data: { state: "withdrawn", stateChangedAt: now, closedAt: now, listingToCloseAt: null },
  });
  await tx.offer.updateMany({
    where: { id: { in: [...offerIds] }, state: "sold" },
    data: { state: "active", stateChangedAt: now, closedAt: null, listingToCloseAt: null },
  });
}

/** Withdraw the offers among `offerIds` that a sale had closed (`sold`) — a cancelled sale's lots
 *  the collector chose not to list again. An offer no longer `sold` is left as it is. */
export async function withdrawSoldOffersTx(
  tx: DbTransaction,
  offerIds: readonly string[],
  now: Date
): Promise<void> {
  await tx.offer.updateMany({
    where: { id: { in: [...offerIds] }, state: "sold" },
    data: { state: "withdrawn", stateChangedAt: now, closedAt: now, listingToCloseAt: null },
  });
}

// ---------------------------------------------------------------------------
// An offer as a lot of a proposal
// ---------------------------------------------------------------------------

/** Make an offer a lot of a proposal, under `lotNo`. A pick is the buyer's of this proposal
 *  (#2601): none follows an offer in from anywhere. */
export async function placeOfferInProposalTx(
  tx: DbTransaction,
  offerId: string,
  proposalId: string,
  lotNo: number
): Promise<void> {
  await tx.offer.update({
    where: { id: offerId },
    data: { proposalId, proposalLotNo: lotNo, proposalPickedAt: null },
  });
}

/** Give a proposal's lot another number (#2288). The unique index is checked row by row, so a
 *  renumbering goes through negatives first — the caller's loop. */
export async function setProposalLotNoTx(
  tx: DbTransaction,
  offerId: string,
  lotNo: number
): Promise<void> {
  await tx.offer.update({ where: { id: offerId }, data: { proposalLotNo: lotNo } });
}

/** Take one lot out of its proposal: the offer stays, and loses its lot number and its pick
 *  (#2601). Returns how many rows it wrote — 0 when the offer is not a lot of that proposal in
 *  that collection. */
export async function takeOfferOutOfProposalTx(
  tx: DbTransaction,
  lot: { offerId: string; collectionId: string; proposalId: string }
): Promise<number> {
  const { count } = await tx.offer.updateMany({
    where: { id: lot.offerId, collectionId: lot.collectionId, proposalId: lot.proposalId },
    data: { proposalId: null, proposalLotNo: null, proposalPickedAt: null },
  });
  return count;
}

/** Stop these offers naming their proposal — the lots that stay when a proposal is deleted
 *  (#2641). Their lot numbers and the buyer's picks go too (#2601). */
export async function detachOffersFromProposalTx(
  tx: DbTransaction,
  offerIds: readonly string[]
): Promise<void> {
  await tx.offer.updateMany({
    where: { id: { in: [...offerIds] } },
    data: { proposalId: null, proposalLotNo: null, proposalPickedAt: null },
  });
}

/** Stop the lots of these proposals naming them, but for the offers in `except` — a declined
 *  proposal deleted with the Facebook post it was made from (#2643), whose lots still in the post
 *  go with the post. Lot numbers and picks go too (#2601). */
export async function detachProposalsLotsTx(
  tx: DbTransaction,
  proposalIds: readonly string[],
  options: { except: readonly string[] }
): Promise<void> {
  await tx.offer.updateMany({
    where: { proposalId: { in: [...proposalIds] }, id: { notIn: [...options.except] } },
    data: { proposalId: null, proposalLotNo: null, proposalPickedAt: null },
  });
}

/** Delete the lots that go with a deleted proposal (#2641). Every image an offer owns goes with
 *  its row by cascade, never its file: the caller reads those first and deletes them once its
 *  transaction is in. */
export async function deleteProposalLotsTx(
  tx: DbTransaction,
  offerIds: readonly string[]
): Promise<void> {
  await tx.offer.deleteMany({ where: { id: { in: [...offerIds] } } });
}

/** Record or clear the buyer's pick of a lot (#2601): when it was first ticked, or null. */
export async function setProposalLotPickedAtTx(
  tx: DbTransaction,
  offerId: string,
  pickedAt: Date | null
): Promise<void> {
  await tx.offer.update({ where: { id: offerId }, data: { proposalPickedAt: pickedAt } });
}
