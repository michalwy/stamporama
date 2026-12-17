import "server-only";
import { COPY_PICKER_BOUND, type CopyPickerServerSearch } from "./copy-picker-search";
import { colnectMessageTarget, type ColnectMessageTarget } from "./colnect-buyer-message-rules";
import type { BuyerInvitationTemplates } from "./buyer-invitation-rules";
import { buyerMaterialLanguage } from "./languages";
import { searchTextFilter } from "./search-fields";
import { catalogVendorWhere } from "./catalog-search-scope";
import { lotCostInputs } from "./cost-basis";
import { loadCostEstimates } from "./cost-estimates";
import type { CostEstimate } from "./purchase-allocation";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "./db";
import { packedFromPlaces, takeOffLocationTx } from "./location-moves";
import { getOrFetchRate } from "./exchange-rates";
import { type OfferState, isOfferState, OPEN_OFFER_STATES } from "./offer-rules";
import { OPEN_TRADE_STATUSES } from "./contact-page-rules";
import { OPEN_PROPOSAL_STATUSES } from "./proposal-rules";
import {
  freeExtrasBreakASet,
  fromCents,
  orderValueCents,
  rankFreeExtraCandidates,
  rankFreeExtraSeries,
  splitFreeExtraPool,
  toCents,
  type FreeExtraCandidate,
  type FreeExtraPoolCopy,
  type FreeExtraSeriesCandidate,
} from "./free-extra-rules";
import {
  freeExtraFiltersNarrow,
  freeExtraYearFacets,
  freeExtraYearSelects,
  NO_FREE_EXTRA_FILTERS,
  type FreeExtraFilters,
  type FreeExtraYearFacet,
} from "./free-extra-filters";
import { orderedPoolChecklists } from "./lot-builder";
import { loadVariantChains } from "./checklist-variant-rollup";
import type { LotChecklist } from "./lot-builder-rules";
import { issueLineTitle } from "./offer-generator-rules";
import { copiesAsLabelSet, makeOfferLabeller, STAMP_LABEL_SELECT } from "./offer-labels";
import { offerDisplayLabel } from "./offer-set-rules";
import { offerSetOrdinal, saleLineName, type SaleLineName } from "./sale-line-name";
import { offerSaleRefusal, SELLABLE_OFFER_STATES, SELLABLE_PREPARED_POST_LOT_STATES, shipmentGoingBy } from "./sale-rules";
import { distributeSaleShared, type SaleLineInput, type SaleLineNet } from "./sale-allocation";
import {
  buyerPaidCurrencyOf,
  buyerPaidInBase,
  buyerPaidInOtherCurrency,
  buyerPaidInSaleCurrency,
  storedBuyerPaidCurrency,
  type BuyerPaidSale,
} from "./sale-buyer-paid";
import {
  computeCopySaleProfit,
  computeSaleProfit,
  copiesNeedingWeights,
  saleRateMissing,
  sumProfitFigures,
  type CopySaleProfit,
  type EstimatedProfitFigures,
  type ProfitFigures,
  type SaleProfit,
  type SaleProfitLine,
  type UnitProfit,
} from "./sale-profit";
import { dateRangeBounds, type DateRange } from "./profit-and-loss-rules";
import { sortSetItems } from "./offer-set-order";
import { allocateEntityNumber } from "./holdings/copies";
import { buildItemFilterWhere, listItemsPaginated, type ItemListItem } from "./holdings/copy-list";
import { valuateItemsByIds } from "./item-valuation";
import { attributeLineToPurchase } from "./purchase-return";
import { IN_HAND_DELIVERY_STATES } from "./delivery-state";
import { NOT_TRADED_AWAY } from "./trade-exit";
import { resolveShippingOptionForPlatform } from "./shipping-options";
import { markListingContentChanged } from "./offer-listing-sync";
import { LISTED_OFFER_STATES } from "./offer-listing-drift";
import { DIRECT_PLATFORM_MODULE } from "./platform-modules";
import { saleBuyerRatingDraft, type BuyerRatingDraft } from "./buyer-rating-rules";
import { regenerateCleanedUpOfferPhotos } from "./offer-photo-generation";
import { assertCarrierInCollection, assertCarrierServiceInCollection } from "./carriers";
import { deleteConversationAttachmentBytes } from "./conversation-attachments";
import { saleAttachmentRefs } from "./sale-attachments";
import { buildTrackingUrl } from "./tracking-rules";
import { keepConversationWithBuyer } from "./conversation-log";
import { readShareAddress, type ShareAddress } from "./share-address";
import { SALES_WAITING_STATUSES } from "./dashboard-sales-rules";
import type { SaleToDo } from "./phone-sales-rules";
import { settleSupplies } from "./supply-settlement";
import {
  SALE_SUPPLY_COST_SELECT,
  applyServiceSupplies,
  saleSupplyLineCostOf,
  saleSuppliesCostOf,
  type SaleSupplyCostRow,
} from "./sale-supplies";
import { suppliesCostIncomplete, type SuppliesCost } from "./supply-stock";
import {
  CONFIRMED_SALE_API_REVIEW,
  nextSaleApiReview,
  readSaleApiReviewMark,
  saleCancelledAction,
  type SaleApiReviewMark,
  type SaleApiReviewWrite,
} from "./sale-review";
import {
  mergedSaleAmounts,
  mergedSaleApiReview,
  postageSumRefusal,
  buyerSumRefusal,
  saleMergeRefusal,
  type SaleMergeChoices,
  type SaleMergeSide,
} from "./sale-merge-rules";
import { mergedSaleNote, normalizeSaleNote, saleNoteAction } from "./sale-note";
import {
  saleMoveSourceRefusal,
  saleMoveTargetRefusal,
  saleSetsMovedAction,
  type SaleMoveSide,
} from "./sale-move-rules";

// Server-side domain logic for the **sale transaction flow** (ADR-0013, supersedes ADR-0012 §5;
// §4/§6 carry over). A `Sale` records that one or more `Offer`s sold on a single platform, in a
// single currency, on one date (the FX-freeze date). Each `SaleLine` is a whole `OfferSet` that
// left — the atomic sellable unit — carrying its exact physical `Item`s via `SaleLineItem`.
//
// Only `Offer.state → sold` is a stored side effect (when every set of an offer has sold through
// it). "Item unavailable" and "set sold" are **derived** from the `sale_line_item` join, so
// recording the sale is all it takes to retire the copies. The pure allocation engine
// (`sale-allocation.ts`, #163) is fed on read by `getSaleDetail`.
//
// A line may also be a **set of copies on no offer** (#2021, ADR-0013 §8): stamps sold without ever
// being listed, picked on the sale's screen or ticked on Copies. It names no offer and no offer set,
// carries its copies on `sale_line_item` like every line, and has the price the collector typed.
//
// This module owns: the sellable-offer/set picker, create / delete a sale, and the paginated list
// + detail read models. Whole-set integrity — a series never breaks apart — is enforced by
// requiring a line's items to be the full current copy set of its set; the DB-level unique on
// `sale_line_item.itemId` is the no-double-sale backstop. All access is owner-scoped.

// ── Errors ────────────────────────────────────────────────────────────────

export type SaleBlockReason =
  | "no-platform"
  | "no-currency"
  | "currency-mismatch"
  | "empty"
  | "bad-offer"
  | "bad-set"
  | "already-sold"
  /** Adding sold sets to a sale already *Sent* or *Delivered* without saying so (#1950). */
  | "sale-sent"
  /** Choosing which set left (#697) on a line whose offer is gone — there is nothing to choose
   *  among. */
  | "no-offer"
  /** A copy picked for a set on no offer (#2021) that is not in stock — sold, traded away, disposed
   *  of, not yet in hand, or not this collection's. */
  | "not-in-stock"
  /** Two sales that cannot be merged (#2041): another platform or currency, or a parcel already
   *  sent — or a sum of postages in two currencies. */
  | "cannot-merge"
  /** Sold sets that cannot move to another sale (#2204): a sale already sent, every set of it, or a
   *  target that is not another open sale of the same buyer, platform and currency. */
  | "cannot-move"
  /** Ticked sold sets that cannot all be removed at once (#2315): one or more are no longer on the
   *  sale. */
  | "cannot-remove"
  /** Free extras (#2408) in a sale currency with no known rate from the base, so copy values cannot
   *  be compared to its order and budget. */
  | "no-rate"
  /** A free extra's price (#2408), which is 0 by what it is. */
  | "free-extra"
  /** One copy taken off an offer's set (#2420): that line is the set as listed, removed whole. */
  | "on-offer"
  /** Free extras that would break a complete set (#2422): only whole sets, and copies above them. */
  | "breaks-set"
  /** A sale that cannot be cancelled (#2500): already sent, already cancelled, or changed meanwhile. */
  | "cannot-cancel"
  /** A change to a cancelled sale's sold sets or status (#2500) — it is a record now. */
  | "sale-cancelled";

/** Raised when a sale action is refused by a domain guard. `message` is user-facing; the server
 * action maps it to an `{ status: "error" }` response. */
export class SaleActionBlockedError extends Error {
  readonly reason: SaleBlockReason;
  constructor(reason: SaleBlockReason, message: string) {
    super(message);
    this.name = "SaleActionBlockedError";
    this.reason = reason;
  }
}

/** Raised when sold sets ticked for removal (#2315) are not all on the sale any more — moved or
 * removed since the screen was read. `lineIds` names them, so the screen can say which. */
export class SaleLinesGoneError extends SaleActionBlockedError {
  readonly lineIds: readonly string[];
  constructor(lineIds: readonly string[]) {
    super(
      "cannot-remove",
      "One or more of those sets are not on this sale any more. Reload the sale and tick them again."
    );
    this.name = "SaleLinesGoneError";
    this.lineIds = lineIds;
  }
}

// ── Fulfillment status (#191) ────────────────────────────────────────────────
// The token set / order / validator live in the pure `./sale-status` module (no `server-only`), so
// client UI can share them; re-exported here for existing server-side importers.
export { SALE_STATUS_ORDER, isSaleStatus, type SaleStatus } from "./sale-status";
import {
  canCancelSale,
  isSaleCancelled,
  isSaleSent,
  isSaleStatus,
  packingCounts,
  SALE_CANCELLED,
  UNSENT_SALE_STATUSES,
  type SaleRecordStatus,
  type SaleStatus,
} from "./sale-status";
import {
  normalizeCancelReason,
  resolveCancelOutcomes,
  type CancelOfferOutcome,
} from "./sale-cancel-rules";
import { SALE_SEARCH_FIELD_KEYS, type SaleSearchField } from "./sale-search-fields";
import { recordShareLinkWithdrawn } from "./share-link-visits";

// ── Ownership helpers ───────────────────────────────────────────────────────

/** Verify collection ownership and return its base currency (needed to freeze the FX rate). */
async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<{ baseCurrency: string }> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, baseCurrency: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  return { baseCurrency: col.baseCurrency };
}

async function assertPlatform(
  collectionId: string,
  platformId: string
): Promise<{ platformCurrency: string | null }> {
  const contact = await prisma.platform.findFirst({
    where: { id: platformId, collectionId },
    select: { platformCurrency: true },
  });
  if (!contact) {
    throw new SaleActionBlockedError("no-platform", "Choose a platform this sale happened on.");
  }
  return { platformCurrency: contact.platformCurrency };
}

/**
 * The platform's fixed currency (#196): every sale routed to a platform inherits and locks it.
 * When the platform already has a currency it wins. When it has none, this is the first offer/sale
 * on the platform — `fallback` (chosen inline on the sale form) is written to the platform and
 * returned. Throws `no-currency` when unset and no fallback is given.
 */
async function resolvePlatformCurrency(
  platformId: string,
  existing: string | null,
  fallback: string | null
): Promise<string> {
  if (existing) return existing;
  const first = fallback?.trim();
  if (!first) {
    throw new SaleActionBlockedError(
      "no-currency",
      "Set this platform's currency before recording a sale on it."
    );
  }
  await prisma.platform.update({
    where: { id: platformId },
    data: { platformCurrency: first },
  });
  return first;
}

/** Verify an optional buyer contact exists in the collection and carries the `buyer` role. A
 * null buyer (unknown/anonymous) is allowed. */
async function assertBuyer(collectionId: string, buyerId: string | null): Promise<void> {
  if (!buyerId) return;
  const contact = await prisma.contact.findFirst({
    where: { id: buyerId, collectionId, buyer: true },
    select: { id: true },
  });
  if (!contact) {
    throw new SaleActionBlockedError("no-platform", "That buyer is not a contact in this collection.");
  }
}

// ── Labels ────────────────────────────────────────────────────────────────

/** An offer set's copies in effective order (#306): hand-corrected positions first, then catalog
 * order. Shared by the sellable-offer expansion and the sale detail's set labels, so a set reads
 * the same here as it does on the offer screen. */
function orderedSetItems<
  T extends { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } },
>(items: readonly T[]): T[] {
  const byId = new Map(items.map((li) => [li.itemId, li]));
  return sortSetItems(
    items.map((li) => ({
      itemId: li.itemId,
      sortOrder: li.sortOrder,
      catalogSortKey: li.item.stamp.primaryCatalogSortKey,
    }))
  ).map((r) => byId.get(r.itemId)!);
}

/** Item ids already retired on a sale line, from a candidate set (no-double-sale).
 *
 *  Exported since #700, for the listing kit: "which of these copies have gone" is one question, and
 *  the kit asks it to say how many of a listing are left to buy. A second spelling of it is how the
 *  sale picker and the form the collector types into come to disagree about the same offer. */
export async function soldItemIds(itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await prisma.saleLineItem.findMany({
    where: { itemId: { in: itemIds } },
    select: { itemId: true },
  });
  return new Set(rows.map((r) => r.itemId));
}

// ── Sellable-offer picker ───────────────────────────────────────────────────

/** One whole sellable set inside an offer — it sells atomically (all its copies leave together, a
 * series never breaks apart). */
export interface SaleSetOption {
  /** The offer set id; becomes `SaleLine.offerSetId`. */
  offerSetId: string;
  label: string;
  /** Every physical copy that leaves when this set sells (whole-set integrity). */
  itemIds: string[];
  itemLabels: string[];
}

export interface SellableOffer {
  offerId: string;
  platformId: string;
  platformName: string;
  /** The stored listing title (#209), or null while the offer has none. The row's **primary**
   * label in the sale-line dialog, spelled `offerName ?? offerLabel` exactly as `offer-row.tsx` and
   * every other offer surface spells that fallback (#1026). Spelled `offerName` rather than a bare
   * `name` only because the sibling it pairs with is `offerLabel` and `platformName` already sits
   * beside both; the shape is `ComposeTargetOffer`'s (#1023) and nothing about it is new. */
  offerName: string | null;
  /** The label derived from the offer's sets. The primary label while `offerName` is null, and the
   * **secondary** line beneath it once there is one — a collector who recognises a listing by what
   * is in it still can. Kept as its own field rather than flattened to `offerDisplayLabel`: #1024
   * swept every naming site and left this one alone on purpose, because flattening would have been
   * half of #1026 and the wrong half — the dialog would have gained the title and **lost** the
   * ability to find a titled listing by its contents, since its search runs on this field. Two
   * fields answer both: the title leads the row, this sits under it, and the box matches each. */
  offerLabel: string;
  /** Asking price + currency, used to pre-fill line prices when the sale is in that currency. */
  price: string;
  currency: string;
  state: OfferState;
  /** The sets still available to sell (fully-sold sets are dropped). Always ≥ 1. */
  sets: SaleSetOption[];
}

/** Explicit set order (#306); `id` keeps equal positions stable. */
const OFFER_SETS_ORDER_BY: Prisma.OfferSetOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { id: "asc" },
];

const SELLABLE_OFFER_SELECT = {
  id: true,
  // The stored listing title (#1026). One scalar on a row this read already loads: no join, no
  // enrichment pass, and nothing else here widens.
  name: true,
  platformId: true,
  price: true,
  currency: true,
  state: true,
  createdAt: true,
  platform: { select: { name: true } },
  sets: {
    orderBy: OFFER_SETS_ORDER_BY,
    select: {
      id: true,
      title: true,
      items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
    },
  },
} as const;

/** The offers a sale may take (`offerSaleRefusal`'s rule as a query): a listing that is up, and a lot
 *  of a Facebook post not yet up (#2560), which a buyer may pick from the post's preview. */
const SELLABLE_OFFER_WHERE = {
  OR: [
    { state: { in: [...SELLABLE_OFFER_STATES] } },
    { state: { in: [...SELLABLE_PREPARED_POST_LOT_STATES] }, facebookPostId: { not: null } },
  ],
} satisfies Prisma.OfferWhereInput;

/**
 * Offers that can be recorded as sold (ADR-0013): `active` or `paused` offers in the collection,
 * optionally on one `platformId` — or just the one `offerId`, the phone's *Sell* (#2009) — each
 * expanded into its still-available sets. A set whose copies have already left on an earlier sale is
 * dropped, and an offer with no available set is omitted entirely. Newest offer first.
 *
 * `salePlatformId` asks what a sale on that platform can take (#2343): offers on **every** platform,
 * those on any other but the sale's left out while in active bidding there — the guard
 * `checkSaleLineDrafts` holds them to.
 */
export async function listSellableOffers(
  ownerId: string,
  collectionId: string,
  opts: { platformId?: string; offerId?: string; salePlatformId?: string } = {}
): Promise<SellableOffer[]> {
  await assertCollectionOwner(ownerId, collectionId);

  const rows = await prisma.offer.findMany({
    where: {
      collectionId,
      ...SELLABLE_OFFER_WHERE,
      ...(opts.platformId ? { platformId: opts.platformId } : {}),
      ...(opts.offerId ? { id: opts.offerId } : {}),
      ...(opts.salePlatformId
        ? { AND: [{ OR: [{ platformId: opts.salePlatformId }, { inActiveBidding: false }] }] }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    select: SELLABLE_OFFER_SELECT,
  });

  // Batch the sold-copy lookup across every candidate copy in one query.
  const allItemIds = rows.flatMap((r) => r.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const sold = await soldItemIds([...new Set(allItemIds)]);

  const labeller = await makeOfferLabeller(collectionId);
  const offers: SellableOffer[] = [];
  for (const r of rows) {
    const sets: SaleSetOption[] = [];
    for (const s of r.sets) {
      // A set is available only when it holds ≥1 copy and none has already sold — a set is
      // atomic, so a single already-sold copy retires the whole set.
      if (s.items.length === 0 || s.items.some((li) => sold.has(li.itemId))) continue;
      const items = orderedSetItems(s.items);
      const itemLabels = items.map((li) => labeller.copy(li.item.stamp));
      sets.push({
        offerSetId: s.id,
        label: labeller.set(s),
        itemIds: items.map((li) => li.itemId),
        itemLabels,
      });
    }
    if (sets.length === 0) continue;

    offers.push({
      offerId: r.id,
      platformId: r.platformId,
      platformName: r.platform.name,
      offerName: r.name,
      offerLabel: labeller.offer(r.sets),
      price: Number(r.price).toFixed(2),
      currency: r.currency,
      state: (isOfferState(r.state) ? r.state : "active") as OfferState,
      sets,
    });
  }
  return offers;
}

/** Every enriched copy across the platform's sellable offers, for the picker's expandable set
 * details (so the collector sees exactly what each set contains). Bounded by what's listed on the
 * platform; loaded in one query and grouped by set client-side. */
export async function listSellableCopies(
  ownerId: string,
  collectionId: string,
  opts: { platformId?: string } = {}
): Promise<ItemListItem[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await prisma.offer.findMany({
    where: {
      collectionId,
      ...SELLABLE_OFFER_WHERE,
      ...(opts.platformId ? { platformId: opts.platformId } : {}),
    },
    select: { sets: { select: { items: { select: { itemId: true } } } } },
  });
  const ids = [...new Set(offers.flatMap((o) => o.sets.flatMap((s) => s.items.map((i) => i.itemId))))];
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length });
  return items;
}

// ── Header create / update ────────────────────────────────────────────────

export interface SaleHeaderInput {
  platformId: string;
  /** The buyer contact (buyer role), or null when unknown/anonymous. */
  buyerId: string | null;
  /** The external system's transaction / order number, or null. */
  externalRef: string | null;
  /** Link to the transaction/order page on the marketplace (#292), or null. Trimmed, not validated
   * — the offer link's rule (`normalizeUrl`). */
  transactionUrl: string | null;
  soldAt: Date;
  currency: string;
  /** Buyer-paid handling (+) and platform commission (−) are known at sale time, so they live on
   * the header. My actual shipping (−) is learned later and set on the detail screen. */
  buyerHandling: string | null;
  /** The total the buyer paid, when it is the anchor instead of handling (#205). Mutually exclusive
   * with `buyerHandling` — at most one is non-null; the other is stored null. */
  buyerPaidTotal: string | null;
  /** The currency `buyerPaidTotal` was paid in (#2888) — an offer in EUR paid by a transfer in PLN.
   * Omitted, null or the sale's own currency all mean the sale's currency. Ignored with no total. */
  buyerPaidCurrency?: string | null;
  commission: string | null;
  /** How it was sent and what that cost (#468/#206), when the caller asked. Omitted (or null)
   * leaves a sale's existing shipping exactly as it is — which is what an edit that never showed
   * the fields must do, and the state a sale recorded by a sync (#467) starts in. */
  shipping?: SaleShippingInput | null;
}

/** The shipping side of a sale as a form submits it (#468, #1909): which of the platform's options
 * the buyer chose, and what the postage cost me.
 *
 * The two halves are independent. An option with no cost is a legitimate record — it says how the
 * parcel went even before the postage receipt turns up — and a cost with no option is exactly what
 * every sale recorded before the list existed carries. */
export interface SaleShippingInput {
  /** One of the platform's shipping options, or null for a one-off *Custom* one (or none at all). */
  optionId: string | null;
  /** The one-off option's name. Ignored when `optionId` is set: a listed option's snapshot is
   * taken from the row itself, so the client cannot write a name the platform never offered. */
  optionName: string | null;
  /** My postage cost. Null (a blank field) clears the money fields; the option, if any, stays. */
  cost: string | null;
  /** Currency the postage was paid in (#206) — independent of the sale's transaction currency. */
  currency: string;
  /** The carrier service the parcel was actually sent with (#1923) — any service of the rate list,
   * of any carrier — or null for *as the option*. Left out, the sale keeps what it had: a caller
   * that never asked (an order import) does not undo the collector's answer. The option's own
   * service is stored as null, so the sale goes on following its option. */
  sentAsServiceId?: string | null;
}

export interface SaleLineDraft {
  offerId: string;
  /** The offer set that sold (`SaleLine.offerSetId`). */
  offerSetId: string;
  /** Line sale price in the sale's transaction currency. */
  price: string;
  /** The exact copies that left — must be the full current copy set of `offerSetId`. */
  itemIds: string[];
  /** The set above was **picked, not chosen** (#697): the line names it so every read keeps working,
   *  but nobody has said which physical copy goes. Written by an automatic pick — an imported
   *  multi-quantity order (#698), a buyer's own pick (#699), the phone's one-set *Sell* while other
   *  sets are left (#2009) — and absent (false) everywhere a person chose the set on the way in. */
  setChoicePending?: boolean;
}

/** Freeze the base-currency FX rate at save time (same behaviour as purchases, #119). Returns
 * null when the sale is already in the base currency or no rate is available. */
async function freezeFxRate(
  collectionId: string,
  currency: string,
  baseCurrency: string
): Promise<Prisma.Decimal | null> {
  if (currency === baseCurrency) return null;
  try {
    const { rate } = await getOrFetchRate(collectionId, currency, baseCurrency);
    return new Prisma.Decimal(rate);
  } catch {
    return null;
  }
}

/** The shipping columns a write sets together (#468/#206). */
interface SaleShippingData {
  shippingOptionId: string | null;
  shippingOptionName: string | null;
  shippingCost: string | null;
  shippingCurrency: string | null;
  shippingFxRateToBase: Prisma.Decimal | null;
}

/**
 * Turn what a form submitted about shipping into the columns to write (#468).
 *
 * A listed option is re-read here rather than trusted from the client: it must belong to *this
 * sale's platform* (the price list is the platform's), and its **current** name is what gets
 * snapshotted onto the sale. A custom one-off keeps the typed name and has no row behind it.
 *
 * The cost is a separate fact from the option. A blank one clears the money fields — including the
 * frozen rate, which describes a cost that no longer exists — and leaves the option standing, since
 * how a parcel went is worth recording before the postage receipt turns up.
 */
async function resolveSaleShipping(
  collectionId: string,
  platformId: string,
  baseCurrency: string,
  input: SaleShippingInput
): Promise<ResolvedSaleShipping> {
  let optionId: string | null = null;
  let optionName: string | null = null;
  let optionServiceId: string | null = null;
  if (input.optionId) {
    const option = await resolveShippingOptionForPlatform(platformId, input.optionId);
    optionId = option.id;
    optionName = option.name;
    optionServiceId = option.serviceId;
  } else if (input.optionName?.trim()) {
    optionName = input.optionName.trim();
  }
  // The rate list is the collection's, so any of its services will do — whichever carrier it is.
  if (input.sentAsServiceId) await assertCarrierServiceInCollection(collectionId, input.sentAsServiceId);
  const sentAs = { named: input.sentAsServiceId, optionServiceId };

  if (input.cost == null) {
    return {
      columns: {
        shippingOptionId: optionId,
        shippingOptionName: optionName,
        shippingCost: null,
        shippingCurrency: null,
        shippingFxRateToBase: null,
      },
      sentAs,
    };
  }
  const currency = input.currency.trim() || baseCurrency;
  return {
    columns: {
      shippingOptionId: optionId,
      shippingOptionName: optionName,
      shippingCost: input.cost,
      shippingCurrency: currency,
      shippingFxRateToBase: await freezeFxRate(collectionId, currency, baseCurrency),
    },
    sentAs,
  };
}

/** A shipping write resolved: the columns to set, and what it says about *Sent as* (#1923). */
interface ResolvedSaleShipping {
  columns: SaleShippingData;
  sentAs: {
    /** The service the write named, null for *as the option*, undefined when it did not say. */
    named: string | null | undefined;
    /** The service the chosen option is linked to, or null (no option, a one-off, or no link). */
    optionServiceId: string | null;
  };
}

/** The `sentAsServiceId` a write leaves on a sale (#1923): what it named — or, naming nothing, what
 * the sale had — stored as null when that is the option's own service, so the common case stays
 * quiet and goes on following the option. */
function storedSentAs(sentAs: ResolvedSaleShipping["sentAs"], had: string | null): string | null {
  const next = sentAs.named === undefined ? had : sentAs.named;
  return next === sentAs.optionServiceId ? null : next;
}

/** How a sale's parcel goes before a shipping write (#1923): the service it is sent as — its own, else
 * its option's — and the carrier it recorded, which may only be that service's default. */
interface SentAsBefore {
  sentAsServiceId: string | null;
  service: string | null;
  carrierId: string | null;
}

async function readSentAs(tx: DbTransaction, saleId: string): Promise<SentAsBefore> {
  const row = await tx.sale.findUniqueOrThrow({
    where: { id: saleId },
    select: { sentAsServiceId: true, carrierId: true, shippingOption: { select: { serviceId: true } } },
  });
  return {
    sentAsServiceId: row.sentAsServiceId,
    service: row.sentAsServiceId ?? row.shippingOption?.serviceId ?? null,
    carrierId: row.carrierId,
  };
}

/**
 * What follows a change of the service a sale's parcel goes by (#1923, #1899): the default packing
 * supplies swap (`applyServiceSupplies`), and the tracking carrier moves to the new service's carrier
 * when it is still the old one's — the supplies' rule, applied to the carrier: what is still the old
 * default follows, what was chosen by hand stays. A carrier the sale never recorded needs nothing; it
 * is read through the service. The postage is the form's to fill in, since it stays editable before
 * it is saved.
 *
 * Runs inside the caller's transaction, after the sale's own write.
 */
async function followSentAs(
  tx: DbTransaction,
  saleId: string,
  before: SentAsBefore,
  after: string | null
): Promise<void> {
  if (before.service === after) return;
  await applyServiceSupplies(tx, saleId, before.service, after);
  if (!before.carrierId || !before.service || !after) return;
  const services = await tx.carrierService.findMany({
    where: { id: { in: [before.service, after] } },
    select: { id: true, carrierId: true },
  });
  const was = services.find((s) => s.id === before.service)?.carrierId;
  const now = services.find((s) => s.id === after)?.carrierId;
  if (was === before.carrierId && now && now !== was) {
    await tx.sale.update({ where: { id: saleId }, data: { carrierId: now } });
  }
}

/** Whether every set of an offer has now sold **through this offer** — read inside the sale
 * transaction so the just-recorded lines count. Drives the offer → `sold` flip. A set that sold
 * elsewhere does not count (that leaves the offer `active` / needing action, not `sold`). */
async function isOfferFullySold(tx: DbTransaction, offerId: string): Promise<boolean> {
  const sets = await tx.offerSet.findMany({ where: { offerId }, select: { id: true } });
  if (sets.length === 0) return false;
  const soldSets = await tx.saleLine.findMany({
    where: { offerSetId: { in: sets.map((s) => s.id) } },
    select: { offerSetId: true },
    distinct: ["offerSetId"],
  });
  return soldSets.length === sets.length;
}

interface SaleRef {
  collectionId: string;
  platformId: string;
  currency: string;
  baseCurrency: string;
  status: string;
}

/** Verify a sale exists and is owned by `ownerId`; returns the fields the line/shared mutations
 * need (collection, platform, currency, base currency). */
async function assertSaleOwner(ownerId: string, saleId: string): Promise<SaleRef> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collectionId: true,
      platformId: true,
      currency: true,
      status: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  return {
    collectionId: sale.collectionId,
    platformId: sale.platformId,
    currency: sale.currency,
    baseCurrency: sale.collection.baseCurrency,
    status: sale.status,
  };
}

