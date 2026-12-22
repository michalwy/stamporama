import "server-only";
import { collectionDb } from "../db-handles";
import { isTerminalState, requiresPrice, hasPrice, isAuctionListing } from "../offer-rules";
import { sentProposalLotRefusal } from "../proposal-rules";
import { headerChangeIsDrift, isListedState } from "../offer-listing-drift";
import { clearListingContentChanged, markListingContentChanged } from "../offer-listing-sync";
import { normalizeDescriptionFormat } from "../description-format";
import { FACEBOOK_PLATFORM_MODULE } from "../platform-modules";
import type { OfferPhotoConfigInput } from "../offer-photo-config";
import { isFacebookLotPosted } from "../facebook-post-rules";
import { groupPosts } from "../platform-module-registry";
import { assertOfferOwner, assertPlatform } from "./access";
import { OfferActionBlockedError } from "./errors";
import {
  resolveColnectSaleId,
  type OfferInput,
  resolveOfferPricing,
  missingPriceField,
  facebookOrRefuse,
  facebookIncrementFor,
} from "./input";
import { placeInOneLotFacebookPost, syncFollowingPostTitles } from "./one-lot-post";

// Editing an offer: the whole header at once (`updateOffer`), one field at a time (`patchOffer`), its
// photo settings, and the marks a listing sync leaves on it. Split out of `offers.ts` (#3303).

/** Edit an offer's platform / URL / price. Terminal offers (sold / withdrawn) are frozen. Currency
 * is not edited here (#196): it is a per-offer snapshot inherited from the platform at creation, so
 * editing an offer never rewrites it. */
/**
 * The offer as a lot of a **sent** proposal (#2307): the refusal an edit of its title, price, format
 * or platform is answered with, and its opening figure for the header form's comparison — or null when
 * it is in no proposal, or in one that is not sent. A sent proposal stays as the buyer saw it, and the
 * offer's own screen is the other way its lots could change.
 */
async function sentProposalLot(
  collectionId: string,
  offerId: string
): Promise<{ refusal: string; startingPrice: string | null } | null> {
  const row = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      offerNo: true,
      proposalLotNo: true,
      startingPrice: true,
      proposal: { select: { status: true, proposalNo: true } },
    },
  });
  if (row?.proposal?.status !== "sent") return null;
  return {
    refusal: sentProposalLotRefusal({ offerNo: row.offerNo, proposalNo: row.proposal.proposalNo, lotNo: row.proposalLotNo }),
    startingPrice: row.startingPrice?.toFixed(2) ?? null,
  };
}

