import "server-only";
import { atLeastMinimum } from "../price-floor";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { describePartialEstimate } from "../offer-price-table";
import { type OfferListingType, isAuctionListing, pricingReadyFor } from "../offer-rules";
import { countsForRefresh, lastPostedOn } from "../offer-refresh-rules";
import { groupPosts } from "../platform-module-registry";
import { assertOfferOwner } from "./access";
import { OfferActionBlockedError } from "./errors";
import { resolveColnectSaleId } from "./input";
import { setOfferState } from "./lifecycle";
import { readPrepareOffers } from "./prepare";
import { readPublishPhotoHold } from "./ready-blockers";
import { patchOffer } from "./update";

// The Prepare (Listing) screen's writes (#1894): filling prices from a figure, clearing them,
// publishing, recording that a listing went up, and reposting a quick buy. The screen's reads are in
// `prepare.ts`. Split out of `offers.ts` (#3303).

/** Which figure a bulk *Use … price* gives an offer: its Estimated value (#1894) or its Cost (#2826). */
export type PriceFigureSource = "estimated" | "cost";

/**
 * *Use estimated price* (#1894) and *Use cost as price* (#2826): each of these offers that has **no
 * stated price yet** takes its Estimated value (#1829) or its Cost (#378) — the figure the price table
 * shows, computed now rather than taken from the screen — **raised to the platform's minimum price**
 * where it falls below it (the owner, 2026-12-06). The stated figure is the asking price of a quick
 * buy and the starting price of an auction (#449), through {@link patchOffer} as a click on the table
 * writes it.
 *
 * An offer that has since been given a price is left as it is and named, as is one with no figure to
 * take; refusals are collected per offer (#323), never thrown for the batch. `raised` names the
 * offers that were given the minimum instead of their figure.
 */
export async function applyFigurePrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  source: PriceFigureSource
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[]; raised: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await readPrepareOffers(ownerId, collectionId, offerIds);
  const found = new Map(offers.map((o) => [o.id, o]));
  const succeeded: string[] = [];
  const raised: string[] = [];
  const skipped: { offerId: string; message: string }[] = [];
  for (const offerId of offerIds) {
    const offer = found.get(offerId);
    if (!offer) {
      skipped.push({ offerId, message: "Not being prepared any more." });
      continue;
    }
    const auction = isAuctionListing(offer.listingType);
    if (pricingReadyFor(offer.listingType, "ready", offer.price, offer.startingPrice)) {
      skipped.push({ offerId, message: `Already has ${auction ? "a starting price" : "a price"}.` });
      continue;
    }
    const figure = source === "estimated" ? offer.suggestedPrice : offer.costPrice;
    if (figure === null) {
      skipped.push({
        offerId,
        message:
          source === "estimated"
            ? offer.estimatePartial
              ? `No estimated value to use — only ${describePartialEstimate(offer.estimatePartial)} have a catalogue value.`
              : "No estimated value to use — its copies carry no catalogue value."
            : offer.costUnconvertible
              ? `No cost to use — no exchange rate converts it into ${offer.currency}.`
              : "No cost to use — none of its copies has a known cost.",
      });
      continue;
    }
    const { price, raised: wasRaised } = atLeastMinimum(figure, offer.platformMinimumPrice);
    try {
      await patchOffer(ownerId, collectionId, offerId, auction ? { startingPrice: price } : { price });
      succeeded.push(offerId);
      if (wasRaised) raised.push(offerId);
    } catch (e) {
      skipped.push({ offerId, message: e instanceof Error ? e.message : "Failed to set the price." });
    }
  }
  return { succeeded, skipped, raised };
}

/**
 * *Clear prices* on the Listing screen (#3041, the owner 2026-12-12): each of these offers being
 * prepared loses its stated price — the asking price of a quick buy, the starting price of an auction
 * (#449) — through {@link patchOffer}, as emptying the row's price field does, so a batch can be priced
 * again from nothing. Only the app's figure changes; nothing is sent anywhere. A Ready offer keeps its
 * price (a ready offer must have one, #336) and is named, as is one with no price to clear; refusals
 * are collected per offer (#323), never thrown for the batch.
 */
