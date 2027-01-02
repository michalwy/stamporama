import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import {
  type OfferState,
  canTransition,
  isTerminalState,
  requiresSets,
  requiresPrice,
  OPEN_OFFER_STATES,
  isLiveState,
  isAuctionListing,
} from "../offer-rules";
import { approvalStamp } from "../offer-refresh-rules";
import { isPhotoReadinessBlocker } from "../offer-photo-readiness";
import { enqueueOfferPhotoGeneration, offerPhotoStorageRefs } from "../offer-photo-generation";
import { deletePhotoStorageRefs } from "../photos";
import { readOfferCommitments } from "../trade-reservations";
import { describeCommittedCopies } from "../trade-reservation-rules";
import type { JobClass } from "../platform/job-classes";
import { groupPosts, learnOfferListingCategories } from "../platform-module-registry";
import { assertOfferOwner } from "./access";
import { assertNotInAnotherFacebookAuction, offerItemIds } from "./copy-guards";
import { OfferActionBlockedError, transitionVerb } from "./errors";
import { missingPriceField } from "./input";
import { placeInOneLotFacebookPost } from "./one-lot-post";
import { readReadyBlockers } from "./ready-blockers";
import { readSoldElsewhereRefusal } from "./sets";

// The manual lifecycle (preparing → ready → (pending →) active ↔ paused → withdrawn; `sold` is set
// by the sale flow, #166): every move goes through `transitionOffer`, which asks each gate in turn.
// Also what bidding leaves on an offer, and deleting one. The pure state machine is
// `offer-rules.ts`. Split out of `offers.ts` (#3303).

/** Move an offer through its manual lifecycle (preparing → ready → (pending →) active ↔ paused →
 * withdrawn, reversible; #246, #1778). `sold` is owned by the sale flow (#166) and rejected here.
 *
 * Publishing — `ready → active`, or the approval `pending → active` — also stamps the listing date
 * (#320); see the note at the update. Rejection — `pending → ready` — clears the pending link. */
export async function setOfferState(
  ownerId: string,
  collectionId: string,
  offerId: string,
  to: OfferState
): Promise<void> {
  await transitionOffer(ownerId, collectionId, offerId, to, null);
}

/**
 * Withdraw the open offers among `offerIds` inside the caller's transaction (#2289) — the write
 * {@link transitionOffer} makes for `→ withdrawn`, which every open state may take and which asks
 * nothing and runs no hook. For a proposal converted into a sale, whose lots not taken must be
 * withdrawn in the sale's own transaction. An offer no longer open is left as it is.
 */
export async function withdrawOpenOffersTx(tx: DbTransaction, offerIds: readonly string[]): Promise<void> {
  if (offerIds.length === 0) return;
  const now = new Date();
  await tx.offer.updateMany({
    where: { id: { in: [...offerIds] }, state: { in: [...OPEN_OFFER_STATES] } },
    data: {
      state: "withdrawn",
      stateChangedAt: now,
      closedAt: now,
      readyAfterPhotosAt: null,
      readyAfterPhotosRefusal: null,
    },
  });
}

/**
 * Take a Facebook offer that is up back to Ready (#1998): `active | paused → ready`, a move no manual
 * transition offers, since on every other platform a listing that went up stays a listing. On Facebook
 * the collector posts by hand, so a Publish can be a mistake, and a post can vanish from the group —
 * either way the offer is to be as if it had never been published: no listing link, its post text
 * following the template again, no listing date or repost to count days up from, and an auction's
 * recorded bids cleared. Its closing time stays, as on any Ready offer. The post it is a lot of is
 * `facebook-posts.ts`'s to move as one (`takeFacebookPostBackToReady`).
 */
export async function takeFacebookOfferBackToReady(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  await transitionOffer(ownerId, collectionId, offerId, "ready", null, true);
}

