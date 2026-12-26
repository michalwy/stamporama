import "server-only";
import { searchTextFilter } from "./search-fields";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { forgetRealizationRatios } from "./realization-ratio-cache";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import {
  allIn,
  bidStanding,
  ceilingOf,
  headroom,
  lotHasSignal,
  lotOutcome,
  maxBidWithin,
  summarizeAuctionSale,
  LOT_SIGNALS,
  type AuctionFees,
  type AuctionSaleSummary,
  type LotSignal,
} from "./auction-lot";
import { resolveLotRecommendations } from "./bid-recommendations";
import type { BidRecommendation } from "./bid-recommendation";
import {
  auctionLotLabelLine,
  emptyComposition,
  readAuctionLotLabelLines,
  valuateAuctionLotLines,
  type AuctionLotComposition,
  type AuctionLotLineInput,
  type AuctionLotLineItem,
} from "./auction-lines";
import { collidingLotIds, type AtRiskLine } from "./auction-duplicates";
import { lotHoldsCopies } from "./lot-line-holdings";
import {
  lineConditionCandidates,
  lineConditionLabel,
  normalizeLineCondition,
} from "./auction-line-condition";
import {
  offerUrlMatchClauses,
  platformOfferIdFromUrl,
  urlNamesPlatformOffer,
} from "./platform-offer-url";
import { childIsVariant, VARIANT_FLAG_SELECT } from "./variant-classification";
import { readCollectionAreas } from "./areas";
import { buildAreaVendorMaps, formatStampCN } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import { getOrFetchRate, getOrFetchRates } from "./exchange-rates";
import type { BaseCurrency } from "./currencies";
import { allocateEntityNumber } from "./platform/entity-numbers";
import { allocateItemNumbers } from "./holdings/copies";
import { createLeadingEntriesTx } from "./item-stamps";
import { ENTITY_NO_PREFIX, parseEntityNoSearch } from "./quick-jump";
import {
  AUCTION_SALE_SEARCH_FIELD_KEYS,
  type AuctionSaleSearchField,
} from "./auction-sale-search-fields";
import type { AuctionLotSearchField } from "./auction-lot-search-fields";
import { resolvePurchaseContact } from "./contacts";
import { rememberSellerAuctionPlatformTx } from "./contacts/contact-writes";
import { getModulePlatform } from "./module-platform";
import { ALLEGRO_PLATFORM_MODULE, captureModuleRules } from "./platform-modules";
import {
  auctionLotName,
  notStampsExpenseLabel,
  deriveAuctionLotLabel,
  deriveAuctionSaleName,
  isAuctionLotStatus,
  isAuctionSaleStatus,
  saleFinish,
  AUCTION_LOT_OUTCOMES,
  type AuctionLotOutcome,
  type AuctionLotStatus,
  type AuctionSaleFinish,
  type AuctionSaleStatus,
} from "./auction-rules";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import {
  CONFIRMED_API_REVIEW,
  lotReviewFields,
  nextApiReview,
  readApiReviewMark,
  type ApiReviewMark,
  type ApiReviewWrite,
} from "./auction-review";
import { roundAmount } from "./decimal-input";
import {
  orderTagSummaries,
  replaceAuctionLotTagsTx,
  TAG_SUMMARY_SELECT,
  type TagSummary,
} from "./tags";
import { setMoveSourceTx } from "./location-moves";
import type { TagEntry } from "./tag-entry";
import { tagFilterWhere, type TagFilterOpts } from "./tag-filter";
import { NotFoundError } from "./platform/not-found";

// Server-side domain logic for **auction tracking** (ADR-0021, #350–#352): a bidding watchlist with
// a fork at the end. `AuctionSale` ⊃ `AuctionLot` ⊃ `AuctionLotLine`, where the sale is one
// settlement with one seller — what ships in one parcel — and the lot carries the outcome.
//
// This module owns: the flat lot list that is the primary screen (§9) with its faceted counts, the
// sale list + sale detail read models, lot and sale create / edit / delete, the manual bid refresh
// that stamps `checkedAt`, and the **open-sale matching** that lets a lot be added by naming seller
// and platform rather than by picking a sale (#352). The pure vocabulary lives in `auction-rules.ts`
// and the arithmetic in `auction-lot.ts`; neither imports Prisma. All access is owner-scoped.
//
// Composition (`AuctionLotLine`, #353) is written here too, but everything about what it is *worth*
// lives in `auction-lines.ts`: the catalogue rules it reuses (unknown-variant rollup, format
// pricing) are the copy valuation's, and this module only hands the figures on. **Settlement** (#28)
// is here too, at the bottom: it is a transcription of these tables into `Purchase`/`PurchaseLot`
// and nothing more, so it borrows the same ownership guards rather than growing a module.

// ── Errors ──────────────────────────────────────────────────────────────────

export type AuctionBlockReason =
  | "no-seller"
  | "no-platform"
  | "no-sale"
  | "no-price"
  // Closing a lot (§4): it went for exactly the collector's own maximum, so the money alone cannot
  // say whether they won it — bid order did, and only they know it.
  | "tie-unresolved"
  | "bad-sale"
  | "bad-line"
  | "settled"
  | "has-lots"
  // A lot marked *not stamps* (#1624) refuses a line, and a lot holding lines refuses the mark: a
  // line is a stamp, so the two cannot both be true of one lot.
  | "not-stamps"
  | "has-lines"
  // Settlement (#28): the parcel's outcome is not fully recorded yet, and nothing was picked to go
  // into it. Distinct because the first is answered on the lots and the second in the dialog.
  | "unresolved"
  | "no-lots"
  // Settlement (#1623): a line in a lot going into the parcel still has its condition unknown or
  // one of several, and no condition was picked for it.
  | "condition-unsettled"
  // The agent API's add (#1627): the lot has no closing time of its own and its sale none to share.
  | "no-closing-time"
  // Capture (#355): no platform of this collection is marked as the marketplace the page came from.
  // Distinct from `no-platform`, which is a lot being written without one — here the collector named
  // nothing and nothing is missing from the page; a setting has simply not been made yet.
  | "no-platform-module";

/** Raised when an auction action is refused by a domain guard. `message` is user-facing; the server
 * action maps it to an `{ status: "error" }` response. */
export class AuctionActionBlockedError extends Error {
  readonly reason: AuctionBlockReason;
  constructor(reason: AuctionBlockReason, message: string) {
    super(message);
    this.name = "AuctionActionBlockedError";
    this.reason = reason;
  }
}

// ── Ownership helpers ───────────────────────────────────────────────────────