/**
 * Create a **sale header** (ADR-0013): platform, buyer, date, currency, and the two sale-time
 * shared amounts (buyer handling + commission). Its sold sets — and my shipping cost, learned
 * later — are added on the sale's detail screen, mirroring the purchase intake flow. The FX rate
 * to base is frozen now (re-frozen if the currency later changes). Returns the new sale id.
 */
export async function createSale(
  ownerId: string,
  collectionId: string,
  input: SaleHeaderInput,
  opts: { offerCurrency?: string } = {}
): Promise<string> {
  const prepared = await prepareSaleHeader(ownerId, collectionId, input, opts);
  // In a transaction for the number's sake (#432), as `createPurchase` is: the counter bump and the
  // row it belongs to stand or fall together — and so do the usual packing supplies of the carrier
  // service it is sent as (#1899, #1909, #1923), filled in as the sale's supply lines.
  return prisma.$transaction((tx) => insertSaleHeader(tx, collectionId, prepared));
}

/** A sale header checked and resolved, ready to insert: what {@link insertSaleHeader} writes. */
interface PreparedSaleHeader {
  input: SaleHeaderInput;
  currency: string;
  fxRateToBase: Prisma.Decimal | null;
  /** The total's own currency and its frozen rate (#2888). */
  buyerPaid: BuyerPaidColumns;
  shipping: ResolvedSaleShipping | null;
  sentAsServiceId: string | null;
  /** The service the parcel goes as — its own, else its option's — whose supplies are filled in. */
  sentAs: string | null;
}

/** Everything {@link createSale} checks and resolves before it writes — the owner, the platform, the
 *  buyer, the currency and its frozen rate, the shipping. Shared with the agent API's sale write
 *  (#1949), which inserts the header in the same transaction as its lines. */
async function prepareSaleHeader(
  ownerId: string,
  collectionId: string,
  input: SaleHeaderInput,
  opts: { offerCurrency?: string }
): Promise<PreparedSaleHeader> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const { platformCurrency } = await assertPlatform(collectionId, input.platformId);
  await assertBuyer(collectionId, input.buyerId);
  // Currency is inherited from the platform (#196): locked to the platform's, or set from the
  // form's fallback on the first offer/sale. Snapshotted onto the sale for history + FX freeze.
  //
  // `offerCurrency` is the one exception: a sale recorded **for one offer** whose currency is its
  // own (#1545 — an auction in a Facebook group with a currency of its own, settled 2026-10-03) is in
  // that offer's currency, and the platform's lock is neither read nor written, exactly as the offer
  // itself was created.
  const currency =
    opts.offerCurrency ?? (await resolvePlatformCurrency(input.platformId, platformCurrency, input.currency));

  const fxRateToBase = await freezeFxRate(collectionId, currency, baseCurrency);
  const buyerPaid = await resolveBuyerPaidColumns(
    collectionId,
    currency,
    baseCurrency,
    input.buyerPaidTotal,
    input.buyerPaidCurrency
  );
  // How it is being sent, when the form asked (#468). Recorded at creation because the buyer picks
  // the option *when they order* — it is known before the parcel, let alone the receipt, exists.
  const shipping = input.shipping
    ? await resolveSaleShipping(collectionId, input.platformId, baseCurrency, input.shipping)
    : null;
  // What the parcel is sent as (#1923): the service the form named, or the option's.
  const sentAsServiceId = shipping ? storedSentAs(shipping.sentAs, null) : null;
  const sentAs = sentAsServiceId ?? shipping?.sentAs.optionServiceId ?? null;
  return { input, currency, fxRateToBase, buyerPaid, shipping, sentAsServiceId, sentAs };
}

/** Insert a prepared sale header, numbered, with its first status event and its service's usual
 *  packing supplies, inside the caller's transaction. Returns the new sale id. */
async function insertSaleHeader(
  tx: DbTransaction,
  collectionId: string,
  prepared: PreparedSaleHeader
): Promise<string> {
  const { input } = prepared;
  const created = await tx.sale.create({
    data: {
      collectionId,
      saleNo: await allocateEntityNumber(tx, collectionId, "sale"),
      platformId: input.platformId,
      buyerId: input.buyerId,
      externalRef: input.externalRef,
      transactionUrl: input.transactionUrl,
      soldAt: input.soldAt,
      currency: prepared.currency,
      fxRateToBase: prepared.fxRateToBase,
      buyerHandling: input.buyerHandling,
      buyerPaidTotal: input.buyerPaidTotal,
      ...prepared.buyerPaid,
      commission: input.commission,
      ...prepared.shipping?.columns,
      sentAsServiceId: prepared.sentAsServiceId,
      // Seed the transition log with the initial `ordered` event (#191), so every sale has a
      // non-empty status timeline from the moment it is recorded.
      statusEvents: { create: { status: "ordered" } },
    },
    select: { id: true },
  });
  await applyServiceSupplies(tx, created.id, null, prepared.sentAs);
  return created.id;
}

// ── Fulfillment status + packing mutations (#191/#192) ────────────────────────

/** Set a sale's fulfillment status (#191) from the inline control on the detail view. Validates
 * the token, updates `Sale.status`, and appends a `SaleStatusEvent` so the transition timeline is
 * preserved for reporting/audit. No side effects on copies or offers — status is an independent
 * axis. A no-op when the status is unchanged. */
export async function setSaleStatus(
  ownerId: string,
  saleId: string,
  status: SaleStatus
): Promise<void> {
  await assertSaleOwner(ownerId, saleId);
  if (!isSaleStatus(status)) {
    throw new Error("Unknown sale status.");
  }
  const current = await prisma.sale.findUnique({ where: { id: saleId }, select: { status: true } });
  // Cancelled is never left (#2500): if the buyer pays after all, that is a new sale.
  if (current) refuseCancelledSale(current.status);
  if (current?.status === status) return;
  await prisma.$transaction([
    prisma.sale.update({ where: { id: saleId }, data: { status } }),
    prisma.saleStatusEvent.create({ data: { saleId, status } }),
  ]);
}

/** Toggle whether a single physical copy has been packed (#192). Keyed by `itemId` alone — the
 * `sale_line_item.itemId` unique constraint means a copy belongs to at most one sale line, so the
 * item identifies the row unambiguously. Independent of the sale's overall status; the UI surfaces
 * an advance-to-`packed` hint when the last copy is packed, but this never changes `Sale.status`.
 *
 * Packing takes the copy off its location (#2278), and unpacking does not put it back: it is filed
 * anew, and its history says where it was. */
export async function setSaleLineItemPacked(
  ownerId: string,
  itemId: string,
  packed: boolean
): Promise<void> {
  const row = await prisma.saleLineItem.findUnique({
    where: { itemId },
    select: {
      saleLine: {
        select: { saleId: true, sale: { select: { collection: { select: { ownerId: true } } } } },
      },
    },
  });
  if (!row || row.saleLine.sale.collection.ownerId !== ownerId) {
    throw new Error("Sold copy not found or access denied.");
  }
  await prisma.$transaction(async (tx) => {
    // Packing a copy is finding it (#3162): the missing mark goes with it.
    await tx.saleLineItem.update({
      where: { itemId },
      data: packed ? { packed, missingAt: null } : { packed },
    });
    if (packed) {
      await takeOffLocationTx(tx, { id: itemId }, { source: "sale_packing", sourceId: row.saleLine.saleId });
    }
  });
}

/**
 * Mark one sold copy **missing**, or found again (#3162): it cannot be put in the parcel because
 * nobody can find it. Keyed by `itemId` alone, as {@link setSaleLineItemPacked} is.
 *
 * A reversible mark and nothing more: the copy stays sold on its line, the sale's amounts, the copy's
 * location and its offer are untouched, and nothing goes to a marketplace — what to do about it is
 * the collector's own next step. Missing and packed exclude each other, so marking a copy missing
 * clears its packed mark; *found* only clears the mark, and the copy is then to pack again.
 * Marking an already-missing copy keeps the time it was first marked.
 */
export async function setSaleLineItemMissing(
  ownerId: string,
  itemId: string,
  missing: boolean
): Promise<void> {
  const row = await prisma.saleLineItem.findUnique({
    where: { itemId },
    select: {
      missingAt: true,
      saleLine: { select: { sale: { select: { collection: { select: { ownerId: true } } } } } },
    },
  });
  if (!row || row.saleLine.sale.collection.ownerId !== ownerId) {
    throw new Error("Sold copy not found or access denied.");
  }
  await prisma.saleLineItem.update({
    where: { itemId },
    data: missing ? { missingAt: row.missingAt ?? new Date(), packed: false } : { missingAt: null },
  });
}

/**
 * Mark **every** copy on one sale as packed (#973), in one write.
 *
 * The counterpart to the all-packed hint (#192), which points the other way: that one notices the
 * copies are all packed and suggests the sale can advance. This one is reached from the opposite
 * situation — the sale is being moved to `packed` or past it while copies are still unmarked — and
 * it is the answer "they did all go in the parcel, the marks were just never made".
 *
 * **This does not breach the rule that `Sale.status` never changes on its own.** That rule is about
 * the sale's status, and nothing here touches it: this writes copy flags, from a choice the
 * collector made in a dialog, and the caller moves the status separately.
 *
 * An `updateMany` rather than a write per copy, scoped by the sale: a parcel of eighty copies is
 * one statement, and the client never learns the item ids to loop over. The copies come off their
 * locations with it (#2278), as a copy packed on its own does.
 */
export async function markSaleCopiesPacked(ownerId: string, saleId: string): Promise<number> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { collection: { select: { ownerId: true } } },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  return prisma.$transaction(async (tx) => {
    // A copy found missing (#3162) is left as it is: nobody can put it in the parcel, and it is not
    // what "they did all go in, the marks were never made" is about.
    const result = await tx.saleLineItem.updateMany({
      where: { saleLine: { saleId }, packed: false, missingAt: null },
      data: { packed: true },
    });
    await takeOffLocationTx(
      tx,
      { saleLineItems: { some: { saleLine: { saleId }, missingAt: null } } },
      { source: "sale_packing", sourceId: saleId }
    );
    return result.count;
  });
}

/** Edit a sale header (platform / buyer / date / handling / commission). The currency is a fixed
 * snapshot (#196): inherited from the platform at creation and never rewritten by an edit, so the
 * FX rate is re-frozen against the sale's own currency. The platform cannot change once the sale
 * has sold sets — a sale is single-platform and its lines reference offers on that platform.
 *
 * Shipping (#468/#206) is rewritten only when the form submitted it; a caller that never showed the
 * fields passes `shipping: null` and the sale keeps what it had. */
export async function updateSaleHeader(
  ownerId: string,
  saleId: string,
  input: SaleHeaderInput
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, saleId);
  refuseCancelledSale(ref.status);
  await assertPlatform(ref.collectionId, input.platformId);
  await assertBuyer(ref.collectionId, input.buyerId);
  if (input.platformId !== ref.platformId) {
    const lineCount = await prisma.saleLine.count({ where: { saleId } });
    if (lineCount > 0) {
      throw new SaleActionBlockedError(
        "bad-offer",
        "Remove the sold sets before changing the platform — a sale stays on one platform."
      );
    }
  }
  const fxRateToBase = await freezeFxRate(ref.collectionId, ref.currency, ref.baseCurrency);
  const buyerPaid = await resolveBuyerPaidColumns(
    ref.collectionId,
    ref.currency,
    ref.baseCurrency,
    input.buyerPaidTotal,
    input.buyerPaidCurrency
  );
  // Resolved against the platform the sale is *moving to*, so an option can never outlive the
  // platform whose list it came from.
  const shipping = input.shipping
    ? await resolveSaleShipping(ref.collectionId, input.platformId, ref.baseCurrency, input.shipping)
    : null;
  await prisma.$transaction(async (tx) => {
    const before = await readSentAs(tx, saleId);
    const sentAsServiceId = shipping ? storedSentAs(shipping.sentAs, before.sentAsServiceId) : null;
    await tx.sale.update({
      where: { id: saleId },
      data: {
        platformId: input.platformId,
        buyerId: input.buyerId,
        externalRef: input.externalRef,
        transactionUrl: input.transactionUrl,
        soldAt: input.soldAt,
        fxRateToBase,
        buyerHandling: input.buyerHandling,
        buyerPaidTotal: input.buyerPaidTotal,
        ...buyerPaid,
        commission: input.commission,
        ...(shipping ? { ...shipping.columns, sentAsServiceId } : {}),
        // An option belongs to a platform's list, so moving the sale to another platform drops
        // it — the *name* stays, because that is a snapshot of how the parcel actually went and no
        // change of platform makes it untrue, and so does the service it was sent as (#1923), now
        // the sale's own. Only when the form did not submit shipping itself; when it did, the
        // resolver above already validated the option against the new platform.
        ...(shipping == null && input.platformId !== ref.platformId
          ? { shippingOptionId: null, sentAsServiceId: before.service }
          : {}),
      },
    });
    // Only shipping the form chose swaps the supply lines (#1899). The option dropped above with a
    // change of platform was not chosen away: the parcel went as it went, and its supplies with it.
    if (shipping) {
      await followSentAs(tx, saleId, before, sentAsServiceId ?? shipping.sentAs.optionServiceId);
    }
    // What was said with the previous buyer stays theirs, no longer about this sale (#2149).
    await keepConversationWithBuyer(tx, saleId, input.buyerId);
  });
}

/** The single-currency shared-amount fields editable in place on the detail screen. `buyerPaidTotal`
 * is the alternate anchor for the buyer side (#205) — setting it clears `buyerHandling` and
 * vice-versa. Shipping is multi-currency (#206) and goes through `updateSaleShipping` instead. */
export type SaleAmountField = "buyerHandling" | "buyerPaidTotal" | "commission";

/** Set one of a sale's shared amounts in place. Null when cleared. Feeds the allocation engine on
 * read (`getSaleDetail`). Buyer handling and buyer-paid total are mutually exclusive anchors, so
 * writing one clears the other. */
export async function updateSaleAmount(
  ownerId: string,
  saleId: string,
  field: SaleAmountField,
  value: string | null
): Promise<void> {
  if (field === "buyerPaidTotal") return updateSaleBuyerPaidTotal(ownerId, saleId, value, null);
  refuseCancelledSale((await assertSaleOwner(ownerId, saleId)).status);
  const data: Prisma.SaleUpdateInput = { [field]: value };
  // Handling is the other anchor (#205): writing it clears the total, and the total's currency.
  if (field === "buyerHandling") Object.assign(data, { buyerPaidTotal: null, ...NO_BUYER_PAID_CURRENCY });
  await prisma.sale.update({ where: { id: saleId }, data });
}

/** The total-paid currency columns of a sale (#2888), written together with the total. */
interface BuyerPaidColumns {
  buyerPaidCurrency: string | null;
  buyerPaidFxRateToBase: Prisma.Decimal | null;
}

const NO_BUYER_PAID_CURRENCY: BuyerPaidColumns = { buyerPaidCurrency: null, buyerPaidFxRateToBase: null };

/** The currency columns for a total paid in `currency` on a sale in `saleCurrency` (#2888): null for
 * the sale's own currency (or no total at all), else the currency with its base rate frozen now —
 * the moment the collector records what arrived, as *My shipping*'s rate is frozen (#206). */
async function resolveBuyerPaidColumns(
  collectionId: string,
  saleCurrency: string,
  baseCurrency: string,
  total: string | null,
  currency: string | null | undefined
): Promise<BuyerPaidColumns> {
  const stored = total == null ? null : storedBuyerPaidCurrency(currency, saleCurrency);
  if (stored == null) return NO_BUYER_PAID_CURRENCY;
  return {
    buyerPaidCurrency: stored,
    buyerPaidFxRateToBase: await freezeFxRate(collectionId, stored, baseCurrency),
  };
}

/**
 * Set (or, with null, clear) the total the buyer paid and the currency it was paid in (#205, #2888),
 * in place from the sale screen or the *Mark as paid* prompt. The total is the buyer side's anchor,
 * so it clears a directly entered handling. A currency other than the sale's is stored with its base
 * rate frozen now; the sale's own (or none named) stores null.
 */
export async function updateSaleBuyerPaidTotal(
  ownerId: string,
  saleId: string,
  total: string | null,
  currency: string | null
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, saleId);
  refuseCancelledSale(ref.status);
  const columns = await resolveBuyerPaidColumns(ref.collectionId, ref.currency, ref.baseCurrency, total, currency);
  await prisma.sale.update({
    where: { id: saleId },
    data: { buyerPaidTotal: total, buyerHandling: null, ...columns },
  });
}

/** Set (or clear) the link to the transaction on the marketplace (#292). Editable whatever the
 * fulfillment status is — a link is record-keeping, and the order page is often the thing you go
 * back to *after* the sale completed (the offer link's rule, #213). Null when cleared. */
export async function updateSaleTransactionUrl(
  ownerId: string,
  saleId: string,
  url: string | null
): Promise<void> {
  await assertSaleOwner(ownerId, saleId);
  await prisma.sale.update({ where: { id: saleId }, data: { transactionUrl: url } });
}

/** Set (or, with null or blank, clear) the collector's note on a sale (#2379), from the sale's own
 * screen. Editable in any fulfillment status, like the transaction link: a note is record-keeping. */
export async function updateSaleNote(ownerId: string, saleId: string, note: string | null): Promise<void> {
  await assertSaleOwner(ownerId, saleId);
  await prisma.sale.update({ where: { id: saleId }, data: { note: normalizeSaleNote(note) } });
}

/**
 * {@link updateSaleNote} through the agent API (#2379): the same write, and the sale marked *to
 * review* (#1948) in the same transaction, naming whether the note was set or cleared.
 */
export async function setSaleNoteThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string,
  note: string | null
): Promise<void> {
  const stored = normalizeSaleNote(note);
  await prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { collectionId: true, collection: { select: { ownerId: true } } },
    });
    if (!sale || sale.collectionId !== collectionId || sale.collection.ownerId !== ownerId) {
      throw new Error("Sale not found or access denied.");
    }
    await tx.sale.update({ where: { id: saleId }, data: { note: stored } });
    await markSaleWrittenByApi(tx, saleId, { kind: "changed", actions: [saleNoteAction(stored)] });
  });
}

/** What the collector says about the parcel itself (#491): who carried it and its tracking number. */
export interface SaleShipmentInput {
  /** The carrier that actually took it, or null to fall back on the shipping option's default. */
  carrierId: string | null;
  /** Free text — every carrier numbers its consignments its own way. Null when cleared. */
  trackingCode: string | null;
}

/** Record who carried the parcel and under what number (#491), from the prompt shown while a sale
 * is marked **Sent** or the same dialog reopened from the detail header.
 *
 * The two are written together because they are one act: the courier is chosen and the receipt with
 * the number on it is handed over at the same counter. Editable in any status, like the transaction
 * link — a number turns up late as often as not, and a wrong one has to be correctable afterwards.
 *
 * The carrier is checked against the sale's own collection (the dictionary is the collection's).
 * Nothing but these two columns is written: the tracking *address* is built on read from the
 * carrier's template. */
export async function updateSaleShipment(
  ownerId: string,
  saleId: string,
  input: SaleShipmentInput
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, saleId);
  if (input.carrierId) await assertCarrierInCollection(ref.collectionId, input.carrierId);
  await prisma.sale.update({
    where: { id: saleId },
    data: { carrierId: input.carrierId, trackingCode: input.trackingCode },
  });
}

/** Set (or clear) how a sale was shipped and what it cost me (#206/#468), from the detail screen's
 * shipping row. Freezes the shipping currency's base rate at save time — independent of the sale's
 * transaction currency — so profit is computed in the base currency. The option is resolved against
 * the sale's own platform; a blank amount clears the cost, its currency and the frozen rate. */
export async function updateSaleShipping(
  ownerId: string,
  saleId: string,
  input: SaleShippingInput
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, saleId);
  refuseCancelledSale(ref.status);
  const shipping = await resolveSaleShipping(ref.collectionId, ref.platformId, ref.baseCurrency, input);
  await prisma.$transaction(async (tx) => {
    const before = await readSentAs(tx, saleId);
    const sentAsServiceId = storedSentAs(shipping.sentAs, before.sentAsServiceId);
    await tx.sale.update({ where: { id: saleId }, data: { ...shipping.columns, sentAsServiceId } });
    // A service the parcel now goes by fills in its usual supplies, swapping the old one's (#1899),
    // whether an option or *Sent as* (#1923) changed it.
    await followSentAs(tx, saleId, before, sentAsServiceId ?? shipping.sentAs.optionServiceId);
  });
}

/** What {@link resolveBuyerHandling} reads off a sale: both buyer-side anchors, and what converting a
 * total paid in another currency needs (#2888). */
export interface BuyerHandlingSale extends BuyerPaidSale {
  buyerHandling: Prisma.Decimal | null;
}

/** The buyer side of a sale resolved (#205, #2888), in the sale's currency. */
export interface ResolvedBuyerHandling {
  /** Handling fed to the net and the allocation — never negative. */
  handling: number;
  /** A total in the sale's own currency below the offer prices: handling is held at 0, and the
   * sale screen flags it as an error. */
  totalBelowGross: boolean;
  /** A total paid in **another** currency that converts to less than the offer prices (#2888) —
   * the exchange difference, not an error. Subtracted from the buyer side with the commission, so
   * the net is the payment as it arrived. 0 otherwise. */
  shortfall: number;
  /** Total − gross as it came out, signed — what the sale screen shows for a total paid in another
   * currency. Null when the total is not the anchor or cannot be converted. */
  derived: number | null;
  /** The total is in another currency and a rate it needs is missing: nothing is derived from it. */
  rateMissing: boolean;
}

/** Resolve the effective buyer handling (the number fed to net + allocation) from a sale's two
 * mutually-exclusive anchors and its gross (#205). Total-anchored handling is derived as
 * `total − gross` and clamped at 0 — the allocation engine requires non-negative shared amounts, and
 * a total below the offer prices is an error state surfaced separately (`totalBelowGross`).
 *
 * A total paid in another currency (#2888) is converted to the sale's first, through the two frozen
 * rates (`buyerPaidInSaleCurrency`). Falling short of the gross there is the exchange difference —
 * the bank's rate is not the frozen one — so it is carried as `shortfall` rather than flagged, and
 * the net still comes out as what was paid. */
export function resolveBuyerHandling(
  sale: BuyerHandlingSale,
  gross: number,
  baseCurrency: string
): ResolvedBuyerHandling {
  const none = { totalBelowGross: false, shortfall: 0, derived: null, rateMissing: false };
  if (sale.buyerPaidTotal == null) return { handling: num(sale.buyerHandling), ...none };
  if (!buyerPaidInOtherCurrency(sale)) {
    const derived = Number(sale.buyerPaidTotal) - gross;
    return { handling: Math.max(0, derived), totalBelowGross: derived < 0, shortfall: 0, derived, rateMissing: false };
  }
  const total = buyerPaidInSaleCurrency(sale, baseCurrency);
  if (total == null) return { handling: 0, ...none, rateMissing: true };
  const derived = total - gross;
  return {
    handling: Math.max(0, derived),
    totalBelowGross: false,
    shortfall: Math.max(0, -derived),
    derived,
    rateMissing: false,
  };
}

/**
 * Add one or more sold sets to a sale (ADR-0013). Each draft is a whole `OfferSet`, priced in the
 * sale currency, carrying the set's full copy set. Every offer must still be sellable; it may be on
 * another platform than the sale's (#2343, `checkSaleLineDrafts`). After writing the lines, each
 * offer whose every set is now sold flips to `sold`; a partial sale leaves the offer live for its
 * remaining sets.
 *
 * Whole-set integrity: a draft's `itemIds` must be exactly the full current copy set of its set
 * (`offerSetId`), which must belong to the draft's offer. The DB-level unique on
 * `sale_line_item.itemId` backstops the no-double-sale rule.
 *
 * A sale already *Sent* or *Delivered* takes more sets only when the caller says so with
 * `toSentSale` (#1950): its parcel has gone, so a set added to it is a correction, never the
 * ordinary sale the *Sell* dialog records. The surfaces that name the sale themselves — its own
 * screen, an Allegro order's remainder found by its order number — pass it; the *Sell* dialog passes
 * it only behind *Show sent sales too*.
 */
export async function addSaleLines(
  ownerId: string,
  saleId: string,
  drafts: SaleLineDraft[],
  opts: { toSentSale?: boolean } = {}
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, saleId);
  assertSaleTakesLines(ref, drafts, opts);
  const offerIds = await checkSaleLineDrafts(ref, drafts);
  await refusingDoubleSale(() =>
    prisma.$transaction((tx) => writeSaleLines(tx, saleId, drafts, offerIds))
  );
}

/** What names a sale in a sentence — its number, its buyer and its platform — for the toast *Sell*
 *  leaves behind once it no longer opens the sale (#2049, #2345). */
export async function readSaleHeadline(
  ownerId: string,
  saleId: string
): Promise<{ saleNo: number; buyerName: string | null; platformName: string }> {
  await assertSaleOwner(ownerId, saleId);
  const sale = await prisma.sale.findUniqueOrThrow({
    where: { id: saleId },
    select: { saleNo: true, buyer: { select: { name: true } }, platform: { select: { name: true } } },
  });
  return { saleNo: sale.saleNo, buyerName: sale.buyer?.name ?? null, platformName: sale.platform.name };
}

/** The two refusals about the sale itself rather than its lines: nothing to add, and a sale already
 *  sent that the caller did not say it meant (#1950). */
function assertSaleTakesLines(
  ref: Pick<SaleRef, "status">,
  drafts: readonly SaleLineDraft[],
  opts: { toSentSale?: boolean }
): void {
  refuseCancelledSale(ref.status);
  if (drafts.length === 0) {
    throw new SaleActionBlockedError("empty", "Choose at least one set to add.");
  }
  if (isSaleSent(ref.status) && !opts.toSentSale) {
    throw new SaleActionBlockedError(
      "sale-sent",
      "This sale has already been sent. Add to an open sale or start a new one."
    );
  }
}

/**
 * Every guard a sold set passes before it is written (ADR-0013): its offer is in the collection and
 * still sellable; the set is the offer's; the copies are exactly the set's; none has left already.
 * Returns the offers the drafts touch. Reads only, so a sale not yet inserted can be checked against
 * the platform and currency it will have.
 *
 * **An offer on any platform may join a sale** (#2343, ADR-0013 §9): a Facebook buyer who also takes
 * a stamp listed on Colnect buys it in their Facebook sale, through its offer. On the sale's own
 * platform the offer must be in the sale's currency, as before (#196/#197); from another platform it
 * need not be — the price is typed in the sale's currency whatever the listing asked — but it must
 * not be in active bidding there, since a bid has already committed it to someone on that platform.
 *
 * `proposalLots` is the conversion of a proposal (#2289, ADR-0075 §6): only a proposal's lots, in the
 * sale's currency, sold from any open state, since a proposal's lots are never put up anywhere.
 */