/** The state an offer is in, for a caller that routes on it — the owner's offer only. */
export async function readOwnOfferState(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferState> {
  return (await assertOfferOwner(ownerId, collectionId, offerId)).state;
}

/** What {@link markOfferReady} did: the offer is Ready now, or it waits for its photos (#1893). */
export type MarkReadyOutcome = "ready" | "awaiting-photos";

/**
 * **Mark ready** on a Preparing offer (#1893): `preparing → ready`, except that listing photos which
 * are missing, out of date, failed or still rendering are not a refusal but an errand — the
 * generation is queued and the offer turns Ready by itself once the run succeeds
 * ({@link settleReadyAfterPhotos}).
 *
 * Only when the photos are **all** that stands in the way. Everything else the move would be refused
 * on — no set, no price, a set sold elsewhere, a listing precondition, an over-long text, photos not
 * yet checked for symbols — is refused at once, exactly as before, and nothing is generated: a run
 * that could only end in the same refusal is a wait for nothing.
 *
 * Only from Preparing. `pending → ready` is the rejection of a post (#1778), which is a different act
 * with its own path, and it is never what a bulk *Mark ready* means.
 *
 * `as` says who waits for the photos, if it comes to them (#3623).
 */
export async function markOfferReady(
  ownerId: string,
  collectionId: string,
  offerId: string,
  as: JobClass = "soon"
): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (ref.state !== "preparing") {
    throw new OfferActionBlockedError(
      "bad-transition",
      ref.state === "ready"
        ? "This offer is already ready."
        : `Only a Preparing offer can be marked ready — this one is ${ref.state}.`
    );
  }
  return transitionOffer(ownerId, collectionId, offerId, "ready", as);
}

/**
 * The end of a wait {@link markOfferReady} started (#1893), called by the photo worker when a run on
 * this offer ends — `failure` is the run's error, null when it succeeded. A no-op for an offer that
 * is not waiting.
 *
 * The wait is claimed first, so it ends once whatever calls this. A succeeded run then asks the
 * **whole** gate again through {@link setOfferState}, never only the photos: anything changed while
 * the images were rendering — a price cleared, a set sold elsewhere, a set added that put the new
 * images out of date at once — refuses the move, and the refusal is kept on the offer in its own
 * words. An offer that left Preparing meanwhile is left alone; leaving it cleared the wait already.
 *
 * A failure can be settled in the transaction that records it, `db`.
 */
export async function settleReadyAfterPhotos(
  collectionId: string,
  offerId: string,
  failure: string | null,
  db: DbTransaction = collectionDb(collectionId)
): Promise<void> {
  const { count } = await db.offer.updateMany({
    where: { id: offerId, collectionId, readyAfterPhotosAt: { not: null } },
    data: { readyAfterPhotosAt: null },
  });
  if (count === 0) return;
  const offer = await db.offer.findUnique({
    where: { id: offerId, collectionId },
    select: { state: true, collection: { select: { ownerId: true } } },
  });
  if (!offer || offer.state !== "preparing") return;
  let refusal: string | null = null;
  if (failure !== null) {
    refusal = `The listing photos could not be generated: ${failure}`;
  } else {
    try {
      await setOfferState(offer.collection.ownerId, collectionId, offerId, "ready");
    } catch (e) {
      refusal = e instanceof Error ? e.message : "The offer could not be marked ready.";
    }
  }
  if (refusal !== null) {
    await db.offer.updateMany({
      where: { id: offerId, collectionId, state: "preparing" },
      data: { readyAfterPhotosRefusal: refusal.slice(0, 1000) },
    });
  }
}

/**
 * The one lifecycle move, with the gate (#418/#311) and every other refusal in one place.
 * `photosAs` is {@link markOfferReady}'s, null for every other move: a ready gate that fails on the photos alone is not
 * thrown but turned into a queued generation, and every check after the gate still runs first, so a
 * missing price is refused before anything is queued. `takeDown` is
 * {@link takeFacebookOfferBackToReady}'s: the one way from a Facebook offer that is up to Ready.
 */