/** Resolve a sale the owner may act on, returning what every mutation guard needs. */
async function assertSaleOwner(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<{
  id: string;
  baseCurrency: string;
  status: string;
  purchaseId: string | null;
}> {
  const sale = await collectionDb(collectionId).auctionSale.findFirst({
    where: { id: saleId, collectionId, collection: { ownerId } },
    select: {
      id: true,
      status: true,
      purchaseId: true,
      collection: { select: { baseCurrency: true } },
    },
  });
  if (!sale) throw new NotFoundError("Auction sale not found");
  return { ...sale, baseCurrency: sale.collection.baseCurrency };
}

/** Resolve a lot the owner may act on, along with its sale. */
async function assertLotOwner(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<{
  id: string;
  auctionSaleId: string;
  status: string;
  notStamps: boolean;
  purchaseLotId: string | null;
  purchaseExpenseId: string | null;
}> {
  const lot = await collectionDb(collectionId).auctionLot.findFirst({
    where: { id: lotId, auctionSale: { collectionId, collection: { ownerId } } },
    select: {
      id: true,
      auctionSaleId: true,
      status: true,
      notStamps: true,
      purchaseLotId: true,
      purchaseExpenseId: true,
    },
  });
  if (!lot) throw new NotFoundError("Auction lot not found");
  return lot;
}

/** A lot already transcribed into a purchase (#28) is history: the purchase lot carries the price
 * that was actually paid, and rewriting the bid here would leave the two disagreeing. A *not stamps*
 * lot settles as an expense instead (#1624), and is frozen by it in exactly the same way. */
function assertLotEditable(lot: {
  purchaseLotId: string | null;
  purchaseExpenseId: string | null;
}): void {
  if (lot.purchaseLotId || lot.purchaseExpenseId) {
    throw new AuctionActionBlockedError(
      "settled",
      "This lot has been settled into a purchase. Edit the purchase instead, or undo the settlement first."
    );
  }
}

/** A line is a stamp, so a lot marked *not stamps* (#1624) takes none until the mark is removed. */
function assertHoldsStamps(lot: { notStamps: boolean }): void {
  if (lot.notStamps) {
    throw new AuctionActionBlockedError(
      "not-stamps",
      "This lot is marked as not stamps. Remove the mark before adding stamps to it."
    );
  }
}

/** Verify the seller (a contact) or the platform belongs to the collection before it is written onto
 * a sale. Both FKs are `Restrict`, so a cross-collection id would otherwise be caught only by the
 * database. */
async function assertContact(collectionId: string, id: string, role: "seller" | "platform"): Promise<void> {
  const found =
    role === "seller"
      ? await collectionDb(collectionId).contact.findFirst({ where: { id, collectionId }, select: { id: true } })
      : await collectionDb(collectionId).platform.findFirst({ where: { id, collectionId }, select: { id: true } });
  if (found) return;
  throw new AuctionActionBlockedError(
    role === "seller" ? "no-seller" : "no-platform",
    role === "seller" ? "Pick the seller this lot is being bought from." : "Pick the platform this lot is listed on."
  );
}

// ── Read models ─────────────────────────────────────────────────────────────

function money(value: Prisma.Decimal | null): string | null {
  return value == null ? null : value.toFixed(2);
}

/** One lot as the flat list renders it. Money is in the **sale's** currency throughout — a lot has
 * no currency of its own, because a settlement does. */
export interface AuctionLotListItem {
  id: string;
  saleId: string;
  saleName: string;
  saleStatus: AuctionSaleStatus;
  sellerId: string;
  sellerName: string;
  platformId: string;
  platformName: string;
  currency: string;
  /** The collection's base currency (#498), so a screen can label what {@link baseRate} converts to. */
  baseCurrency: string;
  /**
   * Rate from the sale's currency into the base one (#498).
   *
   * **One rate for the whole lot**, not a converted figure per amount: every number on a lot — bid,
   * ceiling, all-in, catalogue value, headroom — is in the sale's currency, and the screens compute
   * several of them from the fees as they are typed. A rate converts what is *on screen*; a
   * server-converted field would go stale the moment a bid was edited in place.
   *
   * The lot's **frozen** `fxRateToBase` where it has one — a recorded result keeps the rate of the
   * day it was recorded (ADR-0009 §4), since the whole worth of a lost lot is that it is a *dated*
   * price observation. The live rate otherwise. Null when the sale already trades in the base
   * currency, and null when no rate could be had — nothing here fails for want of a conversion.
   */
  baseRate: number | null;
  /** Ours, per collection (#432) — what the quick-jump box takes after `lot`. Always present. */
  auctionLotNo: number;
  /** The **house's** number for the lot, as typed in or captured. Optional and free to repeat. */
  lotNo: string | null;
  url: string | null;
  title: string | null;
  endsAt: Date;
  /** What the lot opened at, when the listing states one. A record only — it is never costed as a
   * bid, because a lot nobody has bid on costs nothing whatever it opens at. */
  startingPrice: string | null;
  currentBid: string | null;
  checkedAt: Date | null;
  /** What the collector has placed at the platform — a commitment, not an observation. */
  myBid: string | null;
  /** The ceiling **set apart** from the bid, as stored — null when the ceiling follows the bid
   * (#1515). What the lot is actually held to is {@link ceiling}. */
  maxBid: string | null;
  /** The ceiling the lot is held to: {@link maxBid} when one is set apart, else what {@link myBid}
   * costs all-in (`ceilingOf`, #1515). Every comparison on the row is made against this. */
  ceiling: string | null;
  /** Whether the ceiling was set apart from the bid — the row then shows it under the bid, and it
   * stays put when the bid changes until it is cleared. */
  ceilingSetApart: boolean;
  /** How the ceiling set apart was reached, when the agent API set it with a note (#1627) — the
   * condition and certificate a recommendation assumed. Null without one, and whenever the ceiling
   * follows the bid: a note explains {@link maxBid} and is cleared with it. */
  ceilingNote: string | null;
  finalPrice: string | null;
  /** Where the lot is in its life, as recorded: `open | closed | cancelled`. */
  status: AuctionLotStatus;
  /** Who bid first, and only meaningful when `finalPrice` equals `myBid`. Carried so the row can
   * offer the tie question back for correction; it decides {@link outcome} in that one case. */
  wonTie: boolean | null;
  /** How the bidding went: `pending | won | lost | observed | cancelled`. **Derived on every read**
   * from `myBid` against `finalPrice` (ADR-0021 §4), never stored — the money is the record, and a
   * status kept in step by hand is a status that can contradict it. */
  outcome: AuctionLotOutcome;
  /**
   * What to call a lot the collector never named, derived from what it holds (#353) — collapsed
   * catalogue numbers and the issue, e.g. `1-12 · Definitives (1950)`.
   *
   * **Derived on every read, never stored.** Unlike an offer's title (#209/#365) this one is never
   * published anywhere: it is read on our own screens only, and a lot is described line by line, so
   * a stored value would freeze on the first stamp and then disagree with the rest. Null until
   * something has been described, which is where every lot starts.
   */
  derivedTitle: string | null;
  notes: string | null;
  /**
   * What the costed figure (`finalPrice` when the lot closed, else `currentBid`) actually costs
   * once the seller's premium is added — **without shipping**. Shipping belongs to the parcel, not
   * the lot: adding it to every row would charge it once per lot the moment two lots are open with
   * the same seller. The sale's own total adds it once ({@link AuctionSaleListItem.summary}).
   */
  allIn: string | null;
  /** Where the collector stands: `leading` while their placed bid still covers the price, `outbid`
   * once it does not, null when either figure is missing. **Derived on every read**, never stored —
   * a flag would be wrong the moment the price moved. */
  standing: "leading" | "outbid" | null;
  /** The highest hammer price whose all-in cost still fits inside the ceiling — what a bid should
   * actually be placed at, since the ceiling is an all-in figure and a bid box is not. Null without
   * a ceiling, or when the fees alone already exceed it. */
  bidRoom: string | null;
  /** Whether {@link allIn} has passed the collector's ceiling. Null when either is unrecorded — the
   * ceiling is set against the all-in cost, so comparing it to the hammer price would under-report
   * (ADR-0021 §6). */
  overCeiling: boolean | null;
  /** What the bid the collector placed would cost all-in — the figure their ceiling is actually
   * about. Same rule as {@link allIn}: premium only, shipping belongs to the parcel. */
  myAllIn: string | null;
  /** The same comparison for the bid the collector **placed**: whether what they committed would,
   * all-in, cost more than the lot is worth to them. A different fact from {@link overCeiling} — the
   * price running past the ceiling is the market's doing, this one is theirs, and only this one can
   * be taken back. Null when either figure is unrecorded. */
  myBidOverCeiling: boolean | null;
  /** Composition lines entered so far (#353). Zero is the normal state while bidding. */
  lineCount: number;
  /** Some line of the lot is of a stamp the collection already has at that line's condition — held,
   *  or bought and on the way (#2543). What the mark on a collapsed lot's header says, so a closed
   *  lot holding something you have is not missed. */
  holdsCopies: boolean;
  /** The lot is **not stamps** (#1624) — literature, an accessory. It then has no lines, is never
   * *Not described*, carries no value or recommendation, and a won one settles as an expense. */
  notStamps: boolean;
  /** What a *not stamps* lot is, when the collector said. Null on every other lot. */
  notStampsDescription: string | null;
  /**
   * What the lot's composition is worth at catalogue, in the **sale's currency** (#353).
   *
   * Null when nothing has been entered, or when nothing entered carries a price — never `0.00`,
   * which would make the headroom below read as a catastrophic overbid on a lot nobody has priced.
   */
  catalogValue: string | null;
  /**
   * The top of the catalogue value's range when a line's condition is not settled (#1623), shown
   * as *from–to* beside {@link catalogValue}, which is the low end. Null when the value is one
   * figure. Nothing is bid from or compared against it — the low end is the cautious one.
   */
  catalogValueHigh: string | null;
  /** The value leans on a lowest-variant estimate (#238) — *inferred, not recorded*, and rendered
   * with the same `~` + italics vocabulary the issue list uses. */
  catalogUncertain: boolean;
  /** Priced lines whose figure is read from an older catalogue edition (#3070), and how many lines
   *  are priced at all — the marker's count and what it is out of. */
  catalogOlderEditionLines: number;
  catalogPricedLines: number;
  /** Lines whose condition is unknown or one of several (#1623). */
  unsettledLineCount: number;
  /** The lot is **condition to settle** (#1623): some line's condition is unknown or one of several,
   * so its figures are ranges, and it cannot be settled into a purchase until each line has one. */
  conditionToSettle: boolean;
  /** Those lines, named, with the conditions each may be in — what the agent's watchlist reports
   * (#1623). `unknown` lines may be in any of the collection's conditions and list none. */
  unsettledLines: { stamp: string; possibleConditions: string[]; unknown: boolean }[];
  /**
   * The highest hammer price whose all-in cost still fits inside {@link catalogValue} — what
   * *Bid catalogue value* (#371) actually places.
   *
   * The same inverse {@link bidRoom} applies to a ceiling, and for the same reason: catalogue value
   * is an **all-in** figure (it is exactly what {@link headroom} subtracts the all-in cost from),
   * while a platform's bid box takes a hammer price. Bidding the catalogue figure itself would
   * overshoot it by the premium on every lot. Null without a composition value, and null when the
   * fees alone already exceed it.
   */
  catalogBidRoom: string | null;
  /**
   * What the lot is worth **bidding** — floor, fair and walk-away, each all-in with the hammer
   * price that fits inside it (#511; ADR-0029 §3, §5).
   *
   * A different question from {@link catalogValue}, which is why both are on the row: the catalogue
   * says what the contents list at, this says what recorded results suggest paying for them. Null
   * for a lot with no composition — there is nothing to recommend about a lot nobody has described,
   * exactly as `lotNeedsComposition` (#442) already says.
   *
   * Present but **fully null inside** when a composition was entered and nothing in it could be
   * anchored; the counts on it are what the popover reads to say why.
   */
  recommendation: BidRecommendation | null;
  /** Lines with no catalogue price at their condition × format. Surfaced rather than hidden: a
   * total that silently omits half the lot looks complete. */
  unpricedLineCount: number;
  /** Lines priced in a currency with no rate into the sale's — they exist and cannot be counted. */
  unconvertibleLineCount: number;
  /**
   * `catalogValue − allIn`: what is left over if the lot is taken at the price it stands at.
   *
   * Measured against the all-in cost, never the hammer price — a ceiling set against the hammer
   * price alone systematically overpays on cheap lots, where the premium is a large share of what
   * leaves the bank account. Like {@link allIn} it carries **premium only**: shipping belongs to the
   * parcel and the sale's own total adds it once ({@link AuctionSaleSummary.headroom}).
   */
  headroom: string | null;
  /** {@link headroom} at the top of the catalogue range (#1623); null when the value is one figure. */
  headroomHigh: string | null;
  /**
   * The seller's premium as the sale carries it (ADR-0021 §1) — percentage and flat fee.
   *
   * Shipped on the row because the *Mine* and *Ceiling* columns are edited **from either side**: a
   * figure typed as an all-in cost is converted back into the hammer price that is stored, and one
   * typed as a bid into the all-in valuation that is. That is the same `allIn` / `maxBidWithin`
   * arithmetic this module applies, run over what is on screen — not a second implementation.
   */
  premiumPercent: string | null;
  premiumFixed: string | null;
  /** Whether the lot has been transcribed into a purchase (#28) — as a lot, or as an expense when it
   * is *not stamps* (#1624) — it is then read-only here. */
  settled: boolean;
  /** The collector's own labels on the lot (#1625), in the dictionary's order. Nothing inherited
   *  from the sale, and the empty list is the normal case. */
  tags: TagSummary[];
  /**
   * The *to review* marker (#1626): what the agent API created or changed on this lot since the
   * collector last confirmed it, or null when nothing waits. Set by API writes only and cleared by
   * *Confirm* only — see `auction-review.ts`.
   */
  apiReview: ApiReviewMark | null;
  createdAt: Date;
}

const LOT_SELECT = {
  id: true,
  auctionLotNo: true,
  lotNo: true,
  url: true,
  title: true,
  endsAt: true,
  startingPrice: true,
  currentBid: true,
  checkedAt: true,
  myBid: true,
  maxBid: true,
  ceilingNote: true,
  finalPrice: true,
  fxRateToBase: true,
  status: true,
  wonTie: true,
  notes: true,
  notStamps: true,
  notStampsDescription: true,
  purchaseLotId: true,
  purchaseExpenseId: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewFields: true,
  createdAt: true,
  auctionSale: {
    select: {
      id: true,
      name: true,
      status: true,
      currency: true,
      premiumPercent: true,
      premiumFixed: true,
      sellerId: true,
      platformId: true,
      seller: { select: { name: true } },
      platform: { select: { name: true } },
    },
  },
  _count: { select: { lines: true } },
  tags: TAG_SUMMARY_SELECT,
} satisfies Prisma.AuctionLotSelect;

type LotRow = Prisma.AuctionLotGetPayload<{ select: typeof LOT_SELECT }>;

function toLotListItem(
  row: LotRow,
  baseCurrency: string,
  composition?: AuctionLotComposition,
  recommendation?: BidRecommendation
): AuctionLotListItem {
  const sale = row.auctionSale;
  const status = (isAuctionLotStatus(row.status) ? row.status : "open") as AuctionLotStatus;
  const outcome = lotOutcome({
    status,
    myBid: money(row.myBid),
    finalPrice: money(row.finalPrice),
    wonTie: row.wonTie,
  });
  const costed = row.finalPrice ?? row.currentBid;
  const fees = {
    premiumPercent: money(sale.premiumPercent),
    premiumFixed: money(sale.premiumFixed),
  };
  const allInValue = allIn(money(costed), fees);
  // What the collector's own bid would cost if it took the lot — the figure their ceiling is
  // actually about, and the only one they can still do something about.
  const myAllIn = allIn(money(row.myBid), fees);
  // The ceiling as it is held (#1515): set apart, else following the bid.
  const ceiling = ceilingOf({ myBid: money(row.myBid), maxBid: money(row.maxBid) }, fees);
  return {
    id: row.id,
    saleId: sale.id,
    saleName: sale.name,
    saleStatus: (isAuctionSaleStatus(sale.status) ? sale.status : "open") as AuctionSaleStatus,
    sellerId: sale.sellerId,
    sellerName: sale.seller.name,
    platformId: sale.platformId,
    platformName: sale.platform.name,
    currency: sale.currency,
    baseCurrency,
    // The frozen rate is the lot's own answer and needs no lookup; the live one is filled in by
    // `attachBaseRates`, in one batch per currency for the whole page.
    baseRate: row.fxRateToBase === null ? null : Number(row.fxRateToBase),
    auctionLotNo: row.auctionLotNo,
    lotNo: row.lotNo,
    url: row.url,
    title: row.title,
    endsAt: row.endsAt,
    startingPrice: money(row.startingPrice),
    currentBid: money(row.currentBid),
    checkedAt: row.checkedAt,
    myBid: money(row.myBid),
    maxBid: money(row.maxBid),
    ceiling,
    ceilingSetApart: row.maxBid !== null,
    ceilingNote: row.maxBid !== null ? row.ceilingNote : null,
    finalPrice: money(row.finalPrice),
    status,
    wonTie: row.wonTie,
    outcome,
    derivedTitle: deriveAuctionLotLabel((composition?.lines ?? []).map(auctionLotLabelLine)),
    notes: row.notes,
    allIn: allInValue,
    standing: bidStanding(money(row.myBid), money(row.currentBid)),
    // Shipping is left out here for the same reason `allIn` leaves it out of a row: it belongs to
    // the parcel, and a bid is placed on one lot.
    bidRoom: maxBidWithin(ceiling, fees),
    overCeiling: allInValue !== null && ceiling !== null ? Number(allInValue) > Number(ceiling) : null,
    myAllIn,
    myBidOverCeiling: myAllIn !== null && ceiling !== null ? Number(myAllIn) > Number(ceiling) : null,
    lineCount: row._count.lines,
    holdsCopies: lotHoldsCopies(composition?.lines ?? []),
    notStamps: row.notStamps,
    notStampsDescription: row.notStampsDescription,
    catalogValue: composition?.catalogValue ?? null,
    catalogValueHigh: composition?.catalogValueHigh ?? null,
    catalogUncertain: composition?.uncertain ?? false,
    catalogOlderEditionLines: composition?.olderEditionLines ?? 0,
    catalogPricedLines: composition
      ? composition.lineCount - composition.unpricedLines - composition.markedLines - composition.unconvertibleLines
      : 0,
    unsettledLineCount: composition?.unsettledLines ?? 0,
    conditionToSettle: (composition?.unsettledLines ?? 0) > 0,
    unsettledLines: (composition?.lines ?? [])
      .filter((line) => line.conditionUnsettled)
      .map((line) => ({
        stamp: [line.catalogLabel, line.stampName].filter(Boolean).join(" ") || "Unnamed stamp",
        possibleConditions:
          line.possibleConditionIds.length === 0
            ? []
            : line.conditions.map((c) => c.conditionAbbreviation || c.conditionName),
        unknown: line.possibleConditionIds.length === 0,
      })),
    // Same inverse, same fees, same omission of shipping as `bidRoom` above — catalogue value is an
    // all-in figure and a bid box is not.
    catalogBidRoom: maxBidWithin(composition?.catalogValue ?? null, fees),
    recommendation: recommendation ?? null,
    unpricedLineCount: composition?.unpricedLines ?? 0,
    unconvertibleLineCount: composition?.unconvertibleLines ?? 0,
    // Against the same costed figure `allIn` used — the settled price once the lot closed, else the
    // last observed bid — so the two figures on the row are always about the same money.
    headroom: headroom(composition?.catalogValue ?? null, money(costed), fees),
    headroomHigh:
      composition?.catalogValueHigh == null
        ? null
        : headroom(composition.catalogValueHigh, money(costed), fees),
    premiumPercent: fees.premiumPercent,
    premiumFixed: fees.premiumFixed,
    settled: row.purchaseLotId !== null || row.purchaseExpenseId !== null,
    tags: orderTagSummaries(row.tags),
    apiReview: readApiReviewMark(row),
    createdAt: row.createdAt,
  };
}

/**
 * Fill each item's `baseRate` with the live rate from its own currency into the base one (#498).
 *
 * Structural rather than typed to the two list items, because it serves both — a sale and its lots
 * are converted the same way, and the sale detail hands it one array of each.
 *
 * A rate already set is **left alone**: that is a lot's frozen `fxRateToBase`, and a recorded
 * result keeps the rate of its own day. Distinct currencies are fetched in one batch, and a lookup
 * that fails (nothing cached, offline) leaves the rate null rather than breaking the screen — the
 * same best-effort rule the offers list follows (#208).
 */
async function attachBaseRates(
  collectionId: string,
  baseCurrency: string,
  items: { currency: string; baseRate: number | null }[]
): Promise<void> {
  const currencies = [
    ...new Set(items.filter((i) => i.baseRate === null && i.currency !== baseCurrency).map((i) => i.currency)),
  ];
  if (currencies.length === 0) return;
  let rates: Map<string, { rate: number }>;
  try {
    rates = await getOrFetchRates(collectionId, baseCurrency as BaseCurrency, currencies);
  } catch {
    return;
  }
  for (const item of items) {
    if (item.baseRate !== null || item.currency === baseCurrency) continue;
    item.baseRate = rates.get(item.currency)?.rate ?? null;
  }
}

/**
 * Catalogue values for a whole page of lots in **one** valuation pass (#353).
 *
 * Lots with no composition are left out of the query altogether — that is most of them while a
 * watchlist is being worked — and the rest are valued together, so the format-factor rows and the
 * area tree are loaded once for the page rather than once per row.
 */
async function compositionsFor(
  collectionId: string,
  rows: { id: string; _count: { lines: number } }[]
): Promise<Map<string, AuctionLotComposition>> {
  const withLines = rows.filter((r) => r._count.lines > 0).map((r) => r.id);
  if (withLines.length === 0) return new Map();
  return valuateAuctionLotLines(collectionId, withLines);
}

/**
 * What each lot of a page is worth **bidding** (#511), over the compositions just valued for it.
 *
 * One resolve for the whole page — one market read, one ratio load, one ownership count — on the
 * same argument `compositionsFor` above makes about the valuation pass, and the one ADR-0029 §10
 * accepts in place of a stored recommendation table. Lots with no composition never enter it.
 *
 * Best-effort: a recommendation is an extra column on a screen whose other figures are the record,
 * so a market read or a rate lookup that fails leaves the rows without one rather than failing the
 * list. That is the same rule `attachBaseRates` follows one function above.
 */
async function recommendationsFor(
  collectionId: string,
  rows: LotRow[],
  compositions: Map<string, AuctionLotComposition>
): Promise<Map<string, BidRecommendation>> {
  if (compositions.size === 0) return new Map();
  const feesByLot = new Map(
    rows.map((row) => [
      row.id,
      {
        premiumPercent: money(row.auctionSale.premiumPercent),
        premiumFixed: money(row.auctionSale.premiumFixed),
      } satisfies AuctionFees,
    ])
  );
  try {
    return await resolveLotRecommendations(
      collectionId,
      rows.map((row) => row.id),
      compositions,
      (lotId) => feesByLot.get(lotId) ?? {}
    );
  } catch {
    return new Map();
  }
}

/** The closing-time window a list is narrowed to (#351). `ended` is the one that earns its keep: a
 * lot whose moment has gone by is deliberately muted on the list — there is nothing to react to —
 * so this is how the collector goes and finds them to record what happened. */
export type AuctionClosingWindow = "ended" | "today" | "week";

/** The tag filter (#1625) rides on {@link TagFilterOpts}' own two fields — `tagIds` and `tagMode` —
 *  so the lots list reads it exactly as the Issues, Stamps and Copies lists do. */
export interface AuctionLotFilters extends TagFilterOpts {
  /** How the bidding went — **derived**, so this is a set of predicates over the money rather than
   * one column (see {@link outcomeWhere}). The list filters by outcome and not by the recorded
   * lifecycle because that is what the collector is looking for: "what did I win", "what did I only
   * watch". `open | closed | cancelled` is bookkeeping and never appears as a chip. */
  outcome?: AuctionLotOutcome;
  /** Include lots that are **done** — won, lost, observed, cancelled (#504). Off by default: the
   * watchlist is a list of things still to do, and a lot that has been resolved is filed, not
   * pending. The offers list hides its closed listings on exactly this rule (#245). Ignored when an
   * explicit `outcome` is chosen — picking "Won" is asking for closed lots. */
  includeClosed?: boolean;
  closing?: AuctionClosingWindow;
  /** A **derived** state (`auction-lot.ts`) rather than a stored one — outbid, over ceiling, still
   * biddable. Resolved to ids in memory before the page query, exactly as the offers list resolves
   * its needs-action overlay (ADR-0013 §4): the comparison spans two tables and some arithmetic,
   * which no `where` can express, and a watchlist is small enough to walk. */
  signal?: LotSignal;
  /** Only lots still waiting to be described (#442) — no composition lines, and not cancelled.
   * Expressible as a `where` (unlike a signal) because it asks nothing of the arithmetic: it is a
   * relation being empty, which is exactly what the badge on the row reads off `lineCount`. */
  undescribed?: boolean;
  /** Only lots whose condition is still to settle (#1623) — some line unknown or one of several.
   * A relation test like {@link undescribed}, so a `where` rather than a derived id list. */
  conditionToSettle?: boolean;
  /** Only lots holding a stamp another lot **being won** also holds (#369). Derived like a signal
   * and for the same reason — it is a comparison across lots' compositions, which no `where` can
   * express — and hard matches only, so the chip means "on course to buy this twice" rather than
   * "related to something else in the list". */
  duplicate?: boolean;
  /** Only lots carrying the *to review* marker (#1626) — written through the agent API and not yet
   * confirmed. A stored column, so an ordinary `where`. It narrows under the hide-closed default
   * like every other filter here; a sale's own screen shows its closed lots and their markers. */
  toReview?: boolean;
  /** Only lots **won and not yet purchased** (#1812) — closed with the collector winning, and neither
   * transcribed into a purchase nor settled as an expense. It names its outcome itself, so like an
   * explicit `outcome` it stands in for the hide-closed default rather than narrowing under it: the
   * set is closed lots by definition, and the default would leave it empty. */
  notPurchased?: boolean;
  /** Free text the list is narrowed to (#484): the lot's title, its notes, the house's lot number or
   * its URL, the lot's own short number, and the sale / seller / platform it belongs to. Composes
   * with every other filter rather than replacing them. */
  search?: string;
  /** The fields {@link search} matches, when the collector has narrowed it beside the box (#2244);
   * absent is every field. Only the lot list's box sends it — the agent API reads them all. A
   * `#12` search is the lot's own number whatever is here. */
  searchFields?: AuctionLotSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  sellerId?: string;
  platformId?: string;
  saleId?: string;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedAuctionLotsResult {
  items: AuctionLotListItem[];
  nextCursor: string | null;
}

/** The lot list's `where`, shared by the list and its faceted counts so the two can never disagree
 * (the `offerListWhere` pattern). `derivedIds` is the resolved id list for the derived filters —
 * already **intersected** by {@link resolveDerivedIds} when more than one is selected. */
function lotListWhere(
  collectionId: string,
  filters: AuctionLotFilters,
  derivedIds?: string[]
): Prisma.AuctionLotWhereInput {
  // Every narrowing goes into one `AND` list rather than onto the object as sibling keys. Several of
  // them touch `status` — the outcome predicates and the undescribed rule both do — and as sibling
  // keys the later one would silently overwrite the earlier instead of narrowing it.
  const and: Prisma.AuctionLotWhereInput[] = [];
  // An explicit outcome wins; otherwise the list is the watchlist and closed lots stay out of it
  // unless the collector opted in (#504). A sale's own lots are exempt — that screen is the
  // settlement of one parcel, where a won lot is the entire point.
  if (filters.outcome) and.push(outcomeWhere(collectionId, filters.outcome));
  else if (!filters.includeClosed && !filters.saleId && !filters.notPurchased)
    and.push(outcomeWhere(collectionId, "pending"));
  if (filters.notPurchased) and.push(outcomeWhere(collectionId, "won"), NOT_PURCHASED_WHERE);
  if (filters.undescribed) and.push(UNDESCRIBED_WHERE);
  if (filters.conditionToSettle) and.push(CONDITION_TO_SETTLE_WHERE);
  if (filters.toReview) and.push(TO_REVIEW_WHERE);
  // Its own `AND` entry rather than a sibling key, for the same reason: the search is an `OR` over
  // several columns, and a second `OR` on the object would replace the outcome's rather than narrow
  // alongside it.
  if (filters.search?.trim()) and.push(lotSearchWhere(filters.search, filters.searchFields, filters.searchExact));
  // The collector's own labels (#1625) — `tag-filter.ts`' one spelling, an `AND` entry of its own
  // for the reason the search above is: *all* is an `AND`, *no tags* an `OR`, and either as a sibling
  // key would collide with the outcome's.
  const tagged = tagFilterWhere(filters);
  if (tagged) and.push(tagged);

  return {
    ...(derivedIds ? { id: { in: derivedIds } } : {}),
    auctionSale: {
      collectionId,
      ...(filters.sellerId ? { sellerId: filters.sellerId } : {}),
      ...(filters.platformId ? { platformId: filters.platformId } : {}),
    },
    ...(filters.saleId ? { auctionSaleId: filters.saleId } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
    ...closingWhere(filters.closing),
  };
}

/**
 * `lotOutcome` restated as a `where` — the same rules the row's chip is drawn from, in SQL.
 *
 * Two implementations of one rule is exactly the kind of thing that drifts, and it is accepted here
 * for a specific reason: the alternative is loading every lot to filter it in memory, which is what
 * a *signal* has to do (the arithmetic spans two tables) and what an outcome pointedly does not —
 * every figure it reads sits on the row. `tests/unit/auction-lot.test.ts` pins the arithmetic and
 * `tests/integration/auction-tracking.test.ts` pins these against it.
 *
 * Comparing `finalPrice` to `myBid` is a **column-to-column** comparison, which is why the field
 * references are here rather than a plain value.
 */
function outcomeWhere(collectionId: string, outcome: AuctionLotOutcome): Prisma.AuctionLotWhereInput {
  const mine = collectionDb(collectionId).auctionLot.fields.myBid;
  switch (outcome) {
    case "pending":
      return { status: "open" };
    case "cancelled":
      return { status: "cancelled" };
    // No bid was ever placed: the lot was tracked to record what it fetched.
    case "observed":
      return { status: "closed", myBid: null };
    case "won":
      return {
        status: "closed",
        myBid: { not: null },
        finalPrice: { not: null },
        OR: [
          { finalPrice: { lt: mine } },
          // A tie is a win only when the collector said so at closing.
          { finalPrice: { equals: mine }, wonTie: true },
        ],
      };
    case "lost":
      return {
        status: "closed",
        myBid: { not: null },
        OR: [
          // Legacy rows only: bid, and the result was never seen. ADR-0021 §5 files these as lost,
          // and closing can no longer create one.
          { finalPrice: null },
          { finalPrice: { gt: mine } },
          // Includes `wonTie` null, which reads as lost exactly as `lotOutcome` has it.
          { finalPrice: { equals: mine }, NOT: { wonTie: true } },
        ],
      };
  }
}

/**
 * The `where` fragment for the lot list's search box (#484). Case-insensitive substring, over the
 * things a collector knows a lot by:
 *
 * - what it is called — its own `title`, and its `notes`, which is where the description of an
 *   untitled marketplace lot usually ends up;
 * - the **house's** lot number and the listing `url`, which are how a lot is referred to away from
 *   this app (for a captured Allegro listing `lotNo` is the offer id, #355);
 * - **our** short lot number (#432), a bare integer or behind a `#` like every other list that
 *   supports one — matched *in addition to* the text, since `12` is also a perfectly good house
 *   number;
 * - the sale it settles in, and that sale's seller and platform, so "philasearch" or a house's name
 *   narrows the flat list to that parcel without going through the selects.
 *
 * Deliberately **not** the composition: what a lot contains is searched on the copies and stamps
 * lists, and a lot list narrowed by a stamp name would answer a question the row cannot show.
 *
 * `fields` is the collector's narrowing of it, ticked beside the box (#2244); absent is every one.
 * `#12` is read before the fields and is that lot alone, whatever is ticked — the copy number's
 * rule (#2136) — while a bare `12` is the lot's number only with *Lot number* ticked.
 */
function lotSearchWhere(
  search: string,
  fields?: readonly AuctionLotSearchField[],
  exact?: boolean
): Prisma.AuctionLotWhereInput {
  const s = search.trim();
  if (s.startsWith(ENTITY_NO_PREFIX)) {
    const ownNo = parseEntityNoSearch(s);
    if (ownNo !== null) return { auctionLotNo: ownNo };
  }
  const ticked = fields ? new Set(fields) : null;
  const on = (field: AuctionLotSearchField) => !ticked || ticked.has(field);
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const text = searchTextFilter(s, exact);
  const or: Prisma.AuctionLotWhereInput[] = [];
  if (on("titleNotes")) or.push({ title: text }, { notes: text });
  if (on("houseLotNo")) or.push({ lotNo: text });
  if (on("listingUrl")) or.push({ url: text });
  if (on("lotNo")) {
    const auctionLotNo = parseEntityNoSearch(s);
    if (auctionLotNo !== null) or.push({ auctionLotNo });
  }
  if (on("sale"))
    or.push(
      { auctionSale: { name: text } },
      { auctionSale: { seller: { name: text } } },
      { auctionSale: { platform: { name: text } } }
    );
  // Only *Lot number* ticked and text that is no number: nothing can match, said outright rather
  // than left to how an empty `OR` happens to read.
  return or.length > 0 ? { OR: or } : { id: { in: [] } };
}

/** The stored side of `lotNeedsComposition` (#442), kept beside the `where` it is spliced into so
 * the filter and the row's badge state one rule twice rather than two rules once. */
const UNDESCRIBED_WHERE: Prisma.AuctionLotWhereInput = {
  lines: { none: {} },
  status: { not: "cancelled" },
  notStamps: false,
};

/** The stored side of the *condition to settle* marker (#1623): a line with no settled condition,
 * which is what the row's badge reads off its composition. */
const CONDITION_TO_SETTLE_WHERE: Prisma.AuctionLotWhereInput = {
  lines: { some: { conditionId: null } },
};
/** A lot carrying the *to review* marker (#1626): `apiReviewAt` is null exactly when there is none. */
const TO_REVIEW_WHERE: Prisma.AuctionLotWhereInput = { apiReviewAt: { not: null } };
/** The stored side of a lot being **settled** — the row's `settled` read the other way round (#1812):
 * a won lot becomes a purchase lot, or an expense when it is not stamps (#1624). */
const NOT_PURCHASED_WHERE: Prisma.AuctionLotWhereInput = {
  purchaseLotId: null,
  purchaseExpenseId: null,
};

/** The rows a signal is computed over: every live lot the rest of the filters admit. Bounded by
 * what one person is currently bidding on, and each row is a handful of numbers. */
const SIGNAL_SELECT = {
  id: true,
  status: true,
  endsAt: true,
  currentBid: true,
  myBid: true,
  maxBid: true,
  auctionSale: { select: { premiumPercent: true, premiumFixed: true } },
} satisfies Prisma.AuctionLotSelect;

/** Which lots carry each signal, under everything else selected. One pass, so the list's own filter
 * and every chip's count come from the same reading of the same rows. */
async function resolveSignals(
  collectionId: string,
  filters: AuctionLotFilters
): Promise<Record<LotSignal, string[]>> {
  const rows = await collectionDb(collectionId).auctionLot.findMany({
    // A signal only says something about a lot still in play, so the candidate set is that.
    where: lotListWhere(collectionId, { ...filters, signal: undefined, outcome: "pending" }),
    select: SIGNAL_SELECT,
  });
  const now = new Date();
  const out = Object.fromEntries(LOT_SIGNALS.map((s) => [s, [] as string[]])) as Record<
    LotSignal,
    string[]
  >;
  for (const row of rows) {
    const input = {
      status: "open" as const,
      endsAt: row.endsAt,
      currentBid: money(row.currentBid),
      myBid: money(row.myBid),
      maxBid: money(row.maxBid),
      fees: {
        premiumPercent: money(row.auctionSale.premiumPercent),
        premiumFixed: money(row.auctionSale.premiumFixed),
      },
    };
    for (const signal of LOT_SIGNALS) {
      if (lotHasSignal(signal, input, now)) out[signal].push(row.id);
    }
  }
  return out;
}

/**
 * Every selected **derived** filter resolved to one id list, or undefined when none is selected.
 *
 * Two of them exist now — the signal and the duplicate chip (#369) — and both have to be walked in
 * memory rather than expressed as a `where`. Selecting both means *both*, so the lists are
 * intersected here: as two separate `id: { in: … }` keys they would overwrite each other and the
 * page would quietly answer the wrong question.
 *
 * An empty array is a real answer — "nothing matches" — and is kept distinct from undefined, which
 * is "this was not asked".
 */
async function resolveDerivedIds(
  collectionId: string,
  filters: AuctionLotFilters
): Promise<string[] | undefined> {
  const lists = await Promise.all([
    filters.signal
      ? resolveSignals(collectionId, filters).then((bySignal) => bySignal[filters.signal!])
      : null,
    filters.duplicate ? atRiskLotLines(collectionId).then(collidingLotIds) : null,
  ]);
  const selected = lists.filter((l): l is string[] => l !== null);
  if (selected.length === 0) return undefined;
  return selected.reduce((a, b) => {
    const keep = new Set(b);
    return a.filter((id) => keep.has(id));
  });
}

/** `endsAt` bounds for a closing window, read against the server's clock. The client cannot supply
 * the boundary: it would then differ between two open tabs and between the list and its counts. */
function closingWhere(window: AuctionClosingWindow | undefined): Prisma.AuctionLotWhereInput {
  if (!window) return {};
  const now = new Date();
  if (window === "ended") return { endsAt: { lt: now } };
  const days = window === "today" ? 1 : 7;
  return { endsAt: { gte: now, lte: new Date(now.getTime() + days * 24 * 60 * 60 * 1000) } };
}

/**
 * Order for a given outcome selection, and the one place the list's reading order is decided.
 *
 * A watchlist is scanned by **closing time**, so lots still in play come soonest-first: that is the
 * daily job, and the lot at the top is the one to look at. A finished selection is history, so it
 * reads most-recently-closed first. With no outcome chosen at all the two orders contradict each
 * other — a lot closing in six months would sit above one closing tonight — so the mixed list falls
 * back to newest-tracked first, which is meaningful for both halves.
 *
 * Since #504 the default selection is no longer mixed: with nothing chosen the list holds open lots
 * alone, so it reads as the watchlist it is. Only "Show closed" brings the mixed case back.
 */
function lotOrderBy(filters: AuctionLotFilters): Prisma.AuctionLotOrderByWithRelationInput[] {
  // The `id` comes last in every order (#3594): a house closes a whole session at one time, and rows
  // equal in the order have no place of their own, so two pages could both show a lot, or neither.
  const soonestFirst = [{ endsAt: "asc" as const }, { id: "asc" as const }];
  const latestFirst = [{ endsAt: "desc" as const }, { id: "desc" as const }];
  // A window of lots that have already closed is history, whatever became of them: most recent first.
  if (filters.closing === "ended") return latestFirst;
  // Any other window is entirely in the future, so the soonest is the one to deal with.
  if (filters.closing) return soonestFirst;
  // Won lots still to be paid for and turned into a purchase (#1812) are a backlog, and the one that
  // closed longest ago is the most overdue — so oldest first, whatever outcome is also selected.
  if (filters.notPurchased) return soonestFirst;
  if (filters.outcome === "pending") return soonestFirst;
  if (filters.outcome) return latestFirst;
  if (!filters.includeClosed && !filters.saleId) return soonestFirst;
  return [{ createdAt: "desc" }, { id: "desc" }];
}

/** Which lots a selection holds, in which order: the one `where` and `orderBy` every reader of the
 * list's rows takes, so none of them can show another set. Null when a derived filter admits none.
 *
 * A derived filter is resolved to ids first and then paginated as an ordinary `where`, so a page
 * never costs more than the lots it shows. */
async function lotSelection(collectionId: string, filters: AuctionLotFilters) {
  const derivedIds = await resolveDerivedIds(collectionId, filters);
  if (derivedIds?.length === 0) return null;
  return { where: lotListWhere(collectionId, filters, derivedIds), orderBy: lotOrderBy(filters) };
}

/** The flat list of lots across all sales — the primary auction screen (ADR-0021 §9). Offset-
 * paginated for the shared infinite scroll, exactly like the offers list. */
export async function listAuctionLots(
  ownerId: string,
  collectionId: string,
  filters: AuctionLotFilters = {}
): Promise<PaginatedAuctionLotsResult> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const selection = await lotSelection(collectionId, filters);
  if (!selection) return { items: [], nextCursor: null };

  const rows = await collectionDb(collectionId).auctionLot.findMany({
    ...selection,
    take: pageSize + 1,
    skip: offset,
    select: LOT_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const compositions = await compositionsFor(collectionId, page);
  const recommendations = await recommendationsFor(collectionId, page, compositions);
  const items = page.map((row) =>
    toLotListItem(row, baseCurrency, compositions.get(row.id), recommendations.get(row.id))
  );
  await attachBaseRates(collectionId, baseCurrency, items);
  return {
    items,
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/** A lot as a row that only **names it and opens it** draws it: the notification centre's and the
 * Dashboard's. The fields are {@link AuctionLotListItem}'s own. */
export type AuctionLotHead = Pick<
  AuctionLotListItem,
  "id" | "saleId" | "saleName" | "sellerName" | "lotNo" | "title" | "derivedTitle" | "endsAt"
>;

/**
 * The first `limit` lots of a selection as {@link AuctionLotHead}s (#3634) — {@link listAuctionLots}'
 * own lots in its own order, called what it calls them, **without** the valuation, the bid
 * recommendations and the rates behind its figures. Those are most of what a page of the list costs,
 * and the notification centre is read on every screen.
 */
export async function listAuctionLotHeads(
  ownerId: string,
  collectionId: string,
  filters: Omit<AuctionLotFilters, "offset" | "pageSize">,
  limit: number
): Promise<AuctionLotHead[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const selection = await lotSelection(collectionId, filters);
  if (!selection) return [];
  const rows = await collectionDb(collectionId).auctionLot.findMany({
    ...selection,
    take: limit,
    select: {
      id: true,
      lotNo: true,
      title: true,
      endsAt: true,
      auctionSale: { select: { id: true, name: true, seller: { select: { name: true } } } },
      _count: { select: { lines: true } },
    },
  });
  const derived = await lotTitlesFor(collectionId, rows);
  return rows.map((row) => ({
    id: row.id,
    saleId: row.auctionSale.id,
    saleName: row.auctionSale.name,
    sellerName: row.auctionSale.seller.name,
    lotNo: row.lotNo,
    title: row.title,
    derivedTitle: derived.get(row.id) ?? null,
    endsAt: row.endsAt,
  }));
}

/**
 * How many lots a filter combination admits, without paginating them (#367).
 *
 * Over the same `lotListWhere` the list itself uses, so the notification centre's badge and the
 * screen it links to can never disagree about what "closing today" means — the window's boundary is
 * read from the server's clock in one place ({@link closingWhere}) and this is a second caller of
 * it, not a second copy. Deliberately not {@link auctionLotFilterCounts}, which resolves every
 * facet and every derived signal to answer a question about one of them.
 */
export async function countAuctionLots(
  ownerId: string,
  collectionId: string,
  filters: Omit<AuctionLotFilters, "offset" | "pageSize" | "signal"> = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).auctionLot.count({
    where: lotListWhere(collectionId, filters, await resolveDerivedIds(collectionId, filters)),
  });
}

// ── Exposure across the watchlist (#523) ────────────────────────────────────

/** What the filtered watchlist can cost, in the collection's **base** currency. */
export interface AuctionLotExposure {
  baseCurrency: string;
  /** Everything already committed: each open lot at the proxy maximum placed on it, each won lot at
   * what it fetched, and each sale's shipping once. See {@link AuctionSaleSummary.committedTotal}. */
  committedTotal: string;
  /** The same if every open lot were bid up to its ceiling. See
   * {@link AuctionSaleSummary.ceilingTotal}. */
  ceilingTotal: string;
  /** Lots counted into the two totals — the payable ones under the current filter. */
  payableCount: number;
  /** Payable lots carrying neither a bid nor a ceiling, so costed at nothing. */
  uncappedCount: number;
  /** Open lots the price has already carried past both the ceiling and the collector's bid (#600),
   * so left out of both totals until the ceiling is raised. See
   * {@link AuctionSaleSummary.outpricedCount}. */
  outpricedCount: number;
  /** Payable lots in a sale whose currency has no rate into the base one, so left out of the totals
   * altogether (#208's best-effort rule) rather than added as if the two currencies were one. */
  unconvertibleCount: number;
}

/** One sale's own money, as the exposure roll-up reads it. */
const EXPOSURE_LOT_SELECT = {
  auctionSaleId: true,
  status: true,
  myBid: true,
  // Read for one question only: whether the price has already run past the ceiling (#600). It is an
  // observation and never a figure either total is built from.
  currentBid: true,
  maxBid: true,
  finalPrice: true,
  wonTie: true,
} satisfies Prisma.AuctionLotSelect;

/**
 * What the watchlist on screen can cost (#523) — the budget question a list of live auctions is
 * actually worked against.
 *
 * Over the same `lotListWhere` + {@link resolveDerivedIds} the list and its counts use, so the bar
 * answers for exactly the rows below it (#151) rather than for the pages loaded so far.
 *
 * Rolled up **per sale** and only then summed, which is what makes it right rather than merely
 * convenient: the premium and the shipping are the sale's, and shipping is charged once per parcel
 * however many of its lots are on screen — winning any one of them pays it. The per-sale totals are
 * then converted into the base currency, because a watchlist spans platforms and a figure summed
 * across two currencies is not a figure.
 *
 * Best-effort on the rates, like every other auction read: a sale whose rate cannot be had is
 * counted out loud instead of being silently added at par.
 */
export async function auctionLotExposure(
  ownerId: string,
  collectionId: string,
  filters: Omit<AuctionLotFilters, "offset" | "pageSize"> = {}
): Promise<AuctionLotExposure> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const empty: AuctionLotExposure = {
    baseCurrency,
    committedTotal: "0.00",
    ceilingTotal: "0.00",
    payableCount: 0,
    uncappedCount: 0,
    outpricedCount: 0,
    unconvertibleCount: 0,
  };

  const derivedIds = await resolveDerivedIds(collectionId, filters);
  if (derivedIds?.length === 0) return empty;

  const rows = await collectionDb(collectionId).auctionLot.findMany({
    where: lotListWhere(collectionId, filters, derivedIds),
    select: EXPOSURE_LOT_SELECT,
  });
  if (rows.length === 0) return empty;

  const sales = await collectionDb(collectionId).auctionSale.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.auctionSaleId))] }, collectionId },
    select: { id: true, currency: true, premiumPercent: true, premiumFixed: true, shippingCost: true },
  });
  const byId = new Map(sales.map((s) => [s.id, s]));

  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = grouped.get(row.auctionSaleId) ?? [];
    group.push(row);
    grouped.set(row.auctionSaleId, group);
  }

  const rates = await exposureRates(collectionId, baseCurrency, sales);

  let committed = 0;
  let ceiling = 0;
  let payableCount = 0;
  let uncappedCount = 0;
  let outpricedCount = 0;
  let unconvertibleCount = 0;

  for (const [saleId, lots] of grouped) {
    const sale = byId.get(saleId);
    if (!sale) continue;
    const summary = summarizeAuctionSale(
      lots.map((lot) => ({
        status: (isAuctionLotStatus(lot.status) ? lot.status : "open") as AuctionLotStatus,
        myBid: money(lot.myBid),
        currentBid: money(lot.currentBid),
        maxBid: money(lot.maxBid),
        finalPrice: money(lot.finalPrice),
        wonTie: lot.wonTie,
      })),
      {
        premiumPercent: money(sale.premiumPercent),
        premiumFixed: money(sale.premiumFixed),
        shippingCost: money(sale.shippingCost),
      }
    );
    if (summary.payableCount === 0) continue;

    const rate = sale.currency === baseCurrency ? 1 : (rates.get(sale.currency) ?? null);
    if (rate === null) {
      unconvertibleCount += summary.payableCount;
      continue;
    }
    payableCount += summary.payableCount;
    uncappedCount += summary.uncappedCount;
    outpricedCount += summary.outpricedCount;
    committed += Number(summary.committedTotal) * rate;
    ceiling += Number(summary.ceilingTotal) * rate;
  }

  return {
    baseCurrency,
    committedTotal: committed.toFixed(2),
    ceilingTotal: ceiling.toFixed(2),
    payableCount,
    uncappedCount,
    outpricedCount,
    unconvertibleCount,
  };
}