async function checkSaleLineDrafts(
  ref: Pick<SaleRef, "collectionId" | "platformId" | "currency">,
  drafts: readonly SaleLineDraft[],
  opts: { proposalLots?: boolean } = {}
): Promise<string[]> {
  const offerIds = [...new Set(drafts.map((d) => d.offerId))];
  const offers = await prisma.offer.findMany({
    where: { id: { in: offerIds }, collectionId: ref.collectionId },
    select: {
      id: true,
      platformId: true,
      currency: true,
      offerNo: true,
      state: true,
      inActiveBidding: true,
      proposalId: true,
      facebookPostId: true,
      sets: { select: { id: true } },
    },
  });
  const offerById = new Map(offers.map((o) => [o.id, o]));

  for (const line of drafts) {
    const offer = offerById.get(line.offerId);
    if (!offer) {
      throw new SaleActionBlockedError("bad-offer", "One of the offers is no longer available.");
    }
    if (opts.proposalLots && offer.proposalId === null) {
      throw new SaleActionBlockedError("bad-offer", "Only a proposal's lots join a sale this way.");
    }
    const otherPlatform = offer.platformId !== ref.platformId;
    if (otherPlatform && !opts.proposalLots && offer.inActiveBidding) {
      throw new SaleActionBlockedError(
        "bad-offer",
        "That offer is in active bidding on its own platform, so it cannot join a sale on another one."
      );
    }
    // A sale is single-currency (#196/#197): an offer on its own platform must match the sale's
    // currency. One left on an old currency after the platform's currency changed is excluded —
    // re-list it in the platform's current currency first. An offer from another platform (#2343)
    // asked its price in that platform's currency, so the line's price is simply typed in the sale's.
    if ((!otherPlatform || opts.proposalLots) && offer.currency !== ref.currency) {
      throw new SaleActionBlockedError(
        "currency-mismatch",
        `This offer is in ${offer.currency}, but the sale is in ${ref.currency}. Re-list it in the platform's current currency first.`
      );
    }
    const state = (isOfferState(offer.state) ? offer.state : "active") as OfferState;
    // Named for what it is (#2560): an offer still being prepared is not *already sold or withdrawn*.
    const refusal = offerSaleRefusal(state, {
      postLot: offer.facebookPostId !== null,
      proposalLot: opts.proposalLots === true,
    });
    if (refusal) {
      throw new SaleActionBlockedError("bad-offer", `Offer #${offer.offerNo} ${refusal}, so it cannot be sold.`);
    }

    // The set must belong to the offer it was recorded against.
    if (!offer.sets.some((s) => s.id === line.offerSetId)) {
      throw new SaleActionBlockedError(
        "bad-set",
        "A sold set does not belong to the offer it was recorded against."
      );
    }

    // Whole-set integrity: the draft's copies must be exactly the set's full current copy set.
    const actual = await prisma.offerSetItem.findMany({
      where: { offerSetId: line.offerSetId },
      select: { itemId: true },
    });
    const actualIds = new Set(actual.map((r) => r.itemId));
    const givenIds = new Set(line.itemIds);
    if (
      actualIds.size === 0 ||
      actualIds.size !== givenIds.size ||
      [...givenIds].some((id) => !actualIds.has(id))
    ) {
      throw new SaleActionBlockedError(
        "bad-set",
        "A sold set must include exactly the copies it holds — a series cannot be split."
      );
    }

    // None of the copies may have already left on a prior sale line.
    const already = await soldItemIds(line.itemIds);
    if (already.size > 0) {
      throw new SaleActionBlockedError("already-sold", "One or more of these copies has already been sold.");
    }
  }
  return offerIds;
}

/** The unique on `sale_line_item.itemId` is the no-double-sale backstop: a copy that left on another
 *  sale between the check and the write is refused in the check's own words. */
async function refusingDoubleSale<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new SaleActionBlockedError("already-sold", "One or more of these copies has already been sold.");
    }
    throw e;
  }
}

/** Write checked sold sets onto a sale, inside the caller's transaction, with what a sale does to its
 *  offers. */
async function writeSaleLines(
  tx: DbTransaction,
  saleId: string,
  drafts: readonly SaleLineDraft[],
  offerIds: readonly string[]
): Promise<void> {
  for (const line of drafts) {
    await tx.saleLine.create({
      data: {
        saleId,
        offerId: line.offerId,
        offerSetId: line.offerSetId,
        price: line.price,
        setChoicePending: line.setChoicePending ?? false,
        items: { create: line.itemIds.map((itemId) => ({ itemId })) },
      },
    });
  }
  // Flip an offer to `sold` only once every set has sold through it (the only stored side
  // effect; set / item sold state stays derived).
  //
  // The sale also **resolves the bidding** (#215, #469): "in active bidding" says a bid has been
  // placed and the collector is committed *before the sale is recorded*, so recording it is
  // exactly what ends that state. Left standing, a sold listing would keep an "In bidding" chip
  // that reads as an auction still running.
  //
  // An offer from **another platform** (#2343) sold out this way is still up where it was listed —
  // nothing on that platform ended it — so it is stamped `listingToCloseAt`, the Needs action flag
  // that asks the collector to close it there. Only a listing that was up (`LISTED_OFFER_STATES`),
  // and never one on Direct, which is offered to a person and listed nowhere. Every other flip
  // writes null, so a stamp left from an earlier sale taken back cannot outlive it.
  const sale = await tx.sale.findUniqueOrThrow({ where: { id: saleId }, select: { platformId: true } });
  for (const offerId of offerIds) {
    if (await isOfferFullySold(tx, offerId)) {
      const offer = await tx.offer.findUniqueOrThrow({
        where: { id: offerId },
        select: { platformId: true, state: true, platform: { select: { platformModule: true } } },
      });
      const listingLeftUp =
        offer.platformId !== sale.platformId &&
        offer.platform.platformModule !== DIRECT_PLATFORM_MODULE &&
        isOfferState(offer.state) &&
        LISTED_OFFER_STATES.includes(offer.state);
      const now = new Date();
      await tx.offer.update({
        where: { id: offerId },
        // `closedAt` (#512) is stamped with the state, as it is on a withdrawal: it is what the
        // generated-photo purge measures the grace period from.
        data: {
          state: "sold",
          stateChangedAt: now,
          inActiveBidding: false,
          closedAt: now,
          listingToCloseAt: listingLeftUp ? now : null,
        },
      });
    }
  }
  // A sale is a **composition change** (#700), and the strongest of them: the sets that sold
  // leave what the listing has to offer, and #315 drops them from its photo plan. So a listing
  // still up after a partial sale is out of step exactly as one whose sets were edited is —
  // it advertises a quantity it no longer has and pictures a copy that has gone — and it is
  // flagged by the same rule, cleared by the same three things (#542: the Assistant's update,
  // a republication, *Mark as up to date*).
  //
  // **After** the flip above, deliberately: an offer that just sold out is `sold`, which the
  // rule excludes, so the sale that closes a listing does not ask anyone to go and fix it. Only
  // the one that leaves something behind does.
  await markListingContentChanged([...offerIds], tx);
}

/** Where the agent API records sold sets (#1949): onto a sale already there, or onto a new one. */
export type ApiSaleTarget =
  | { saleId: string }
  | { header: SaleHeaderInput; offerCurrency?: string };

/**
 * Record sold sets through the agent API (#1949) — the *Sell* dialog's two acts, adding the sets to a
 * sale or starting a sale with them, by the same guards, **in one transaction** with the *to review*
 * marker (#1948): a sale cannot be written through the API and come out unmarked, and a new sale
 * whose sets are refused is never left behind empty. `actions` is what the marker names, worded by
 * the caller (`saleLineAddedAction`).
 *
 * Narrower than the dialog in one respect: a sale already *Sent* is refused outright, since adding to
 * one is a correction (#1950) and the dialog makes it only behind *Show sent sales too*.
 */
export async function recordSaleLinesThroughApi(
  ownerId: string,
  collectionId: string,
  target: ApiSaleTarget,
  drafts: SaleLineDraft[],
  actions: readonly string[]
): Promise<{ saleId: string; created: boolean }> {
  if ("saleId" in target) {
    const ref = await assertSaleOwner(ownerId, target.saleId);
    if (ref.collectionId !== collectionId) throw new Error("Sale not found or access denied.");
    assertSaleTakesLines(ref, drafts, {});
    const offerIds = await checkSaleLineDrafts(ref, drafts);
    await refusingDoubleSale(() =>
      prisma.$transaction(async (tx) => {
        await writeSaleLines(tx, target.saleId, drafts, offerIds);
        await markSaleWrittenByApi(tx, target.saleId, { kind: "changed", actions });
      })
    );
    return { saleId: target.saleId, created: false };
  }

  const saleId = await insertSaleWithLines(
    ownerId,
    collectionId,
    target.header,
    drafts,
    target.offerCurrency ? { offerCurrency: target.offerCurrency } : {},
    (tx, id) => markSaleWrittenByApi(tx, id, { kind: "created", actions })
  );
  return { saleId, created: true };
}

/**
 * Start a sale **with** its sold sets, in one transaction (#2009) — the *Sell* dialog's *Create new
 * sale* as one act, for the phone, where a sale left behind empty because its set was refused is a
 * sale the collector would have to find at the desk and delete. The header and the lines pass the
 * same guards as `createSale` and `addSaleLines`.
 */
export async function createSaleWithLines(
  ownerId: string,
  collectionId: string,
  header: SaleHeaderInput,
  drafts: SaleLineDraft[],
  opts: { offerCurrency?: string } = {}
): Promise<string> {
  return insertSaleWithLines(ownerId, collectionId, header, drafts, opts);
}

/** A new sale and its lines in one transaction, and — for the agent API — its marker in the same one. */
async function insertSaleWithLines(
  ownerId: string,
  collectionId: string,
  header: SaleHeaderInput,
  drafts: SaleLineDraft[],
  opts: { offerCurrency?: string; proposalLots?: boolean },
  alsoInTransaction?: (tx: DbTransaction, saleId: string) => Promise<unknown>
): Promise<string> {
  const prepared = await prepareSaleHeader(ownerId, collectionId, header, opts);
  const ref = { collectionId, platformId: header.platformId, currency: prepared.currency };
  assertSaleTakesLines({ status: "ordered" }, drafts, {});
  const offerIds = await checkSaleLineDrafts(ref, drafts, { proposalLots: opts.proposalLots });
  return refusingDoubleSale(() =>
    prisma.$transaction(async (tx) => {
      const id = await insertSaleHeader(tx, collectionId, prepared);
      await writeSaleLines(tx, id, drafts, offerIds);
      if (alsoInTransaction) await alsoInTransaction(tx, id);
      return id;
    })
  );
}

/** Where a proposal's accepted lots are sold (#2289): an open sale already there, or a new one. */
export type ProposalSaleTarget = { saleId: string } | { header: SaleHeaderInput; offerCurrency: string };

/**
 * Sell a proposal's accepted lots (#2289) — into a sale already there, on **any** platform, or a new
 * one — by every guard a sold set passes but the platform's (`checkSaleLineDrafts`' `proposalLots`),
 * **in one transaction** with what the proposal does about it (`alsoInTransaction`: the rest of its
 * lots withdrawn, the proposal closed). A new sale whose sets are refused is never left behind empty,
 * and a proposal is never closed over lots that did not sell. A sale already *Sent* is refused.
 */
export async function recordProposalSaleLines(
  ownerId: string,
  collectionId: string,
  target: ProposalSaleTarget,
  drafts: SaleLineDraft[],
  alsoInTransaction: (tx: DbTransaction, saleId: string) => Promise<unknown>
): Promise<{ saleId: string; created: boolean }> {
  if ("saleId" in target) {
    const ref = await assertSaleOwner(ownerId, target.saleId);
    if (ref.collectionId !== collectionId) throw new Error("Sale not found or access denied.");
    assertSaleTakesLines(ref, drafts, {});
    const offerIds = await checkSaleLineDrafts(ref, drafts, { proposalLots: true });
    await refusingDoubleSale(() =>
      prisma.$transaction(async (tx) => {
        await writeSaleLines(tx, target.saleId, drafts, offerIds);
        await alsoInTransaction(tx, target.saleId);
      })
    );
    return { saleId: target.saleId, created: false };
  }
  const saleId = await insertSaleWithLines(
    ownerId,
    collectionId,
    target.header,
    drafts,
    { offerCurrency: target.offerCurrency, proposalLots: true },
    alsoInTransaction
  );
  return { saleId, created: true };
}

// ── Copies on no offer (#2021) ───────────────────────────────────────────────
//
// Stamps sold to someone who asked for them, at a fair, to a friend were never listed, and recording
// them used to mean making an offer only to sell it at once. Now the copies are picked directly and
// become **one set on the sale**, with one price — as a sale prices an offer's set, not each stamp in
// it. No offer is made: the line names none, so the set appears nowhere in Offers. Each pick is a set
// of its own, and a sale holds any number of them beside sets from offers.

/** `Item` fragment: a copy **in stock** — one a set on no offer can take. In hand (the copy goes in
 *  the envelope, so one still in the post cannot), not disposed of, and not gone: no sale line names
 *  it and no closed trade gave it away. Being in an offer's set does not matter — that offer is then
 *  flagged as for any copy sold elsewhere (ADR-0013 §4). */
const IN_STOCK_COPY_WHERE: Prisma.ItemWhereInput = {
  disposedAt: null,
  deliveryState: { in: [...IN_HAND_DELIVERY_STATES] },
  saleLineItems: { none: {} },
  ...NOT_TRADED_AWAY,
};

/** A set of copies on no offer as a form submits it (#2021): the copies picked together and the price
 *  typed for all of them, in the sale's currency. */
export interface SaleCopySetDraft {
  itemIds: string[];
  /** Validated by the caller (`parsePrice`): the price starts empty and has to be typed. */
  price: string;
}

/** How many copies the *Add copies* picker reads at most (#2960) — every server-searched picker's bound. */
export const STOCK_COPIES_FOR_SALE_BOUND = COPY_PICKER_BOUND;

/** The picker's search (#2960), read by the route as the Copies list's route reads its own
 *  (`readCopyPickerSearchParams`). */
export type StockCopySearch = CopyPickerServerSearch;

/**
 * The copies a set on no offer can be picked from (#2021): every copy in stock, optionally under some
 * areas, enriched as the Copies list draws them, up to {@link STOCK_COPIES_FOR_SALE_BOUND}.
 *
 * **The search is asked here, not in the browser** (#2960). The dialog used to read the whole stock
 * and filter it on the client, and a collection with more stock than the bound only ever searched its
 * oldest copies — `1244` found the Fi 1244 entered early and missed the tête-bêche entered later,
 * which the Copies list found. Narrowing through `buildItemWhere`'s own search makes the dialog find
 * what the Copies list finds, and the bound then cuts the matches rather than the stock. `truncated`
 * says when it still cut something, so the dialog can say so instead of looking complete.
 */
export async function listStockCopiesForSale(
  ownerId: string,
  collectionId: string,
  /** `notOnOpenOffer`: only the copies on no open offer, on any platform (#2338). `issueFormatIds`:
   *  the stamps' issue formats (#2440), narrowed here like the area; empty is every one. */
  filters: {
    areaIds?: string[] | null;
    notOnOpenOffer?: boolean;
    issueFormatIds?: string[];
  } & StockCopySearch = {}
): Promise<{ items: ItemListItem[]; truncated: boolean }> {
  await assertCollectionOwner(ownerId, collectionId);
  const { items, nextCursor } = await listItemsPaginated(ownerId, collectionId, {
    areaIds: filters.areaIds ?? undefined,
    issueFormatIds: filters.issueFormatIds,
    notOnOpenOffer: filters.notOnOpenOffer || undefined,
    search: filters.search,
    searchExact: filters.searchExact,
    catalogVendorId: filters.catalogVendorId,
    catalogNumber: filters.catalogNumber,
    catalogScope: filters.catalogScope,
    deliveryStates: [...IN_HAND_DELIVERY_STATES],
    excludeGone: true,
    sortDir: "asc",
    pageSize: STOCK_COPIES_FOR_SALE_BOUND,
  });
  return { items, truncated: nextCursor !== null };
}

/**
 * Add copies on no offer to a sale as **one set** with one price (#2021). Every copy must be the
 * collection's and in stock ({@link IN_STOCK_COPY_WHERE}); the DB-level unique on
 * `sale_line_item.itemId` backstops a copy that sold elsewhere between the check and the write. A
 * sale already sent takes the set only with `toSentSale`, by `addSaleLines`' rule (#1950).
 *
 * No offer is touched. An offer whose set holds one of these copies is flagged by the derivation,
 * as for any copy sold elsewhere (ADR-0013 §4), and needs no write here. Returns the new line's id.
 */
export async function addSaleCopySet(
  ownerId: string,
  saleId: string,
  draft: SaleCopySetDraft,
  opts: { toSentSale?: boolean } = {}
): Promise<string> {
  const ref = await assertSaleOwner(ownerId, saleId);
  const itemIds = await checkSaleCopySet(ref, draft, opts);
  return refusingDoubleSale(() => writeSaleCopySet(prisma, saleId, itemIds, draft.price));
}

/**
 * Add copies on no offer to a sale as one set through the agent API (#2531) — *Add copies* (#2021)
 * by its own guards, onto a sale already there or a new one started with the set, **in one
 * transaction** with the *to review* marker (#1948), as {@link recordSaleLinesThroughApi} records
 * sold sets: a sale cannot be written through the API unmarked, and a new sale whose copies are
 * refused is never left behind empty — which the app's *Sell copies* on a new sale, two calls, can do.
 *
 * Unlike {@link recordSaleLinesThroughApi}, a sale already *Sent* takes the set when the caller says
 * so (`toSentSale`), as the sale's own *Add copies* does (#1950) — the issue's decision for this
 * write. `actions` is what the marker names, worded by the caller (`saleCopiesAddedAction`).
 */
export async function addSaleCopySetThroughApi(
  ownerId: string,
  collectionId: string,
  target: ApiSaleTarget,
  draft: SaleCopySetDraft,
  opts: { toSentSale?: boolean },
  actions: readonly string[]
): Promise<{ saleId: string; created: boolean }> {
  if ("saleId" in target) {
    const ref = await assertSaleOwner(ownerId, target.saleId);
    if (ref.collectionId !== collectionId) throw new Error("Sale not found or access denied.");
    const itemIds = await checkSaleCopySet(ref, draft, opts);
    await refusingDoubleSale(() =>
      prisma.$transaction(async (tx) => {
        await writeSaleCopySet(tx, target.saleId, itemIds, draft.price);
        await markSaleWrittenByApi(tx, target.saleId, { kind: "changed", actions });
      })
    );
    return { saleId: target.saleId, created: false };
  }

  const prepared = await prepareSaleHeader(ownerId, collectionId, target.header, {});
  const itemIds = await checkSaleCopySet({ collectionId, status: "ordered" }, draft, {});
  const saleId = await refusingDoubleSale(() =>
    prisma.$transaction(async (tx) => {
      const id = await insertSaleHeader(tx, collectionId, prepared);
      await writeSaleCopySet(tx, id, itemIds, draft.price);
      await markSaleWrittenByApi(tx, id, { kind: "created", actions });
      return id;
    })
  );
  return { saleId, created: true };
}

/** *Add copies*' guards (#2021), read-only, so a sale not yet inserted is checked as the open sale it
 *  will be: a sale that takes no more, an empty pick, a sent sale not meant, and a copy that is not
 *  the collection's or not in stock. Returns the copies, each once. */
async function checkSaleCopySet(
  ref: Pick<SaleRef, "collectionId" | "status">,
  draft: SaleCopySetDraft,
  opts: { toSentSale?: boolean }
): Promise<string[]> {
  const itemIds = [...new Set(draft.itemIds)];
  refuseCancelledSale(ref.status);
  if (itemIds.length === 0) {
    throw new SaleActionBlockedError("empty", "Choose at least one copy to sell.");
  }
  if (isSaleSent(ref.status) && !opts.toSentSale) {
    throw new SaleActionBlockedError(
      "sale-sent",
      "This sale has already been sent. Add to an open sale or start a new one."
    );
  }
  const inStock = await prisma.item.count({
    where: { id: { in: itemIds }, collectionId: ref.collectionId, ...IN_STOCK_COPY_WHERE },
  });
  if (inStock !== itemIds.length) {
    throw new SaleActionBlockedError(
      "not-in-stock",
      "One or more of these copies is no longer in stock — sold, gone, or not yet in hand."
    );
  }
  return itemIds;
}

/** The set's one line, on no offer — inside the caller's transaction, or alone. */
async function writeSaleCopySet(
  db: DbTransaction | typeof prisma,
  saleId: string,
  itemIds: readonly string[],
  price: string
): Promise<string> {
  const line = await db.saleLine.create({
    data: {
      saleId,
      offerId: null,
      offerSetId: null,
      price,
      items: { create: itemIds.map((itemId) => ({ itemId })) },
    },
    select: { id: true },
  });
  return line.id;
}

// ── Free extras (#2408) ─────────────────────────────────────────────────────
//
// Copies put into the parcel for nothing, on top of what the buyer bought. The sale proposes them —
// the cheapest first, an unlisted copy before a listed one of the same value, within a count and a
// budget (`free-extra-rules.ts`) — and the collector confirms the ticked ones. They all go onto **one
// line** of the sale (#2420), on no offer at price 0, marked `freeExtra` and named *Free extras*
// (`sale-line-name.ts`); later additions join it. Each copy leaves the holdings as on any line and its
// cost basis counts against the sale's profit. A listed copy given away leaves its offers as any
// copy sold on no offer does (ADR-0013 §8): the derivation flags them.

/** Free-extras terms as stored — a platform's (#2409) or a contact's (#2416). */
interface FreeExtraTermsRow {
  freeExtrasMinimumOrder: Prisma.Decimal | null;
  freeExtrasBudgetPercent: Prisma.Decimal | null;
  freeExtrasMaximumBudget: Prisma.Decimal | null;
}

/**
 * Free-extras terms in the sale's currency, from the currency `from` they are stated in. They are a
 * standing rule, not a figure of this sale's, so they are converted at today's rate, not the sale's
 * frozen one. Null where none is stated. Where no rate is known the amounts cannot be read in this
 * sale's currency, and the terms are left out whole: half a rule — a percentage with its cap or its
 * minimum missing — would propose more than the terms allow.
 */
async function freeExtraTermsInSale(
  collectionId: string,
  saleCurrency: string,
  from: string,
  row: FreeExtraTermsRow
): Promise<FreeExtraTermsData | null> {
  const { freeExtrasMinimumOrder: min, freeExtrasBudgetPercent: pct, freeExtrasMaximumBudget: max } = row;
  if (min == null && pct == null && max == null) return null;
  const converts = (min != null || max != null) && from !== saleCurrency;
  let rate = 1;
  if (converts) {
    let known: number;
    try {
      known = (await getOrFetchRate(collectionId, from, saleCurrency)).rate;
    } catch {
      return null;
    }
    if (!(known > 0)) return null;
    rate = known;
  }
  const inSale = (d: Prisma.Decimal | null) => (d == null ? null : fromCents(toCents(Number(d) * rate)));
  return {
    minimumOrder: inSale(min),
    budgetPercent: pct == null ? null : String(Number(pct)),
    maximumBudget: inSale(max),
    convertedFrom: converts ? from : null,
  };
}

/** The platform's free-extras settings (#2409) in the sale's currency — stated in the platform's own
 *  currency, or the collection's base where the platform has none. */
async function freeExtraPlatformDefaults(
  collectionId: string,
  saleCurrency: string,
  baseCurrency: string,
  platform: FreeExtraTermsRow & { name: string; platformCurrency: string | null }
): Promise<FreeExtraPlatformDefaultsData | null> {
  const terms = await freeExtraTermsInSale(
    collectionId,
    saleCurrency,
    platform.platformCurrency ?? baseCurrency,
    platform
  );
  return terms && { platformName: platform.name, ...terms };
}

/** The buyer's own free-extras terms (#2416) in the sale's currency — stated in the collection's
 *  base currency. Null for a sale with no buyer, or a buyer who states none. */
async function freeExtraContactTerms(
  collectionId: string,
  saleCurrency: string,
  baseCurrency: string,
  buyer: (FreeExtraTermsRow & { name: string }) | null
): Promise<FreeExtraContactTermsData | null> {
  if (!buyer) return null;
  const terms = await freeExtraTermsInSale(collectionId, saleCurrency, baseCurrency, buyer);
  return terms && { contactName: buyer.name, ...terms };
}

/** How many candidates the dialog is sent, cheapest first — far more than a parcel takes. */
export const FREE_EXTRA_CANDIDATE_LIMIT = 500;

/** `Item` fragment: a copy that may be **proposed** as a free extra. In stock (in hand, not
 *  disposed of, sold or traded away); kept for sale or for trade — never a copy kept only in the
 *  collection (the collector's call, 2026-11-04); on no open trade, either side of a suggestion; on
 *  no open proposal's lot; and in no listing in active bidding, which a bid has already committed. */
const FREE_EXTRA_CANDIDATE_WHERE: Prisma.ItemWhereInput = {
  ...IN_STOCK_COPY_WHERE,
  AND: [
    { OR: [{ forSale: true }, { forTrade: true }] },
    { tradeLines: { none: { trade: { status: { in: [...OPEN_TRADE_STATUSES] } } } } },
    { proposedTradeLines: { none: { trade: { status: { in: [...OPEN_TRADE_STATUSES] } } } } },
    {
      offerSetMemberships: {
        none: {
          offerSet: {
            offer: {
              state: { in: [...OPEN_OFFER_STATES] },
              OR: [
                { proposal: { status: { in: [...OPEN_PROPOSAL_STATUSES] } } },
                { state: "active", inActiveBidding: true },
              ],
            },
          },
        },
      },
    },
  ],
};

/** One copy the dialog offers as a free extra, in the proposal's order. */
export interface FreeExtraCandidateRow {
  item: ItemListItem;
  /** Its catalogue value in the sale's currency, 2 dp. */
  value: string;
  /** The value was converted into the sale's currency from the collection's base (#2388). */
  converted: boolean;
  /** On an open offer somewhere — ranked after an unlisted copy of the same value. */
  listed: boolean;
}

/** A complete set of a series the dialog offers as one free extra (#2422): ticked, all its copies go. */
export interface FreeExtraSeriesRow {
  /** Stable within one read — the row's key and the proposal's tie-break. */
  key: string;
  checklistId: string;
  /** `Issue · Checklist`, as a generated set offer is named (#2104). */
  title: string;
  /** Its copies' values summed, in the sale's currency, 2 dp. */
  value: string;
  /** Its copies, in the checklist's order. */
  copies: FreeExtraCandidateRow[];
}

export interface FreeExtraCandidates {
  currency: string;
  /** The order's value: the sale's paid lines, without shipping and free extras, 2 dp. */
  orderValue: string;
  /** Complete sets that may go whole (#2422), ranked — proposed before any loose copy. At most
   *  {@link FREE_EXTRA_CANDIDATE_LIMIT}. */
  series: FreeExtraSeriesRow[];
  /** Loose copies — only those above the complete sets (#2422) — ranked, at most
   *  {@link FREE_EXTRA_CANDIDATE_LIMIT}. */
  candidates: FreeExtraCandidateRow[];
  /** Copies that could be given away but have no value, so are never proposed — nor is a series
   *  holding one. */
  unvaluedCount: number;
  /** More candidates exist than were sent. */
  truncated: boolean;
  /** The rail's year facets (#2423): the candidates — loose copies and the copies of whole sets — that
   *  every filter but the year leaves, counted by year of issue. */
  yearFacets: FreeExtraYearFacet[];
  /** The sale's platform's free-extras settings (#2409), in the sale's currency — null where the
   *  platform states none. */
  platformDefaults: FreeExtraPlatformDefaultsData | null;
  /** The buyer's own free-extras terms (#2416), in the sale's currency — null for a sale with no
   *  buyer, or a buyer who states none. The dialog combines them with the platform's
   *  (`combineFreeExtraTerms`), each field the better for the buyer. */
  contactTerms: FreeExtraContactTermsData | null;
}