async function transitionOffer(
  ownerId: string,
  collectionId: string,
  offerId: string,
  to: OfferState,
  photosAs: JobClass | null,
  takeDown = false
): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (to === "sold") {
    throw new OfferActionBlockedError("bad-transition", "An offer is marked sold by recording a sale, not directly.");
  }
  if (takeDown) {
    if (!ref.facebookGroupId || (ref.state !== "active" && ref.state !== "paused")) {
      throw new OfferActionBlockedError(
        "bad-transition",
        `Only a Facebook offer that is up goes back to Ready this way — this one is ${ref.state}.`
      );
    }
  } else if (!canTransition(ref.state, to)) {
    throw new OfferActionBlockedError("bad-transition", `Cannot move an offer from ${ref.state} to ${to}.`);
  }
  // Marking an offer ready or publishing it (Activate, #188/#246): it must actually list something.
  if (requiresSets(to)) {
    const setCount = await collectionDb(collectionId).offerSet.count({ where: { offerId } });
    if (setCount === 0) {
      const verb = transitionVerb(to);
      throw new OfferActionBlockedError("empty", `Add at least one set before ${verb}.`);
    }
  }
  // An offer still being prepared may not move on while it holds a set sold elsewhere (#1876): it
  // would be marked ready, submitted or published offering a copy that has gone. Asked on all three
  // steps out of `preparing` / `ready`, before the ready gate, so the refusal names the one fix.
  // Not on the approval or the rejection of a pending post — that offer is live, flagged red beside
  // the active ones, and refusing either would leave the record claiming what the platform did not.
  const soldElsewhere = await readSoldElsewhereRefusal(collectionId, offerId, ref.state, to);
  if (soldElsewhere) throw new OfferActionBlockedError("sold-elsewhere", soldElsewhere);
  // Marking it ready is also where the listing preconditions (#418) and the listing photos (#311)
  // are asked — see {@link readReadyBlockers} for why here and nowhere else in the lifecycle. Not on
  // a rejection (`pending → ready`, #1778): the offer was ready when it was submitted, and refusing to
  // record that a post came back would leave it claiming a submission the platform has turned down.
  //
  // Photos alone are what {@link markOfferReady} turns into a queued run (#1893); the moment they
  // share the gate with anything else, the whole refusal stands and nothing is generated.
  //
  // Nor on taking a Facebook post that is up back to Ready (#1998), for the same reason: the offer was
  // ready when it went up, and the post it went up in is a mistake or gone either way.
  let photosFor: JobClass | null = null;
  if (to === "ready" && ref.state !== "pending" && !takeDown) {
    const blockers = await readReadyBlockers(collectionId, offerId);
    if (blockers.length > 0 && blockers.every(isPhotoReadinessBlocker)) photosFor = photosAs;
    if (blockers.length > 0 && !photosFor) {
      throw new OfferActionBlockedError(
        "listing-preconditions",
        `This offer is not ready to be listed yet: ${blockers.map((b) => b.message).join(" ")}`
      );
    }
  }
  // Going live is where the trade reservation is asked (#639), and only there: a copy promised in an
  // agreed trade must not also be sold out from under the promise. `preparing` and `ready` are not
  // gated on it — an offer being assembled competes for nothing, and a collector may perfectly well
  // prepare the listing they will post the day the trade falls through. Submitting a listing for
  // approval is going live (#1778): the administrator can approve it at any moment.
  if (isLiveState(to)) {
    const committed = await readOfferCommitments(collectionId, offerId);
    if (committed.length > 0) {
      throw new OfferActionBlockedError("trade-committed", describeCommittedCopies(committed));
    }
    // …and, on a Facebook auction, whether another one that is up holds any of its copies
    // (ADR-0061 §5). Composition already refuses them; this is the other door — two drafts of the
    // same stamps, the first of which went up after the second was assembled.
    await assertNotInAnotherFacebookAuction(
      collectionId,
      { id: offerId, facebookGroupId: ref.facebookGroupId },
      await offerItemIds(collectionId, offerId)
    );
  }
  // The same two targets also need an asking price (#336): an offer with no price is not prepared,
  // and publishing one is never intentional. On an auction the figure that has to exist is the
  // **starting** price (#449) — the current one is an observation, and an auction that is up with
  // nobody bidding has none to make — so that is what is asked for, in the auction's own words.
  if (requiresPrice(to)) {
    const verb = transitionVerb(to);
    const row = await collectionDb(collectionId).offer.findUnique({
      where: { id: offerId, collectionId },
      select: { price: true, startingPrice: true },
    });
    const missing = row
      ? missingPriceField(
          ref.listingType,
          to,
          row.price.toFixed(2),
          row.startingPrice?.toFixed(2) ?? null
        )
      : "asking price";
    if (missing) {
      throw new OfferActionBlockedError("unpriced", `Set ${aOrAn(missing)} before ${verb}.`);
    }
  }
  // Publishing (#320): `ready → active` is the moment the listing actually goes live, so it stamps
  // the listing date. It is the one transition that does, with the approval of a pending one beside
  // it — resuming a paused offer is not a first publication, and going back to `preparing` is not one
  // either.
  //
  // An offer *created* directly as `active` (#257) never passes through here, so the date the
  // collector typed in the creation dialog is left exactly as entered. The stamp is a starting
  // value, not a lock: the header form edits it afterwards like any other field.
  //
  // A listing that waited for approval (#1778) goes up when it is **approved**, so that is the
  // moment that stamps the date — submitting it put it in front of an administrator, not of buyers.
  // But the content went out at submission, so *that* is the moment the drift flag clears: a change
  // made while it waited is a change the approval will not carry.
  //
  // A **repost** that waited for approval (#1779) is approved the same way, but it was listed long
  // before: its first listing date stays, and the approval is its last posting instead — the moment
  // a quick buy's refresh count starts again ({@link approvalStamp}).
  if (photosFor) {
    await awaitPhotosThenReady(ownerId, collectionId, offerId, photosFor);
    return "awaiting-photos";
  }
  const publishing = (ref.state === "ready" || ref.state === "pending") && to === "active";
  const submitting = ref.state === "ready" && (to === "active" || to === "pending");
  let stamp: Prisma.OfferUpdateInput = {};
  if (publishing) {
    const listed =
      ref.state === "pending"
        ? ((await collectionDb(collectionId).offer.findUnique({ where: { id: offerId, collectionId }, select: { listingDate: true } }))
            ?.listingDate ?? null)
        : null;
    stamp =
      approvalStamp(listed) === "listingDate" ? { listingDate: todayUtcDate() } : { lastPostedAt: new Date() };
  }
  // A rejection (`pending → ready`) takes the pending link with it: it led to a post the platform
  // turned down, and a Ready offer carrying a listing link would be a false record of a listing.
  // Taking a post that is up back to Ready (#1998) takes the link for the same reason, and with it
  // what the time up was counted from — publishing again is a first Publish — and an auction's
  // recorded bids, which were bids on a post that is a mistake or gone.
  const rejecting = (ref.state === "pending" && to === "ready") || takeDown;
  const takenDown: Prisma.OfferUpdateInput = takeDown
    ? {
        listingDate: null,
        lastPostedAt: null,
        ...(isAuctionListing(ref.listingType)
          ? { price: "0", priceCheckedAt: null, bidderCount: null, inActiveBidding: false, biddingNoticeAt: null }
          : {}),
      }
    : {};
  // An offer back in Ready or Preparing is not up, so its Facebook post text follows the template
  // again until it is published anew (#1800).
  const unpublishing = to === "ready" || to === "preparing";
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: {
      state: to,
      // Every change of state restarts its age (#1811) — `canTransition` admits no move to itself.
      stateChangedAt: new Date(),
      // When the listing closed (#512). Only `withdrawn` is reachable by hand — `sold` is the sale
      // flow's (#166) — and only the sweep that purges a closed offer's generated images reads it.
      ...(isTerminalState(to) ? { closedAt: new Date() } : {}),
      ...stamp,
      // Publication is the live listing and the record agreeing by definition (#542), so an offer
      // goes up unflagged whatever it carried while being prepared. It is the **only** transition
      // that clears the flag: resuming a paused listing puts the same entry back in front of buyers
      // and rewrites nothing, so a change made during the pause is still a change nobody pushed.
      ...(submitting ? { listingContentChangedAt: null } : {}),
      ...(rejecting ? { url: null, colnectSaleId: null } : {}),
      ...takenDown,
      ...(unpublishing ? { facebookPostSnapshot: Prisma.DbNull } : {}),
      // Any move ends a wait for the photos (#1893) and the reason the last one failed: the offer is
      // no longer the Preparing offer either was about.
      readyAfterPhotosAt: null,
      readyAfterPhotosRefusal: null,
    },
  });
  // Going up — Pending or Active, whichever comes first — is publication: its post text is frozen as
  // it reads now (#1800), only where none is frozen yet — approving a pending post or resuming a
  // paused one puts up nothing new. A Facebook offer has had its post since it was made (#2116); the
  // placement is a no-op kept so nothing ever goes up in no post (#1989).
  if (ref.facebookGroupId && isLiveState(to)) {
    await placeInOneLotFacebookPost(collectionId, offerId);
    await (await groupPosts()).freezePostText(collectionId, [offerId], { onlyUnfrozen: true });
  }

  // What the Allegro category register learns from is an offer **finished being prepared** (#494),
  // not one already listed.
  //
  // ADR-0026 §5 originally said "on a successful publish", and #477 read that literally. It is the
  // wrong moment for the way a collection is actually worked: offers are prepared in a run of ten or
  // twenty and published later, sometimes days later, so a register that only learns at publication
  // asks the same question twenty times and answers it the day after it stopped mattering. `ready` is
  // the point the collector has said what these stamps are, which is the only claim a lesson makes.
  //
  // It is still learning from a **decision, never from a draft**: an offer left in `preparing` teaches
  // nothing, and a category corrected on a `ready` offer is re-taught the next time it passes through
  // here — or corrected directly in Settings → Allegro, which exists so that a wrong lesson never
  // needs a wrong listing to fix it.
  //
  // Recorded on the transition rather than in each listing path for the reason that has not changed:
  // the API publish (#477), the Assistant's write-back (#412) and a URL pasted in by hand all reach
  // their state through here, and a lesson recorded per path is one a new path forgets.
  if (to === "ready") {
    // Allegro's register, then — the same moment on Delcampe (#609), and the reasoning above applies
    // to it with more force: a Delcampe listing goes up as a CSV uploaded days after the offer was
    // described, so a register that learned at publication would answer the question long after it
    // stopped mattering.
    await learnOfferListingCategories(collectionId, offerId);
  }
  return "ready";
}