/** The live rate from each sale currency into the base one, in one batch. Best-effort: a lookup
 * that fails leaves the currency absent, and its sales are reported as unconvertible. */
async function exposureRates(
  collectionId: string,
  baseCurrency: string,
  sales: { currency: string }[]
): Promise<Map<string, number>> {
  const currencies = [...new Set(sales.map((s) => s.currency).filter((c) => c !== baseCurrency))];
  if (currencies.length === 0) return new Map();
  try {
    const rates = await getOrFetchRates(collectionId, baseCurrency as BaseCurrency, currencies);
    return new Map([...rates].map(([currency, { rate }]) => [currency, rate]));
  } catch {
    return new Map();
  }
}

export interface AuctionLotFilterCounts {
  /** Lots per derived outcome, under the selected seller / platform. Outcomes with none are absent. */
  outcomes: Partial<Record<AuctionLotOutcome, number>>;
  /** Lots per seller, under the selected outcome / platform. */
  sellers: Record<string, number>;
  /** Lots per platform, under the selected outcome / seller. */
  platforms: Record<string, number>;
  /** Lots carrying each derived signal, under everything else selected. */
  signals: Record<LotSignal, number>;
  /** Lots per closing window, under everything else selected. Each is counted on its own, so the
   * three overlap not at all (`ended` is in the past) or fully (`today` ⊂ `week`). */
  closing: Record<AuctionClosingWindow, number>;
  /** Lots with nothing described yet (#442), under everything else selected. */
  undescribed: number;
  /** Lots whose condition is still to settle (#1623), under everything else selected. */
  conditionToSettle: number;
  /** Lots holding a stamp another lot being won also holds (#369), under everything else selected. */
  duplicate: number;
  /** Lots carrying the *to review* marker (#1626), under everything else selected. */
  toReview: number;
  /** Lots won and not yet purchased (#1812), under everything else selected. */
  notPurchased: number;
  /** Rows the list is actually showing — **every** filter applied, the derived ones included. */
  total: number;
  /**
   * Lots the seller select's **All sellers** option would show (#1029): every other filter applied
   * and the seller dimension dropped, exactly as the per-seller options beside it are counted. It
   * **is** the sum of {@link sellers}, and has to stay so — an *All* row disagreeing with the
   * options under it is the failure `ui-patterns.md` refuses everywhere else, and #843's rule that
   * a facet promises what clicking it delivers covers the *All* row too.
   *
   * Neither of the two counts it sits next to answers this. {@link total} is the list *with* the
   * seller applied, which is what it read until this issue — `All sellers (3)` beside a list of 3
   * that would grow to 143 on being chosen. {@link unfiltered} drops every narrowing rather than
   * this one, so it would over-count by the outcome, search and closing filters still in force.
   */
  allSellers: number;
  /** The same for the platform select's **All platforms** option — the sum of {@link platforms}. */
  allPlatforms: number;
  /**
   * Lots the outcome dropdown's **Any outcome** row would show (#1070): every other filter applied
   * and the outcome dimension dropped — the same facet rule {@link allSellers} follows, and drawn
   * on the same kind of row now that the five outcome chips are five options under an *any*.
   *
   * **Counted rather than summed**, unlike the two party rows, and the difference is `includeClosed`
   * (#504). Each option beside it pins an explicit outcome, which wins over the hide-closed default,
   * so the five together always describe the whole watchlist — while *Any outcome* describes open
   * lots alone until *Show closed* is on. Summing would make the row read the mixed total over a
   * list holding open lots only, which is the exact failure #1029 fixed one control along.
   */
  allOutcomes: number;
  /**
   * Lots the closing dropdown's **Any time** row would show (#1070): every other filter applied and
   * the closing dimension dropped.
   *
   * Summing is not available here at all: the three windows overlap by construction (`today` ⊂
   * `week`, see {@link closing}), so their total counts the lots closing today twice and is not a
   * number about anything.
   */
  allClosing: number;
  /**
   * Rows the list would show with nothing narrowing it (#1018) — the denominator the band above the
   * rows reports `total` against, so *"8 of 143"* says how much is being hidden rather than merely
   * that something is.
   *
   * The two switches that are not narrowings are still applied to it: `includeClosed`, which
   * **widens** the list (#504), and `saleId`, which is the screen rather than a filter. Leaving
   * either out would make the fraction lie in the one direction that reads as a bug — with closed
   * lots shown, `total` would routinely exceed a baseline that hid them.
   */
  unfiltered: number;
}

/**
 * The filters with the **derived** ones dropped — the signal and the duplicate chip.
 *
 * Neither is expressible in the `where` the facets are counted with, so rather than half-applying
 * them every other facet is read with them ignored, which is what the signal facet has always done.
 * The alternative is resolving both id lists for each of a dozen counts.
 */
function withoutDerived(
  filters: Omit<AuctionLotFilters, "offset" | "pageSize">
): Omit<AuctionLotFilters, "offset" | "pageSize" | "signal" | "duplicate"> {
  const rest = { ...filters };
  delete rest.signal;
  delete rest.duplicate;
  return rest;
}

/**
 * Faceted counts for the lot list's filter controls (#332), computed the same way the offers ones
 * are: every control's count ignores its own dimension and respects the others, so a badge says how
 * many lots clicking it would show rather than how many are on screen now.
 */
export async function auctionLotFilterCounts(
  ownerId: string,
  collectionId: string,
  filters: Omit<AuctionLotFilters, "offset" | "pageSize"> = {}
): Promise<AuctionLotFilterCounts> {
  await assertCollectionOwner(ownerId, collectionId);

  const { outcome, sellerId, platformId, closing, ...rest } = withoutDerived(filters);
  const [
    byOutcome,
    bySeller,
    byPlatform,
    closingCounts,
    signalIds,
    undescribed,
    conditionToSettle,
    duplicateCount,
    toReview,
    notPurchased,
    total,
    unfiltered,
    allOutcomes,
    allClosing,
  ] = await Promise.all([
    // One count per outcome rather than a `groupBy`: the outcome is derived, so there is no column
    // to group on — each is its own predicate over the money ({@link outcomeWhere}). Five cheap
    // indexed counts, and the alternative is loading every lot in the collection to bucket it.
    Promise.all(
      AUCTION_LOT_OUTCOMES.map((o) =>
        collectionDb(collectionId).auctionLot.count({
          where: lotListWhere(collectionId, { ...rest, sellerId, platformId, closing, outcome: o }),
        })
      )
    ),
    // Seller and platform live on the sale, so their facets group over sales and are folded back
    // onto the lots by sale id — `groupBy` cannot reach through a relation.
    lotCountsBySale(collectionId, { ...rest, outcome, platformId, closing }),
    lotCountsBySale(collectionId, { ...rest, outcome, sellerId, closing }),
    // Each window counted with the *other* dimensions applied but its own ignored, like the rest.
    Promise.all(
      (["ended", "today", "week"] as const).map((w) =>
        collectionDb(collectionId).auctionLot.count({
          where: lotListWhere(collectionId, { ...rest, outcome, sellerId, platformId, closing: w }),
        })
      )
    ),
    // The signal facet ignores the selected signal, like every other facet ignores its own.
    resolveSignals(collectionId, { ...rest, outcome, sellerId, platformId, closing }),
    // …and this one ignores whether it is itself selected, so its badge always says how many lots
    // clicking it would show.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, {
        ...rest,
        outcome,
        sellerId,
        platformId,
        closing,
        undescribed: true,
      }),
    }),
    // The same for *condition to settle* (#1623): ignoring its own selection.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, {
        ...rest,
        outcome,
        sellerId,
        platformId,
        closing,
        conditionToSettle: true,
      }),
    }),
    // Likewise ignoring its own selection. The collision set is resolved over every lot being won
    // and then narrowed by the other chips, which is the only order that works: whether two lots
    // hold the same stamp is not a question the seller filter has any say in.
    (async () => {
      const ids = collidingLotIds(await atRiskLotLines(collectionId));
      if (ids.length === 0) return 0;
      return collectionDb(collectionId).auctionLot.count({
        where: lotListWhere(
          collectionId,
          { ...rest, outcome, sellerId, platformId, closing },
          ids
        ),
      });
    })(),
    // The *to review* chip (#1626), ignoring whether it is itself selected like the two above.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, {
        ...rest,
        outcome,
        sellerId,
        platformId,
        closing,
        toReview: true,
      }),
    }),
    // *Won, not purchased* (#1812), ignoring whether it is itself selected like the chips above.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, {
        ...rest,
        outcome,
        sellerId,
        platformId,
        closing,
        notPurchased: true,
      }),
    }),
    (async () =>
      collectionDb(collectionId).auctionLot.count({
        where: lotListWhere(
          collectionId,
          filters,
          await resolveDerivedIds(collectionId, filters)
        ),
      }))(),
    // The baseline the band reports `total` against (#1018) — the list with every *narrowing*
    // dropped and only the two things that are not narrowings kept. It is the one count here that
    // ignores what is selected rather than ignoring its own dimension.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, {
        includeClosed: filters.includeClosed,
        saleId: filters.saleId,
      }),
    }),
    // The two *any* rows of the dropdowns the outcome and closing chips became (#1070) — each its
    // own dimension dropped and everything else kept, which is the rule every facet on this
    // endpoint already follows. Neither can be summed from the options under it: `includeClosed`
    // separates the outcome row from its five options, and the three windows overlap.
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, { ...rest, sellerId, platformId, closing }),
    }),
    collectionDb(collectionId).auctionLot.count({
      where: lotListWhere(collectionId, { ...rest, outcome, sellerId, platformId }),
    }),
  ]);

  // Absent rather than zero, matching what `groupBy` used to hand back — the chips read a missing
  // key and a zero the same way, and keeping the shape spares every caller a change.
  const outcomes: Partial<Record<AuctionLotOutcome, number>> = {};
  AUCTION_LOT_OUTCOMES.forEach((o, i) => {
    if (byOutcome[i] > 0) outcomes[o] = byOutcome[i];
  });

  const sellers = foldByParty(bySeller, "sellerId");
  const platforms = foldByParty(byPlatform, "platformId");

  return {
    outcomes,
    sellers,
    platforms,
    closing: { ended: closingCounts[0], today: closingCounts[1], week: closingCounts[2] },
    signals: Object.fromEntries(
      LOT_SIGNALS.map((s) => [s, signalIds[s].length])
    ) as Record<LotSignal, number>,
    undescribed,
    conditionToSettle,
    duplicate: duplicateCount,
    toReview,
    notPurchased,
    total,
    allSellers: sumCounts(sellers),
    allPlatforms: sumCounts(platforms),
    allOutcomes,
    allClosing,
    unfiltered,
  };
}

/** Totals a party fold, which is what its select's *All* row promises — see {@link
 * AuctionLotFilterCounts.allSellers}. Summing the fold rather than counting again is not an
 * economy: it is what makes the row agree with the options drawn beneath it by construction. */