/** Free-extras terms as the dialog reads them: the two amounts in the sale's currency, 2 dp, the
 *  percentage as stored. */
export interface FreeExtraTermsData {
  minimumOrder: string | null;
  budgetPercent: string | null;
  maximumBudget: string | null;
  /** The two amounts were converted into the sale's currency from this one; null where they are
   *  already in it. */
  convertedFrom: string | null;
}

/** A platform's free-extras settings (#2409), as the dialog reads them. */
export interface FreeExtraPlatformDefaultsData extends FreeExtraTermsData {
  platformName: string;
}

/** The buyer's own free-extras terms (#2416), as the dialog reads them. */
export interface FreeExtraContactTermsData extends FreeExtraTermsData {
  contactName: string;
}

/** The copies a sale may give away, as the complete-set rule reads them (#2422), with the series
 *  they could complete in precedence order — the offer generator's read (#1287). */
async function loadFreeExtraPool(
  collectionId: string,
  includeSpecialised: boolean
): Promise<{
  rows: { id: string; itemNo: number; listed: boolean; issuedYear: number | null }[];
  pool: FreeExtraPoolCopy[];
  checklists: LotChecklist[];
}> {
  const found = await prisma.item.findMany({
    where: { collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
    select: {
      id: true,
      itemNo: true,
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      stampCount: true,
      stamp: { select: { issuedYear: true } },
      _count: {
        select: {
          offerSetMemberships: { where: { offerSet: { offer: { state: { in: [...OPEN_OFFER_STATES] } } } } },
        },
      },
    },
  });
  const chains = await loadVariantChains(collectionId, [...new Set(found.map((r) => r.stampId))]);
  const pool: FreeExtraPoolCopy[] = found.map((r) => ({
    itemId: r.id,
    itemNo: r.itemNo,
    stampId: r.stampId,
    conditionId: r.conditionId,
    certificateStatusId: r.certificateStatusId,
    formatId: r.formatId,
    multiStamp: r.stampCount > 1,
    variantChain: chains.get(r.stampId) ?? [r.stampId],
  }));
  const checklists = await orderedPoolChecklists(
    collectionId,
    pool.filter((c) => !c.multiStamp),
    includeSpecialised
  );
  return {
    rows: found.map((r) => ({
      id: r.id,
      itemNo: r.itemNo,
      listed: r._count.offerSetMemberships > 0,
      issuedYear: r.stamp.issuedYear,
    })),
    pool,
    checklists,
  };
}

/**
 * The copies a sale may propose as free extras (#2408), ranked — the lowest value first, an unlisted
 * copy before a listed one of the same value. Values are the copies' catalogue valuations, converted
 * from the base currency into the sale's at the sale's frozen rate (or today's, where none was
 * frozen); a copy with no value cannot be ranked or counted against a budget and is left out.
 *
 * **No complete set is broken** (#2422): the complete sets come as series, each whole, and only the
 * copies above them as loose candidates. A set holding an unvalued copy is not offered, and its copies
 * stay in it. `includeSpecialised` is the screens' switch (#1617) over which checklists count.
 *
 * **`filters` narrow what is offered** (#2423) — area, year, condition, certificate and format, read
 * as the Copies list reads them — and are applied before the list is cut to its cheapest, so a buyer's
 * area is offered in full. Which copies form complete sets is still counted over the whole pool, so a
 * filter never makes a set look broken or whole; a set is offered when every copy of it is in the
 * filters.
 */
export async function listFreeExtraCandidates(
  ownerId: string,
  saleId: string,
  includeSpecialised = false,
  filters: FreeExtraFilters = NO_FREE_EXTRA_FILTERS
): Promise<FreeExtraCandidates> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collectionId: true,
      currency: true,
      fxRateToBase: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
      lines: { select: { price: true, freeExtra: true } },
      platform: {
        select: {
          name: true,
          platformCurrency: true,
          freeExtrasMinimumOrder: true,
          freeExtrasBudgetPercent: true,
          freeExtrasMaximumBudget: true,
        },
      },
      buyer: {
        select: {
          name: true,
          freeExtrasMinimumOrder: true,
          freeExtrasBudgetPercent: true,
          freeExtrasMaximumBudget: true,
        },
      },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const { collectionId, currency } = sale;
  const platformDefaults = await freeExtraPlatformDefaults(
    collectionId,
    currency,
    sale.collection.baseCurrency,
    sale.platform
  );
  const contactTerms = await freeExtraContactTerms(
    collectionId,
    currency,
    sale.collection.baseCurrency,
    sale.buyer
  );
  const baseCurrency = sale.collection.baseCurrency;
  let rate = 1;
  if (currency !== baseCurrency) {
    const known =
      sale.fxRateToBase != null
        ? Number(sale.fxRateToBase)
        : (await getOrFetchRate(collectionId, currency, baseCurrency)).rate;
    if (known == null || !(known > 0)) {
      throw new SaleActionBlockedError(
        "no-rate",
        `No exchange rate from ${currency} to ${baseCurrency} is known, so copy values cannot be compared in this sale's currency.`
      );
    }
    rate = known;
  }

  const { rows, pool, checklists } = await loadFreeExtraPool(collectionId, includeSpecialised);
  // The filters (#2423): every axis but the year is the Copies list's own `where`, run over the pool;
  // the year is the rail's reading of the stamp's year, held apart so the rail's facets can be
  // counted over every other filter.
  const yearOf = new Map(rows.map((r) => [r.id, r.issuedYear]));
  const matchingOtherAxes = freeExtraFiltersNarrow({ ...filters, year: null })
    ? new Set(
        (
          await prisma.item.findMany({
            where: {
              AND: [
                { collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
                await buildItemFilterWhere(collectionId, {
                  areaIds: filters.areaIds ?? undefined,
                  conditionIds: filters.conditionIds,
                  certificateStatusIds: filters.certificateStatusIds,
                  formatIds: filters.formatIds,
                  issueFormatIds: filters.issueFormatIds,
                }),
              ],
            },
            select: { id: true },
          })
        ).map((r) => r.id)
      )
    : null;
  const inOtherAxes = (id: string) => matchingOtherAxes === null || matchingOtherAxes.has(id);
  const inFilters = (id: string) => inOtherAxes(id) && freeExtraYearSelects(filters, yearOf.get(id) ?? null);

  // Only the copies within every filter but the year are valued (#2579): a loose copy outside them is
  // never shown nor counted, and a set is shown — and counted in the year facets — only when all its
  // copies are within them, so one with a copy outside them is dropped either way.
  const valuations = await valuateItemsByIds(
    collectionId,
    rows.flatMap((r) => (inOtherAxes(r.id) ? [r.id] : []))
  );
  const candidateOf = new Map<string, FreeExtraCandidate>();
  let unvaluedCount = 0;
  for (const r of rows) {
    const base = valuations.get(r.id)?.baseAmount ?? null;
    if (base == null) {
      if (inFilters(r.id)) unvaluedCount += 1;
      continue;
    }
    candidateOf.set(r.id, {
      itemId: r.id,
      itemNo: r.itemNo,
      valueCents: toCents(base / rate),
      listed: r.listed,
    });
  }
  const split = splitFreeExtraPool(pool, checklists);
  const valuedLoose = split.looseItemIds.flatMap((id) => candidateOf.get(id) ?? []);
  const valuedSeries: (FreeExtraSeriesCandidate & { checklistId: string })[] = split.sets.flatMap((set) => {
    const copies = set.itemIds.map((id) => candidateOf.get(id));
    if (copies.some((c) => c === undefined)) return [];
    const valued = copies as FreeExtraCandidate[];
    return [
      {
        key: `${set.checklistId}:${Math.min(...valued.map((c) => c.itemNo))}`,
        checklistId: set.checklistId,
        copies: valued,
      },
    ];
  });
  // A set goes whole, so it is offered when every copy of it is in the filters.
  const seriesIn = (s: FreeExtraSeriesCandidate, test: (id: string) => boolean) =>
    s.copies.every((c) => test(c.itemId));
  const yearFacets = freeExtraYearFacets(
    [
      ...valuedLoose.filter((c) => inOtherAxes(c.itemId)),
      ...valuedSeries.filter((s) => seriesIn(s, inOtherAxes)).flatMap((s) => s.copies),
    ].map((c) => yearOf.get(c.itemId) ?? null)
  );
  const filteredLoose = valuedLoose.filter((c) => inFilters(c.itemId));
  const filteredSeries = valuedSeries.filter((s) => seriesIn(s, inFilters));
  const ranked = rankFreeExtraCandidates(filteredLoose).slice(0, FREE_EXTRA_CANDIDATE_LIMIT);
  const rankedSeries = rankFreeExtraSeries(filteredSeries).slice(0, FREE_EXTRA_CANDIDATE_LIMIT);
  const ids = [...ranked.map((c) => c.itemId), ...rankedSeries.flatMap((s) => s.copies.map((c) => c.itemId))];
  const [{ items }, checklistRows] = await Promise.all([
    ids.length > 0
      ? listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length })
      : Promise.resolve({ items: [] as ItemListItem[] }),
    rankedSeries.length > 0
      ? prisma.checklist.findMany({
          where: { id: { in: [...new Set(rankedSeries.map((s) => s.checklistId))] }, collectionId },
          select: { id: true, name: true, issue: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const checklistById = new Map(checklistRows.map((c) => [c.id, c]));
  const converted = currency !== baseCurrency;
  const rowOf = (c: FreeExtraCandidate): FreeExtraCandidateRow[] => {
    const item = itemById.get(c.itemId);
    return item ? [{ item, value: fromCents(c.valueCents), converted, listed: c.listed }] : [];
  };
  return {
    currency,
    orderValue: fromCents(orderValueCents(sale.lines.map((l) => ({ price: String(l.price), freeExtra: l.freeExtra })))),
    series: rankedSeries.flatMap((s) => {
      const copies = s.copies.flatMap(rowOf);
      if (copies.length !== s.copies.length) return [];
      const checklist = checklistById.get(s.checklistId);
      return [
        {
          key: s.key,
          checklistId: s.checklistId,
          title: issueLineTitle(checklist?.issue?.name, checklist?.name),
          value: fromCents(s.copies.reduce((sum, c) => sum + c.valueCents, 0)),
          copies,
        },
      ];
    }),
    candidates: ranked.flatMap(rowOf),
    unvaluedCount,
    truncated: filteredLoose.length > ranked.length || filteredSeries.length > rankedSeries.length,
    yearFacets,
    platformDefaults,
    contactTerms,
  };
}

/**
 * Add the ticked copies to a sale as **free extras** (#2408): onto the sale's one free-extras line
 * (#2420) — on no offer, at price 0, marked `freeExtra` — which is opened the first time and grown on
 * every later addition. Every copy must still be one the sale could propose
 * ({@link FREE_EXTRA_CANDIDATE_WHERE}), and together they must break no complete set (#2422,
 * `freeExtrasBreakASet`); the unique on `sale_line_item.itemId` backstops a copy sold
 * elsewhere between the check and the write. A sale already sent takes them only with `toSentSale`,
 * by `addSaleLines`' rule (#1950). The sale is locked first, so two additions at once still share one
 * line. Returns that line's id.
 */
export async function addSaleFreeExtras(
  ownerId: string,
  saleId: string,
  itemIdsRaw: readonly string[],
  opts: { toSentSale?: boolean; includeSpecialised?: boolean } = {}
): Promise<string> {
  const ref = await assertSaleOwner(ownerId, saleId);
  const itemIds = await checkSaleFreeExtras(ref, itemIdsRaw, opts);
  return refusingDoubleSale(() => prisma.$transaction((tx) => writeSaleFreeExtras(tx, saleId, itemIds)));
}

/**
 * Add copies to a sale as free extras through the agent API (#2532) — *Add free extras* (#2408) by its
 * own guards ({@link checkSaleFreeExtras}), onto the sale's one free-extras line, **in one transaction**
 * with the *to review* marker (#1948), so a sale cannot be given extras through the API unmarked. Only
 * into a sale already recorded: free extras go with something sold, so this never starts a sale.
 * `actions` is what the marker names, worded by the caller (`saleFreeExtrasAddedAction`). Returns the
 * free-extras line's id.
 */
export async function addSaleFreeExtrasThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string,
  itemIdsRaw: readonly string[],
  opts: { toSentSale?: boolean; includeSpecialised?: boolean },
  actions: readonly string[]
): Promise<string> {
  const ref = await assertSaleOwner(ownerId, saleId);
  if (ref.collectionId !== collectionId) throw new Error("Sale not found or access denied.");
  const itemIds = await checkSaleFreeExtras(ref, itemIdsRaw, opts);
  return refusingDoubleSale(() =>
    prisma.$transaction(async (tx) => {
      const lineId = await writeSaleFreeExtras(tx, saleId, itemIds);
      await markSaleWrittenByApi(tx, saleId, { kind: "changed", actions });
      return lineId;
    })
  );
}

/** *Add free extras*' guards (#2408, #2422), read-only: a cancelled sale, nothing ticked, a sent sale
 *  not meant, a copy the sale could no longer propose, and copies that would break a complete set.
 *  Returns the copies, each once. */
async function checkSaleFreeExtras(
  ref: Pick<SaleRef, "collectionId" | "status">,
  itemIdsRaw: readonly string[],
  opts: { toSentSale?: boolean; includeSpecialised?: boolean }
): Promise<string[]> {
  const itemIds = [...new Set(itemIdsRaw)];
  refuseCancelledSale(ref.status);
  if (itemIds.length === 0) {
    throw new SaleActionBlockedError("empty", "Tick at least one copy to give away.");
  }
  if (isSaleSent(ref.status) && !opts.toSentSale) {
    throw new SaleActionBlockedError(
      "sale-sent",
      "This sale has already been sent. Add to an open sale or start a new one."
    );
  }
  const available = await prisma.item.count({
    where: { id: { in: itemIds }, collectionId: ref.collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
  });
  if (available !== itemIds.length) {
    throw new SaleActionBlockedError(
      "not-in-stock",
      "One or more of these copies can no longer be given away — sold, on a trade or a proposal, or no longer for sale or trade. Open the proposal again."
    );
  }
  // A free extra never breaks a complete set (#2422): whole sets, and copies above them, only.
  const { pool, checklists } = await loadFreeExtraPool(ref.collectionId, opts.includeSpecialised ?? false);
  if (freeExtrasBreakASet(pool, itemIds, checklists)) {
    throw new SaleActionBlockedError(
      "breaks-set",
      "Giving these copies away would break a complete series. Give the whole series, or only copies held above its complete sets. Open the proposal again."
    );
  }
  return itemIds;
}

/** The copies onto the sale's one free-extras line (#2420), opened the first time — inside the
 *  caller's transaction, the sale locked first so two additions at once still share one line. */
async function writeSaleFreeExtras(tx: DbTransaction, saleId: string, itemIds: readonly string[]): Promise<string> {
  await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} FOR UPDATE`;
  // A sale recorded before #2420 may hold several, one copy each: they stay, and the first takes
  // what is added now.
  const existing = await tx.saleLine.findFirst({
    where: { saleId, freeExtra: true },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (existing) {
    await tx.saleLineItem.createMany({ data: itemIds.map((itemId) => ({ saleLineId: existing.id, itemId })) });
    return existing.id;
  }
  const line = await tx.saleLine.create({
    data: {
      saleId,
      offerId: null,
      offerSetId: null,
      price: "0",
      freeExtra: true,
      items: { create: itemIds.map((itemId) => ({ itemId })) },
    },
    select: { id: true },
  });
  return line.id;
}

/**
 * Bring a sale's free-extras lines together into one (#2420) — after a merge or a move has put a
 * second one on it. The first line keeps its id; the others' copies join it with their packed marks,
 * and the emptied lines go. A sale with one or none is left alone.
 */
async function foldFreeExtraLines(tx: DbTransaction, saleId: string): Promise<void> {
  const lines = await tx.saleLine.findMany({
    where: { saleId, freeExtra: true },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (lines.length < 2) return;
  const [keep, ...rest] = lines.map((l) => l.id);
  await tx.saleLineItem.updateMany({ where: { saleLineId: { in: rest } }, data: { saleLineId: keep } });
  await tx.saleLine.deleteMany({ where: { id: { in: rest } } });
}

/**
 * Take one copy off its sale line (#2420), the copy available again as after any removal. Only a
 * line on **no offer** takes it — copies picked on the sale (#2021) or its free extras (#2408): an
 * offer's line is the set as listed, and is removed whole (the collector's answer on 2026-11-04).
 * The line keeps its price; once its last copy is gone, the line goes too. Returns whether it did.
 */
export async function removeSaleLineCopy(
  ownerId: string,
  itemId: string
): Promise<{ lineRemoved: boolean }> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.saleLineItem.findUnique({
      where: { itemId },
      select: {
        saleLine: {
          select: {
            id: true,
            saleId: true,
            offerSetId: true,
            sale: { select: { collection: { select: { ownerId: true } } } },
          },
        },
      },
    });
    if (!row || row.saleLine.sale.collection.ownerId !== ownerId) {
      throw new Error("Sold copy not found or access denied.");
    }
    const line = row.saleLine;
    if (line.offerSetId !== null) {
      throw new SaleActionBlockedError(
        "on-offer",
        "This copy left as part of an offer's set. Remove the whole set from the sale instead."
      );
    }
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${line.saleId} FOR UPDATE`;
    await tx.saleLineItem.delete({ where: { itemId } });
    const left = await tx.saleLineItem.count({ where: { saleLineId: line.id } });
    if (left === 0) await tx.saleLine.delete({ where: { id: line.id } });
    return { lineRemoved: left === 0 };
  });
}

/** Override a sold unit's line sale price in place (#258): the actual amount this set sold for, which
 * can differ from the offer's asking price (e.g. a discount given to the buyer). The override lives
 * only on this sale line — the originating offer's own asking price is never touched. Gross, net, and
 * any total-anchored buyer handling (#205) recompute from the line prices on the next read, so the
 * math stays consistent. */
export async function updateSaleLinePrice(
  ownerId: string,
  lineId: string,
  price: string
): Promise<void> {
  const line = await prisma.saleLine.findUnique({
    where: { id: lineId },
    select: { freeExtra: true, sale: { select: { collection: { select: { ownerId: true } } } } },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new Error("Sale line not found or access denied.");
  }
  // A free extra (#2408) is given away: its price is 0 by what it is, and a price makes it a sale.
  if (line.freeExtra) {
    throw new SaleActionBlockedError(
      "free-extra",
      "A free extra has no price. Remove it and add the copy as a sold set instead."
    );
  }
  await prisma.saleLine.update({ where: { id: lineId }, data: { price } });
}

// ── Which set left (#697) ───────────────────────────────────────────────────
//
// **Which set went is not a fact about the order.** An offer listed at quantity 3 has three sets,
// and a buyer who takes one has said *one of these*, not *this one*: the sets of one offer are the
// same thing at the same price, which is why they are one listing. So the copy that leaves is the
// seller's own fulfilment choice, made at the packing table — and it can change after the fact, when
// a copy turns out to have a thin.
//
// Before this, `removeSaleLine` + `addSaleLines` was the only way to change it, and that path throws
// away the line's price and its per-copy `packed` marks on the way. Both survive here: the price is
// what the buyer paid, and swapping which copy goes does not change it.

/** One of a line's swap candidates, and which of them the line names now. */
export interface SaleLineSetChoice {
  lineId: string;
  /** The offer the line sold through — the whole choice is inside it. */
  offerId: string;
  /** What to call that offer: the stored listing title, else the label derived from its sets
   * (`offerDisplayLabel`, #1024). One string, because the picker names the offer in a sentence
   * above the sets rather than in a row of its own. It read the derived label alone until #1024, so
   * a collector who had titled the listing was asked to pick a set inside an offer named by its
   * contents — a name that appears nowhere else he had seen it. */
  offerLabel: string;
  /** The set the line names today, always present among `sets` so confirming it is one click. */
  currentSetId: string;
  /** True while nobody has chosen (#697) — what the picker's own wording turns on. */
  setChoicePending: boolean;
  /** The offer's sets that are still free to take, this line's own included, in the offer's explicit
   *  order (#306). Never empty: the current set is always among them. */
  sets: SaleSetOption[];
  /** Every copy across those sets, enriched as the Copies list draws them — **with their scans**.
   *  Choosing between interchangeable sets is choosing between physical pieces, and the difference
   *  between two copies of one stamp is a thin, a corner, a cancel: things one can only see. A list
   *  of catalogue labels would name three identical-looking rows and leave the actual comparison to
   *  a second screen. Loaded here rather than through a second endpoint because the picker's whole
   *  subject is one offer, which is a handful of copies. */
  copies: ItemListItem[];
}

/**
 * The sets this line could have gone out as (#697) — every set of its **own offer** whose copies are
 * still free, plus the one it already names.
 *
 * Deliberately `SaleSetOption`'s shape, the one {@link listSellableOffers} serves the sale-creation
 * flow: the collector is choosing from the same list in the same words, and a second vocabulary for
 * one question is how two screens come to disagree about what a set is called.
 *
 * The offer's own **state** is not asked about, unlike the sellable picker's: an offer every set of
 * which has sold is `sold` (ADR-0013 §4) and is exactly the offer a quantity sale is being
 * re-allocated inside. What decides a set here is whether its copies have left, not whether the
 * listing is still up.
 *
 * Null when the line does not exist or is not the caller's; the caller's 404.
 */
export async function listSaleLineSetOptions(
  ownerId: string,
  lineId: string,
  // The copy rows are the collector's own — copy numbers, shelves, cost basis — and the buyer's page
  // (#699) offers the same sets without them, so it says so here rather than fetching them to throw
  // away. The default is the collector's picker, which is what this read exists for.
  options: { withCopies?: boolean } = {}
): Promise<SaleLineSetChoice | null> {
  const line = await prisma.saleLine.findUnique({
    where: { id: lineId },
    select: {
      offerId: true,
      offerSetId: true,
      setChoicePending: true,
      sale: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      offer: {
        select: {
          id: true,
          // The stored listing title (#1024) — one scalar on a row this read already loads.
          name: true,
          sets: {
            orderBy: OFFER_SETS_ORDER_BY,
            select: {
              id: true,
              title: true,
              items: {
                select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } },
              },
            },
          },
        },
      },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) return null;
  // A line whose offer was deleted has no choice to offer: the sets it could swap among went with
  // it, and the copies it holds are all the record still knows about. Nor has a set of copies on no
  // offer (#2021): it is the copies the collector picked, and there is nothing beside it.
  if (!line.offerId || !line.offer || !line.offerSetId) return null;
  const currentSetId = line.offerSetId;

  const allItemIds = line.offer.sets.flatMap((s) => s.items.map((li) => li.itemId));
  // Every copy of this offer that has already left, and on which line — so this line's own copies
  // are not read as an obstacle to itself.
  const taken = await prisma.saleLineItem.findMany({
    where: { itemId: { in: [...new Set(allItemIds)] } },
    select: { itemId: true, saleLineId: true },
  });
  const takenElsewhere = new Set(
    taken.filter((r) => r.saleLineId !== lineId).map((r) => r.itemId)
  );

  const labeller = await makeOfferLabeller(line.sale.collectionId);
  const sets: SaleSetOption[] = [];
  for (const set of line.offer.sets) {
    // A set is atomic, so one copy gone elsewhere retires the whole set — the sellable picker's rule.
    if (set.items.length === 0) continue;
    if (set.id !== currentSetId && set.items.some((li) => takenElsewhere.has(li.itemId))) continue;
    const items = orderedSetItems(set.items);
    sets.push({
      offerSetId: set.id,
      label: labeller.set(set),
      itemIds: items.map((li) => li.itemId),
      itemLabels: items.map((li) => labeller.copy(li.item.stamp)),
    });
  }

  const copyIds = [...new Set(sets.flatMap((s) => s.itemIds))];
  const copies =
    options.withCopies !== false && copyIds.length
      ? (await listItemsPaginated(ownerId, line.sale.collectionId, {
          ids: copyIds,
          pageSize: copyIds.length,
        })).items
      : [];

  return {
    lineId,
    offerId: line.offerId,
    offerLabel: offerDisplayLabel(line.offer.name, line.offer.sets, labeller),
    currentSetId,
    setChoicePending: line.setChoicePending,
    sets,
    copies,
  };
}

/**
 * Say which set actually left on this line (#697).
 *
 * The line's copies are rewritten to the target set's **full current copy set** — whole-set
 * integrity is unchanged, a series still never breaks apart — and:
 *
 *   • the **price is untouched**. It is what the buyer paid, and swapping which copy goes does not
 *     change that. This is the whole reason the swap exists rather than a remove-and-re-add.
 *   • `packed` marks are **dropped with the copies they were about**: a different copy has not been
 *     packed, and a mark carried across would say it had.
 *   • `setChoicePending` is cleared — a person has now said which one.
 *
 * Choosing the set the line **already names** is *confirming* it: the flag clears and nothing else
 * moves, so a line whose copies are already in the parcel keeps its packing.
 *
 * **Who chose is recorded, in one column and one write.** `byBuyer` stamps `setChosenByBuyerAt` on
 * a pick that came through the sale's share link (#699); every other call clears it, because a
 * seller correcting the record afterwards has overridden the buyer's answer and the line is no
 * longer that answer. The same write does both, so the two can never come to disagree.
 *
 * The target must belong to the **same offer**. A set of another offer is a different listing that a
 * different buyer is looking at, and moving a line onto it would be recording a sale that did not
 * happen; a set holding a copy that left on another sale is refused for the plainer reason, with the
 * `sale_line_item.itemId` unique as the backstop.
 *
 * The offer's own `sold` state is deliberately not recomputed: a swap inside one offer leaves the
 * number of its sets that have sold exactly where it was.
 */
export async function swapSaleLineSet(
  ownerId: string,
  lineId: string,
  offerSetId: string,
  options: { byBuyer?: boolean } = {}
): Promise<void> {
  const setChosenByBuyerAt = options.byBuyer ? new Date() : null;
  const line = await prisma.saleLine.findUnique({
    where: { id: lineId },
    select: {
      offerId: true,
      offerSetId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new Error("Sale line not found or access denied.");
  }
  if (!line.offerId) {
    throw new SaleActionBlockedError(
      "no-offer",
      "This line's offer is gone, so there are no other sets to choose from."
    );
  }

  // Confirming the set the line already names: nothing about the copies changes, so nothing about
  // their packing does either.
  if (offerSetId === line.offerSetId) {
    await prisma.saleLine.update({
      where: { id: lineId },
      data: { setChoicePending: false, setChosenByBuyerAt },
    });
    return;
  }

  const target = await prisma.offerSet.findUnique({
    where: { id: offerSetId },
    select: { offerId: true, items: { select: { itemId: true } } },
  });
  if (!target || target.offerId !== line.offerId) {
    throw new SaleActionBlockedError(
      "bad-set",
      "That set belongs to a different offer — a sale line can only move among the sets of the listing it sold through."
    );
  }
  if (target.items.length === 0) {
    throw new SaleActionBlockedError("bad-set", "That set holds no copies.");
  }
  const itemIds = target.items.map((r) => r.itemId);
  const already = await soldItemIds(itemIds);
  if (already.size > 0) {
    throw new SaleActionBlockedError(
      "already-sold",
      "One or more copies of that set have already sold — choose a set that is still available."
    );
  }

  try {
    await prisma.$transaction(async (tx) => {
      // The old copies go, and their `packed` marks go with them: a different copy has not been
      // packed.
      await tx.saleLineItem.deleteMany({ where: { saleLineId: lineId } });
      await tx.saleLine.update({
        where: { id: lineId },
        data: {
          offerSetId,
          setChoicePending: false,
          setChosenByBuyerAt,
          items: { create: itemIds.map((itemId) => ({ itemId })) },
        },
      });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new SaleActionBlockedError(
        "already-sold",
        "One or more copies of that set have already sold — choose a set that is still available."
      );
    }
    throw e;
  }
}

/**
 * Take back which set left on these lines (#2776) — the line goes back to **Set not chosen**.
 *
 * The undo of a choice made by mistake, whoever made it: the buyer through the share link (#699) or
 * the seller through *Choose set* (#697). Both are cleared in one write — `setChoicePending` back on,
 * `setChosenByBuyerAt` off — so the line reappears on the buyer's page with no option marked and
 * the sale offers *Ask the buyer* again.
 *
 * **Nothing moves.** The line keeps naming the set it names today, which is exactly what the flag
 * has always meant: *picked, not chosen*. The price stands and so do the packed marks, because the
 * copies on the line are the same copies; the next choice is what moves them, as it always was.
 *
 * Only a line on an offer can be reset: a set of copies on no offer (#2021) and the free extras
 * (#2408) have no other set to be. All or nothing, and the ownership check covers every line before
 * anything is written. Returns how many lines were reset.
 */
export async function resetSaleLineSetChoices(ownerId: string, lineIds: string[]): Promise<number> {
  const ids = [...new Set(lineIds)];
  if (ids.length === 0) return 0;
  const lines = await prisma.saleLine.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      offerId: true,
      offerSetId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (lines.length !== ids.length || lines.some((l) => l.sale.collection.ownerId !== ownerId)) {
    throw new Error("Sale line not found or access denied.");
  }
  if (lines.some((l) => !l.offerId || !l.offerSetId)) {
    throw new SaleActionBlockedError(
      "no-offer",
      "Only a set sold through an offer has a choice to reset — copies on no offer have no other set to be."
    );
  }
  const result = await prisma.saleLine.updateMany({
    where: { id: { in: ids } },
    data: { setChoicePending: true, setChosenByBuyerAt: null },
  });
  return result.count;
}

/** Remove a sold set from a sale (ADR-0013). Its copies become available again (their sold state
 * is derived), and if the line's offer had been flipped to `sold` but is no longer fully sold, the
 * offer reverts to `active` — with its generated images queued again if the sweep had cleaned them
 * up (#2317). Returns how many such runs were queued, so the caller can nudge the worker. */
export async function removeSaleLine(ownerId: string, lineId: string): Promise<number> {
  const line = await prisma.saleLine.findUnique({
    where: { id: lineId },
    select: {
      offerId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new Error("Sale line not found or access denied.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.saleLine.delete({ where: { id: lineId } });
    if (line.offerId) await releaseOfferAfterRemoval(tx, line.offerId);
  });
  return line.offerId ? regenerateCleanedUpOfferPhotos(ownerId, [line.offerId]) : 0;
}

/**
 * Remove ticked sold sets from a sale in one action (#2315): each exactly as {@link removeSaleLine}
 * removes one — its copies available again, its offer back to active when no longer fully sold, a
 * live listing marked changed, cleaned-up generated images queued again (#2317) — and the sale's
 * amounts re-settle on read from the sets it has left. **All or nothing**: a set no longer on the
 * sale refuses the whole removal with {@link SaleLinesGoneError}, naming which. The sale is locked
 * first, so what is checked is what goes. `photoRuns` is how many image runs were queued, so the
 * caller can nudge the worker.
 */
export async function removeSaleLines(
  ownerId: string,
  saleId: string,
  lineIds: readonly string[]
): Promise<{ removed: number; photoRuns: number }> {
  const ids = [...new Set(lineIds)];
  const offerIds = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} FOR UPDATE`;
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { collection: { select: { ownerId: true } } },
    });
    if (!sale || sale.collection.ownerId !== ownerId) {
      throw new Error("Sale not found or access denied.");
    }
    const lines = await tx.saleLine.findMany({
      where: { id: { in: ids }, saleId },
      select: { id: true, offerId: true },
    });
    if (lines.length !== ids.length) {
      const found = new Set(lines.map((l) => l.id));
      throw new SaleLinesGoneError(ids.filter((id) => !found.has(id)));
    }
    await tx.saleLine.deleteMany({ where: { id: { in: ids } } });
    // Once per offer, after every set is gone: two sets of one offer settle it the same way.
    const offerIds = new Set(lines.flatMap((l) => (l.offerId ? [l.offerId] : [])));
    for (const offerId of offerIds) await releaseOfferAfterRemoval(tx, offerId);
    return [...offerIds];
  });
  return { removed: ids.length, photoRuns: await regenerateCleanedUpOfferPhotos(ownerId, offerIds) };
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
async function reopenSoldOffers(tx: DbTransaction, offerIds: readonly string[], now: Date): Promise<void> {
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

/** What removing a sold set does to its offer (ADR-0013): back to active if it had been flipped to
 * `sold` and is no longer fully sold, and a live listing marked changed. The images the sweep may
 * have cleaned up are queued again by the caller once this commits (#2317). */
async function releaseOfferAfterRemoval(tx: DbTransaction, offerId: string): Promise<void> {
  const offer = await tx.offer.findUnique({
    where: { id: offerId },
    select: { state: true },
  });
  if (offer && offer.state === "sold" && !(await isOfferFullySold(tx, offerId))) {
    await reopenSoldOffers(tx, [offerId], new Date());
  }
  // The set is back in what this offer sells, which is the same composition change in reverse
  // (#700/#542): a live listing now understates what is there.
  await markListingContentChanged(offerId, tx);
}

// ── List ──────────────────────────────────────────────────────────────────

export interface SaleListItem {
  id: string;
  /** The short per-collection sale number (#432) — what the quick-jump box takes after `s`. */
  saleNo: number;
  platformId: string;
  platformName: string;
  /** The buyer's name, or null when unknown/anonymous. */
  buyerName: string | null;
  /** External system's transaction / order number, or null. */
  externalRef: string | null;
  /** Link to the transaction on the marketplace (#292), or null. */
  transactionUrl: string | null;
  /** Fulfillment status (#191): ordered | paid | packed | sent | received — or `cancelled` (#2500). */
  status: string;
  /** Why the sale was cancelled (#2500), or null. */
  cancelReason: string | null;
  soldAt: Date;
  currency: string;
  /** Sold sets — on a cancelled sale (#2500), the sets it had sold, kept as its record. */
  lineCount: number;
  itemCount: number;
  /** How many of this sale's lines still name a set nobody has chosen (#697). A **flag shown on a
   *  list is shown on the thing's own screen too**, and it is read off the very column the detail's
   *  own per-line flag is, so the two can never disagree. Zero on every hand-recorded sale. */
  pendingSetChoiceCount: number;
  /** The collection base currency — `netProceeds` is expressed in it (#206). */
  baseCurrency: string;
  /** Sum of line sale prices (transaction currency) — on a cancelled sale (#2500), what the order it
   *  recorded was worth. */
  grossProceeds: string;
  /** Base-currency net (#206): (gross + buyer handling − commission) converted to base, minus my
   * shipping (already in base). For a single-currency collection this equals the old transaction-
   * currency net. Zero on a cancelled sale (#2500), which counts nowhere. */
  netProceeds: string;
  /** The *to review* marker (#1948): what the agent API recorded on this sale since the collector
   * last confirmed it, or null when nothing waits. The detail's {@link SaleDetail.apiReview} is read
   * off the same columns — a flag shown on a list is shown on the thing's own screen too. */
  apiReview: SaleApiReviewMark | null;
  /** The collector's note (#2379), or null — the row's note icon, its text the icon's hint. */
  note: string | null;
  /** The parcel's tracking number (#491), or null — the row's tracking chip (#3001). */
  trackingCode: string | null;
  /** The carrier in force's name, or null — named in the tracking chip's hint. */
  carrierName: string | null;
  /** The tracking link (#491), off the same carrier in force the sale's own screen reads
   *  ({@link parcelInForce}), or null when there is no number or no tracking address. */
  trackingUrl: string | null;
  createdAt: Date;
}

/** A carrier service as the sale's detail reads what its parcel is sent as (#1923). */
const SENT_AS_SERVICE_SELECT = {
  id: true,
  name: true,
  carrier: { select: { id: true, name: true, trackingUrlTemplate: true } },
} as const;

/** What {@link parcelInForce} reads off a sale. */
const PARCEL_IN_FORCE_SELECT = {
  // The sale's own carrier, and the carrier of the service it is sent as for the fallback default
  // (#491, #1909, #1923). Only the *link* is derived from either — it is a way of looking the
  // parcel up, not a fact the sale freezes, so a carrier that moves its tracking site is corrected
  // once and every sale it carried follows.
  carrier: { select: { id: true, name: true, trackingUrlTemplate: true } },
  sentAsServiceId: true,
  sentAs: { select: SENT_AS_SERVICE_SELECT },
  shippingOption: { select: { serviceId: true, service: { select: SENT_AS_SERVICE_SELECT } } },
} as const;

const SALE_LIST_SELECT = {
  id: true,
  saleNo: true,
  platformId: true,
  externalRef: true,
  transactionUrl: true,
  status: true,
  soldAt: true,
  currency: true,
  fxRateToBase: true,
  buyerHandling: true,
  buyerPaidTotal: true,
  buyerPaidCurrency: true,
  buyerPaidFxRateToBase: true,
  shippingCost: true,
  shippingCurrency: true,
  shippingFxRateToBase: true,
  commission: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewActions: true,
  note: true,
  createdAt: true,
  platform: { select: { name: true } },
  buyer: { select: { name: true } },
  lines: {
    select: { price: true, setChoicePending: true, _count: { select: { items: true } } },
  },
  supplyLines: SALE_SUPPLY_COST_SELECT,
  cancelReason: true,
  cancelledLines: { select: { price: true } },
  trackingCode: true,
  ...PARCEL_IN_FORCE_SELECT,
} as const;

function num(v: Prisma.Decimal | null): number {
  return v == null ? 0 : Number(v);
}

/** A money value as a fixed 2-dp string (or null), so every UI display and edit prefill is
 * consistently formatted (Prisma `Decimal` drops trailing zeros in `toString`). */
function money(v: Prisma.Decimal | null): string | null {
  return v == null ? null : Number(v).toFixed(2);
}

/** Convert a sale's shipping cost (entered in its own currency, #206) to the base currency. Identity
 * when the shipping currency is the base or unset; uses the frozen shipping rate otherwise. A null
 * rate on a foreign shipping currency means no rate is known — treated as 0 here and surfaced by the
 * sale's own "no FX rate" state, so an unconvertible cost never silently distorts a base figure. */
function shippingToBase(
  shippingCost: Prisma.Decimal | null,
  shippingCurrency: string | null,
  shippingFxRateToBase: Prisma.Decimal | null,
  baseCurrency: string
): number {
  if (shippingCost == null) return 0;
  if (shippingCurrency == null || shippingCurrency === baseCurrency) return Number(shippingCost);
  if (shippingFxRateToBase == null) return 0;
  return Number(shippingCost) * Number(shippingFxRateToBase);
}

/** My shipping (#1898): the postage in the base currency (`shippingToBase`) plus what the packing
 * supplies the parcel used cost (`saleSuppliesCostOf`). A sale with no supply lines — every sale
 * recorded before them — is its postage alone, which is the amount it always had. Units without a
 * cost (short of stock, or from a batch with no rate) add nothing, and `supplies` says how many. */
function myShipping(
  sale: {
    shippingCost: Prisma.Decimal | null;
    shippingCurrency: string | null;
    shippingFxRateToBase: Prisma.Decimal | null;
    supplyLines: readonly SaleSupplyCostRow[];
  },
  baseCurrency: string
): { postageBase: number; supplies: SuppliesCost; totalBase: number } {
  const postageBase = shippingToBase(
    sale.shippingCost,
    sale.shippingCurrency,
    sale.shippingFxRateToBase,
    baseCurrency
  );
  const supplies = saleSuppliesCostOf(sale.supplyLines, baseCurrency);
  return { postageBase, supplies, totalBase: postageBase + supplies.costBase };
}

/** The columns of a sale its line nets are resolved from. */
const SALE_AMOUNTS_SELECT = {
  currency: true,
  fxRateToBase: true,
  buyerHandling: true,
  buyerPaidTotal: true,
  buyerPaidCurrency: true,
  buyerPaidFxRateToBase: true,
  commission: true,
  shippingCost: true,
  shippingCurrency: true,
  shippingFxRateToBase: true,
  supplyLines: SALE_SUPPLY_COST_SELECT,
} as const;

interface SaleAmountsRow {
  currency: string;
  fxRateToBase: Prisma.Decimal | null;
  buyerHandling: Prisma.Decimal | null;
  buyerPaidTotal: Prisma.Decimal | null;
  buyerPaidCurrency: string | null;
  buyerPaidFxRateToBase: Prisma.Decimal | null;
  commission: Prisma.Decimal | null;
  shippingCost: Prisma.Decimal | null;
  shippingCurrency: string | null;
  shippingFxRateToBase: Prisma.Decimal | null;
  supplyLines: SaleSupplyCostRow[];
  lines: { id: string; price: Prisma.Decimal }[];
}

/**
 * A sale's line nets (ADR-0012 §6, `distributeSaleShared`), resolved once for every read that needs
 * them — the sale screen, the realized figures, purchase ROI and the copy page — so no two of them can
 * arrive at a different net for the same line.
 *
 * The shared amounts are distributed by line price, so a sale with nothing but zero-priced lines
 * cannot be allocated (#163): each line then stands at its own price until it can.
 */
function resolveSaleNets(sale: SaleAmountsRow, baseCurrency: string) {
  const gross = sale.lines.reduce((s, l) => s + Number(l.price), 0);
  // Resolve the buyer-side anchor first: total-anchored handling is derived from gross (#205).
  const buyer = resolveBuyerHandling(sale, gross, baseCurrency);
  const { handling, totalBelowGross } = buyer;
  // Shipping is my cost in my own currency, converted straight to base (#206): the postage plus the
  // packing supplies the parcel used (#1898).
  const shipping = myShipping(sale, baseCurrency);
  const shippingBase = shipping.totalBase;
  const shared = {
    buyerHandling: handling,
    shippingBase,
    // A total paid in another currency short of the gross at the frozen rates (#2888): the exchange
    // difference comes off the buyer side with the commission, so the net is what was paid.
    commission: num(sale.commission) + buyer.shortfall,
    fxRateToBase: sale.fxRateToBase == null ? null : Number(sale.fxRateToBase),
  };
  const lineInputs: SaleLineInput[] = sale.lines.map((l) => ({ id: l.id, price: Number(l.price) }));
  const nets = gross > 0 ? distributeSaleShared(shared, lineInputs) : [];
  const netById = new Map<string, SaleLineNet>(nets.map((n) => [n.id, n]));
  return {
    gross,
    handling,
    totalBelowGross,
    buyer,
    shippingBase,
    postageBase: shipping.postageBase,
    supplies: shipping.supplies,
    shared,
    netOf: (lineId: string): SaleLineNet | undefined => netById.get(lineId),
    netBaseOf: (line: { id: string; price: Prisma.Decimal }): number =>
      netById.get(line.id)?.netBase ?? Number(line.price),
    /** No base figure exists for this sale (#168) — see `saleRateMissing`. */
    rateMissing: saleRateMissing({ ...sale, baseCurrency }),
  };
}

/** A sold copy's cost-basis inputs, as every profit read loads them. */
const SALE_PROFIT_COPY_SELECT = {
  itemId: true,
  item: { select: { costBasis: true, lotId: true, lot: { select: { status: true, price: true } } } },
} as const;

interface SaleProfitCopyRow {
  itemId: string;
  item: {
    costBasis: Prisma.Decimal | null;
    lotId: string | null;
    lot: { status: string; price: Prisma.Decimal | null } | null;
  };
}

interface SaleProfitSaleInput {
  rateMissing: boolean;
  lines: { id: string; netBase: number; items: SaleProfitCopyRow[] }[];
}

function toProfitLines(
  sale: SaleProfitSaleInput,
  weightOf: (itemId: string) => number | null,
  estimateOf: (itemId: string) => number | null = () => null
): SaleProfitLine[] {
  return sale.lines.map((line) => ({
    id: line.id,
    netBase: line.netBase,
    copies: line.items.map((row) => ({
      id: row.itemId,
      costBasis: row.item.costBasis == null ? null : row.item.costBasis.toFixed(2),
      lotId: row.item.lotId,
      ...lotCostInputs(row.item.lot),
      catalogPrice: weightOf(row.itemId),
      estimate: estimateOf(row.itemId),
    })),
  }));
}

/** Profit on each of several sales (#168), with one catalogue-weight lookup across all of them —
 * and only for the copies on a partly countable unit, the one case that splits a net.
 *
 * `withEstimates` is the sale's own screen (#1814): a copy whose lot is still open is counted at its
 * estimated cost, read through `loadCostEstimates` — the purchase order's own figure. The profit and
 * loss screen and the Overview leave it off and keep such a copy pending. `countWithoutCost` is the
 * same screen's other exception (#1875): a copy with no cost recorded is counted at none and listed,
 * where the other two leave it out. */
async function profitOfSales(
  collectionId: string,
  sales: SaleProfitSaleInput[],
  {
    withEstimates = false,
    countWithoutCost = false,
  }: { withEstimates?: boolean; countWithoutCost?: boolean } = {}
): Promise<SaleProfit[]> {
  const estimates = withEstimates
    ? await loadCostEstimates(
        collectionId,
        sales.flatMap((sale) =>
          sale.lines.flatMap((line) =>
            line.items.map((row) => ({
              id: row.itemId,
              costBasis: row.item.costBasis == null ? null : row.item.costBasis.toFixed(2),
              lotId: row.item.lotId,
              ...lotCostInputs(row.item.lot),
            }))
          )
        )
      )
    : new Map<string, CostEstimate>();
  const estimateOf = (id: string) => estimates.get(id)?.amount ?? null;
  const needed = new Set(
    sales.flatMap((sale) =>
      sale.rateMissing
        ? []
        : copiesNeedingWeights(toProfitLines(sale, () => null, estimateOf), { countWithoutCost })
    )
  );
  const weights = await valuateItemsByIds(collectionId, [...needed]);
  return sales.map((sale) =>
    computeSaleProfit(
      toProfitLines(sale, (id) => weights.get(id)?.baseAmount ?? null, estimateOf),
      sale.rateMissing,
      { countWithoutCost }
    )
  );
}

/** A cancelled sale's row (#2500): its record of what it had sold, and no proceeds — it counts
 *  nowhere, so its amounts are not netted into a figure that would read as money made or lost. */
function toCancelledSaleListItem(
  row: Parameters<typeof toSaleListItem>[0],
  baseCurrency: string
): SaleListItem {
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    platformName: row.platform.name,
    buyerName: row.buyer?.name ?? null,
    externalRef: row.externalRef,
    transactionUrl: row.transactionUrl,
    status: row.status,
    cancelReason: row.cancelReason,
    soldAt: row.soldAt,
    currency: row.currency,
    lineCount: row.cancelledLines.length,
    itemCount: 0,
    pendingSetChoiceCount: 0,
    baseCurrency,
    grossProceeds: row.cancelledLines.reduce((s, l) => s + Number(l.price), 0).toFixed(2),
    netProceeds: "0.00",
    apiReview: readSaleApiReviewMark(row),
    note: row.note,
    ...saleListTracking(row),
    createdAt: row.createdAt,
  };
}

/** The list row's parcel fields (#3001): the number, and the link the sale's own screen draws. */
function saleListTracking(
  row: { trackingCode: string | null } & Parameters<typeof parcelInForce>[0]
): Pick<SaleListItem, "trackingCode" | "carrierName" | "trackingUrl"> {
  const { carrier } = parcelInForce(row);
  return {
    trackingCode: row.trackingCode,
    carrierName: carrier?.name ?? null,
    trackingUrl: buildTrackingUrl(carrier?.trackingUrlTemplate, row.trackingCode),
  };
}

function toSaleListItem(
  row: {
    id: string;
    saleNo: number;
    platformId: string;
    externalRef: string | null;
    transactionUrl: string | null;
    status: string;
    soldAt: Date;
    currency: string;
    fxRateToBase: Prisma.Decimal | null;
    buyerHandling: Prisma.Decimal | null;
    buyerPaidTotal: Prisma.Decimal | null;
    buyerPaidCurrency: string | null;
    buyerPaidFxRateToBase: Prisma.Decimal | null;
    shippingCost: Prisma.Decimal | null;
    shippingCurrency: string | null;
    shippingFxRateToBase: Prisma.Decimal | null;
    commission: Prisma.Decimal | null;
    apiReviewAt: Date | null;
    apiReviewCreated: boolean;
    apiReviewActions: string[];
    note: string | null;
    createdAt: Date;
    platform: { name: string };
    buyer: { name: string } | null;
    lines: { price: Prisma.Decimal; setChoicePending: boolean; _count: { items: number } }[];
    supplyLines: SaleSupplyCostRow[];
    cancelReason: string | null;
    cancelledLines: { price: Prisma.Decimal }[];
    trackingCode: string | null;
  } & Parameters<typeof parcelInForce>[0],
  baseCurrency: string
): SaleListItem {
  if (isSaleCancelled(row.status)) return toCancelledSaleListItem(row, baseCurrency);
  const gross = row.lines.reduce((s, l) => s + Number(l.price), 0);
  const { handling, shortfall } = resolveBuyerHandling(row, gross, baseCurrency);
  // Buyer-side net (transaction ccy) → base, then my shipping (already base). Rate defaults to 1
  // (base == transaction, or the rare unknown-rate window the detail flags separately).
  const buyerNetTx = gross + handling - shortfall - num(row.commission);
  const rate = row.fxRateToBase == null ? 1 : Number(row.fxRateToBase);
  const netBase = buyerNetTx * rate - myShipping(row, baseCurrency).totalBase;
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    platformName: row.platform.name,
    buyerName: row.buyer?.name ?? null,
    externalRef: row.externalRef,
    transactionUrl: row.transactionUrl,
    status: row.status,
    cancelReason: null,
    soldAt: row.soldAt,
    currency: row.currency,
    lineCount: row.lines.length,
    itemCount: row.lines.reduce((s, l) => s + l._count.items, 0),
    pendingSetChoiceCount: row.lines.filter((l) => l.setChoicePending).length,
    baseCurrency,
    grossProceeds: gross.toFixed(2),
    netProceeds: netBase.toFixed(2),
    apiReview: readSaleApiReviewMark(row),
    note: row.note,
    ...saleListTracking(row),
    createdAt: row.createdAt,
  };
}

export interface SaleListFilters {
  platformId?: string;
  /** One buyer (#1708) — what a contact page's sales figures open the list on. */
  buyerId?: string;
  /** Fulfillment statuses (#191) to narrow to, for the list's status chips (#392). OR-matched;
   * empty or absent means every status. The chips became mutually exclusive again in #972
   * (reversing #475), but the filter stays a **set**: a link or a remembered value written while
   * they were multi-select still reads back whole, on #735's reasoning for the offers list. */
  statuses?: SaleRecordStatus[];
  /** Free-text search over buyer name, platform name, external reference, and the stamp name /
   * catalog numbers of the copies sold on the sale (#193). Case-insensitive substring match. */
  search?: string;
  /** The fields `search` matches (#2243) — absent is every field. Only the Sales list's own box sends
   * it; the agent API's `list_sales` keeps searching them all. */
  searchFields?: readonly SaleSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice.
   *  Absent is every one. */
  catalogScope?: readonly string[];
  /** Narrow to sales holding at least one line whose set nobody has chosen yet (#697). A **boolean
   * rather than a chip among the statuses**: it is not a place in the fulfilment lifecycle but a
   * decision outstanding *inside* a sale, and a sale can be waiting on it in any status. Absent is
   * every sale, chosen or not — this never narrows the default view. */
  setChoicePending?: boolean;
  /** Only sales carrying the *to review* marker (#1948) — written through the agent API and not yet
   * confirmed. A boolean on the `setChoicePending` reasoning: a sale can be waiting on it in any
   * status, so it combines with the status chips rather than being one of them. */
  toReview?: boolean;
  /** Sold on or after this day / on or before this day, both inclusive (#1949, the agent API's
   *  `list_sales`). Each is the start of its UTC day; the upper bound covers the whole of it. */
  soldFrom?: Date;
  soldTo?: Date;
  /** One sale by its short number (#432) — what `s12` means in the quick-jump box. */
  saleNo?: number;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedSalesResult {
  items: SaleListItem[];
  nextCursor: string | null;
}

/** The `where` fragment for the sales-list free-text search (#193): buyer name, platform name, the
 * external reference, or any sold copy's stamp name / catalog number. Case-insensitive substring.
 * `fields` narrows it to the branches ticked beside the box (#2243); absent is every one. */
function saleSearchWhere(
  search: string,
  fields: readonly SaleSearchField[] = SALE_SEARCH_FIELD_KEYS,
  catalogScope?: readonly string[],
  exact?: boolean
): Prisma.SaleWhereInput {
  const s = search.trim();
  const ticked = new Set(fields);
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const contains = searchTextFilter(s, exact);
  const stampMatch: Prisma.StampWhereInput[] = [
    ...(ticked.has("stampName") ? [{ name: contains }] : []),
    // In the ticked catalogues only (#2529).
    ...(ticked.has("catalogNumber")
      ? [{ catalogNumbers: { some: { number: contains, ...catalogVendorWhere(null, catalogScope) } } }]
      : []),
  ];
  return {
    OR: [
      ...(ticked.has("orderNumber") ? [{ externalRef: contains }] : []),
      ...(ticked.has("platform") ? [{ platform: { name: contains } }] : []),
      ...(ticked.has("buyer") ? [{ buyer: { name: contains } }] : []),
      ...(stampMatch.length
        ? [{ lines: { some: { items: { some: { item: { stamp: { OR: stampMatch } } } } } } }]
        : []),
    ],
  };
}

/** The Sales list's filters as a `where` — one place, so a read that names a set of sales the way the
 * list does (the Dashboard's status groups, #1809) is that list's set and cannot drift from it. */
function saleListWhere(collectionId: string, filters: SaleListFilters): Prisma.SaleWhereInput {
  return {
    collectionId,
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.buyerId ? { buyerId: filters.buyerId } : {}),
    ...(filters.statuses?.length ? { status: { in: filters.statuses } } : {}),
    ...(filters.search ? saleSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact)
      : {}),
    // One line is enough to put the sale on the list (#697): the collector is looking for parcels
    // that cannot be packed yet, and one undecided line stops the parcel.
    ...(filters.setChoicePending ? { lines: { some: { setChoicePending: true } } } : {}),
    // `apiReviewAt` is null exactly when there is no marker (#1948).
    ...(filters.toReview ? { apiReviewAt: { not: null } } : {}),
    ...(filters.soldFrom || filters.soldTo
      ? {
          soldAt: {
            ...(filters.soldFrom ? { gte: filters.soldFrom } : {}),
            ...(filters.soldTo ? { lt: new Date(filters.soldTo.getTime() + 24 * 60 * 60 * 1000) } : {}),
          },
        }
      : {}),
    ...(filters.saleNo !== undefined ? { saleNo: filters.saleNo } : {}),
  };
}

/** How many sales match the Sales list's filters — the agent API's `total` (#1949), counted over
 *  `saleListWhere` so it cannot disagree with the page it describes. */
export async function countSales(
  ownerId: string,
  collectionId: string,
  filters: SaleListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.sale.count({ where: saleListWhere(collectionId, filters) });
}

/**
 * Every sale still waiting on the collector — awaiting payment, to pack, to send — for the
 * Dashboard's Sales section (#1809; grouped by `dashboard-sales-rules.ts`) and the phone's sales to
 * do (#2007), which also reads what each sale's next step asks about: its parcel and its unpacked
 * copies, worked out as the sale screen works them out (`parcelInForce`, `shipmentGoingBy`).
 *
 * The set is the Sales list's own status filter (`saleListWhere`), so each group is exactly what its
 * link opens. Read whole rather than paged: these are the sales in flight, not the history, and a
 * group is sorted by how long each has sat in its status, which only the timeline knows.
 *
 * **When a sale entered its status** is the latest event *of that status* on its timeline (#191) —
 * every change appends one and a new sale starts with `ordered`'s — with the sale's creation as the
 * fallback for a timeline that has none.
 */
export async function listSalesAwaitingFulfilment(
  ownerId: string,
  collectionId: string
): Promise<SaleToDo[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.sale.findMany({
    where: saleListWhere(collectionId, { statuses: [...SALES_WAITING_STATUSES] }),
    select: {
      id: true,
      saleNo: true,
      status: true,
      currency: true,
      buyerHandling: true,
      buyerPaidTotal: true,
      buyerPaidCurrency: true,
      buyerPaidFxRateToBase: true,
      createdAt: true,
      platform: { select: { name: true } },
      buyer: { select: { name: true } },
      lines: { select: { price: true, items: { select: { packed: true, missingAt: true } } } },
      trackingCode: true,
      shippingOptionName: true,
      ...PARCEL_IN_FORCE_SELECT,
      // Only the waiting statuses' events: a sale in flight has a handful, and its own status's
      // latest is picked below — "the latest event of all" is ambiguous when two share an instant.
      statusEvents: {
        where: { status: { in: [...SALES_WAITING_STATUSES] } },
        select: { status: true, changedAt: true },
      },
    },
  });
  return rows.flatMap((row) => {
    if (!isSaleStatus(row.status)) return [];
    const gross = row.lines.reduce((s, l) => s + Number(l.price), 0);
    // What the buyer pays: the total where that is the anchor (#205), else the lines plus handling.
    const buyerTotal =
      row.buyerPaidTotal != null ? Number(row.buyerPaidTotal) : gross + num(row.buyerHandling);
    const entered = row.statusEvents
      .filter((e) => e.status === row.status)
      .reduce<Date | null>((max, e) => (max && max > e.changedAt ? max : e.changedAt), null);
    const parcel = parcelInForce(row);
    return [
      {
        id: row.id,
        saleNo: row.saleNo,
        status: row.status,
        buyerName: row.buyer?.name ?? null,
        platformName: row.platform.name,
        buyerTotal: buyerTotal.toFixed(2),
        // A total paid in another currency (#2888) is shown as it was paid.
        currency: row.buyerPaidTotal != null ? buyerPaidCurrencyOf(row) : row.currency,
        since: entered ?? row.createdAt,
        trackingCode: row.trackingCode,
        carrierId: parcel.carrier?.id ?? null,
        goingBy: shipmentGoingBy({
          sentAsDiffers: parcel.sentAsDiffers,
          sentAsServiceName: parcel.sentAs?.name ?? null,
          shippingOptionName: row.shippingOptionName,
        }),
        // A copy found missing is not one left to pack (#3162).
        unpackedItemCount: packingCounts(
          row.lines.flatMap((l) => l.items).map((i) => ({ packed: i.packed, missing: i.missingAt !== null }))
        ).unpacked,
      },
    ];
  });
}

/** Paginated sales list for the Sales screen (ADR-0013). Newest sale first; filters by platform.
 * Offset-paginated to feed the shared infinite scroll. */
export async function listSalesPaginated(
  ownerId: string,
  collectionId: string,
  filters: SaleListFilters = {}
): Promise<PaginatedSalesResult> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const rows = await prisma.sale.findMany({
    where: saleListWhere(collectionId, filters),
    orderBy: [{ soldAt: "desc" }, { createdAt: "desc" }],
    take: pageSize + 1,
    skip: offset,
    select: SALE_LIST_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: page.map((row) => toSaleListItem(row, baseCurrency)),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/** Distinct platforms that currently have at least one sale, for the list-screen filter. Carries
 * each platform's locked currency (#196) as the offers list's own platform read does: the Record a
 * Sale dialog seeds its platform from the active filter (#464), and a pre-filled platform whose
 * currency is unknown falls back to an editable picker defaulting to the base currency. */
export async function listSalePlatforms(
  ownerId: string,
  collectionId: string
): Promise<{ id: string; name: string; platformCurrency: string | null }[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.sale.findMany({
    where: { collectionId },
    select: { platform: { select: { id: true, name: true, platformCurrency: true } } },
    distinct: ["platformId"],
    orderBy: { platform: { name: "asc" } },
  });
  return rows.map((r) => r.platform);
}

// ── Detail ──────────────────────────────────────────────────────────────────

export interface SaleDetailLine {
  id: string;
  /** The offer set that sold, or null on a set of copies on no offer (#2021) — which names no offer
   *  either, so it has no other set to choose and its label is derived from its copies. */
  offerSetId: string | null;
  setLabel: string;
  offerId: string | null;
  /** The number (#416) of {@link offerId}, or null with it — what the packing list divided by set
   *  names the set's offer by (#2187). */
  offerNo: number | null;
  /** The platform {@link offerId} is listed on, where that is not the sale's own (#2343) — a set
   *  from another platform's offer, which the line marks *from Colnect #2961*. Null on the sale's
   *  platform and on a set that names no offer. */
  fromPlatformName: string | null;
  /** What the line is called (#2189): its offer's number and title, with the set's catalogue numbers
   *  as a second line — or the set's own label on a set that names no offer. */
  name: SaleLineName;
  price: string;
  /** The line sale price converted to the base currency at the frozen rate (#208), or null when the
   * sale is already in base or no rate is known. */
  priceBase: string | null;
  /** How many physical copies left on this line (its copies load lazily on the detail screen). */
  copyCount: number;
  /** The sale's free extras (#2408): copies given away on no offer at price 0, all on this one line
   *  (#2420, named *Free extras*), whose price is not edited. */
  freeExtra: boolean;
  /** The line names a set nobody has chosen yet (#697) — an automatic pick took one of the offer's
   *  interchangeable sets, and *Choose set* is what settles it. */
  setChoicePending: boolean;
  /** When the **buyer** chose this set through the sale's share link (#699), else null. The seller
   *  reads it to know the pick is not their own — and it is cleared the moment they override it. */
  setChosenByBuyerAt: string | null;
  itemLabels: string[];
  /** This line's resolved net proceeds in the transaction currency (allocation engine). */
  netTx: string;
  /** …and converted to the base currency at the frozen FX rate. */
  netBase: string;
  /** The unit's profit (#168): its net against the cost of every copy in it, or no figure and why. */
  profit: UnitProfit;
  /** The copies {@link profit} counts at no cost because none is recorded (#1875), named so the
   * screen can lead to each one, where its cost is set. */
  copiesWithoutCost: SaleCopyRef[];
}

/** A sold copy as a short link: its id and the label the sale screen names it by. */
export interface SaleCopyRef {
  itemId: string;
  label: string;
}

/** What the sale screen knows about its buyer link (#699) without asking `sale-share.ts` for it.
 *  The address included (#681): the link is a fact about this sale, and the screen that says one is
 *  out there is the screen that should be able to say **which**. */
export interface SaleShareState {
  address: ShareAddress;
  expiresAt: string | null;
  createdAt: string;
  /** When the buyer last opened it, or null. The only sign the question reached anybody. */
  lastUsedAt: string | null;
  /** The language the page opens in (#2759), or null for a link made before the choice. */
  language: string | null;
  /** When the seller locked the buyer's choice (#2802), or null while it is open. Also set when the
   *  buyer confirmed (#2910). */
  choiceLockedAt: string | null;
  /** When the buyer marked their choice as final (#2910), or null. */
  choiceConfirmedAt: string | null;
}

/** One packing-supply line of a sale (#1898). */
export interface SaleSupplyLineData {
  id: string;
  supplyId: string;
  supplyName: string;
  /** Units the parcel used. */
  quantity: number;
  /** What the units that have a cost cost, base currency (2 dp). */
  costBase: string;
  /** Units not in stock when used — uncosted until a purchase covers them. */
  shortUnits: number;
  /** Units from a batch bought in a currency with no rate into the base. */
  unratedUnits: number;
}

/** A sale's packing supplies (#1898): its lines and their cost together. */
export interface SaleSuppliesData {
  lines: SaleSupplyLineData[];
  /** Σ the lines' {@link SaleSupplyLineData.costBase}, base currency (2 dp). */
  costBase: string;
  shortUnits: number;
  unratedUnits: number;
  /** Some units have no cost, so {@link costBase} — and *my shipping* with it — is low by theirs. */
  incomplete: boolean;
}

export interface SaleDetail {
  id: string;
  /** Short per-collection sale number (#432) — the collection's own name for this transaction, as
   * opposed to `externalRef`, which is the marketplace's. Printed on the packing list (#474). */
  saleNo: number;
  collectionId: string;
  platformId: string;
  platformName: string;
  buyerId: string | null;
  buyerName: string | null;
  /** The proposals whose accepted lots came into this sale (#2289), by number — usually none. */
  proposals: { proposalId: string; proposalNo: number }[];
  externalRef: string | null;
  /** Link to the transaction on the marketplace (#292), or null. Editable in place in any status. */
  transactionUrl: string | null;
  /** The rating the collector gave the buyer on the marketplace (#2788) — `positive`, `neutral` or
   *  `negative` — as the Assistant read it off the transaction page, or null when none is recorded. */
  buyerRating: string | null;
  /** When that rating was recorded, or null. */
  buyerRatedAt: Date | null;
  /** What **Rate buyer on Colnect** would fill into Colnect's rating form (#2792), or null where the
   *  button is not offered: not a Colnect sale, no transaction link to open, or nothing to propose
   *  (unpaid, cancelled, already rated — `proposeBuyerRating`). */
  buyerRatingDraft: BuyerRatingDraft | null;
  /** Where *Write on Colnect* in *Ask the buyer* goes (#2919), or null where it is not offered: not
   *  a Colnect sale, or no Colnect transaction to write about. `composeUrl` is null while the buyer's
   *  Colnect user id is not known (#2918) — the Assistant then follows the transaction page's link. */
  colnectMessage: ColnectMessageTarget | null;
  /** The collection's own wording of that message, by language (#2926); a language not here reads
   *  the built-in text (`buyer-invitation-rules.ts`). */
  buyerInvitationTemplates: BuyerInvitationTemplates;
  baseCurrency: string;
  soldAt: Date;
  currency: string;
  fxRateToBase: string | null;
  /** The effective buyer handling shown in the breakdown — the stored value when handling-anchored,
   * or the derived `total − gross` when total-anchored (#205). */
  buyerHandling: string | null;
  /** The stored buyer-paid total when it is the anchor, else null. When non-null, handling is
   * derived and read-only in the UI. */
  buyerPaidTotal: string | null;
  /** The currency {@link buyerPaidTotal} was paid in (#2888) — the sale's own unless the buyer paid
   * in another; null when no total is recorded. */
  buyerPaidCurrency: string | null;
  /** {@link buyerPaidTotal} in the base currency (#2888): exact when paid in the base, else at the
   * rate frozen for its currency. Null when no total is recorded or no rate is known. */
  buyerPaidBase: string | null;
  /** The total was paid in another currency than the sale's (#2888), so {@link buyerHandling} is
   * derived through two exchange rates — an approximation, and it may be negative (the exchange
   * difference), which the net absorbs. */
  buyerHandlingApprox: boolean;
  /** The total is in another currency and no rate to convert it is known: no handling is derived
   * and the sale has no base figure. */
  buyerPaidRateMissing: boolean;
  /** True when total-anchored and the total is below the offer prices — handling would be negative,
   * so it is clamped to 0 and this flags the error state. */
  totalBelowGross: boolean;
  /** The platform's shipping option the buyer chose (#468), or null for a one-off / none. */
  shippingOptionId: string | null;
  /** What the option was called at sale time — the snapshot, so a renamed or deleted option never
   * rewrites what this sale says. Null when no option was recorded. */
  shippingOptionName: string | null;
  /** The service the sale itself says its parcel was sent with (#1923), or null for *as the option*.
   * What the editors start from. */
  sentAsServiceId: string | null;
  /** The service in force — {@link sentAsServiceId}'s, else the one the option is linked to — with
   * its carrier's name, or null when neither says. */
  sentAs: { serviceId: string; serviceName: string; carrierName: string } | null;
  /** Whether {@link sentAs} is not the option's own service: the only case the screen names it, so a
   * parcel sent as the buyer chose stays quiet. */
  sentAsDiffers: boolean;
  /** My shipping cost as originally entered, in `shippingCurrency` (#206). */
  shippingCost: string | null;
  /** Currency the shipping cost was paid in; defaults to the sale currency for new entries. Null
   * when no shipping is recorded. */
  shippingCurrency: string | null;
  /** The shipping cost converted to the base currency (#206), or null when none is recorded. */
  shippingBase: string | null;
  /** True when shipping is in a foreign currency but no FX rate to base is known — the cost can't
   * be converted, so it is excluded from the base net until a rate exists. */
  shippingRateMissing: boolean;
  /** The packing supplies the parcel used (#1898), each costed from stock FIFO. Empty on a sale
   * recorded before them, whose {@link shippingCost} is then the whole of its shipping. */
  supplies: SaleSuppliesData;
  /** My shipping in the base currency (#1898): the postage ({@link shippingBase}, nothing when it
   * has no rate) plus {@link supplies}' cost. What the net subtracts. */
  myShippingBase: string;
  /** The shipment's tracking number (#491), or null. Editable in place in any status. */
  trackingCode: string | null;
  /** The carrier in force for this parcel: the one the sale recorded, else the **default** — the
   * carrier of the service it is sent as (#1909, #1923). Null when neither says. The
   * distinction is deliberate — the buyer picks a service, the courier is chosen at the counter — but
   * everything downstream wants the effective answer, so the fallback is resolved here rather than
   * in three screens. */
  carrierId: string | null;
  /** {@link carrierId}'s name — what the tracking chip is attributed to. */
  carrierName: string | null;
  /** The tracking number's own link, built from the carrier's template (#491). Null when there is
   * nothing to link to — no number yet, or no carrier with a tracking page. The number is still
   * shown; only the link is missing. */
  trackingUrl: string | null;
  commission: string | null;
  grossProceeds: string;
  /** Base-currency net (#206): buyer-side proceeds converted to base, minus shipping (base). */
  netProceeds: string;
  /** Profit and loss over the sold copies (#168): the counted copies' proceeds and cost, and the
   * copies left out, by why. A copy whose lot is still open is counted at its estimated cost
   * (#1814), and `estimatedCount` says how many were, marking the figure as an estimate. The
   * Overview's realized figure is these added up **without** the estimates. A copy with no cost
   * recorded is counted at none (#1875) and named in {@link copiesWithoutCost}, marking the figure
   * as incomplete; there it is left out. */
  profit: EstimatedProfitFigures;
  /** Every copy of the sale that {@link profit} counts at no cost (#1875), in line order. */
  copiesWithoutCost: SaleCopyRef[];
  /** Fulfillment status (#191): ordered | paid | packed | sent | received — or `cancelled` (#2500). */
  status: string;
  /** Why the sale was cancelled (#2500), or null — not cancelled, or cancelled without a reason. */
  cancelReason: string | null;
  /** When the sale was cancelled (#2500), or null. */
  cancelledAt: Date | null;
  /** What a cancelled sale had sold (#2500), in the sale's order — empty on any other sale, whose
   *  sold sets are {@link lines}. */
  cancelledLines: SaleCancelledLineData[];
  /** The offers on this sale that it closed — left `sold` (#2500). What the cancel dialog asks about,
   *  offer by offer; an offer the sale did not close still has sets of its own to sell. */
  closedOfferIds: string[];
  /** True when the sale has at least one copy and every copy is packed (#192) — drives the
   * "mark sale packed?" hint. Never auto-advances the status. */
  allItemsPacked: boolean;
  /** How many of the sale's copies are **not** packed (#973) — the other direction of the same
   * fact as {@link allItemsPacked}, and the number the "some copies are not packed" question puts
   * in front of the collector when the sale is moved to `packed` or past it. A count rather than a
   * boolean because the count is what makes that question answerable: *three of eleven* and *ten of
   * eleven* are the same flag and very different decisions. Zero on a sale with no copies at all,
   * which is why it cannot simply be read as `!allItemsPacked`. */
  unpackedItemCount: number;
  /** How many of the sale's copies were found **missing** at the packing table (#3162) — counted
   * neither as packed nor as to pack. */
  missingItemCount: number;
  lines: SaleDetailLine[];
  /** The buyer's link for choosing their own copy (#699), or null when the sale has none. Here
   *  rather than behind a second fetch, so the header can say a question is out there — and whether
   *  it has been opened — without the seller opening a dialog to find out. */
  share: SaleShareState | null;
  /** The language a new buyer link opens in unless the seller picks another (#2759): the buyer
   *  contact's, else the platform's listing language, else the collection's. Null when none is set. */
  shareLanguageDefault: string | null;
  /** How many hours a new buyer link runs by default (#2893): the sale's platform's setting, or null
   *  for none. The dialog prefills *Expires* from it, rounded up to a full hour. */
  shareExpiryHoursDefault: number | null;
  /** The *to review* marker (#1948), off the columns the list's chip reads, or null when nothing
   * waits. Cleared only by {@link confirmSaleReview}. */
  apiReview: SaleApiReviewMark | null;
  /** The collector's own note (#2379), or null. Private: the packing list, the share link and the
   *  buyer message read this record or the sale and never draw it. */
  note: string | null;
  createdAt: Date;
}

/** One sold set of a cancelled sale (#2500), as it was named when the sale was cancelled. */
export interface SaleCancelledLineData {
  id: string;
  /** The offer it came through, for a link — null on a set on no offer, or once the offer is gone. */
  offerId: string | null;
  offerNo: number | null;
  title: string;
  numbers: string | null;
  /** In the sale's currency. */
  price: string;
  freeExtra: boolean;
  /** What the cancel did to its offer: `active`, `withdrawn`, or null where it did nothing to one. */
  offerOutcome: string | null;
}

interface ServiceInForce {
  id: string;
  name: string;
  carrier: { id: string; name: string; trackingUrlTemplate: string | null };
}

/**
 * The parcel's service and carrier in force (#1923): the service the sale itself says it went by,
 * else its option's; the carrier the sale recorded, else that service's — the **default** (#491,
 * #1909). One reading for the sale screen and the phone (#2007).
 */
function parcelInForce(sale: {
  carrier: ServiceInForce["carrier"] | null;
  sentAsServiceId: string | null;
  sentAs: ServiceInForce | null;
  shippingOption: { serviceId: string | null; service: ServiceInForce | null } | null;
}) {
  const sentAs = sale.sentAs ?? sale.shippingOption?.service ?? null;
  return {
    sentAs,
    carrier: sale.carrier ?? sentAs?.carrier ?? null,
    sentAsDiffers:
      sale.sentAsServiceId != null && sale.sentAsServiceId !== sale.shippingOption?.serviceId,
  };
}

/** Full sale read model for the detail view (ADR-0013). Runs the pure allocation engine
 * (`distributeSaleShared`, #163) to resolve each line's net proceeds. */
export async function getSaleDetail(ownerId: string, saleId: string): Promise<SaleDetail | null> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      saleNo: true,
      collectionId: true,
      platformId: true,
      buyerId: true,
      externalRef: true,
      transactionUrl: true,
      buyerRating: true,
      buyerRatedAt: true,
      note: true,
      soldAt: true,
      currency: true,
      fxRateToBase: true,
      buyerHandling: true,
      buyerPaidTotal: true,
      buyerPaidCurrency: true,
      buyerPaidFxRateToBase: true,
      shippingOptionId: true,
      shippingOptionName: true,
      shippingCost: true,
      shippingCurrency: true,
      shippingFxRateToBase: true,
      // The parcel's packing supplies (#1898), in the order they were written.
      supplyLines: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          ...SALE_SUPPLY_COST_SELECT.select,
          supplyId: true,
          supply: { select: { name: true } },
        },
      },
      trackingCode: true,
      ...PARCEL_IN_FORCE_SELECT,
      commission: true,
      status: true,
      cancelReason: true,
      cancelledAt: true,
      cancelledLines: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          offerId: true,
          offerNo: true,
          title: true,
          numbers: true,
          price: true,
          freeExtra: true,
          offerOutcome: true,
        },
      },
      apiReviewAt: true,
      apiReviewCreated: true,
      apiReviewActions: true,
      createdAt: true,
      proposals: { orderBy: { proposalNo: "asc" }, select: { id: true, proposalNo: true } },
      collection: {
        select: {
          ownerId: true,
          baseCurrency: true,
          defaultLanguage: true,
          buyerInvitationTemplates: { select: { language: true, text: true } },
        },
      },
      platform: { select: { name: true, titleLanguage: true, platformModule: true, buyerLinkExpiryHours: true } },
      buyer: { select: { name: true, language: true, colnectUserId: true } },
      // The buyer's link (#699). Metadata only — the address is sealed, and `readShareAddress` says
      // why it cannot be opened where it cannot.
      shareToken: {
        select: {
          tokenSealed: true,
          expiresAt: true,
          createdAt: true,
          lastUsedAt: true,
          language: true,
          choiceLockedAt: true,
          choiceConfirmedAt: true,
        },
      },
      // In the order the lots were added to the sale (#2924). Without an order PostgreSQL hands the
      // rows back as they lie on disk, and every write to a line — choosing its set, confirming it,
      // resetting the choice — leaves a new row version that usually lies last, so the lot jumped to
      // the end of the list. A cuid is time-ordered, so `id` is the order they were added in.
      lines: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          offerSetId: true,
          offerId: true,
          offer: {
            select: {
              offerNo: true,
              state: true,
              platformId: true,
              platform: { select: { name: true } },
              // The title as it reads now (#2189), and the sets it is derived from when there is
              // none — which also say which of them a line is.
              name: true,
              sets: {
                orderBy: OFFER_SETS_ORDER_BY,
                select: {
                  id: true,
                  title: true,
                  items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
                },
              },
            },
          },
          price: true,
          freeExtra: true,
          setChoicePending: true,
          setChosenByBuyerAt: true,
          offerSet: {
            select: {
              title: true,
              items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
            },
          },
          items: {
            select: {
              packed: true,
              missingAt: true,
              itemId: true,
              item: { select: { ...STAMP_LABEL_SELECT, ...SALE_PROFIT_COPY_SELECT.item.select } },
            },
          },
        },
      },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) return null;

  const baseCurrency = sale.collection.baseCurrency;
  const resolved = resolveSaleNets(sale, baseCurrency);
  const { gross, shippingBase, shared, totalBelowGross } = resolved;
  const effHandling = resolved.handling;
  const shippingRateMissing =
    sale.shippingCost != null &&
    sale.shippingCurrency != null &&
    sale.shippingCurrency !== baseCurrency &&
    sale.shippingFxRateToBase == null;

  const [profit] = await profitOfSales(
    sale.collectionId,
    [
      {
        rateMissing: resolved.rateMissing,
        lines: sale.lines.map((l) => ({ id: l.id, netBase: resolved.netBaseOf(l), items: l.items })),
      },
    ],
    { withEstimates: true, countWithoutCost: true }
  );
  const { units, ...profitFigures } = profit;
  const unitById = new Map(units.map((u) => [u.lineId, u]));

  const labeller = await makeOfferLabeller(sale.collectionId);
  const copyLabelById = new Map(
    sale.lines.flatMap((l) => l.items.map((li) => [li.itemId, labeller.copy(li.item.stamp)] as const))
  );
  const refsOf = (ids: readonly string[]): SaleCopyRef[] =>
    ids.map((itemId) => ({ itemId, label: copyLabelById.get(itemId) ?? "" }));
  // How many of each offer's sets this sale took: a line says which set it is only when not all.
  const soldHereByOffer = new Map<string, number>();
  for (const l of sale.lines) {
    if (l.offerId) soldHereByOffer.set(l.offerId, (soldHereByOffer.get(l.offerId) ?? 0) + 1);
  }
  const lines: SaleDetailLine[] = sale.lines.map((l) => {
    const labelSet = l.offerSet ?? copiesAsLabelSet(l.items);
    const setLbl = labeller.set(labelSet);
    const net = resolved.netOf(l.id);
    const ordinal =
      l.offer && l.offerId && l.offerSetId
        ? offerSetOrdinal(
            l.offer.sets.map((s) => s.id),
            l.offerSetId,
            soldHereByOffer.get(l.offerId) ?? 0
          )
        : null;
    return {
      id: l.id,
      offerSetId: l.offerSetId,
      setLabel: setLbl,
      offerId: l.offerId,
      offerNo: l.offer?.offerNo ?? null,
      fromPlatformName:
        l.offer && l.offer.platformId !== sale.platformId ? l.offer.platform.name : null,
      name: saleLineName({
        setLabel: setLbl,
        setNumbers: labeller.set({ ...labelSet, title: null }),
        freeExtra: l.freeExtra,
        offer: l.offer && {
          offerNo: l.offer.offerNo,
          title: offerDisplayLabel(l.offer.name, l.offer.sets, labeller),
          set: ordinal && { ...ordinal, ownName: l.offerSet?.title?.trim() || null },
        },
      }),
      price: Number(l.price).toFixed(2),
      priceBase:
        sale.currency === baseCurrency || sale.fxRateToBase == null
          ? null
          : (Number(l.price) * Number(sale.fxRateToBase)).toFixed(2),
      copyCount: l.items.length,
      freeExtra: l.freeExtra,
      setChoicePending: l.setChoicePending,
      setChosenByBuyerAt: l.setChosenByBuyerAt?.toISOString() ?? null,
      itemLabels: l.items.map((li) => labeller.copy(li.item.stamp)),
      netTx: (net?.netTx ?? Number(l.price)).toFixed(2),
      netBase: (net?.netBase ?? Number(l.price)).toFixed(2),
      profit: unitById.get(l.id)!,
      copiesWithoutCost: refsOf(unitById.get(l.id)!.withoutCostIds),
    };
  });

  // Net is a base-currency figure (#206): buyer-side proceeds converted to base, minus my base
  // shipping. For a single-currency collection this equals the old transaction-currency net.
  const rate = sale.fxRateToBase == null ? 1 : Number(sale.fxRateToBase);
  const buyerNetTx = gross + shared.buyerHandling - shared.commission;
  const net = buyerNetTx * rate - shippingBase;

  // The service the parcel went by and its carrier (#491, #1909, #1923).
  const { sentAs, carrier, sentAsDiffers } = parcelInForce(sale);

  // "All packed" hint (#192): true only when every copy that can go in the parcel is packed. Never
  // changes the status — the detail view surfaces it as a prompt to advance to `packed`. A copy found
  // missing (#3162) is neither packed nor to pack.
  const allCopies = sale.lines.flatMap((l) => l.items);
  const packing = packingCounts(allCopies.map((i) => ({ packed: i.packed, missing: i.missingAt !== null })));
  const allItemsPacked = packing.allPacked;
  const unpackedItemCount = packing.unpacked;
  const missingItemCount = packing.missing;

  return {
    id: sale.id,
    saleNo: sale.saleNo,
    collectionId: sale.collectionId,
    platformId: sale.platformId,
    platformName: sale.platform.name,
    buyerId: sale.buyerId,
    buyerName: sale.buyer?.name ?? null,
    proposals: sale.proposals.map((p) => ({ proposalId: p.id, proposalNo: p.proposalNo })),
    externalRef: sale.externalRef,
    transactionUrl: sale.transactionUrl,
    buyerRating: sale.buyerRating,
    buyerRatedAt: sale.buyerRatedAt,
    buyerRatingDraft: saleBuyerRatingDraft({
      platformModule: sale.platform.platformModule,
      transactionUrl: sale.transactionUrl,
      status: sale.status,
      buyerRating: sale.buyerRating,
    }),
    colnectMessage: colnectMessageTarget({
      platformModule: sale.platform.platformModule,
      externalRef: sale.externalRef,
      transactionUrl: sale.transactionUrl,
      buyerColnectUserId: sale.buyer?.colnectUserId ?? null,
    }),
    buyerInvitationTemplates: Object.fromEntries(
      sale.collection.buyerInvitationTemplates.map((t) => [t.language, t.text])
    ),
    baseCurrency,
    soldAt: sale.soldAt,
    currency: sale.currency,
    fxRateToBase: sale.fxRateToBase == null ? null : String(sale.fxRateToBase),
    // Total-anchored: show the derived (clamped) handling; handling-anchored: the stored value.
    buyerHandling:
      sale.buyerPaidTotal == null
        ? money(sale.buyerHandling)
        : resolved.buyer.rateMissing
          ? null
          : (resolved.buyer.derived != null && buyerPaidInOtherCurrency(sale)
              ? resolved.buyer.derived
              : effHandling
            ).toFixed(2),
    buyerPaidTotal: money(sale.buyerPaidTotal),
    buyerPaidCurrency: sale.buyerPaidTotal == null ? null : buyerPaidCurrencyOf(sale),
    buyerPaidBase: (() => {
      const base = buyerPaidInBase(sale, baseCurrency);
      return base == null ? null : base.toFixed(2);
    })(),
    buyerHandlingApprox: buyerPaidInOtherCurrency(sale),
    buyerPaidRateMissing: resolved.buyer.rateMissing,
    totalBelowGross,
    shippingOptionId: sale.shippingOptionId,
    shippingOptionName: sale.shippingOptionName,
    sentAsServiceId: sale.sentAsServiceId,
    sentAs: sentAs && { serviceId: sentAs.id, serviceName: sentAs.name, carrierName: sentAs.carrier.name },
    sentAsDiffers,
    shippingCost: money(sale.shippingCost),
    shippingCurrency: sale.shippingCurrency,
    shippingBase: sale.shippingCost == null ? null : resolved.postageBase.toFixed(2),
    shippingRateMissing,
    supplies: {
      lines: sale.supplyLines.map((line) => {
        const cost = saleSupplyLineCostOf(line, baseCurrency);
        return {
          id: line.id,
          supplyId: line.supplyId,
          supplyName: line.supply.name,
          quantity: line.quantity,
          costBase: cost.costBase.toFixed(2),
          shortUnits: cost.shortUnits,
          unratedUnits: cost.unratedUnits,
        };
      }),
      costBase: resolved.supplies.costBase.toFixed(2),
      shortUnits: resolved.supplies.shortUnits,
      unratedUnits: resolved.supplies.unratedUnits,
      incomplete: suppliesCostIncomplete(resolved.supplies),
    },
    myShippingBase: shippingBase.toFixed(2),
    trackingCode: sale.trackingCode,
    carrierId: carrier?.id ?? null,
    carrierName: carrier?.name ?? null,
    trackingUrl: buildTrackingUrl(carrier?.trackingUrlTemplate, sale.trackingCode),
    commission: money(sale.commission),
    grossProceeds: gross.toFixed(2),
    // A cancelled sale counts nowhere (#2500): its header amounts are not netted into a figure.
    netProceeds: isSaleCancelled(sale.status) ? "0.00" : net.toFixed(2),
    profit: profitFigures,
    copiesWithoutCost: refsOf(profitFigures.withoutCostIds),
    status: sale.status,
    cancelReason: sale.cancelReason,
    cancelledAt: sale.cancelledAt,
    cancelledLines: sale.cancelledLines.map((l) => ({
      id: l.id,
      offerId: l.offerId,
      offerNo: l.offerNo,
      title: l.title,
      numbers: l.numbers,
      price: Number(l.price).toFixed(2),
      freeExtra: l.freeExtra,
      offerOutcome: l.offerOutcome,
    })),
    closedOfferIds: [
      ...new Set(
        sale.lines.flatMap((l) => (l.offerId && l.offer?.state === "sold" ? [l.offerId] : []))
      ),
    ],
    allItemsPacked: allItemsPacked,
    unpackedItemCount,
    missingItemCount,
    lines,
    share: sale.shareToken
      ? {
          address: readShareAddress(sale.shareToken.tokenSealed),
          expiresAt: sale.shareToken.expiresAt?.toISOString() ?? null,
          createdAt: sale.shareToken.createdAt.toISOString(),
          lastUsedAt: sale.shareToken.lastUsedAt?.toISOString() ?? null,
          language: sale.shareToken.language,
          choiceLockedAt: sale.shareToken.choiceLockedAt?.toISOString() ?? null,
          choiceConfirmedAt: sale.shareToken.choiceConfirmedAt?.toISOString() ?? null,
        }
      : null,
    // What a new link's language selector opens on (#2759): the buyer's, else the platform's listing
    // language, else the collection's — the order summary's own rule (#2604).
    shareLanguageDefault: buyerMaterialLanguage(
      sale.buyer?.language,
      sale.platform.titleLanguage,
      sale.collection.defaultLanguage
    ),
    shareExpiryHoursDefault: sale.platform.buyerLinkExpiryHours,
    apiReview: readSaleApiReviewMark(sale),
    note: sale.note,
    createdAt: sale.createdAt,
  };
}

// ── The *to review* marker (#1948) ──────────────────────────────────────────

/**
 * Record one agent API write on a sale: the *to review* marker is set, or added to if it already
 * stands (`nextSaleApiReview`). **Every API write to a sale calls this** — recording one, or adding a
 * line to one (#1949) — in the same transaction as the write itself, so a sale cannot be written
 * through the API and come out unmarked.
 *
 * It only ever sets. Nothing reachable from the agent API clears the marker — that is
 * {@link confirmSaleReview}, the collector's act, and `tests/unit/agent-api-operation-boundary.test.ts`
 * holds the operation modules away from it. The marker changes nothing else: a marked sale counts,
 * retires its copies and moves through its statuses like any other.
 */
export async function markSaleWrittenByApi(
  tx: DbTransaction,
  saleId: string,
  write: SaleApiReviewWrite,
  at: Date = new Date()
): Promise<void> {
  const current = await tx.sale.findUniqueOrThrow({
    where: { id: saleId },
    select: { apiReviewAt: true, apiReviewCreated: true, apiReviewActions: true },
  });
  await tx.sale.update({ where: { id: saleId }, data: nextSaleApiReview(current, write, at) });
}

/**
 * *Confirm*: the collector has reviewed what the agent API recorded on this sale, so the marker goes
 * (#1948) — from the sale's own screen or its row's ⋮ menu. A sale without a marker is simply
 * already confirmed, so it is not an error; the answer is whether a marker was actually cleared.
 * A **cancelled** sale is confirmed too (#2516) — its read-only screen offers *Confirm* while the
 * marker stands, as the agent's cancel leaves it — and nothing else on it changes.
 */
export async function confirmSaleReview(ownerId: string, saleId: string): Promise<boolean> {
  await assertSaleOwner(ownerId, saleId);
  const { count } = await prisma.sale.updateMany({
    where: { id: saleId, apiReviewAt: { not: null } },
    data: CONFIRMED_SALE_API_REVIEW,
  });
  return count > 0;
}

/** A sale waiting for review, as the Action items bell lists it (#1948). */
export interface SaleToReview {
  id: string;
  saleNo: number;
  platformName: string;
  buyerName: string | null;
  apiReview: SaleApiReviewMark;
}

/**
 * The sales carrying the *to review* marker, latest API write first, with how many there are — the
 * Action items bell's group (#1948). The set is the Sales list's own `toReview` filter
 * (`saleListWhere`), so the group's "see all" opens exactly the sales it counted.
 */
export async function salesToReview(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; sales: SaleToReview[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = saleListWhere(collectionId, { toReview: true });
  const [total, rows] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      orderBy: [{ apiReviewAt: "desc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        saleNo: true,
        apiReviewAt: true,
        apiReviewCreated: true,
        apiReviewActions: true,
        platform: { select: { name: true } },
        buyer: { select: { name: true } },
      },
    }),
  ]);
  return {
    total,
    sales: rows.flatMap((row) => {
      const apiReview = readSaleApiReviewMark(row);
      if (!apiReview) return [];
      return [
        {
          id: row.id,
          saleNo: row.saleNo,
          platformName: row.platform.name,
          buyerName: row.buyer?.name ?? null,
          apiReview,
        },
      ];
    }),
  };
}

/** A sale whose buyer confirmed the copy choice (#2910), as the Action items bell lists it. */
export interface SaleWithConfirmedChoice {
  id: string;
  saleNo: number;
  platformName: string;
  buyerName: string | null;
  confirmedAt: string;
}

/**
 * The sales whose buyer marked the copy choice as final (#2910) and that are not packed yet — the
 * seller's cue that the parcel can be packed without waiting for the link's expiry. Latest first,
 * with how many there are. A sale leaves the set once it is packed (or later, or cancelled) or once
 * the seller reopens the choice, which clears the confirmation.
 */
export async function salesWithConfirmedBuyerChoice(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; sales: SaleWithConfirmedChoice[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = {
    collectionId,
    status: { in: ["ordered", "paid"] },
    shareToken: { is: { choiceConfirmedAt: { not: null }, choiceLockedAt: { not: null } } },
  } satisfies Prisma.SaleWhereInput;
  const [total, rows] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      orderBy: [{ shareToken: { choiceConfirmedAt: "desc" } }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        saleNo: true,
        platform: { select: { name: true } },
        buyer: { select: { name: true } },
        shareToken: { select: { choiceConfirmedAt: true } },
      },
    }),
  ]);
  return {
    total,
    sales: rows.flatMap((row) =>
      row.shareToken?.choiceConfirmedAt
        ? [
            {
              id: row.id,
              saleNo: row.saleNo,
              platformName: row.platform.name,
              buyerName: row.buyer?.name ?? null,
              confirmedAt: row.shareToken.choiceConfirmedAt.toISOString(),
            },
          ]
        : []
    ),
  };
}

// ── Delete ──────────────────────────────────────────────────────────────────

/** Delete a sale (ADR-0013). Cascades its lines + line items, so the copies become available
 * again (their sold state is derived), and its packing-supply lines, which return to stock (#1898).
 * Offers the sale marked `sold` revert to `active`, and those whose generated images the sweep had
 * cleaned up have them queued again (#2317). Its own files (#2198) go with it: the cascade drops
 * their rows, and their bytes are deleted once the delete went through. Returns how many image runs
 * were queued, so the caller can nudge the worker. */
export async function deleteSale(ownerId: string, saleId: string): Promise<number> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collection: { select: { ownerId: true } },
      lines: { select: { offerId: true } },
      supplyLines: { select: { supplyId: true } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const offerIds = [...new Set(sale.lines.map((l) => l.offerId).filter((id): id is string => !!id))];
  const attachments = await saleAttachmentRefs({ saleId });

  await prisma.$transaction(async (tx) => {
    await tx.sale.delete({ where: { id: saleId } });
    // The packing supplies it used go back to stock — to the batches they came from — and cover
    // any other sale still short of them (#1898).
    await settleSupplies(
      tx,
      sale.supplyLines.map((l) => l.supplyId)
    );
    if (offerIds.length > 0) {
      await reopenSoldOffers(tx, offerIds, new Date());
      // As in `removeSaleLine`: every set the sale held is sellable again, so a listing still up is
      // out of step with it (#700/#542). After the reopen above, so an offer this call just took
      // back out of `sold` is stamped as well.
      await markListingContentChanged(offerIds, tx);
    }
  });
  await deleteConversationAttachmentBytes(attachments);
  return regenerateCleanedUpOfferPhotos(ownerId, offerIds);
}

// ── Cancel (#2500) ──────────────────────────────────────────────────────────

/** What {@link cancelSale} is asked: why, and what becomes of each offer the sale closed. */
export interface CancelSaleInput {
  /** Free text, shown on the cancelled sale; blank is none. */
  reason: string | null;
  /** Per offer the sale closed: back on sale or withdrawn. An offer not named goes back to active. */
  offerOutcomes: Readonly<Record<string, CancelOfferOutcome>>;
}

/** What {@link cancelSale} did, for the caller's toast and the worker nudge. */
export interface CancelSaleResult {
  /** Offers back on sale. */
  activeOfferIds: string[];
  /** Offers withdrawn. */
  withdrawnOfferIds: string[];
  /** Generated-image runs queued for the offers back on sale (#2317). */
  photoRuns: number;
}

/**
 * Cancel a sale the buyer never paid for (#2500, ADR-0082): it is **kept**, with the status
 * *Cancelled*, the reason and the moment — and it releases exactly what {@link deleteSale} releases.
 *
 * - Its sold sets are **deleted** as sale lines, which frees their copies (the no-double-sale
 *   `UNIQUE` on `sale_line_item.itemId`) and their sets; each is kept as a `SaleCancelledLine`, worded
 *   as the sale's screen named it, so the record still says what the buyer had bought.
 * - Its packing supplies go back to stock, to the batches they came from.
 * - Each offer the sale **closed** (left `sold`) goes back to active — reopened, marked out of step
 *   with its listing, its cleaned-up generated images queued again — or is withdrawn, as
 *   `offerOutcomes` says. An offer it did not close (it still had sets to sell) only gets its set
 *   back, and is marked out of step as well.
 * - The buyer's link (#699) is withdrawn: there is nothing left to choose.
 *
 * - The *to review* marker (#1948) goes (#2516): the collector has looked at the sale and decided its
 *   fate, which is the review. Written here and not in {@link cancelSaleIn}, so the agent's cancel
 *   ({@link cancelSaleThroughApi}) never reaches the clear and leaves its own mark instead.
 *
 * Only a sale not yet sent can be cancelled. The sale is locked and read again inside the
 * transaction, so what is cancelled is what was checked; a line added or moved since the screen was
 * read is cancelled with the rest, and named on the record as the sale's screen names it now.
 */
export async function cancelSale(
  ownerId: string,
  saleId: string,
  input: CancelSaleInput
): Promise<CancelSaleResult> {
  return cancelSaleIn(ownerId, null, saleId, input, (tx) =>
    tx.sale.update({ where: { id: saleId }, data: CONFIRMED_SALE_API_REVIEW })
  );
}

/**
 * {@link cancelSale} for the agent API (#2500): the same cancel, with the sale's *to review* marker
 * (#1948) set in the cancel's own transaction — the sale waits for the collector's *Confirm* like
 * every other sale the API writes. `collectionId` is the token's, and a sale outside it is not found.
 */
export async function cancelSaleThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: CancelSaleInput
): Promise<CancelSaleResult> {
  return cancelSaleIn(ownerId, collectionId, saleId, input, (tx, outcomes) =>
    markSaleWrittenByApi(tx, saleId, { kind: "changed", actions: [saleCancelledAction(outcomes)] })
  );
}

async function cancelSaleIn(
  ownerId: string,
  collectionId: string | null,
  saleId: string,
  input: CancelSaleInput,
  alsoInTransaction?: (
    tx: DbTransaction,
    outcomes: { active: number; withdrawn: number }
  ) => Promise<unknown>
): Promise<CancelSaleResult> {
  const head = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { status: true, collectionId: true, collection: { select: { ownerId: true } } },
  });
  if (
    !head ||
    head.collection.ownerId !== ownerId ||
    (collectionId !== null && head.collectionId !== collectionId)
  ) {
    throw new Error("Sale not found or access denied.");
  }
  assertSaleCancellable(head.status);
  // The lines as the sale's screen names them — the words the record keeps.
  const detail = await getSaleDetail(ownerId, saleId);
  if (!detail) throw new Error("Sale not found or access denied.");
  const reason = normalizeCancelReason(input.reason);

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} FOR UPDATE`;
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: saleId },
      select: {
        status: true,
        lines: { select: { id: true, offerId: true } },
        supplyLines: { select: { supplyId: true } },
      },
    });
    assertSaleCancellable(sale.status);
    const lineIds = new Set(sale.lines.map((l) => l.id));
    const named = detail.lines.filter((l) => lineIds.has(l.id));
    if (named.length !== lineIds.size) {
      throw new SaleActionBlockedError(
        "cannot-cancel",
        "This sale changed while it was being cancelled. Reload it and cancel again."
      );
    }
    const offerIds = [...new Set(sale.lines.map((l) => l.offerId).filter((id): id is string => !!id))];
    const closed = await tx.offer.findMany({
      where: { id: { in: offerIds }, state: "sold" },
      select: { id: true },
    });
    const outcomes = resolveCancelOutcomes(
      closed.map((o) => o.id),
      input.offerOutcomes
    );
    const activeOfferIds = [...outcomes].filter(([, o]) => o === "active").map(([id]) => id);
    const withdrawnOfferIds = [...outcomes].filter(([, o]) => o === "withdrawn").map(([id]) => id);

    if (named.length > 0) {
      await tx.saleCancelledLine.createMany({
        data: named.map((line, position) => ({
          saleId,
          offerId: line.offerId,
          offerNo: line.name.offerNo,
          title: line.name.title,
          numbers: line.name.numbers,
          price: line.price,
          freeExtra: line.freeExtra,
          offerOutcome: line.offerId ? (outcomes.get(line.offerId) ?? null) : null,
          position,
        })),
      });
    }
    // Deleting the lines cascades their copies (#192's packed marks with them): every copy is free.
    await tx.saleLine.deleteMany({ where: { saleId } });
    await tx.saleSupplyLine.deleteMany({ where: { saleId } });
    // The packing supplies it used go back to stock and cover any other sale short of them (#1898).
    await settleSupplies(
      tx,
      sale.supplyLines.map((l) => l.supplyId)
    );
    // The buyer's link goes with the order; its visits stay, under a link marked withdrawn (#2557).
    await recordShareLinkWithdrawn(tx, { kind: "sale", subjectId: saleId });
    await tx.saleShareToken.deleteMany({ where: { saleId } });
    const now = new Date();
    await tx.sale.update({
      where: { id: saleId },
      data: { status: SALE_CANCELLED, cancelReason: reason, cancelledAt: now },
    });
    await tx.saleStatusEvent.create({ data: { saleId, status: SALE_CANCELLED, changedAt: now } });

    // Open again, as on a delete — a lot sold before its post went up is withdrawn (#2560).
    await reopenSoldOffers(tx, activeOfferIds, now);
    if (withdrawnOfferIds.length > 0) {
      await tx.offer.updateMany({
        where: { id: { in: withdrawnOfferIds }, state: "sold" },
        data: { state: "withdrawn", stateChangedAt: now, closedAt: now, listingToCloseAt: null },
      });
    }
    // Every set the sale held is sellable again, so a listing still up is out of step with it
    // (#700/#542) — the offers back to active and those the sale had not closed. A withdrawn offer is
    // not listed, so the mark passes it by.
    await markListingContentChanged(offerIds, tx);
    if (alsoInTransaction) {
      await alsoInTransaction(tx, { active: activeOfferIds.length, withdrawn: withdrawnOfferIds.length });
    }
    return { activeOfferIds, withdrawnOfferIds };
  });
  const photoRuns = await regenerateCleanedUpOfferPhotos(ownerId, result.activeOfferIds);
  return { ...result, photoRuns };
}

/** A sale already sent, or already cancelled, is not cancelled (#2500). */
function assertSaleCancellable(status: string): void {
  if (isSaleCancelled(status)) {
    throw new SaleActionBlockedError("cannot-cancel", "This sale is already cancelled.");
  }
  if (!canCancelSale(status)) {
    throw new SaleActionBlockedError(
      "cannot-cancel",
      "Only a sale not yet sent can be cancelled. A parcel already sent is a return."
    );
  }
}

/** A cancelled sale takes no change to what it sold, its amounts or its status (#2500). */
function refuseCancelledSale(status: string): void {
  if (isSaleCancelled(status)) {
    throw new SaleActionBlockedError("sale-cancelled", "This sale is cancelled and cannot be changed.");
  }
}

/** How many of a buyer's sales were cancelled (#2500) — the warning a new sale to them shows. */
export async function countBuyerCancelledSales(
  ownerId: string,
  collectionId: string,
  buyerId: string
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.sale.count({ where: { collectionId, buyerId, status: SALE_CANCELLED } });
}

// ── Merge (#2041) ───────────────────────────────────────────────────────────

/** A sale as the merge dialog shows it: who and what, and the amounts it would bring. */
export interface SaleMergeCandidate extends SaleMergeSide {
  id: string;
  soldAt: string;
  /** Who bought it, for grouping the same buyer's sales first (#2565); null when nobody is named. */
  buyerId: string | null;
  buyerName: string | null;
  externalRef: string | null;
  /** Sold sets on it. */
  lineCount: number;
  /** Packing-supply lines on it. */
  supplyLineCount: number;
  /** Carries the agent API's *to review* marker (#1948). */
  toReview: boolean;
}

const SALE_MERGE_SELECT = {
  id: true,
  saleNo: true,
  collectionId: true,
  platformId: true,
  currency: true,
  status: true,
  soldAt: true,
  externalRef: true,
  buyerHandling: true,
  buyerPaidTotal: true,
  buyerPaidCurrency: true,
  buyerPaidFxRateToBase: true,
  commission: true,
  shippingCost: true,
  shippingCurrency: true,
  shippingFxRateToBase: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewActions: true,
  note: true,
  buyerId: true,
  buyer: { select: { name: true } },
  lines: { select: { price: true } },
  supplyLines: { select: { supplyId: true } },
  collection: { select: { ownerId: true } },
} as const;

type SaleMergeRow = Prisma.SaleGetPayload<{ select: typeof SALE_MERGE_SELECT }>;

function toSaleMergeCandidate(row: SaleMergeRow): SaleMergeCandidate {
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    currency: row.currency,
    status: row.status,
    soldAt: row.soldAt.toISOString().slice(0, 10),
    buyerId: row.buyerId,
    buyerName: row.buyer?.name ?? null,
    externalRef: row.externalRef,
    gross: row.lines.reduce((s, l) => s + Number(l.price), 0).toFixed(2),
    buyerHandling: money(row.buyerHandling),
    buyerPaidTotal: money(row.buyerPaidTotal),
    buyerPaidCurrency: row.buyerPaidTotal == null ? null : row.buyerPaidCurrency,
    // Written back as it is, never shown — like the shipping rate below.
    buyerPaidFxRateToBase:
      row.buyerPaidTotal == null || row.buyerPaidFxRateToBase == null ? null : row.buyerPaidFxRateToBase.toString(),
    commission: money(row.commission),
    shippingCost: money(row.shippingCost),
    shippingCurrency: row.shippingCost == null ? null : row.shippingCurrency,
    // The frozen rate at its full precision — it is written back as it is, never shown.
    shippingFxRateToBase: row.shippingFxRateToBase == null ? null : row.shippingFxRateToBase.toString(),
    lineCount: row.lines.length,
    supplyLineCount: row.supplyLines.length,
    toReview: row.apiReviewAt !== null,
  };
}