/**
 * Start the wait {@link markOfferReady} asked for (#1893): mark the offer as waiting, then queue the
 * generation — a no-op when a run is already queued or in flight, which the wait simply joins.
 *
 * The mark is written **before** the run is queued, so a run cannot finish unseen between the two.
 * A run that finished between the gate's read and the mark is answered by queueing a fresh one, which
 * ends the wait in its turn; an extra render is the price of never waiting forever. A run that
 * cannot be queued at all takes the mark back and refuses in its own words.
 */
async function awaitPhotosThenReady(
  ownerId: string,
  collectionId: string,
  offerId: string,
  as: JobClass
): Promise<void> {
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: { readyAfterPhotosAt: new Date(), readyAfterPhotosRefusal: null },
  });
  try {
    await enqueueOfferPhotoGeneration(ownerId, collectionId, offerId, as);
  } catch (e) {
    await collectionDb(collectionId).offer.update({ where: { id: offerId, collectionId }, data: { readyAfterPhotosAt: null } });
    throw e;
  }
}

/** "an asking price" / "a starting price" — the article a missing-figure message needs. */
function aOrAn(field: string): string {
  return `${/^[aeiou]/i.test(field) ? "an" : "a"} ${field}`;
}

/** Today at UTC midnight — the shape `Offer.listingDate` (`@db.Date`) stores, matching how
 *  {@link parseOfferDate} normalizes a typed `YYYY-MM-DD`. */