export async function clearOfferPrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: { id: true, state: true, listingType: true, price: true, startingPrice: true },
  });
  const found = new Map(offers.map((o) => [o.id, o]));
  const succeeded: string[] = [];
  const skipped: { offerId: string; message: string }[] = [];
  for (const offerId of offerIds) {
    const offer = found.get(offerId);
    if (!offer || (offer.state !== "preparing" && offer.state !== "ready")) {
      skipped.push({ offerId, message: "Not being prepared any more." });
      continue;
    }
    const listingType = offer.listingType as OfferListingType;
    const auction = isAuctionListing(listingType);
    if (!pricingReadyFor(listingType, "ready", offer.price.toFixed(2), offer.startingPrice?.toFixed(2) ?? null)) {
      skipped.push({ offerId, message: `Has no ${auction ? "starting price" : "price"} to clear.` });
      continue;
    }
    if (offer.state === "ready") {
      skipped.push({ offerId, message: "Ready offers keep their price — send it back to Preparing to clear it." });
      continue;
    }
    try {
      await patchOffer(ownerId, collectionId, offerId, auction ? { startingPrice: null } : { price: "0.00" });
      succeeded.push(offerId);
    } catch (e) {
      skipped.push({ offerId, message: e instanceof Error ? e.message : "Failed to clear the price." });
    }
  }
  return { succeeded, skipped };
}

/** {@link applyFigurePrices} at the Estimated value — *Use estimated price* everywhere it is offered. */
export async function applyEstimatedPrices(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<{ succeeded: string[]; skipped: { offerId: string; message: string }[]; raised: string[] }> {
  return applyFigurePrices(ownerId, collectionId, offerIds, "estimated");
}

/**
 * Publish a prepared offer (#322): record the listing URL the platform gave back, then move
 * `ready → active`, which stamps the listing date (#320).
 *
 * The same step serves a listing that has to **wait for approval** (#1778), at both ends of the wait:
 * `ready → pending` records the link to the pending post, and `pending → active` — the approval —
 * records the final link in its place. Every one of them is a moment the platform hands over an
 * address, which is why they are one function rather than three.
 *
 * The URL is written **after** the transition so a refused publication — an offer that lost its last
 * set, or its price — leaves nothing behind: a listing URL on an offer that never went live would be
 * a false record of a live listing. `null` clears the field, and a listing may legitimately have no
 * URL yet (the platform hands one out only once the listing is approved); the header stays editable
 * afterwards either way.
 */
export async function publishOffer(
  ownerId: string,
  collectionId: string,
  offerId: string,
  url: string | null,
  to: "active" | "pending" = "active"
): Promise<void> {
  // Asked **before** the transition (#696), even though `patchOffer` asks it again on the way in: a
  // collision refused after the offer had already gone Active would leave a live listing with no
  // address recorded on it, which is the very thing the URL-after-transition order exists to avoid.
  await assertOfferOwner(ownerId, collectionId, offerId);
  await resolveColnectSaleId(collectionId, offerId, url);
  const photoHold = await readPublishPhotoHold(collectionId, offerId);
  if (photoHold) throw new OfferActionBlockedError("photos-generating", photoHold);
  await setOfferState(ownerId, collectionId, offerId, to);
  await patchOffer(ownerId, collectionId, offerId, { url });
}

/** What recording a listing did, so the caller can say so rather than guess (#412). */
export type OfferListedOutcome = "activated" | "url-recorded" | "unchanged";

/**
 * Record that this offer has been listed at `url` (#412) — the write-back behind the Assistant's
 * capture of the sale URL, and the one place the platform's own answer reaches the record.
 *
 * It is `publishOffer` with **one** difference: it is idempotent. The URL comes back once but may be
 * delivered twice — the page that handed the offer over publishes it when it is still on screen, and
 * the extension posts it when no page took the answer, both by design — so arriving second must be a
 * no-op and not a refusal.
 *
 *   • `ready` → publish exactly as the workspace does: transition first (which stamps the listing
 *     date, #320), then the URL, so a refused publication leaves no listing URL behind.
 *   • already `active` → the listing is already live. A **blank** URL is filled in, because that is
 *     the field this exists to save from being pasted by hand; one that is already recorded is left
 *     alone, since a URL on the record was either put there by the collector or by this same capture.
 *   • `pending` (#1778) → the same as `active`: a blank link is filled in, and nothing is approved —
 *     an address coming back says the listing was submitted, not that anybody accepted it.
 *   • anything else → refused. A paused, sold or preparing offer is not something a marketplace
 *     submission may quietly take live.
 */
export async function recordOfferListed(
  ownerId: string,
  collectionId: string,
  offerId: string,
  url: string
): Promise<OfferListedOutcome> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new OfferActionBlockedError("no-url", "A listing URL is required.");
  }
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);

  if (ref.state === "ready") {
    await publishOffer(ownerId, collectionId, offerId, trimmed);
    return "activated";
  }
  if (ref.state === "active" || ref.state === "pending") {
    const row = await collectionDb(collectionId).offer.findUnique({ where: { id: offerId, collectionId }, select: { url: true } });
    if (row?.url) return "unchanged";
    await patchOffer(ownerId, collectionId, offerId, { url: trimmed });
    return "url-recorded";
  }
  throw new OfferActionBlockedError(
    "bad-transition",
    `This offer is ${ref.state}, so a listing cannot be recorded against it.`
  );
}

