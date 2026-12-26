import "server-only";
import { collectionDb } from "../db-handles";
import { getHoldingsValuationByGroup } from "../holdings/value-summaries";
import { listItemsPaginated, type ItemListItem } from "../holdings/copy-list";
import { estimateCopiesByGroup } from "../copy-estimates";
import { marketTrendCopiesByGroup } from "../copy-market-trends";
import { offerPriceFigures, type OfferPriceFigureSummary } from "../offer-price-table";
import type { HoldingsSummary } from "../valuation";
import { lotCostInputs, lotIsOpeningBalance, resolveCostBasis } from "../cost-basis";
import { loadCostEstimates } from "../cost-estimates";
import { isHeld } from "../disposal";
import {
  holdingsCostParts,
  notHeldCounts,
  offerCostTotals,
  offerSetCost,
  type CostGaps,
  type OfferSetCost,
} from "../offer-cost";
import { getOrFetchRate } from "../exchange-rates";
import {
  type OfferState,
  isOfferState,
  isLiveState,
  flagsSoldElsewhere,
  type OfferListingType,
  normalizeListingType,
} from "../offer-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT, type OfferLabeller } from "../offer-labels";
import { offerDisplayLabel } from "../offer-set-rules";
import { evaluateSoldElsewhereReadiness, isSetSoldElsewhere } from "../offer-needs-action-remedy";
import { isListedState } from "../offer-listing-drift";
import { normalizeDescriptionFormat, type DescriptionFormat } from "../description-format";
import { catalogSearchValueFromLabel } from "../catalog-number";
import { readEarlierOffers } from "../earlier-offers";
import type { EarlierOffers } from "../earlier-offers-rules";
import type { ResolvedCatalogItemId } from "../listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "../variant-classification";
import { quickBuyRefreshDue } from "../offer-refresh-rules";
import { readRefreshThresholds, refreshThresholdFor } from "../offer-refresh";
import {
  catalogueMarket,
  groupPosts,
  readOfferListingConfigs,
  type CatalogueMarketHandlers,
} from "../platform-module-registry";
import { COLNECT_PLATFORM_MODULE } from "../platform-modules";
import type { AllegroOfferListingConfig } from "../allegro-offer-listing";
import type { DelcampeOfferListingConfig } from "../delcampe-offer-listing";
import type { ListingCardBlocker, ReadyBlocker } from "../offer-photo-readiness";
import { hasManualItemOrder } from "../offer-set-order";
import { offerPhotoConfigFromRow, type OfferPhotoConfigInput, type PlatformPhotoLimits } from "../offer-photo-config";
import { evaluateListingTextLimits, type PlatformTextLimits } from "../listing-text-limits";
import { findCommittedCopies } from "../trade-reservations";
import type { CommittedCopy } from "../trade-reservation-rules";
import type { FacebookOfferKit } from "../facebook-auctions";
import type { OfferColnectMarket } from "../colnect-market-rules";
import { transitionVerb } from "./errors";
import { biddingLive, type OfferProposalRef } from "./list";
import { type OfferTextField, hasEffectiveTemplate } from "./listing-texts";
import { type UnrecordedPlatformSale, unrecordedPlatformSales } from "./needs-action";
import {
  LISTING_SETS_SELECT,
  type ListingSetRow,
  resolveSetCatalogItemIds,
  listingBlockersFor,
  peersMapOf,
  colnectSharedBlockers,
  readOfferPhotoBlockers,
} from "./ready-blockers";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT, orderedItems } from "./set-rows";
import { NotFoundError } from "../platform/not-found";

// The offer's own screen, read (ADR-0013): the full detail read model with each set's copies,
// values and costs, the stamps as the platform knows them (#423), the page header, and the offer's
// copies. Split out of `offers.ts` (#3301).

export interface OfferDetailSet {
  id: string;
  title: string | null;
  label: string;
  /** The set's copies in effective order (#306) — hand-corrected when the collector reordered
   * them, otherwise derived from catalog order. `copyLabels` follows the same order. */
  itemIds: string[];
  copyLabels: string[];
  /** The copy order was hand-corrected rather than derived from catalog order (#306). Drives the
   * "Reset to catalog order" action. */
  manualCopyOrder: boolean;
  /** What this set is worth and what it cost (#378): the catalogue value of its copies and their
   * frozen purchase cost, the same holdings pair the summary bars carry (#134/#179) — so the asking
   * price can be judged per set, which is what a buyer actually takes. Both are base-currency
   * figures: a catalog value is valued in base, and a cost basis is frozen there. */
  holdings: HoldingsSummary;
  /** The set's COST as this screen states it (#1736): `holdings.cost`'s frozen cost bases **plus**
   * the estimate of each copy whose lot is still open, marked as an estimate. Every other total keeps
   * those copies pending (#1696); this one is what an asking price is set against. */
  cost: OfferSetCost;
  /** The same two figures **in the offer's own currency**, converted at the current rate — the
   * currency the asking price is stated in, so the comparison needs no arithmetic in the reader's
   * head. Null when the offer already prices in the base currency (there is nothing to add) or no
   * rate is known; each amount is null when its own figure has nothing to convert. */
  holdingsInOfferCurrency: {
    currency: string;
    catalogAmount: string | null;
    costAmount: string | null;
  } | null;
  /** This set has left on a sale (sold through this offer). */
  sold: boolean;
  /** The sale it left on (#472), or null while the set is still for sale — what the sold chip links
   * to, so the transaction is one click away rather than a search of the sale list. `saleNo` is the
   * collection's own sale number (#432), the same one the sale row and the quick-jump box read. */
  sale: { id: string; saleNo: number } | null;
  /** A copy of this set has sold **elsewhere** — the set is stale and should be removed. */
  needsAction: boolean;
  /** The half of {@link needsAction} that is a **sale**, not a bid (#1804): a copy of this set left
   * through another set's sale, so the set has nothing left to sell. A copy merely in bidding
   * elsewhere may still come back, and is not counted. */
  soldElsewhere: boolean;
  /** The sale that took a copy of this set elsewhere (#1805) — what *Remove sets sold elsewhere*
   * names beside each set it will remove. Null unless {@link soldElsewhere}. */
  soldElsewhereSale: { id: string; saleNo: number } | null;
}

/**
 * The offer's sets **taken together** (#378): what the whole listing is worth and what it cost, and
 * the same two figures per set. Both questions are asked at once because they answer different
 * things — the total is what leaves the shelf if everything sells, the average is what one buyer
 * takes, which is the figure an asking price is set against (and is exactly how `catalogPrice` is
 * derived, #190).
 *
 * An average divides by the sets that **had** a figure, not by every set: an unpriced set is a gap
 * in the data, and letting it drag the average down would report a listing as cheaper than anything
 * in it actually is. The divisors are carried so the screen can say what was counted.
 *
 * Every amount is a base-currency 2-dp string, null when nothing under it is priced / costed;
 * `inOfferCurrency` repeats them in the offer's own currency exactly as a set's own figures do.
 */
export interface OfferSetsTotals {
  setCount: number;
  /** The copies on the offer's sets, held or not — a cost with none says *no copies* (#2436). */
  copyCount: number;
  catalogTotal: string | null;
  catalogAverage: string | null;
  /** Sets carrying a catalogue value — the catalogue average's divisor. */
  catalogValuedSets: number;
  /** Copies whose catalogue value was lowered for their faults (#1560), and what that took off
   *  {@link catalogTotal} in base currency, 2-dp. */
  catalogFaultReducedCount: number;
  catalogFaultReduction: string;
  /** Priced copies read from an older catalogue edition (#3070), and how many copies are priced. */
  catalogOlderEditionCount: number;
  catalogPricedCopies: number;
  /** Summed from each set's {@link OfferDetailSet.cost}, estimates included (#1736). */
  costTotal: string | null;
  costAverage: string | null;
  /** Sets carrying a cost figure — the cost average's divisor. */
  costKnownSets: number;
  /** Copies whose cost is counted at an estimate, and the ones pending with no estimate (#1736). */
  costEstimatedCount: number;
  costUnestimated: string[];
  /** The cost figures lean on an open lot, and are marked as an estimate. */
  costEstimated: boolean;
  /** The cost figures include opening values (#2333), and are marked so; how many copies. */
  costOpening: boolean;
  costOpeningCount: number;
  /** The copies still without a cost, by why (#2333). */
  costGaps: CostGaps;
  inOfferCurrency: {
    currency: string;
    catalogTotal: string | null;
    catalogAverage: string | null;
    costTotal: string | null;
    costAverage: string | null;
  } | null;
}

