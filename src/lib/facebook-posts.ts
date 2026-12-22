import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb, type CollectionDb } from "./db-handles";
import {
  detachFacebookLot,
  facebookGroupMixesTypes,
  facebookPostLayout,
  getFacebookOfferKit,
  getFacebookPostKit,
  readKitLots,
  type FacebookKitLot,
  type FacebookOfferKit,
  readFacebookGroupSettings,
  setFrozenFacebookClosing,
} from "./facebook-auctions";
import { FACEBOOK_MULTI_LOT_LAYOUTS, type FacebookMultiLotLayout } from "./facebook-group-rules";
import { readFacebookPostPhotos, syncFacebookPostLotPhotos, type FacebookPostPhotos } from "./facebook-lot-photos";
import {
  describeRefusedLots,
  facebookBackToReadyPlan,
  facebookLayoutLotTemplate,
  facebookLotAddRefusal,
  facebookLotPrintedTexts,
  facebookPostDeleteRefusal,
  facebookPostLink,
  facebookPostRefusal,
  facebookPostStage,
  facebookPostTitleRefusal,
  facebookPostWithdrawalPlan,
  hasFacebookPostGoneUp,
  isFacebookLotClosed,
  isFacebookLotLeftOut,
  isFacebookLotPosted,
  type FacebookApprovalClosing,
  type FacebookPostDeclinedProposal,
  type FacebookPostDeletion,
  type FacebookPostStage,
  type FacebookPostWithdrawal,
  type FacebookSoldLot,
  type FacebookTitleEdge,
  type FacebookTitleWordsMode,
} from "./facebook-post-rules";
import {
  facebookPostListDates,
  facebookPostListFigures,
  type FacebookPostListDates,
  type FacebookPostListFigures,
} from "./facebook-post-list-figures";
import { POST_LIST_LOT_FIGURES_SELECT, readPostListLotFigures } from "./facebook-post-list-reads";
import { allocateEntityNumber } from "./platform/entity-numbers";
import { readOpenPostProposal, syncPostProposalLots } from "./post-proposal-lots";
import { isProposalOpen, proposalStatusOf, type ProposalStatus } from "./proposal-rules";
import {
  changeLotGroupTitleWords,
  readLotGroupTitles,
  readLotSales,
  regenerateLotGroupTexts,
  reorderLotGroup,
  setLotGroupTitleTemplate,
  type LotGroupTitles,
} from "./offer-lot-groups";
import { deleteVariants } from "./offer-photo-generation";
import { readOfferPickerContents } from "./offer-picker-contents";
import type { OfferPickerContents } from "./offer-picker-contents-rules";
import { OfferActionBlockedError } from "./offers/errors";
import {
  deleteFacebookPostLotsTx,
  linkFacebookPostLots,
  placeOfferInFacebookPostTx,
  setOffersClosingTime,
} from "./offers/marketplace-writes";
import { detachProposalsLotsTx } from "./offers/sale-writes";
import { createOffer } from "./offers/create";
import { publishOffer } from "./offers/listing-actions";
import {
  readOwnOfferState,
  setOfferState,
  takeFacebookOfferBackToReady,
} from "./offers/lifecycle";
import { readOfferPostTitles, writePostOfOne } from "./offers/one-lot-post";
import { readSoldElsewhereRefusal } from "./offers/sets";
import { syncGeneratedTexts } from "./offers/text-writes";
import type { NewOfferInput } from "./offers/input";
import { offersPrintedTextGaps, offersTextStatus, type OfferTextStatus } from "./offers/listing-texts";
import { readPrepareOffers, type PrepareOffer } from "./offers/prepare";
import { readPublishPhotoHold } from "./offers/ready-blockers";
import { titleFallbackKey, type TitleFallback } from "./offer-title-template";
import {
  CLOSED_OFFER_STATES,
  OFFER_STATES,
  isAuctionListing,
  isOfferState,
  normalizeListingType,
} from "./offer-rules";

// A post in one Facebook group (#1544; ADR-0061 §2, §3) — several lots, or one offer posted alone.
//
// The lots are ordinary Facebook offers — auctions, or quick buys (#1671), of one type unless the
// group lets its posts mix them; what a post adds is that they go up **together**: one group, one
// closing time for its auctions, numbered in the order they were put in, and one activation that
// takes all of them live. The post's link is each lot's own listing link (#1668), given once when any lot is
// activated. Every Facebook offer is in a post from the moment it is made (#2116; #1989 made it at
// publishing): an offer meant to go up alone is a post of one lot, made with it (`offers/one-lot-post.ts`), which
// reads and renders as an offer posted alone always did and differs from a post of several only in
// its templates. Joining another post takes an offer out of its post of one, which goes.
//
// This module sits on the far side of `offers/` (it goes through `setOfferState`, so every gate an
// activation asks is asked of each lot); `facebook-auctions.ts` is the half `offers/` asks, through
// the platform module registry (#3311, ADR-0093).

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const collection = await collectionDb(collectionId).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { id: true },
  });
  if (!collection) throw new Error("Collection not found");
}

async function assertPostOwner(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const found = await collectionDb(collectionId).facebookPost.count({ where: { id: postId, collectionId } });
  if (found === 0) throw new Error("Post not found.");
}

/** The post an offer is a lot of, or null, and the collection to act for: the offers module is told
 *  which one by every caller (#3468). */
async function readOfferPlace(
  collectionId: string,
  offerId: string
): Promise<{ facebookPostId: string | null }> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { facebookPostId: true },
  });
  if (!offer) throw new Error("Offer not found or access denied.");
  return offer;
}

/** What `facebookPostRefusal` and `facebookLotAddRefusal` read of an offer, and the closing time. */
const POST_CANDIDATE_SELECT = {
  id: true,
  offerNo: true,
  facebookGroupId: true,
  facebookPostId: true,
  listingType: true,
  state: true,
  url: true,
  endsAt: true,
  facebookPost: { select: { _count: { select: { lots: true } } } },
} as const;

function postCandidate<R extends { listingType: string; facebookPost: { _count: { lots: number } } | null }>(row: R) {
  const { facebookPost, ...rest } = row;
  return { ...rest, listingType: normalizeListingType(row.listingType), postLots: facebookPost?._count.lots ?? 0 };
}

/** Take each joining offer out of its post of one (#2116), inside the caller's transaction — the post
 *  goes and its number is never given again. The refusals have already kept out a lot of a post of
 *  several. */
async function leavePostsOfOne(
  tx: DbTransaction,
  offers: readonly { id: string; facebookPostId: string | null }[]
): Promise<void> {
  for (const offer of offers) if (offer.facebookPostId) await detachFacebookLot(tx, offer.id);
}

/**
 * Put several Facebook offers into one post, numbered as lots **in the order given** — the order
 * the collector ticked them is the order the album shows them.
 *
 * They must be offers in one group, in no post of several, and not yet up (ADR-0061 §2): a lot of a
 * post goes up with the post. Each leaves its post of one, which goes (#2116). They share one listing type unless the group's posts may mix them (#1671).
 * The auctions' closing time becomes one — the first auction's that has one — since the lots of a
 * post close together; a quick buy closes at no time and keeps none. Every post is given a title
 * (#1862), what tells it apart from the other posts running at once; a blank one is refused.
 */
export async function createFacebookPost(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  title: string
): Promise<{ postId: string; postNo: number }> {
  const titleRefusal = facebookPostTitleRefusal(title);
  if (titleRefusal) throw new OfferActionBlockedError("facebook-group", titleRefusal);
  await assertCollectionOwner(ownerId, collectionId);
  const created = await collectionDb(collectionId).$transaction((tx) => writeFacebookPost(tx, collectionId, offerIds, title));
  // A post captioned from the start has its lots' photos queued now (#1861), not when it is opened.
  await syncFacebookPostLotPhotos(collectionId, created.postId);
  return created;
}

/**
 * The write half of {@link createFacebookPost}, inside the caller's transaction — so Generate offers
 * can make its offers and their post as one write (#2030). The offers are read and asked
 * `facebookPostRefusal` here, in the transaction, and a refusal rolls the caller's write back; the
 * title is the caller's to have refused before anything was written. The caller queues the lot
 * photos (`syncFacebookPostLotPhotos`) once the transaction is over.
 */
export async function writeFacebookPost(
  tx: DbTransaction,
  collectionId: string,
  offerIds: readonly string[],
  title: string,
  /** One of the posts Generate offers splits its new offers into (#2480), which may be left a single
   *  lot; every other caller asks for two. */
  options: { allowOneLot?: boolean } = {}
): Promise<{ postId: string; postNo: number }> {
  const ids = [...new Set(offerIds)];
  const rows = await tx.offer.findMany({
    where: { id: { in: ids }, collectionId },
    select: POST_CANDIDATE_SELECT,
  });
  if (rows.length !== ids.length) throw new Error("Offer not found or access denied.");
  const byId = new Map(rows.map((r) => [r.id, postCandidate(r)]));
  const lots = ids.map((id) => byId.get(id)!);
  const groupId = lots.find((l) => l.facebookGroupId !== null)?.facebookGroupId ?? null;
  const refusal = facebookPostRefusal(
    lots,
    { mixedListingTypes: groupId ? await facebookGroupMixesTypes(collectionId, groupId, tx) : false },
    options.allowOneLot ? 1 : 2
  );
  if (refusal) throw new OfferActionBlockedError("facebook-group", refusal);
  await leavePostsOfOne(tx, lots);

  const auction = (l: (typeof lots)[number]) => isAuctionListing(l.listingType);
  const endsAt = lots.find((l) => auction(l) && l.endsAt !== null)?.endsAt ?? null;
  const postNo = await allocateEntityNumber(tx, collectionId, "facebookPost");
  const post = await tx.facebookPost.create({
    data: { collectionId, postNo, title: title.trim(), groupId: lots[0].facebookGroupId! },
    select: { id: true },
  });
  for (const [index, lot] of lots.entries()) {
    await placeOfferInFacebookPostTx(tx, lot.id, {
      postId: post.id,
      lotNo: index + 1,
      ...(auction(lot) ? { endsAt } : {}),
    });
  }
  return { postId: post.id, postNo };
}