/**
 * Post a quick buy again (#1718): the same offer, a new link. The collector has deleted the stale
 * post and put it up afresh; the offer keeps its number — so `{offer}` (#1694) and what buyers quote
 * still match — and its copies stay where they are. What moves on is the address, recorded as the
 * listing link, and *last posted*, which restarts the refresh count. The link it had, with the dates
 * it was up, goes into the offer's history; the first listing date is left as it was, since time to
 * sale is counted from it.
 *
 * Only an **active quick buy**: an auction ends of its own accord, and a paused listing is in front
 * of nobody. A lot of a Facebook post takes **every active quick-buy lot of that post** with it
 * (decided with the collector, 2026-10-09) — they are one post, so one repost — and an auction lot
 * beside them is left alone.
 *
 * A repost puts the current content in front of buyers, so it clears the changed-since-listed flag
 * (#542) as a first publication does.
 *
 * `to` is `pending` when the new post went to the group's administrator rather than straight up
 * (#1779), as a first post can: each listing goes back to Pending carrying the pending post's link,
 * and *last posted* is left for the approval to write — the refresh count starts when buyers can see
 * the post, not when it was sent. Approving it is the ordinary approval (`setOfferState`), which
 * keeps the first listing date of a listing already listed.
 */
export async function repostOffer(
  ownerId: string,
  collectionId: string,
  offerId: string,
  url: string,
  to: "active" | "pending" = "active"
): Promise<{ reposted: number }> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new OfferActionBlockedError("no-url", "Paste the link of the new post.");
  }
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (!countsForRefresh(ref)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active quick buy is posted again — an auction ends of its own accord."
    );
  }
  const own = await collectionDb(collectionId).offer.findUniqueOrThrow({
    where: { id: offerId, collectionId },
    select: { facebookPostId: true },
  });
  const listings = await collectionDb(collectionId).offer.findMany({
    where: own.facebookPostId
      ? { facebookPostId: own.facebookPostId, state: "active", listingType: "fixed" }
      : { id: offerId },
    select: { id: true, url: true, listingDate: true, lastPostedAt: true },
  });
  // The listing's own id follows its address (#696), as on every URL write. A post of several lots
  // is a Facebook post, whose link names no Colnect sale; one that did would be refused by the
  // unique index rather than written to several offers.
  const colnectSaleId = await resolveColnectSaleId(collectionId, offerId, trimmed);
  const now = new Date();
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.offerPosting.createMany({
      data: listings.map((listing) => ({
        offerId: listing.id,
        url: listing.url,
        postedAt: lastPostedOn(listing.listingDate, listing.lastPostedAt),
        endedAt: now,
      })),
    });
    await tx.offer.updateMany({
      where: { id: { in: listings.map((listing) => listing.id) }, collectionId },
      data: {
        url: trimmed,
        colnectSaleId,
        listingContentChangedAt: null,
        ...(to === "pending" ? { state: "pending", stateChangedAt: now } : { lastPostedAt: now }),
      },
    });
  });
  // A repost is a new publication (#1800): what went up again is the current template and figures —
  // the text the repost dialog showed — and that is what is frozen now, in place of the old post's.
  await (await groupPosts()).freezePostText(
    collectionId,
    listings.map((listing) => listing.id),
    { onlyUnfrozen: false }
  );
  return { reposted: listings.length };
}