export interface OfferDetail {
  id: string;
  /** See {@link OfferProposalRef}; null for an offer in no proposal. */
  proposal: OfferProposalRef | null;
  collectionId: string;
  /** The offer's short per-collection number (#416), shown beside the title on its own screen as it
   * is on the offer list (#1755). */
  offerNo: number;
  /** The stored listing title (#209), or null when never generated. */
  name: string | null;
  /** Label derived from the offer's sets — the display fallback when `name` is null. */
  label: string;
  /** The listing description (#266) and the seller-only private note (#267), or null when the
   * platform generated none and nothing was written by hand. */
  description: string | null;
  privateNote: string | null;
  /** How the description is written (#319) — the offer's own copy of the platform's setting, driving
   * how it renders on screen and what the copy action puts on the clipboard. The private note has no
   * format; it is always plain. */
  descriptionFormat: DescriptionFormat;
  /** Which generated texts there is actually a template to render — the offer's own where it carries
   * one (#774), the platform's otherwise (#266/#267). Each field's ↻ Regenerate control enables
   * itself on this, and `set_offer_text` refuses on it (#711), so it answers what regeneration would
   * do rather than what the platform happens to configure (#1146). Never `nameEdited`: ↻ is how a
   * hand-edited field is *handed back* to the template, so a field it works on is exactly a field
   * this must say yes to. */
  regeneratable: Record<OfferTextField, boolean>;
  /** Which of them the collector has written by hand (#380). Such a field no longer follows the
   * offer's composition, which the screen says beside it — otherwise "why didn't my title update?"
   * has no visible answer. */
  edited: Record<OfferTextField, boolean>;
  platformId: string;
  platformName: string;
  /** The platform's listing language (#293), or null when it lists in the collection's default
   * language. Seeds the compose dialog's language selector (#297). */
  platformTitleLanguage: string | null;
  url: string | null;
  /** Colnect's own code for the sale this offer is listed as (#696), or null. What **Close via
   * Assistant** (#729) names the listing by — never parsed out of {@link url} on the way, since a code
   * two offers' URLs both name is stored as null for exactly that reason. */
  colnectSaleId: string | null;
  /** How this listing is sold (#449): `fixed` — a quick buy at a stated asking price — or
   * `auction`, where the figure moves with the bidding and {@link startingPrice} says what it opened
   * at. It decides what the price field is *called* on screen, nothing about the lifecycle. */
  listingType: OfferListingType;
  /** The listing's current figure: the asking price of a quick buy, the standing bid of an auction
   * (#449). Deliberately one field for both readings — it is the live number, which is what every
   * list, conversion, comparison and sale wants. An auction nobody has bid on carries none. */
  price: string;
  /** What an auction opened at (#449) — the figure the seller states, and so what an auction needs
   * to go live, in place of the asking price a quick buy needs. Null on a quick buy. Nothing is
   * computed from it. */
  startingPrice: string | null;
  /** When an auction closes (#490); null on a quick buy and on an auction with no known closing.
   * Editable on the header form, and kept current by a connected platform's sync (#481). */
  endsAt: Date | null;
  /** When {@link price} was last confirmed against the live listing (#449) — the auction lot's
   * `checkedAt` (#351), stamped by the in-place price edit and by a connected platform's sync
   * (#481). Null on a price never re-checked, which is every quick buy. */
  priceCheckedAt: Date | null;
  /** How many bidders the connected platform reported, as of {@link priceCheckedAt} (#481). Written
   * by a sync and never by hand, so its presence is what says the figure beside it — and the
   * in-active-bidding flag — came from the marketplace rather than from the collector. Null on
   * everything no sync has read. */
  bidderCount: number | null;
  /** Set while the app's own "I marked this in active bidding" notice is still unread (#481). The
   * screen clears it on open — arriving here is the acknowledgement the notification asked for — so
   * it is only ever non-null on the first visit after a bid landed. */
  biddingNoticeAt: Date | null;
  currency: string;
  /** The collection base currency, to label `priceBase` (#208). */
  baseCurrency: string;
  /** Asking price converted to the base currency at the current rate (#208), or null when already in
   * the base currency, unpriced, or no rate is known. */
  priceBase: string | null;
  state: OfferState;
  needsAction: boolean;
  /** "In active bidding" (#215): an auction bid has been placed, committing the collector before
   * the sale is recorded. Independent of `state`/`sold`; freely revertible. */
  inActiveBidding: boolean;
  /** The order this listing sold on, where a connected platform reported one and no sale has been
   * recorded for it yet (#499) — the same fact the list row carries, on the screen the collector
   * lands on from it (#505). A flag shown on the way past and then missing from the offer's own
   * page reads as having been dealt with, which is the one thing it must not say. */
  platformSale: UnrecordedPlatformSale | null;
  /** The suggested asking price **in the offer's currency** (#1829): Estimated value per set —
   * catalogue × the learned realisation ratio, averaged over the sets that have one (a buyer takes
   * one set). Null when no copy can be estimated or no rate is available. It was the catalogue value
   * until #1829, which is {@link catalogPrice} now. */
  suggestedPrice: string | null;
  /** What {@link suggestedPrice} rests on: the sets and copies behind it, its share of the catalogue
   * value (`ratio`, the price table's note since #1839), and the ratio's source — the bucket and its
   * `n`, or the catalogue's manual factor (#1828). Null with it. */
  suggestedEstimate: OfferPriceFigureSummary["suggestedEstimate"];
  /** Set only while there is no {@link suggestedPrice} and some set is partial — some of its stamps
   * have no catalogue value (#3047): what the others come to per set and how many they are. Shown as
   * partial; nothing prices from it. */
  estimatePartial: OfferPriceFigureSummary["estimatePartial"];
  /** The books the copies' catalogue values were read in, by name — `Michel / Online` — which the
   * price table's Catalogue row names (#1839). Empty when none can be named. */
  catalogNames: string[];
  /** The catalogue value per set **in the offer's currency**, averaged over the sets carrying one,
   * converted from base at the current FX rate. Null when nothing is valued or no rate is available.
   * The agent API's `suggested` (#711), whose meaning is fixed. */
  catalogPrice: string | null;
  /** Sets with no computable catalog value (excluded from the average). */
  catalogUnpricedSets: number;
  /** Copies whose catalogue value was lowered for their faults (#1560), and {@link catalogPrice}
   *  without those reductions in the offer's currency — the figure its hint names. Zero and null when
   *  nothing was lowered. */
  catalogFaultReducedCount: number;
  catalogFullPrice: string | null;
  /** Copies behind {@link catalogPrice} read from an older catalogue edition (#3070), of how many. */
  catalogOlderEditionCount: number;
  catalogPricedCopies: number;
  /** What the market paid per set (#458), in the offer's currency, averaged over the sets with any
   * copy that has recorded results; `copies` is how many copies those results cover, and
   * `noEvidenceCopies` how many held copies they say nothing about. Null when no copy has any. */
  marketPrice: { amount: string; valuedSets: number; copies: number; noEvidenceCopies: number } | null;
  /** True when copies do have recorded results but no rate converts them into the offer's currency —
   * the one reason {@link marketPrice} is null other than there being none, which the price table's
   * always-drawn Market row says (#1839). */
  marketUnconvertible: boolean;
  /** Market per set with each copy's results brought to today by its stamp's price trend (#2461), in
   * the offer's currency, with the trends applied. Null when no trend applies to any copy — the Market
   * trend row is then not drawn — or no rate converts it. */
  marketTrendPrice: OfferPriceFigureSummary["marketTrendPrice"];
  /** What the copies cost per set (#378, estimates included #1736), in the offer's currency. Null
   * when no set's cost is known or no rate is available. */
  costPrice: string | null;
  /** True when there is a cost but no rate converts it into the offer's currency (#2436) — which the
   * price table's Cost row says, naming the two currencies. */
  costUnconvertible: boolean;
  /** The platform's configured opening figure for an auction (#362, narrowed in #449/#553), in the
   * platform's own currency; null where none is set or the platform lists quick buys. It seeded this
   * offer's starting price at creation and is **not** re-applied anywhere — the offer's screen
   * offers it back (#1283) only while the offer still carries no starting price of its own, which is
   * the one case where nothing would otherwise answer the question. */
  platformDefaultStartingPrice: string | null;
  /** The floor the platform lists at (#731), in the platform's own currency; null where none is set.
   * Unlike {@link platformDefaultStartingPrice} it is offered back on **any** listing type and at
   * any point in an offer's life — it is a standing fact about the platform, not a creation-time
   * seed — and it is advisory: nothing refuses a price under it, and only the bulk *Use estimated
   * price* / *Use cost as price* raise their figure to it (#2826). The offer's screen puts it one
   * button away. */
  platformMinimumPrice: string | null;
  sets: OfferDetailSet[];
  /** The sets summed and averaged (#378) — see {@link OfferSetsTotals}. */
  setsTotals: OfferSetsTotals;
  /** The date the listing went live (#257), or null when not recorded. */
  listingDate: Date | null;
  /** When the listing was last posted again (#1718), or null when it never was — the count of days
   * up runs from the later of this and `listingDate`, the first listing. */
  lastPostedAt: Date | null;
  /** The links this listing had before it was posted again (#1718), latest first. */
  postings: OfferPostingEntry[];
  /** Days up since last posted, where an active quick buy is past its refresh threshold (#1718) —
   * the list row's own figure, on the offer's own screen. */
  refreshDueDays: number | null;
  /** Derived (#542): the offer is up on the platform and something about what it lists has changed
   * since it went there, with nothing pushed back. The instant is when it started diverging; null is
   * a listing this record believes is in step. What the header's **Mark as up to date** clears. */
  listingOutOfDate: Date | null;
  /** The list row's own flag (#2343): sold here through a sale on another platform, its listing still
   * up on its own. What the header's **Listing closed** clears. */
  listingToClose: Date | null;
  /** This listing's own photo configuration (#308) — sides, tile label template and the collage
   * numbers copied from a template. Seeded at creation, edited from the photo-settings dialog. */
  photoConfig: OfferPhotoConfigInput;
  /** Whether the platform needs symbols covered on its offers' photos (#1665), read live — what
   * `photoConfig.coverSymbols` null follows. */
  platformCoverSymbols: boolean;
  /** The platform's hard photo limits (#308), read **live** rather than from the offer: they say
   * what the platform accepts today, and the renderer (#310) obeys the current values. */
  platformPhotoLimits: PlatformPhotoLimits;
  /** The platform's listing-text caps (#403), read live for exactly the same reason — every surface
   * that writes or copies the description / private note counts against the current values. */
  platformTextLimits: PlatformTextLimits;
  /** The Assistant module that knows this platform's sale form (#406), or null where it is listed by
   * hand — which is what decides whether this screen offers **List via Assistant** at all (#414). */
  platformModule: string | null;
  /** Why the Assistant cannot post this offer (#406), empty when it can and always empty for a
   * platform with no module — the same evaluation the workspace row and the listing-kit endpoint
   * (#405) use. Note it is evaluated at the offer's **own** state, so anything not Ready reports
   * `not-ready` alone. */
  listingBlockers: ListingCardBlocker[];
  /** Why the Assistant cannot **update** the listing this offer is already live as (#462) — the same
   * evaluation asked about the other act, and empty when it can. Anything not Active reports
   * `not-active` alone, and an Active offer with no listing URL reports `no-listing-url`: both are
   * why **⟳ Update via Assistant** is absent rather than refused. */
  listingUpdateBlockers: ListingCardBlocker[];
  /** Why this offer cannot be marked **Ready** (#418) — the listing preconditions judged at the state
   * it is about to reach rather than at the one it is in, plus the state of its listing photos
   * (#311): a listing whose images do not exist, or were rendered from a composition it no longer
   * has, is not assembled. Non-empty only while `preparing`, which is the one transition the gate
   * sits on; every other state reports nothing, because there is no such step to take from it. */
  readyBlockers: ReadyBlocker[];
  /** *Mark ready* is waiting for the photos and the offer turns Ready once they are done (#1893). */
  readyAfterPhotos: boolean;
  /** Why the last such wait did not end in Ready (#1893), null otherwise. */
  readyAfterPhotosRefusal: string | null;
  /** The offer's stamps as Colnect's catalogue knows them (#423), on every platform (#669) — empty
   * only for an offer holding no copies yet. See {@link OfferPlatformItem}. */
  platformItems: OfferPlatformItem[];
  /** The Colnect market card (#2454): the last read of what Colnect's marketplace asks for this
   *  offer's stamps, per condition. Null on every offer that is not on the Colnect platform. */
  colnectMarket: OfferColnectMarket | null;
  /** What the same stamps were offered and sold for before (#2521): every earlier offer of exactly
   *  this offer's stamps — sold, withdrawn or still open, never one still being prepared — newest
   *  first, and the last sale of them in the same condition on this platform and on any platform, the
   *  price table's two *Last sale* rows. Every amount per set, in the offer's currency. */
  earlierOffers: EarlierOffers;
  /** The copies on this offer that are promised in an **agreed** trade (#639), each with the trade
   * holding it. Non-empty is what makes **Activate** refuse — stated on the screen so the refusal is
   * met before the button rather than by it, and reported at every state rather than only where it
   * blocks: a collector composing a listing around a committed copy wants to know now, not at the
   * moment they try to post it. */
  tradeCommitments: CommittedCopy[];
  /** The Allegro listing this offer was published as through the API (#477), where there is one, and
   * the publication state this app last knew it in. Null on every offer published by hand and on
   * every platform that is not Allegro.
   *
   * The header reads it to decide which of the two acts it offers: an offer with none is one to
   * **publish**, and a `INACTIVE` one is a draft sitting in the collector's Allegro account waiting
   * to be **activated** — the second half of the draft path, and the only reason a
   * published-but-inactive offer is not a dead end. */
  allegroPublication: { offerId: string; status: string } | null;
  /** What this offer is configured to be listed as on Allegro (#494) — the category, its parameter
   * answers and the listing profile — or null on every offer that is not on the Allegro platform.
   *
   * It lives on the offer rather than inside the publish dialog because two paths post to Allegro
   * (the API, #477; the Assistant's sale form, #493) and a value each of them worked out for itself
   * is a value the two would eventually disagree about. The offer's own screen is where it is seen
   * and corrected. */
  allegroListing: AllegroOfferListingConfig | null;
  /** Which Delcampe listing profile this offer's upload row is built from (#608), or null on every
   * offer that is not on the Delcampe platform. Its own field beside the Allegro one rather than a
   * shared "platform listing config": the two marketplaces agree on nothing but the idea of a named
   * profile, and one shape covering both could only be the union of two unrelated forms. */
  delcampeListing: DelcampeOfferListingConfig | null;
  /** The Facebook group this auction is in (#1544), or null on every offer not on Facebook — what
   * the edit form's group picker starts on. */
  facebookGroupId: string | null;
  /** A Facebook auction's bid increment, 2-dp, or null. */
  bidIncrement: string | null;
  /** The Facebook card (#1544; ADR-0061 §3): the group, the post and its lots, and the kit drawn from
   * them. Null on every offer that is not a Facebook auction. */
  facebook: FacebookOfferKit | null;
  createdAt: Date;
}