/**
 * The sales this one can be merged with (#2041), for the merge dialog: the collection's others on
 * the same platform, in the same currency, not yet sent — latest first. Empty when this sale has
 * been sent itself, since a sent sale is merged with nothing.
 */
export async function listSaleMergeCandidates(
  ownerId: string,
  saleId: string
): Promise<{ sale: SaleMergeCandidate; candidates: SaleMergeCandidate[] }> {
  const row = await prisma.sale.findUnique({ where: { id: saleId }, select: SALE_MERGE_SELECT });
  if (!row || row.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const sale = toSaleMergeCandidate(row);
  const rows = await prisma.sale.findMany({
    where: {
      collectionId: row.collectionId,
      platformId: row.platformId,
      currency: row.currency,
      id: { not: row.id },
      status: { in: [...UNSENT_SALE_STATUSES] },
    },
    orderBy: [{ soldAt: "desc" }, { saleNo: "desc" }],
    select: SALE_MERGE_SELECT,
  });
  const candidates = rows
    .map(toSaleMergeCandidate)
    .filter((candidate) => saleMergeRefusal(sale, candidate) === null);
  return { sale, candidates };
}

/** One sold set of a merge candidate, as its expanded row lists it (#2565). */
export interface SaleMergeCandidateLine {
  id: string;
  /** The offer it sold through; null on a set sold off no offer, or one whose offer is gone. */
  offerNo: number | null;
  /** Named as the sale's own screen names it (#2189): the offer's title, else the set's label. */
  title: string;
  /** In the sale's currency. */
  price: string;
}

/**
 * The sold sets of `saleId`, for the merge dialog's expanded row (#2565) — read only when a row is
 * opened, so listing the candidates stays light. Each is named by {@link saleLineName}, the rule the
 * sale's screen and packing list use, so a set reads the same in all three.
 */
export async function listSaleMergeCandidateLines(
  ownerId: string,
  saleId: string
): Promise<SaleMergeCandidateLine[]> {
  const SET_SELECT = {
    title: true,
    items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
  } as const;
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collectionId: true,
      collection: { select: { ownerId: true } },
      lines: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          offerId: true,
          offerSetId: true,
          price: true,
          freeExtra: true,
          offer: {
            select: {
              offerNo: true,
              name: true,
              sets: { orderBy: OFFER_SETS_ORDER_BY, select: { id: true, ...SET_SELECT } },
            },
          },
          offerSet: { select: SET_SELECT },
          items: { select: { itemId: true, item: { select: STAMP_LABEL_SELECT } } },
        },
      },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const labeller = await makeOfferLabeller(sale.collectionId);
  const soldHereByOffer = new Map<string, number>();
  for (const l of sale.lines) {
    if (l.offerId) soldHereByOffer.set(l.offerId, (soldHereByOffer.get(l.offerId) ?? 0) + 1);
  }
  return sale.lines.map((l) => {
    const labelSet = l.offerSet ?? copiesAsLabelSet(l.items);
    const setLabel = labeller.set(labelSet);
    const ordinal =
      l.offer && l.offerId && l.offerSetId
        ? offerSetOrdinal(
            l.offer.sets.map((s) => s.id),
            l.offerSetId,
            soldHereByOffer.get(l.offerId) ?? 0
          )
        : null;
    const name = saleLineName({
      setLabel,
      setNumbers: labeller.set({ ...labelSet, title: null }),
      freeExtra: l.freeExtra,
      offer: l.offer && {
        offerNo: l.offer.offerNo,
        title: offerDisplayLabel(l.offer.name, l.offer.sets, labeller),
        set: ordinal && { ...ordinal, ownName: l.offerSet?.title?.trim() || null },
      },
    });
    return { id: l.id, offerNo: name.offerNo, title: name.title, price: Number(l.price).toFixed(2) };
  });
}