export async function updateOffer(
  ownerId: string,
  collectionId: string,
  offerId: string,
  input: OfferInput
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  const platform = await assertPlatform(collectionId, input.platformId);
  // The Facebook half (#1544): the group stays editable — an archived one may be kept, not chosen —
  // and none of its defaults are read again. A lot of a multi-lot post shares its post's group, so
  // it moves to another only by leaving the post first; a post of one not yet up moves with its
  // offer (#2116).
  const posts = await groupPosts();
  const facebook = facebookOrRefuse(
    await posts.resolveOffer(
      collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: false, currentGroupId: ref.facebookGroupId }
    )
  );
  const current = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { facebookPostId: true, facebookLotNo: true },
  });
  const postId = current?.facebookPostId ?? null;
  const regrouped = !!postId && !!facebook.facebookGroupId && facebook.facebookGroupId !== ref.facebookGroupId;
  if (regrouped) {
    const lots = await collectionDb(collectionId).offer.findMany({ where: { facebookPostId: postId }, select: { state: true } });
    if (lots.length > 1) {
      throw new OfferActionBlockedError(
        "facebook-group",
        `This auction is lot ${current?.facebookLotNo} of a post — take it out of the post before moving it to another group.`
      );
    }
    if (lots.some((l) => isFacebookLotPosted(l.state))) {
      throw new OfferActionBlockedError("facebook-group", "This offer's post is up in its group, so it stays there.");
    }
  }
  // The same resolution creation uses (#449), minus the platform default: switching platforms on an
  // existing offer must not re-describe a listing that already exists. An auction with no current
  // figure falls back to its opening one here too, so an edit can *give* a live auction its price by
  // stating what it started at. A Facebook offer is an auction or a quick buy like any other (#1671);
  // one edited without saying which stays what it was — it was always an auction until then, and a
  // save that names no type is no reason to make it a quick buy.
  const pricing = resolveOfferPricing(
    facebook.facebookGroupId && !input.listingType ? { ...input, listingType: ref.listingType } : input,
    input.price
  );
  // A lot of a post whose group keeps one type per post (#1671) changes type only by leaving it.
  if (postId && facebook.facebookGroupId && pricing.listingType !== ref.listingType) {
    const refusal = await posts.lotTypeRefusal(collectionId, postId, offerId, pricing.listingType);
    if (refusal) throw new OfferActionBlockedError("facebook-group", refusal);
  }
  // The invariants the transition guard enforces (#336, #449): a ready or active offer always has a
  // price — and, being an auction, a starting price — so an edit cannot clear either back out from
  // under one.
  const missing = missingPriceField(
    pricing.listingType,
    ref.state,
    pricing.price,
    pricing.startingPrice
  );
  if (missing) {
    throw new OfferActionBlockedError("unpriced", `A ${ref.state} offer must keep an ${missing}.`);
  }
  // A lot of a sent proposal keeps what the buyer was sent (#2307): the rest of the form still saves.
  const sentLot = await sentProposalLot(collectionId, offerId);
  if (
    sentLot &&
    (input.platformId !== ref.platformId ||
      pricing.price !== ref.price ||
      pricing.listingType !== ref.listingType ||
      pricing.startingPrice !== sentLot.startingPrice)
  ) {
    throw new OfferActionBlockedError("not-eligible", sentLot.refusal);
  }
  // One difference from creation: a header save that leaves the price where it was is not an
  // observation, so it keeps the date the figure was actually last checked instead of pretending it
  // was looked at again.
  const priceMoved = pricing.price !== ref.price;
  // What this save changes about the *live* listing (#542). Read before the write and only while the
  // offer is actually up, so a form saved on a draft costs nothing extra. The platform and the URL
  // are not asked about: moving a listing to another marketplace or correcting its address is a
  // change to the record of where it is, not to what it says.
  const listedBefore = isListedState(ref.state);
  // Read in every state since #3046: whether the stated figure moved also dates the price.
  const before = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { startingPrice: true },
  });
  // The figure the listing states moved (#3046) — the price of a quick buy, the starting price of an
  // auction, across a change of type too — which dates the price for the review and drops the
  // strategy that had set it: the form is the collector's own figure.
  const statedBefore = isAuctionListing(ref.listingType) ? (before?.startingPrice?.toFixed(2) ?? null) : ref.price;
  const statedAfter = isAuctionListing(pricing.listingType) ? pricing.startingPrice : pricing.price;
  const statedPriceChanged = amountOrNull(statedBefore) !== amountOrNull(statedAfter);
  // The listing's own id follows its address (#696), exactly as it does on the in-place edit.
  const colnectSaleId = await resolveColnectSaleId(collectionId, offerId, input.url);
  const endsAt = isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null;
  // An offer's own post template (#1780) was written for the type it had — its placeholders are that
  // type's — so a change of type, or a move off Facebook, drops it and the post follows the group's
  // template again. The form warns before saving; nothing is translated between the two types.
  const dropsOwnTemplate = !facebook.facebookGroupId || pricing.listingType !== ref.listingType;
  await collectionDb(collectionId).$transaction(async (tx) => {
    // Moved off Facebook: a lot leaves its post, which renumbers or goes (ADR-0061 §2) — a post of
    // one goes with it (#2116).
    if (postId && !facebook.facebookGroupId) await posts.detachLot(tx, offerId);
    // A post of one not yet up follows its offer into another group (#2116).
    if (regrouped) await tx.facebookPost.update({ where: { id: postId, collectionId }, data: { groupId: facebook.facebookGroupId! } });
    // The lots of one post close together (ADR-0061 §2), so a closing time written on one is the
    // post's — written to every auction among its lots, which is where everything reading an
    // auction's end looks. A quick buy closes at no time, so it neither writes one nor takes one.
    if (postId && facebook.facebookGroupId && isAuctionListing(pricing.listingType)) {
      await tx.offer.updateMany({
        where: { facebookPostId: postId, id: { not: offerId }, listingType: "auction" },
        data: { endsAt },
      });
    }
    await tx.offer.update({
    where: { id: offerId, collectionId },
    data: {
      platformId: input.platformId,
      url: input.url,
      colnectSaleId,
      facebookGroupId: facebook.facebookGroupId,
      bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
      ...(dropsOwnTemplate ? { facebookPostTemplate: null } : {}),
      listingType: pricing.listingType,
      price: pricing.price,
      startingPrice: pricing.startingPrice,
      // A quick buy is left with no stamp at all — a "last checked" on a price nothing moves would
      // read as a fact about a format the listing is not in. On an auction the stamp is only renewed
      // when the figure actually moved; the rest of the form is not an observation of the bidding.
      ...(isAuctionListing(pricing.listingType)
        ? priceMoved
          ? { priceCheckedAt: pricing.priceCheckedAt }
          : {}
        : { priceCheckedAt: null }),
      ...(statedPriceChanged ? { priceSetAt: new Date(), pricingStrategyId: null } : {}),
      endsAt,
      // Listing date is editable on the header form (#257); the status is not — an existing offer's
      // lifecycle is driven by its dedicated controls, so `input.state` is ignored here.
      listingDate: input.listingDate,
    },
    });
  });
  // Off Facebook, it is no lot any more: its captioned photo goes, and so does the last lot's of a post
  // it left with one (#1861).
  if (postId && !facebook.facebookGroupId) {
    await posts.pruneLotPhotos(collectionId);
    await posts.syncLotPhotos(collectionId, postId);
  }
  // Moved onto Facebook, it is a Facebook offer, so it is in a post (#2116) — one of its own.
  if (!postId && facebook.facebookGroupId) await placeInOneLotFacebookPost(collectionId, offerId);

  // The header form writes no texts, so the only question is the price — and on an auction, only the
  // *starting* one (#542): the current figure is where the bidding stands, and noting a bid is not a
  // change to the listing. A listing type switched between the two formats counts as well, since the
  // figure the entry states changes with it.
  if (
    listedBefore &&
    headerChangeIsDrift({
      listingType: pricing.listingType,
      priceChanged: priceMoved || pricing.listingType !== ref.listingType,
      startingPriceChanged:
        pricing.startingPrice !== (before?.startingPrice?.toFixed(2) ?? null) ||
        pricing.listingType !== ref.listingType,
      textChanged: false,
    })
  ) {
    await markListingContentChanged(collectionId, offerId);
  }
}

