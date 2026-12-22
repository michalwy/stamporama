import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { markContactBuyerTx } from "./contacts/contact-writes";
import { allocateEntityNumber } from "./platform/entity-numbers";
import { OPEN_OFFER_STATES, type OfferListingType, type OfferState } from "./offer-rules";
import { offerNumberLabel } from "./offer-set-rules";
import { formatItemNo } from "./item-number";
import { readOfferPickerContents } from "./offer-picker-contents";
import type { OfferPickerContents } from "./offer-picker-contents-rules";
import { describeCostGaps, describeCostMarks } from "./offer-cost";
import { applyEstimatedPrices } from "./offers/listing-actions";
import { createOffer } from "./offers/create";
import {
  GenerationChangedError,
  writeGeneratedOffers,
} from "./offers/generation";
import { setOfferState, withdrawOpenOffersTx } from "./offers/lifecycle";
import {
  deleteProposalLotsTx,
  detachOffersFromProposalTx,
  placeOfferInProposalTx,
  setProposalLotNoTx,
  takeOfferOutOfProposalTx,
} from "./offers/sale-writes";
import type { NewOfferInput } from "./offers/input";
import { offersTextStatus, type OfferTextStatus } from "./offers/listing-texts";
import { OfferActionBlockedError } from "./offers/errors";
import { readPrepareOffers, type PrepareOffer } from "./offers/prepare";
import { deleteVariants } from "./offer-photo-generation";
import { readLotCopyPhotos, readLotGroupTitles, readLotSales, type LotGroupTitles } from "./offer-lot-groups";
import { DIRECT_PLATFORM_MODULE } from "./platform-modules";
import { ensureModulePlatforms } from "./platforms";
import { parsePrice } from "./sale-rules";
import { isSaleSent, UNSENT_SALE_STATUSES, type SaleStatus } from "./sale-status";
import {
  markSaleWrittenByApi,
  recordProposalSaleLines,
  soldItemIds,
  type SaleLineDraft,
} from "./sales/sale-core";
import { saleLineAddedAction } from "./sale-review";
import { hasFacebookPostGoneUp } from "./facebook-post-rules";
import { groupPosts } from "./platform-module-registry";
import {
  postProposalRefusal,
  proposalConversionRefusal,
  proposalDeleteRefusal,
  proposalRenumbersLots,
  proposalTakesLots,
  proposalLotCurrency,
  proposalLotRefusal,
  proposalSaleLotRefusal,
  proposalSaleTargetRefusal,
  proposalLotsRefusal,
  proposalMoveRefusal,
  proposalNewLotSets,
  proposalSaleLotNote,
  proposalStatusAfter,
  proposalStatusOf,
  proposalLotPick,
  proposalTotal,
  type ProposalDeletion,
  type ProposalLotPacking,
  type ProposalLotPick,
  type ProposalMove,
  type ProposalStatus,
} from "./proposal-rules";

// Proposals (#2287; ADR-0075): an offer prepared for one contact — lots chosen and priced for that
// person on the collection's Direct platform, sent to them, then sold as whichever lots they take
// (#2289) or declined. Built like a Facebook post: the proposal is the workspace and its lots are
// ordinary offers (`Offer.proposalId`), so pricing, photos and texts are the offers' own and nothing
// here restates them. The rules are `proposal-rules.ts`.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<{ baseCurrency: string }> {
  const collection = await collectionDb(collectionId).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { baseCurrency: true },
  });
  if (!collection) throw new Error("Collection not found");
  return collection;
}