/**
 * One of an offer's stamps as **Colnect** knows it (#423) — the compact list that puts the
 * marketplace one click from the listing being priced, on an offer for any platform (#669).
 *
 * Keyed on `stamp × condition`, not on the copy: a komplet is dozens of copies over a handful of
 * stamps, and two copies of one stamp in one grade are the same catalogue page and the same market
 * search. That is also the key the platform's own vocabulary is defined on (#404/#405).
 *
 * Both URLs are null when what they need is missing — an unmatched stamp (#247), an unmapped
 * condition (#404) — and the row is still listed, because a gap the collector can go and fix is
 * exactly what a list of the offer's items should show them.
 */
export interface OfferPlatformItem {
  stampId: string;
  /** Null for a piece, which has no condition (#2383); its row names none. */
  conditionId: string | null;
  /** The rest of the key a catalog price is recorded against, for the surface that opens the variant
   * price grid narrowed to this row (#633) — the first copy's answer, exactly like the derivation
   * below, since a row is `stamp × condition` and its copies may differ in neither often nor much.
   * Null means *no certificate* and *single*, each the axis's own value rather than "unset". */
  certificateStatusId: string | null;
  formatId: string | null;
  /** The copy's own derived label (#379) — the catalogue number it is named by. Falls back to the
   * stamp's name, so it is what the row prints when {@link catalogNumbers} is empty. */
  label: string;
  /** Every catalogue number the stamp carries, vendor and area prefix included (`Mi·PL 865`),
   * leading vendor first. Unlike `label` this is the *whole* set and says which catalogue each
   * number belongs to: the row is read while cross-checking against the platform's own catalogue,
   * where a bare number matched to the wrong vendor is the mistake worth preventing. */
  catalogNumbers: string[];
  /** The stamp's name, where it has one; the label already carries the number. */
  stampName: string | null;
  conditionName: string | null;
  /** The short form of the same condition, for the row's condition chip — the abbreviation is what
   * a chip says on every other list in the app, with the full name in its hover. */
  conditionAbbreviation: string | null;
  /** The page in the platform's catalogue (#290) of whatever this row **stands under** — the stamp
   * itself, or the variant of {@link catalogItemVariant} — null when that entry was never matched. */
  catalogUrl: string | null;
  /** Where to *look* for an entry that has no page here — the platform's own catalogue search for
   * its leading catalog number, which for an umbrella is the **variant's** number and never the
   * umbrella's: the item-ID would be recorded on that variant (#616/#617). Null when the entry is
   * matched (its page is the better link) or carries no number to search by. */
  searchUrl: string | null;
  /** What this row's entry in this grade is currently being asked for (#423), null when it is
   * unmatched or its condition is not mapped into the platform's vocabulary. */
  marketUrl: string | null;
  /** The **variant** the three links above stand under (#616) — set only where this stamp is an
   * unknown-variant umbrella with no item-ID of its own, so the listing goes under the cheapest
   * variant. Null for every ordinary row, including an umbrella matched by hand.
   *
   * Named whether or not that variant is itself matched: an unmatched one is precisely the row the
   * collector has to go and fix, and naming it only on success left the card silent exactly where
   * knowing the target mattered most. It stays null for the third empty answer — a tree with an
   * unpriced variant (#617), where *which* variant is cheapest is not known and there is nothing
   * truthful to name; that row carries {@link unpricedVariantStampId} instead. */
  catalogItemVariant: string | null;
  /** Whether that variant was **chosen by hand on this offer** rather than derived from the price
   * rollup (`OfferListedVariant`). It is what stops a recorded decision being drawn in the `~`
   * vocabulary #238 reserves for an inference — the card marks the two apart, since one is a fact
   * about what the collector decided and the other about what the prices happened to say. */
  catalogItemVariantChosen: boolean;
  /** The ancestor whose Colnect item this row is listed under **as its parent item** (#3053), named by
   * its catalogue number — the row's stamp (or the variant above) is flagged `colnectAsParent` and
   * carries no item-ID of its own. Drawn as the chip *Colnect: parent item*. Null wherever the flag
   * played no part. */
  colnectParentItem: string | null;
  /** The umbrella whose variant tree the picker opens over — this row's own stamp, set on **every**
   * row where a variant is the thing being listed and could therefore be chosen: an unknown-variant
   * umbrella carrying no item-ID of its own. Deliberately not gated on the derivation having
   * succeeded, because the row that most wants a choice is the one where it did not — an unpriced
   * tree (#617) is otherwise reachable only by pricing every variant first. Null on a plain stamp and
   * on an umbrella matched by hand, both of which stand under themselves. */
  variantChoiceStampId: string | null;
  /** The umbrella whose variant tree wants pricing (#618) — this row's own stamp, and set **only**
   * where the derivation above came back empty because a variant carries no price (#617's
   * `unpriced-variants`). Which variant is cheapest is not knowable until every one of them is
   * priced, so this is the row that has no catalogue link *and* nothing to search for; the card
   * offers the variant price grid on it, over the whole tree at once. Null on every other row,
   * including one whose cheapest variant is merely unmatched — that is a gap in matching, fixed on
   * the platform's own pages. */
  unpricedVariantStampId: string | null;
  /** The stamp an item-ID typed on this row is **recorded against** (#741) — the entry `searchUrl`
   * looks for and the match handoff writes to, named outright so the card can write it without
   * re-deriving which stamp the row is about. It is this row's own stamp, or the **variant** the row
   * stands under where there is one: recording the umbrella's id from a variant's line would assert
   * that the umbrella *is* that variant, which is the one thing not known about it (#616).
   *
   * Null on a row that is already matched — its id is a recorded fact, corrected where the stamp
   * itself is edited and not from a list of links — and on a row standing under no nameable entry at
   * all (#617's unpriced tree), where *which* variant this would be is exactly what is missing. */
  matchStampId: string | null;
  /** The row's stamp's **parent** (#3058), for the Items window's parent line: where the stamp has no
   *  item-ID of its own, the collector enters the parent's there and says the stamp is on Colnect as
   *  that item (#3053) without leaving the offer. Null on a stamp with no parent or an item-ID of its
   *  own, on a row standing under a variant, on a piece, and off Colnect. */
  colnectParent: ColnectParentLine | null;
  /** The Colnect item this row is listed under (#616) — the stamp's own, or the variant's — null when
   *  there is none. What a Colnect market read (#2454) asks about. */
  colnectItemId: string | null;
  /** The row's condition in Colnect's vocabulary (#404), null when unmapped or a piece. */
  colnectGrade: string | null;
  /** How many of the offer's copies this row stands for. */
  copyCount: number;
}