function sumCounts(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

/** Lot counts grouped by sale, carrying the sale's two parties — the raw material for the seller
 * and platform facets. */
async function lotCountsBySale(
  collectionId: string,
  filters: Omit<AuctionLotFilters, "offset" | "pageSize">
): Promise<{ sellerId: string; platformId: string; count: number }[]> {
  const grouped = await collectionDb(collectionId).auctionLot.groupBy({
    by: ["auctionSaleId"],
    where: lotListWhere(collectionId, filters),
    _count: { _all: true },
  });
  if (grouped.length === 0) return [];
  const sales = await collectionDb(collectionId).auctionSale.findMany({
    where: { id: { in: grouped.map((g) => g.auctionSaleId) }, collectionId },
    select: { id: true, sellerId: true, platformId: true },
  });
  const byId = new Map(sales.map((s) => [s.id, s]));
  return grouped.flatMap((g) => {
    const sale = byId.get(g.auctionSaleId);
    return sale ? [{ sellerId: sale.sellerId, platformId: sale.platformId, count: g._count._all }] : [];
  });
}

function foldByParty(
  rows: { sellerId: string; platformId: string; count: number }[],
  key: "sellerId" | "platformId"
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[row[key]] = (out[row[key]] ?? 0) + row.count;
  return out;
}

/** The sellers and platforms that currently carry at least one auction sale, for the list filters.
 * Both come off the sales rather than the contacts table: a contact who has never been bid with
 * would only be noise in a filter that can never narrow anything. */
export async function listAuctionParties(
  ownerId: string,
  collectionId: string
): Promise<{ sellers: { id: string; name: string }[]; platforms: { id: string; name: string }[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const sales = await collectionDb(collectionId).auctionSale.findMany({
    where: { collectionId },
    select: {
      seller: { select: { id: true, name: true } },
      platform: { select: { id: true, name: true } },
    },
  });
  const sellers = new Map<string, string>();
  const platforms = new Map<string, string>();
  for (const sale of sales) {
    sellers.set(sale.seller.id, sale.seller.name);
    platforms.set(sale.platform.id, sale.platform.name);
  }
  const sort = (m: Map<string, string>) =>
    [...m.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  return { sellers: sort(sellers), platforms: sort(platforms) };
}

/** One sale as the settlement list and the detail header render it. */
export interface AuctionSaleListItem {
  id: string;
  name: string;
  url: string | null;
  status: AuctionSaleStatus;
  sellerId: string;
  sellerName: string;
  platformId: string;
  platformName: string;
  currency: string;
  /** The collection's base currency (#498). */
  baseCurrency: string;
  /**
   * Rate from the sale's currency into the base one (#498), or null in the base currency already
   * and when no rate could be had.
   *
   * The **live** rate, with no frozen counterpart: a parcel's totals are sums over lots that are
   * still being bid, so there is no one day they belong to. A settled sale's dated cost is the
   * purchase's (ADR-0009 §4), which is where it is read from once the parcel has been transcribed.
   */
  baseRate: number | null;
  endsAt: Date | null;
  shippingCost: string | null;
  premiumPercent: string | null;
  premiumFixed: string | null;
  /** The purchase this sale settled into (#28), or null while it is still being bid. */
  purchaseId: string | null;
  /** Parcel totals over the payable (`pending` + `won`) lots, shipping added once. */
  summary: AuctionSaleSummary;
  /** The sale's own *to review* marker (#1626) — the agent API created it or changed its terms. */
  apiReview: ApiReviewMark | null;
  /** How many of its lots carry the marker, whatever their outcome. A sale shows the chip when
   * either this or {@link apiReview} says so — the collector's decision on #1626. */
  lotsToReview: number;
  /** What finishes the sale now that every lot is closed (#1954) — null while one is still open,
   * when it holds none, and once it is settled or closed. Read off the lots, so a lot closed through
   * the agent API leaves the sale marked as ready exactly as one closed in the app does. */
  finish: AuctionSaleFinish | null;
  /** Whether the collector has answered *settle, close or not now* for this sale (#1954). It is
   * asked once, so a ready sale still unasked asks the next time its screen is opened. */
  finishAsked: boolean;
  createdAt: Date;
}

const SALE_SELECT = {
  id: true,
  name: true,
  url: true,
  status: true,
  currency: true,
  endsAt: true,
  shippingCost: true,
  premiumPercent: true,
  premiumFixed: true,
  purchaseId: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewFields: true,
  finishAskedAt: true,
  createdAt: true,
  sellerId: true,
  platformId: true,
  seller: { select: { name: true } },
  platform: { select: { name: true } },
  lots: {
    select: {
      id: true,
      status: true,
      // Whether a won lot is already in a purchase — not counted as won by `saleFinish` (#1954).
      purchaseLotId: true,
      purchaseExpenseId: true,
      // The sale's count of lots waiting for review (#1626).
      apiReviewAt: true,
      currentBid: true,
      finalPrice: true,
      // The parcel's totals count the lots the collector pays for, and which those are is now read
      // off the money (ADR-0021 §4) — so the rollup needs the two figures the outcome follows from.
      myBid: true,
      // The exposure totals (#523): what is committed follows from `myBid`, and what carrying the
      // parcel to its ceilings would cost from `maxBid`.
      maxBid: true,
      wonTie: true,
      // A *not stamps* lot (#1624) has no catalogue value to miss, so it is not counted undescribed.
      notStamps: true,
      // What the parcel's catalogue total is summed from (#353); the ids of the lots that have one
      // are what the batched valuation is asked for.
      _count: { select: { lines: true } },
    },
  },
} satisfies Prisma.AuctionSaleSelect;

type SaleRow = Prisma.AuctionSaleGetPayload<{ select: typeof SALE_SELECT }>;

function toSaleListItem(
  row: SaleRow,
  baseCurrency: string,
  compositions: Map<string, AuctionLotComposition>
): AuctionSaleListItem {
  const fees = {
    premiumPercent: money(row.premiumPercent),
    premiumFixed: money(row.premiumFixed),
    shippingCost: money(row.shippingCost),
  };
  const status = (isAuctionSaleStatus(row.status) ? row.status : "open") as AuctionSaleStatus;
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    status,
    sellerId: row.sellerId,
    sellerName: row.seller.name,
    platformId: row.platformId,
    platformName: row.platform.name,
    currency: row.currency,
    baseCurrency,
    baseRate: null, // filled by `attachBaseRates` — it needs the current rate.
    endsAt: row.endsAt,
    shippingCost: fees.shippingCost,
    premiumPercent: fees.premiumPercent,
    premiumFixed: fees.premiumFixed,
    purchaseId: row.purchaseId,
    summary: summarizeAuctionSale(
      row.lots.map((lot) => ({
        status: (isAuctionLotStatus(lot.status) ? lot.status : "open") as AuctionLotStatus,
        myBid: money(lot.myBid),
        maxBid: money(lot.maxBid),
        wonTie: lot.wonTie,
        currentBid: money(lot.currentBid),
        finalPrice: money(lot.finalPrice),
        // Already in this sale's currency (#353) — the conversion happens once per sale currency in
        // `auction-lines.ts`, precisely so the parcel's totals never mix two.
        catalogValue: compositions.get(lot.id)?.catalogValue ?? null,
        notStamps: lot.notStamps,
        catalogValueHigh: compositions.get(lot.id)?.catalogValueHigh ?? null,
      })),
      fees
    ),
    apiReview: readApiReviewMark(row),
    lotsToReview: row.lots.filter((lot) => lot.apiReviewAt !== null).length,
    finish: saleFinish(status, row.lots.map(finishLot)),
    finishAsked: row.finishAskedAt !== null,
    createdAt: row.createdAt,
  };
}

/** A lot as {@link saleFinish} reads it: how it went, and whether it is already in a purchase. */
function finishLot(lot: {
  status: string;
  myBid: Prisma.Decimal | null;
  finalPrice: Prisma.Decimal | null;
  wonTie: boolean | null;
  purchaseLotId: string | null;
  purchaseExpenseId: string | null;
}): { outcome: AuctionLotOutcome; settled: boolean } {
  return {
    outcome: lotOutcome({
      status: (isAuctionLotStatus(lot.status) ? lot.status : "open") as AuctionLotStatus,
      myBid: money(lot.myBid),
      finalPrice: money(lot.finalPrice),
      wonTie: lot.wonTie,
    }),
    settled: lot.purchaseLotId !== null || lot.purchaseExpenseId !== null,
  };
}

export interface AuctionSaleListFilters {
  status?: AuctionSaleStatus;
  /** Free text the settlement list is narrowed to (#484): the sale's name or catalogue URL, and the
   * seller / platform it is with — which, for a marketplace basket whose name is derived from the
   * pair, is the same two words either way. */
  search?: string;
  /** The fields {@link search} matches, when the collector has narrowed it beside the box (#2245);
   * absent is every field. Only the Sales list's box sends it. */
  searchFields?: AuctionSaleSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
}

/** The `where` fragment for the sale list's search box (#484). Case-insensitive substring over the
 * sale's own name and URL and the two parties on it — or over those of them ticked beside the box
 * (#2245). A sale's identifier is part of its name (there is no separate sale-number column), so
 * `Köhler 385` is found by either half. */
function saleSearchWhere(
  search: string,
  fields?: readonly AuctionSaleSearchField[],
  exact?: boolean
): Prisma.AuctionSaleWhereInput {
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const text = searchTextFilter(search.trim(), exact);
  const branches: Record<AuctionSaleSearchField, Prisma.AuctionSaleWhereInput> = {
    name: { name: text },
    url: { url: text },
    seller: { seller: { name: text } },
    platform: { platform: { name: text } },
  };
  const ticked = fields && fields.length > 0 ? fields : AUCTION_SALE_SEARCH_FIELD_KEYS;
  return { OR: ticked.map((field) => branches[field]) };
}

/** Every sale, newest first, each with its parcel totals — the settlement list. Unpaginated: a sale
 * is one parcel from one seller, so there are as many as there have been settlements, and the
 * screen exists to answer "what do I owe whom", which a page boundary would cut in half. */
export async function listAuctionSales(
  ownerId: string,
  collectionId: string,
  filters: AuctionSaleListFilters = {}
): Promise<AuctionSaleListItem[]> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).auctionSale.findMany({
    where: {
      collectionId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.search?.trim() ? saleSearchWhere(filters.search, filters.searchFields, filters.searchExact) : {}),
    },
    orderBy: { createdAt: "desc" },
    select: SALE_SELECT,
  });
  // One valuation pass across every sale on the screen, for the same reason the lot list batches:
  // this list is unpaginated by design, so per-sale valuation would be a pricing run per parcel.
  const compositions = await compositionsFor(
    collectionId,
    rows.flatMap((row) => row.lots)
  );
  const items = rows.map((row) => toSaleListItem(row, baseCurrency, compositions));
  await attachBaseRates(collectionId, baseCurrency, items);
  return items;
}

/**
 * A lot on the **sale's own screen**, where it is drawn as a collapsible card over its composition
 * — the purchase-order and offer detail layout (#121/#165), applied to a parcel.
 *
 * The lines ride along with the lot rather than being fetched per card: a sale is one parcel from
 * one seller, so the whole screen is bounded, and a card-per-request would make expanding the
 * second lot a round trip. The **flat watchlist** deliberately does not carry them — forty lots
 * there would mean forty compositions fetched to draw forty collapsed rows, and the row only needs
 * the total, which `AuctionLotListItem` already has.
 */
export interface AuctionLotDetailItem extends AuctionLotListItem {
  lines: AuctionLotLineItem[];
}

export interface AuctionSaleDetail extends AuctionSaleListItem {
  lots: AuctionLotDetailItem[];
}

/** A sale with its own fields and its lots — the settlement / shipping view. */
export async function getAuctionSaleDetail(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<AuctionSaleDetail> {
  const sale = await assertSaleOwner(ownerId, collectionId, saleId);
  const [row, lots] = await Promise.all([
    collectionDb(collectionId).auctionSale.findUniqueOrThrow({
      where: { id: saleId, collectionId },
      select: SALE_SELECT,
    }),
    collectionDb(collectionId).auctionLot.findMany({
      where: { auctionSaleId: saleId },
      // The parcel reads in closing order: what is still running sits at the top of its own sale
      // exactly as it does on the flat list.
      orderBy: { endsAt: "asc" },
      select: LOT_SELECT,
    }),
  ]);
  // The sale's own lot rows and the detail's are the same lots, so one pass serves both the parcel
  // total and each row's catalogue-value cell.
  const compositions = await compositionsFor(collectionId, lots);
  const recommendations = await recommendationsFor(collectionId, lots, compositions);
  const detail = {
    ...toSaleListItem(row, sale.baseCurrency, compositions),
    lots: lots.map((lot) => ({
      ...toLotListItem(
        lot,
        sale.baseCurrency,
        compositions.get(lot.id),
        recommendations.get(lot.id)
      ),
      lines: compositions.get(lot.id)?.lines ?? [],
    })),
  };
  // The parcel and its lots share one currency, so this is one rate lookup for the screen — the
  // lots that froze their own keep it (`attachBaseRates` leaves a set rate alone).
  await attachBaseRates(collectionId, sale.baseCurrency, [detail, ...detail.lots]);
  return detail;
}

// ── Open-sale matching (#352) ───────────────────────────────────────────────

/** The open sale proposed for a seller + platform pair, as the add-lot dialog shows it. */
export interface AuctionSaleProposal {
  id: string;
  name: string;
  currency: string;
  endsAt: Date | null;
  lotCount: number;
}

/**
 * The `open` sale for this seller + platform pair, if there is one.
 *
 * This is what lets adding a lot start from seller and platform rather than from a sale (§9): the
 * collector knows who they are bidding with, and the settlement bucket follows. It is **proposed,
 * never applied silently** — winning something from the same seller after their parcel has already
 * shipped has to start a second sale, and only the collector knows that has happened.
 *
 * Newest first when more than one is open, which can only happen because the collector deliberately
 * started a second one.
 */
export async function findOpenAuctionSale(
  ownerId: string,
  collectionId: string,
  sellerId: string,
  platformId: string
): Promise<AuctionSaleProposal | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const sale = await collectionDb(collectionId).auctionSale.findFirst({
    where: { collectionId, sellerId, platformId, status: "open" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      currency: true,
      endsAt: true,
      _count: { select: { lots: true } },
    },
  });
  if (!sale) return null;
  return {
    id: sale.id,
    name: sale.name,
    currency: sale.currency,
    endsAt: sale.endsAt,
    lotCount: sale._count.lots,
  };
}

// ── Sale mutations ──────────────────────────────────────────────────────────

/** The sale fields a form submits. Every money value is a normalised 2-dp string or null. */
export interface AuctionSaleInput {
  sellerId: string;
  platformId: string;
  /** Blank falls back to the derived `Seller · Platform`, which is what identifies a marketplace
   * basket; a house sale is named after the house's own sale (`Köhler 385`). */
  name: string | null;
  url: string | null;
  endsAt: Date | null;
  currency: string;
  shippingCost: string | null;
  premiumPercent: string | null;
  premiumFixed: string | null;
  status?: AuctionSaleStatus;
}

export interface AuctionSellerDefaults {
  defaultCurrency: string | null;
  defaultShippingCost: string | null;
  buyerPremiumPercent: string | null;
  buyerPremiumFixed: string | null;
  /** The platform this seller was last tracked on, for pre-filling the pair. Unlike the three above
   * it is **remembered, not configured**: {@link rememberSellerPlatform} writes it. */
  defaultPlatform: { id: string; name: string } | null;
}

/**
 * The currency a **new** sale would open in.
 *
 * Three answers in order, and the order is the whole point. The seller's own `defaultCurrency`
 * first: currency belongs to the seller (#350), because an aggregator like philasearch carries
 * houses listing in EUR, CHF and GBP alike. Then the platform's fixed `platformCurrency` (#196) —
 * a marketplace that only ever trades in one currency *does* answer it, and a seller met for the
 * first time has no default to read, which is exactly when a lot on Allegro was landing in EUR.
 * Then the collection's base currency, which is at least a currency the collector uses, rather
 * than a hard-coded one.
 *
 * Seeded, never referenced: what comes out of here is written onto the sale at creation and edited
 * there afterwards, so changing a seller's or a platform's settings never re-prices a parcel
 * already being tracked.
 */
async function resolveNewSaleCurrency(
  collectionId: string,
  sellerId: string | null,
  platformId: string | null
): Promise<string> {
  const [seller, platform, collection] = await Promise.all([
    sellerId
      ? collectionDb(collectionId).contact.findFirst({
          where: { id: sellerId, collectionId },
          select: { defaultCurrency: true },
        })
      : null,
    platformId
      ? collectionDb(collectionId).platform.findFirst({
          where: { id: platformId, collectionId },
          select: { platformCurrency: true },
        })
      : null,
    collectionDb(collectionId).collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { baseCurrency: true },
    }),
  ]);
  return seller?.defaultCurrency || platform?.platformCurrency || collection.baseCurrency;
}

/** {@link resolveNewSaleCurrency}, for the dialogs: what to *show* as the currency a new sale will
 * open in, before it exists. Either party may still be unnamed — a seller typed in for the first
 * time has no id yet — and the answer then falls through to whatever is known. */
export async function getNewAuctionSaleCurrency(
  ownerId: string,
  collectionId: string,
  sellerId: string | null,
  platformId: string | null
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  return resolveNewSaleCurrency(collectionId, sellerId, platformId);
}

/** The seller's defaults, as a new sale seeds them (#308/#319 seeding rule): read once at creation
 * and stored, so a seller raising their premium never re-prices a parcel already tracked. */
export async function getAuctionSellerDefaults(
  ownerId: string,
  collectionId: string,
  sellerId: string
): Promise<AuctionSellerDefaults | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const contact = await collectionDb(collectionId).contact.findFirst({
    where: { id: sellerId, collectionId },
    select: {
      defaultCurrency: true,
      defaultShippingCost: true,
      buyerPremiumPercent: true,
      buyerPremiumFixed: true,
      defaultAuctionPlatform: { select: { id: true, name: true } },
    },
  });
  if (!contact) return null;
  return {
    defaultCurrency: contact.defaultCurrency,
    defaultShippingCost: money(contact.defaultShippingCost),
    buyerPremiumPercent: money(contact.buyerPremiumPercent),
    buyerPremiumFixed: money(contact.buyerPremiumFixed),
    defaultPlatform: contact.defaultAuctionPlatform,
  };
}

/**
 * Remember which platform a seller was last tracked on.
 *
 * Written here rather than by the client for the case that matters most: a seller and a platform
 * typed in by name are only contacts once the server has resolved them, so this is the first point
 * where both ids exist. A no-op when the memory already says this, so the common repeat costs
 * nothing.
 *
 * Never fails a create: a lot that was added is added, and a forgotten preference is not a reason
 * to refuse it.
 */
async function rememberSellerPlatform(collectionId: string, sellerId: string, platformId: string): Promise<void> {
  try {
    await rememberSellerAuctionPlatformTx(collectionDb(collectionId), collectionId, sellerId, platformId);
  } catch {
    // ignore
  }
}

/**
 * Create a sale. Anything the caller leaves unset is seeded from the seller's own defaults
 * (currency, shipping, both premium components) and then belongs to the sale: editing it here never
 * reaches back to the contact, and editing the contact never reaches forward to this sale.
 */
export async function createAuctionSale(
  ownerId: string,
  collectionId: string,
  input: AuctionSaleInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const sale = await collectionDb(collectionId).auctionSale.create({
    data: await newAuctionSaleData(ownerId, collectionId, input),
    select: { id: true },
  });
  await rememberSellerPlatform(collectionId, input.sellerId, input.platformId);
  return sale.id;
}

/**
 * The row a new sale is created as: the parties checked, and everything the caller left unset
 * seeded from the seller's defaults. Read before any write, so the agent API's add (#1627) can
 * create the sale inside the same transaction as its lot and the *to review* marker.
 */
async function newAuctionSaleData(
  ownerId: string,
  collectionId: string,
  input: AuctionSaleInput
): Promise<Prisma.AuctionSaleUncheckedCreateInput> {
  await assertContact(collectionId, input.sellerId, "seller");
  await assertContact(collectionId, input.platformId, "platform");

  const defaults = await getAuctionSellerDefaults(ownerId, collectionId, input.sellerId);
  const [seller, platform] = await Promise.all([
    collectionDb(collectionId).contact.findUniqueOrThrow({
      where: { id: input.sellerId, collectionId },
      select: { name: true },
    }),
    collectionDb(collectionId).platform.findUniqueOrThrow({
      where: { id: input.platformId, collectionId },
      select: { name: true },
    }),
  ]);
  return {
    collectionId,
    sellerId: input.sellerId,
    platformId: input.platformId,
    name: input.name ?? deriveAuctionSaleName(seller.name, platform.name),
    url: input.url,
    endsAt: input.endsAt,
    currency:
      input.currency ||
      (await resolveNewSaleCurrency(collectionId, input.sellerId, input.platformId)),
    shippingCost: input.shippingCost ?? defaults?.defaultShippingCost ?? null,
    premiumPercent: input.premiumPercent ?? defaults?.buyerPremiumPercent ?? null,
    premiumFixed: input.premiumFixed ?? defaults?.buyerPremiumFixed ?? null,
    status: input.status ?? "open",
  };
}

/** Edit a sale's own fields. The currency and fees stay editable in every status — the terms of a
 * parcel are exactly what one goes back and corrects — but a settled sale is left alone, because
 * its figures have already been transcribed into a purchase. */
export async function updateAuctionSale(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: AuctionSaleInput
): Promise<void> {
  const sale = await assertSaleOwner(ownerId, collectionId, saleId);
  if (sale.purchaseId) {
    throw new AuctionActionBlockedError(
      "settled",
      "This sale has been settled into a purchase. Edit the purchase instead."
    );
  }
  await assertContact(collectionId, input.sellerId, "seller");
  await assertContact(collectionId, input.platformId, "platform");
  const [seller, platform] = await Promise.all([
    collectionDb(collectionId).contact.findUniqueOrThrow({
      where: { id: input.sellerId, collectionId },
      select: { name: true },
    }),
    collectionDb(collectionId).platform.findUniqueOrThrow({
      where: { id: input.platformId, collectionId },
      select: { name: true },
    }),
  ]);

  await collectionDb(collectionId).auctionSale.update({
    where: { id: saleId, collectionId },
    data: {
      sellerId: input.sellerId,
      platformId: input.platformId,
      name: input.name ?? deriveAuctionSaleName(seller.name, platform.name),
      url: input.url,
      endsAt: input.endsAt,
      // A blank currency is a form that did not offer one, never an instruction to clear it: every
      // amount on the parcel is denominated in it.
      ...(input.currency ? { currency: input.currency } : {}),
      shippingCost: input.shippingCost,
      premiumPercent: input.premiumPercent,
      premiumFixed: input.premiumFixed,
      ...(input.status ? { status: input.status } : {}),
    },
  });
}

/** Set a sale's status. `open → closed` when nothing was won; `settled` is written by #28, not from
 * the UI, but is accepted here so the vocabulary has one gate. */
export async function setAuctionSaleStatus(
  ownerId: string,
  collectionId: string,
  saleId: string,
  status: AuctionSaleStatus
): Promise<void> {
  const sale = await assertSaleOwner(ownerId, collectionId, saleId);
  if (sale.purchaseId && status !== "settled") {
    throw new AuctionActionBlockedError(
      "settled",
      "This sale has been settled into a purchase and cannot be reopened here."
    );
  }
  await collectionDb(collectionId).auctionSale.update({ where: { id: saleId, collectionId }, data: { status } });
}

/** The collector's answer to *every lot is closed — settle it, close it, or not now?* (#1954). */
export type AuctionSaleFinishAnswer = "settle" | "close" | "later";

/**
 * Record the answer to the question a sale asks once its last open lot is closed (#1954), so it is
 * never asked again. `close` also closes the sale, as its own *Close sale* button does; `settle`
 * only records the answer, because the settle dialog it opens is what settles; `later` leaves the
 * sale as it is, its own button still there to do the rest.
 */
export async function answerAuctionSaleFinish(
  ownerId: string,
  collectionId: string,
  saleId: string,
  answer: AuctionSaleFinishAnswer
): Promise<void> {
  const sale = await assertSaleOwner(ownerId, collectionId, saleId);
  if (answer === "close" && sale.purchaseId) {
    throw new AuctionActionBlockedError(
      "settled",
      "This sale has been settled into a purchase and cannot be closed here."
    );
  }
  await collectionDb(collectionId).auctionSale.update({
    where: { id: saleId, collectionId },
    data: { finishAskedAt: new Date(), ...(answer === "close" ? { status: "closed" } : {}) },
  });
}

/** What a lot closed in the app hands back (#1954): the sale to ask *settle, close or not now?*,
 * when that close left it ready and it has not been asked yet. */
export interface AuctionSaleFinishAsk {
  saleId: string;
  saleName: string;
  finish: AuctionSaleFinish;
  /** Won lots not yet in a purchase — what *Settle* would turn into one. */
  wonCount: number;
}

/** {@link AuctionSaleFinishAsk} for a sale, or null when it is not ready or was already asked. */
async function saleFinishAsk(
  collectionId: string,
  saleId: string
): Promise<AuctionSaleFinishAsk | null> {
  const sale = await collectionDb(collectionId).auctionSale.findUniqueOrThrow({
    where: { id: saleId, collectionId },
    select: {
      name: true,
      status: true,
      finishAskedAt: true,
      lots: {
        select: {
          status: true,
          myBid: true,
          finalPrice: true,
          wonTie: true,
          purchaseLotId: true,
          purchaseExpenseId: true,
        },
      },
    },
  });
  if (sale.finishAskedAt !== null) return null;
  const status = (isAuctionSaleStatus(sale.status) ? sale.status : "open") as AuctionSaleStatus;
  const lots = sale.lots.map(finishLot);
  const finish = saleFinish(status, lots);
  if (!finish) return null;
  return {
    saleId,
    saleName: sale.name,
    finish,
    wonCount: lots.filter((lot) => lot.outcome === "won" && !lot.settled).length,
  };
}

/** Delete a sale. Refused while it still holds lots: the FK cascades, so deleting the parcel would
 * silently take the bidding record — including the lost lots that are the price data (§7) — with
 * it. Empty it, or move the lots to another sale, first. */
export async function deleteAuctionSale(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<void> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  const lotCount = await collectionDb(collectionId).auctionLot.count({ where: { auctionSaleId: saleId } });
  if (lotCount > 0) {
    throw new AuctionActionBlockedError(
      "has-lots",
      `This sale still holds ${lotCount} lot${lotCount === 1 ? "" : "s"}. Delete or move them first.`
    );
  }
  await collectionDb(collectionId).auctionSale.delete({ where: { id: saleId, collectionId } });
}

// ── Lot mutations ───────────────────────────────────────────────────────────