async function assertProposalOwner(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<{ status: ProposalStatus; everSent: boolean; postId: string | null }> {
  const proposal = await collectionDb(collectionId).proposal.findUnique({
    where: { id: proposalId, collectionId },
    select: { status: true, sentAt: true, facebookPostId: true },
  });
  if (!proposal) throw new Error("Proposal not found.");
  await assertCollectionOwner(ownerId, collectionId);
  return {
    status: proposalStatusOf(proposal.status),
    // Reopening keeps the time it was last sent (#2307), so a proposal being prepared again knows the
    // buyer has seen it.
    everSent: proposal.sentAt !== null,
    // Made from a Facebook post (#2602): its lots are the post's, joining and leaving with it.
    postId: proposal.facebookPostId,
  };
}

/** The sentence a proposal made from a post answers a lot added or taken out on its own screen with
 *  (#2602): its lots are the post's. */
function postLotsRefusal(postNo: number | null): string {
  const post = postNo === null ? "the post" : `post #${postNo}`;
  return `This proposal was made from ${post} — its lots are the post's, so add or take them out on the post.`;
}

async function postNoOf(collectionId: string, postId: string): Promise<number | null> {
  const post = await collectionDb(collectionId).facebookPost.findUnique({ where: { id: postId, collectionId }, select: { postNo: true } });
  return post?.postNo ?? null;
}

/**
 * The collection's Direct platform (#2287), switched on or not — a proposal's lots are on it whatever
 * its pickers offer. Made first where the collection does not hold it yet.
 */
export async function getDirectPlatform(collectionId: string): Promise<{ id: string; name: string; enabled: boolean }> {
  const find = () =>
    collectionDb(collectionId).platform.findFirst({
      where: { collectionId, platformModule: DIRECT_PLATFORM_MODULE },
      select: { id: true, name: true, enabled: true },
    });
  const found = await find();
  if (found) return found;
  await ensureModulePlatforms(collectionId);
  const made = await find();
  if (!made) throw new Error("The Direct platform could not be made.");
  return made;
}

/** Make a proposal for `contactId`, empty and being prepared. */
export async function createProposal(
  ownerId: string,
  collectionId: string,
  contactId: string
): Promise<{ proposalId: string; proposalNo: number }> {
  await assertCollectionOwner(ownerId, collectionId);
  const contact = await collectionDb(collectionId).contact.findFirst({ where: { id: contactId, collectionId }, select: { id: true } });
  if (!contact) throw new Error("That contact is not in this collection.");
  // Made now, so the proposal's screen can offer the platform its lots go on from the start.
  await getDirectPlatform(collectionId);
  return collectionDb(collectionId).$transaction(async (tx) => {
    const proposalNo = await allocateEntityNumber(tx, collectionId, "proposal");
    const created = await tx.proposal.create({
      data: { collectionId, contactId, proposalNo },
      select: { id: true },
    });
    return { proposalId: created.id, proposalNo };
  });
}

/**
 * *Make a proposal…* on a Facebook post not yet up (#2602): a Preparing proposal for `contactId` whose
 * lots are the post's own offers — they stay on Facebook in the post's group, keep the post's numbers,
 * and from now on join and leave with the post (`syncPostProposalLots`). Refused once the post is up,
 * and while a proposal made from it is still open: a lot is in one proposal at a time.
 */
export async function createProposalFromPost(
  ownerId: string,
  collectionId: string,
  postId: string,
  contactId: string
): Promise<{ proposalId: string; proposalNo: number }> {
  const post = await collectionDb(collectionId).facebookPost.findUnique({
    where: { id: postId, collectionId },
    select: {
      postNo: true,
      lots: { select: { state: true, facebookPostSnapshot: true } },
    },
  });
  if (!post) throw new Error("Post not found.");
  await assertCollectionOwner(ownerId, collectionId);
  const contact = await collectionDb(collectionId).contact.findFirst({
    where: { id: contactId, collectionId },
    select: { id: true },
  });
  if (!contact) throw new Error("That contact is not in this collection.");
  // Made now, as for any proposal: the message the buyer is sent is Direct's template.
  await getDirectPlatform(collectionId);
  const posts = await groupPosts();
  return collectionDb(collectionId).$transaction(async (tx) => {
    // Asked inside the write, so a proposal made from the post meanwhile still refuses.
    const refusal = postProposalRefusal({
      postNo: post.postNo,
      up: hasFacebookPostGoneUp(post.lots),
      lotCount: post.lots.length,
      openProposal: await posts.readOpenProposal(tx, postId),
    });
    if (refusal) throw new OfferActionBlockedError("not-eligible", refusal);
    const proposalNo = await allocateEntityNumber(tx, collectionId, "proposal");
    const created = await tx.proposal.create({
      data: { collectionId, contactId, proposalNo, facebookPostId: postId },
      select: { id: true },
    });
    await posts.syncProposalLots(tx, postId);
    return { proposalId: created.id, proposalNo };
  });
}

/** The proposal numbered `proposalNo` in the collection, or null. */
export async function findProposalId(ownerId: string, collectionId: string, proposalNo: number): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await collectionDb(collectionId).proposal.findUnique({
    where: { collectionId_proposalNo: { collectionId, proposalNo } },
    select: { id: true },
  });
  return row?.id ?? null;
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────

/** One proposal as the list of proposals and a contact's page draw it. */
export interface ProposalListItem {
  proposalId: string;
  proposalNo: number;
  contact: { id: string; name: string };
  status: ProposalStatus;
  lotCount: number;
  /** The lots still offered — neither sold nor withdrawn. */
  openLotCount: number;
  /** The lots the buyer ticked on the live page (#2601), the ones since sold or withdrawn included. */
  pickedLotCount: number;
  /** When the buyer last changed their ticks, ISO; null while they have changed none (#2628 — the
   *  phone list's *Buyer picked 2 lots · 3 minutes ago*). */
  picksChangedAt: string | null;
  /** The lots not withdrawn, summed at their prices; see `proposalTotal`. */
  total: string;
  unpriced: number;
  currency: string;
  /** `YYYY-MM-DD`. */
  createdOn: string;
  sentOn: string | null;
}

export interface ProposalListFilters {
  /** Any of these statuses; empty is every one. */
  statuses?: readonly ProposalStatus[];
  contactId?: string;
  /** Only the proposals with a lot the buyer ticked on the live page (#2601) — the agent API's
   *  `picked` (#2607). */
  withBuyerPicks?: boolean;
  offset?: number;
  pageSize?: number;
}

const LOT_FIGURES_SELECT = {
  state: true,
  listingType: true,
  price: true,
  startingPrice: true,
  currency: true,
} as const;

const LIST_SELECT = {
  id: true,
  proposalNo: true,
  status: true,
  createdAt: true,
  sentAt: true,
  buyerPicksChangedAt: true,
  contact: { select: { id: true, name: true } },
  lots: { select: { ...LOT_FIGURES_SELECT, proposalPickedAt: true } },
} as const;

type LotFigures = {
  state: string;
  listingType: string;
  price: Prisma.Decimal;
  startingPrice: Prisma.Decimal | null;
  currency: string;
};

function totalLots(lots: readonly LotFigures[]) {
  return lots.map((lot) => ({
    state: lot.state as OfferState,
    listingType: lot.listingType as OfferListingType,
    price: lot.price.toFixed(2),
    startingPrice: lot.startingPrice?.toFixed(2) ?? null,
  }));
}

function toListItem(
  row: Prisma.ProposalGetPayload<{ select: typeof LIST_SELECT }>,
  currency: string
): ProposalListItem {
  const { total, unpriced } = proposalTotal(totalLots(row.lots));
  return {
    proposalId: row.id,
    proposalNo: row.proposalNo,
    contact: row.contact,
    status: proposalStatusOf(row.status),
    lotCount: row.lots.length,
    openLotCount: row.lots.filter((lot) => (OPEN_OFFER_STATES as readonly string[]).includes(lot.state)).length,
    pickedLotCount: row.lots.filter((lot) => lot.proposalPickedAt !== null).length,
    picksChangedAt: row.buyerPicksChangedAt?.toISOString() ?? null,
    total,
    unpriced,
    currency: row.lots[0]?.currency ?? currency,
    createdOn: row.createdAt.toISOString().slice(0, 10),
    sentOn: row.sentAt?.toISOString().slice(0, 10) ?? null,
  };
}

/** The currency a proposal with no lots yet states its total in: the Direct platform's, else the
 *  collection's. */
async function directCurrency(collectionId: string, baseCurrency: string): Promise<string> {
  const direct = await collectionDb(collectionId).platform.findFirst({
    where: { collectionId, platformModule: DIRECT_PLATFORM_MODULE },
    select: { platformCurrency: true },
  });
  return direct?.platformCurrency ?? baseCurrency;
}

/** Every proposal of the collection, newest first, paged by offset like the other lists. */
/** What the list narrows by, built once so the page and its count cannot narrow differently. */
function proposalListWhere(collectionId: string, filters: ProposalListFilters): Prisma.ProposalWhereInput {
  return {
    collectionId,
    ...(filters.statuses?.length ? { status: { in: [...filters.statuses] } } : {}),
    ...(filters.contactId ? { contactId: filters.contactId } : {}),
    // Any lot ticked, a lot since sold or withdrawn included — as `pickedLotCount` counts them.
    ...(filters.withBuyerPicks ? { lots: { some: { proposalPickedAt: { not: null } } } } : {}),
  };
}

export async function listProposalsPaginated(
  ownerId: string,
  collectionId: string,
  filters: ProposalListFilters = {}
): Promise<{ items: ProposalListItem[]; nextCursor: string | null }> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;
  const rows = await collectionDb(collectionId).proposal.findMany({
    where: proposalListWhere(collectionId, filters),
    orderBy: { proposalNo: "desc" },
    take: pageSize + 1,
    skip: offset,
    select: LIST_SELECT,
  });
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const currency = await directCurrency(collectionId, baseCurrency);
  return {
    items: page.map((row) => toListItem(row, currency)),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/** How many proposals the list's filters match — the agent API's `total` (#2303). */
export async function countProposals(
  ownerId: string,
  collectionId: string,
  filters: ProposalListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).proposal.count({ where: proposalListWhere(collectionId, filters) });
}

/** A contact's proposals, newest first — every one, as the contact's page lists them. The caller has
 *  asserted the contact's ownership. */
export async function listContactProposals(collectionId: string, contactId: string): Promise<ProposalListItem[]> {
  const { baseCurrency } = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });
  const rows = await collectionDb(collectionId).proposal.findMany({
    where: { collectionId, contactId },
    orderBy: { proposalNo: "desc" },
    select: LIST_SELECT,
  });
  const currency = await directCurrency(collectionId, baseCurrency);
  return rows.map((row) => toListItem(row, currency));
}