/** A row's parent stamp on the Items window (#3058). */
export interface ColnectParentLine {
  stampId: string;
  /** The parent's label, as the rows name a stamp. */
  label: string;
  colnectId: string | null;
  catalogUrl: string | null;
  /** A Colnect search for the parent's number, where it has no item-ID yet. */
  searchUrl: string | null;
  /** Whether the row's stamp is flagged as listed on Colnect as this parent item (#3053). */
  flagged: boolean;
}

/** One earlier posting of a listing (#1718): the link it had and when it was up. */
export interface OfferPostingEntry {
  url: string | null;
  postedAt: Date | null;
  endedAt: Date;
}

/** Full offer read model for the detail / compose screen (ADR-0013): the offer header plus each
 * of its sets, with per-set sold / needs-action status. */
export async function getOfferDetail(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferDetail | null> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      id: true,
      proposal: { select: { proposalNo: true, contact: { select: { name: true } } } },
      offerNo: true,
      name: true,
      description: true,
      privateNote: true,
      nameEdited: true,
      descriptionEdited: true,
      privateNoteEdited: true,
      // The offer's own templates (#774), read for `regeneratable` alone: whether ↻ has anything to
      // render turns on these before it turns on the platform's (#1146).
      nameTemplate: true,
      descriptionTemplate: true,
      descriptionFormat: true,
      collectionId: true,
      platformId: true,
      url: true,
      colnectSaleId: true,
      // The last read of Colnect's market for this offer (#2454), for its card.
      colnectMarketRead: true,
      colnectMarketReadAt: true,
      listingType: true,
      price: true,
      startingPrice: true,
      endsAt: true,
      facebookGroupId: true,
      bidIncrement: true,
      priceCheckedAt: true,
      bidderCount: true,
      biddingNoticeAt: true,
      currency: true,
      state: true,
      inActiveBidding: true,
      listingDate: true,
      lastPostedAt: true,
      postings: {
        select: { url: true, postedAt: true, endedAt: true },
        orderBy: [{ endedAt: "desc" }, { id: "desc" }],
      },
      listingContentChangedAt: true,
      listingToCloseAt: true,
      readyAfterPhotosAt: true,
      readyAfterPhotosRefusal: true,
      createdAt: true,
      // What publishing through Allegro's API left behind (#477), which is what decides whether the
      // header offers **Publish to Allegro** or **Activate on Allegro**.
      allegroOfferId: true,
      allegroPublishStatus: true,
      photoSides: true,
      photoPreferSingles: true,
      photoLabelLeftTemplate: true,
      photoLabelRightTemplate: true,
      collageGridMode: true,
      collageGridShape: true,
      collageRows: true,
      collageColumns: true,
      collageGapPercent: true,
      collageBackground: true,
      collageLabelPercent: true,
      photoGroupByChecklist: true,
      groupCollageGridMode: true,
      groupCollageGridShape: true,
      groupCollageRows: true,
      groupCollageColumns: true,
      groupCollageGapPercent: true,
      groupCollageBackground: true,
      groupCollageLabelPercent: true,
      coverSymbols: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
      platform: {
        select: {
          name: true,
          titleLanguage: true,
          titleTemplate: true,
          descriptionTemplate: true,
          privateNoteTemplate: true,
          maxPhotos: true,
          maxPhotoEdge: true,
          maxPhotoFileSizeMib: true,
          coverSymbols: true,
          maxTitleLength: true,
          maxDescriptionLength: true,
          maxPrivateNoteLength: true,
          platformModule: true,
          // The platform's own opening figure for an auction (#362/#553). Read here for the offer
          // screen's price suggestions (#1283): it is a *creation-time* seed everywhere else, and
          // those are the one surface that asks the pricing question again after the offer exists.
          defaultStartingPrice: true,
          // The step a click on a Colnect market price undercuts by (#2454), read for the Colnect
          // market card — only drawn on the Colnect platform.
          marketPriceStep: true,
          // The floor (#731), read for the same suggestions — but on every offer here, not only an
          // auction still missing an opening figure: it is asked back by hand, so there is no state
          // in which showing it would undo a decision already made.
          minimumPrice: true,
        },
      },
      // The set select is a superset of `LISTING_SETS_SELECT`, so this screen's own rows are what
      // the listing preconditions (#406) are evaluated over — one shape, so the offer's screen, the
      // workspace row and the listing-kit endpoint cannot disagree about whether it is postable.
      sets: {
        orderBy: OFFER_SETS_ORDER_BY,
        select: {
          id: true,
          title: true,
          offerId: true,
          items: {
            select: {
              itemId: true,
              sortOrder: true,
              item: {
                select: {
                  ...STAMP_LABEL_SELECT,
                  stampId: true,
                  conditionId: true,
                  certificateStatusId: true,
                  formatId: true,
                  // The batch select's own object, not a copy of it (#1200): the copy said `name`
                  // alone, so the Items card's condition chip was handed an abbreviation this read
                  // never asked for, and every chip on the offer's screen drew as an empty frame.
                  condition: LISTING_SETS_SELECT.items.select.item.select.condition,
                  asMainType: true,
                  stamp: {
                    select: {
                      ...STAMP_LABEL_SELECT.stamp.select,
                      issuedYear: true,
                      colnectId: true,
                      canBeMainType: true,
                      variants: { select: VARIANT_FLAG_SELECT },
                    },
                  },
                  // A copy that is one of several candidates (#1651) is named by them and listed
                  // under the cheapest.
                  candidates: { select: { stampId: true, stamp: STAMP_LABEL_SELECT.stamp } },
                  // Whether its cost is still pending on an open lot (#1736), read the way the
                  // holdings summary reads it, so the set's COST estimates exactly its pending copies.
                  costBasis: true,
                  lotId: true,
                  lot: { select: { status: true, price: true, purchase: { select: { kind: true } } } },
                  disposedAt: true,
                  deliveryState: true,
                },
              },
            },
          },
          // The sale this set left on, where it has gone (#472) — the set is sold indivisibly, so
          // there is at most one line and one sale to name.
          // `id` is what the shared listing-precondition helpers (#406) read off a set; the sale
          // itself is this screen's own.
          saleLines: { select: { id: true, sale: { select: { id: true, saleNo: true } } }, take: 1 },
        },
      },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) return null;

  const state = (isOfferState(offer.state) ? offer.state : "active") as OfferState;
  const baseCurrency = offer.collection.baseCurrency;
  // Which copies across this offer sold, and through which set (own sale vs. collision).
  const allIds = offer.sets.flatMap((s) => s.items.map((li) => li.itemId));
  const soldRows =
    allIds.length > 0
      ? await collectionDb(collectionId).saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: {
            itemId: true,
            saleLine: { select: { offerSetId: true, sale: { select: { id: true, saleNo: true } } } },
          },
        })
      : [];
  const soldViaSet = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  // The sale each copy left on, so a set sold elsewhere can name the sale that took it (#1805).
  const soldOnSale = new Map(soldRows.map((r) => [r.itemId, r.saleLine.sale]));

  // Copies held by another active offer currently "in active bidding" (#215) — same collision
  // treatment as an actual sale, without a sale line existing yet.
  const biddingRows =
    allIds.length > 0
      ? await collectionDb(collectionId).offerSetItem.findMany({
          where: {
            itemId: { in: allIds },
            offerSet: { offer: { id: { not: offerId }, inActiveBidding: true, state: "active" } },
          },
          select: { itemId: true },
        })
      : [];
  const biddingElsewhere = new Set(biddingRows.map((r) => r.itemId));

  // Per-set catalogue value + purchase cost (#378), and the labels (#379), both resolved once for
  // the whole offer. The holdings pair is the same one the summary bars show (#134/#179), read
  // through `getHoldingsValuationByGroup` so every copy is fetched and valued **once** even though
  // the sets are asked about one by one.
  // The condition map is read on **every** platform here, unlike in the batch read: the item list
  // (#669) is now drawn whatever the offer is being sold on, and the grade is what its market link
  // asks the question at. One small per-collection read for a screen that draws it either way.
  // It, the links of the item list and the market card are the catalogue marketplace's, asked
  // through the platform module registry (#3313).
  const platformModule = offer.platform.platformModule;
  const catalogue = await catalogueMarket();
  // The copies whose cost is still pending (#1736) — held, on an open lot: exactly the ones the
  // holdings summary counts as `cost.pendingCount` plus `openingValue.pendingCount`, an opening balance
  // that is still open included (#2437) — and their estimates.
  const pendingCopies = offer.sets.flatMap((s) =>
    s.items
      .filter((li) => isHeld(li.item))
      .map((li) => ({
        id: li.itemId,
        openingBalance: lotIsOpeningBalance(li.item.lot),
        costBasis: li.item.costBasis == null ? null : li.item.costBasis.toString(),
        lotId: li.item.lotId,
        ...lotCostInputs(li.item.lot),
      }))
      .filter((c) => resolveCostBasis(c).state === "pending")
  );
  const setGroups = offer.sets.map((s) => ({ key: s.id, itemIds: s.items.map((li) => li.itemId) }));
  const [labeller, holdingsBySet, conditionMap, costEstimates, estimatesBySet, trendsBySet] = await Promise.all([
    makeOfferLabeller(offer.collectionId),
    getHoldingsValuationByGroup(offer.collectionId, setGroups),
    catalogue.loadConditionMap(offer.collectionId),
    loadCostEstimates(offer.collectionId, pendingCopies),
    // Estimated value, the price table's suggestion (#1829) — a second read of the copies, because
    // the holdings summary stays measurement-only (#602) and has no ratio to multiply by.
    estimateCopiesByGroup(offer.collectionId, setGroups),
    // Market trend (#2461), a read of its own for the same reason: Market stays the plain median.
    marketTrendCopiesByGroup(offer.collectionId, setGroups),
  ]);
  const pendingOpening = new Map(pendingCopies.map((c) => [c.id, c.openingBalance]));
  // What each copy is listed under (#616), resolved once for the screen and read by all four
  // surfaces below — the two blocker lists, the ready gate and the item list — so the page cannot
  // say a stamp is unmatched in one place and link its variant's catalogue page in another. Derived
  // on every platform, because that last surface is now drawn on every platform (#669).
  const catalogIds = await resolveSetCatalogItemIds(
    offer.collectionId,
    offer.sets,
    platformModule,
    labeller,
    true
  );
  // Colnect ID taken by #N (#3055): asked of an offer not yet on Colnect, across the collection's
  // Colnect offers.
  const takenBlockers =
    platformModule === COLNECT_PLATFORM_MODULE && (state === "preparing" || state === "ready")
      ? colnectSharedBlockers(await peersMapOf(offer.collectionId, offer.id), offer.id, platformModule)
      : [];

  // The base → offer-currency rate, fetched **once** for the whole screen: every set's two figures
  // and the suggested asking price are all converted with it. Null when the offer already prices in
  // the base currency, or when no rate is available (the figures then stay base-only rather than
  // being quietly wrong).
  let baseToOffer: number | null = null;
  if (offer.currency !== baseCurrency) {
    try {
      baseToOffer = (await getOrFetchRate(offer.collectionId, baseCurrency, offer.currency)).rate;
    } catch {
      baseToOffer = null;
    }
  }

  const sets: OfferDetailSet[] = offer.sets.map((s) => {
    const items = orderedItems(s.items);
    const holdings = holdingsBySet.get(s.id)!;
    const parts = holdingsCostParts(holdings);
    const cost = offerSetCost(
      parts.known,
      items
        .filter((li) => pendingOpening.has(li.itemId))
        .map((li) => ({
          label: labeller.copyOf(li.item),
          estimate: costEstimates.get(li.itemId)?.amount ?? null,
          openingBalance: pendingOpening.get(li.itemId),
        })),
      parts.opening,
      notHeldCounts(items.map((li) => li.item))
    );
    const sale = s.saleLines[0]?.sale ?? null;
    const sold = sale !== null;
    // Asked of a prepared offer too (#1876): it is about to be posted with the copy that has gone.
    const soldElsewhere =
      flagsSoldElsewhere(state) &&
      isSetSoldElsewhere({ id: s.id, sold, itemIds: s.items.map((li) => li.itemId) }, soldViaSet);
    const elsewhereItem = soldElsewhere
      ? s.items.find((li) => {
          return soldViaSet.has(li.itemId) && soldViaSet.get(li.itemId) !== s.id;
        })
      : undefined;
    const needs =
      soldElsewhere ||
      (isLiveState(state) && !sold && s.items.some((li) => biddingElsewhere.has(li.itemId)));
    return {
      id: s.id,
      title: s.title,
      label: labeller.set(s),
      itemIds: items.map((li) => li.itemId),
      copyLabels: items.map((li) => labeller.copyOf(li.item)),
      manualCopyOrder: hasManualItemOrder(s.items),
      holdings,
      cost,
      holdingsInOfferCurrency:
        baseToOffer === null
          ? null
          : {
              currency: offer.currency,
              catalogAmount:
                holdings.pricedCount === 0
                  ? null
                  : (Number(holdings.totalBaseAmount) * baseToOffer).toFixed(2),
              costAmount:
                cost.amount === null ? null : (Number(cost.amount) * baseToOffer).toFixed(2),
            },
      sold,
      sale,
      needsAction: needs,
      soldElsewhere,
      soldElsewhereSale: elsewhereItem ? (soldOnSale.get(elsewhereItem.itemId) ?? null) : null,
    };
  });

  // The price table's figures (#1829): the catalogue value, Estimated value (the suggestion), the
  // market and the COST, each per set and in the offer's currency — the one computation the Prepare
  // screen (#1894) reads too, so the two cannot disagree. Same rate the per-set figures used: an offer
  // already in base converts 1:1, and a missing rate leaves no figure rather than one in the wrong
  // currency. A set counts as valued when *some* copy of it priced, which is what `pricedCount` says.
  const figures = offerPriceFigures(
    sets.map((s) => ({
      holdings: s.holdings,
      cost: s.cost,
      estimates: estimatesBySet.get(s.id)?.copies ?? [],
      unestimated: estimatesBySet.get(s.id)?.unestimated ?? 0,
      marketTrends: trendsBySet.get(s.id) ?? [],
    })),
    offer.currency === baseCurrency ? 1 : baseToOffer
  );
  const { sumBase: sumSetCV, reductionBase: sumSetReduction, valuedSets } = figures.catalogue;
  const faultReducedCount = figures.catalogFaultReducedCount;

  // The same two figures over the whole listing (#378): summed, and averaged over the sets that
  // carried one. Summed from the per-set figures rather than re-aggregated, because an offer never
  // lists a copy twice — the sets partition its copies, so the parts add up to the whole exactly.
  // The cost side sums each set's COST, estimates included (#1736).
  const costTotals = offerCostTotals(sets.map((s) => s.cost));
  const money = (n: number | null) => (n === null ? null : n.toFixed(2));
  const inOffer = (n: number | null) =>
    n === null || baseToOffer === null ? null : (n * baseToOffer).toFixed(2);
  const catalogTotalNum = valuedSets > 0 ? sumSetCV : null;
  const catalogAverageNum = valuedSets > 0 ? sumSetCV / valuedSets : null;
  const costTotalNum = costTotals.total;
  const costAverageNum = costTotals.average;
  const setsTotals: OfferSetsTotals = {
    setCount: sets.length,
    copyCount: sets.reduce((n, s) => n + s.itemIds.length, 0),
    catalogTotal: money(catalogTotalNum),
    catalogAverage: money(catalogAverageNum),
    catalogValuedSets: valuedSets,
    catalogFaultReducedCount: faultReducedCount,
    catalogFaultReduction: sumSetReduction.toFixed(2),
    catalogOlderEditionCount: figures.catalogOlderEditionCount,
    catalogPricedCopies: figures.catalogPricedCopies,
    costTotal: money(costTotalNum),
    costAverage: money(costAverageNum),
    costKnownSets: costTotals.countedSets,
    costEstimatedCount: costTotals.estimatedCount,
    costUnestimated: costTotals.unestimated,
    costEstimated: costTotals.estimated,
    costOpening: costTotals.opening,
    costOpeningCount: costTotals.openingCount,
    costGaps: costTotals.gaps,
    inOfferCurrency:
      baseToOffer === null
        ? null
        : {
            currency: offer.currency,
            catalogTotal: inOffer(catalogTotalNum),
            catalogAverage: inOffer(catalogAverageNum),
            costTotal: inOffer(costTotalNum),
            costAverage: inOffer(costAverageNum),
          },
  };

  // The photo half of the ready gate (#311), asked only where the step actually exists: an offer
  // past `preparing` has no **Mark ready** to disable, and this re-derives the whole photo plan.
  const readyPhotoBlockers = state === "preparing" ? await readOfferPhotoBlockers(collectionId, offerId) : [];

  // The platform's listing-text caps (#403), read live (#310) — one read, three readers: the
  // counters this screen draws beside each text, and the caps the ready gate and the listing acts
  // refuse on (#636). Asked at **every** state, unlike the photo half above: an offer that is
  // already Ready when a cap is tightened in Settings has to report as blocked the next time
  // anything asks whether it can be listed.
  const textLimits: PlatformTextLimits = {
    maxTitleLength: offer.platform.maxTitleLength,
    maxDescriptionLength: offer.platform.maxDescriptionLength,
    maxPrivateNoteLength: offer.platform.maxPrivateNoteLength,
  };
  const textBlockers = evaluateListingTextLimits(offer, textLimits);

  // The list's *Sold on Allegro* flag, on this offer's own screen (#505). Narrowed to this one
  // offer — the comparison is the same one the list makes, asked about a single listing — and read
  // through `unrecordedPlatformSales` rather than restated here, which is the rule the worklist and
  // the flag already share (#499).
  const platformSale =
    (await unrecordedPlatformSales(offer.collectionId, [offerId])).get(offerId) ?? null;

  const platformItems = platformItemsFor(offer.sets, labeller, conditionMap, catalogIds, catalogue);
  // The parent line of the Items window (#3058), on an offer on Colnect only.
  if (platformModule === COLNECT_PLATFORM_MODULE) await attachColnectParents(collectionId, platformItems, labeller, catalogue);
  // The Colnect market card (#2454), on an offer on Colnect only.
  const colnectMarket =
    platformModule === COLNECT_PLATFORM_MODULE
      ? await catalogue.readOfferMarket(offer.collectionId, {
          platformItems,
          read: offer.colnectMarketRead,
          readAt: offer.colnectMarketReadAt,
          step: offer.platform.marketPriceStep?.toFixed(2) ?? null,
          currency: offer.currency,
        })
      : null;

  // What the same stamps were offered and sold for before (#2521), every amount brought into the
  // offer's currency with the same rate the price table's figures use.
  const earlier = await readEarlierOffers({
    collectionId: offer.collectionId,
    offerId,
    platformId: offer.platformId,
    baseCurrency,
    baseToOffer: offer.currency === baseCurrency ? 1 : baseToOffer,
    ownSets: sets.map((s) => ({ id: s.id, label: s.label, itemIds: s.itemIds })),
  });

  // Asking price converted to base at the current rate (#208). Skipped when already in base or
  // unpriced; a missing rate leaves it null.
  const priceNum = Number(offer.price);
  let priceBase: string | null = null;
  if (offer.currency !== baseCurrency && priceNum > 0) {
    try {
      const { rate } = await getOrFetchRate(offer.collectionId, offer.currency, baseCurrency);
      priceBase = (priceNum * rate).toFixed(2);
    } catch {
      priceBase = null;
    }
  }

  return {
    id: offer.id,
    proposal: offer.proposal ? { proposalNo: offer.proposal.proposalNo, contactName: offer.proposal.contact.name } : null,
    collectionId: offer.collectionId,
    offerNo: offer.offerNo,
    // Both names rather than `offerDisplayLabel` (#1024). The offer's own screen is the one place
    // the title is **edited**, so it needs the raw field — `InlineText` writes back to it and the
    // ↻ regenerate control turns on whether it is null — while the heading composes `name ?? label`
    // for the reader. Flattening would make the editor unable to tell an empty title from a
    // derived one.
    name: offer.name,
    label: labeller.offer(offer.sets),
    description: offer.description,
    privateNote: offer.privateNote,
    descriptionFormat: normalizeDescriptionFormat(offer.descriptionFormat),
    // The offer's own template counts here exactly as it does when the text is rendered (#1146) —
    // one expression, so the control cannot be disabled over a template the offer is carrying.
    regeneratable: {
      name: hasEffectiveTemplate("name", offer, offer.platform),
      description: hasEffectiveTemplate("description", offer, offer.platform),
      privateNote: hasEffectiveTemplate("privateNote", offer, offer.platform),
    },
    edited: {
      name: offer.nameEdited,
      description: offer.descriptionEdited,
      privateNote: offer.privateNoteEdited,
    },
    platformId: offer.platformId,
    platformName: offer.platform.name,
    platformTitleLanguage: offer.platform.titleLanguage,
    url: offer.url,
    colnectSaleId: offer.colnectSaleId,
    listingType: normalizeListingType(offer.listingType),
    price: offer.price.toFixed(2),
    startingPrice: offer.startingPrice?.toFixed(2) ?? null,
    endsAt: offer.endsAt,
    facebookGroupId: offer.facebookGroupId,
    bidIncrement: offer.bidIncrement?.toFixed(2) ?? null,
    priceCheckedAt: offer.priceCheckedAt,
    bidderCount: offer.bidderCount,
    biddingNoticeAt: offer.biddingNoticeAt,
    currency: offer.currency,
    baseCurrency,
    priceBase,
    state,
    needsAction: sets.some((s) => s.needsAction),
    inActiveBidding: biddingLive(offer.inActiveBidding, state),
    platformSale,
    suggestedPrice: figures.suggestedPrice,
    suggestedEstimate: figures.suggestedEstimate,
    estimatePartial: figures.estimatePartial,
    catalogNames: figures.catalogNames,
    catalogPrice: figures.catalogPrice,
    catalogUnpricedSets: figures.catalogUnpricedSets,
    catalogFaultReducedCount: figures.catalogFaultReducedCount,
    catalogOlderEditionCount: figures.catalogOlderEditionCount,
    catalogPricedCopies: figures.catalogPricedCopies,
    catalogFullPrice: figures.catalogFullPrice,
    marketPrice: figures.marketPrice,
    marketUnconvertible: figures.marketUnconvertible,
    marketTrendPrice: figures.marketTrendPrice,
    costPrice: figures.costPrice,
    costUnconvertible: figures.costUnconvertible,
    platformDefaultStartingPrice: offer.platform.defaultStartingPrice?.toFixed(2) ?? null,
    platformMinimumPrice: offer.platform.minimumPrice?.toFixed(2) ?? null,
    sets,
    setsTotals,
    listingDate: offer.listingDate,
    lastPostedAt: offer.lastPostedAt,
    postings: offer.postings,
    // The list row's derivation (#1718), so the row and the screen it opens cannot disagree.
    refreshDueDays: quickBuyRefreshDue(
      {
        state,
        listingType: normalizeListingType(offer.listingType),
        listingDate: offer.listingDate,
        lastPostedAt: offer.lastPostedAt,
      },
      refreshThresholdFor(await readRefreshThresholds(offer.collectionId), offer),
      new Date()
    ),
    // The same derivation the list row makes (#542): the stored instant, but only while the offer is
    // still up. One rule, read in both places, so the row and the screen it opens cannot disagree.
    listingOutOfDate: isListedState(state) ? offer.listingContentChangedAt : null,
    listingToClose: state === "sold" ? offer.listingToCloseAt : null,
    photoConfig: offerPhotoConfigFromRow(offer),
    // The platform's cover rule (#1665), read live: what an offer following it gets.
    platformCoverSymbols: offer.platform.coverSymbols,
    platformPhotoLimits: {
      maxPhotos: offer.platform.maxPhotos,
      maxPhotoEdge: offer.platform.maxPhotoEdge,
      maxPhotoFileSizeMib: offer.platform.maxPhotoFileSizeMib,
    },
    platformTextLimits: textLimits,
    platformModule,
    listingBlockers: [
      ...listingBlockersFor(offer.sets, platformModule, labeller, conditionMap, catalogIds, state),
      ...takenBlockers,
      ...textBlockers,
    ],
    // The same evaluation asked as an **update** (#462). Its own field rather than a mode on the one
    // above, because the two answer about different acts and are read by two different controls: an
    // Active offer reports `not-ready` to the first — correctly, there is nothing to post — while the
    // second is asking whether the listing that exists can be corrected.
    listingUpdateBlockers: [
      ...listingBlockersFor(
        offer.sets,
        platformModule,
        labeller,
        conditionMap,
        catalogIds,
        state,
        "update",
        offer.url
      ),
      ...textBlockers,
    ],
    // The same evaluation at the target state (#418), so the header can disable **Mark ready** with
    // the reasons rather than let the collector press it and be refused. The preconditions reuse this
    // screen's own sets and condition map — a second read would be the same answer at twice the cost;
    // the photo state (#311) is the one thing here that costs a read of its own.
    readyAfterPhotos: offer.readyAfterPhotosAt !== null,
    readyAfterPhotosRefusal: offer.readyAfterPhotosRefusal,
    readyBlockers:
      state === "preparing"
        ? [
            ...listingBlockersFor(
              offer.sets,
              platformModule,
              labeller,
              conditionMap,
              catalogIds,
              "ready"
            ),
            ...takenBlockers,
            ...textBlockers,
            ...readyPhotoBlockers,
            // Off this screen's own sets, the very flag the Needs action chip reads (#1876).
            ...evaluateSoldElsewhereReadiness(
              sets.filter((s) => s.soldElsewhere).length,
              transitionVerb("ready")
            ),
          ]
        : [],
    platformItems,
    colnectMarket,
    earlierOffers: earlier,
    // #639. Read off the sets this screen already has rather than by a query of its own, and asked
    // of every offer whatever its state: what it says is *true about the copies*, and an offer whose
    // stock is spoken for is worth knowing about while it is still being assembled.
    tradeCommitments: await findCommittedCopies(
      offer.collectionId,
      offer.sets.flatMap((set) => set.items.map((i) => i.itemId))
    ),
    allegroPublication:
      offer.allegroOfferId && offer.allegroPublishStatus
        ? { offerId: offer.allegroOfferId, status: offer.allegroPublishStatus }
        : null,
    // Null for every platform that is not Allegro, and cheap for one that is: the read is gated
    // inside `getAllegroOfferListingConfig` on the platform's own module marker, so a Colnect offer
    // pays nothing for a card it will never draw. Delcampe's is gated the same way, on the
    // platform's own marker, so only a Delcampe offer pays for it.
    ...(await readListingCards(ownerId, collectionId, offerId)),
    // A Facebook auction's card (#1544), read only for an offer naming a group.
    facebook: offer.facebookGroupId ? await (await groupPosts()).readOfferKit(collectionId, offerId) : null,
    createdAt: offer.createdAt,
  };
}