/** What adding offers to a post did (#1870): the lots they became, in order; each offer turned away,
 *  with why; and the same as one sentence naming them, null when every offer was added. */
export interface FacebookLotsAdded {
  postNo: number;
  added: { offerId: string; offerNo: number; lotNo: number }[];
  refused: { offerId: string; offerNo: number; reason: string }[];
  notAdded: string | null;
}

/**
 * Add offers to an existing post as its next lots (#1870), **in the order given** — the order the
 * collector ticked or picked them — before the post is up: a post pending or live keeps the lots it
 * went up with, and is refused whole. Each offer leaves its post of one, which goes, and a post of one
 * added to stops following its offer's title (#2116).
 *
 * Each offer is asked what *Post together* asks of every offer (`facebookLotAddRefusal`): one that
 * fails is turned away by number with its reason and the rest are added; when none qualifies nothing
 * is written and the refusal names them all. The auctions among the lots then share one closing time,
 * the post's — its first auction's that has one, in lot order — as `createFacebookPost` sets it.
 */
export async function addFacebookLots(
  ownerId: string,
  collectionId: string,
  postId: string,
  offerIds: readonly string[]
): Promise<FacebookLotsAdded> {
  const post = await collectionDb(collectionId).facebookPost.findUnique({
    where: { id: postId, collectionId },
    select: {
      collectionId: true,
      postNo: true,
      groupId: true,
      lots: {
        orderBy: { facebookLotNo: "asc" },
        select: { id: true, facebookLotNo: true, listingType: true, state: true, facebookPostSnapshot: true, endsAt: true },
      },
    },
  });
  if (!post) throw new Error("Post not found.");
  await assertCollectionOwner(ownerId, post.collectionId);
  if (hasFacebookPostGoneUp(post.lots)) {
    throw new OfferActionBlockedError(
      "facebook-group",
      `Post #${post.postNo} is up, so it takes no new lots — they go up with a post, not after it.`
    );
  }

  const ids = [...new Set(offerIds)];
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: ids }, collectionId: post.collectionId },
    select: POST_CANDIDATE_SELECT,
  });
  if (rows.length !== ids.length) throw new Error("Offer not found or access denied.");
  const byId = new Map(rows.map((r) => [r.id, postCandidate(r)]));
  const target = {
    postId,
    groupId: post.groupId,
    mixedListingTypes: await facebookGroupMixesTypes(post.collectionId, post.groupId),
    lotTypes: [...new Set(post.lots.map((l) => normalizeListingType(l.listingType)))],
  };
  const joining: NonNullable<ReturnType<typeof byId.get>>[] = [];
  const refused: FacebookLotsAdded["refused"] = [];
  for (const id of ids) {
    const offer = byId.get(id)!;
    const reason = facebookLotAddRefusal(offer, target);
    if (reason) refused.push({ offerId: offer.id, offerNo: offer.offerNo, reason });
    else joining.push(offer);
  }
  const notAdded = describeRefusedLots(refused);
  if (joining.length === 0) throw new OfferActionBlockedError("facebook-group", notAdded!);

  const lots = [
    ...post.lots.map((l) => ({ id: l.id, listingType: normalizeListingType(l.listingType), endsAt: l.endsAt })),
    ...joining,
  ];
  const auctions = lots.filter((l) => isAuctionListing(l.listingType));
  const endsAt = auctions.find((l) => l.endsAt !== null)?.endsAt ?? null;
  const first = Math.max(0, ...post.lots.map((l) => l.facebookLotNo ?? 0)) + 1;
  const added = await collectionDb(collectionId).$transaction(async (tx) => {
    await leavePostsOfOne(tx, joining);
    // A post of one that gains a second lot keeps the title it has, as its own from now on (#2116).
    await tx.facebookPost.update({ where: { id: postId, collectionId }, data: { titleFollowsOffer: false } });
    const numbered: FacebookLotsAdded["added"] = [];
    for (const [index, offer] of joining.entries()) {
      await placeOfferInFacebookPostTx(tx, offer.id, { postId, lotNo: first + index });
      numbered.push({ offerId: offer.id, offerNo: offer.offerNo, lotNo: first + index });
    }
    const retimed = auctions.filter((l) => (l.endsAt?.getTime() ?? null) !== (endsAt?.getTime() ?? null));
    if (retimed.length > 0) {
      await setOffersClosingTime(
        post.collectionId,
        retimed.map((l) => l.id),
        endsAt,
        tx
      );
    }
    // The new lots join a proposal made from the post, with the same numbers (#2602).
    await syncPostProposalLots(tx, postId);
    return numbered;
  });
  // A captioned post's new lots have their photos queued now, as a new post's are (#1861).
  await syncFacebookPostLotPhotos(collectionId, postId);
  return { postNo: post.postNo, added, refused, notAdded };
}

/**
 * Make a post by hand (#2291), empty, before it has any lot: its group, its title — every post has one
 * (#1862) — and its layout, or null to follow the group's. It starts *Preparing* with no lots; they are
 * made in it one by one from its screen (`createFacebookLot`) or added from the offers that exist
 * (`addFacebookLots`). Its title is its own from the start, never following a lot's (#2116).
 */
export async function createEmptyFacebookPost(
  ownerId: string,
  collectionId: string,
  values: { groupId: string; title: string; layout: FacebookMultiLotLayout | null }
): Promise<{ postId: string; postNo: number }> {
  const titleRefusal = facebookPostTitleRefusal(values.title);
  if (titleRefusal) throw new OfferActionBlockedError("facebook-group", titleRefusal);
  if (values.layout !== null && !FACEBOOK_MULTI_LOT_LAYOUTS.includes(values.layout)) throw new Error("Unknown layout.");
  await assertCollectionOwner(ownerId, collectionId);
  const group = await collectionDb(collectionId).facebookGroup.findFirst({
    where: { id: values.groupId, platform: { collectionId } },
    select: { archivedAt: true, name: true },
  });
  if (!group) throw new Error("Group not found.");
  if (group.archivedAt) {
    throw new OfferActionBlockedError("facebook-group", `${group.name} is archived — a new post goes into a group in use.`);
  }
  return collectionDb(collectionId).$transaction(async (tx) => {
    const postNo = await allocateEntityNumber(tx, collectionId, "facebookPost");
    const post = await tx.facebookPost.create({
      data: { collectionId, postNo, groupId: values.groupId, title: values.title.trim(), layout: values.layout },
      select: { id: true },
    });
    return { postId: post.id, postNo };
  });
}

/** What a lot made on its post's screen became (#2291). */
export interface FacebookLotCreated {
  offerId: string;
  offerNo: number;
  postNo: number;
  lotNo: number;
}

/**
 * Make a new offer as a post's next lot (#2291) — *New lot…* on the post's screen: the ordinary
 * creation (`createOffer`), on the Facebook platform and in the post's group whatever the input names,
 * seeded with the copies picked, and put into the post **in the creation's transaction**, so a lot the
 * post refuses is no offer at all and no post of one is made for it and thrown away. The post must not
 * be up, and the lot is made Preparing, as every offer is (#2322): it goes up with the post. It is asked
 * what *Add lots…* asks (`facebookLotAddRefusal`): the post's type unless the group mixes them; an
 * auction takes the post's closing time, or gives it one.
 */
export async function createFacebookLot(
  ownerId: string,
  collectionId: string,
  postId: string,
  input: NewOfferInput,
  opts: { seedItemIds?: string[]; seedPerCopy?: boolean } = {}
): Promise<FacebookLotCreated> {
  const post = await collectionDb(collectionId).facebookPost.findUnique({
    where: { id: postId, collectionId },
    select: { collectionId: true, postNo: true, groupId: true, group: { select: { platformId: true } } },
  });
  if (!post) throw new Error("Post not found.");
  await assertCollectionOwner(ownerId, post.collectionId);
  let lotNo = 0;
  const offerId = await createOffer(
    ownerId,
    post.collectionId,
    { ...input, platformId: post.group.platformId, facebookGroupId: post.groupId },
    { ...opts, inTransaction: async (tx, id) => void (lotNo = await joinPostAsNextLot(tx, postId, id)) }
  );
  // A captioned post's new lot has its photo queued now, as an added lot's is (#1861).
  await syncFacebookPostLotPhotos(collectionId, postId);
  const { offerNo } = await collectionDb(collectionId).offer.findUniqueOrThrow({ where: { id: offerId, collectionId }, select: { offerNo: true } });
  return { offerId, offerNo, postNo: post.postNo, lotNo };
}