/** A proposal a new offer can be made a lot of — what *New offer*'s Proposal field (#2304) and the
 *  offer generator's *Into proposal* list. */
export interface ProposalTakingLots {
  proposalId: string;
  proposalNo: number;
  contactName: string;
  status: ProposalStatus;
}

/** The proposals being prepared — the only ones that take lots (#2307), so the only ones *New offer*
 *  and the offer generator offer to put new offers into. */
export async function listPreparingProposals(ownerId: string, collectionId: string): Promise<ProposalTakingLots[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).proposal.findMany({
    // A proposal made from a post (#2602) takes the post's lots only, so new offers are never put in it.
    where: { collectionId, status: "preparing", facebookPostId: null },
    orderBy: { proposalNo: "desc" },
    select: { id: true, proposalNo: true, status: true, contact: { select: { name: true } } },
  });
  return rows.map((row) => ({
    proposalId: row.id,
    proposalNo: row.proposalNo,
    contactName: row.contact.name,
    status: proposalStatusOf(row.status),
  }));
}

// ── The screen ───────────────────────────────────────────────────────────────────────────────────

/** One lot as the proposal's screen lists it. */
export interface ProposalLot {
  offerId: string;
  offerNo: number;
  /** Its number in the proposal (#2288) — the one the buyer's photos, document and message carry. */
  lotNo: number;
  title: string;
  state: OfferState;
  listingType: OfferListingType;
  /** What it is offered at, or null while it has no price. */
  price: string | null;
  currency: string;
  setCount: number;
  /** The lowest of its copies' catalogue numbers as a sort key — what sorting the lots by catalogue
   *  number orders them by (#2313); null when none carries one, and while the proposal is not being
   *  prepared, since only then can the lots be put in another order. */
  catalogSortKey: string | null;
  /** Its first copy's front photo (#2313), which its row shows while the lot has no photo of its own,
   *  so its stamps are always in view; null when no copy has one. */
  copyPhotoId: string | null;
  /** Whether the buyer ticked it on the live page (#2601) — and whether it is still offered. */
  pick: ProposalLotPick;
}

export interface ProposalScreen {
  proposalId: string;
  proposalNo: number;
  collectionId: string;
  status: ProposalStatus;
  contact: { id: string; name: string };
  /** `YYYY-MM-DD`. */
  createdOn: string;
  sentOn: string | null;
  closedOn: string | null;
  /** The Direct platform the lots are offered on — the one whose message template the buyer is sent. */
  platform: { id: string; name: string; enabled: boolean };
  /** The Facebook post it was made from (#2602) — its lots are the post's own, on Facebook — or null. */
  post: { postId: string; postNo: number; title: string | null; groupName: string } | null;
  /** The sale its accepted lots went into (#2289), once sold — null before, and if that sale was
   *  deleted since. */
  sale: { saleId: string; saleNo: number; platformName: string } | null;
  lots: ProposalLot[];
  total: string;
  unpriced: number;
  currency: string;
  /** Keyed by the lot's offer id: the sales it left on (#2313), as a post's screen has them. */
  sales: Record<string, { id: string; saleNo: number }[]>;
  /** By the lot's offer id: where its title and description stand against their templates (#1983) —
   *  out of date, written by hand — or null unless the proposal is being prepared (#2307). */
  lotTexts: Record<string, OfferTextStatus> | null;
  /** What *Title template for all lots…* works from (#2033), or null unless it is being prepared. */
  lotTitles: LotGroupTitles | null;
  /** What the buyer ticked on the live page (#2601): how many lots, and when they last ticked or
   *  unticked one (ISO) — null while no lot is ticked. */
  buyerPicks: { count: number; changedAt: string | null } | null;
}

const SCREEN_LOT_SELECT = {
  id: true,
  offerNo: true,
  proposalLotNo: true,
  proposalPickedAt: true,
  name: true,
  ...LOT_FIGURES_SELECT,
  _count: { select: { sets: true } },
} as const;

type ScreenLotRow = Prisma.OfferGetPayload<{ select: typeof SCREEN_LOT_SELECT }>;

/** The lots as the screen lists them, in the order given. The catalogue sort keys are read only while
 *  the lots can be put in another order. */
async function readScreenLots(
  collectionId: string,
  rows: readonly ScreenLotRow[],
  editable: boolean,
  firstIndex = 0
): Promise<ProposalLot[]> {
  const ids = rows.map((r) => r.id);
  const [kitLots, copyPhotos] = await Promise.all([
    editable
      ? groupPosts().then((posts) => posts.readKitLots(collectionId, { id: { in: ids } }))
      : Promise.resolve([]),
    readLotCopyPhotos(collectionId, ids),
  ]);
  const sortKeys = new Map(kitLots.map((l) => [l.offerId, l.catalogSortKey]));
  const figures = totalLots(rows);
  return rows.map((lot, i) => {
    const f = figures[i]!;
    const stated = f.listingType === "auction" ? f.startingPrice : f.price;
    return {
      offerId: lot.id,
      offerNo: lot.offerNo,
      lotNo: lot.proposalLotNo ?? firstIndex + i + 1,
      title: offerNumberLabel(lot.name, lot.offerNo),
      state: f.state,
      listingType: f.listingType,
      price: stated !== null && Number(stated) > 0 ? stated : null,
      currency: lot.currency,
      setCount: lot._count.sets,
      catalogSortKey: sortKeys.get(lot.id) ?? null,
      copyPhotoId: copyPhotos[lot.id] ?? null,
      pick: proposalLotPick(lot.proposalPickedAt, f.state),
    };
  });
}

export async function getProposalScreen(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalScreen | null> {
  const row = await collectionDb(collectionId).proposal.findUnique({
    where: { id: proposalId, collectionId },
    select: {
      id: true,
      proposalNo: true,
      status: true,
      createdAt: true,
      sentAt: true,
      closedAt: true,
      buyerPicksChangedAt: true,
      contact: { select: { id: true, name: true } },
      sale: { select: { id: true, saleNo: true, platform: { select: { name: true } } } },
      facebookPost: {
        select: { id: true, postNo: true, title: true, group: { select: { name: true, platformId: true } } },
      },
      lots: {
        orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }],
        select: SCREEN_LOT_SELECT,
      },
    },
  });
  if (!row) return null;
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const platform = await getDirectPlatform(collectionId);
  const status = proposalStatusOf(row.status);
  const editable = proposalTakesLots(status);
  const { total, unpriced } = proposalTotal(totalLots(row.lots));
  const currency = row.lots[0]?.currency ?? (await directCurrency(collectionId, baseCurrency));
  const ids = row.lots.map((lot) => lot.id);
  const [lots, sales, lotTexts, lotTitles] = await Promise.all([
    readScreenLots(collectionId, row.lots, editable),
    readLotSales(collectionId, ids),
    editable ? offersTextStatus(ownerId, collectionId, ids).then((m) => Object.fromEntries(m)) : null,
    // A post's lots fall back to its group's platform's title template, not Direct's (#2602).
    editable ? readLotGroupTitles(collectionId, row.facebookPost?.group.platformId ?? platform.id, ids) : null,
  ]);
  return {
    proposalId: row.id,
    proposalNo: row.proposalNo,
    collectionId,
    status,
    contact: row.contact,
    createdOn: row.createdAt.toISOString().slice(0, 10),
    sentOn: row.sentAt?.toISOString().slice(0, 10) ?? null,
    closedOn: row.closedAt?.toISOString().slice(0, 10) ?? null,
    platform,
    post: row.facebookPost && {
      postId: row.facebookPost.id,
      postNo: row.facebookPost.postNo,
      title: row.facebookPost.title,
      groupName: row.facebookPost.group.name,
    },
    sale: row.sale && { saleId: row.sale.id, saleNo: row.sale.saleNo, platformName: row.sale.platform.name },
    lots,
    total,
    unpriced,
    currency,
    sales,
    lotTexts,
    lotTitles,
    buyerPicks: buyerPicksOf(row.lots, row.buyerPicksChangedAt),
  };
}