export interface OfferPatch {
  platformId?: string;
  url?: string | null;
  price?: string;
  /** An auction's opening figure (#449); null clears it. Refused on a quick buy, which has no such
   * figure — a listing changes format on the header form, not by a field appearing beside it. */
  startingPrice?: string | null;
  /** The listing title (#209). Blank clears it back to null (the UI then shows the derived label).
   * Editable in every state for record-keeping, like the URL. */
  name?: string | null;
  /** The listing description (#266) and the seller-only private note (#267). Same contract as the
   * title: blank clears back to null, editable in every state. */
  description?: string | null;
  privateNote?: string | null;
  /** How the description is read (#319). Normalised, so an unknown value falls back to plain text. */
  descriptionFormat?: string;
  /** A Facebook offer's own post template (#1780), for its current type; null follows its group's
   * again. Kept as written — an empty one is the offer's own, not a return to the group's. Refused
   * on an offer that is not on Facebook. Editable in every state, like the listing texts. */
  facebookPostTemplate?: string | null;
}

/** A stated amount as two decimals, or null for none — so `0.3` and `0.30` are one figure. */
function amountOrNull(value: string | null): string | null {
  if (value === null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : value;
}

/** Patch one or more offer header fields in place (ADR-0013) — the detail screen edits name / price
 * / URL individually. Currency is not patchable (#196): it is inherited and locked from the
 * platform. Terminal offers freeze price and platform, but the listing URL and title stay editable
 * in every state for record-keeping (#213, #209); a changed platform is re-validated. */
export async function patchOffer(
  ownerId: string,
  collectionId: string,
  offerId: string,
  patch: OfferPatch,
  options: {
    /** The pricing strategy that gave this patch's price (#3046) — remembered on the offer, so an
     *  edit of that strategy makes it due for a price review. Any other write of the price clears it. */
    pricedByStrategyId?: string;
  } = {}
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  const touchesFrozenField =
    patch.platformId !== undefined || patch.price !== undefined || patch.startingPrice !== undefined;
  if (isTerminalState(ref.state) && touchesFrozenField) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  // A lot of a sent proposal keeps the title and price the buyer was sent (#2307).
  if (touchesFrozenField || patch.name !== undefined) {
    const sentLot = await sentProposalLot(collectionId, offerId);
    if (sentLot) throw new OfferActionBlockedError("not-eligible", sentLot.refusal);
  }
  // A ready or active offer always keeps the figure its format states (#336, #449) — the asking
  // price of a quick buy, the starting price of an auction — so clearing that one in place is
  // refused for the same reason advancing without it is. An auction's *current* price is not that
  // figure: it is an observation of the bidding, and clearing it back to "no bids yet" is a
  // legitimate correction.
  if (patch.price !== undefined && !isAuctionListing(ref.listingType)) {
    if (requiresPrice(ref.state) && !hasPrice(patch.price)) {
      throw new OfferActionBlockedError("unpriced", `A ${ref.state} offer must keep an asking price.`);
    }
  }
  if (patch.startingPrice !== undefined && isAuctionListing(ref.listingType)) {
    if (requiresPrice(ref.state) && !(patch.startingPrice && hasPrice(patch.startingPrice))) {
      throw new OfferActionBlockedError(
        "unpriced",
        `A ${ref.state} auction must keep a starting price.`
      );
    }
  }
  // An opening figure only exists on an auction (#449): offering it on a quick buy would store a
  // fact about a format the listing is not in. Changing format is the header form's job.
  if (patch.startingPrice !== undefined && !isAuctionListing(ref.listingType)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an auction listing has a starting price — change the listing type on the offer form first."
    );
  }
  if (patch.facebookPostTemplate !== undefined && ref.facebookGroupId === null) {
    throw new OfferActionBlockedError(
      "facebook-group",
      "Only a Facebook offer has a post template of its own."
    );
  }
  if (patch.platformId !== undefined) {
    const target = await assertPlatform(collectionId, patch.platformId);
    // A Facebook auction names its group, which only the offer form asks for (#1544): moving an
    // offer onto Facebook, or off it, in place would leave it without one or with one it no longer
    // means.
    if (
      patch.platformId !== ref.platformId &&
      (ref.facebookGroupId !== null || target.platformModule === FACEBOOK_PLATFORM_MODULE)
    ) {
      throw new OfferActionBlockedError(
        "facebook-group",
        "Move an offer to or from Facebook on the Edit offer form, where its group is chosen."
      );
    }
  }
  // Writing a *new* price onto an auction dates it (#449): the in-place edit is the bid refresh, and
  // `priceCheckedAt` is the whole answer to what an undated figure is worth (#351). Retyping the same
  // number is deliberately not an observation — the row is unchanged, so nothing was learned. A quick
  // buy never carries the stamp: its price is the seller's own and nothing moves it behind their back.
  const refreshesBid =
    patch.price !== undefined && isAuctionListing(ref.listingType) && patch.price !== ref.price;
  // What this patch changes about the *live* listing (#542). The previous values are read only while
  // the offer is up and only for the fields the patch actually touches, so the common in-place edits
  // — a URL, a description format — pay nothing for the question. `url`, `platformId` and
  // `descriptionFormat` are deliberately absent: the first two record *where* the listing is, and the
  // third is how this app reads the description it already holds, not what goes to the platform.
  const listedBefore = isListedState(ref.state);
  // A Facebook offer's own post template (#1780) is what its live post says, so changing it is a
  // change to the listing as much as its description is.
  const touchesText =
    patch.name !== undefined ||
    patch.description !== undefined ||
    patch.privateNote !== undefined ||
    patch.facebookPostTemplate !== undefined;
  // The starting price is read whatever the state: whether it changed is also what dates the price
  // for the price review (#3046).
  const before =
    (listedBefore && touchesText) || patch.startingPrice !== undefined
      ? await collectionDb(collectionId).offer.findUnique({
          where: { id: offerId, collectionId },
          select: {
            name: true,
            description: true,
            privateNote: true,
            startingPrice: true,
            facebookPostTemplate: true,
          },
        })
      : null;
  const textChanged =
    !!before &&
    ((patch.name !== undefined && patch.name !== before.name) ||
      (patch.description !== undefined && patch.description !== before.description) ||
      (patch.privateNote !== undefined && patch.privateNote !== before.privateNote) ||
      (patch.facebookPostTemplate !== undefined &&
        patch.facebookPostTemplate !== before.facebookPostTemplate));
  // The listing's own id follows its address (#696) — re-derived from whatever URL this patch
  // writes, and cleared by one that names no sale, so the pair can never drift apart.
  const colnectSaleId =
    patch.url !== undefined
      ? await resolveColnectSaleId(collectionId, offerId, patch.url)
      : null;
  // The figure the listing states changed (#3046): a quick buy's price, an auction's starting price
  // — never an auction's current bid, which is an observation. It dates the price for the review
  // and records which strategy, if any, wrote it.
  const statedPriceChanged = isAuctionListing(ref.listingType)
    ? patch.startingPrice !== undefined &&
      amountOrNull(patch.startingPrice) !== amountOrNull(before?.startingPrice?.toFixed(2) ?? null)
    : patch.price !== undefined && amountOrNull(patch.price) !== amountOrNull(ref.price);
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: {
      ...(patch.platformId !== undefined ? { platformId: patch.platformId } : {}),
      ...(patch.url !== undefined ? { url: patch.url, colnectSaleId } : {}),
      ...(patch.price !== undefined ? { price: patch.price } : {}),
      ...(patch.startingPrice !== undefined ? { startingPrice: patch.startingPrice } : {}),
      ...(refreshesBid ? { priceCheckedAt: new Date() } : {}),
      ...(statedPriceChanged
        ? { priceSetAt: new Date(), pricingStrategyId: options.pricedByStrategyId ?? null }
        : {}),
      // Writing a generated text by hand takes it off the template (#380): from here on the field is
      // the collector's, and a composition change re-renders the others around it. **Clearing** it
      // hands it back — the flag protects written wording, and an emptied field holds none; blanking
      // the title is how one asks for the derived label again (#209), which follows the composition
      // by definition. It is the same rule the migration read existing offers by.
      ...(patch.name !== undefined ? { name: patch.name, nameEdited: patch.name !== null } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description, descriptionEdited: patch.description !== null }
        : {}),
      ...(patch.privateNote !== undefined
        ? { privateNote: patch.privateNote, privateNoteEdited: patch.privateNote !== null }
        : {}),
      ...(patch.descriptionFormat !== undefined
        ? { descriptionFormat: normalizeDescriptionFormat(patch.descriptionFormat) }
        : {}),
      ...(patch.facebookPostTemplate !== undefined
        ? { facebookPostTemplate: patch.facebookPostTemplate }
        : {}),
    },
  });
  // A post of one following its offer's title takes the new one (#2116).
  if (patch.name !== undefined) await syncFollowingPostTitles(collectionId, [offerId]);

  if (
    listedBefore &&
    headerChangeIsDrift({
      listingType: ref.listingType,
      priceChanged: patch.price !== undefined && patch.price !== ref.price,
      startingPriceChanged:
        patch.startingPrice !== undefined &&
        patch.startingPrice !== (before?.startingPrice?.toFixed(2) ?? null),
      textChanged,
    })
  ) {
    await markListingContentChanged(collectionId, offerId);
  }
}