/** The lot fields a form submits. */
export interface AuctionLotInput {
  auctionSaleId: string;
  lotNo: string | null;
  url: string | null;
  title: string | null;
  endsAt: Date;
  startingPrice: string | null;
  currentBid: string | null;
  myBid: string | null;
  maxBid: string | null;
  notes: string | null;
  /**
   * The lot's composition, written **with** the lot in one operation (#353).
   *
   * Capturing a listing and saying what is in it is one act, not two: the collector is reading the
   * lot description as they type, and making them save an empty lot and then go find it again to
   * describe it is the shape that leaves compositions unentered. Only on create — growing a lot
   * afterwards happens on the sale's own screen, where the lines are already on display.
   */
  lines?: AuctionLotLineInput[];
}

/** Verify the sale a lot is being written into belongs to this collection, returning its two
 * parties — which is what the seller → platform memory is written from. */
async function assertSaleInCollection(
  collectionId: string,
  saleId: string
): Promise<{ sellerId: string; platformId: string }> {
  const sale = await collectionDb(collectionId).auctionSale.findFirst({
    where: { id: saleId, collectionId },
    select: { sellerId: true, platformId: true },
  });
  if (!sale) {
    throw new AuctionActionBlockedError("bad-sale", "That auction sale no longer exists.");
  }
  return sale;
}

/**
 * Add a lot. A recorded bid is an observation, so it stamps `checkedAt` — the field the staleness
 * signal reads — rather than leaving a figure on screen with no age.
 */
export async function createAuctionLot(
  ownerId: string,
  collectionId: string,
  input: AuctionLotInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const parties = await assertSaleInCollection(collectionId, input.auctionSaleId);
  const lines = input.lines ?? [];
  // Every line is checked before anything is written, so a lot is never created with half of the
  // composition the collector entered — the nested create below is one statement either way.
  for (const line of lines) await assertLineTargets(collectionId, line);
  // In a transaction for the number's sake (#432): the counter bump and the lot it belongs to stand
  // or fall together, composition included.
  const lot = await collectionDb(collectionId).$transaction(async (tx) =>
    tx.auctionLot.create({
      data: {
        auctionSaleId: input.auctionSaleId,
        // Ours, per collection — distinct from `lotNo`, the house's own number for the lot.
        auctionLotNo: await allocateEntityNumber(tx, collectionId, "auctionLot"),
        lotNo: input.lotNo,
        url: input.url,
        title: input.title,
        endsAt: input.endsAt,
        startingPrice: input.startingPrice,
        currentBid: input.currentBid,
        checkedAt: input.currentBid !== null ? new Date() : null,
        myBid: input.myBid,
        maxBid: input.maxBid,
        notes: input.notes,
        ...(lines.length > 0
          ? {
              lines: {
                create: lines.map((line) => ({
                  stampId: line.stampId,
                  ...lineConditionCreate(line),
                  certificateStatusId: line.certificateStatusId,
                  formatId: line.formatId,
                  quantity: line.quantity,
                })),
              },
            }
          : {}),
      },
      select: { id: true },
    })
  );
  // Adding a lot is what "last used" means — it happens far more often than starting a sale, and
  // it is the moment the collector confirmed this seller is reached through this platform.
  await rememberSellerPlatform(collectionId, parties.sellerId, parties.platformId);
  forgetRealizationRatios();
  return lot.id;
}

// ── Capture from a marketplace page (#355) ──────────────────────────────────
//
// The Assistant reads a listing and hands over what the page already knows. Everything here is the
// add-lot dialog's own behaviour (#352) reached without a dialog: the platform, the seller, the open
// sale and the lot, in that order, each decided server-side rather than trusted from a browser
// extension. What the capture deliberately does **not** carry is composition — it cannot be derived
// from a listing, and a wrong one is worse than none, so it stays something the collector enters
// here.

/** One listing as a marketplace page states it. Platform-neutral: Allegro is the first module to
 *  produce one, and nothing in this shape is Allegro's. */
export interface AuctionLotCaptureInput {
  /**
   * The Assistant module that read the page (#742) — `allegro`, `philasearch`. It names the one fact
   * a page cannot state, which of the collection's platforms this marketplace is, and it selects how
   * that marketplace's lots are recognised and grouped (`captureModuleRules`).
   */
  module: string;
  /**
   * The marketplace's own id for the listing — the one thing that survives a slug change, a
   * redirect, or the collector having stored the URL in a different shape. It is what makes a
   * re-capture a **refresh** instead of a duplicate.
   */
  platformOfferId: string;
  /** The listing's address as the module decided to record it. */
  url: string;
  title: string | null;
  /** The marketplace's own number for the listing, for the lot's own number field — the same slot a
   *  house sale's lot number occupies, so the watchlist reads the same however a lot got there. */
  lotNo: string | null;
  /** The seller as printed on the page. Resolved against the collection's contacts by name, and
   *  created as a seller when it matches none — exactly as a name typed into the dialog is. */
  sellerName: string | null;
  endsAt: Date;
  /** What the listing opened at, when the page says so and nobody has bid yet. A record, never a
   *  cost (#351). */
  startingPrice: string | null;
  /** What it stands at — an observation, so writing it stamps `checkedAt`. Null while no bid has
   *  been placed: a lot nobody has bid on costs nothing, whatever it opens at. Written only by a
   *  module whose pages state it. */
  currentBid: string | null;
  /** The collector's own bid, where the page states it (#742) — a proxy maximum, so it is `myBid`
   *  and never `currentBid`. Written only by a module whose pages state it. */
  myBid: string | null;
  /** The sale the page names (#742). On a module whose parcel is the named sale it decides which
   *  open sale the lot joins, and names a new one. */
  saleName: string | null;
}

/** What a capture did, or — on a dry run — what it would do. Both halves are stated in the same
 *  shape so the Assistant's window can show the collector the outcome before and after. */
export interface AuctionLotCaptureResult {
  /** `created` writes a new lot; `refreshed` finds the lot already tracking this listing and
   *  re-records its bid, which is what makes the extension the fastest way to check a price. */
  outcome: "created" | "refreshed";
  /** Null on a dry run of a `created`, where nothing exists yet. */
  lotId: string | null;
  saleId: string | null;
  saleName: string;
  saleCurrency: string;
  /** True when this capture starts the seller's parcel rather than joining an open one. */
  saleCreated: boolean;
  sellerId: string | null;
  sellerName: string;
  /** True when the page's seller matches no contact and one would be (or was) created. */
  sellerCreated: boolean;
  platformName: string;
  /** What the lot carried before a refresh, so the window can say whether the price moved. */
  previousBid: string | null;
  /** The collector's own bid the lot carried before a refresh (#742). */
  previousMyBid: string | null;
  /** Which figures a refresh writes (#742) — the standing bid where the marketplace states one, the
   *  collector's own where the page states that. Empty on `created`, and on a refresh of a house lot
   *  the collector has not bid on, where nothing on the page is news. */
  refreshes: ("currentBid" | "myBid")[];
}

/**
 * The lot already tracking this listing, found by the marketplace's own **offer id** — never by URL
 * equality, because the same listing is reachable through several addresses (the canonical one a
 * capture stores, the slug the collector pasted, the product page that carries the offer in a
 * parameter) and the id is the part of every one of them that is the listing.
 *
 * The id is looked for in **two places**, because it is recorded in two:
 *
 *  • `lotNo`, where a capture writes the marketplace's own number. This is the exact half — an offer
 *    number is unique on the marketplace, so equality is the whole test — and it is scoped to sales
 *    on *this* platform, since `lotNo` is a shared field and a house sale's `Lot 42` is a different
 *    vocabulary that must never collide with an offer number.
 *  • the `url`, at the **address's own boundaries** — `offerUrlMatchClauses`, shared with the sold
 *    worklist's own matching (#467) since both are the same question about the same marketplace, and
 *    never a bare substring: an id is a run of digits, and a plain `contains` would let a short one
 *    match the middle of an unrelated listing's number and refresh the wrong lot's bid.
 *
 * Both, rather than the better one, because a lot added by hand carries whichever of the two the
 * collector happened to type — the number off the listing, or the link to it — and either is enough
 * to recognise that this auction is already being watched.
 *
 * The `lotNo` half holds only where the lot's number **is** the listing's id (#742). On Philasearch it
 * is the house's `Lot 1`, which every sale has, so only the address — ending in the site's own
 * `9081-A66-9850` — says which lot this is.
 */
async function findCapturedLot(
  collectionId: string,
  platformId: string,
  platformOfferId: string,
  lotNoIsListingId: boolean
) {
  return collectionDb(collectionId).auctionLot.findFirst({
    where: {
      auctionSale: { collectionId },
      OR: [
        ...(lotNoIsListingId
          ? [{ lotNo: platformOfferId, auctionSale: { collectionId, platformId } }]
          : []),
        ...offerUrlMatchClauses(platformOfferId),
      ],
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      currentBid: true,
      myBid: true,
      purchaseLotId: true,
      purchaseExpenseId: true,
      auctionSale: { select: { id: true, name: true, currency: true } },
    },
  });
}

/**
 * Write — or refresh — the lot a captured listing describes.
 *
 * `dryRun` answers the same question without touching anything, which is what the Assistant's window
 * shows before the collector presses Save: which parcel this lands in, whether the seller is new
 * here, and whether this listing is already being watched. It resolves nothing into existence, so a
 * previewed seller and a previewed sale are reported as *would be created*.
 */
export async function captureAuctionLot(
  ownerId: string,
  collectionId: string,
  input: AuctionLotCaptureInput,
  opts: { dryRun?: boolean } = {}
): Promise<AuctionLotCaptureResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const dryRun = opts.dryRun ?? true;

  // How this marketplace's lots are recognised, refreshed and grouped (#742). A module nothing here
  // knows is refused rather than read as Allegro: its lot numbers and its figures may mean anything.
  const rules = captureModuleRules(input.module);
  if (!rules) {
    throw new AuctionActionBlockedError(
      "no-platform-module",
      "This instance does not capture lots from that marketplace yet. Update Stamporama, then capture again."
    );
  }

  // The one fact a listing page cannot state: which of this collection's platforms the marketplace
  // is. It is a setting rather than a question the capture asks, so an unset one is a refusal
  // pointing at the tab that answers it (#355).
  const platform = await getModulePlatform(collectionId, input.module);
  if (!platform) {
    throw new AuctionActionBlockedError(
      "no-platform-module",
      `The ${rules.name} platform is switched off. Switch it on under ${rules.settingsLocation}, then capture again.`
    );
  }

  const existing = await findCapturedLot(
    collectionId,
    platform.id,
    input.platformOfferId,
    rules.lotNoIsListingId
  );
  if (existing) {
    assertLotEditable(existing);
    // Only the bids the page states, and nothing else. A capture is an observation, not a re-import
    // of the listing: the title, the closing time and everything the collector has since typed onto
    // the lot are theirs, and a refresh that overwrote them would punish keeping the watchlist tidy.
    // A house lot's page shows the collector's own bid once they have placed one (#742); before that
    // it shows nothing a refresh could write, and clearing a bid typed in by hand would be a loss.
    const refreshes: AuctionLotCaptureResult["refreshes"] = [];
    if (rules.observesCurrentBid) refreshes.push("currentBid");
    if (rules.readsMyBid && input.myBid !== null) refreshes.push("myBid");
    if (!dryRun) {
      if (rules.observesCurrentBid) await setAuctionLotBid(ownerId, collectionId, existing.id, input.currentBid);
      if (refreshes.includes("myBid")) await setAuctionLotMyBid(ownerId, collectionId, existing.id, input.myBid);
    }
    return {
      outcome: "refreshed",
      lotId: existing.id,
      saleId: existing.auctionSale.id,
      saleName: existing.auctionSale.name,
      saleCurrency: existing.auctionSale.currency,
      saleCreated: false,
      sellerId: null,
      sellerName: input.sellerName ?? "",
      sellerCreated: false,
      platformName: platform.name,
      previousBid: money(existing.currentBid),
      previousMyBid: money(existing.myBid),
      refreshes,
    };
  }

  // The figures a new lot carries: only the ones this marketplace's pages state (#742).
  const lotFigures = {
    currentBid: rules.observesCurrentBid ? input.currentBid : null,
    myBid: rules.readsMyBid ? input.myBid : null,
  };

  // On an aggregator the parcel is **the house's sale the page names** (#742), not whatever the seller
  // has open: a 67th auction's lot must not join a 66th still waiting for its invoice. An open sale on
  // this platform by that name is the parcel, and its seller is the lot's seller — the name already
  // says which house, and asking the page again would split one sale over two spellings of the house
  // the moment the collector had filed it under their own.
  if (rules.parcelIsNamedSale) {
    const saleName = input.saleName?.trim() ?? "";
    if (!saleName) {
      throw new AuctionActionBlockedError(
        "no-sale",
        "This lot's page names no sale. Reload the lot and capture again."
      );
    }
    const named = await collectionDb(collectionId).auctionSale.findFirst({
      where: {
        collectionId,
        platformId: platform.id,
        status: "open",
        name: { equals: saleName, mode: "insensitive" },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, currency: true, seller: { select: { id: true, name: true } } },
    });
    if (named) {
      const lotId = dryRun
        ? null
        : await createAuctionLot(ownerId, collectionId, {
            auctionSaleId: named.id,
            lotNo: input.lotNo,
            url: input.url,
            title: input.title,
            endsAt: input.endsAt,
            startingPrice: input.startingPrice,
            ...lotFigures,
            maxBid: null,
            notes: null,
          });
      return {
        outcome: "created",
        lotId,
        saleId: named.id,
        saleName: named.name,
        saleCurrency: named.currency,
        saleCreated: false,
        sellerId: named.seller.id,
        sellerName: named.seller.name,
        sellerCreated: false,
        platformName: platform.name,
        previousBid: null,
        previousMyBid: null,
        refreshes: [],
      };
    }
  }

  const sellerName = input.sellerName?.trim() ?? "";
  if (!sellerName) {
    throw new AuctionActionBlockedError(
      "no-seller",
      "This listing names no seller. Name the seller in the window before saving."
    );
  }

  // A dry run must leave no trace, so it looks the seller up instead of resolving them: a name that
  // matches nothing is reported as a contact that *would* be created, which is the answer the
  // collector is checking before they press Save.
  const existingSeller = await collectionDb(collectionId).contact.findFirst({
    where: { collectionId, name: { equals: sellerName, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  const sellerId = dryRun
    ? existingSeller?.id ?? null
    : await resolvePurchaseContact(collectionId, { name: sellerName, role: "seller" });
  if (!dryRun && !sellerId) {
    throw new AuctionActionBlockedError("no-seller", "That seller could not be resolved.");
  }

  // A named sale was looked for above and there is none open, so this lot starts it; only a
  // marketplace basket joins whatever the seller already has open (#352).
  const open =
    sellerId && !rules.parcelIsNamedSale
      ? await findOpenAuctionSale(ownerId, collectionId, sellerId, platform.id)
      : null;
  const newSaleName = rules.parcelIsNamedSale ? input.saleName!.trim() : null;

  if (dryRun) {
    return {
      outcome: "created",
      lotId: null,
      saleId: open?.id ?? null,
      saleName:
        open?.name ??
        newSaleName ??
        deriveAuctionSaleName(existingSeller?.name ?? sellerName, platform.name),
      saleCurrency:
        open?.currency ?? (await resolveNewSaleCurrency(collectionId, sellerId, platform.id)),
      saleCreated: !open,
      sellerId,
      sellerName: existingSeller?.name ?? sellerName,
      sellerCreated: !existingSeller,
      platformName: platform.name,
      previousBid: null,
      previousMyBid: null,
      refreshes: [],
    };
  }

  const saleId =
    open?.id ??
    (await createAuctionSale(ownerId, collectionId, {
      sellerId: sellerId!,
      platformId: platform.id,
      // A house's sale is named after the house's own (`Christoph Gärtner 66th Auction`), which is
      // also what the next lot from it is matched on; a basket takes the derived name.
      name: newSaleName,
      url: null,
      // A marketplace basket has no closing date of its own; the first lot's is a harmless seed the
      // sale's own screen edits, exactly as the add-lot dialog seeds it (#352).
      endsAt: input.endsAt,
      currency: "",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    }));

  const lotId = await createAuctionLot(ownerId, collectionId, {
    auctionSaleId: saleId,
    lotNo: input.lotNo,
    url: input.url,
    title: input.title,
    endsAt: input.endsAt,
    startingPrice: input.startingPrice,
    ...lotFigures,
    maxBid: null,
    notes: null,
  });

  const sale = await collectionDb(collectionId).auctionSale.findUniqueOrThrow({
    where: { id: saleId, collectionId },
    select: { name: true, currency: true },
  });
  return {
    outcome: "created",
    lotId,
    saleId,
    saleName: sale.name,
    saleCurrency: sale.currency,
    saleCreated: !open,
    sellerId: sellerId!,
    sellerName: existingSeller?.name ?? sellerName,
    sellerCreated: !existingSeller,
    platformName: platform.name,
    previousBid: null,
    previousMyBid: null,
    refreshes: [],
  };
}

/** One tracked lot, named for a marketplace listing the Assistant is standing on (#575). */
export interface AuctionLotListingMatch {
  /** The marketplace's own offer id this answers for — the key the caller asked under. */
  platformOfferId: string;
  lotId: string;
  /** The lot's own short number (#432) — what the chip leads with, as the offer marker leads with
   *  `offerNo`, and what the quick-jump box takes after `lot` (#431). */
  auctionLotNo: number;
  title: string;
  /** The parcel the lot sits in: on a marketplace that is the seller's open sale (#352), which is
   *  what tells one watched auction from another when several are up from the same shop. */
  saleName: string;
  /** How the bidding went, derived (ADR-0021 §4) — `pending` while it is still open. A listing may
   *  be re-read long after it closed, and "this is the lot you lost" is a different answer from
   *  "this is the lot you are bidding on". */
  outcome: AuctionLotOutcome;
  /** The lot is marked *not stamps* (#1624), with what it is when the collector said. */
  notStamps: boolean;
  notStampsDescription: string | null;
  /** Where the lot is on the instance, **relative**: the sale's screen, focused on the lot (#431's
   *  own address for one), since a lot has no page of its own. */
  path: string;
  matchedBy: "lot-no" | "url";
  /** The collector's own labels on the lot (#1625) — what the agent API reports beside the rest. */
  tags: TagSummary[];
}

/** How many listings one lookup answers for. A listing page asks about itself, so this is a ceiling
 *  on a caller that asks about a list, not a figure any page here reaches. */
export const AUCTION_LOT_LISTING_LOOKUP_LIMIT = 200;

/**
 * The collection's own **auction lots** for a batch of marketplace listings, keyed on the
 * marketplace's offer ids (#575). Unmatched ids are absent rather than present as nulls.
 *
 * This is the buying-side counterpart of `findOffersForListings` (#466), and it asks the same
 * question of the same ids — but of the watchlist rather than the shop, because on Allegro the two
 * are the same URL and the same markup and only the collection can tell a listing it is *selling*
 * from one it is *bidding on*.
 *
 * The rule is `findCapturedLot`'s, unchanged and for its reasons: the id is looked for in `lotNo`,
 * where a capture writes the marketplace's number — exact, and scoped to sales on the collection's
 * Allegro platform, since `lotNo` is a shared field and a house sale's `Lot 42` is another
 * vocabulary — and in the `url`, at the address's own boundaries. Both, because a lot added by hand
 * carries whichever of the two the collector happened to type.
 *
 * It is resolved **in memory** (`urlNamesPlatformOffer`) over the collection's addressed lots rather
 * than as an `OR` per id, exactly as the offer-side lookup is: a batch of ids would otherwise be a
 * handful of `LIKE` arms each, while the addresses are two small columns read once.
 *
 * An unset Allegro platform costs only the `lotNo` half: a lot whose stored address names the
 * listing is still the lot this listing is, and a lookup that answered nothing until a Settings tab
 * was filled in would look broken rather than empty — the same call the offer side makes.
 */
export async function findLotsForListings(
  ownerId: string,
  collectionId: string,
  platformOfferIds: string[]
): Promise<AuctionLotListingMatch[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const ids = [...new Set(platformOfferIds.filter((id) => /^\d+$/.test(id)))].slice(
    0,
    AUCTION_LOT_LISTING_LOOKUP_LIMIT
  );
  if (ids.length === 0) return [];

  const [collection, platform, candidates] = await Promise.all([
    collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { slug: true } }),
    getModulePlatform(collectionId, ALLEGRO_PLATFORM_MODULE),
    // Newest first, as `findCapturedLot` reads them: a relisted piece bid on twice leaves an older
    // lot behind, and the current auction is the one the collector is standing on.
    collectionDb(collectionId).auctionLot.findMany({
      where: {
        auctionSale: { collectionId },
        OR: [{ url: { not: null } }, { lotNo: { not: null } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        auctionLotNo: true,
        lotNo: true,
        url: true,
        title: true,
        status: true,
        myBid: true,
        finalPrice: true,
        wonTie: true,
        notStamps: true,
        notStampsDescription: true,
        _count: { select: { lines: true } },
        auctionSale: { select: { id: true, name: true, platformId: true } },
        tags: TAG_SUMMARY_SELECT,
      },
    }),
  ]);
  if (!collection) return [];

  type Candidate = (typeof candidates)[number];
  const resolved = new Map<string, { lot: Candidate; matchedBy: AuctionLotListingMatch["matchedBy"] }>();
  for (const id of ids) {
    for (const lot of candidates) {
      if (platform && lot.lotNo === id && lot.auctionSale.platformId === platform.id) {
        resolved.set(id, { lot, matchedBy: "lot-no" });
        break;
      }
      if (urlNamesPlatformOffer(lot.url, id)) {
        resolved.set(id, { lot, matchedBy: "url" });
        break;
      }
    }
  }
  if (resolved.size === 0) return [];

  // Derived names for the matched lots the collector never titled, one read for the batch
  // — the labeller the offer-side lookup builds only when some offer needs it (#466).
  const matched = [...new Set([...resolved.values()].map((entry) => entry.lot))];
  const derived = await lotTitlesFor(collectionId, matched);

  const matches: AuctionLotListingMatch[] = [];
  for (const [platformOfferId, { lot, matchedBy }] of resolved) {
    matches.push({
      platformOfferId,
      lotId: lot.id,
      auctionLotNo: lot.auctionLotNo,
      title:
        auctionLotName({
          title: lot.title,
          derivedTitle: derived.get(lot.id) ?? null,
          lotNo: lot.lotNo,
        }) ?? "Untitled lot",
      saleName: lot.auctionSale.name,
      outcome: lotOutcome({
        status: lot.status as AuctionLotStatus,
        myBid: money(lot.myBid),
        finalPrice: money(lot.finalPrice),
        wonTie: lot.wonTie,
      }),
      notStamps: lot.notStamps,
      notStampsDescription: lot.notStampsDescription,
      path: `/c/${encodeURIComponent(collection.slug)}/auctions/sales/${lot.auctionSale.id}?lot=${lot.id}`,
      matchedBy,
      tags: orderTagSummaries(lot.tags),
    });
  }
  return matches;
}

/**
 * Edit a lot, including **moving it to another sale** — which is how a lot lands in the right
 * parcel after the fact, when the open sale proposed at creation turned out to be the wrong one.
 *
 * The bid stamps `checkedAt` only when it actually changed: reopening the dialog to fix a title
 * must not make a three-day-old observation look current.
 */
export async function updateAuctionLot(
  ownerId: string,
  collectionId: string,
  lotId: string,
  input: AuctionLotInput
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await assertSaleInCollection(collectionId, input.auctionSaleId);

  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { currentBid: true, maxBid: true },
  });
  const bidChanged = money(current.currentBid) !== input.currentBid;

  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: {
      auctionSaleId: input.auctionSaleId,
      lotNo: input.lotNo,
      url: input.url,
      title: input.title,
      endsAt: input.endsAt,
      startingPrice: input.startingPrice,
      currentBid: input.currentBid,
      ...(bidChanged ? { checkedAt: input.currentBid !== null ? new Date() : null } : {}),
      myBid: input.myBid,
      maxBid: input.maxBid,
      ...ceilingNoteAfter(current.maxBid, input.maxBid),
      notes: input.notes,
    },
  });
  forgetRealizationRatios();
}