/** Number a new offer as a post's next lot inside the creation's transaction (#2291), asking it what
 *  *Add lots…* asks — a refusal rolls the creation back — and giving the post's auctions one closing
 *  time, the first auction's that has one in lot order, as `addFacebookLots` does. */
async function joinPostAsNextLot(tx: DbTransaction, postId: string, offerId: string): Promise<number> {
  const post = await tx.facebookPost.findUniqueOrThrow({
    where: { id: postId },
    select: {
      collectionId: true,
      postNo: true,
      groupId: true,
      lots: {
        orderBy: { facebookLotNo: "asc" },
        select: { id: true, facebookLotNo: true, listingType: true, state: true, facebookPostSnapshot: true, endsAt: true },
      },
    },
  });
  if (hasFacebookPostGoneUp(post.lots)) {
    throw new OfferActionBlockedError(
      "facebook-group",
      `Post #${post.postNo} is up, so it takes no new lots — they go up with a post, not after it.`
    );
  }
  const offer = postCandidate(await tx.offer.findUniqueOrThrow({ where: { id: offerId }, select: POST_CANDIDATE_SELECT }));
  const reason = facebookLotAddRefusal(offer, {
    postId,
    groupId: post.groupId,
    mixedListingTypes: await facebookGroupMixesTypes(post.collectionId, post.groupId, tx),
    lotTypes: [...new Set(post.lots.map((l) => normalizeListingType(l.listingType)))],
  });
  if (reason) throw new OfferActionBlockedError("facebook-group", `The new lot ${reason}.`);

  const lotNo = Math.max(0, ...post.lots.map((l) => l.facebookLotNo ?? 0)) + 1;
  const auctions = [
    ...post.lots.map((l) => ({ id: l.id, listingType: normalizeListingType(l.listingType), endsAt: l.endsAt })),
    offer,
  ].filter((l) => isAuctionListing(l.listingType));
  const endsAt = auctions.find((l) => l.endsAt !== null)?.endsAt ?? null;
  await placeOfferInFacebookPostTx(tx, offerId, { postId, lotNo });
  // A post of one that gains a second lot keeps the title it has, as its own from now on (#2116).
  await tx.facebookPost.update({ where: { id: postId }, data: { titleFollowsOffer: false } });
  const retimed = auctions.filter((l) => (l.endsAt?.getTime() ?? null) !== (endsAt?.getTime() ?? null));
  if (retimed.length > 0) {
    await setOffersClosingTime(
      post.collectionId,
      retimed.map((l) => l.id),
      endsAt,
      tx
    );
  }
  // The new lot joins a proposal made from the post, with the same number (#2602).
  await syncPostProposalLots(tx, postId);
  return lotNo;
}

/** An offer *Add lots…* lists (#1870), with what its row shows of it (#2309). */
export type FacebookLotCandidate = FacebookKitLot & { contents: OfferPickerContents };

/**
 * The offers that could join a post as further lots (#1870) — what its screen's *Add lots…* picks
 * from: Facebook offers in the post's group, alone in a post of one (#2116) or in none, not yet up,
 * and of a type the post holds unless the group's posts may mix them — the same conditions
 * `addFacebookLots` asks again on save.
 * Empty once the post is up, since it then takes none. In offer order, read as a post's lots are.
 */