/**
 * Replace an offer's photo configuration (#308) — sides, tile label template and the collage numbers
 * copied from a template. The whole configuration is written at once, mirroring the dialog's single
 * save; a null `collage` clears the numbers back to "none picked yet".
 *
 * Allowed in every state: like the listing texts, this is preparation and record-keeping, never a
 * live claim about the listing. Editing it marks the generated photo plan out of date (#311).
 */
export async function updateOfferPhotoConfig(
  ownerId: string,
  collectionId: string,
  offerId: string,
  config: OfferPhotoConfigInput
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: {
      photoSides: config.photoSides,
      photoPreferSingles: config.preferSingles,
      photoLabelLeftTemplate: config.photoLabelLeftTemplate,
      photoLabelRightTemplate: config.photoLabelRightTemplate,
      collageGridMode: config.collage?.collageGridMode ?? null,
      collageGridShape: config.collage?.collageGridShape ?? null,
      collageRows: config.collage?.collageRows ?? null,
      collageColumns: config.collage?.collageColumns ?? null,
      collageGapPercent: config.collage?.collageGapPercent ?? null,
      collageBackground: config.collage?.collageBackground ?? null,
      collageLabelPercent: config.collage?.collageLabelPercent ?? null,
      coverSymbols: config.coverSymbols,
      // #1673 — each left as it is when the write does not carry it.
      photoGroupByChecklist: config.groupByChecklist,
      ...(config.groupCollage !== undefined
        ? {
            groupCollageGridMode: config.groupCollage?.collageGridMode ?? null,
            groupCollageGridShape: config.groupCollage?.collageGridShape ?? null,
            groupCollageRows: config.groupCollage?.collageRows ?? null,
            groupCollageColumns: config.groupCollage?.collageColumns ?? null,
            groupCollageGapPercent: config.groupCollage?.collageGapPercent ?? null,
            groupCollageBackground: config.groupCollage?.collageBackground ?? null,
            groupCollageLabelPercent: config.groupCollage?.collageLabelPercent ?? null,
          }
        : {}),
    },
  });
}