/** The screen's *Buyer picked 3 lots · 2 h ago*: every lot ticked, null while none is (#2601). */
function buyerPicksOf(
  lots: readonly { proposalPickedAt: Date | null }[],
  changedAt: Date | null
): ProposalScreen["buyerPicks"] {
  const count = lots.filter((lot) => lot.proposalPickedAt !== null).length;
  return count === 0 ? null : { count, changedAt: changedAt?.toISOString() ?? null };
}

/** One lot of a proposal as its screen shows it (#2313): what changes when a price, a title or the
 *  lot's own state is saved from its row — written into the screen in place of reading every lot. */
export interface ProposalLotUpdate {
  lot: ProposalLot;
  /** Its Prepare row; null unless the proposal is being prepared and the lot is open. */
  prepare: PrepareOffer | null;
  /** Where its title and description stand (#1983); null unless the proposal is being prepared. */
  text: OfferTextStatus | null;
  /** Whether its title was written by hand — its place in `lotTitles.handWritten` (#2033). */
  handWritten: boolean;
  /** The proposal's total and unpriced count with the lot's figure in them. */
  total: string;
  unpriced: number;
}

/**
 * One lot of a proposal, read as {@link getProposalScreen} and {@link getProposalLotsPrepare} read
 * every lot (#2313, #2221's rule for a post): pricing twenty lots one after another re-read every lot
 * for each figure. Null for an offer that is not a lot of this proposal — taken out, or the proposal
 * gone.
 */
export async function getProposalLot(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  offerId: string
): Promise<ProposalLotUpdate | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const proposal = await collectionDb(collectionId).proposal.findFirst({
    where: { id: proposalId, collectionId },
    select: {
      status: true,
      lots: { orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }], select: { ...SCREEN_LOT_SELECT, nameEdited: true } },
    },
  });
  const index = proposal?.lots.findIndex((l) => l.id === offerId) ?? -1;
  if (!proposal || index < 0) return null;
  const own = proposal.lots[index]!;
  const editable = proposalTakesLots(proposalStatusOf(proposal.status));
  const { total, unpriced } = proposalTotal(totalLots(proposal.lots));
  const [[lot], prepare, text] = await Promise.all([
    readScreenLots(collectionId, [own], editable, index),
    editable ? readPrepareOffers(ownerId, collectionId, [offerId], OPEN_OFFER_STATES) : Promise.resolve([]),
    editable ? offersTextStatus(ownerId, collectionId, [offerId]) : Promise.resolve(new Map<string, OfferTextStatus>()),
  ]);
  return {
    lot: lot!,
    prepare: prepare[0] ?? null,
    text: text.get(offerId) ?? null,
    handWritten: own.nameEdited,
    total,
    unpriced,
  };
}

/** The proposal's open lots as Prepare rows — what its screen prices them with, as a post's screen
 *  does (#2031). Empty unless the proposal is being prepared: a sent one is fixed (#2307). `only`
 *  answers for those lots alone — what the screen asks after while their photos are made (#2639). */
export async function getProposalLotsPrepare(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  only?: readonly string[]
): Promise<Record<string, PrepareOffer>> {
  const proposal = await collectionDb(collectionId).proposal.findFirst({
    where: { id: proposalId, collectionId },
    select: { status: true, lots: { select: { id: true }, orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }] } },
  });
  if (!proposal) throw new Error("Proposal not found.");
  await assertCollectionOwner(ownerId, collectionId);
  if (!proposalTakesLots(proposalStatusOf(proposal.status))) return {};
  const rows = await readPrepareOffers(
    ownerId,
    collectionId,
    proposal.lots.map((lot) => lot.id).filter((id) => !only || only.includes(id)),
    OPEN_OFFER_STATES
  );
  return Object.fromEntries(rows.map((row) => [row.id, row]));
}

// ── Lots ─────────────────────────────────────────────────────────────────────────────────────────

/** An offer *Add offers…* lists: open, on Direct, in no proposal. */
export interface ProposalLotCandidate {
  offerId: string;
  offerNo: number;
  title: string;
  state: OfferState;
  price: string | null;
  currency: string;
  /** What the row shows of it (#2309): its own title, photo and stamps, and what its search reaches. */
  contents: OfferPickerContents;
}

export async function listProposalLotCandidates(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalLotCandidate[]> {
  const { postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  // A proposal made from a post takes the post's lots only (#2602).
  if (postId) return [];
  const direct = await getDirectPlatform(collectionId);
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { collectionId, platformId: direct.id, proposalId: null, state: { in: [...OPEN_OFFER_STATES] } },
    orderBy: { offerNo: "desc" },
    select: { id: true, offerNo: true, name: true, ...LOT_FIGURES_SELECT },
  });
  const contents = await readOfferPickerContents(
    collectionId,
    rows.map((row) => row.id)
  );
  return rows.map((row) => {
    const [f] = totalLots([row]);
    const stated = f!.listingType === "auction" ? f!.startingPrice : f!.price;
    return {
      offerId: row.id,
      offerNo: row.offerNo,
      title: offerNumberLabel(row.name, row.offerNo),
      state: f!.state,
      price: stated !== null && Number(stated) > 0 ? stated : null,
      currency: row.currency,
      contents: contents.get(row.id)!,
    };
  });
}

/**
 * Make `offerIds` lots of the proposal, inside `tx` — what *Add offers…* and the offer generator
 * (#1287) both write through. Every offer is asked `proposalLotRefusal` first, and one refused
 * refuses them all by name, so nothing is half added. The new lots take the next free lot numbers
 * (#2288), in offer-number order.
 */