export async function listFacebookLotCandidates(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<FacebookLotCandidate[]> {
  const post = await collectionDb(collectionId).facebookPost.findFirst({
    where: { id: postId, collectionId },
    select: {
      collectionId: true,
      groupId: true,
      lots: { select: { listingType: true, state: true, facebookPostSnapshot: true } },
    },
  });
  if (!post) throw new Error("Post not found.");
  await assertCollectionOwner(ownerId, post.collectionId);
  if (hasFacebookPostGoneUp(post.lots)) return [];
  const mixes = await facebookGroupMixesTypes(collectionId, post.groupId);
  const types = [...new Set(post.lots.map((l) => normalizeListingType(l.listingType)))];
  const alone = (
    await collectionDb(collectionId).offer.groupBy({
      by: ["facebookPostId"],
      where: { facebookGroupId: post.groupId, facebookPostId: { not: null } },
      _count: { _all: true },
    })
  )
    .filter((g) => g._count._all === 1 && g.facebookPostId !== postId)
    .map((g) => g.facebookPostId!);
  const offers = await readKitLots(post.collectionId, {
    facebookGroupId: post.groupId,
    OR: [{ facebookPostId: null }, { facebookPostId: { in: alone } }],
    state: { in: OFFER_STATES.filter((s) => !isFacebookLotPosted(s)) },
  });
  // A post with no lot yet (#2291) holds no type, so it takes either.
  const taken = mixes || types.length === 0 ? offers : offers.filter((o) => types.includes(o.listingType));
  const contents = await readOfferPickerContents(
    post.collectionId,
    taken.map((o) => o.offerId)
  );
  return taken.map((o) => ({ ...o, contents: contents.get(o.offerId)! }));
}

/**
 * A post's lots as the Prepare screen reads its offers (#2031), keyed by the lot's offer id — the price
 * table's figures, the stated price, the title and what still stops the lot from being marked ready —
 * so the post's screen prices and readies its own lots. Preparing and Ready lots alike: a Ready lot is
 * repriced there too. Null once any lot is up: pricing and readying belong to before (#1800).
 *
 * Read apart from {@link getFacebookPostScreen}, because each row costs a valuation: a price typed and
 * saved settles its own row in the browser and refreshes the screen's kit, without rebuilding every
 * lot's figures for each Enter. `only` answers for those lots alone (#2222) — what the screen asks
 * after while their photos are being made.
 */
export async function getFacebookPostLotsPrepare(
  ownerId: string,
  collectionId: string,
  postId: string,
  only?: readonly string[]
): Promise<Record<string, PrepareOffer> | null> {
  const post = await collectionDb(collectionId).facebookPost.findFirst({
    where: { id: postId, collectionId },
    select: {
      collectionId: true,
      lots: { select: { id: true, state: true, facebookPostSnapshot: true }, orderBy: { facebookLotNo: "asc" } },
    },
  });
  if (!post) throw new Error("Post not found.");
  await assertCollectionOwner(ownerId, post.collectionId);
  if (hasFacebookPostGoneUp(post.lots)) return null;
  const rows = await readPrepareOffers(
    ownerId,
    post.collectionId,
    post.lots.map((l) => l.id).filter((id) => !only || only.includes(id)),
    ["preparing", "ready"]
  );
  return Object.fromEntries(rows.map((row) => [row.id, row]));
}

/** What a post's own screen draws (#1842): the post's kit — the group, the lots in lot
 *  order, the text and photos — and, per lot, the sales it left on. */
export interface FacebookPostScreen {
  postId: string;
  postNo: number;
  /** The post's title (#1862); null on a post made before titles until it is given one. */
  title: string | null;
  collectionId: string;
  kit: FacebookOfferKit;
  /** The Facebook platform the lots are offered on — what *Sell* on a lot's row records the sale on,
   *  and what *New lot…* makes its offer on (#2291). */
  platform: { id: string; name: string };
  /** Whether the group's posts may mix auctions and quick buys (#1671) — else *New lot…* makes a lot
   *  of the type the post's lots already are (#2291). */
  mixedListingTypes: boolean;
  /** Keyed by the lot's offer id; a lot sold on no sale is absent. Several only when its sets were
   *  sold apart. */
  sales: Record<string, { id: string; saleNo: number }[]>;
  /** The names its text and captions print untranslated (#1889), or null once the post is up — its
   *  text is frozen then (#1800) and a translation would change nothing in it. */
  translations: FacebookPostTranslations | null;
  /** By the lot's offer id: where its title and description stand against their templates (#1983) —
   *  out of date, written by hand — or null once the post is up, its text frozen (#1800). */
  lotTexts: Record<string, OfferTextStatus> | null;
  /** What *Title template for all lots…* works from (#2033), or null once the post is up. */
  lotTitles: FacebookPostLotTitles | null;
  /** Whether the post has a buyer's preview link (#2212) — which keeps *Preview for a buyer…* on its
   *  menu in a stage that would not offer it, so the link can still be withdrawn. */
  hasPreviewLink: boolean;
  /** Every lot's photos (#2222) — read with the post, not asked after lot by lot. */
  photos: FacebookPostPhotos;
  /** The proposal made from the post (#2602) — the open one, else the latest — or null while none was. */
  proposal: FacebookPostProposal | null;
}

/** A proposal made from a post (#2602), as the post's screen links to it. */
export interface FacebookPostProposal {
  proposalId: string;
  proposalNo: number;
  contactName: string;
  status: ProposalStatus;
}

/** The lots' titles as *Title template for all lots…* sees them (#2033). */
export type FacebookPostLotTitles = LotGroupTitles;

/** The untranslated names a post not yet up prints (#1889), each once, and which lot prints each. */
export interface FacebookPostTranslations {
  /** The post's language — its platform's listing language; null, the collection's default, can fall
   *  back to nothing. */
  language: string | null;
  /** Every name across the lots, once each, in lot order. */
  gaps: TitleFallback[];
  /** By the lot's offer id: the keys (`titleFallbackKey`) of the names its part of the post prints. A
   *  lot printing none is absent. */
  byLot: Record<string, string[]>;
}

/** The post a collection numbers `postNo` (#1842), or null — what its screen's address is resolved by. */
export async function findFacebookPostId(
  ownerId: string,
  collectionId: string,
  postNo: number
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const post = await collectionDb(collectionId).facebookPost.findUnique({
    where: { collectionId_postNo: { collectionId, postNo } },
    select: { id: true },
  });
  return post?.id ?? null;
}

/**
 * A post as its own screen shows it (#1842): the kit every lot's card used to repeat, read once off the
 * post — so a post made by hand shows before it has a lot (#2291) — and each lot's sale. Null for a
 * post that is gone — removed with its last lot, deleted, or a post of one whose offer joined another
 * post (#2116).
 */
export async function getFacebookPostScreen(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<FacebookPostScreen | null> {
  const post = await collectionDb(collectionId).facebookPost.findUnique({
    where: { id: postId, collectionId },
    select: {
      id: true,
      postNo: true,
      title: true,
      collectionId: true,
      group: { select: { platform: { select: { id: true, name: true } } } },
    },
  });
  if (!post) return null;
  await assertCollectionOwner(ownerId, post.collectionId);
  const [kit, photos] = await Promise.all([getFacebookPostKit(post.collectionId, post.id), readFacebookPostPhotos(ownerId, collectionId, post.id)]);
  if (!kit) return null;
  const platform = post.group.platform;
  const sales = await readLotSales(post.collectionId, kit.lots.map((l) => l.offerId));
  const posted = hasFacebookPostGoneUp(kit.lots);
  const previewLinks = await collectionDb(collectionId).facebookPostPreviewToken.count({ where: { postId: post.id } });
  const proposal = await readPostProposal(post.collectionId, post.id);
  return {
    postId: post.id,
    postNo: post.postNo,
    title: post.title,
    collectionId: post.collectionId,
    kit,
    platform,
    mixedListingTypes: await facebookGroupMixesTypes(collectionId, kit.group.id),
    sales,
    translations: posted ? null : await facebookPostTranslations(ownerId, post.collectionId, kit),
    lotTexts: posted
      ? null
      : Object.fromEntries(
          await offersTextStatus(
            ownerId,
            post.collectionId,
            kit.lots.map((l) => l.offerId)
          )
        ),
    lotTitles: posted
      ? null
      : await readLotGroupTitles(
          post.collectionId,
          platform.id,
          kit.lots.map((l) => l.offerId)
        ),
    hasPreviewLink: previewLinks > 0,
    photos,
    proposal,
  };
}

/** The proposal made from the post the screen links to (#2602): the open one, else the latest — on
 *  the desk's post screen and the phone's (#2626). */
export async function readPostProposal(
  collectionId: string,
  postId: string
): Promise<FacebookPostProposal | null> {
  const rows = await collectionDb(collectionId).proposal.findMany({
    where: { facebookPostId: postId },
    orderBy: { proposalNo: "desc" },
    select: { id: true, proposalNo: true, status: true, contact: { select: { name: true } } },
  });
  const row = rows.find((r) => isProposalOpen(proposalStatusOf(r.status))) ?? rows[0];
  return row
    ? { proposalId: row.id, proposalNo: row.proposalNo, contactName: row.contact.name, status: proposalStatusOf(row.status) }
    : null;
}

/** One lot of a post as its screen shows it (#2221): what changes when a price, a title or the lot's
 *  own state is saved from its row — written into the screen in place of reading the whole post. */
export interface FacebookPostLotUpdate {
  /** The post's title, which a post of one follows from its offer's (#2116). */
  title: string | null;
  lot: FacebookKitLot;
  /** Its Prepare row; null once the post is up, or for a lot neither Preparing nor Ready. */
  prepare: PrepareOffer | null;
  /** Where its title and description stand (#1983); null once the post is up. */
  text: OfferTextStatus | null;
  /** The names its part of the post prints untranslated (#1889), as the screen's `translations` for
   *  this lot alone; null once the post is up. */
  translations: FacebookPostTranslations | null;
  /** Whether its title was written by hand — its place in `lotTitles.handWritten` (#2033). */
  handWritten: boolean;
  /** Its photos, as the screen's `photos` for this lot alone (#2222). */
  photos: FacebookPostPhotos;
}

/**
 * One lot of a post, read as {@link getFacebookPostScreen} and {@link getFacebookPostLotsPrepare} read
 * every lot (#2221): pricing a post of forty lots one after another re-read the whole post for each
 * figure. The kit's lot is read alone, the post-wide part as the post has it. Null for an offer that
 * is not a lot of this post — taken out, or the post gone.
 */
export async function getFacebookPostLot(
  ownerId: string,
  collectionId: string,
  postId: string,
  offerId: string
): Promise<FacebookPostLotUpdate | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const post = await collectionDb(collectionId).facebookPost.findFirst({
    where: { id: postId, collectionId },
    select: { title: true, lots: { select: { id: true, state: true, facebookPostSnapshot: true, nameEdited: true } } },
  });
  const own = post?.lots.find((l) => l.id === offerId);
  if (!post || !own) return null;
  const kit = await getFacebookOfferKit(collectionId, offerId, { lotOnly: true });
  const lot = kit?.lots[0];
  if (!kit || !lot) return null;
  const posted = hasFacebookPostGoneUp(post.lots);
  const photos = await readFacebookPostPhotos(ownerId, collectionId, postId, [offerId]);
  if (posted) {
    return { title: post.title, lot, prepare: null, text: null, translations: null, handWritten: own.nameEdited, photos };
  }
  const [prepare, text, translations] = await Promise.all([
    readPrepareOffers(ownerId, collectionId, [offerId], ["preparing", "ready"]),
    offersTextStatus(ownerId, collectionId, [offerId]),
    facebookPostTranslations(ownerId, collectionId, kit),
  ]);
  return {
    title: post.title,
    lot,
    prepare: prepare[0] ?? null,
    text: text.get(offerId) ?? null,
    translations,
    handWritten: own.nameEdited,
    photos,
  };
}

/**
 * What a post not yet up prints untranslated (#1889): for each lot, the names behind the texts its
 * template prints (`{title}`, `{description}` — `facebookLotPrintedTexts`), read off the template it
 * is written from in the post's layout — its text's, or its caption's — and only while that text
 * follows its own template (`offersPrintedTextGaps`): a title written by hand prints no template's
 * names.
 */
async function facebookPostTranslations(
  ownerId: string,
  collectionId: string,
  kit: FacebookOfferKit
): Promise<FacebookPostTranslations> {
  const { group } = kit;
  const templates = { auction: group.postTemplate, quickBuy: group.quickBuyTemplate };
  const captions = {
    auction: group.auctionCaptionTemplate,
    quickBuy: group.quickBuyCaptionTemplate,
    post: group.captionPostTemplate,
  };
  const wanted = new Map(
    kit.lots.map((lot) => [
      lot.offerId,
      facebookLotPrintedTexts(facebookLayoutLotTemplate(kit.layout, templates, captions, lot)),
    ])
  );
  const found = await offersPrintedTextGaps(ownerId, collectionId, wanted);
  const gaps = new Map<string, TitleFallback>();
  const byLot: Record<string, string[]> = {};
  let language: string | null = null;
  for (const lot of kit.lots) {
    const lotGaps = found.get(lot.offerId);
    if (!lotGaps) continue;
    language ??= lotGaps.language;
    if (lotGaps.gaps.length === 0) continue;
    byLot[lot.offerId] = lotGaps.gaps.map(titleFallbackKey);
    for (const gap of lotGaps.gaps) if (!gaps.has(titleFallbackKey(gap))) gaps.set(titleFallbackKey(gap), gap);
  }
  return { language, gaps: [...gaps.values()], byLot };
}

/**
 * Bring a post's lots' titles and descriptions back in step with their templates (#1889) — what the
 * post's screen asks once a missing translation is entered there, so its text and captions read the
 * new name at once. `syncGeneratedTexts` is the rule: a text written by hand keeps its words. Only
 * while no lot is up: a published post's text is frozen (#1800).
 */
export async function refreshFacebookPostTexts(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<void> {
  await assertPostOwner(ownerId, collectionId, postId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: postId },
    select: { id: true, state: true, facebookPostSnapshot: true },
  });
  if (hasFacebookPostGoneUp(lots)) {
    throw new OfferActionBlockedError("facebook-group", "The post is up, so its text stays as it was posted.");
  }
  for (const lot of lots) await syncGeneratedTexts(ownerId, collectionId, lot.id, ["name", "description"]);
}

/**
 * *Regenerate lot texts* on a post's screen (#1983): the given lots' titles and descriptions rendered
 * again from their templates — `regenerateLotGroupTexts`, the tool a proposal's lots share (#2313).
 * Only while no lot is up — a published post's text is frozen (#1800) — and only the post's own lots.
 */
export async function regenerateFacebookLotTexts(
  ownerId: string,
  collectionId: string,
  postId: string,
  offerIds: readonly string[],
  overwrite: readonly string[]
): Promise<number> {
  await assertPostOwner(ownerId, collectionId, postId);
  return regenerateLotGroupTexts(ownerId, collectionId, { kind: "post", id: postId }, offerIds, overwrite);
}

/** *Title template for all lots…* on a post's screen (#2033) — `setLotGroupTitleTemplate`. */
export async function setFacebookPostTitleTemplate(
  ownerId: string,
  collectionId: string,
  postId: string,
  template: string,
  overwrite: readonly string[]
): Promise<number> {
  await assertPostOwner(ownerId, collectionId, postId);
  return setLotGroupTitleTemplate(ownerId, collectionId, { kind: "post", id: postId }, template, overwrite);
}