// The two writes behind `Offer.listingContentChangedAt` live in `offer-listing-sync.ts` since #700:
// **selling** part of an offer is the one change that causes drift from outside this module, and
// the sales module (`sales/`) has no business importing the offers domain to make that write. Every
// call below is unchanged; what moved is where the rule is written down, so there is one of it
// rather than two.

/**
 * The live listing has been brought back into step with this record (#542).
 *
 * Three callers, and they are the only three things that can honestly claim it: the Assistant's
 * update run reporting a saved edit (#462) — through the offer page, or, when no page took the
 * answer, through `POST …/offers/[offerId]/listing-synced` (#2806) — the publication paths below,
 * and the collector pressing
 * **Mark as up to date** — which exists because most platforms have no update flow at all, and a flag
 * with no way off it is a flag that stops being read.
 *
 * Deliberately *not* called by resuming a paused offer. A resume puts the same live entry back in
 * front of buyers; nothing about it says the entry was rewritten.
 *
 * **Refused on a listed offer with no sets** (#1277, decided with the user on 2026-09-14). No update
 * can put an empty offer's listing back in step — it can only come down — so the flag stays and the
 * offer stays in *Needs action* until the collector withdraws it.
 */
export async function markOfferListingSynced(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  if (isListedState(ref.state) && (await collectionDb(collectionId).offerSet.count({ where: { offerId } })) === 0) {
    throw new OfferActionBlockedError(
      "empty",
      "This offer has no sets left, so its listing cannot match it. Take the listing down on the platform, then withdraw the offer."
    );
  }
  await clearListingContentChanged(collectionId, offerId);
}

/**
 * **Listing closed** (#2343): the collector has ended, on its own platform, the listing of an offer
 * that sold here through a sale on another platform. Clears `listingToCloseAt` and nothing else — the
 * offer stays `sold`. A no-op on an offer carrying no such flag.
 */
export async function markOfferListingClosed(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  await collectionDb(collectionId).offer.updateMany({
    where: { id: offerId, collectionId, listingToCloseAt: { not: null } },
    data: { listingToCloseAt: null },
  });
}