function todayUtcDate(): Date {
  return new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** Set (or clear) "in active bidding" (#215): an auction-platform offer that has received a bid,
 * committing the collector before the sale is actually recorded. Independent axis from `state` —
 * no transition rules, freely revertible (the auction can still fail to close). Only meaningful on
 * a live (`active`) offer; setting it elsewhere is a no-op guard, not an error, since the collector
 * may toggle it around other lifecycle changes. */
export async function setOfferInActiveBidding(
  ownerId: string,
  collectionId: string,
  offerId: string,
  value: boolean
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (value && ref.state !== "active") {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active offer can be marked in active bidding."
    );
  }
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    // Clearing the flag clears any unread notice with it (#481): the collector is answering the very
    // thing it was raised to tell them, and a notice outliving its subject is a row about nothing.
    // Marking it by hand raises none — it is not news to the person who just did it.
    data: { inActiveBidding: value, biddingNoticeAt: null },
  });
}

/**
 * Mark the "we flagged this for you" notice as seen (#481).
 *
 * Opening the offer *is* the acknowledgement — the notification points at exactly this screen, and
 * asking for a second click to confirm having read it would be a second click for nothing. Nothing
 * else changes: the flag, the bid and the bidder count stay exactly as the sync left them.
 */
export async function acknowledgeOfferBiddingNotice(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  await collectionDb(collectionId).offer.updateMany({
    // `updateMany` so that acknowledging one that is already read is a no-op rather than a write:
    // the screen fires this on open, and two tabs open on one offer must not be two updates.
    where: { id: offerId, collectionId, biddingNoticeAt: { not: null } },
    data: { biddingNoticeAt: null },
  });
}