/**
 * The offer's stamps and what Colnect knows each of them as (#423), one row per `stamp × condition`
 * in the order the sets list them.
 *
 * Drawn for an offer on **any** platform (#669). It was Colnect-only at first, and #471 narrowed it
 * to that after it appeared over Allegro listings headed "On Allegro" — the complaint there was that
 * the box *claimed* to be the offer's own marketplace while every link in it was Colnect's, which is
 * a naming fault, not a reason the rows are useless. They turned out not to be: linking a stamp to
 * its Colnect entry is how its catalogue numbers and its date get filled in (#280/#655), and a stamp
 * needs that whatever it is being sold on. So the box stays, the heading no longer names the offer's
 * platform, and only what a link *does* names Colnect.
 *
 * It is deliberately **not** gated on the preconditions, unlike the listing kit (#405): the
 * collector is checking what the market is asking, which is a question about an offer at any stage
 * and one an unmatched stamp does not spoil — that row simply carries no links, which is how the gap
 * gets noticed.
 *
 * Reads nothing of its own: the item-IDs come off the same set select the screen already loads, and
 * the grades off the condition map already read once for the whole offer (#404). What a grade is
 * and where an item's pages are is the catalogue marketplace's to say (#3313): the caller asks the
 * platform module registry for it once (`catalogueMarket()`) and hands it in, since this function
 * does not wait for anything.
 */