/**
 * What a write of the ceiling set apart does to its note (#1627). The note explains the figure the
 * agent API wrote it with, so a write that changes or clears that figure without restating the note
 * takes the note away rather than leaving it to explain a ceiling it was never written for. An
 * unchanged figure keeps it — the lot dialog restates every field on save.
 */
function ceilingNoteAfter(
  current: Prisma.Decimal | null,
  next: string | null
): { ceilingNote?: null } {
  return money(current) === next ? {} : { ceilingNote: null };
}

/** What marking a lot *not stamps* (#1624) writes: the mark, and what the thing is. */
export interface AuctionLotNotStampsInput {
  notStamps: boolean;
  /** A short description of what the lot is — *Michel Europe catalogue 2019*. Optional, and the
   * label of the expense a won lot settles into; without one the lot's own name stands in. Ignored
   * (and cleared) when the mark is removed. */
  description: string | null;
}

/**
 * Mark a lot as **not stamps**, restate what it is, or remove the mark (#1624).
 *
 * The collector bids on catalogues, literature and accessories too, and tracks them like any lot.
 * Such a lot carries no lines, so without the mark it reads as *Not described* for ever, as if its
 * stamps were still to be entered. Marked, it carries **no lines** — the mark is refused while the
 * lot holds any, and a line is refused while it is marked, so the two never meet — and has no
 * catalogue value or recommendation, which follow from the lines. A won one settles as a purchase
 * expense ({@link settleAuctionSale}). A forgery is a stamp (#1000) and does not take this mark.
 *
 * The mark is set at any point before settlement; it is **removed only while the lot is open**, as
 * #1624 settles it — once the bidding is over the lot is what it was bid on as.
 */
export async function setAuctionLotNotStamps(
  ownerId: string,
  collectionId: string,
  lotId: string,
  input: AuctionLotNotStampsInput
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  if (input.notStamps) {
    const lines = await collectionDb(collectionId).auctionLotLine.count({ where: { auctionLotId: lotId } });
    if (lines > 0) {
      throw new AuctionActionBlockedError(
        "has-lines",
        `This lot has ${lines} stamp${lines === 1 ? "" : "s"} entered. Remove ${lines === 1 ? "it" : "them"} before marking the lot as not stamps.`
      );
    }
  } else if (lot.notStamps && lot.status !== "open") {
    throw new AuctionActionBlockedError(
      "not-stamps",
      "The not-stamps mark can only be removed while the lot is open."
    );
  }
  const description = input.notStamps ? input.description?.trim() || null : null;
  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: { notStamps: input.notStamps, notStampsDescription: description },
  });
  forgetRealizationRatios();
}

/**
 * The inline bid refresh — one field, one click, from the list (#351).
 *
 * Always stamps `checkedAt`, including when the figure is unchanged: "still at 40" is exactly the
 * observation the staleness signal is asking for, and refusing to record it would leave the lot
 * looking neglected for having been checked. Clearing the field clears both, because there is then
 * no observation to date.
 */
export async function setAuctionLotBid(
  ownerId: string,
  collectionId: string,
  lotId: string,
  currentBid: string | null
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: { currentBid, checkedAt: currentBid !== null ? new Date() : null },
  });
}

/** Record that a lot was looked at and the bid had not moved. The same observation
 * {@link setAuctionLotBid} makes, without retyping a figure that has not changed. A lot with no bid
 * recorded at all is left alone — there is nothing to confirm. */
export async function touchAuctionLotChecked(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { currentBid: true },
  });
  if (current.currentBid === null) return;
  await collectionDb(collectionId).auctionLot.update({ where: { id: lotId }, data: { checkedAt: new Date() } });
}

/**
 * Record the bid the collector has placed at the platform, from the list.
 *
 * Placing a bid is also *seeing* the lot — the price is right there on the screen you place it
 * from — but the price itself is not being reported here, so `checkedAt` is left alone: it dates
 * observations of `currentBid`, and inferring one from a different field would age wrong.
 */
export async function setAuctionLotMyBid(
  ownerId: string,
  collectionId: string,
  lotId: string,
  myBid: string | null
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await collectionDb(collectionId).auctionLot.update({ where: { id: lotId }, data: { myBid } });
}

/** Set a ceiling **apart** from the bid from the list (#1515), or clear it with null — the ceiling
 * then follows the bid again (`ceilingOf`). */
export async function setAuctionLotMaxBid(
  ownerId: string,
  collectionId: string,
  lotId: string,
  maxBid: string | null
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { maxBid: true },
  });
  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: { maxBid, ...ceilingNoteAfter(current.maxBid, maxBid) },
  });
}

/**
 * Record the bid and the separate ceiling in one write (#1515): *Bid this* places a recommended bid
 * and lets the ceiling follow it (`maxBid` null), and its undo puts both figures back exactly as they
 * were. One update, so the row can never be read with the new bid against the old ceiling.
 */
export async function setAuctionLotMyBidAndCeiling(
  ownerId: string,
  collectionId: string,
  lotId: string,
  figures: { myBid: string | null; maxBid: string | null }
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { maxBid: true },
  });
  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: {
      myBid: figures.myBid,
      maxBid: figures.maxBid,
      ...ceilingNoteAfter(current.maxBid, figures.maxBid),
    },
  });
}

// ── Outcome (#354) ──────────────────────────────────────────────────────────

/**
 * What the row's ⋮ menu records: a move along the lot's **lifecycle**, never an outcome.
 *
 * Won/lost/observed are not recordable and never were facts — they follow from the money (ADR-0021
 * §4). What the collector actually does at the end of an auction is go and look at the figures, so
 * that is what this takes: `closed` carries what the lot fetched, `cancelled` says there was no
 * result to have, and `open` is the undo.
 *
 * `wonTie` rides along with `closed` because it is the one thing the figures cannot say. It is
 * required exactly when `finalPrice` equals the collector's own maximum and meaningless otherwise;
 * {@link recordAuctionLotTransition} enforces both halves.
 */
export type AuctionLotTransition =
  | { status: "closed"; finalPrice: string | null; wonTie: boolean | null }
  | { status: "cancelled" }
  | { status: "open" };

/**
 * Freeze the base-currency rate for a lot's result (ADR-0009 §4, the rule `Purchase` follows at
 * `purchasedAt`). Best-effort: a lookup that fails with nothing cached stores `null` rather than
 * refusing to record the outcome — the observation is the valuable half, and an unconvertible
 * figure is still a figure in the sale's own currency.
 */
async function freezeLotFxRate(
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

/**
 * Move a lot along its lifecycle — the fork at the end of ADR-0021 §7 (#354), rewritten for §4.
 *
 * Closing a lot is **confirming its figures**, not filing a verdict. What comes back out is derived
 * by `lotOutcome`, so the only judgements this makes are about whether the figures can be read at
 * all, and there are exactly two:
 *
 * - **A price is required unless no bid was placed.** A lot the collector bid on and then lost sight
 *   of used to be filed "lost with no figure", and that state is retired: the honest way to say "I
 *   never saw what it went for" is to leave the lot `open`, or to clear the bid if it was really
 *   never placed. Nothing is inferred from the last observed bid — that figure is a lower bound, and
 *   promoting it to a result would poison the very data #24 consumes.
 * - **A tie needs answering.** Equal figures are the one case the arithmetic cannot resolve, so
 *   `wonTie` is demanded there and refused everywhere else, where it would mean nothing.
 *
 * `cancelled` and `open` clear the price, its rate and the tie-break together: a cancelled listing
 * carries no result, and a lot put back in play must not keep a figure describing how it ended.
 *
 * Settlement (#28) still starts from a sale holding won lots — it just reads them off the money now
 * instead of off a flag, so a sale reaches that state by having its figures entered rather than by
 * being told twice.
 */
export async function recordAuctionLotTransition(
  ownerId: string,
  collectionId: string,
  lotId: string,
  transition: AuctionLotTransition
): Promise<{ askToFinish: AuctionSaleFinishAsk | null }> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await collectionDb(collectionId).auctionLot.update({
    where: { id: lotId },
    data: await lotTransitionData(collectionId, lotId, transition),
  });
  forgetRealizationRatios();
  // Closing the sale's last open lot asks whether to finish the sale too (#1954). Reopening a lot
  // can never leave a sale ready, so only a close or a cancel looks. The agent API's own close does
  // not ask: the sale is left marked as ready, and asks when its screen is next opened.
  const askToFinish = transition.status === "open" ? null : await saleFinishAsk(collectionId, lot.auctionSaleId);
  return { askToFinish };
}

/** What `cancelled` and `open` write: no result, so no price, no rate and no tie-break. */
const NO_LOT_RESULT = { finalPrice: null, fxRateToBase: null, wonTie: null } as const;

/**
 * The columns a move along the lifecycle writes, with both of its judgements made —
 * {@link recordAuctionLotTransition}'s rules, kept in one place so the agent API's
 * {@link recordAuctionLotOutcomeThroughApi} (#1628) closes a lot exactly as the row's ⋮ menu does,
 * and the outcome derived from the same figures cannot differ between the two.
 */
async function lotTransitionData(
  collectionId: string,
  lotId: string,
  transition: AuctionLotTransition
): Promise<{
  status: AuctionLotTransition["status"];
  finalPrice: string | null;
  fxRateToBase: Prisma.Decimal | null;
  wonTie: boolean | null;
}> {
  if (transition.status !== "closed") return { status: transition.status, ...NO_LOT_RESULT };

  const row = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: {
      myBid: true,
      auctionSale: {
        select: { currency: true, collection: { select: { baseCurrency: true } } },
      },
    },
  });

  if (row.myBid !== null && transition.finalPrice === null) {
    throw new AuctionActionBlockedError(
      "no-price",
      "Enter what this lot went for. If you never actually bid on it, clear your own bid first — that records it as one you only watched."
    );
  }

  // The tie is the sole thing about the outcome that the money cannot say, so it is stored only
  // where it means something and demanded only there. Anywhere else it would be a second, silently
  // disagreeing answer to a question the figures already settle.
  const tie = row.myBid !== null && transition.finalPrice !== null && row.myBid.equals(transition.finalPrice);
  if (tie && transition.wonTie === null) {
    throw new AuctionActionBlockedError(
      "tie-unresolved",
      "This lot went for exactly your own maximum, so the figures cannot say whether it was yours — whoever bid that amount first won it. Say which it was."
    );
  }

  // A rate exists to convert a figure. With no price recorded there is nothing to convert, and
  // storing today's rate against an absent observation would only look like data.
  const fxRateToBase =
    transition.finalPrice === null
      ? null
      : await freezeLotFxRate(
          collectionId,
          row.auctionSale.currency,
          row.auctionSale.collection.baseCurrency
        );

  // Re-freezing on a corrected price is intended: the rate travels with the figure it converts.
  return {
    status: "closed",
    finalPrice: transition.finalPrice,
    fxRateToBase,
    wonTie: tie ? transition.wonTie : null,
  };
}

// ── Composition (#353) ──────────────────────────────────────────────────────

/** The lot's own currency and fees, for costing its composition against what it will cost. */
async function lotCostingContext(
  collectionId: string,
  lotId: string
): Promise<{ currency: string; costed: string | null; fees: { premiumPercent: string | null; premiumFixed: string | null } }> {
  const lot = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: {
      currentBid: true,
      finalPrice: true,
      auctionSale: { select: { currency: true, premiumPercent: true, premiumFixed: true } },
    },
  });
  return {
    currency: lot.auctionSale.currency,
    costed: money(lot.finalPrice ?? lot.currentBid),
    fees: {
      premiumPercent: money(lot.auctionSale.premiumPercent),
      premiumFixed: money(lot.auctionSale.premiumFixed),
    },
  };
}

/** What one lot is made of, valued — the composition editor's read (#353). Empty rather than absent
 * for a lot nothing has been entered against, which is where every lot starts. */
export async function getAuctionLotComposition(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<
  AuctionLotComposition & { allIn: string | null; headroom: string | null; headroomHigh: string | null }
> {
  await assertLotOwner(ownerId, collectionId, lotId);
  const [context, compositions] = await Promise.all([
    lotCostingContext(collectionId, lotId),
    valuateAuctionLotLines(collectionId, [lotId]),
  ]);
  const composition = compositions.get(lotId) ?? emptyComposition(lotId, context.currency);
  return {
    ...composition,
    // Premium only, shipping excluded — the row's rule, so the dialog and the row it was opened
    // from can never disagree about what the lot costs.
    allIn: allIn(context.costed, context.fees),
    headroom: headroom(composition.catalogValue, context.costed, context.fees),
    headroomHigh:
      composition.catalogValueHigh === null
        ? null
        : headroom(composition.catalogValueHigh, context.costed, context.fees),
  };
}

// ── Duplicate warning (#369) ────────────────────────────────────────────────

/** How far the family walk climbs or descends before giving up. A variant tree is two or three
 * levels deep in practice; the cap is only there so a cycle cannot turn this into a loop. */
const MAX_VARIANT_DEPTH = 8;

/**
 * Each stamp's variant family **through the umbrella** — its unknown-variant ancestors and all of
 * its variant descendants, excluding itself and excluding its siblings (see `sameStamp`).
 *
 * Resolved by level rather than per stamp: the input is the handful of stamps sitting in lots the
 * collector is currently winning, and a tree that shallow costs a couple of round trips whichever
 * way it is walked.
 */
async function variantFamilies(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, string[]>> {
  const out = new Map(stampIds.map((id) => [id, new Set<string>()]));
  if (stampIds.length === 0) return new Map();

  // Upward: a node contributes its parent only when the node itself *acts as* a variant. A child
  // that does not is a stamp in its own right, and its parent is no umbrella over it.
  let up = new Map(stampIds.map((id) => [id, new Set([id])]));
  for (let depth = 0; depth < MAX_VARIANT_DEPTH && up.size > 0; depth++) {
    const rows = await collectionDb(collectionId).stamp.findMany({
      where: { id: { in: [...up.keys()] }, collectionId },
      select: { id: true, parentId: true, ...VARIANT_FLAG_SELECT },
    });
    const next = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.parentId || !childIsVariant(row)) continue;
      const origins = up.get(row.id)!;
      for (const origin of origins) out.get(origin)!.add(row.parentId);
      const carried = next.get(row.parentId) ?? new Set<string>();
      for (const origin of origins) carried.add(origin);
      next.set(row.parentId, carried);
    }
    up = next;
  }

  // Downward: every variant child, and their variant children in turn. An umbrella's descendants
  // are the specific variants "variant unrecorded" could turn out to mean.
  let down = new Map(stampIds.map((id) => [id, new Set([id])]));
  for (let depth = 0; depth < MAX_VARIANT_DEPTH && down.size > 0; depth++) {
    const rows = await collectionDb(collectionId).stamp.findMany({
      where: { parentId: { in: [...down.keys()] } },
      select: { id: true, parentId: true, ...VARIANT_FLAG_SELECT },
    });
    const next = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.parentId || !childIsVariant(row)) continue;
      const origins = down.get(row.parentId)!;
      for (const origin of origins) out.get(origin)!.add(row.id);
      const carried = next.get(row.id) ?? new Set<string>();
      for (const origin of origins) carried.add(origin);
      next.set(row.id, carried);
    }
    down = next;
  }

  return new Map([...out].map(([id, family]) => [id, [...family]]));
}

/** What the at-risk read says of a lot being won, with enough of each line to name it. */
const AT_RISK_SELECT = {
  id: true,
  auctionLotNo: true,
  title: true,
  auctionSaleId: true,
  lines: {
    select: {
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      condition: { select: { name: true, abbreviation: true } },
      possibleConditions: {
        select: { conditionId: true, condition: { select: { name: true, abbreviation: true } } },
      },
      certificateStatus: { select: { name: true, abbreviation: true } },
      format: { select: { name: true, abbreviation: true } },
      stamp: {
        select: {
          name: true,
          catalogNumbers: { select: { catalogVendorId: true, number: true } },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          issueMemberships: { select: { issueId: true }, take: 1 },
        },
      },
    },
  },
} satisfies Prisma.AuctionLotSelect;

/**
 * The lines of every lot the collector is **winning** — what the duplicate warning is checked
 * against (#369).
 *
 * "Winning" is the existing `leading` signal (open, the collector's bid still covers the price) plus
 * `won-pending` (past `endsAt`, was leading, outcome not yet confirmed), computed by the very
 * helpers the lot list's chips use so the two can never disagree about which lots are in play.
 * Outbid, merely watched and historical lots are deliberately absent: a lot somebody else is
 * winning costs nothing to also bid on, and a lot lost last year means "still looking".
 *
 * Returned whole rather than queried per line. The set is bounded by what one person is bidding on
 * at one time, so the dialogs fetch it once and match every keystroke against it in memory.
 */
export async function listAtRiskLotLines(
  ownerId: string,
  collectionId: string
): Promise<AtRiskLine[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return atRiskLotLines(collectionId);
}

/** {@link listAtRiskLotLines} without the ownership check, for callers inside this module that have
 * already made it — the lot list's duplicate filter and its facet count. */
async function atRiskLotLines(collectionId: string): Promise<AtRiskLine[]> {
  const rows = await collectionDb(collectionId).auctionLot.findMany({
    // A signal only says something about a lot still in play, hence `open` — `won-pending` is an
    // open lot whose `endsAt` has passed, not a closed one.
    where: { status: "open", auctionSale: { collectionId } },
    select: SIGNAL_SELECT,
  });

  const now = new Date();
  const winningIds = rows.flatMap((row) => {
    const input = {
      status: "open" as const,
      endsAt: row.endsAt,
      currentBid: money(row.currentBid),
      myBid: money(row.myBid),
      maxBid: money(row.maxBid),
      fees: {
        premiumPercent: money(row.auctionSale.premiumPercent),
        premiumFixed: money(row.auctionSale.premiumFixed),
      },
    };
    return lotHasSignal("leading", input, now) || lotHasSignal("won-pending", input, now) ? [row.id] : [];
  });
  if (winningIds.length === 0) return [];

  const [winning, areas, issuePrefixes] = await Promise.all([
    collectionDb(collectionId).auctionLot.findMany({
      where: { id: { in: winningIds }, auctionSale: { collectionId } },
      select: AT_RISK_SELECT,
    }),
    // Named the way every other stamp surface names them (#357/#377), so the banner and the line
    // list the collector is looking at print the same catalog number the same way.
    readCollectionAreas(collectionId),
    loadIssuePrefixMap(collectionId),
  ]);
  const stampIds = [...new Set(winning.flatMap((row) => row.lines.map((l) => l.stampId)))];
  if (stampIds.length === 0) return [];
  const families = await variantFamilies(collectionId, stampIds);
  const { primaryVendorByArea, vendorMapFor } = buildAreaVendorMaps(areas, issuePrefixes);

  return winning.flatMap((row) =>
    row.lines.map((line) => {
      const link =
        line.stamp.stampAreaLinks.find((l) => l.isPrimary) ?? line.stamp.stampAreaLinks[0];
      const areaId = link?.collectionAreaId ?? null;
      const primaryVendorId = areaId ? (primaryVendorByArea.get(areaId) ?? null) : null;
      const leading =
        line.stamp.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ??
        line.stamp.catalogNumbers[0] ??
        null;
      const issueId = line.stamp.issueMemberships[0]?.issueId ?? null;
      const catalogLabel = leading
        ? formatStampCN(leading.number, vendorMapFor(areaId, issueId).get(leading.catalogVendorId))
        : null;
      return {
        lotId: row.id,
        auctionLotNo: row.auctionLotNo,
        saleId: row.auctionSaleId,
        lotTitle: row.title,
        stampId: line.stampId,
        familyIds: families.get(line.stampId) ?? [],
        // A stamp with neither a number nor a name is still worth warning about, so the label falls
        // through to a dash rather than the warning falling through to silence.
        stampLabel: catalogLabel ?? line.stamp.name ?? "—",
        conditionId: line.conditionId,
        // `MNH or MH`, or unknown, while the line's condition is not settled (#1623).
        conditionLabel: line.condition
          ? line.condition.abbreviation || line.condition.name
          : lineConditionLabel(
              { conditionId: null, possibleConditionIds: line.possibleConditions.map((p) => p.conditionId) },
              line.possibleConditions.map((p) => ({ id: p.conditionId, ...p.condition }))
            ).short,
        formatId: line.formatId,
        formatLabel: line.format ? line.format.abbreviation || line.format.name : null,
        certificateStatusId: line.certificateStatusId,
        certificateStatusLabel: line.certificateStatus
          ? line.certificateStatus.abbreviation || line.certificateStatus.name
          : null,
      };
    })
  );
}

/** A line's condition as it is written (#1623): settled, or the set it may be in — empty for
 * unknown. A set of one is that condition (`normalizeLineCondition`). */
function lineConditionCreate(input: AuctionLotLineInput) {
  const { conditionId, possibleConditionIds } = normalizeLineCondition(input);
  return {
    conditionId,
    possibleConditions: { create: possibleConditionIds.map((id) => ({ conditionId: id })) },
  };
}

/** The same for an edit, which replaces whatever set the line held. */
function lineConditionUpdate(input: AuctionLotLineInput) {
  const { conditionId, possibleConditionIds } = normalizeLineCondition(input);
  return {
    conditionId,
    possibleConditions: {
      deleteMany: {},
      create: possibleConditionIds.map((id) => ({ conditionId: id })),
    },
  };
}

/** Verify the dictionary rows a line points at belong to this collection. Both FKs are `Restrict`,
 * and a stamp from another collection would otherwise be caught only by the database. */