export async function writeProposalLots(
  tx: DbTransaction,
  collectionId: string,
  proposalId: string,
  offerIds: readonly string[]
): Promise<void> {
  const proposal = await tx.proposal.findFirst({
    where: { id: proposalId, collectionId },
    select: { status: true, facebookPost: { select: { postNo: true } } },
  });
  if (!proposal) throw new OfferActionBlockedError("not-eligible", "That proposal is not in this collection.");
  const closed = proposalLotsRefusal(proposalStatusOf(proposal.status));
  if (closed) throw new OfferActionBlockedError("not-eligible", closed);
  if (proposal.facebookPost) throw new OfferActionBlockedError("not-eligible", postLotsRefusal(proposal.facebookPost.postNo));
  if (offerIds.length === 0) return;
  const direct = await tx.platform.findFirst({
    where: { collectionId, platformModule: DIRECT_PLATFORM_MODULE },
    select: { id: true },
  });
  const offers = await tx.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: { id: true, offerNo: true, platformId: true, state: true, proposalId: true },
  });
  if (offers.length !== new Set(offerIds).size) {
    throw new OfferActionBlockedError("not-eligible", "An offer asked for is not in this collection any more.");
  }
  for (const offer of offers) {
    const refusal = proposalLotRefusal(
      {
        offerNo: offer.offerNo,
        onDirect: direct !== null && offer.platformId === direct.id,
        state: offer.state as OfferState,
        proposalId: offer.proposalId,
      },
      proposalId
    );
    if (refusal) throw new OfferActionBlockedError("not-eligible", refusal);
  }
  const last = await tx.offer.aggregate({ where: { proposalId }, _max: { proposalLotNo: true } });
  const first = (last._max.proposalLotNo ?? 0) + 1;
  const joining = [...offers].sort((a, b) => a.offerNo - b.offerNo);
  for (const [index, offer] of joining.entries()) {
    // A pick is the buyer's of this proposal (#2601): none follows an offer in from anywhere.
    await placeOfferInProposalTx(tx, offer.id, proposalId, first + index);
  }
}

/**
 * Number the proposal's lots 1…n again in their order (#2288) — after one is taken out of a proposal
 * still being prepared, so what the buyer is first sent has no gaps. Never once it is sent: the buyer
 * holds the numbers then. Through negatives first, since the unique index is checked row by row.
 */
async function renumberProposalLots(tx: DbTransaction, proposalId: string): Promise<void> {
  const lots = await tx.offer.findMany({
    where: { proposalId },
    orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }],
    select: { id: true },
  });
  for (const [index, lot] of lots.entries()) {
    await setProposalLotNoTx(tx, lot.id, -1 - index);
  }
  for (const [index, lot] of lots.entries()) {
    await setProposalLotNoTx(tx, lot.id, index + 1);
  }
}

/** *Add offers…* on the proposal's screen: existing Direct offers become its lots. */
export async function addProposalLots(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  offerIds: readonly string[]
): Promise<void> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  if (offerIds.length === 0) throw new OfferActionBlockedError("empty", "Pick at least one offer to add.");
  await collectionDb(collectionId).$transaction((tx) => writeProposalLots(tx, collectionId, proposalId, offerIds));
}

/** Take a lot out of a proposal being prepared: the offer stays, an ordinary Direct offer. The lots
 *  after it move up a number until the buyer has been sent them (#2288); a proposal reopened after it
 *  was sent (#2307) keeps the numbers. */
export async function removeProposalLot(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  offerId: string
): Promise<void> {
  const { status, everSent, postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const closed = proposalLotsRefusal(status);
  if (closed) throw new OfferActionBlockedError("not-eligible", closed);
  if (postId) throw new OfferActionBlockedError("not-eligible", postLotsRefusal(await postNoOf(collectionId, postId)));
  await collectionDb(collectionId).$transaction(async (tx) => {
    // A lot taken out loses its pick (#2601).
    const count = await takeOfferOutOfProposalTx(tx, { offerId, collectionId, proposalId });
    if (count === 0) throw new OfferActionBlockedError("not-eligible", "That offer is not a lot of this proposal.");
    if (proposalRenumbersLots(status, everSent)) await renumberProposalLots(tx, proposalId);
  });
}

/** What *New lots…* made: how many lots, and how many of them have no estimate to be priced at. */
export interface ProposalNewLotsResult {
  lots: number;
  unpriced: number;
}

/**
 * *New lots…* on the proposal's screen (#2299): the copies picked become new Direct offers that are
 * the proposal's next lots — an offer each, or one offer of them all (`proposalNewLotSets`). Each is
 * made exactly as Generate offers makes one (`writeGeneratedOffers`: Preparing, titled from Direct's
 * templates) and joins the proposal in the same transaction, so a proposal closed meanwhile, or a copy
 * sold or put on another Direct offer since it was picked, makes nothing. Each new lot then takes its
 * estimated price where it has one, as *Use estimated price* gives it, and is priced on the proposal
 * like any lot.
 */
export async function makeProposalLots(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  itemIds: readonly string[],
  packing: ProposalLotPacking
): Promise<ProposalNewLotsResult> {
  const { status } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const closed = proposalLotsRefusal(status);
  if (closed) throw new OfferActionBlockedError("not-eligible", closed);
  const newOffers = proposalNewLotSets(itemIds, packing);
  if (newOffers.length === 0) throw new OfferActionBlockedError("empty", "Pick at least one copy.");
  const direct = await getDirectPlatform(collectionId);

  let createdOfferIds: string[];
  try {
    ({ createdOfferIds } = await writeGeneratedOffers(
      ownerId,
      collectionId,
      { platformId: direct.id, facebookGroupId: null, endsAt: null, newOffers, additions: [] },
      { inTransaction: (tx, created) => writeProposalLots(tx, collectionId, proposalId, created) }
    ));
  } catch (e) {
    if (e instanceof GenerationChangedError && e.drift.kind === "copy") {
      const item = await collectionDb(collectionId).item.findFirst({ where: { id: e.drift.itemId, collectionId }, select: { itemNo: true } });
      const copy = item ? `Copy ${formatItemNo(item.itemNo)}` : "A copy";
      throw new OfferActionBlockedError(
        "not-eligible",
        `${copy} has sold or gone onto another ${direct.name} offer since it was picked. No lot was made.`
      );
    }
    throw e;
  }
  const { skipped } = await applyEstimatedPrices(ownerId, collectionId, createdOfferIds);
  return { lots: createdOfferIds.length, unpriced: skipped.length };
}

/** What *New offer* made into a proposal (#2304): the offer, and the lot it became. */
export interface ProposalLotCreated {
  offerId: string;
  proposalNo: number;
  lotNo: number;
}

/**
 * *New offer* with a proposal chosen (#2304): the offer is made exactly as the form makes any other —
 * its copies, title, price and listing type the form's own — and becomes the proposal's next lot in the
 * same transaction, so an offer the proposal would refuse (not on Direct, or the proposal sent or closed
 * meanwhile, #2307) is never made.
 */
export async function createProposalLot(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  input: NewOfferInput,
  opts: { seedItemIds?: string[]; seedPerCopy?: boolean } = {}
): Promise<ProposalLotCreated> {
  await assertCollectionOwner(ownerId, collectionId);
  // Filled in by the transaction, which is the only place the lot's number is known.
  const joined = { proposalNo: 0, lotNo: 0 };
  const offerId = await createOffer(ownerId, collectionId, input, {
    ...opts,
    inTransaction: async (tx, id) => {
      await writeProposalLots(tx, collectionId, proposalId, [id]);
      const row = await tx.offer.findUniqueOrThrow({
        where: { id, collectionId },
        select: { proposalLotNo: true, proposal: { select: { proposalNo: true } } },
      });
      joined.proposalNo = row.proposal!.proposalNo;
      joined.lotNo = row.proposalLotNo!;
    },
  });
  return { offerId, ...joined };
}

// ── Moves ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Mark the proposal sent, reopen a sent one, or decline it. Reopening (#2307) puts it back to Preparing
 * and keeps the time it was sent, so its screen can say the buyer has seen an earlier version; sending
 * it again stamps the new time. Declining withdraws every lot still open — each through the offer's own
 * transition, so a withdrawal is exactly what it is anywhere else — and then closes the proposal; a lot
 * that cannot be withdrawn refuses the decline with the proposal still open.
 */
export async function moveProposal(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  move: ProposalMove
): Promise<void> {
  const { status, postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const lots = await collectionDb(collectionId).offer.findMany({
    where: { proposalId },
    orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }],
    select: { id: true, state: true },
  });
  const refusal = proposalMoveRefusal(status, move, lots.length);
  if (refusal) throw new OfferActionBlockedError("bad-transition", refusal);
  // Declining a proposal made from a post withdraws nothing (#2602): its lots stay in the post.
  if (move === "decline" && !postId) {
    for (const lot of lots) {
      if ((OPEN_OFFER_STATES as readonly string[]).includes(lot.state)) {
        await setOfferState(ownerId, collectionId, lot.id, "withdrawn");
      }
    }
  }
  const now = new Date();
  await collectionDb(collectionId).proposal.update({
    where: { id: proposalId, collectionId },
    data: {
      status: proposalStatusAfter(move),
      ...(move === "send" ? { sentAt: now } : move === "decline" ? { closedAt: now } : {}),
    },
  });
}