export function platformItemsFor(
  sets: readonly ListingSetRow[],
  labeller: OfferLabeller,
  conditionMap: Map<string, string>,
  catalogIds: Map<string, ResolvedCatalogItemId>,
  catalogue: Pick<CatalogueMarketHandlers, "gradeFor" | "itemUrl" | "searchUrl" | "marketUrl">
): OfferPlatformItem[] {
  const rows = new Map<string, OfferPlatformItem>();
  for (const set of sets) {
    for (const { itemId, item } of orderedItems(set.items)) {
      const key = `${item.stampId} ${item.conditionId}`;
      const existing = rows.get(key);
      if (existing) {
        existing.copyCount += 1;
        continue;
      }
      // The derivation (#616) is per copy, since the cheapest variant is a fact about a
      // `condition × certificate × format`; a row is `stamp × condition`, so it reports the first
      // copy's answer — the same copy every other field on the row already comes from.
      const resolved = catalogIds.get(itemId);
      const colnectId = resolved?.catalogItemId ?? null;
      // Which catalogue entry this row **stands under** (#616). `sourceLabel` names it once the
      // derivation succeeded; where it failed because that very variant is unmatched, the gap names
      // the same stamp — so the row can say what the listing would go under *before* the item-ID
      // exists, which is the one moment the answer is worth having. The other empty answers name
      // nothing: an unpriced tree has no cheapest variant to speak of, and an umbrella matched by
      // hand stands under itself.
      // A row listed *as its parent item* (#3053) names that parent on its chip, not as a variant: the
      // gap of such a row names the unlinked ancestor, which is the search's target and not a variant
      // the row stands under.
      const parentItem = resolved?.parentItem ?? null;
      const variantLabel =
        resolved?.sourceLabel ??
        (resolved?.gap?.kind === "unmatched-variant" && !parentItem ? resolved.gap.label : null);
      const grade = catalogue.gradeFor((item.conditionId && conditionMap.get(item.conditionId)) || "");
      const catalogNumbers = labeller.catalogNumbers(item.stamp);
      // A search is run on the number an item-ID would be **recorded against** — the variant's where
      // there is one. Searching the umbrella's number would take the collector to a page they must
      // not match it to: that would assert the umbrella *is* that variant (#616).
      const searchLabel =
        (parentItem && resolved?.gap?.kind === "unmatched-variant" ? resolved.gap.label : null) ??
        variantLabel ??
        catalogNumbers[0] ??
        null;
      rows.set(key, {
        stampId: item.stampId,
        conditionId: item.conditionId,
        certificateStatusId: item.certificateStatusId,
        formatId: item.formatId,
        label: labeller.copy(item.stamp),
        catalogNumbers,
        stampName: item.stamp.name?.trim() || null,
        conditionName: item.condition?.name ?? null,
        conditionAbbreviation: item.condition?.abbreviation ?? null,
        catalogUrl: catalogue.itemUrl(colnectId),
        // Only for a stamp with no page of its own: searching for one already matched would offer
        // the long way round to a link that is right there.
        searchUrl: colnectId
          ? null
          : catalogue.searchUrl(searchLabel ? catalogSearchValueFromLabel(searchLabel) : null),
        marketUrl: catalogue.marketUrl(colnectId, grade?.marketSlug ?? null),
        catalogItemVariant: variantLabel,
        catalogItemVariantChosen: resolved?.sourceChosen ?? false,
        colnectParentItem: parentItem?.label ?? null,
        // Offered wherever there is a variant to stand under at all — which is decided by the stamp
        // being an unmatched umbrella, not by whether the rollup managed to pick one.
        // Never on a piece's row (#2383): it is no stamp in a condition, and its value is its stamps'.
        variantChoiceStampId:
          item.conditionId !== null &&
          isUnknownVariantCopy(item.stamp, item.asMainType) &&
          !item.stamp.colnectId?.trim() &&
          // A stamp listed under its parent item (#3053) has its answer; no variant is chosen for it.
          parentItem?.flaggedStampId !== item.stampId
            ? item.stampId
            : null,
        unpricedVariantStampId:
          item.conditionId !== null && resolved?.gap?.kind === "unpriced-variants" ? item.stampId : null,
        // Where a typed item-ID would go (#741): the same entry the search above looks for. An
        // unmatched variant is that entry and the umbrella is not; an unpriced tree names none, so
        // it offers no manual entry either — exactly as it offers no search.
        matchStampId: colnectId
          ? null
          : resolved?.gap?.kind === "unpriced-variants"
            ? null
            : resolved?.gap?.kind === "unmatched-variant"
              ? resolved.gap.stampId
              : item.stampId,
        colnectParent: null, // filled by `attachColnectParents`, on Colnect only
        colnectItemId: colnectId,
        colnectGrade: grade?.value ?? null,
        copyCount: 1,
      });
    }
  }
  return [...rows.values()];
}