/** *Add to titles…* / *Remove from titles…* on a post's screen (#2033) — `changeLotGroupTitleWords`. */
export async function changeFacebookLotTitleWords(
  ownerId: string,
  collectionId: string,
  postId: string,
  words: string,
  edge: FacebookTitleEdge,
  mode: FacebookTitleWordsMode
): Promise<number> {
  await assertPostOwner(ownerId, collectionId, postId);
  return changeLotGroupTitleWords(ownerId, collectionId, { kind: "post", id: postId }, words, edge, mode);
}

/** One post as the list of posts draws it (#1850) — of several lots, or of one offer posted alone
 *  (#1989). */
export interface FacebookPostListItem {
  postId: string;
  postNo: number;
  /** The post's title (#1862); null on a post made before titles until it is given one. */
  title: string | null;
  group: { id: string; name: string; archived: boolean };
  lotCount: number;
  /** Lots neither sold nor withdrawn. */
  forSaleCount: number;
  stage: FacebookPostStage;
  layout: FacebookMultiLotLayout;
  /** The day the post went up — its earliest lot's listing date, `YYYY-MM-DD` — or null before then. */
  postedOn: string | null;
  link: string | null;
  /** The dates beside its stage chip, by stage (#2502). */
  dates: FacebookPostListDates;
  /** The figures under its chips (#2502), money in {@link baseCurrency}. */
  figures: FacebookPostListFigures;
  baseCurrency: string;
}

export interface FacebookPostListFilters {
  /** Any of these groups; empty is every group. */
  groupIds?: readonly string[];
  stage?: FacebookPostStage;
  /** Only the posts with no title (#1862) — those made before titles, to be named. */
  untitled?: boolean;
  /** Only the posts not yet up — being prepared or ready — the ones that still take lots (#1870). */
  notUp?: boolean;
  /** Only the posts not over — the phone's default list (#2626), every stage but `over`. */
  notOver?: boolean;
  offset?: number;
  pageSize?: number;
}

/** A lot that went up with its post (`hasFacebookLotGoneUp`) as a query: pending, up or paused, or
 *  closed with the text it was published with (#1800) — a lot sold or withdrawn before its post went
 *  up (#2560) carries none. */
const GONE_UP_LOT_WHERE = {
  OR: [
    { state: { in: ["pending", "active", "paused"] } },
    { state: { in: [...CLOSED_OFFER_STATES] }, facebookPostSnapshot: { not: Prisma.DbNull } },
  ],
} satisfies Prisma.OfferWhereInput;

/** The posts `facebookPostStage` would place at `stage`, as a query over their lots — the same
 *  precedence, so a filtered page holds exactly the rows whose chip says that stage. A lot closed
 *  before the post went up (#2560) is read past, as the stage reads it. */
function facebookPostStageWhere(stage: FacebookPostStage): Prisma.FacebookPostWhereInput {
  switch (stage) {
    case "pending":
      return { lots: { some: { state: "pending" } } };
    case "up":
      return { AND: [{ lots: { none: { state: "pending" } } }, { lots: { some: { state: { in: ["active", "paused"] } } } }] };
    case "over":
      // Gone up and nothing left running — or every lot closed before the post went up.
      return {
        AND: [
          { lots: { none: { state: { in: ["pending", "active", "paused"] } } } },
          {
            OR: [
              { lots: { some: GONE_UP_LOT_WHERE } },
              { AND: [{ lots: { every: { state: { in: [...CLOSED_OFFER_STATES] } } } }, { lots: { some: {} } }] },
            ],
          },
        ],
      };
    case "ready":
      // Every lot Ready but those closed before the post went up, and one Ready at least.
      return {
        AND: [
          { lots: { every: { state: { in: ["ready", ...CLOSED_OFFER_STATES] } } } },
          { lots: { none: GONE_UP_LOT_WHERE } },
          { lots: { some: { state: "ready" } } },
        ],
      };
    case "preparing":
      // A post with no lot yet (#2291) is being prepared too.
      return {
        AND: [
          { lots: { none: GONE_UP_LOT_WHERE } },
          { OR: [{ lots: { some: { state: "preparing" } } }, { lots: { none: {} } }] },
        ],
      };
  }
}

/**
 * Every post in a collection, newest first (#1850) — of several lots or of one, since every Facebook
 * offer is in a post (#2116), so this is the whole of Facebook, published or not. Paged by offset
 * like the other lists; a post's stage is read off its lots, so its filter is a query over them rather
 * than a column.
 */
export async function listFacebookPostsPaginated(
  ownerId: string,
  collectionId: string,
  filters: FacebookPostListFilters = {}
): Promise<{ items: FacebookPostListItem[]; nextCursor: string | null }> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;
  // The stage and *not yet up* (#1870) are both queries over the lots, so each is its own AND clause
  // rather than spread in, where one would overwrite the other's `lots` or `AND`.
  const where: Prisma.FacebookPostWhereInput = {
    collectionId,
    ...(filters.groupIds?.length ? { groupId: { in: [...filters.groupIds] } } : {}),
    AND: [
      ...(filters.stage ? [facebookPostStageWhere(filters.stage)] : []),
      ...(filters.notUp ? [{ lots: { none: GONE_UP_LOT_WHERE } }] : []),
      ...(filters.notOver ? [{ NOT: facebookPostStageWhere("over") }] : []),
    ],
    ...(filters.untitled ? { OR: [{ title: null }, { title: "" }] } : {}),
  };
  const rows = await collectionDb(collectionId).facebookPost.findMany({
    where,
    orderBy: { postNo: "desc" },
    take: pageSize + 1,
    skip: offset,
    select: {
      id: true,
      postNo: true,
      title: true,
      layout: true,
      createdAt: true,
      group: { select: { id: true, name: true, archivedAt: true } },
      lots: {
        orderBy: { facebookLotNo: "asc" },
        select: {
          ...POST_LIST_LOT_FIGURES_SELECT,
          state: true,
          url: true,
          listingDate: true,
          stateChangedAt: true,
          closedAt: true,
          endsAt: true,
        },
      },
    },
  });
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  // Which closed lots went up (#2560) — asked of those alone, rather than reading every lot's
  // published text to see whether it has one.
  const closedIds = page.flatMap((row) => row.lots.filter((l) => isFacebookLotClosed(l.state)).map((l) => l.id));
  const wentUp = new Set(
    closedIds.length === 0
      ? []
      : (
          await collectionDb(collectionId).offer.findMany({
            where: { id: { in: closedIds }, collectionId, facebookPostSnapshot: { not: Prisma.DbNull } },
            select: { id: true },
          })
        ).map((o) => o.id)
  );
  const { baseCurrency } = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });
  const lotFigures = await readPostListLotFigures(
    collectionId,
    baseCurrency,
    page.flatMap((row) => row.lots)
  );

  // A post following its group's layout reads it live, as its screen does; a page names few groups.
  const settings = new Map<string, Awaited<ReturnType<typeof readFacebookGroupSettings>>>();
  for (const row of page) {
    if (row.layout === null && !settings.has(row.group.id)) {
      settings.set(row.group.id, await readFacebookGroupSettings(collectionId, row.group.id));
    }
  }

  const items = page.map((row): FacebookPostListItem => {
    const posted = row.lots
      .map((l) => l.listingDate)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime());
    const stage = facebookPostStage(row.lots.map((l) => ({ state: l.state, frozen: wentUp.has(l.id) || null })));
    return {
      postId: row.id,
      postNo: row.postNo,
      title: row.title,
      group: { id: row.group.id, name: row.group.name, archived: row.group.archivedAt !== null },
      lotCount: row.lots.length,
      forSaleCount: row.lots.filter((l) => !(CLOSED_OFFER_STATES as readonly string[]).includes(l.state)).length,
      stage,
      layout: facebookPostLayout(
        { layout: row.layout, lotCount: row.lots.length },
        settings.get(row.group.id) ?? { multiLotLayout: "text" }
      ),
      postedOn: posted.length ? posted[0].toISOString().slice(0, 10) : null,
      link: facebookPostLink(row.lots),
      dates: facebookPostListDates(
        stage,
        row.createdAt,
        row.lots.map((l) => ({
          state: l.state,
          auction: isAuctionListing(normalizeListingType(l.listingType)),
          listingDate: l.listingDate,
          stateChangedAt: l.stateChangedAt,
          closedAt: l.closedAt,
          endsAt: l.endsAt,
        }))
      ),
      figures: facebookPostListFigures(row.lots.map((l) => lotFigures.get(l.id)!)),
      baseCurrency,
    };
  });
  return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
}

/** The groups a collection's posts are in, by name — what the list of posts filters by (#1850). */
export async function listFacebookPostGroups(
  ownerId: string,
  collectionId: string
): Promise<{ id: string; name: string; archived: boolean }[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const groups = await collectionDb(collectionId).facebookGroup.findMany({
    where: { collectionId, posts: { some: {} } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, archivedAt: true },
  });
  return groups.map((g) => ({ id: g.id, name: g.name, archived: g.archivedAt !== null }));
}

