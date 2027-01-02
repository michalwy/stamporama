// The sales core (#3306, ADR-0092): a sale's writes and its single-sale reads — the header, its
// lines, copy sets and free extras, status, shipping, cancelling, merging and moving lines, deleting —
// with the checks and money helpers they share, and `getSaleDetail`. The list read models (the Sales
// list, the line pickers, profit and proceeds) are in the files beside this one and import it;
// nothing here imports them.

import "server-only";
import type { ColnectMessageTarget } from "../colnect-buyer-message-rules";
import type { BuyerInvitationTemplates } from "../buyer-invitation-rules";
import { buyerMaterialLanguage } from "../languages";
import { lotCostInputs } from "../cost-basis";
import { loadCostEstimates } from "../cost-estimates";
import type { CostEstimate } from "../purchase-allocation";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { packedFromPlaces, takeOffLocationTx } from "../location-moves";
import { getOrFetchRate } from "../exchange-rates";
import { type OfferState, isOfferState, OPEN_OFFER_STATES } from "../offer-rules";
import { OPEN_TRADE_STATUSES } from "../contact-page-rules";
import { OPEN_PROPOSAL_STATUSES } from "../proposal-rules";
import { freeExtrasBreakASet, type FreeExtraPoolCopy } from "../free-extra-rules";
import { orderedPoolChecklists } from "../lot-builder";
import { loadVariantChains } from "../checklist-variant-rollup";
import type { LotChecklist } from "../lot-builder-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "../offer-labels";
import type { SaleLineName } from "../sale-line-name";
import { nameSaleLines } from "./sale-line-names";
import { offerSaleRefusal } from "../sale-rules";
import { distributeSaleShared, type SaleLineInput, type SaleLineNet } from "../sale-allocation";
import {
  buyerPaidCurrencyOf,
  buyerPaidInBase,
  buyerPaidInOtherCurrency,
  buyerPaidInSaleCurrency,
  storedBuyerPaidCurrency,
  type BuyerPaidSale,
} from "../sale-buyer-paid";
import {
  computeSaleProfit,
  copiesNeedingWeights,
  saleRateMissing,
  type EstimatedProfitFigures,
  type SaleProfit,
  type SaleProfitLine,
  type UnitProfit,
} from "../sale-profit";
import { allocateEntityNumber } from "../platform/entity-numbers";
import { listItemsPaginated, type ItemListItem } from "../holdings/copy-list";
import { valuateItemsByIds } from "../item-valuation";
import { IN_HAND_DELIVERY_STATES } from "../delivery-state";
import { NOT_TRADED_AWAY } from "../trade-exit";
import { resolveShippingOptionForPlatform } from "../shipping-options";
import { markListingContentChanged } from "../offer-listing-sync";
import { markOfferSoldTx, reopenSoldOffersTx, withdrawSoldOffersTx } from "../offers/sale-writes";
import { LISTED_OFFER_STATES } from "../offer-listing-drift";
import { DIRECT_PLATFORM_MODULE } from "../platform-modules";
import { catalogueMarket } from "../platform-module-registry";
import { saleBuyerRatingDraft, type BuyerRatingDraft } from "../buyer-rating-rules";
import { regenerateCleanedUpOfferPhotos } from "../offer-photo-generation";
import { assertCarrierInCollection, assertCarrierServiceInCollection } from "../carriers";
import { deleteConversationAttachmentBytes } from "../conversation-attachments";
import { saleAttachmentRefs } from "../sale-attachments";
import { buildTrackingUrl } from "../tracking-rules";
import { keepConversationWithBuyer } from "../conversation-log";
import { readShareAddress, type ShareAddress } from "../share-address";
import { packingCardName } from "../packing-mode";
import { settleSupplies } from "../supply-settlement";
import {
  SALE_SUPPLY_COST_SELECT,
  applyServiceSupplies,
  saleSupplyLineCostOf,
  saleSuppliesCostOf,
  type SaleSupplyCostRow,
} from "../sale-supplies";
import { isStampLetter, type StampLetter } from "../franking-rules";
import {
  frankingMergeRefusalTx,
  mergeFrankingTx,
  saleFrankingOf,
  SALE_FRANKING_SELECT,
  takeFrankingOffTx,
  FRANKING_COST_SELECT,
  frankingStampsCost,
  frankingTotal,
  postageIsStamps,
  useUpFrankingTx,
  type CostedFranking,
  type FrankingCost,
  type FrankingCostRow,
} from "../sale-franking";
import { suppliesCostIncomplete, type SuppliesCost } from "../supply-stock";
import {
  CONFIRMED_SALE_API_REVIEW,
  nextSaleApiReview,
  readSaleApiReviewMark,
  saleCancelledAction,
  type SaleApiReviewMark,
  type SaleApiReviewWrite,
} from "../sale-review";
import {
  mergedSaleAmounts,
  mergedSaleApiReview,
  postageSumRefusal,
  buyerSumRefusal,
  saleMergeRefusal,
  type SaleMergeChoices,
  type SaleMergeSide,
} from "../sale-merge-rules";
import { mergedSaleNote, normalizeSaleNote, saleNoteAction } from "../sale-note";
import {
  saleMoveSourceRefusal,
  saleMoveTargetRefusal,
  saleSetsMovedAction,
  type SaleMoveSide,
} from "../sale-move-rules";
import {
  canCancelSale,
  isSaleCancelled,
  isSaleSent,
  isSaleStatus,
  packingCounts,
  packingMarks,
  SALE_CANCELLED,
  UNSENT_SALE_STATUSES,
  type SaleStatus,
} from "../sale-status";
import {
  normalizeCancelReason,
  resolveCancelOutcomes,
  type CancelOfferOutcome,
} from "../sale-cancel-rules";
import { recordShareLinkWithdrawn } from "../share-link-visits";
import { NotFoundError } from "../platform/not-found";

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
  | "sale-cancelled"
  /** A packing card asked for something it cannot do (#3718): one with copies on it is not removed. */
  | "packing-card"
  /** Stamps that cannot be stuck on, or taken off (#3746): too few on hand, less than is due, or the
   *  letter is franked already. */
  | "franking";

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

// ── Ownership helpers ───────────────────────────────────────────────────────