async function assertLineTargets(collectionId: string, input: AuctionLotLineInput): Promise<void> {
  const { conditionId, possibleConditionIds } = normalizeLineCondition(input);
  const conditionIds = conditionId !== null ? [conditionId] : possibleConditionIds;
  const [stamp, conditions, certificate, format] = await Promise.all([
    collectionDb(collectionId).stamp.findFirst({ where: { id: input.stampId, collectionId }, select: { id: true } }),
    conditionIds.length > 0
      ? collectionDb(collectionId).stampCondition.count({
          where: { id: { in: conditionIds }, collectionId, ...COPY_CONDITION_WHERE },
        })
      : Promise.resolve(0),
    input.certificateStatusId
      ? collectionDb(collectionId).certificateStatus.findFirst({
          where: { id: input.certificateStatusId, collectionId },
          select: { id: true },
        })
      : Promise.resolve(null),
    input.formatId
      ? collectionDb(collectionId).stampFormat.findFirst({
          where: { id: input.formatId, collectionId },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);
  if (!stamp) throw new AuctionActionBlockedError("bad-line", "Pick the stamp this line is about.");
  // No condition at all is *unknown* (#1623), a real answer; a condition that resolved to nothing
  // is not.
  if (conditions !== conditionIds.length) {
    throw new AuctionActionBlockedError("bad-line", "That condition no longer exists.");
  }
  // Null is "none" and needs no row (ADR-0006 §2 / ADR-0020); a non-null id that resolved to
  // nothing does.
  if (input.certificateStatusId && !certificate) {
    throw new AuctionActionBlockedError("bad-line", "That certificate status no longer exists.");
  }
  if (input.formatId && !format) {
    throw new AuctionActionBlockedError("bad-line", "That format no longer exists.");
  }
}

/**
 * The stamps a line target names: one stamp, or **every stamp on a whole checklist**.
 *
 * Picking a set is how a lot that says "Michel 1–12, complete" is described without twelve trips
 * through the picker — the same convenience the purchase-order intake offers (#121), resolved the
 * same way. The target is a checklist rather than an issue (#531): a publication may carry several
 * goals, and "the complete set" of one that carries a basic and a specialized list is a question
 * only a named checklist answers. A lot's composition stays a list of per-stamp lines: the
 * checklist is an entry shortcut, never a thing a line points at, because the catalogue value has
 * to be summed per stamp and a lost lot has to be attributable per stamp.
 */
export async function resolveAuctionLineStamps(
  collectionId: string,
  target: { stampId?: string | null; checklistId?: string | null }
): Promise<string[]> {
  if (target.checklistId) {
    const checklist = await collectionDb(collectionId).checklist.findFirst({
      where: { id: target.checklistId, collectionId },
      select: {
        name: true,
        // The lot's lines come out in the order the set reads (#764).
        stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true }, orderBy: [...CHECKLIST_STAMP_ORDER] },
      },
    });
    if (!checklist) {
      throw new AuctionActionBlockedError("bad-line", "That checklist no longer exists.");
    }
    if (checklist.stamps.length === 0) {
      throw new AuctionActionBlockedError(
        "bad-line",
        `"${checklist.name}" has no stamps on it yet, so there is nothing to add.`
      );
    }
    return checklist.stamps.map((s) => s.stampId);
  }
  if (target.stampId) return [target.stampId];
  throw new AuctionActionBlockedError("bad-line", "Pick the stamp this line is about.");
}

/** Add a line to a lot's composition. */
export async function createAuctionLotLine(
  ownerId: string,
  collectionId: string,
  lotId: string,
  input: AuctionLotLineInput
): Promise<string> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  assertHoldsStamps(lot);
  await assertLineTargets(collectionId, input);
  const line = await collectionDb(collectionId).auctionLotLine.create({
    data: {
      auctionLotId: lotId,
      stampId: input.stampId,
      ...lineConditionCreate(input),
      certificateStatusId: input.certificateStatusId,
      formatId: input.formatId,
      quantity: input.quantity,
    },
    select: { id: true },
  });
  forgetRealizationRatios();
  return line.id;
}

/**
 * Replace a lot's lines with the ones the collector accepted from an AI read of the lot (#3266) —
 * the same write as the agent API's `set_auction_lot_lines` (every line checked before anything is
 * written, the old lines replaced), minus the review marker: the collector pressed Save lines
 * themselves, so there is nothing left for them to confirm.
 */
export async function replaceAuctionLotLines(
  ownerId: string,
  collectionId: string,
  lotId: string,
  lines: AuctionLotLineInput[]
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  if (lines.length > 0) assertHoldsStamps(lot);
  for (const line of lines) await assertLineTargets(collectionId, line);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionLotLine.deleteMany({ where: { auctionLotId: lotId } });
    for (const line of lines) {
      await tx.auctionLotLine.create({
        data: {
          auctionLotId: lotId,
          stampId: line.stampId,
          ...lineConditionCreate(line),
          certificateStatusId: line.certificateStatusId,
          formatId: line.formatId,
          quantity: line.quantity,
        },
      });
    }
  });
  forgetRealizationRatios();
}

/** Resolve a line the owner may act on, along with the lot it belongs to. */
async function assertLineOwner(
  ownerId: string,
  collectionId: string,
  lineId: string
): Promise<{
  id: string;
  auctionLotId: string;
  purchaseLotId: string | null;
  purchaseExpenseId: string | null;
}> {
  const line = await collectionDb(collectionId).auctionLotLine.findFirst({
    where: { id: lineId, auctionLot: { auctionSale: { collectionId, collection: { ownerId } } } },
    select: {
      id: true,
      auctionLotId: true,
      auctionLot: { select: { purchaseLotId: true, purchaseExpenseId: true } },
    },
  });
  if (!line) throw new NotFoundError("Composition line not found");
  return {
    id: line.id,
    auctionLotId: line.auctionLotId,
    purchaseLotId: line.auctionLot.purchaseLotId,
    purchaseExpenseId: line.auctionLot.purchaseExpenseId,
  };
}

/** Edit a line — its stamp, condition, format or quantity. */
export async function updateAuctionLotLine(
  ownerId: string,
  collectionId: string,
  lineId: string,
  input: AuctionLotLineInput
): Promise<void> {
  const line = await assertLineOwner(ownerId, collectionId, lineId);
  assertLotEditable(line);
  await assertLineTargets(collectionId, input);
  await collectionDb(collectionId).auctionLotLine.update({
    where: { id: lineId },
    data: {
      stampId: input.stampId,
      ...lineConditionUpdate(input),
      certificateStatusId: input.certificateStatusId,
      formatId: input.formatId,
      quantity: input.quantity,
    },
  });
  forgetRealizationRatios();
}

/** Remove a line from a lot's composition. */
export async function deleteAuctionLotLine(
  ownerId: string,
  collectionId: string,
  lineId: string
): Promise<void> {
  const line = await assertLineOwner(ownerId, collectionId, lineId);
  assertLotEditable(line);
  await collectionDb(collectionId).auctionLotLine.delete({ where: { id: lineId } });
  forgetRealizationRatios();
}

/** Delete a lot. Composition lines cascade with it; a lot already settled is refused, because the
 * purchase lot on the other side would be left pointing at nothing. */
export async function deleteAuctionLot(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<void> {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await collectionDb(collectionId).auctionLot.delete({ where: { id: lotId } });
  forgetRealizationRatios();
}

// ── The *to review* marker (#1626) ──────────────────────────────────────────

/**
 * Record one agent API write on a lot: the *to review* marker is set, or added to if it already
 * stands (`nextApiReview`). **Every API write to a lot calls this**, in the same transaction as the
 * write itself, so a lot cannot be changed through the API and come out unmarked — the one exception
 * being a current bid, an observation rather than a change (`lotReviewFields`, #1652).
 *
 * It only ever sets. Nothing reachable from the agent API clears the marker — that is
 * {@link confirmAuctionLotReviews} and {@link confirmAuctionSaleReview}, the collector's act, and
 * `tests/unit/agent-api-operation-boundary.test.ts` holds the operation modules away from both.
 */
export async function markAuctionLotWrittenByApi(
  tx: DbTransaction,
  lotId: string,
  write: ApiReviewWrite,
  at: Date = new Date()
): Promise<void> {
  const current = await tx.auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { apiReviewAt: true, apiReviewCreated: true, apiReviewFields: true },
  });
  await tx.auctionLot.update({ where: { id: lotId }, data: nextApiReview(current, write, at) });
}

/** The same for a sale — one the API started, or whose terms it changed. A lot written into a sale
 * marks the lot; the sale shows it through its count rather than being marked itself. */
export async function markAuctionSaleWrittenByApi(
  tx: DbTransaction,
  saleId: string,
  write: ApiReviewWrite,
  at: Date = new Date()
): Promise<void> {
  const current = await tx.auctionSale.findUniqueOrThrow({
    where: { id: saleId },
    select: { apiReviewAt: true, apiReviewCreated: true, apiReviewFields: true },
  });
  await tx.auctionSale.update({ where: { id: saleId }, data: nextApiReview(current, write, at) });
}

/**
 * *Confirm*: the collector has reviewed these lots, so their markers go (#1626). One lot from its
 * ⋮ menu, or the ticked lots in view from the list's selection bar.
 *
 * Every id has to be a lot the owner holds in one collection, or nothing is written — a batch that
 * half-applied would leave the bar unable to say what it did. A lot without a marker is simply
 * already confirmed, so it is not an error; the answer is how many markers were actually cleared.
 *
 * Settled lots are confirmable too: the marker is about what the API did, and a settled lot can
 * still be carrying one from before it was settled.
 */
export async function confirmAuctionLotReviews(
  ownerId: string,
  collectionId: string,
  lotIds: string[]
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const ids = [...new Set(lotIds)];
  if (ids.length === 0) return 0;
  const owned = await collectionDb(collectionId).auctionLot.count({
    where: { id: { in: ids }, auctionSale: { collectionId } },
  });
  if (owned !== ids.length) throw new NotFoundError("Auction lot not found");
  const { count } = await collectionDb(collectionId).auctionLot.updateMany({
    where: { id: { in: ids }, apiReviewAt: { not: null } },
    data: CONFIRMED_API_REVIEW,
  });
  return count;
}

/**
 * *Confirm* for a whole sale (#1626): the sale's own marker and every one of its lots', in one
 * transaction. Returns how many lots were cleared, for the toast.
 */
export async function confirmAuctionSaleReview(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<number> {
  await assertSaleOwner(ownerId, collectionId, saleId);
  return collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionSale.update({ where: { id: saleId, collectionId }, data: CONFIRMED_API_REVIEW });
    const { count } = await tx.auctionLot.updateMany({
      where: { auctionSaleId: saleId, apiReviewAt: { not: null } },
      data: CONFIRMED_API_REVIEW,
    });
    return count;
  });
}

// ── Agent API writes (#1627) ────────────────────────────────────────────────
//
// The register an assistant keeps through the agent API: a lot added with its sale, corrected, its
// lines replaced, its ceiling set, the auction's bid recorded, a sale's terms edited. **It never
// bids** — nothing here writes `myBid`, the bid the collector placed by hand on the platform, and
// nothing reaches a platform. It records how an auction ended (#1628) by the app's own closing rules,
// and never settles a won lot.
//
// Each function is one transaction that **sets the *to review* marker (#1626) on what it touched**,
// so a write cannot land unmarked: the operation modules may import these and none of the writers
// above (`tests/unit/agent-api-operation-boundary.test.ts`), and that test also checks every one of
// these calls a marker setter. Ids arrive resolved — the operation layer names things for an agent —
// and each function re-proves them against the collection, as every writer here does.

/** The parcel rules of a platform, from its marketplace marker (#742): which number identifies a
 * listing, and whether a lot joins the sale of its name or the seller's open basket. A platform no
 * module captures from follows the basket rule, as the *Add lot* form does (#352). */
async function apiPlatformRules(
  collectionId: string,
  platformId: string
): Promise<{ id: string; name: string; lotNoIsListingId: boolean; parcelIsNamedSale: boolean }> {
  const platform = await collectionDb(collectionId).platform.findFirst({
    where: { id: platformId, collectionId },
    select: { id: true, name: true, platformModule: true },
  });
  if (!platform) {
    throw new AuctionActionBlockedError("no-platform", "Pick the platform this lot is listed on.");
  }
  const rules = captureModuleRules(platform.platformModule);
  return {
    id: platform.id,
    name: platform.name,
    lotNoIsListingId: rules?.lotNoIsListingId ?? false,
    parcelIsNamedSale: rules?.parcelIsNamedSale ?? false,
  };
}

/** A listing as the API names it, for recognising one already tracked. */
interface ApiListingKey {
  platformId: string;
  /** The platform's lot number **is** the listing's id (Allegro's offer number, #742). */
  lotNoIsListingId: boolean;
  url: string | null;
  lotNo: string | null;
  /** The sale the lot is in or would join — a house's lot number is unique only within it. */
  saleId: string | null;
}

/**
 * The lot already tracking a listing, or null — `find_tracked_auction_lots`' rule, asked before a
 * write so an add can never make a second lot for one auction (#1627).
 *
 * Where the platform's lot number is the listing's id, the offer number is looked for as the
 * capture looks for it (`findCapturedLot`): stored as a lot number on this platform, or inside any
 * stored address at the address's own boundaries, read off the link sent as well as off the number.
 * Elsewhere a lot number is a house's catalogue position — `Lot 1` is in every sale — so it is
 * matched **within the sale** only, and an address only as itself: a house's address may end in a
 * digit run another house's shares, which would refuse a lot nobody tracks.
 */
async function findLotTrackingListing(
  collectionId: string,
  listing: ApiListingKey,
  exceptLotId: string | null = null
): Promise<{ id: string } | null> {
  const arms: Prisma.AuctionLotWhereInput[] = [];
  const url = listing.url?.trim() || null;
  const lotNo = listing.lotNo?.trim() || null;
  if (url) arms.push({ url });
  if (listing.lotNoIsListingId) {
    const ids = new Set<string>();
    const fromUrl = url ? platformOfferIdFromUrl(url) : null;
    if (fromUrl) ids.add(fromUrl);
    if (lotNo && /^\d+$/.test(lotNo)) ids.add(lotNo);
    for (const id of ids) {
      arms.push({ lotNo: id, auctionSale: { collectionId, platformId: listing.platformId } });
      arms.push(...offerUrlMatchClauses(id));
    }
  } else if (lotNo && listing.saleId) {
    arms.push({ lotNo: { equals: lotNo, mode: "insensitive" }, auctionSaleId: listing.saleId });
  }
  if (arms.length === 0) return null;
  return collectionDb(collectionId).auctionLot.findFirst({
    where: {
      auctionSale: { collectionId },
      ...(exceptLotId ? { id: { not: exceptLotId } } : {}),
      OR: arms,
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
}

/** A lot the owner may act on, proved to be in `collectionId` — the token's collection. */
async function assertApiLot(ownerId: string, collectionId: string, lotId: string) {
  const lot = await assertLotOwner(ownerId, collectionId, lotId);
  return lot;
}

/** The ceiling set apart, with how it was reached (#1627). */
export interface AuctionLotApiCeiling {
  /** All-in, in the sale's currency, as a 2-dp string. */
  maxBid: string;
  note: string | null;
}

/** What `add_auction_lot` writes, ids resolved. */
export interface AuctionLotApiAddInput {
  platformId: string;
  /** Required unless the lot joins a named sale that already exists, whose seller it takes. */
  sellerId: string | null;
  /** The house's sale (`Christoph Gärtner 66th Auction`): the parcel on a platform whose parcel is
   * the named sale, and the name of a sale this add starts anywhere else. */
  saleName: string | null;
  url: string | null;
  lotNo: string | null;
  title: string | null;
  startingPrice: string | null;
  /** Null takes the joined sale's closing time — a house sale's lots share one. */
  endsAt: Date | null;
  ceiling: AuctionLotApiCeiling | null;
  lines: AuctionLotLineInput[];
  /** Null leaves the lot without tags. */
  tags: TagEntry[] | null;
  /** The lot is not stamps (#1624), with what it is; null for a lot of stamps. */
  notStamps: { description: string | null } | null;
}

export type AuctionLotApiAddResult =
  | { outcome: "created"; lotId: string; saleId: string; saleCreated: boolean }
  /** The listing is already tracked by `lotId`; nothing was written. */
  | { outcome: "tracked"; lotId: string };

/**
 * Add a lot through the agent API, joining or starting its sale by the capture's rule (#352, #742):
 * on a platform whose parcel is the named sale (Philasearch) the open sale **of that name** on the
 * platform, and its seller; anywhere else the seller's open sale on the platform. A sale started
 * here is seeded from the seller's defaults like any other. A listing already tracked is answered
 * with the lot that has it and nothing is written, so a second call never makes a duplicate.
 */
export async function addAuctionLotThroughApi(
  ownerId: string,
  collectionId: string,
  input: AuctionLotApiAddInput
): Promise<AuctionLotApiAddResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await apiPlatformRules(collectionId, input.platformId);
  const saleName = input.saleName?.trim() || null;

  let joined: { id: string; sellerId: string; endsAt: Date | null } | null = null;
  if (platform.parcelIsNamedSale) {
    if (!saleName) {
      throw new AuctionActionBlockedError(
        "no-sale",
        `A lot on ${platform.name} joins the house's sale by its name, and none was given.`
      );
    }
    joined = await collectionDb(collectionId).auctionSale.findFirst({
      where: {
        collectionId,
        platformId: platform.id,
        status: "open",
        name: { equals: saleName, mode: "insensitive" },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, sellerId: true, endsAt: true },
    });
  } else if (input.sellerId) {
    joined = await collectionDb(collectionId).auctionSale.findFirst({
      where: { collectionId, sellerId: input.sellerId, platformId: platform.id, status: "open" },
      orderBy: { createdAt: "desc" },
      select: { id: true, sellerId: true, endsAt: true },
    });
  }
  const sellerId = joined?.sellerId ?? input.sellerId;
  if (!sellerId) {
    throw new AuctionActionBlockedError("no-seller", "Pick the seller this lot is being bought from.");
  }

  const tracked = await findLotTrackingListing(collectionId, {
    platformId: platform.id,
    lotNoIsListingId: platform.lotNoIsListingId,
    url: input.url,
    lotNo: input.lotNo,
    saleId: joined?.id ?? null,
  });
  if (tracked) return { outcome: "tracked", lotId: tracked.id };

  const endsAt = input.endsAt ?? joined?.endsAt ?? null;
  if (!endsAt) {
    throw new AuctionActionBlockedError(
      "no-closing-time",
      "A lot needs its closing time, and the sale it joins has none to share."
    );
  }
  if (input.notStamps && input.lines.length > 0) {
    throw new AuctionActionBlockedError(
      "has-lines",
      "A lot marked as not stamps holds no stamps. Send either the mark or the lines."
    );
  }
  for (const line of input.lines) await assertLineTargets(collectionId, line);
  const saleData = joined
    ? null
    : await newAuctionSaleData(ownerId, collectionId, {
        sellerId,
        platformId: platform.id,
        name: saleName,
        url: null,
        // A seed the sale's own screen edits, exactly as the capture seeds it (#352).
        endsAt,
        currency: "",
        shippingCost: null,
        premiumPercent: null,
        premiumFixed: null,
      });

  const written = await collectionDb(collectionId).$transaction(async (tx) => {
    const now = new Date();
    let saleId = joined?.id ?? null;
    if (!saleId) {
      const sale = await tx.auctionSale.create({ data: saleData!, select: { id: true } });
      saleId = sale.id;
      await markAuctionSaleWrittenByApi(tx, saleId, { kind: "created" }, now);
    }
    const lot = await tx.auctionLot.create({
      data: {
        auctionSaleId: saleId,
        auctionLotNo: await allocateEntityNumber(tx, collectionId, "auctionLot"),
        lotNo: input.lotNo,
        url: input.url,
        title: input.title,
        endsAt,
        startingPrice: input.startingPrice,
        maxBid: input.ceiling?.maxBid ?? null,
        ceilingNote: input.ceiling?.note ?? null,
        notStamps: input.notStamps !== null,
        notStampsDescription: input.notStamps?.description?.trim() || null,
        ...(input.lines.length > 0
          ? {
              lines: {
                create: input.lines.map((line) => ({
                  stampId: line.stampId,
                  ...lineConditionCreate(line),
                  certificateStatusId: line.certificateStatusId,
                  formatId: line.formatId,
                  quantity: line.quantity,
                })),
              },
            }
          : {}),
      },
      select: { id: true },
    });
    if (input.tags && input.tags.length > 0) {
      await replaceAuctionLotTagsTx(tx, collectionId, lot.id, input.tags);
    }
    await markAuctionLotWrittenByApi(tx, lot.id, { kind: "created" }, now);
    return { lotId: lot.id, saleId };
  });
  await rememberSellerPlatform(collectionId, sellerId, platform.id);
  forgetRealizationRatios();
  return { outcome: "created", ...written, saleCreated: !joined };
}

/** What `update_auction_lot` changes; an absent key is left as it is, null clears. */
export interface AuctionLotApiPatch {
  title?: string | null;
  lotNo?: string | null;
  url?: string | null;
  endsAt?: Date;
  startingPrice?: string | null;
  /** What the auction stands at, and when it was looked at — an observation, so it is dated even
   * when the figure has not moved. Null clears it, and its date with it. */
  currentBid?: { amount: string | null; checkedAt: Date };
  /** The whole set, replacing what the lot carries. */
  tags?: TagEntry[];
  notStamps?: AuctionLotNotStampsInput;
}

export type AuctionLotApiPatchResult =
  | { outcome: "written"; changed: string[] }
  /** The listing the patch names is tracked by another lot, `lotId`; nothing was written. */
  | { outcome: "tracked"; lotId: string };

/**
 * Correct a lot through the agent API, and record the auction's current bid (#1627). Only what is
 * sent is written, and the answer names what actually changed — a figure restated unchanged is not
 * a change, though a current bid always is, since it dates a fresh look. The marker names the same
 * changes but the current bid, which is an observation and never marks (#1652): a call that only
 * refreshes it leaves the lot's marker as it was. Nothing here touches the collector's own bid or
 * ceiling; the lines and the ceiling have their own writes.
 *
 * A settled lot refuses everything but its tags, which settlement did not transcribe (#1625).
 */
export async function updateAuctionLotThroughApi(
  ownerId: string,
  collectionId: string,
  lotId: string,
  patch: AuctionLotApiPatch
): Promise<AuctionLotApiPatchResult> {
  const lot = await assertApiLot(ownerId, collectionId, lotId);
  const onlyTags = Object.keys(patch).every((key) => key === "tags");
  if (!onlyTags) assertLotEditable(lot);

  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: {
      title: true,
      lotNo: true,
      url: true,
      endsAt: true,
      startingPrice: true,
      notStampsDescription: true,
      auctionSale: { select: { platformId: true } },
      tags: { select: { tag: { select: { name: true } } } },
      _count: { select: { lines: true } },
    },
  });

  if (patch.notStamps) {
    if (patch.notStamps.notStamps && current._count.lines > 0) {
      const n = current._count.lines;
      throw new AuctionActionBlockedError(
        "has-lines",
        `This lot has ${n} stamp${n === 1 ? "" : "s"} entered. Remove ${n === 1 ? "it" : "them"} before marking the lot as not stamps.`
      );
    }
    if (!patch.notStamps.notStamps && lot.notStamps && lot.status !== "open") {
      throw new AuctionActionBlockedError(
        "not-stamps",
        "The not-stamps mark can only be removed while the lot is open."
      );
    }
  }

  if (patch.url !== undefined || patch.lotNo !== undefined) {
    const platform = await apiPlatformRules(collectionId, current.auctionSale.platformId);
    const tracked = await findLotTrackingListing(
      collectionId,
      {
        platformId: platform.id,
        lotNoIsListingId: platform.lotNoIsListingId,
        url: patch.url !== undefined ? patch.url : null,
        lotNo: patch.lotNo !== undefined ? patch.lotNo : null,
        saleId: lot.auctionSaleId,
      },
      lotId
    );
    if (tracked) return { outcome: "tracked", lotId: tracked.id };
  }

  const data: Prisma.AuctionLotUncheckedUpdateInput = {};
  const changed: string[] = [];
  const set = (field: string, differs: boolean, write: Prisma.AuctionLotUncheckedUpdateInput) => {
    if (!differs) return;
    Object.assign(data, write);
    changed.push(field);
  };
  if (patch.title !== undefined) set("title", patch.title !== current.title, { title: patch.title });
  if (patch.lotNo !== undefined) set("lotNo", patch.lotNo !== current.lotNo, { lotNo: patch.lotNo });
  if (patch.url !== undefined) set("url", patch.url !== current.url, { url: patch.url });
  if (patch.endsAt !== undefined) {
    set("endsAt", patch.endsAt.getTime() !== current.endsAt.getTime(), { endsAt: patch.endsAt });
  }
  if (patch.startingPrice !== undefined) {
    set("startingPrice", patch.startingPrice !== money(current.startingPrice), {
      startingPrice: patch.startingPrice,
    });
  }
  if (patch.currentBid !== undefined) {
    const { amount, checkedAt } = patch.currentBid;
    set("currentBid", true, { currentBid: amount, checkedAt: amount !== null ? checkedAt : null });
  }
  if (patch.notStamps !== undefined) {
    const description = patch.notStamps.notStamps
      ? patch.notStamps.description?.trim() || null
      : null;
    set(
      "notStamps",
      patch.notStamps.notStamps !== lot.notStamps || description !== current.notStampsDescription,
      { notStamps: patch.notStamps.notStamps, notStampsDescription: description }
    );
  }
  const fold = (names: string[]) =>
    [...new Set(names.map((name) => name.toLowerCase()))].sort().join("\n");
  const tagsChanged =
    patch.tags !== undefined &&
    fold(patch.tags.map((entry) => entry.name)) !==
      fold(current.tags.map((row) => row.tag.name));
  if (tagsChanged) changed.push("tags");

  if (changed.length === 0) return { outcome: "written", changed };
  const marked = lotReviewFields(changed);
  await collectionDb(collectionId).$transaction(async (tx) => {
    if (Object.keys(data).length > 0) await tx.auctionLot.update({ where: { id: lotId }, data });
    if (tagsChanged) await replaceAuctionLotTagsTx(tx, collectionId, lotId, patch.tags!);
    if (marked.length > 0) {
      await markAuctionLotWrittenByApi(tx, lotId, { kind: "changed", fields: marked });
    }
  });
  forgetRealizationRatios();
  return { outcome: "written", changed };
}