/**
 * Fill each row's {@link OfferPlatformItem.colnectParent} (#3058): one read for the rows' stamps that
 * have a parent and no item-ID of their own. Rows standing under a variant (#616) and pieces get none
 * — the line would be about a stamp other than the one the row's links act on.
 */
async function attachColnectParents(
  collectionId: string,
  items: OfferPlatformItem[],
  labeller: OfferLabeller,
  catalogue: Pick<CatalogueMarketHandlers, "itemUrl" | "searchUrl">
): Promise<void> {
  const eligible = items.filter((i) => i.conditionId !== null && !i.catalogItemVariant);
  const ids = [...new Set(eligible.map((i) => i.stampId))];
  if (ids.length === 0) return;
  const stamps = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: ids }, collectionId, parentId: { not: null } },
    select: {
      id: true,
      colnectId: true,
      colnectAsParent: true,
      parent: { select: { id: true, colnectId: true, ...STAMP_LABEL_SELECT.stamp.select } },
    },
  });
  const byId = new Map(stamps.map((s) => [s.id, s]));
  for (const item of eligible) {
    const stamp = byId.get(item.stampId);
    if (!stamp?.parent || stamp.colnectId?.trim()) continue;
    const label = labeller.copy(stamp.parent);
    const parentId = stamp.parent.colnectId?.trim() || null;
    item.colnectParent = {
      stampId: stamp.parent.id,
      label,
      colnectId: parentId,
      catalogUrl: catalogue.itemUrl(parentId),
      searchUrl: parentId ? null : catalogue.searchUrl(catalogSearchValueFromLabel(label)),
      flagged: stamp.colnectAsParent,
    };
  }
}