/**
 * Take a lot out of its post before the post is up: the lots after it move up one, and the lot goes
 * into a new post of one of its own (#2116) — every Facebook offer is in a post. A post left with one
 * lot stays, a post of one with the title it had. The only lot of a post has nowhere to be taken out
 * to, so it stays. Once one lot has gone up the lots are what was posted, and stay.
 */
export async function removeFacebookLot(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { collectionId: true, facebookGroupId: true, facebookPostId: true },
  });
  if (!offer) throw new Error("Offer not found or access denied.");
  await assertCollectionOwner(ownerId, offer.collectionId);
  if (!offer.facebookPostId) return;
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: offer.facebookPostId },
    select: { id: true, state: true, facebookPostSnapshot: true },
  });
  if (hasFacebookPostGoneUp(lots)) {
    throw new OfferActionBlockedError(
      "facebook-group",
      "The post is up, so its lots stay as they were posted. Withdraw this lot instead."
    );
  }
  // A lot sold or withdrawn before the post went up stays in it, with its number (#2560).
  if (lots.some((l) => l.id === offerId && isFacebookLotClosed(l.state))) {
    throw new OfferActionBlockedError(
      "facebook-group",
      "This lot is sold or withdrawn, so it stays in its post with its number."
    );
  }
  if (lots.length < 2) return;
  const title = (await readOfferPostTitles(offer.collectionId, [offerId])).get(offerId) ?? null;
  const ownPostId = await collectionDb(collectionId).$transaction(async (tx) => {
    await detachFacebookLot(tx, offerId);
    return writePostOfOne(tx, { id: offerId, collectionId: offer.collectionId, facebookGroupId: offer.facebookGroupId! }, title);
  });
  // A post of one is laid out as text, so the lot's captioned photo goes, and so does the last lot's
  // of a post it left with one (#1861).
  await syncFacebookPostLotPhotos(collectionId, ownPostId);
  await syncFacebookPostLotPhotos(offer.collectionId, offer.facebookPostId);
}

/** A post's lots with what *Delete post…* weighs (#2060), in lot order. */
async function readDeletionLots(
  collectionId: string,
  db: DbTransaction | CollectionDb,
  postId: string
) {
  const lots = await db.offer.findMany({
    where: { facebookPostId: postId },
    orderBy: { facebookLotNo: "asc" },
    select: { id: true, offerNo: true, facebookLotNo: true, state: true, facebookPostSnapshot: true },
  });
  const sold = await db.saleLine.findMany({
    where: { offerSet: { offerId: { in: lots.map((l) => l.id) } } },
    select: { offerSet: { select: { offerId: true } } },
  });
  const soldIds = new Set(sold.map((s) => s.offerSet?.offerId));
  const soldLots: FacebookSoldLot[] = lots.flatMap((l, i) =>
    soldIds.has(l.id) ? [{ lotNo: l.facebookLotNo ?? i + 1, offerNo: l.offerNo }] : []
  );
  return { lots, soldLots };
}

/** The declined proposals made from a post (#2643), in number order — what *Delete post…* deletes with
 *  it. A post can have had several, each declined before the next was made from it. */
async function readDeclinedPostProposals(
  collectionId: string,
  db: DbTransaction | CollectionDb,
  postId: string
): Promise<(FacebookPostDeclinedProposal & { id: string })[]> {
  const rows = await db.proposal.findMany({
    where: { facebookPostId: postId, status: "declined" },
    orderBy: { proposalNo: "asc" },
    select: { id: true, proposalNo: true, contact: { select: { name: true } } },
  });
  return rows.map((r) => ({ id: r.id, proposalNo: r.proposalNo, contactName: r.contact.name }));
}

/** What deleting a post would take with it, and what is in the way (#2060) — what *Delete post…*
 *  shows before the collector confirms. */
export async function readFacebookPostDeletion(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<FacebookPostDeletion> {
  await assertPostOwner(ownerId, collectionId, postId);
  const post = await collectionDb(collectionId).facebookPost.findUniqueOrThrow({
    where: { id: postId, collectionId },
    select: { postNo: true, title: true },
  });
  const { lots, soldLots } = await readDeletionLots(collectionId, collectionDb(collectionId), postId);
  const declined = await readDeclinedPostProposals(collectionId, collectionDb(collectionId), postId);
  return {
    postNo: post.postNo,
    title: post.title,
    offerCount: lots.length,
    soldLots,
    submitted: hasFacebookPostGoneUp(lots),
    declinedProposals: declined.map(({ proposalNo, contactName }) => ({ proposalNo, contactName })),
  };
}

/**
 * Delete a post together with every offer in it (#2060) — a batch made by mistake, a post abandoned
 * before it went up — in any stage. The copies stay in the inventory, as when an offer is deleted.
 * Refused, naming the lots, while any lot has a sold set: such an offer is withdrawn, never deleted,
 * because the sale record must survive. A post submitted to the group is not touched there; that is
 * the collector's to remove by hand. The post's number is never given again (`allocateEntityNumber`).
 * A declined proposal made from the post goes with it (#2643): its lots are the post's, so it would be
 * left empty. An open one still refuses.
 */
export async function deleteFacebookPost(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<{ postNo: number; offerCount: number }> {
  await assertPostOwner(ownerId, collectionId, postId);
  const done = await collectionDb(collectionId).$transaction(async (tx) => {
    // Asked again here, inside the write, so a sale recorded since the dialog opened still refuses.
    const { lots, soldLots } = await readDeletionLots(collectionId, tx, postId);
    const refusal = facebookPostDeleteRefusal(soldLots);
    if (refusal) throw new OfferActionBlockedError("sold-set", refusal);
    // Its lots are an open proposal's too (#2602): the proposal is declined or sold first.
    const proposal = await readOpenPostProposal(tx, postId);
    if (proposal) {
      throw new OfferActionBlockedError(
        "facebook-group",
        `Proposal #${proposal.proposalNo} for ${proposal.contactName} was made from this post and is still open — decline it before deleting the post.`
      );
    }
    const ids = lots.map((l) => l.id);
    // A declined proposal made from the post holds nothing but the post's lots, so it goes too (#2643),
    // as *Delete proposal…* would delete it (#2641): a lot of it no longer in the post — one taken out
    // after the decline — stays where it is, no longer naming it, with its number and pick cleared.
    const declined = (await readDeclinedPostProposals(collectionId, tx, postId)).map((p) => p.id);
    await detachProposalsLotsTx(tx, declined, { except: ids });
    // Every image the offers own — generated listing images, uploaded attachments, captioned lot photos
    // — goes with their rows by cascade, but never their files: those are read now and deleted below.
    const photos = await tx.photo.findMany({
      where: { offerId: { in: ids } },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    await deleteFacebookPostLotsTx(tx, ids);
    await tx.proposal.deleteMany({ where: { id: { in: declined }, collectionId } });
    const post = await tx.facebookPost.delete({ where: { id: postId, collectionId }, select: { postNo: true } });
    return { postNo: post.postNo, offerCount: ids.length, photos };
  });
  // Post-commit: the files. Their rows are already gone.
  await Promise.all(done.photos.map((p) => deleteVariants(p.storageBackend, p.storageKey, p.mime)));
  return { postNo: done.postNo, offerCount: done.offerCount };
}

/**
 * Put a post's lots in a new order (#1986): `offerIds` is every lot of the post, once, in the order
 * they are to be numbered — dragged into it on the post's screen, or sorted there by catalogue number
 * or price. The lot numbers are the order, so the post's text, its captions and the photos' download
 * follow at once. Only until the post is up: a published post's lots stay as they were posted
 * (#1800). An order naming a lot the post no longer holds, or missing one, is refused as stale.
 */
export async function reorderFacebookLots(
  ownerId: string,
  collectionId: string,
  postId: string,
  offerIds: readonly string[]
): Promise<void> {
  await assertPostOwner(ownerId, collectionId, postId);
  await reorderLotGroup(ownerId, collectionId, { kind: "post", id: postId }, offerIds);
}

/**
 * Lay a post of several lots out its own way (#1841) — every lot in the post's text, or each lot in
 * its photo's caption — or, with null, follow its group's setting again. Only until a lot has gone
 * up: from then on the post is what was posted, and its frozen text says how (#1800).
 */
export async function setFacebookPostLayout(
  ownerId: string,
  collectionId: string,
  postId: string,
  layout: FacebookMultiLotLayout | null
): Promise<void> {
  if (layout !== null && !(FACEBOOK_MULTI_LOT_LAYOUTS as readonly string[]).includes(layout)) {
    throw new Error("Unknown layout for a post of several lots.");
  }
  await assertPostOwner(ownerId, collectionId, postId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: postId },
    select: { state: true, facebookPostSnapshot: true },
  });
  if (hasFacebookPostGoneUp(lots)) {
    throw new OfferActionBlockedError(
      "facebook-group",
      "The post is up, so it stays laid out as it was posted."
    );
  }
  await collectionDb(collectionId).facebookPost.update({ where: { id: postId, collectionId }, data: { layout } });
  // Captioned now: its lots' photos are queued; laid out as text: they go (#1861).
  await syncFacebookPostLotPhotos(collectionId, postId);
}

/**
 * Give a post its title, or another one (#1862) — at any time, the post being up included: the title
 * names the post here, and a post already up keeps the title it went up with in its frozen text
 * (#1800). Never blank, since every post has one.
 */
export async function setFacebookPostTitle(
  ownerId: string,
  collectionId: string,
  postId: string,
  title: string
): Promise<void> {
  const refusal = facebookPostTitleRefusal(title);
  if (refusal) throw new OfferActionBlockedError("facebook-group", refusal);
  await assertPostOwner(ownerId, collectionId, postId);
  // Renamed by hand, a post of one no longer follows its offer's title (#2116).
  await collectionDb(collectionId).facebookPost.update({ where: { id: postId, collectionId }, data: { title: title.trim(), titleFollowsOffer: false } });
}

/**
 * Activate an offer with the listing link the collector pasted back (#1668) — for a Facebook offer
 * that is the post's link. A lot of a post takes the whole post live with it, a post of one included:
 * the dialog asks only for the link and the approval, as for a post of several, and the title is the
 * post's (#2116). An offer in no post — every offer off Facebook — is the ordinary `publishOffer`.
 *
 * `to` is `pending` when the post went to the group's administrator rather than straight up (#1778):
 * the link is then the pending post's. Approving a pending offer is this same call with `active`.
 */
export async function publishOfferOrPost(
  ownerId: string,
  collectionId: string,
  offerId: string,
  url: string | null,
  to: "active" | "pending" = "active",
  endsAt?: Date | null
): Promise<void> {
  const { facebookPostId } = await readOfferPlace(collectionId, offerId);
  // The auctions an approval may re-time (#1779), read before anything moves: once approved they are
  // no longer told apart from the post's lots that were already up.
  const approved =
    to === "active" && endsAt !== undefined ? await pendingFacebookAuctions(ownerId, collectionId, offerId) : [];
  if (!facebookPostId) await publishOffer(ownerId, collectionId, offerId, url, to);
  else await publishFacebookPost(ownerId, collectionId, facebookPostId, url, to);
  if (approved.length > 0) {
    await setOffersClosingTime(collectionId, approved, endsAt ?? null);
    // The post in the group is corrected to the closing time the approval states, so the text frozen
    // when it was submitted takes it too — and nothing else (#1800).
    await setFrozenFacebookClosing(collectionId, approved, endsAt ?? null);
  }
}

/**
 * The Facebook auctions an approval takes up with this offer (#1779): the pending auction lots of
 * its post, or the offer itself when it is a pending auction posted alone. Empty off Facebook and for
 * a quick buy, which closes at no time.
 */
async function pendingFacebookAuctions(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<string[]> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { collectionId: true, facebookGroupId: true, facebookPostId: true },
  });
  if (!offer?.facebookGroupId) return [];
  await assertCollectionOwner(ownerId, offer.collectionId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: {
      ...(offer.facebookPostId ? { facebookPostId: offer.facebookPostId } : { id: offerId }),
      state: "pending",
    },
    orderBy: { facebookLotNo: "asc" },
    select: { id: true, listingType: true },
  });
  return lots.filter((l) => isAuctionListing(normalizeListingType(l.listingType))).map((l) => l.id);
}