/** Delete an offer and all its sets (the underlying copies are untouched). Blocked when any set
 * has sold — the sale record must survive (`sale_line.offerSetId` is `Restrict`). */
export async function deleteOffer(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const soldSets = await collectionDb(collectionId).saleLine.count({ where: { offerSet: { offerId } } });
  if (soldSets > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This offer has sold sets and cannot be deleted. Withdraw it instead."
    );
  }
  // A lot leaves its post first, so the lots after it move up and a post left with none goes (#1544,
  // #2116) — the key alone would leave a gap in the numbering, or a post of no lot.
  const { facebookPostId: postId } = await collectionDb(collectionId).offer.findUniqueOrThrow({
    where: { id: offerId, collectionId },
    select: { facebookPostId: true },
  });
  const posts = await groupPosts();
  const files = await collectionDb(collectionId).$transaction(async (tx) => {
    // Its images (#311) hang off the offer: the cascade drops their rows, never the files. They go
    // once this has committed (#3798) — a set sold since the check above refuses the delete.
    const files = await offerPhotoStorageRefs(tx, offerId);
    await posts.detachLot(tx, offerId);
    await tx.offer.delete({ where: { id: offerId, collectionId } });
    return files;
  });
  await deletePhotoStorageRefs(files);
  // A post left with one lot is laid out as text, so that lot's captioned photo goes too (#1861).
  if (postId) await posts.syncLotPhotos(collectionId, postId);
  await posts.pruneLotPhotos(collectionId);
}