// ── Deleting (#2641) ─────────────────────────────────────────────────────────────────────────────

/** A proposal's lots split as deleting it treats them: the ones that go with it, and the ones that stay
 *  — a lot with a sold set (its sale keeps it), and every lot of a proposal made from a post (the
 *  post's). */
async function readDeletionLots(db: DbTransaction, proposalId: string, postId: string | null) {
  const lots = await db.offer.findMany({ where: { proposalId }, select: { id: true } });
  const ids = lots.map((l) => l.id);
  const sold = await db.saleLine.findMany({
    where: { offerSet: { offerId: { in: ids } } },
    select: { offerSet: { select: { offerId: true } } },
  });
  const soldIds = new Set(sold.map((s) => s.offerSet?.offerId));
  if (postId) return { deleted: [] as string[], soldKept: [] as string[], postKept: ids };
  return {
    deleted: ids.filter((id) => !soldIds.has(id)),
    soldKept: ids.filter((id) => soldIds.has(id)),
    postKept: [] as string[],
  };
}

/** What *Delete proposal…* shows before the collector confirms (#2641). */
export async function readProposalDeletion(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalDeletion> {
  const { postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const proposal = await collectionDb(collectionId).proposal.findUniqueOrThrow({
    where: { id: proposalId, collectionId },
    select: {
      proposalNo: true,
      status: true,
      contact: { select: { name: true } },
      facebookPost: { select: { postNo: true } },
      shareToken: { select: { id: true } },
    },
  });
  const { deleted, soldKept, postKept } = await collectionDb(collectionId).$transaction((tx) =>
    readDeletionLots(tx, proposalId, postId)
  );
  return {
    proposalNo: proposal.proposalNo,
    contactName: proposal.contact.name,
    status: proposalStatusOf(proposal.status),
    lotCount: deleted.length,
    soldLotCount: soldKept.length,
    post: proposal.facebookPost ? { postNo: proposal.facebookPost.postNo, lotCount: postKept.length } : null,
    hasLink: proposal.shareToken !== null,
  };
}

/**
 * Delete a proposal that is not sold (#2641) — one made by mistake, a test, one of no more use. Its
 * lots go with it, as deleting those offers would take them, and their copies are free again; a lot
 * with a sold set stays with its sale. A proposal made from a post (#2602) deletes no lot: they are the
 * post's and stay in it as they are. Every lot that stays stops naming the proposal — its lot number
 * and the buyer's pick go too (#2601's rule) — so the post can have a new proposal made from it. The
 * buyer's live link is kept, pointing at nothing, and says the offer is no longer available. The
 * proposal's number is never given again (`allocateEntityNumber`). The answer counts what went and
 * what stayed, as the write found it (the agent API's `delete_proposal`, #2642, reports both).
 */
export async function deleteProposal(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<{ proposalNo: number; deletedLots: number; soldLotsKept: number; postLotsKept: number }> {
  await assertProposalOwner(ownerId, collectionId, proposalId);
  const done = await collectionDb(collectionId).$transaction(async (tx) => {
    // Asked again here, inside the write, so a sale made since the dialog opened still refuses.
    const proposal = await tx.proposal.findUniqueOrThrow({
      where: { id: proposalId, collectionId },
      select: { proposalNo: true, status: true, facebookPostId: true },
    });
    const refusal = proposalDeleteRefusal(proposalStatusOf(proposal.status));
    if (refusal) throw new OfferActionBlockedError("bad-transition", refusal);
    const { deleted, soldKept, postKept } = await readDeletionLots(tx, proposalId, proposal.facebookPostId);
    await detachOffersFromProposalTx(tx, [...soldKept, ...postKept]);
    // Every image the offers own goes with their rows by cascade, but never its file: read now, deleted
    // once the write is in.
    const photos = await tx.photo.findMany({
      where: { offerId: { in: deleted } },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    await deleteProposalLotsTx(tx, deleted);
    await tx.proposal.delete({ where: { id: proposalId, collectionId } });
    return {
      proposalNo: proposal.proposalNo,
      deletedLots: deleted.length,
      soldLotsKept: soldKept.length,
      postLotsKept: postKept.length,
      photos,
    };
  });
  await Promise.all(done.photos.map((p) => deleteVariants(p.storageBackend, p.storageKey, p.mime)));
  return {
    proposalNo: done.proposalNo,
    deletedLots: done.deletedLots,
    soldLotsKept: done.soldLotsKept,
    postLotsKept: done.postLotsKept,
  };
}

// ── Becoming a sale (#2289) ──────────────────────────────────────────────────────────────────────

/** A lot as *Convert to sale…* lists it: what it is offered at, and how many of its sets are still
 *  there to sell — each sells at the lot's price, as an offer's sets do. */
export interface ProposalSaleLot {
  offerId: string;
  offerNo: number;
  /** Its lot number (#2288) — the one the buyer answers with. */
  lotNo: number;
  title: string;
  state: OfferState;
  /** What it is offered at, or null while it has no price. */
  price: string | null;
  currency: string;
  setsToSell: number;
  /** Why it cannot be ticked — sold already, withdrawn, nothing left to sell — or null when it can
   *  (#2336). The agent API lists only the open lots. */
  unsellable: string | null;
  /** Its first photo, or its first copy's while it has none (`copy`) — null when neither has one. */
  photo: { photoId: string; copy: boolean } | null;
  /** Its sets' stamps, as an offer picker shows them (#2309). */
  contents: OfferPickerContents;
  setCount: number;
  /** The copies in the sets still to sell. */
  copiesToSell: number;
  /** Its price table's Catalogue and Cost, per set, in its currency — null when unknown, and on a lot
   *  that cannot be sold. */
  catalogPrice: string | null;
  costPrice: string | null;
  /** *estimate*, *incl. opening value* — what the cost is marked with (#2333), or null. */
  costMarks: string | null;
  /** Why some of its copies have no cost (#2333) — empty when every one has. */
  costGaps: string[];
  /** Whether the buyer ticked it on the live page (#2601): the window opens with it ticked, where it
   *  can be sold. */
  picked: boolean;
}

/** One of the contact's sales still open, on any platform, as the dialog offers it. */
export interface ProposalSaleCandidate {
  saleId: string;
  saleNo: number;
  platformName: string;
  /** `YYYY-MM-DD`. */
  soldOn: string;
  status: SaleStatus;
  currency: string;
  lineCount: number;
}

export interface ProposalSaleOptions {
  /** Every lot, in lot order (#2288) — the ones that cannot be sold with {@link ProposalSaleLot.unsellable}. */
  lots: ProposalSaleLot[];
  /** The contact's sales not yet sent, newest first. */
  sales: ProposalSaleCandidate[];
  /** The platform a new sale is on: Direct, or for a proposal made from a post (#2602) the post's. */
  platformName: string;
  /** For a proposal made from a post (#2602): the post's group a new sale is made in, and that the lots
   *  not taken stay in the post rather than being withdrawn. Null for any other proposal. */
  post: { postNo: number; groupName: string } | null;
}

/** The platform a proposal's new sale is on (#2289): Direct, or the post's for one made from a post
 *  (#2602) — a sale on Facebook in the post's group. */
async function newSalePlatform(
  collectionId: string,
  postId: string | null
): Promise<{ id: string; name: string; post: { postNo: number; groupName: string } | null }> {
  if (postId) {
    const post = await collectionDb(collectionId).facebookPost.findUnique({
      where: { id: postId, collectionId },
      select: { postNo: true, group: { select: { name: true, platform: { select: { id: true, name: true } } } } },
    });
    if (post) {
      return { ...post.group.platform, post: { postNo: post.postNo, groupName: post.group.name } };
    }
  }
  const direct = await getDirectPlatform(collectionId);
  return { id: direct.id, name: direct.name, post: null };
}

/** The sets of `offerIds` whose copies have not left yet, by offer — what each lot can still sell. */
async function setsToSell(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, { offerSetId: string; itemIds: string[] }[]>> {
  const sets = await collectionDb(collectionId).offerSet.findMany({
    where: { offerId: { in: [...offerIds] } },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, offerId: true, items: { select: { itemId: true } } },
  });
  const sold = await soldItemIds(collectionId, [...new Set(sets.flatMap((set) => set.items.map((i) => i.itemId)))]);
  const byOffer = new Map<string, { offerSetId: string; itemIds: string[] }[]>();
  for (const set of sets) {
    // A set is whole or nothing: one copy gone retires it, as on every sale.
    if (set.items.length === 0 || set.items.some((i) => sold.has(i.itemId))) continue;
    const list = byOffer.get(set.offerId) ?? [];
    list.push({ offerSetId: set.id, itemIds: set.items.map((i) => i.itemId) });
    byOffer.set(set.offerId, list);
  }
  return byOffer;
}

/** What *Convert to sale…* offers: the lots still open, and the contact's sales still open. */
export async function getProposalSaleOptions(
  ownerId: string,
  collectionId: string,
  proposalId: string
): Promise<ProposalSaleOptions> {
  const { postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const proposal = await collectionDb(collectionId).proposal.findUniqueOrThrow({
    where: { id: proposalId, collectionId },
    select: {
      contactId: true,
      lots: {
        orderBy: [{ proposalLotNo: "asc" }, { offerNo: "asc" }],
        select: {
          id: true,
          offerNo: true,
          proposalLotNo: true,
          proposalPickedAt: true,
          name: true,
          ...LOT_FIGURES_SELECT,
          _count: { select: { sets: true } },
        },
      },
    },
  });
  const ids = proposal.lots.map((lot) => lot.id);
  const openIds = proposal.lots
    .filter((lot) => (OPEN_OFFER_STATES as readonly string[]).includes(lot.state))
    .map((lot) => lot.id);
  // What each row shows of its lot (#2336): its stamps and photo, and the open lots' price tables —
  // the Catalogue and Cost the agreed price is read against.
  const [sets, contents, prepared, sales, salePlatform] = await Promise.all([
    setsToSell(collectionId, ids),
    readOfferPickerContents(collectionId, ids),
    readPrepareOffers(ownerId, collectionId, openIds, OPEN_OFFER_STATES),
    collectionDb(collectionId).sale.findMany({
      where: { collectionId, buyerId: proposal.contactId, status: { in: [...UNSENT_SALE_STATUSES] } },
      orderBy: [{ soldAt: "desc" }, { saleNo: "desc" }],
      select: {
        id: true,
        saleNo: true,
        soldAt: true,
        status: true,
        currency: true,
        platform: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    }),
    newSalePlatform(collectionId, postId),
  ]);
  const prepareById = new Map(prepared.map((row) => [row.id, row]));
  const figures = totalLots(proposal.lots);
  return {
    lots: proposal.lots.map((lot, i) => {
      const f = figures[i]!;
      const stated = f.listingType === "auction" ? f.startingPrice : f.price;
      const left = sets.get(lot.id) ?? [];
      const own = contents.get(lot.id)!;
      const unsellable = proposalSaleLotNote(f.state, left.length);
      const prepare = prepareById.get(lot.id);
      // Figures only for a lot that can be sold — the price agreed is read against them.
      const row = unsellable ? undefined : prepare;
      const picture = prepare?.picturesGenerated ? prepare.pictures[0] : undefined;
      return {
        offerId: lot.id,
        offerNo: lot.offerNo,
        lotNo: lot.proposalLotNo ?? i + 1,
        title: offerNumberLabel(lot.name, lot.offerNo),
        state: f.state,
        price: stated !== null && Number(stated) > 0 ? stated : null,
        currency: lot.currency,
        setsToSell: left.length,
        unsellable,
        photo: picture ? { photoId: picture.photoId, copy: false } : own.photoId ? { photoId: own.photoId, copy: true } : null,
        contents: own,
        setCount: lot._count.sets,
        copiesToSell: left.reduce((n, set) => n + set.itemIds.length, 0),
        catalogPrice: row?.catalogPrice ?? null,
        costPrice: row?.costPrice ?? null,
        costMarks: row
          ? describeCostMarks({ estimated: row.setsTotals.costEstimated, opening: row.setsTotals.costOpening })
          : null,
        costGaps: row ? describeCostGaps(row.setsTotals.costGaps) : [],
        picked: lot.proposalPickedAt !== null,
      };
    }),
    sales: sales.map((sale) => ({
      saleId: sale.id,
      saleNo: sale.saleNo,
      platformName: sale.platform.name,
      soldOn: sale.soldAt.toISOString().slice(0, 10),
      status: sale.status as SaleStatus,
      currency: sale.currency,
      lineCount: sale._count.lines,
    })),
    platformName: salePlatform.name,
    post: salePlatform.post,
  };
}

/** What *Convert to sale…* is asked: the lots the buyer took, each at the price typed for it, and the
 *  sale they go into. */
export interface ProposalSaleInput {
  lots: readonly { offerId: string; price: string }[];
  target: { saleId: string } | { newSale: true };
}

export interface ProposalSaleResult {
  saleId: string;
  saleNo: number;
  /** A new Direct sale was started. */
  created: boolean;
}

/** Today at UTC midnight — the shape `Sale.soldAt` (`@db.Date`) stores. */
function todayUtcDate(): Date {
  return new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/**
 * *Convert to sale…* (#2289; ADR-0075 §6): the ticked lots are sold — every set each still has, at
 * the price typed for the lot — into a new sale on Direct for the proposal's contact, dated today, or
 * into one of the contact's sales not yet sent, **on any platform**, which keeps its platform, buyer,
 * currency and fees. The lots not ticked are withdrawn and the proposal closes as Sold, naming the
 * sale — all in the sale's own transaction, so nothing is half done. A currency the sale does not
 * share is refused, not converted.
 */
export async function convertProposalToSale(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  input: ProposalSaleInput
): Promise<ProposalSaleResult> {
  return sellProposalLots(ownerId, collectionId, proposalId, input, null);
}

/**
 * *Convert to sale…* through the agent API (#2303): the same conversion under the same rules, and the
 * sale marked *to review* (#1948) — created or added to — in the conversion's own transaction, so a
 * sale the agent recorded cannot come out unmarked. Nothing here clears the marker.
 */
export async function convertProposalToSaleThroughApi(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  input: ProposalSaleInput
): Promise<ProposalSaleResult> {
  return sellProposalLots(ownerId, collectionId, proposalId, input, (tx, saleId, created, actions) =>
    markSaleWrittenByApi(tx, saleId, { kind: created ? "created" : "changed", actions })
  );
}

/** What the agent API does in the conversion's transaction: the sale, whether it is new, and what
 *  was added to it, a line per lot. */
type ProposalSaleMark = (tx: DbTransaction, saleId: string, created: boolean, actions: string[]) => Promise<void>;

async function sellProposalLots(
  ownerId: string,
  collectionId: string,
  proposalId: string,
  input: ProposalSaleInput,
  mark: ProposalSaleMark | null
): Promise<ProposalSaleResult> {
  const { status, postId } = await assertProposalOwner(ownerId, collectionId, proposalId);
  const ticked = new Map(input.lots.map((lot) => [lot.offerId, lot.price]));
  const refusal = proposalConversionRefusal(status, ticked.size);
  if (refusal) throw new OfferActionBlockedError("bad-transition", refusal);

  const proposal = await collectionDb(collectionId).proposal.findUniqueOrThrow({
    where: { id: proposalId, collectionId },
    select: { contactId: true, lots: { select: { id: true, offerNo: true, state: true, currency: true } } },
  });
  const lotById = new Map(proposal.lots.map((lot) => [lot.id, lot]));
  const sets = await setsToSell(collectionId, [...ticked.keys()]);
  const drafts: SaleLineDraft[] = [];
  const currencies: string[] = [];
  const actions: string[] = [];
  for (const [offerId, rawPrice] of ticked) {
    const lot = lotById.get(offerId);
    const lotRefusal = proposalSaleLotRefusal({
      offerNo: lot?.offerNo ?? 0,
      state: (lot?.state ?? "withdrawn") as OfferState,
      inProposal: lot !== undefined,
      hasSetToSell: (sets.get(offerId)?.length ?? 0) > 0,
    });
    if (lotRefusal || !lot) throw new OfferActionBlockedError("not-eligible", lotRefusal ?? "That offer is not a lot of this proposal.");
    const price = parsePrice(rawPrice);
    if (!price.ok) throw new OfferActionBlockedError("unpriced", `Offer #${lot.offerNo}: ${price.message}`);
    currencies.push(lot.currency);
    actions.push(saleLineAddedAction({ offerNo: lot.offerNo, price: price.value, currency: lot.currency }));
    for (const set of sets.get(offerId)!) {
      drafts.push({ offerId, offerSetId: set.offerSetId, price: price.value, itemIds: set.itemIds });
    }
  }
  const currency = proposalLotCurrency(currencies);
  if (!currency.ok) throw new OfferActionBlockedError("not-eligible", currency.message);

  if ("saleId" in input.target) {
    const sale = await collectionDb(collectionId).sale.findFirst({
      where: { id: input.target.saleId, collectionId },
      select: { saleNo: true, buyerId: true, status: true, currency: true },
    });
    if (!sale) throw new OfferActionBlockedError("not-eligible", "That sale is not in this collection.");
    const targetRefusal = proposalSaleTargetRefusal(
      { saleNo: sale.saleNo, buyerId: sale.buyerId, sent: isSaleSent(sale.status), currency: sale.currency },
      proposal.contactId,
      currency.currency
    );
    if (targetRefusal) throw new OfferActionBlockedError("not-eligible", targetRefusal);
  } else {
    // Whoever a proposal is sold to is a buyer from now on, as a Facebook buyer becomes one.
    await collectionDb(collectionId).$transaction((tx) => markContactBuyerTx(tx, collectionId, proposal.contactId));
  }

  const salePlatform = await newSalePlatform(collectionId, postId);
  // A proposal made from a post (#2602) withdraws nothing: the lots the buyer did not take stay in the
  // post as they were, ready to go up with it.
  const notTaken = postId ? [] : proposal.lots.filter((lot) => !ticked.has(lot.id)).map((lot) => lot.id);
  const { saleId, created } = await recordProposalSaleLines(
    ownerId,
    collectionId,
    "saleId" in input.target
      ? { saleId: input.target.saleId }
      : {
          header: {
            platformId: salePlatform.id,
            buyerId: proposal.contactId,
            externalRef: null,
            transactionUrl: null,
            soldAt: todayUtcDate(),
            currency: currency.currency,
            buyerHandling: null,
            buyerPaidTotal: null,
            commission: null,
          },
          offerCurrency: currency.currency,
        },
    drafts,
    async (tx, saleId) => {
      // Closed only while still open: a proposal sold or declined meanwhile rolls the sale back.
      const { count } = await tx.proposal.updateMany({
        where: { id: proposalId, collectionId, status: { in: ["preparing", "sent"] } },
        data: { status: "sold", closedAt: new Date(), saleId },
      });
      if (count === 0) {
        throw new OfferActionBlockedError("bad-transition", "This proposal was closed meanwhile — nothing was sold.");
      }
      await withdrawOpenOffersTx(tx, notTaken);
      if (mark) await mark(tx, saleId, !("saleId" in input.target), actions);
    }
  );
  const { saleNo } = await collectionDb(collectionId).sale.findUniqueOrThrow({ where: { id: saleId, collectionId }, select: { saleNo: true } });
  return { saleId, saleNo, created };
}