/** What {@link mergeSales} is asked: which sale remains, which goes, and whose amount is taken. */
export interface SaleMergeInput {
  remainingSaleId: string;
  otherSaleId: string;
  choices: SaleMergeChoices;
}

/**
 * Merge one sale into another (#2041): **every sold set and every packing supply of the other sale
 * moves to the remaining one, and the other is deleted**. Its number is never given again — sale
 * numbers come from a counter, not from the rows there are.
 *
 * The remaining sale keeps its own buyer, date, order number, transaction link, shipping option and
 * status; the other buyer's contact is left as it is. The notes are joined, the other's below
 * (`mergedSaleNote`, #2379). Each amount — buyer handling or total paid,
 * commission, postage — is the remaining sale's, the other's or their sum, as `choices` says
 * (`mergedSaleAmounts`). A sale the agent API wrote and nobody confirmed makes the merged sale
 * *to review* too (`mergedSaleApiReview`).
 *
 * The lines move as they are — price, packed copies, a set still to be chosen — so nothing is sold
 * twice and no offer changes state: every set that was sold is still sold, on the remaining sale. The
 * supply lines move with the units they took, and are settled again because the remaining sale's
 * date is the one their first-in-first-out order now reads. The other sale's own files (#2198) move
 * too. The other sale's buyer link (#699), if it had one, goes with it.
 *
 * Both sales are locked first and read again, so what is checked is what is merged.
 */