async function assertPlatform(
  collectionId: string,
  platformId: string
): Promise<{ platformCurrency: string | null }> {
  const contact = await collectionDb(collectionId).platform.findFirst({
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
  collectionId: string,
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
  await collectionDb(collectionId).platform.update({
    where: { id: platformId, collectionId },
    data: { platformCurrency: first },
  });
  return first;
}

/** Verify an optional buyer contact exists in the collection and carries the `buyer` role. A
 * null buyer (unknown/anonymous) is allowed. */
async function assertBuyer(collectionId: string, buyerId: string | null): Promise<void> {
  if (!buyerId) return;
  const contact = await collectionDb(collectionId).contact.findFirst({
    where: { id: buyerId, collectionId, buyer: true },
    select: { id: true },
  });
  if (!contact) {
    throw new SaleActionBlockedError("no-platform", "That buyer is not a contact in this collection.");
  }
}

/** Item ids already retired on a sale line, from a candidate set (no-double-sale).
 *
 *  Exported since #700, for the listing kit: "which of these copies have gone" is one question, and
 *  the kit asks it to say how many of a listing are left to buy. A second spelling of it is how the
 *  sale picker and the form the collector types into come to disagree about the same offer. */
export async function soldItemIds(collectionId: string, itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await collectionDb(collectionId).saleLineItem.findMany({
    where: { itemId: { in: itemIds } },
    select: { itemId: true },
  });
  return new Set(rows.map((r) => r.itemId));
}

/** Explicit set order (#306); `id` keeps equal positions stable. */
export const OFFER_SETS_ORDER_BY: Prisma.OfferSetOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { id: "asc" },
];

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
export async function freezeFxRate(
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
    const option = await resolveShippingOptionForPlatform(collectionId, platformId, input.optionId);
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
  platformId: string;
  currency: string;
  baseCurrency: string;
  status: string;
}

/** Verify a sale is in the collection and owned by `ownerId`; returns the fields the line/shared mutations
 * need (platform, currency, base currency). */
async function assertSaleOwner(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleRef> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      platformId: true,
      currency: true,
      status: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  return {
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
  return collectionDb(collectionId).$transaction((tx) => insertSaleHeader(tx, collectionId, prepared));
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
    opts.offerCurrency ?? (await resolvePlatformCurrency(collectionId, input.platformId, platformCurrency, input.currency));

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
  collectionId: string,
  saleId: string,
  status: SaleStatus
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  if (!isSaleStatus(status)) {
    throw new Error("Unknown sale status.");
  }
  const current = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: { status: true },
  });
  // Cancelled is never left (#2500): if the buyer pays after all, that is a new sale.
  if (current) refuseCancelledSale(current.status);
  if (current?.status === status) return;
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.sale.update({ where: { id: saleId, collectionId }, data: { status } });
    await tx.saleStatusEvent.create({ data: { saleId, status } });
  });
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
  collectionId: string,
  itemId: string,
  packed: boolean
): Promise<void> {
  const row = await collectionDb(collectionId).saleLineItem.findUnique({
    where: { itemId, item: { collectionId } },
    select: {
      saleLine: {
        select: { saleId: true, sale: { select: { collection: { select: { ownerId: true } } } } },
      },
    },
  });
  if (!row || row.saleLine.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sold copy not found or access denied.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    // Packing a copy is finding it (#3162): the missing mark goes with it, and so does the damaged one
    // (#3718). Unpacking takes it off its card.
    await tx.saleLineItem.update({
      where: { itemId },
      data: packed
        ? { packed, missingAt: null, damagedAt: null }
        : { packed, packingCardId: null, packedSeq: null },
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
  collectionId: string,
  itemId: string,
  missing: boolean
): Promise<void> {
  await setLeftOut(ownerId, collectionId, itemId, "missingAt", missing);
}

/**
 * Mark one sold copy **damaged**, or fit to go after all (#3718): it was in hand at the packing table
 * and is not put in the parcel. The owner, 2026-12-28: a mark on the sale and nothing more, exactly as
 * *missing* is — amounts, copy, location and offer stay as they are — and the three, packed, missing
 * and damaged, exclude each other.
 */
export async function setSaleLineItemDamaged(
  ownerId: string,
  collectionId: string,
  itemId: string,
  damaged: boolean
): Promise<void> {
  await setLeftOut(ownerId, collectionId, itemId, "damagedAt", damaged);
}

/** Set or clear one of the two marks that keep a sold copy out of the parcel. */
async function setLeftOut(
  ownerId: string,
  collectionId: string,
  itemId: string,
  mark: "missingAt" | "damagedAt",
  on: boolean
): Promise<void> {
  const row = await collectionDb(collectionId).saleLineItem.findUnique({
    where: { itemId, item: { collectionId } },
    select: {
      missingAt: true,
      damagedAt: true,
      saleLine: { select: { sale: { select: { collection: { select: { ownerId: true } } } } } },
    },
  });
  if (!row || row.saleLine.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sold copy not found or access denied.");
  }
  await collectionDb(collectionId).saleLineItem.update({
    where: { itemId },
    data: on
      ? {
          missingAt: null,
          damagedAt: null,
          [mark]: row[mark] ?? new Date(),
          packed: false,
          packingCardId: null,
          packedSeq: null,
        }
      : { [mark]: null },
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
export async function markSaleCopiesPacked(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<number> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: { collection: { select: { ownerId: true } } },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  return collectionDb(collectionId).$transaction(async (tx) => {
    // A copy found missing (#3162) or damaged (#3718) is left as it is: it does not go in the parcel,
    // and it is not what "they did all go in, the marks were never made" is about.
    const result = await tx.saleLineItem.updateMany({
      where: { saleLine: { saleId }, packed: false, missingAt: null, damagedAt: null },
      data: { packed: true },
    });
    await takeOffLocationTx(
      tx,
      { saleLineItems: { some: { saleLine: { saleId }, packed: true } } },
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
  collectionId: string,
  saleId: string,
  input: SaleHeaderInput
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  refuseCancelledSale(ref.status);
  await assertPlatform(collectionId, input.platformId);
  await assertBuyer(collectionId, input.buyerId);
  if (input.platformId !== ref.platformId) {
    const lineCount = await collectionDb(collectionId).saleLine.count({ where: { saleId } });
    if (lineCount > 0) {
      throw new SaleActionBlockedError(
        "bad-offer",
        "Remove the sold sets before changing the platform — a sale stays on one platform."
      );
    }
  }
  const fxRateToBase = await freezeFxRate(collectionId, ref.currency, ref.baseCurrency);
  const buyerPaid = await resolveBuyerPaidColumns(
    collectionId,
    ref.currency,
    ref.baseCurrency,
    input.buyerPaidTotal,
    input.buyerPaidCurrency
  );
  // Resolved against the platform the sale is *moving to*, so an option can never outlive the
  // platform whose list it came from.
  const shipping = input.shipping
    ? await resolveSaleShipping(collectionId, input.platformId, ref.baseCurrency, input.shipping)
    : null;
  await collectionDb(collectionId).$transaction(async (tx) => {
    const before = await readSentAs(tx, saleId);
    const sentAsServiceId = shipping ? storedSentAs(shipping.sentAs, before.sentAsServiceId) : null;
    await tx.sale.update({
      where: { id: saleId, collectionId },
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
  collectionId: string,
  saleId: string,
  field: SaleAmountField,
  value: string | null
): Promise<void> {
  if (field === "buyerPaidTotal") return updateSaleBuyerPaidTotal(ownerId, collectionId, saleId, value, null);
  refuseCancelledSale((await assertSaleOwner(ownerId, collectionId, saleId)).status);
  const data: Prisma.SaleUpdateInput = { [field]: value };
  // Handling is the other anchor (#205): writing it clears the total, and the total's currency.
  if (field === "buyerHandling") Object.assign(data, { buyerPaidTotal: null, ...NO_BUYER_PAID_CURRENCY });
  await collectionDb(collectionId).sale.update({ where: { id: saleId, collectionId }, data });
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
  collectionId: string,
  saleId: string,
  total: string | null,
  currency: string | null
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  refuseCancelledSale(ref.status);
  const columns = await resolveBuyerPaidColumns(collectionId, ref.currency, ref.baseCurrency, total, currency);
  await collectionDb(collectionId).sale.update({
    where: { id: saleId, collectionId },
    data: { buyerPaidTotal: total, buyerHandling: null, ...columns },
  });
}

/** Set (or clear) the link to the transaction on the marketplace (#292). Editable whatever the
 * fulfillment status is — a link is record-keeping, and the order page is often the thing you go
 * back to *after* the sale completed (the offer link's rule, #213). Null when cleared. */
export async function updateSaleTransactionUrl(
  ownerId: string,
  collectionId: string,
  saleId: string,
  url: string | null
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  await collectionDb(collectionId).sale.update({ where: { id: saleId, collectionId }, data: { transactionUrl: url } });
}

/** Set (or, with null or blank, clear) the collector's note on a sale (#2379), from the sale's own
 * screen. Editable in any fulfillment status, like the transaction link: a note is record-keeping. */
export async function updateSaleNote(
  ownerId: string,
  collectionId: string,
  saleId: string,
  note: string | null
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  await collectionDb(collectionId).sale.update({ where: { id: saleId, collectionId }, data: { note: normalizeSaleNote(note) } });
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
  await collectionDb(collectionId).$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId, collectionId },
      select: { collection: { select: { ownerId: true } } },
    });
    if (!sale || sale.collection.ownerId !== ownerId) {
      throw new NotFoundError("Sale not found or access denied.");
    }
    await tx.sale.update({ where: { id: saleId, collectionId }, data: { note: stored } });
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
  collectionId: string,
  saleId: string,
  input: SaleShipmentInput
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  if (input.carrierId) await assertCarrierInCollection(collectionId, input.carrierId);
  await collectionDb(collectionId).sale.update({
    where: { id: saleId, collectionId },
    data: { carrierId: input.carrierId, trackingCode: input.trackingCode },
  });
}

/** Set (or clear) how a sale was shipped and what it cost me (#206/#468), from the detail screen's
 * shipping row. Freezes the shipping currency's base rate at save time — independent of the sale's
 * transaction currency — so profit is computed in the base currency. The option is resolved against
 * the sale's own platform; a blank amount clears the cost, its currency and the frozen rate. */
export async function updateSaleShipping(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: SaleShippingInput
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  refuseCancelledSale(ref.status);
  const shipping = await resolveSaleShipping(collectionId, ref.platformId, ref.baseCurrency, input);
  await collectionDb(collectionId).$transaction(async (tx) => {
    const before = await readSentAs(tx, saleId);
    const sentAsServiceId = storedSentAs(shipping.sentAs, before.sentAsServiceId);
    await tx.sale.update({ where: { id: saleId, collectionId }, data: { ...shipping.columns, sentAsServiceId } });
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
  collectionId: string,
  saleId: string,
  drafts: SaleLineDraft[],
  opts: { toSentSale?: boolean } = {}
): Promise<void> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  assertSaleTakesLines(ref, drafts, opts);
  const offerIds = await checkSaleLineDrafts(collectionId, ref, drafts);
  await refusingDoubleSale(() =>
    collectionDb(collectionId).$transaction((tx) => writeSaleLines(tx, collectionId, saleId, drafts, offerIds))
  );
}

/** What names a sale in a sentence — its number, its buyer and its platform — for the toast *Sell*
 *  leaves behind once it no longer opens the sale (#2049, #2345). */
export async function readSaleHeadline(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<{ saleNo: number; buyerName: string | null; platformName: string }> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const sale = await collectionDb(collectionId).sale.findUniqueOrThrow({
    where: { id: saleId, collectionId },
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
  collectionId: string,
  ref: Pick<SaleRef, "platformId" | "currency">,
  drafts: readonly SaleLineDraft[],
  opts: { proposalLots?: boolean } = {}
): Promise<string[]> {
  const offerIds = [...new Set(drafts.map((d) => d.offerId))];
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: offerIds }, collectionId },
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
    const actual = await collectionDb(collectionId).offerSetItem.findMany({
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
    const already = await soldItemIds(collectionId, line.itemIds);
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
  collectionId: string,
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
  const sale = await tx.sale.findUniqueOrThrow({ where: { id: saleId, collectionId }, select: { platformId: true } });
  for (const offerId of offerIds) {
    if (await isOfferFullySold(tx, offerId)) {
      const offer = await tx.offer.findUniqueOrThrow({
        where: { id: offerId, collectionId },
        select: { platformId: true, state: true, platform: { select: { platformModule: true } } },
      });
      const listingLeftUp =
        offer.platformId !== sale.platformId &&
        offer.platform.platformModule !== DIRECT_PLATFORM_MODULE &&
        isOfferState(offer.state) &&
        LISTED_OFFER_STATES.includes(offer.state);
      // `closedAt` (#512) is stamped with the state, as it is on a withdrawal: it is what the
      // generated-photo purge measures the grace period from.
      await markOfferSoldTx(tx, offerId, new Date(), { listingLeftUp });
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
  await markListingContentChanged(collectionId, [...offerIds], tx);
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
    const ref = await assertSaleOwner(ownerId, collectionId, target.saleId);
    assertSaleTakesLines(ref, drafts, {});
    const offerIds = await checkSaleLineDrafts(collectionId, ref, drafts);
    await refusingDoubleSale(() =>
      collectionDb(collectionId).$transaction(async (tx) => {
        await writeSaleLines(tx, collectionId, target.saleId, drafts, offerIds);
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
  const offerIds = await checkSaleLineDrafts(collectionId, ref, drafts, { proposalLots: opts.proposalLots });
  return refusingDoubleSale(() =>
    collectionDb(collectionId).$transaction(async (tx) => {
      const id = await insertSaleHeader(tx, collectionId, prepared);
      await writeSaleLines(tx, collectionId, id, drafts, offerIds);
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
    const ref = await assertSaleOwner(ownerId, collectionId, target.saleId);
    assertSaleTakesLines(ref, drafts, {});
    const offerIds = await checkSaleLineDrafts(collectionId, ref, drafts, { proposalLots: true });
    await refusingDoubleSale(() =>
      collectionDb(collectionId).$transaction(async (tx) => {
        await writeSaleLines(tx, collectionId, target.saleId, drafts, offerIds);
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
  collectionId: string,
  saleId: string,
  draft: SaleCopySetDraft,
  opts: { toSentSale?: boolean } = {}
): Promise<string> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  const itemIds = await checkSaleCopySet(collectionId, ref, draft, opts);
  return refusingDoubleSale(() =>
    collectionDb(collectionId).$transaction((tx) => writeSaleCopySet(tx, saleId, itemIds, draft.price))
  );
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
    const ref = await assertSaleOwner(ownerId, collectionId, target.saleId);
    const itemIds = await checkSaleCopySet(collectionId, ref, draft, opts);
    await refusingDoubleSale(() =>
      collectionDb(collectionId).$transaction(async (tx) => {
        await writeSaleCopySet(tx, target.saleId, itemIds, draft.price);
        await markSaleWrittenByApi(tx, target.saleId, { kind: "changed", actions });
      })
    );
    return { saleId: target.saleId, created: false };
  }

  const prepared = await prepareSaleHeader(ownerId, collectionId, target.header, {});
  const itemIds = await checkSaleCopySet(collectionId, { status: "ordered" }, draft, {});
  const saleId = await refusingDoubleSale(() =>
    collectionDb(collectionId).$transaction(async (tx) => {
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
  collectionId: string,
  ref: Pick<SaleRef, "status">,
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
  const inStock = await collectionDb(collectionId).item.count({
    where: { id: { in: itemIds }, collectionId, ...IN_STOCK_COPY_WHERE },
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
  db: DbTransaction,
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

/** `Item` fragment: a copy that may be **proposed** as a free extra. In stock (in hand, not
 *  disposed of, sold or traded away); kept for sale or for trade — never a copy kept only in the
 *  collection (the collector's call, 2026-11-04); on no open trade, either side of a suggestion; on
 *  no open proposal's lot; and in no listing in active bidding, which a bid has already committed. */
export const FREE_EXTRA_CANDIDATE_WHERE: Prisma.ItemWhereInput = {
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

/** The copies a sale may give away, as the complete-set rule reads them (#2422), with the series
 *  they could complete in precedence order — the offer generator's read (#1287). */
export async function loadFreeExtraPool(
  collectionId: string,
  includeSpecialised: boolean
): Promise<{
  rows: { id: string; itemNo: number; listed: boolean; issuedYear: number | null; catalogSortKey: string | null }[];
  pool: FreeExtraPoolCopy[];
  checklists: LotChecklist[];
}> {
  const found = await collectionDb(collectionId).item.findMany({
    where: { collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
    select: {
      id: true,
      itemNo: true,
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      stampCount: true,
      stamp: { select: { issuedYear: true, primaryCatalogSortKey: true } },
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
      catalogSortKey: r.stamp.primaryCatalogSortKey,
    })),
    pool,
    checklists,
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
  collectionId: string,
  saleId: string,
  itemIdsRaw: readonly string[],
  opts: { toSentSale?: boolean; includeSpecialised?: boolean } = {}
): Promise<string> {
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  const itemIds = await checkSaleFreeExtras(collectionId, ref, itemIdsRaw, opts);
  return refusingDoubleSale(() => collectionDb(collectionId).$transaction((tx) => writeSaleFreeExtras(tx, saleId, itemIds)));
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
  const ref = await assertSaleOwner(ownerId, collectionId, saleId);
  const itemIds = await checkSaleFreeExtras(collectionId, ref, itemIdsRaw, opts);
  return refusingDoubleSale(() =>
    collectionDb(collectionId).$transaction(async (tx) => {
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
  collectionId: string,
  ref: Pick<SaleRef, "status">,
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
  const available = await collectionDb(collectionId).item.count({
    where: { id: { in: itemIds }, collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
  });
  if (available !== itemIds.length) {
    throw new SaleActionBlockedError(
      "not-in-stock",
      "One or more of these copies can no longer be given away — sold, on a trade or a proposal, or no longer for sale or trade. Open the proposal again."
    );
  }
  // A free extra never breaks a complete set (#2422): whole sets, and copies above them, only.
  const { pool, checklists } = await loadFreeExtraPool(collectionId, opts.includeSpecialised ?? false);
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
  collectionId: string,
  itemId: string
): Promise<{ lineRemoved: boolean }> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    const row = await tx.saleLineItem.findUnique({
      where: { itemId, item: { collectionId } },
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
      throw new NotFoundError("Sold copy not found or access denied.");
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
  collectionId: string,
  lineId: string,
  price: string
): Promise<void> {
  const line = await collectionDb(collectionId).saleLine.findUnique({
    where: { id: lineId, sale: { collectionId } },
    select: { freeExtra: true, sale: { select: { collection: { select: { ownerId: true } } } } },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale line not found or access denied.");
  }
  // A free extra (#2408) is given away: its price is 0 by what it is, and a price makes it a sale.
  if (line.freeExtra) {
    throw new SaleActionBlockedError(
      "free-extra",
      "A free extra has no price. Remove it and add the copy as a sold set instead."
    );
  }
  await collectionDb(collectionId).saleLine.update({ where: { id: lineId }, data: { price } });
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
  collectionId: string,
  lineId: string,
  offerSetId: string,
  options: { byBuyer?: boolean } = {}
): Promise<void> {
  const setChosenByBuyerAt = options.byBuyer ? new Date() : null;
  const line = await collectionDb(collectionId).saleLine.findUnique({
    where: { id: lineId, sale: { collectionId } },
    select: {
      offerId: true,
      offerSetId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale line not found or access denied.");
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
    await collectionDb(collectionId).saleLine.update({
      where: { id: lineId },
      data: { setChoicePending: false, setChosenByBuyerAt },
    });
    return;
  }

  const target = await collectionDb(collectionId).offerSet.findUnique({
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
  const already = await soldItemIds(collectionId, itemIds);
  if (already.size > 0) {
    throw new SaleActionBlockedError(
      "already-sold",
      "One or more copies of that set have already sold — choose a set that is still available."
    );
  }

  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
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
export async function resetSaleLineSetChoices(
  ownerId: string,
  collectionId: string,
  lineIds: string[]
): Promise<number> {
  const ids = [...new Set(lineIds)];
  if (ids.length === 0) return 0;
  const lines = await collectionDb(collectionId).saleLine.findMany({
    where: { id: { in: ids }, sale: { collectionId } },
    select: {
      id: true,
      offerId: true,
      offerSetId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (lines.length !== ids.length || lines.some((l) => l.sale.collection.ownerId !== ownerId)) {
    throw new NotFoundError("Sale line not found or access denied.");
  }
  if (lines.some((l) => !l.offerId || !l.offerSetId)) {
    throw new SaleActionBlockedError(
      "no-offer",
      "Only a set sold through an offer has a choice to reset — copies on no offer have no other set to be."
    );
  }
  const result = await collectionDb(collectionId).saleLine.updateMany({
    where: { id: { in: ids } },
    data: { setChoicePending: true, setChosenByBuyerAt: null },
  });
  return result.count;
}

/** Remove a sold set from a sale (ADR-0013). Its copies become available again (their sold state
 * is derived), and if the line's offer had been flipped to `sold` but is no longer fully sold, the
 * offer reverts to `active` — with its generated images queued again if the sweep had cleaned them
 * up (#2317). Returns how many such runs were queued, so the caller can nudge the worker. */
export async function removeSaleLine(
  ownerId: string,
  collectionId: string,
  lineId: string
): Promise<number> {
  const line = await collectionDb(collectionId).saleLine.findUnique({
    where: { id: lineId, sale: { collectionId } },
    select: {
      offerId: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale line not found or access denied.");
  }

  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.saleLine.delete({ where: { id: lineId } });
    if (line.offerId) await releaseOfferAfterRemoval(tx, collectionId, line.offerId);
  });
  return line.offerId ? regenerateCleanedUpOfferPhotos(ownerId, collectionId, [line.offerId]) : 0;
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
  collectionId: string,
  saleId: string,
  lineIds: readonly string[]
): Promise<{ removed: number; photoRuns: number }> {
  const ids = [...new Set(lineIds)];
  const offerIds = await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} AND "collectionId" = ${collectionId} FOR UPDATE`;
    const sale = await tx.sale.findUnique({
      where: { id: saleId, collectionId },
      select: { collection: { select: { ownerId: true } } },
    });
    if (!sale || sale.collection.ownerId !== ownerId) {
      throw new NotFoundError("Sale not found or access denied.");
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
    for (const offerId of offerIds) await releaseOfferAfterRemoval(tx, collectionId, offerId);
    return [...offerIds];
  });
  return { removed: ids.length, photoRuns: await regenerateCleanedUpOfferPhotos(ownerId, collectionId, offerIds) };
}

/** What removing a sold set does to its offer (ADR-0013): back to active if it had been flipped to
 * `sold` and is no longer fully sold, and a live listing marked changed. The images the sweep may
 * have cleaned up are queued again by the caller once this commits (#2317). */
async function releaseOfferAfterRemoval(tx: DbTransaction, collectionId: string, offerId: string): Promise<void> {
  const offer = await tx.offer.findUnique({
    where: { id: offerId, collectionId },
    select: { state: true },
  });
  if (offer && offer.state === "sold" && !(await isOfferFullySold(tx, offerId))) {
    await reopenSoldOffersTx(tx, [offerId], new Date());
  }
  // The set is back in what this offer sells, which is the same composition change in reverse
  // (#700/#542): a live listing now understates what is there.
  await markListingContentChanged(collectionId, offerId, tx);
}

/** A carrier service as the sale's detail reads what its parcel is sent as (#1923). */
const SENT_AS_SERVICE_SELECT = {
  id: true,
  name: true,
  priority: true,
  cost: true,
  currency: true,
  stampLetter: true,
  carrier: { select: { id: true, name: true, trackingUrlTemplate: true } },
} as const;

/** What {@link parcelInForce} reads off a sale. */
export const PARCEL_IN_FORCE_SELECT = {
  // The sale's own carrier, and the carrier of the service it is sent as for the fallback default
  // (#491, #1909, #1923). Only the *link* is derived from either — it is a way of looking the
  // parcel up, not a fact the sale freezes, so a carrier that moves its tracking site is corrected
  // once and every sale it carried follows.
  carrier: { select: { id: true, name: true, trackingUrlTemplate: true } },
  sentAsServiceId: true,
  sentAs: { select: SENT_AS_SERVICE_SELECT },
  shippingOption: { select: { serviceId: true, service: { select: SENT_AS_SERVICE_SELECT } } },
} as const;

export function num(v: Prisma.Decimal | null): number {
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

/** A sale's postage as the base figures charge it (#3753). */
export interface PostageCost {
  base: number;
  /** What of it is in another currency has no rate into the base one. */
  rateMissing: boolean;
  /** What the stamps on the letter cost, while the postage is theirs; null otherwise. */
  stamps: FrankingCost | null;
}

/**
 * What the postage costs: the amount recorded, unless it is what the stamps on the letter are worth
 * (`postageIsStamps`). Then those bought on a purchase cost what was paid for them, and the others face
 * value, which is all of them on every letter franked before purchases were recorded. A postage typed since
 * is the cost as typed.
 */
export function postageCost(
  sale: {
    shippingCost: { toString(): string } | null;
    shippingCurrency: string | null;
    shippingFxRateToBase: Prisma.Decimal | null;
    franking: FrankingCostRow | null;
  },
  baseCurrency: string
): PostageCost {
  const { shippingCurrency, shippingFxRateToBase, franking } = sale;
  const shippingCost = sale.shippingCost === null ? null : new Prisma.Decimal(sale.shippingCost.toString());
  const toBase = (cost: Prisma.Decimal | null) => shippingToBase(cost, shippingCurrency, shippingFxRateToBase, baseCurrency);
  const noRate = shippingCurrency !== null && shippingCurrency !== baseCurrency && shippingFxRateToBase === null;
  const face = { base: toBase(shippingCost), rateMissing: shippingCost !== null && noRate };
  if (
    franking?.kind !== "stock" ||
    !postageIsStamps({ shippingCost, shippingCurrency }, { total: frankingTotal(franking.lines), currency: franking.currency })
  ) {
    return { ...face, stamps: null };
  }
  const cost = frankingStampsCost(franking, baseCurrency);
  const charged =
    cost.boughtStamps === 0
      ? face
      : {
          base: cost.boughtBaseCents / 100 + toBase(new Prisma.Decimal(cost.faceCents).div(100)),
          rateMissing: cost.faceCents > 0 && noRate,
        };
  return {
    ...charged,
    stamps: {
      base: charged.base.toFixed(2),
      unratedStamps: cost.unratedStamps,
      differs: cost.unratedStamps > 0 || charged.base.toFixed(2) !== face.base.toFixed(2),
    },
  };
}

/** My shipping (#1898): what the postage costs ({@link postageCost}) plus what the packing
 * supplies the parcel used cost (`saleSuppliesCostOf`). A sale with no supply lines — every sale
 * recorded before them — is its postage alone, which is the amount it always had. Units without a
 * cost (short of stock, or from a batch with no rate) add nothing, and `supplies` says how many. */
export function myShipping(
  sale: Parameters<typeof postageCost>[0] & { supplyLines: readonly SaleSupplyCostRow[] },
  baseCurrency: string
): { postage: PostageCost; supplies: SuppliesCost; totalBase: number } {
  const postage = postageCost(sale, baseCurrency);
  const supplies = saleSuppliesCostOf(sale.supplyLines, baseCurrency);
  return { postage, supplies, totalBase: postage.base + supplies.costBase };
}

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
  franking: FrankingCostRow | null;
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
export function resolveSaleNets(sale: SaleAmountsRow, baseCurrency: string) {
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
    postage: shipping.postage,
    supplies: shipping.supplies,
    shared,
    netOf: (lineId: string): SaleLineNet | undefined => netById.get(lineId),
    netBaseOf: (line: { id: string; price: Prisma.Decimal }): number =>
      netById.get(line.id)?.netBase ?? Number(line.price),
    /** No base figure exists for this sale (#168) — see `saleRateMissing`. */
    // Stamps bought for the base currency need no rate for the value printed on them (#3753).
    rateMissing: saleRateMissing({ ...sale, shippingCost: shipping.postage.rateMissing ? sale.shippingCost : null, baseCurrency }),
  };
}

/** A sold copy's cost-basis inputs, as every profit read loads them. */
export const SALE_PROFIT_COPY_SELECT = {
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

export function toProfitLines(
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
export async function profitOfSales(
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

/** The service a sale's parcel goes by, as {@link SaleDetail.sentAs} names it. */
export interface SaleServiceInForce {
  serviceId: string;
  serviceName: string;
  carrierName: string;
  priority: boolean;
  /** What sending by it costs now: what a letter's stamps have to pay (#3746). */
  cost: string;
  currency: string;
  /** Where its letters go, on a service that takes postage stamps (#3746); null on one that does not. */
  stampLetter: StampLetter | null;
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
  sentAs: SaleServiceInForce | null;
  /** Whether {@link sentAs} is not the option's own service: the only case the screen names it, so a
   * parcel sent as the buyer chose stays quiet. */
  sentAsDiffers: boolean;
  /** My shipping cost as originally entered, in `shippingCurrency` (#206). */
  shippingCost: string | null;
  /** Currency the shipping cost was paid in; defaults to the sale currency for new entries. Null
   * when no shipping is recorded. */
  shippingCurrency: string | null;
  /** What the shipping cost in the base currency (#206), or null when none is recorded. Where stamps on
   * the letter were bought on a purchase, what was paid for them (#3753), not the face value that
   * {@link shippingCost} is. */
  shippingBase: string | null;
  /** True when shipping is in a foreign currency but no FX rate to base is known — the cost can't
   * be converted, so it is excluded from the base net until a rate exists. */
  shippingRateMissing: boolean;
  /** The packing supplies the parcel used (#1898), each costed from stock FIFO. Empty on a sale
   * recorded before them, whose {@link shippingCost} is then the whole of its shipping. */
  supplies: SaleSuppliesData;
  /** The postage stamps on its letter (#3746), or null where none are recorded — which says nothing of
   * how it was paid. The collector's own: no printout, share link or message reads it. */
  franking: CostedFranking | null;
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
  /** How many were found **damaged** there (#3718) — counted the same way. */
  damagedItemCount: number;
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
  priority: boolean;
  cost: Prisma.Decimal;
  currency: string;
  stampLetter: string | null;
  carrier: { id: string; name: string; trackingUrlTemplate: string | null };
}

/**
 * The parcel's service and carrier in force (#1923): the service the sale itself says it went by,
 * else its option's; the carrier the sale recorded, else that service's — the **default** (#491,
 * #1909). One reading for the sale screen and the phone (#2007).
 */
export function parcelInForce(sale: {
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
export async function getSaleDetail(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleDetail | null> {
  const db = collectionDb(collectionId);
  // The lines beside the sale rather than in it: a handle reads the relations of one select one after
  // another, and a sale's lines bring most of them.
  const readSale = db.sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      id: true,
      saleNo: true,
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
      franking: { select: { ...SALE_FRANKING_SELECT, ...FRANKING_COST_SELECT } },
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
    },
  });
  // In the order the lots were added to the sale (#2924). Without an order PostgreSQL hands the
  // rows back as they lie on disk, and every write to a line — choosing its set, confirming it,
  // resetting the choice — leaves a new row version that usually lies last, so the lot jumped to
  // the end of the list. A cuid is time-ordered, so `id` is the order they were added in.
  const readLines = db.saleLine.findMany({
    where: { saleId, sale: { collectionId } },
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
          damagedAt: true,
          itemId: true,
          item: { select: { ...STAMP_LABEL_SELECT, ...SALE_PROFIT_COPY_SELECT.item.select } },
        },
      },
    },
  });
  const [head, saleLines, labeller] = await Promise.all([readSale, readLines, makeOfferLabeller(collectionId)]);
  if (!head || head.collection.ownerId !== ownerId) return null;
  const sale = { ...head, lines: saleLines };

  const baseCurrency = sale.collection.baseCurrency;
  const resolved = resolveSaleNets(sale, baseCurrency);
  const { gross, shippingBase, shared, totalBelowGross } = resolved;
  const effHandling = resolved.handling;
  const [profit] = await profitOfSales(
    collectionId,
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

  const copyLabelById = new Map(
    sale.lines.flatMap((l) => l.items.map((li) => [li.itemId, labeller.copy(li.item.stamp)] as const))
  );
  const refsOf = (ids: readonly string[]): SaleCopyRef[] =>
    ids.map((itemId) => ({ itemId, label: copyLabelById.get(itemId) ?? "" }));
  const names = nameSaleLines(sale.lines, labeller);
  const lines: SaleDetailLine[] = sale.lines.map((l) => {
    const { setLabel, name } = names.get(l.id)!;
    const net = resolved.netOf(l.id);
    return {
      id: l.id,
      offerSetId: l.offerSetId,
      setLabel,
      offerId: l.offerId,
      offerNo: l.offer?.offerNo ?? null,
      fromPlatformName:
        l.offer && l.offer.platformId !== sale.platformId ? l.offer.platform.name : null,
      name,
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
  // missing (#3162) or damaged (#3718) is neither packed nor to pack.
  const allCopies = sale.lines.flatMap((l) => l.items);
  const packing = packingCounts(allCopies.map(packingMarks));
  const allItemsPacked = packing.allPacked;
  const unpackedItemCount = packing.unpacked;
  const missingItemCount = packing.missing;
  const damagedItemCount = packing.damaged;

  // Where *Write on Colnect* goes (#2919), asked of the platform module
  // registry (#3313): the sales core imports no marketplace.
  const catalogue = await catalogueMarket();

  return {
    id: sale.id,
    saleNo: sale.saleNo,
    collectionId,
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
    colnectMessage: catalogue.messageTarget({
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
    sentAs: sentAs && {
      serviceId: sentAs.id,
      serviceName: sentAs.name,
      carrierName: sentAs.carrier.name,
      priority: sentAs.priority,
      cost: sentAs.cost.toFixed(2),
      currency: sentAs.currency,
      stampLetter: isStampLetter(sentAs.stampLetter) ? sentAs.stampLetter : null,
    },
    sentAsDiffers,
    shippingCost: money(sale.shippingCost),
    shippingCurrency: sale.shippingCurrency,
    shippingBase: sale.shippingCost == null ? null : resolved.postage.base.toFixed(2),
    shippingRateMissing: resolved.postage.rateMissing,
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
    franking: sale.franking && { ...saleFrankingOf(sale.franking)!, cost: resolved.postage.stamps },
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
    damagedItemCount,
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
export async function confirmSaleReview(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<boolean> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const { count } = await collectionDb(collectionId).sale.updateMany({
    where: { id: saleId, collectionId, apiReviewAt: { not: null } },
    data: CONFIRMED_SALE_API_REVIEW,
  });
  return count > 0;
}

// ── Delete ──────────────────────────────────────────────────────────────────

/** Delete a sale (ADR-0013). Cascades its lines + line items, so the copies become available
 * again (their sold state is derived), and its packing-supply lines, which return to stock (#1898).
 * Offers the sale marked `sold` revert to `active`, and those whose generated images the sweep had
 * cleaned up have them queued again (#2317). Its own files (#2198) go with it: the cascade drops
 * their rows, and their bytes are deleted once the delete went through. Postage stamps stuck on it
 * (#3746) go back to stock, unless `returnStamps` is false: they left with the letter. Returns how many
 * image runs were queued, so the caller can nudge the worker. */
export async function deleteSale(
  ownerId: string,
  collectionId: string,
  saleId: string,
  { returnStamps = true }: { returnStamps?: boolean } = {}
): Promise<number> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      collection: { select: { ownerId: true } },
      lines: { select: { offerId: true } },
      supplyLines: { select: { supplyId: true } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  const offerIds = [...new Set(sale.lines.map((l) => l.offerId).filter((id): id is string => !!id))];
  const attachments = await saleAttachmentRefs(collectionId, { saleId });

  await collectionDb(collectionId).$transaction(async (tx) => {
    await (returnStamps ? takeFrankingOffTx(tx, saleId) : useUpFrankingTx(tx, saleId));
    await tx.sale.delete({ where: { id: saleId, collectionId } });
    // The packing supplies it used go back to stock — to the batches they came from — and cover
    // any other sale still short of them (#1898).
    await settleSupplies(
      tx,
      sale.supplyLines.map((l) => l.supplyId)
    );
    if (offerIds.length > 0) {
      await reopenSoldOffersTx(tx, offerIds, new Date());
      // As in `removeSaleLine`: every set the sale held is sellable again, so a listing still up is
      // out of step with it (#700/#542). After the reopen above, so an offer this call just took
      // back out of `sold` is stamped as well.
      await markListingContentChanged(collectionId, offerIds, tx);
    }
  });
  await deleteConversationAttachmentBytes(attachments);
  return regenerateCleanedUpOfferPhotos(ownerId, collectionId, offerIds);
}

// ── Cancel (#2500) ──────────────────────────────────────────────────────────

/** What {@link cancelSale} is asked: why, and what becomes of each offer the sale closed. */
export interface CancelSaleInput {
  /** Free text, shown on the cancelled sale; blank is none. */
  reason: string | null;
  /** Per offer the sale closed: back on sale or withdrawn. An offer not named goes back to active. */
  offerOutcomes: Readonly<Record<string, CancelOfferOutcome>>;
  /** Whether postage stamps stuck on its letter (#3746) go back to stock. Left out, they do; false keeps
   *  them on the cancelled sale, used up. */
  returnStamps?: boolean;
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
 * - Postage stamps stuck on its letter (#3746) go back too, unless `returnStamps` says they are used up.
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
  collectionId: string,
  saleId: string,
  input: CancelSaleInput
): Promise<CancelSaleResult> {
  return cancelSaleIn(ownerId, collectionId, saleId, input, (tx) =>
    tx.sale.update({ where: { id: saleId, collectionId }, data: CONFIRMED_SALE_API_REVIEW })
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
  collectionId: string,
  saleId: string,
  input: CancelSaleInput,
  alsoInTransaction?: (
    tx: DbTransaction,
    outcomes: { active: number; withdrawn: number }
  ) => Promise<unknown>
): Promise<CancelSaleResult> {
  const head = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: { status: true, collection: { select: { ownerId: true } } },
  });
  if (!head || head.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  assertSaleCancellable(head.status);
  // The lines as the sale's screen names them — the words the record keeps.
  const detail = await getSaleDetail(ownerId, collectionId, saleId);
  if (!detail) throw new NotFoundError("Sale not found or access denied.");
  const reason = normalizeCancelReason(input.reason);

  const result = await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} FOR UPDATE`;
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: saleId, collectionId },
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
      where: { id: { in: offerIds }, collectionId, state: "sold" },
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
    // Nothing is packed any more, so there is no card to pack it onto (#3718).
    await tx.salePackingCard.deleteMany({ where: { saleId } });
    // The packing supplies it used go back to stock and cover any other sale short of them (#1898).
    await settleSupplies(
      tx,
      sale.supplyLines.map((l) => l.supplyId)
    );
    if (input.returnStamps !== false) await takeFrankingOffTx(tx, saleId);
    // The buyer's link goes with the order; its visits stay, under a link marked withdrawn (#2557).
    await recordShareLinkWithdrawn(tx, { collectionId, kind: "sale", subjectId: saleId });
    await tx.saleShareToken.deleteMany({ where: { saleId } });
    const now = new Date();
    await tx.sale.update({
      where: { id: saleId, collectionId },
      data: { status: SALE_CANCELLED, cancelReason: reason, cancelledAt: now },
    });
    await tx.saleStatusEvent.create({ data: { saleId, status: SALE_CANCELLED, changedAt: now } });

    // Open again, as on a delete — a lot sold before its post went up is withdrawn (#2560).
    await reopenSoldOffersTx(tx, activeOfferIds, now);
    if (withdrawnOfferIds.length > 0) await withdrawSoldOffersTx(tx, withdrawnOfferIds, now);
    // Every set the sale held is sellable again, so a listing still up is out of step with it
    // (#700/#542) — the offers back to active and those the sale had not closed. A withdrawn offer is
    // not listed, so the mark passes it by.
    await markListingContentChanged(collectionId, offerIds, tx);
    if (alsoInTransaction) {
      await alsoInTransaction(tx, { active: activeOfferIds.length, withdrawn: withdrawnOfferIds.length });
    }
    return { activeOfferIds, withdrawnOfferIds };
  });
  const photoRuns = await regenerateCleanedUpOfferPhotos(ownerId, collectionId, result.activeOfferIds);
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
  collectionId: string,
  saleId: string
): Promise<{ sale: SaleMergeCandidate; candidates: SaleMergeCandidate[] }> {
  const row = await collectionDb(collectionId).sale.findUnique({ where: { id: saleId, collectionId }, select: SALE_MERGE_SELECT });
  if (!row || row.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  const sale = toSaleMergeCandidate(row);
  const rows = await collectionDb(collectionId).sale.findMany({
    where: {
      collectionId,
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
 * opened, so listing the candidates stays light. Each is named by {@link nameSaleLines}, the rule the
 * sale's screen and packing list use, so a set reads the same in all three.
 */
export async function listSaleMergeCandidateLines(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleMergeCandidateLine[]> {
  const SET_SELECT = {
    title: true,
    items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
  } as const;
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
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
    throw new NotFoundError("Sale not found or access denied.");
  }
  const names = nameSaleLines(sale.lines, await makeOfferLabeller(collectionId));
  return sale.lines.map((l) => {
    const { offerNo, title } = names.get(l.id)!.name;
    return { id: l.id, offerNo, title, price: Number(l.price).toFixed(2) };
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
 * too, and the postage stamps on its letter (#3746) join the remaining sale's. The other sale's buyer
 * link (#699), if it had one, goes with it.
 *
 * Both sales are locked first and read again, so what is checked is what is merged.
 */
export async function mergeSales(
  ownerId: string,
  collectionId: string,
  input: SaleMergeInput
): Promise<string> {
  const { remainingSaleId, otherSaleId, choices } = input;
  if (remainingSaleId === otherSaleId) {
    throw new SaleActionBlockedError("cannot-merge", "A sale cannot be merged with itself.");
  }
  return collectionDb(collectionId).$transaction(async (tx) => {
    // In one order, so two merges of overlapping sales queue rather than deadlock.
    for (const id of [remainingSaleId, otherSaleId].sort()) {
      await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${id} AND "collectionId" = ${collectionId} FOR UPDATE`;
    }
    const [remainingRow, otherRow] = await Promise.all(
      [remainingSaleId, otherSaleId].map((id) =>
        tx.sale.findUnique({ where: { id, collectionId }, select: SALE_MERGE_SELECT })
      )
    );
    if (
      !remainingRow ||
      !otherRow ||
      remainingRow.collection.ownerId !== ownerId
    ) {
      throw new NotFoundError("Sale not found or access denied.");
    }
    const remaining = toSaleMergeCandidate(remainingRow);
    const other = toSaleMergeCandidate(otherRow);
    const refusal =
      saleMergeRefusal(remaining, other) ??
      (choices.buyer === "sum" ? buyerSumRefusal(remaining, other) : null) ??
      (choices.postage === "sum" ? postageSumRefusal(remaining, other) : null);
    if (refusal) throw new SaleActionBlockedError("cannot-merge", refusal);

    const stampsRefusal = await frankingMergeRefusalTx(tx, [remainingSaleId, otherSaleId]);
    if (stampsRefusal) throw new SaleActionBlockedError("cannot-merge", stampsRefusal);

    await movePackingCards(tx, otherSaleId, remainingSaleId);
    await mergeFrankingTx(tx, otherSaleId, remainingSaleId);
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
      where: { id: remainingSaleId, collectionId },
      data: {
        ...mergedSaleAmounts(remaining, other, choices),
        ...mergedSaleApiReview(remainingRow, otherRow),
        // Nothing the collector wrote is lost (#2379): the other's note goes below this one's.
        note: mergedSaleNote(remainingRow.note, otherRow.note),
      },
    });
    await tx.sale.delete({ where: { id: otherSaleId, collectionId } });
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

/**
 * The other sale's packing cards onto the remaining one (#3718), numbered after its own and packed
 * after them, with the copies on them and the supply units they stand for. A card still called by its
 * number is called by the new one, so the packing list never prints two *Card 1*. Runs before the
 * lines move, while the other sale's copies can still be told apart.
 */
async function movePackingCards(tx: DbTransaction, otherSaleId: string, remainingSaleId: string): Promise<void> {
  const [cards, lastCard, lastPacked] = await Promise.all([
    tx.salePackingCard.findMany({
      where: { saleId: otherSaleId },
      orderBy: { cardNo: "asc" },
      select: { id: true, cardNo: true, name: true },
    }),
    tx.salePackingCard.aggregate({ where: { saleId: remainingSaleId }, _max: { cardNo: true } }),
    tx.saleLineItem.aggregate({ where: { saleLine: { saleId: remainingSaleId } }, _max: { packedSeq: true } }),
  ]);
  if (cards.length === 0) return;
  const after = lastCard._max.cardNo ?? 0;
  for (const card of cards) {
    const cardNo = after + card.cardNo;
    await tx.salePackingCard.update({
      where: { id: card.id },
      data: {
        saleId: remainingSaleId,
        cardNo,
        name: card.name === packingCardName(card.cardNo) ? packingCardName(cardNo) : card.name,
      },
    });
  }
  await tx.saleLineItem.updateMany({
    where: { saleLine: { saleId: otherSaleId }, packedSeq: { not: null } },
    data: { packedSeq: { increment: lastPacked._max.packedSeq ?? 0 } },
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
export async function listSaleMoveTargets(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleMoveCandidate[]> {
  const row = await collectionDb(collectionId).sale.findUnique({ where: { id: saleId, collectionId }, select: SALE_MOVE_SELECT });
  if (!row || row.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  if (row.buyerId === null) return [];
  const rows = await collectionDb(collectionId).sale.findMany({
    where: {
      collectionId,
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
 * shipping option, packing supplies, postage stamps — since they belong to its parcel, and so do its files, its
 * conversation (#2149) and its buyer link (#699). A new sale starts with none of them: the source's
 * buyer, platform, currency, order number, date and frozen rate, status *Ordered*. A source whose
 * buyer handling is worked out from a total paid re-settles on read, exactly as when a set is removed.
 *
 * Refused for a source already sent, for a move of every set (a split leaves something behind), and
 * for a target that is not another open sale of the same buyer (`sale-move-rules.ts`). Both sales are
 * locked first and read again, so what is checked is what is moved.
 */
export async function moveSaleLines(
  ownerId: string,
  collectionId: string,
  input: SaleMoveInput
): Promise<SaleMoveResult> {
  return collectionDb(collectionId).$transaction((tx) => moveSaleLinesIn(tx, ownerId, collectionId, input));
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
  return collectionDb(collectionId).$transaction(async (tx) => {
    const moved = await moveSaleLinesIn(tx, ownerId, collectionId, input);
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
  collectionId: string,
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
    await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${id} AND "collectionId" = ${collectionId} FOR UPDATE`;
  }
  const sourceRow = await tx.sale.findUnique({ where: { id: sourceSaleId, collectionId }, select: SALE_MOVE_SELECT });
  if (!sourceRow || sourceRow.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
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
    const targetRow = await tx.sale.findUnique({ where: { id: targetSaleId, collectionId }, select: SALE_MOVE_SELECT });
    if (!targetRow) {
      throw new NotFoundError("Sale not found or access denied.");
    }
    const targetRefusal = saleMoveTargetRefusal(source, toSaleMoveSide(targetRow));
    if (targetRefusal) throw new SaleActionBlockedError("cannot-move", targetRefusal);
    to = { id: targetRow.id, saleNo: targetRow.saleNo };
  } else {
    // The same buyer, platform, currency, order number and date — and so the same frozen rate — and
    // nothing of the parcel's: no amounts, no shipping option, no packing supplies.
    to = await tx.sale.create({
      data: {
        collectionId,
        saleNo: await allocateEntityNumber(tx, collectionId, "sale"),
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
  // A packed copy stays packed, but the card it lay on is the source sale's (#3718).
  await tx.saleLineItem.updateMany({
    where: { saleLineId: { in: lineIds } },
    data: { packingCardId: null, packedSeq: null },
  });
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
export async function getSaleIssueIds(collectionId: string, saleId: string): Promise<string[]> {
  const rows = await collectionDb(collectionId).issueMember.findMany({
    where: {
      issue: { collectionId },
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
  /** Found damaged there (#3718); never together with either. */
  damaged: boolean;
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
  const rows = await collectionDb(collectionId).saleLineItem.findMany({
    where: { itemId: { in: items.map((i) => i.id) } },
    select: {
      itemId: true,
      packed: true,
      missingAt: true,
      damagedAt: true,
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
      ...(row ? packingMarks(row) : { packed: false, missing: false, damaged: false }),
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
  collectionId: string,
  lineId: string
): Promise<SaleCopyItem[]> {
  const line = await collectionDb(collectionId).saleLine.findUnique({
    where: { id: lineId, sale: { collectionId } },
    select: {
      sale: { select: { collection: { select: { ownerId: true } } } },
      items: { select: { itemId: true } },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale line not found or access denied.");
  }
  const ids = line.items.map((i) => i.itemId);
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, collectionId, {
    ids,
    pageSize: ids.length,
  });
  return withPacked(collectionId, items);
}

/** Every physical copy across a whole sale, enriched (with packed flag) for the packing view's
 * flat / by-issue stream. A sale is one buyer's order, so its copy count is inherently bounded. */
export async function listSaleCopies(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SaleCopyItem[]> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      collection: { select: { ownerId: true } },
      lines: { select: { items: { select: { itemId: true } } } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  const ids = sale.lines.flatMap((l) => l.items.map((i) => i.itemId));
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, collectionId, {
    ids,
    pageSize: ids.length,
  });
  return withPacked(collectionId, items);
}

/**
 * Where each of a sale's copies sits in its sold set (#2512): the offer set's own position for the
 * copy (#306) — null where the set was never hand-ordered, or names no offer (#2021) — and the stamp's
 * catalogue sort key, which orders the rest. What the buyer's order summary lists a set's copies by,
 * through `sortCopiesInSetOrder`. Ownership as {@link listSaleCopies}.
 */
export async function saleCopySetOrder(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<Map<string, { sortOrder: number | null; catalogSortKey: string | null }>> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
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
    throw new NotFoundError("Sale not found or access denied.");
  }
  const setIds = sale.lines.flatMap((l) => (l.offerSetId ? [l.offerSetId] : []));
  const positions =
    setIds.length === 0
      ? []
      : await collectionDb(collectionId).offerSetItem.findMany({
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