/**
 * What approving this offer asks about its closing time (#1779), or null when it asks nothing — off
 * Facebook, nothing pending, or no auction among what goes up. The closing time is the one the post's
 * auctions carry (they share it, #1544); the group's length and time of day are its settings **now**,
 * the ones a new auction there would be made with, so the browser can count them from today.
 */
export async function readFacebookApprovalClosing(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<FacebookApprovalClosing | null> {
  const auctions = await pendingFacebookAuctions(ownerId, collectionId, offerId);
  if (auctions.length === 0) return null;
  const [first, offer] = await Promise.all([
    collectionDb(collectionId).offer.findUniqueOrThrow({ where: { id: auctions[0], collectionId }, select: { endsAt: true } }),
    collectionDb(collectionId).offer.findUniqueOrThrow({ where: { id: offerId, collectionId }, select: { facebookGroupId: true } }),
  ]);
  const settings = await readFacebookGroupSettings(collectionId, offer.facebookGroupId!);
  return {
    endsAt: first.endsAt?.toISOString() ?? null,
    auctionDays: settings.auctionDays,
    closingTime: settings.closingTime,
  };
}

/**
 * Take a post holding several lots live (ADR-0061 §3, amended by #1668): the collector has posted the
 * kit by hand and pastes back where it went up.
 *
 * Each lot goes `ready → active` through the ordinary transition, so every gate an activation asks —
 * the price, a promised copy (#639), a copy in another Facebook auction (§5) — is asked of each. A lot
 * not yet Ready refuses the whole post, by number, before anything moves. A lot already active is
 * left as it is, so a refusal halfway through is finished by activating again. The link is written
 * last, once every lot is up, into **every lot with no listing link of its own** — a lot already
 * carrying its own photo's link keeps it. A blank link activates the lots and writes nothing, as it
 * does on every other platform.
 *
 * A post the group holds for approval (#1778) walks the same path twice. Submitted, `to` is `pending`:
 * each Ready lot goes `ready → pending` and the link is the pending post's. Approved, `to` is `active`:
 * each pending lot goes `pending → active`, and the final link replaces the post's pending link
 * ({@link facebookPostLink}) wherever a lot carries it, since that address is the one that moved; a
 * lot's own photo link is still left as it is. A lot sold or withdrawn while the post waited does not
 * hold the approval back (#2290) — a buyer may answer a pending post — and is left as it is.
 */
export async function publishFacebookPost(
  ownerId: string,
  collectionId: string,
  postId: string,
  url: string | null,
  to: "active" | "pending" = "active"
): Promise<{ activated: number }> {
  await assertPostOwner(ownerId, collectionId, postId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: postId },
    orderBy: { facebookLotNo: "asc" },
    select: { id: true, offerNo: true, facebookLotNo: true, state: true, url: true, facebookPostSnapshot: true },
  });
  // A lot sold or withdrawn before the post went up (#2560) stays in it, and nothing of it goes up:
  // it neither moves nor holds the rest back. A post whose every lot went that way has nothing to offer.
  const leftOut = new Set(lots.filter(isFacebookLotLeftOut).map((l) => l.id));
  if (lots.length > 0 && leftOut.size === lots.length) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Every lot of this post is sold or withdrawn, so there is nothing left to put up."
    );
  }
  // Where each lot may start from, and where it is already done: approving finishes a post that was
  // pending, and submitting one leaves a lot already pending where it is. Approving also leaves a lot
  // that closed while the post waited (#2290).
  const approving = lots.some((l) => l.state === "pending") && to === "active";
  const movable = to === "active" ? ["ready", "pending"] : ["ready"];
  const waiting = lots.filter(
    (l) =>
      !movable.includes(l.state) &&
      l.state !== to &&
      !leftOut.has(l.id) &&
      !(approving && isFacebookLotClosed(l.state))
  );
  if (waiting.length > 0) {
    const named = waiting.map((l) => `lot ${l.facebookLotNo} (offer #${l.offerNo}, ${l.state})`).join(", ");
    throw new OfferActionBlockedError("bad-transition", `Every lot must be Ready before the post goes up: ${named}.`);
  }
  // A lot holding a set sold elsewhere keeps the whole post down (#1876): asked of every lot before
  // any of them moves, since the loop below would otherwise put the lots ahead of it up alone.
  for (const lot of lots) {
    if (!isOfferState(lot.state) || leftOut.has(lot.id)) continue;
    const refusal = await readSoldElsewhereRefusal(collectionId, lot.id, lot.state, to);
    if (refusal) {
      throw new OfferActionBlockedError("sold-elsewhere", `Lot ${lot.facebookLotNo} (offer #${lot.offerNo}): ${refusal}`);
    }
  }
  // So does a Ready lot whose photos are being made again (#2114) — covers changed after it was
  // readied — so the post never goes up with the old ones.
  for (const lot of lots) {
    if (leftOut.has(lot.id)) continue;
    const hold = await readPublishPhotoHold(collectionId, lot.id);
    if (hold) {
      throw new OfferActionBlockedError("photos-generating", `Lot ${lot.facebookLotNo} (offer #${lot.offerNo}): ${hold}`);
    }
  }
  const pending = approving ? facebookPostLink(lots.filter((l) => l.state === "pending")) : null;
  let activated = 0;
  for (const lot of lots) {
    if (!movable.includes(lot.state)) continue;
    await setOfferState(ownerId, collectionId, lot.id, to);
    activated += 1;
  }
  const link = url?.trim();
  if (link) {
    // A lot left out never went up, so it has no address in the group (#2560).
    await linkFacebookPostLots(collectionId, postId, link, { leftOut: [...leftOut], replacing: pending });
  }
  return { activated };
}

/**
 * Record that a pending listing was **turned down** (#1778): `pending → ready`, the pending link
 * cleared. A lot of a post holding several takes the whole post back with it — the group approves or
 * rejects the post, not one lot of it — exactly as activating takes the whole post up.
 */
export async function rejectOfferOrPost(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const { facebookPostId } = await readOfferPlace(collectionId, offerId);
  if (!facebookPostId) return setOfferState(ownerId, collectionId, offerId, "ready");
  await assertPostOwner(ownerId, collectionId, facebookPostId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId, state: "pending" },
    select: { id: true },
  });
  if (!lots.some((l) => l.id === offerId)) return setOfferState(ownerId, collectionId, offerId, "ready");
  for (const lot of lots) await setOfferState(ownerId, collectionId, lot.id, "ready");
}