/** What the offer's page reads on the server (#2426): enough to check the offer is the owner's and in
 *  this collection, to title the tab and to record the visit. The screen itself is drawn from
 *  {@link getOfferDetail} through the client's own read, so the page asking it too — and the tab
 *  title a third time — was the valuation and the ready gate worked out three times per load. */
export interface OfferPageHeader {
  id: string;
  collectionId: string;
  offerNo: number;
  name: string | null;
  label: string;
  platformName: string;
}

export async function getOfferPageHeader(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferPageHeader | null> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      id: true,
      collectionId: true,
      offerNo: true,
      name: true,
      platform: { select: { name: true } },
      collection: { select: { ownerId: true } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) return null;
  // The composition is read only for an untitled offer, and the labeller only then: since #365/#380
  // an offer is titled on its first composition change, so this is usually one row.
  let label = offerDisplayLabel(offer.name, [], null);
  if (!offer.name?.trim()) {
    const [sets, labeller] = await Promise.all([
      collectionDb(collectionId).offerSet.findMany({
        where: { offerId },
        select: OFFER_SETS_SELECT,
        orderBy: OFFER_SETS_ORDER_BY,
      }),
      makeOfferLabeller(offer.collectionId),
    ]);
    label = offerDisplayLabel(offer.name, sets, labeller);
  }
  return {
    id: offer.id,
    collectionId: offer.collectionId,
    offerNo: offer.offerNo,
    name: offer.name,
    label,
    platformName: offer.platform.name,
  };
}

/** Distinct issue ids across every copy in an offer's sets, for the sets view's issue-group
 * headers (loaded once on the page, mirrors the sale/purchase views). */
export async function getOfferIssueIds(collectionId: string, offerId: string): Promise<string[]> {
  const rows = await collectionDb(collectionId).issueMember.findMany({
    where: {
      stamp: { items: { some: { offerSetMemberships: { some: { offerSet: { offerId } } } } } },
    },
    select: { issueId: true },
    distinct: ["issueId"],
  });
  return rows.map((r) => r.issueId);
}

/** Every physical copy across an offer's sets, enriched as `ItemListItem`s (same shape as the
 * Copies screen). An offer is one listing, so its copy count is bounded — loaded in one query and
 * grouped by set client-side for the rich sets view. */
export async function listOfferCopies(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<ItemListItem[]> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      collectionId: true,
      collection: { select: { ownerId: true } },
      sets: { select: { items: { select: { itemId: true } } } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new NotFoundError("Offer not found or access denied.");
  }
  const ids = [...new Set(offer.sets.flatMap((s) => s.items.map((i) => i.itemId)))];
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, offer.collectionId, { ids, pageSize: ids.length });
  return items;
}

/** Each marketplace's listing card of an offer (#494, #608), asked of the platform module registry
 *  (#3313): Allegro's, then Delcampe's, as the detail's own two fields. */
async function readListingCards(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<Pick<OfferDetail, "allegroListing" | "delcampeListing">> {
  const configs = await readOfferListingConfigs(ownerId, collectionId, offerId);
  return { allegroListing: configs.allegro, delcampeListing: configs.delcampe };
}