export async function mergeSales(ownerId: string, input: SaleMergeInput): Promise<string> {
  const { remainingSaleId, otherSaleId, choices } = input;
  if (remainingSaleId === otherSaleId) {
    throw new SaleActionBlockedError("cannot-merge", "A sale cannot be merged with itself.");
  }
  return prisma.$transaction(async (tx) => {
    // In one order, so two merges of overlapping sales queue rather than deadlock.
    for (const id of [remainingSaleId, otherSaleId].sort()) {
      await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${id} FOR UPDATE`;
    }
    const [remainingRow, otherRow] = await Promise.all(
      [remainingSaleId, otherSaleId].map((id) =>
        tx.sale.findUnique({ where: { id }, select: SALE_MERGE_SELECT })
      )
    );
    if (
      !remainingRow ||
      !otherRow ||
      remainingRow.collection.ownerId !== ownerId ||
      otherRow.collectionId !== remainingRow.collectionId
    ) {
      throw new Error("Sale not found or access denied.");
    }
    const remaining = toSaleMergeCandidate(remainingRow);
    const other = toSaleMergeCandidate(otherRow);
    const refusal =
      saleMergeRefusal(remaining, other) ??
      (choices.buyer === "sum" ? buyerSumRefusal(remaining, other) : null) ??
      (choices.postage === "sum" ? postageSumRefusal(remaining, other) : null);
    if (refusal) throw new SaleActionBlockedError("cannot-merge", refusal);

    await tx.saleLine.updateMany({ where: { saleId: otherSaleId }, data: { saleId: remainingSaleId } });
    await tx.saleSupplyLine.updateMany({
      where: { saleId: otherSaleId },
      data: { saleId: remainingSaleId },
    });
    // The other sale's own files — a receipt, a photo of what was packed — are the parcel's, and the
    // parcel is now the remaining sale's (#2198).
    await tx.saleAttachment.updateMany({
      where: { saleId: otherSaleId },
      data: { saleId: remainingSaleId },
    });
    // A proposal sold into the other sale (#2289) names the sale its lots are now in.
    await tx.proposal.updateMany({ where: { saleId: otherSaleId }, data: { saleId: remainingSaleId } });
    // The conversation about the other sale moves with it where it was with the remaining sale's
    // buyer; with another buyer it stays theirs and drops the sale as the delete below drops it (#2149).
    if (remainingRow.buyerId !== null) {
      await tx.conversationEntry.updateMany({
        where: { saleId: otherSaleId, contactId: remainingRow.buyerId },
        data: { saleId: remainingSaleId },
      });
    }
    await tx.sale.update({
      where: { id: remainingSaleId },
      data: {
        ...mergedSaleAmounts(remaining, other, choices),
        ...mergedSaleApiReview(remainingRow, otherRow),
        // Nothing the collector wrote is lost (#2379): the other's note goes below this one's.
        note: mergedSaleNote(remainingRow.note, otherRow.note),
      },
    });
    await tx.sale.delete({ where: { id: otherSaleId } });
    // Both sales' free extras are one line on the remaining sale (#2420).
    await foldFreeExtraLines(tx, remainingSaleId);
    // The moved lines now read the remaining sale's date (#1898).
    await settleSupplies(
      tx,
      otherRow.supplyLines.map((l) => l.supplyId)
    );
    return remainingSaleId;
  });
}

// ── Moving sold sets to another sale (#2204) ────────────────────────────────

/** A sale as the *Move to another sale* dialog offers it. */
export interface SaleMoveCandidate {
  id: string;
  saleNo: number;
  soldAt: string;
  status: string;
  externalRef: string | null;
  /** Sold sets on it. */
  lineCount: number;
}

const SALE_MOVE_SELECT = {
  id: true,
  saleNo: true,
  collectionId: true,
  platformId: true,
  currency: true,
  buyerId: true,
  status: true,
  soldAt: true,
  externalRef: true,
  fxRateToBase: true,
  collection: { select: { ownerId: true } },
  _count: { select: { lines: true } },
} as const;

type SaleMoveRow = Prisma.SaleGetPayload<{ select: typeof SALE_MOVE_SELECT }>;

function toSaleMoveSide(row: SaleMoveRow): SaleMoveSide {
  return {
    id: row.id,
    saleNo: row.saleNo,
    platformId: row.platformId,
    currency: row.currency,
    buyerId: row.buyerId,
    status: row.status,
  };
}

/**
 * The sales this one's sets can move to (#2204), for the dialog: the buyer's other sales on the same
 * platform, in the same currency, not yet sent — latest first. Empty for a sale with no buyer, whose
 * sets go only to a new sale.
 */
export async function listSaleMoveTargets(ownerId: string, saleId: string): Promise<SaleMoveCandidate[]> {
  const row = await prisma.sale.findUnique({ where: { id: saleId }, select: SALE_MOVE_SELECT });
  if (!row || row.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  if (row.buyerId === null) return [];
  const rows = await prisma.sale.findMany({
    where: {
      collectionId: row.collectionId,
      buyerId: row.buyerId,
      platformId: row.platformId,
      currency: row.currency,
      id: { not: row.id },
      status: { in: [...UNSENT_SALE_STATUSES] },
    },
    orderBy: [{ soldAt: "desc" }, { saleNo: "desc" }],
    select: SALE_MOVE_SELECT,
  });
  const source = toSaleMoveSide(row);
  return rows
    .filter((candidate) => saleMoveTargetRefusal(source, toSaleMoveSide(candidate)) === null)
    .map((candidate) => ({
      id: candidate.id,
      saleNo: candidate.saleNo,
      soldAt: candidate.soldAt.toISOString().slice(0, 10),
      status: candidate.status,
      externalRef: candidate.externalRef,
      lineCount: candidate._count.lines,
    }));
}

/** Where moved sets go: a sale already there, or a new one for the same buyer. */
export type SaleMoveTarget = { saleId: string } | { newSale: true };

/** What {@link moveSaleLines} is asked: which sale gives up which of its lines, and where they go. */
export interface SaleMoveInput {
  sourceSaleId: string;
  lineIds: readonly string[];
  target: SaleMoveTarget;
}

/** What a move did: the two sales, by id and number, and how many sets moved. */
export interface SaleMoveResult {
  sourceSaleId: string;
  sourceSaleNo: number;
  targetSaleId: string;
  targetSaleNo: number;
  /** A new sale was started for the sets. */
  created: boolean;
  /** The offer each moved set sold through, by number — null for a set on no offer. */
  offerNos: (number | null)[];
}

/**
 * Move ticked sold sets to another sale of the same buyer (#2204) — a new one, or an open one of
 * theirs on the same platform and in the same currency. **The sets move as they are**: their prices,
 * copies, packed state, a set still to be chosen and the offers they sold through, so nothing goes
 * back to stock and no offer changes state.
 *
 * **The sale's own amounts stay on the source** — buyer handling or total paid, commission, postage,
 * shipping option, packing supplies — since they belong to its parcel, and so do its files, its
 * conversation (#2149) and its buyer link (#699). A new sale starts with none of them: the source's
 * buyer, platform, currency, order number, date and frozen rate, status *Ordered*. A source whose
 * buyer handling is worked out from a total paid re-settles on read, exactly as when a set is removed.
 *
 * Refused for a source already sent, for a move of every set (a split leaves something behind), and
 * for a target that is not another open sale of the same buyer (`sale-move-rules.ts`). Both sales are
 * locked first and read again, so what is checked is what is moved.
 */
export async function moveSaleLines(ownerId: string, input: SaleMoveInput): Promise<SaleMoveResult> {
  return prisma.$transaction((tx) => moveSaleLinesIn(tx, ownerId, input));
}

/**
 * {@link moveSaleLines} through the agent API (#2204): the same move under the same rules, and **both
 * sales marked *to review*** (#1948) in the move's own transaction — the one it joined or started, and
 * the one it took the sets from — each naming what moved.
 */
export async function moveSaleLinesThroughApi(
  ownerId: string,
  collectionId: string,
  input: SaleMoveInput
): Promise<SaleMoveResult> {
  return prisma.$transaction(async (tx) => {
    const source = await tx.sale.findUnique({ where: { id: input.sourceSaleId }, select: { collectionId: true } });
    if (!source || source.collectionId !== collectionId) throw new Error("Sale not found or access denied.");
    const moved = await moveSaleLinesIn(tx, ownerId, input);
    await markSaleWrittenByApi(tx, moved.sourceSaleId, {
      kind: "changed",
      actions: [saleSetsMovedAction(moved.offerNos, { to: moved.targetSaleNo })],
    });
    await markSaleWrittenByApi(tx, moved.targetSaleId, {
      kind: moved.created ? "created" : "changed",
      actions: [saleSetsMovedAction(moved.offerNos, { from: moved.sourceSaleNo })],
    });
    return moved;
  });
}

async function moveSaleLinesIn(
  tx: DbTransaction,
  ownerId: string,
  input: SaleMoveInput
): Promise<SaleMoveResult> {
  const { sourceSaleId, target } = input;
  const lineIds = [...new Set(input.lineIds)];
  const targetSaleId = "saleId" in target ? target.saleId : null;
  if (targetSaleId === sourceSaleId) {
    throw new SaleActionBlockedError("cannot-move", "A sale cannot take its own sets.");
  }
  // In one order, so two moves between the same two sales queue rather than deadlock.
  for (const id of [sourceSaleId, ...(targetSaleId ? [targetSaleId] : [])].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${id} FOR UPDATE`;
  }
  const sourceRow = await tx.sale.findUnique({ where: { id: sourceSaleId }, select: SALE_MOVE_SELECT });
  if (!sourceRow || sourceRow.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const lines = await tx.saleLine.findMany({
    where: { id: { in: lineIds }, saleId: sourceSaleId },
    select: { id: true, offer: { select: { offerNo: true } } },
  });
  if (lines.length !== lineIds.length) {
    throw new SaleActionBlockedError(
      "cannot-move",
      "One or more of those sets are not on this sale any more. Reload the sale and tick them again."
    );
  }
  const source = toSaleMoveSide(sourceRow);
  const sourceRefusal = saleMoveSourceRefusal(source, lines.length, sourceRow._count.lines);
  if (sourceRefusal) throw new SaleActionBlockedError("cannot-move", sourceRefusal);

  let to: { id: string; saleNo: number };
  if (targetSaleId) {
    const targetRow = await tx.sale.findUnique({ where: { id: targetSaleId }, select: SALE_MOVE_SELECT });
    if (!targetRow || targetRow.collectionId !== sourceRow.collectionId) {
      throw new Error("Sale not found or access denied.");
    }
    const targetRefusal = saleMoveTargetRefusal(source, toSaleMoveSide(targetRow));
    if (targetRefusal) throw new SaleActionBlockedError("cannot-move", targetRefusal);
    to = { id: targetRow.id, saleNo: targetRow.saleNo };
  } else {
    // The same buyer, platform, currency, order number and date — and so the same frozen rate — and
    // nothing of the parcel's: no amounts, no shipping option, no packing supplies.
    to = await tx.sale.create({
      data: {
        collectionId: sourceRow.collectionId,
        saleNo: await allocateEntityNumber(tx, sourceRow.collectionId, "sale"),
        platformId: sourceRow.platformId,
        buyerId: sourceRow.buyerId,
        externalRef: sourceRow.externalRef,
        soldAt: sourceRow.soldAt,
        currency: sourceRow.currency,
        fxRateToBase: sourceRow.fxRateToBase,
        statusEvents: { create: { status: "ordered" } },
      },
      select: { id: true, saleNo: true },
    });
  }

  await tx.saleLine.updateMany({ where: { id: { in: lineIds } }, data: { saleId: to.id } });
  // Free extras moved onto a sale that has its own join that sale's one line (#2420).
  await foldFreeExtraLines(tx, to.id);
  return {
    sourceSaleId,
    sourceSaleNo: sourceRow.saleNo,
    targetSaleId: to.id,
    targetSaleNo: to.saleNo,
    created: targetSaleId === null,
    offerNos: lines.map((line) => line.offer?.offerNo ?? null),
  };
}

// ── Sold-set copies (packing view) ────────────────────────────────────────────

/** Distinct issue ids across every copy sold on a sale, for the detail screen's issue-group
 * headers (loaded once, cheaply). */
export async function getSaleIssueIds(saleId: string): Promise<string[]> {
  const rows = await prisma.issueMember.findMany({
    where: {
      stamp: { items: { some: { saleLineItems: { some: { saleLine: { saleId } } } } } },
    },
    select: { issueId: true },
    distinct: ["issueId"],
  });
  return rows.map((r) => r.issueId);
}

/** An enriched sold copy plus its per-copy packed flag (#192), for the packing view. */
export interface SaleCopyItem extends ItemListItem {
  /** Whether this individual copy has been packed (#192). */
  packed: boolean;
  /** Found missing at the packing table (#3162); never together with {@link packed}. */
  missing: boolean;
  /** The number (#416) of the offer this copy left through, or null — a line keeps its sale when the
   * offer is later deleted (`SetNull`), and a historical sale then has no listing to name. Printed
   * on the packing list (#474) as the reference the marketplace correspondence is about. */
  offerNo: number | null;
  /** The sale line (sold set) this copy left on — what the packing list divided by set reads
   *  (#2187). */
  saleLineId: string;
  /** The copy is a free extra (#2408) — given away, which the packing list marks. */
  freeExtra: boolean;
  /** The copy's line names no offer's set (#2021, #2408) — so the copy can be taken off it alone
   *  (#2420), where an offer's set is removed whole. */
  onNoOffer: boolean;
}

/** Merge the per-copy packed flags (keyed by `itemId`, unique in `sale_line_item`) and the offer
 * number behind each copy's line into a set of enriched copies, preserving the enriched order. */
async function withPacked(collectionId: string, items: ItemListItem[]): Promise<SaleCopyItem[]> {
  if (items.length === 0) return [];
  const rows = await prisma.saleLineItem.findMany({
    where: { itemId: { in: items.map((i) => i.id) } },
    select: {
      itemId: true,
      packed: true,
      missingAt: true,
      saleLine: {
        select: { id: true, freeExtra: true, offerSetId: true, offer: { select: { offerNo: true } } },
      },
    },
  });
  const byId = new Map(rows.map((r) => [r.itemId, r]));
  // A packed copy is off its location (#2278), but the packing view and the printed list keep
  // saying where it was pulled from — read from its history — so a stamp found missing from the
  // parcel can still be looked for there.
  const takenFrom = await packedFromPlaces(
    collectionId,
    items.filter((i) => i.locationId == null && byId.get(i.id)?.packed).map((i) => i.id)
  );
  return items.map((i) => {
    const row = byId.get(i.id);
    return {
      ...i,
      ...takenFrom.get(i.id),
      packed: row?.packed ?? false,
      missing: row ? row.missingAt !== null : false,
      offerNo: row?.saleLine.offer?.offerNo ?? null,
      saleLineId: row?.saleLine.id ?? "",
      freeExtra: row?.saleLine.freeExtra ?? false,
      onNoOffer: row ? row.saleLine.offerSetId === null : false,
    };
  });
}

/** The physical copies that left on one sale line, as fully-enriched copies with their packed flag.
 * Loaded lazily per sold set on the detail screen so a large sale never enriches every copy up
 * front. */
export async function listSaleLineCopies(
  ownerId: string,
  lineId: string
): Promise<SaleCopyItem[]> {
  const line = await prisma.saleLine.findUnique({
    where: { id: lineId },
    select: {
      sale: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      items: { select: { itemId: true } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new Error("Sale line not found or access denied.");
  }
  const ids = line.items.map((i) => i.itemId);
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, line.sale.collectionId, {
    ids,
    pageSize: ids.length,
  });
  return withPacked(line.sale.collectionId, items);
}

/** Every physical copy across a whole sale, enriched (with packed flag) for the packing view's
 * flat / by-issue stream. A sale is one buyer's order, so its copy count is inherently bounded. */
export async function listSaleCopies(
  ownerId: string,
  saleId: string
): Promise<SaleCopyItem[]> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collectionId: true,
      collection: { select: { ownerId: true } },
      lines: { select: { items: { select: { itemId: true } } } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const ids = sale.lines.flatMap((l) => l.items.map((i) => i.itemId));
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, sale.collectionId, {
    ids,
    pageSize: ids.length,
  });
  return withPacked(sale.collectionId, items);
}

/**
 * Where each of a sale's copies sits in its sold set (#2512): the offer set's own position for the
 * copy (#306) — null where the set was never hand-ordered, or names no offer (#2021) — and the stamp's
 * catalogue sort key, which orders the rest. What the buyer's order summary lists a set's copies by,
 * through `sortCopiesInSetOrder`. Ownership as {@link listSaleCopies}.
 */
export async function saleCopySetOrder(
  ownerId: string,
  saleId: string
): Promise<Map<string, { sortOrder: number | null; catalogSortKey: string | null }>> {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: {
      collection: { select: { ownerId: true } },
      lines: {
        select: {
          offerSetId: true,
          items: { select: { itemId: true, item: { select: { stamp: { select: { primaryCatalogSortKey: true } } } } } },
        },
      },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new Error("Sale not found or access denied.");
  }
  const setIds = sale.lines.flatMap((l) => (l.offerSetId ? [l.offerSetId] : []));
  const positions =
    setIds.length === 0
      ? []
      : await prisma.offerSetItem.findMany({
          where: { offerSetId: { in: setIds } },
          select: { offerSetId: true, itemId: true, sortOrder: true },
        });
  const position = new Map(positions.map((p) => [`${p.offerSetId}|${p.itemId}`, p.sortOrder]));
  const order = new Map<string, { sortOrder: number | null; catalogSortKey: string | null }>();
  for (const line of sale.lines) {
    for (const li of line.items) {
      order.set(li.itemId, {
        sortOrder: line.offerSetId ? (position.get(`${line.offerSetId}|${li.itemId}`) ?? null) : null,
        catalogSortKey: li.item.stamp.primaryCatalogSortKey,
      });
    }
  }
  return order;
}

// ── Realized proceeds, per copy ───────────────────────────────────────────────

/** What a set of copies has fetched, net, in the base currency (#559). */
export interface RealizedProceeds {
  /** Σ base-currency net proceeds attributed to the asked-about copies, 2 dp. May be negative — a
   * sale whose fees exceeded its price. */
  total: number;
  /** The asked-about copies that have sold and whose proceeds are inside {@link total}. It is a
   * figure over the group, not per copy: a line carried whole (see below) never says what each of
   * its copies fetched, and inventing a per-copy share would be a number nothing computed. */
  resolved: Set<string>;
  /** Copies that have sold but whose share of a mixed sale line could not be resolved (ADR-0012
   * §6.3 blocked the split). They sold; what they fetched is unknown, which is not zero. */
  unresolved: Set<string>;
}

/**
 * Net proceeds attributed to specific copies, across every sale they left on (#559).
 *
 * The allocation is the sale's own (`distributeSaleShared` → `allocateSaleLine`, ADR-0012 §6), run
 * over the **whole** sale rather than the asked-about copies: the shared amounts are distributed
 * across every line by price, so a figure derived from a subset of a sale's lines would not be the
 * one the sale screen shows. A line whose copies are *all* in the asked-about set takes its net
 * whole, without a per-copy split — see `attributeLineToPurchase`, which owns that rule.
 *
 * Ownership is the caller's to assert: this is a read model over ids it is handed.
 */
export async function realizedProceedsForItems(
  collectionId: string,
  itemIds: string[]
): Promise<RealizedProceeds> {
  const byGroup = await realizedProceedsByGroup(
    collectionId,
    new Map(itemIds.map((id) => [id, ""]))
  );
  return byGroup.get("") ?? { total: 0, resolved: new Set(), unresolved: new Set() };
}

/**
 * {@link realizedProceedsForItems} attributed per group, in **one** allocation pass (#650): the
 * Overview's purchase-ROI tile asks the question of every purchase at once, and running the
 * per-items read per purchase would load every touched sale once per purchase — the N+1 the tile
 * rules forbid. `groupOf` maps each asked-about copy to its group key (the purchase id, for that
 * tile); the whole-line shortcut is judged **per group**, so a line made entirely of one group's
 * copies is carried whole exactly as the single-group read carries it, and a line mixing groups is
 * split by the same catalogue weights for each.
 *
 * Every group key in `groupOf` gets an entry, an untouched one the empty figure — a purchase
 * nothing has sold from is a zero, not an absence. Ownership is the caller's to assert.
 */
export async function realizedProceedsByGroup(
  collectionId: string,
  groupOf: Map<string, string>
): Promise<Map<string, RealizedProceeds>> {
  const result = new Map<string, RealizedProceeds>();
  const totalsCents = new Map<string, number>();
  for (const group of groupOf.values()) {
    if (!result.has(group)) {
      result.set(group, { total: 0, resolved: new Set(), unresolved: new Set() });
      totalsCents.set(group, 0);
    }
  }
  const itemIds = [...groupOf.keys()];
  if (itemIds.length === 0) return result;

  const sales = await prisma.sale.findMany({
    where: { collectionId, lines: { some: { items: { some: { itemId: { in: itemIds } } } } } },
    select: {
      ...SALE_AMOUNTS_SELECT,
      collection: { select: { baseCurrency: true } },
      lines: { select: { id: true, price: true, items: { select: { itemId: true } } } },
    },
  });
  if (sales.length === 0) return result;

  // Only a mixed line needs catalogue weights, but resolving them once for every copy on every
  // touched sale is one query against N — the weights are the same rule the sale screen uses.
  const valuations = await valuateItemsByIds(
    collectionId,
    [...new Set(sales.flatMap((s) => s.lines.flatMap((l) => l.items.map((i) => i.itemId))))]
  );

  // Accumulated in whole cents: a sum of 2-dp shares is exact there and drifts in floats.
  for (const sale of sales) {
    // The sale screen's own nets — a zero-priced sale's lines stand at their price, which is zero.
    const { netBaseOf } = resolveSaleNets(sale, sale.collection.baseCurrency);

    for (const line of sale.lines) {
      const lineItems = line.items.map((i) => ({
        id: i.itemId,
        catalogPrice: valuations.get(i.itemId)?.baseAmount ?? null,
      }));
      // The groups this line touches — each gets its own attribution over the same line, so the
      // carried-whole rule is judged against that group's copies alone.
      const groups = new Set<string>();
      for (const i of line.items) {
        const group = groupOf.get(i.itemId);
        if (group !== undefined) groups.add(group);
      }
      for (const group of groups) {
        const attributed = attributeLineToPurchase(
          netBaseOf(line),
          lineItems,
          (itemId) => groupOf.get(itemId) === group
        );
        const entry = result.get(group)!;
        for (const id of attributed.unresolvedItemIds) entry.unresolved.add(id);
        for (const id of attributed.resolvedItemIds) entry.resolved.add(id);
        totalsCents.set(group, totalsCents.get(group)! + Math.round(attributed.proceeds * 100));
      }
    }
  }
  for (const [group, cents] of totalsCents) result.get(group)!.total = cents / 100;
  return result;
}

// ── Realized profit (#168) ─────────────────────────────────────────────────────

/**
 * Profit and loss over every sale in the collection — the Overview's realized figure. It is each
 * sale's own figure (the one its screen shows, `profitOfSales`) added up by `sumProfitFigures`, so
 * the tile and the sale screens agree by construction rather than by two calculations kept in step —
 * except that a sale screen counts a copy on a still-open lot at its estimate (#1814) and this keeps
 * it pending, and counts a copy with no cost recorded at none (#1875) where this leaves it out.
 *
 * Ownership is the caller's to assert.
 */
export async function realizedProfit(
  collectionId: string,
  baseCurrency: string
): Promise<ProfitFigures> {
  const rows = await listSaleProfitRows(collectionId, baseCurrency);
  return sumProfitFigures(rows.map((row) => row.profit));
}

/** One sale and its own profit figure — a row of the profit and loss screen (#1305). */
export interface SaleProfitRow {
  id: string;
  saleNo: number;
  soldAt: Date;
  platformId: string;
  platformName: string;
  buyerName: string | null;
  /** The figure the sale's own screen shows (`SaleDetail.profit`), by the same `profitOfSales` — less
   * the open-lot estimates that screen counts (#1814), here pending, and the copies it counts with no
   * cost recorded (#1875), here left out. */
  profit: ProfitFigures;
}

/**
 * Every sale's own profit figure over a range of sale dates, newest first — the one read behind the
 * Overview's realized figure and the profit and loss screen (#1305), so the two cannot disagree over
 * the same scope. `page` narrows to one page of that order; catalogue weights are then loaded for
 * that page alone.
 *
 * Ownership is the caller's to assert.
 */
export async function listSaleProfitRows(
  collectionId: string,
  baseCurrency: string,
  range: DateRange = { from: null, to: null },
  page?: { skip: number; take: number }
): Promise<SaleProfitRow[]> {
  const bounds = dateRangeBounds(range);
  const sales = await prisma.sale.findMany({
    // A cancelled sale counts nowhere (#2500): it is no row here, so in no profit figure either.
    where: {
      collectionId,
      status: { not: SALE_CANCELLED },
      ...(bounds.gte || bounds.lt ? { soldAt: bounds } : {}),
    },
    orderBy: [{ soldAt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    ...(page ? { skip: page.skip, take: page.take } : {}),
    select: {
      id: true,
      saleNo: true,
      soldAt: true,
      platformId: true,
      platform: { select: { name: true } },
      buyer: { select: { name: true } },
      ...SALE_AMOUNTS_SELECT,
      lines: { select: { id: true, price: true, items: { select: SALE_PROFIT_COPY_SELECT } } },
    },
  });
  const profits = await profitOfSales(
    collectionId,
    sales.map((sale) => {
      const resolved = resolveSaleNets(sale, baseCurrency);
      return {
        rateMissing: resolved.rateMissing,
        lines: sale.lines.map((l) => ({ id: l.id, netBase: resolved.netBaseOf(l), items: l.items })),
      };
    })
  );
  return sales.map((sale, i) => {
    // The sale's figure without its per-unit breakdown, which only the sale screen draws.
    const { copyCount, countedCount, leftOut, proceeds, cost, profit } = profits[i];
    return {
      id: sale.id,
      saleNo: sale.saleNo,
      soldAt: sale.soldAt,
      platformId: sale.platformId,
      platformName: sale.platform.name,
      buyerName: sale.buyer?.name ?? null,
      profit: { copyCount, countedCount, leftOut, proceeds, cost, profit },
    };
  });
}

/** How one copy left the collection — the sale it went out on, from the copy's own side (#517). */
export interface ItemSaleRecord {
  saleId: string;
  saleNo: number;
  soldAt: Date;
  status: string;
  currency: string;
  platformName: string;
  buyerName: string | null;
  /** The sale line's price, in the sale's transaction currency. A line can carry several copies,
   *  so this is the *line's* price and never "what this copy fetched" — there is no such figure. */
  linePrice: string;
  /** How many copies left on that same line, so the price above can be read for what it is. */
  lineItemCount: number;
  /** Whether this individual copy has been packed (#192). */
  packed: boolean;
  /** The number of the offer the copy left through, or null when the offer is since deleted. */
  offerNo: number | null;
  offerId: string | null;
  baseCurrency: string;
  /** What this copy earned (#168): its share of the unit's net, its cost basis and the difference —
   * each stated as missing, with why, rather than as zero. */
  profit: CopySaleProfit;
}

/**
 * The sale a copy left on, or null while it is still held. `SaleLineItem` is `@@unique([itemId])`
 * — the no-double-sale invariant (ADR-0012) — so there is at most one, which is what lets the copy
 * detail screen (#517) show a *Sale* card rather than a list.
 */
export async function getItemSaleRecord(
  ownerId: string,
  itemId: string
): Promise<ItemSaleRecord | null> {
  const row = await prisma.saleLineItem.findUnique({
    where: { itemId },
    select: {
      packed: true,
      saleLine: {
        select: {
          id: true,
          price: true,
          offerId: true,
          offer: { select: { offerNo: true } },
          _count: { select: { items: true } },
          items: { select: SALE_PROFIT_COPY_SELECT },
          sale: {
            select: {
              id: true,
              saleNo: true,
              soldAt: true,
              status: true,
              ...SALE_AMOUNTS_SELECT,
              collectionId: true,
              collection: { select: { ownerId: true, baseCurrency: true } },
              platform: { select: { name: true } },
              buyer: { select: { name: true } },
              // Every line's price, since the shared amounts are apportioned across all of them.
              lines: { select: { id: true, price: true } },
            },
          },
        },
      },
    },
  });
  if (!row) return null;
  const sale = row.saleLine.sale;
  if (sale.collection.ownerId !== ownerId) {
    throw new Error("Copy not found or access denied.");
  }

  const baseCurrency = sale.collection.baseCurrency;
  const resolved = resolveSaleNets(sale, baseCurrency);
  const line = row.saleLine;
  // A unit of one takes its whole net; a unit of several is split by catalogue weight, whatever
  // its copies' cost states, because the question here is what this one piece fetched.
  const weights =
    line.items.length > 1 && !resolved.rateMissing
      ? await valuateItemsByIds(sale.collectionId, line.items.map((i) => i.itemId))
      : new Map<string, { baseAmount: number | null }>();
  const [profitLine] = toProfitLines(
    {
      rateMissing: resolved.rateMissing,
      lines: [{ id: line.id, netBase: resolved.netBaseOf(line), items: line.items }],
    },
    (id) => weights.get(id)?.baseAmount ?? null
  );

  return {
    saleId: sale.id,
    saleNo: sale.saleNo,
    soldAt: sale.soldAt,
    status: sale.status,
    currency: sale.currency,
    platformName: sale.platform.name,
    buyerName: sale.buyer?.name ?? null,
    linePrice: row.saleLine.price.toFixed(2),
    lineItemCount: row.saleLine._count.items,
    packed: row.packed,
    offerNo: row.saleLine.offer?.offerNo ?? null,
    offerId: row.saleLine.offerId,
    baseCurrency,
    profit: computeCopySaleProfit(profitLine, itemId, resolved.rateMissing),
  };
}