/**
 * Take a post that is not up yet back to Preparing (#2115): every Ready lot goes through the
 * ordinary `ready → preparing`, as each offer's own *Back to preparing* does, so prices, texts,
 * photos and lot order stay. Refused once any lot is past Ready — a post waiting for approval or up
 * has its own moves back. Returns how many lots went back.
 */
export async function takeFacebookPostBackToPreparing(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<number> {
  await assertPostOwner(ownerId, collectionId, postId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: postId },
    orderBy: { facebookLotNo: "asc" },
    select: { id: true, state: true, facebookPostSnapshot: true },
  });
  if (hasFacebookPostGoneUp(lots)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "The post has gone up, so its lots no longer go back to Preparing."
    );
  }
  const ready = lots.filter((l) => l.state === "ready");
  for (const lot of ready) await setOfferState(ownerId, collectionId, lot.id, "preparing");
  return ready.length;
}

/** What taking a post back to Ready did (#1998): the post the lots are Ready in now — the same one,
 *  or the new one they moved into when lots sold or withdrawn stayed behind — and whether it split. */
export interface FacebookBackToReady {
  postId: string;
  postNo: number;
  /** The post left holding the lots that stayed, when the post was split; null otherwise. */
  keptPostNo: number | null;
}

/**
 * Take a Facebook post that is up back to Ready (#1998) — the Publish was a mistake, or the post is
 * gone from the group — asked of any lot of it, since the post moves as one.
 *
 * Only the lots still for sale go back ({@link facebookBackToReadyPlan}); each goes through
 * `takeFacebookOfferBackToReady`, which clears its link, unfreezes its text, stops its days up and
 * clears an auction's recorded bids. A lot sold or withdrawn stays as it is, and then the post is
 * **split**: those lots stay in the post as it went up — its number, lot numbers, links and frozen
 * text — and the lots going back move into a new post in the same group, with the same title and
 * layout, numbered in their lot order. When every lot goes back the post itself is Ready again and
 * nothing new is made.
 *
 * The move into the new post comes first, so a refusal halfway through leaves the lots that went
 * back and the ones still up in one post with nothing sold in it — and asking again finishes it.
 * Refused while the post waits for the group's approval (that is *Rejected — back to Ready*) and
 * once nothing in it is up any more.
 */
export async function takeFacebookPostBackToReady(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<FacebookBackToReady> {
  const offer = await readOfferPlace(collectionId, offerId);
  await readOwnOfferState(ownerId, collectionId, offerId);
  // Every Facebook offer that has gone up is in a post (#1989), so one in none has nothing up.
  if (!offer.facebookPostId) {
    throw new OfferActionBlockedError("bad-transition", "Only a Facebook post that is up goes back to Ready — this offer is in no post.");
  }
  const postId = offer.facebookPostId;
  await assertPostOwner(ownerId, collectionId, postId);
  const post = await collectionDb(collectionId).facebookPost.findUniqueOrThrow({
    where: { id: postId, collectionId },
    select: {
      collectionId: true,
      groupId: true,
      postNo: true,
      title: true,
      titleFollowsOffer: true,
      layout: true,
      lots: {
        orderBy: { facebookLotNo: "asc" },
        select: { id: true, state: true, listingType: true, price: true },
      },
    },
  });
  const lots = post.lots.map((l) => ({
    ...l,
    listingType: normalizeListingType(l.listingType),
    price: l.price.toFixed(2),
  }));
  if (lots.some((l) => l.state === "pending")) {
    throw new OfferActionBlockedError(
      "bad-transition",
      `Post #${post.postNo} is waiting for the group's approval — if the group turned it down, it is *Rejected — back to Ready*.`
    );
  }
  if (!lots.some((l) => l.state === "active" || l.state === "paused")) {
    throw new OfferActionBlockedError(
      "bad-transition",
      `Post #${post.postNo} has nothing up for sale to take back to Ready.`
    );
  }
  const { going, staying } = facebookBackToReadyPlan(lots);

  let target = { postId, postNo: post.postNo, keptPostNo: null as number | null };
  if (staying.length > 0) {
    target = await collectionDb(collectionId).$transaction(async (tx) => {
      const postNo = await allocateEntityNumber(tx, post.collectionId, "facebookPost");
      const split = await tx.facebookPost.create({
        data: {
          collectionId: post.collectionId,
          postNo,
          title: post.title,
          titleFollowsOffer: post.titleFollowsOffer,
          groupId: post.groupId,
          layout: post.layout,
        },
        select: { id: true },
      });
      for (const [index, lot] of going.entries()) {
        await placeOfferInFacebookPostTx(tx, lot.id, { postId: split.id, lotNo: index + 1 });
      }
      return { postId: split.id, postNo, keptPostNo: post.postNo };
    });
  }
  for (const lot of going) {
    if (lot.state === "active" || lot.state === "paused") await takeFacebookOfferBackToReady(ownerId, collectionId, lot.id);
  }
  // The lots' photos follow where they are now: the text they went up with no longer holds them (#1861).
  await syncFacebookPostLotPhotos(collectionId, target.postId);
  if (target.postId !== postId) await syncFacebookPostLotPhotos(collectionId, postId);
  return target;
}

/**
 * Withdraw an offer (#1779). A lot of a post still **waiting for approval** takes every pending lot of
 * the post with it — the post is taken back from the group, not one lot of it — exactly as approving
 * and rejecting do. A lot of a post that is up is withdrawn alone, as before: the post stays, and the
 * lot is simply no longer for sale. A lot already withdrawn with its post is left as it is, so a bulk
 * withdraw ticking several lots of one post reads as done rather than refused.
 *
 * Returns the ids of the offers it withdrew — empty for a lot already withdrawn with its post — so
 * the agent's `withdraw_offer` (#2511) can name the lots that went with the one it was asked about.
 * `→ withdrawn` is the only state this ever writes, which the agent API's boundary test reads off
 * this body.
 */
export async function withdrawOfferOrPost(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<string[]> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { collectionId: true, state: true, facebookPostId: true },
  });
  if (!offer) throw new Error("Offer not found or access denied.");
  if (!offer.facebookPostId) {
    await setOfferState(ownerId, collectionId, offerId, "withdrawn");
    return [offerId];
  }
  await assertPostOwner(ownerId, collectionId, offer.facebookPostId);
  if (offer.state === "withdrawn") return [];
  if (offer.state !== "pending") {
    await setOfferState(ownerId, collectionId, offerId, "withdrawn");
    return [offerId];
  }
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: offer.facebookPostId, state: "pending" },
    select: { id: true },
  });
  for (const lot of lots) await setOfferState(ownerId, collectionId, lot.id, "withdrawn");
  return lots.map((lot) => lot.id);
}

/** A post's lots as *Withdraw post…* reads them (#2590), in lot order. */
async function readWithdrawalLots(collectionId: string, postId: string) {
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { facebookPostId: postId },
    orderBy: [{ facebookLotNo: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      offerNo: true,
      facebookLotNo: true,
      state: true,
      listingType: true,
      price: true,
      facebookPostSnapshot: true,
    },
  });
  return lots.map((l, i) => ({
    ...l,
    lotNo: l.facebookLotNo ?? i + 1,
    listingType: normalizeListingType(l.listingType),
    price: l.price.toFixed(2),
  }));
}

/** What withdrawing a whole post would do (#2590) — what *Withdraw post…* shows before the collector
 *  confirms: how many lots go, how many sold lots stay, the auctions left up for their bids, and
 *  whether the post was submitted to the group. */
export async function readFacebookPostWithdrawal(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<FacebookPostWithdrawal> {
  await assertPostOwner(ownerId, collectionId, postId);
  const post = await collectionDb(collectionId).facebookPost.findUniqueOrThrow({
    where: { id: postId, collectionId },
    select: { postNo: true, title: true },
  });
  const lots = await readWithdrawalLots(collectionId, postId);
  const plan = facebookPostWithdrawalPlan(lots);
  return {
    postNo: post.postNo,
    title: post.title,
    withdrawCount: plan.withdrawing.length,
    soldCount: plan.sold.length,
    bidLots: plan.withBid.map((l) => ({ lotNo: l.lotNo, offerNo: l.offerNo })),
    submitted: hasFacebookPostGoneUp(lots),
  };
}

/**
 * Withdraw a whole post (#2590), in any stage — a post abandoned before it went up, or one taken down
 * in the group with lots unsold. Every lot still for sale is withdrawn, each through `setOfferState`
 * as its own *Withdraw* goes, so its copies are free to be listed again; sold lots and lots already
 * withdrawn stay as they are, and so does an auction up with a recorded bid, which may still sell.
 * Nothing is deleted: the post keeps its lots, its number and its preview link. The post in the
 * Facebook group is not touched. The plan is read again here, so a lot sold since the dialog opened
 * stays sold; a refusal halfway is finished by asking again.
 */
export async function withdrawFacebookPost(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<{ postNo: number; withdrawn: number }> {
  await assertPostOwner(ownerId, collectionId, postId);
  const post = await collectionDb(collectionId).facebookPost.findUniqueOrThrow({ where: { id: postId, collectionId }, select: { postNo: true } });
  const { withdrawing } = facebookPostWithdrawalPlan(await readWithdrawalLots(collectionId, postId));
  for (const lot of withdrawing) await setOfferState(ownerId, collectionId, lot.id, "withdrawn");
  return { postNo: post.postNo, withdrawn: withdrawing.length };
}