/**
 * Replace a lot's lines through the agent API (#1627) — the whole composition, each line a stamp at
 * a condition (one, one of several, or unknown, #1623), a certificate, a format and a quantity.
 * Every line is checked before anything is written, so a refusal leaves the lot as it was. An empty
 * list takes the lines off, and the lot reads as *Not described* again.
 */
export async function replaceAuctionLotLinesThroughApi(
  ownerId: string,
  collectionId: string,
  lotId: string,
  lines: AuctionLotLineInput[]
): Promise<void> {
  const lot = await assertApiLot(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  if (lines.length > 0) assertHoldsStamps(lot);
  for (const line of lines) await assertLineTargets(collectionId, line);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionLotLine.deleteMany({ where: { auctionLotId: lotId } });
    for (const line of lines) {
      await tx.auctionLotLine.create({
        data: {
          auctionLotId: lotId,
          stampId: line.stampId,
          ...lineConditionCreate(line),
          certificateStatusId: line.certificateStatusId,
          formatId: line.formatId,
          quantity: line.quantity,
        },
      });
    }
    await markAuctionLotWrittenByApi(tx, lotId, { kind: "changed", fields: ["lines"] });
  });
  forgetRealizationRatios();
}

/**
 * Set a lot's ceiling apart from the bid through the agent API, with how it was reached, or clear
 * it so the ceiling follows the bid again (#1515, #1627). The note goes with the figure: clearing
 * the ceiling clears it, and setting one without a note leaves none.
 */
export async function setAuctionLotCeilingThroughApi(
  ownerId: string,
  collectionId: string,
  lotId: string,
  ceiling: AuctionLotApiCeiling | null
): Promise<void> {
  const lot = await assertApiLot(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionLot.update({
      where: { id: lotId },
      data: { maxBid: ceiling?.maxBid ?? null, ceilingNote: ceiling?.note?.trim() || null },
    });
    await markAuctionLotWrittenByApi(tx, lotId, { kind: "changed", fields: ["ceiling"] });
  });
}

/** What `record_auction_lot_outcome` records (#1628): the lot closed with what it went for, or
 * cancelled. Never `open` — a closed lot is reopened only in the app. */
export type AuctionLotApiOutcome = Exclude<AuctionLotTransition, { status: "open" }>;

/**
 * Record how a lot's auction ended through the agent API (#1628): **closing it as the row's ⋮ menu
 * does** — the same two judgements, through {@link lotTransitionData}, so won or lost is derived
 * from the money exactly as the app derives it and is never sent — or cancelling it. Closing a lot
 * already closed corrects its price; nothing here reopens one.
 *
 * It sets the *to review* marker with `outcome`, so the collector confirms the result, and it does
 * not settle a won lot: settling asks what only the collector answers, and stays in the app. A call
 * that records what is already recorded writes and marks nothing.
 */
export async function recordAuctionLotOutcomeThroughApi(
  ownerId: string,
  collectionId: string,
  lotId: string,
  outcome: AuctionLotApiOutcome
): Promise<{ changed: string[] }> {
  const lot = await assertApiLot(ownerId, collectionId, lotId);
  assertLotEditable(lot);
  const data = await lotTransitionData(collectionId, lotId, outcome);
  const current = await collectionDb(collectionId).auctionLot.findUniqueOrThrow({
    where: { id: lotId },
    select: { status: true, finalPrice: true, wonTie: true },
  });
  const same =
    current.status === data.status &&
    money(current.finalPrice) === (data.finalPrice === null ? null : money(new Prisma.Decimal(data.finalPrice))) &&
    current.wonTie === data.wonTie;
  if (same) return { changed: [] };
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionLot.update({ where: { id: lotId }, data });
    await markAuctionLotWrittenByApi(tx, lotId, { kind: "changed", fields: ["outcome"] });
  });
  forgetRealizationRatios();
  return { changed: ["outcome"] };
}

/** A sale's terms as `update_auction_sale` changes them; an absent key is left as it is. */
export interface AuctionSaleApiPatch {
  name?: string;
  url?: string | null;
  endsAt?: Date | null;
  currency?: string;
  premiumPercent?: string | null;
  premiumFixed?: string | null;
  shippingCost?: string | null;
}

/**
 * Edit a sale's terms through the agent API (#1627): its name, address, closing time, currency,
 * premium and shipping — never its parties or its status. A settled sale is refused, as in the app.
 * The marker names what changed; the two premium components are one term, *premium*.
 */
export async function updateAuctionSaleThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string,
  patch: AuctionSaleApiPatch
): Promise<{ changed: string[] }> {
  const sale = await assertSaleOwner(ownerId, collectionId, saleId);
  if (sale.purchaseId) {
    throw new AuctionActionBlockedError(
      "settled",
      "This sale has been settled into a purchase. Edit the purchase instead."
    );
  }
  const current = await collectionDb(collectionId).auctionSale.findUniqueOrThrow({
    where: { id: saleId, collectionId },
    select: {
      name: true,
      url: true,
      endsAt: true,
      currency: true,
      premiumPercent: true,
      premiumFixed: true,
      shippingCost: true,
    },
  });
  const data: Prisma.AuctionSaleUncheckedUpdateInput = {};
  const changed: string[] = [];
  const set = (field: string, differs: boolean, write: Prisma.AuctionSaleUncheckedUpdateInput) => {
    if (!differs) return;
    Object.assign(data, write);
    if (!changed.includes(field)) changed.push(field);
  };
  if (patch.name !== undefined) set("name", patch.name !== current.name, { name: patch.name });
  if (patch.url !== undefined) set("url", patch.url !== current.url, { url: patch.url });
  if (patch.endsAt !== undefined) {
    set("endsAt", (patch.endsAt?.getTime() ?? null) !== (current.endsAt?.getTime() ?? null), {
      endsAt: patch.endsAt,
    });
  }
  if (patch.currency !== undefined) {
    set("currency", patch.currency !== current.currency, { currency: patch.currency });
  }
  if (patch.premiumPercent !== undefined) {
    set("premium", patch.premiumPercent !== money(current.premiumPercent), {
      premiumPercent: patch.premiumPercent,
    });
  }
  if (patch.premiumFixed !== undefined) {
    set("premium", patch.premiumFixed !== money(current.premiumFixed), {
      premiumFixed: patch.premiumFixed,
    });
  }
  if (patch.shippingCost !== undefined) {
    set("shipping", patch.shippingCost !== money(current.shippingCost), {
      shippingCost: patch.shippingCost,
    });
  }
  if (changed.length === 0) return { changed };
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.auctionSale.update({ where: { id: saleId, collectionId }, data });
    await markAuctionSaleWrittenByApi(tx, saleId, { kind: "changed", fields: changed });
  });
  return { changed };
}

/**
 * One lot as the lots screen reads it, with its lines — what the agent API answers a lot write with
 * (#1627), so the answer and `list_auction_watchlist` state a lot in one shape from one read. Null
 * when the lot is not the owner's in this collection.
 */
export async function getAuctionLotDetail(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<AuctionLotDetailItem | null> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).auctionLot.findMany({
    where: { id: lotId, auctionSale: { collectionId } },
    select: LOT_SELECT,
  });
  if (rows.length === 0) return null;
  const compositions = await compositionsFor(collectionId, rows);
  const recommendations = await recommendationsFor(collectionId, rows, compositions);
  const item = {
    ...toLotListItem(rows[0], baseCurrency, compositions.get(lotId), recommendations.get(lotId)),
    lines: compositions.get(lotId)?.lines ?? [],
  };
  await attachBaseRates(collectionId, baseCurrency, [item]);
  return item;
}

// ── Settlement (#28) ────────────────────────────────────────────────────────

/** What the review step submits: the parcel's own figures, and which won lots are in it.
 *
 * Prices arrive from the dialog rather than being recomputed here, because the whole point of the
 * review is that the seller's invoice is the authority — a house that rounds its premium, waives a
 * lot fee, or bills a different postage than it quoted is the normal case, not an error. What is
 * pre-filled is `settlementLinePrice`; what is stored is what the collector confirmed. */
export interface AuctionSettlementInput {
  /** `yyyy-mm-dd`. The moment money was spent, and what the purchase's FX rate is frozen at. */
  purchasedAt: string;
  /** Shipping for the whole parcel, distributed across the lines by ADR-0009 §3. */
  shippingCost: number | null;
  /** The won lots going into this parcel, each at its confirmed line price. */
  lots: { lotId: string; price: number }[];
  /**
   * The condition each **unsettled** line of those lots turned out to be in (#1623) — one per line
   * whose condition is unknown or one of several. A copy is one condition, so settling asks for it;
   * the line is settled at it in the same transaction, which is what the copies are written from.
   */
  lineConditions?: { lineId: string; conditionId: string }[];
}

const SETTLEMENT_LOT_SELECT = {
  id: true,
  title: true,
  // The house's own number for the lot (#556). It is what a lot bought sight-unseen — no title, no
  // composition typed in yet — has instead of a name, and the only thing that ties the purchase
  // line back to the catalogue the bid was made from.
  lotNo: true,
  status: true,
  // The three the outcome is derived from — settlement acts on won lots, and won is no longer a
  // stored flag it could simply read (ADR-0021 §4).
  myBid: true,
  finalPrice: true,
  wonTie: true,
  purchaseLotId: true,
  // A *not stamps* lot (#1624) settles as an expense rather than a lot, labelled from what it is;
  // the lot's own number is the label's last resort.
  notStamps: true,
  notStampsDescription: true,
  auctionLotNo: true,
  purchaseExpenseId: true,
  _count: { select: { lines: true } },
  lines: {
    // The order the composition editor shows — the copies are numbered in it.
    orderBy: { id: "asc" },
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      possibleConditions: { select: { conditionId: true } },
      certificateStatusId: true,
      formatId: true,
      quantity: true,
    },
  },
} satisfies Prisma.AuctionLotSelect;

/** `lotOutcome` over a settlement row, with the stored status validated on the way in. One helper so
 * the two places settlement asks — "is anything still open?" and "is this one won?" — cannot answer
 * the question differently. */
function settlementOutcome(lot: {
  status: string;
  myBid: Prisma.Decimal | null;
  finalPrice: Prisma.Decimal | null;
  wonTie: boolean | null;
}): AuctionLotOutcome {
  return lotOutcome({
    status: (isAuctionLotStatus(lot.status) ? lot.status : "open") as AuctionLotStatus,
    myBid: money(lot.myBid),
    finalPrice: money(lot.finalPrice),
    wonTie: lot.wonTie,
  });
}

/**
 * Settle a sale into a `Purchase` — the 1:1 transcription of ADR-0021 §7.
 *
 * By the time a parcel is settled the grouping work is already done: a sale *is* one settlement with
 * one seller (§1), so there is no "which purchase does this lot go into?" left to ask, and this is
 * transcription rather than a decision. Seller, platform, currency and shipping come off the sale;
 * each `won` lot becomes one `PurchaseLot` priced at hammer + premium; shipping is then distributed
 * across those lines by the existing ADR-0009 §3 mechanism, which is why several auctions won from
 * one seller in one parcel need no special case.
 *
 * The lots' composition is **written as copies**, not proposed: the lines already say
 * `stamp × condition × certificate × format × quantity`, which is exactly what a copy is, and they
 * were entered to decide the bid rather than to be retyped afterwards. The copies land in the
 * purchase's normal intake state — not in the collection, `ordered`, cost pending — so identification
 * is already done and the existing intake runs unchanged from there: sorting, close, cost-basis
 * freeze. A lot with no composition entered yields a priced line and no copies, which is what an
 * un-described lot honestly is.
 *
 * Won lots the collector leaves out stay `won` and unsettled. That is deliberate: the review exists
 * because the invoice is the authority, and a house that ships a lot separately is a fact about the
 * parcel, not an error to refuse.
 *
 * Refused while any lot is still `pending` — the parcel's outcome is not known yet, and the rollup
 * this is transcribed from is still costing those lots as payable.
 */
export async function settleAuctionSale(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: AuctionSettlementInput
): Promise<{ purchaseId: string }> {
  const owned = await assertSaleOwner(ownerId, collectionId, saleId);
  if (owned.purchaseId) {
    throw new AuctionActionBlockedError(
      "settled",
      "This sale has already been settled into a purchase."
    );
  }

  const sale = await collectionDb(collectionId).auctionSale.findUniqueOrThrow({
    where: { id: saleId, collectionId },
    select: {
      collectionId: true,
      sellerId: true,
      platformId: true,
      currency: true,
      collection: { select: { baseCurrency: true } },
      lots: { select: SETTLEMENT_LOT_SELECT },
    },
  });

  const open = sale.lots.filter((lot) => settlementOutcome(lot) === "pending").length;
  if (open > 0) {
    throw new AuctionActionBlockedError(
      "unresolved",
      `${open} lot${open === 1 ? " is" : "s are"} still open. Close ${open === 1 ? "it" : "them"} — confirming what ${open === 1 ? "it went" : "they went"} for — before settling the parcel.`
    );
  }

  if (input.lots.length === 0) {
    throw new AuctionActionBlockedError(
      "no-lots",
      "Pick at least one won lot to settle. A sale where nothing was won is closed instead."
    );
  }

  const byId = new Map(sale.lots.map((lot) => [lot.id, lot]));
  const selected = input.lots.map((line) => {
    const lot = byId.get(line.lotId);
    if (!lot) throw new AuctionActionBlockedError("bad-sale", "That lot is not in this sale.");
    // Won-ness is read off the money like everywhere else (ADR-0021 §4). A settled lot's figures are
    // then frozen by `assertLotEditable`, so what settlement wrote and what the lot derives to stay
    // in step — which is the constraint that made deriving it safe here in the first place.
    if (settlementOutcome(lot) !== "won" || lot.purchaseLotId || lot.purchaseExpenseId) {
      throw new AuctionActionBlockedError(
        "bad-sale",
        "Only won lots that have not been settled yet can go into a purchase."
      );
    }
    if (!Number.isFinite(line.price) || line.price < 0) {
      throw new AuctionActionBlockedError("no-price", "Each lot needs a price of zero or more.");
    }
    return { lot, price: line.price };
  });

  // Every line going into the parcel needs one condition (#1623): a copy is one piece in one
  // condition. A line that is still *MNH or MH*, or unknown, takes the one the dialog picked — and
  // that pick must be among the conditions the line said it might be in.
  const picked = new Map((input.lineConditions ?? []).map((p) => [p.lineId, p.conditionId]));
  const collectionConditionIds = (
    await collectionDb(collectionId).stampCondition.findMany({
      where: { collectionId, ...COPY_CONDITION_WHERE },
      select: { id: true },
    })
  ).map((condition) => condition.id);
  const settledAt = new Map<string, string>();
  let unsettled = 0;
  for (const { lot } of selected) {
    for (const line of lot.lines) {
      if (line.conditionId !== null) continue;
      const choice = picked.get(line.id);
      const allowed = lineConditionCandidates(
        { conditionId: null, possibleConditionIds: line.possibleConditions.map((p) => p.conditionId) },
        collectionConditionIds
      );
      if (!choice) {
        unsettled++;
        continue;
      }
      if (!allowed.includes(choice)) {
        throw new AuctionActionBlockedError(
          "condition-unsettled",
          "Pick one of the conditions that line was described as possibly being in."
        );
      }
      settledAt.set(line.id, choice);
    }
  }
  if (unsettled > 0) {
    throw new AuctionActionBlockedError(
      "condition-unsettled",
      `${unsettled} line${unsettled === 1 ? " has" : "s have"} no settled condition yet. Pick the condition each stamp actually came in before settling.`
    );
  }

  const purchasedAt = new Date(`${input.purchasedAt}T00:00:00.000Z`);
  if (Number.isNaN(purchasedAt.getTime())) throw new Error("Invalid purchase date.");

  // Frozen exactly as a hand-entered purchase freezes it (ADR-0009 §4). The lots' own rates (#354)
  // are dated observations of how each result converted and are not a substitute: a parcel is paid
  // for on one day, whatever days its lots closed on.
  const fxRateToBase = await freezeLotFxRate(
    collectionId,
    sale.currency,
    sale.collection.baseCurrency
  );

  // A lot the collector never named is titled after what it holds — the same derived label the
  // watchlist shows, resolved once here so the purchase line reads the same as the lot did. Stored
  // rather than derived on the purchase side, because from here on the line is a purchase's, and a
  // purchase lot's title is a plain stored string (#121). A lot with neither, in turn, keeps the
  // house's number (#556, `settlementLotTitle`).
  const labels = await lotTitlesFor(
    collectionId,
    selected.map(({ lot }) => lot)
  );

  const copyCount = selected.reduce(
    (n, { lot }) => n + lot.lines.reduce((q, line) => q + Math.max(0, line.quantity), 0),
    0
  );

  return collectionDb(collectionId).$transaction(async (tx) => {
    const purchase = await tx.purchase.create({
      data: {
        collectionId,
        purchaseNo: await allocateEntityNumber(tx, collectionId, "purchase"),
        // A sale's seller and platform are already the two contacts a purchase carries (§1), so
        // this is a rename rather than a mapping.
        contactId: sale.sellerId,
        platformId: sale.platformId,
        purchasedAt,
        currency: sale.currency,
        fxRateToBase,
        shippingCost:
          input.shippingCost != null ? new Prisma.Decimal(roundAmount(input.shippingCost)) : null,
        // The parcel has been paid for, not received — the collector marks it arrived when it lands,
        // exactly as with any other order.
        status: "preparing",
      },
      select: { id: true },
    });

    // One consecutive range for the whole settlement, so a parcel's copies are numbered in the
    // order its lots are listed (#268).
    const itemNos = await allocateItemNumbers(tx, collectionId, copyCount);
    let nextNo = 0;

    // The lines are settled at the conditions picked, so the lot reads afterwards exactly as what
    // was bought — and leaves *condition to settle* behind.
    for (const [lineId, conditionId] of settledAt) {
      await tx.auctionLotLine.update({
        where: { id: lineId },
        data: { conditionId, possibleConditions: { deleteMany: {} } },
      });
    }

    for (const { lot, price } of selected) {
      // A *not stamps* lot (#1624) is bought, not collected: it becomes one of the purchase's
      // non-inventory lines (ADR-0009 §1) at its confirmed price, and no copy. Its share of the
      // shipping follows from that, since §3 spreads shipping over lots and expenses alike.
      if (lot.notStamps) {
        const expense = await tx.purchaseExpense.create({
          data: {
            purchaseId: purchase.id,
            label: notStampsExpenseLabel(lot),
            price: new Prisma.Decimal(roundAmount(price)),
          },
          select: { id: true },
        });
        await tx.auctionLot.update({
          where: { id: lot.id },
          data: { purchaseExpenseId: expense.id },
        });
        continue;
      }

      const purchaseLot = await tx.purchaseLot.create({
        data: {
          purchaseId: purchase.id,
          title: auctionLotName({ ...lot, derivedTitle: labels.get(lot.id) ?? null }),
          price: new Prisma.Decimal(roundAmount(price)),
          status: "open",
        },
        select: { id: true },
      });

      // A line of quantity N is N copies: a copy is one physical piece, and a multiple is one copy
      // in a format (ADR-0020), which `formatId` carries over unchanged.
      const copies = lot.lines.flatMap((line) =>
        Array.from({ length: Math.max(0, line.quantity) }, () => ({
          collectionId,
          itemNo: itemNos[nextNo++],
          stampId: line.stampId,
          // Checked above: every line is settled, or has a condition picked for it.
          conditionId: line.conditionId ?? settledAt.get(line.id)!,
          certificateStatusId: line.certificateStatusId,
          formatId: line.formatId,
          lotId: purchaseLot.id,
          // The intake state a purchased copy starts in: bought, not yet in hand, not a holding
          // until it has been sorted (ADR-0009 §5).
          deliveryState: "ordered",
          inCollection: false,
          forSale: false,
          forTrade: false,
        }))
      );
      if (copies.length > 0) {
        // `createManyAndReturn` rather than `createMany`: each copy needs the `ItemStamp` entry
        // naming its stamp written beside it (ADR-0044 §2), and that takes the ids back.
        // The copies' history starts with the purchase the settled sale became (#2277).
        await setMoveSourceTx(tx, { source: "purchase", sourceId: purchase.id });
        const made = await tx.item.createManyAndReturn({
          data: copies,
          select: { id: true, stampId: true },
        });
        await createLeadingEntriesTx(tx, made);
      }

      await tx.auctionLot.update({
        where: { id: lot.id },
        data: { purchaseLotId: purchaseLot.id },
      });
    }

    await tx.auctionSale.update({
      where: { id: saleId, collectionId },
      data: { purchaseId: purchase.id, status: "settled" },
    });

    return { purchaseId: purchase.id };
  });
}

/** Derived names for the given lots, for the ones the collector never titled: what the lists build
 * `derivedTitle` from, read once for all of them and without valuing a line. */
async function lotTitlesFor(
  collectionId: string,
  lots: { id: string; title: string | null; _count: { lines: number } }[]
): Promise<Map<string, string>> {
  const needed = lots.filter((lot) => !lot.title && lot._count.lines > 0).map((lot) => lot.id);
  if (needed.length === 0) return new Map();
  const labels = new Map<string, string>();
  for (const [id, lines] of await readAuctionLotLabelLines(collectionId, needed)) {
    const label = deriveAuctionLotLabel(lines);
    if (label) labels.set(id, label);
  }
  return labels;
}
