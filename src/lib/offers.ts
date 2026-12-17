import "server-only";
import { COPY_PICKER_BOUND, type CopyPickerServerSearch } from "./copy-picker-search";
import { readYearSelection } from "./list-area-year-filter";
import { atLeastMinimum } from "./price-floor";
import { listingYearFacets, type ListingYearFacet } from "./listing-year-facets";
import { searchTextFilter } from "./search-fields";
import { catalogVendorWhere } from "./catalog-search-scope";
import { claimedSaleLines } from "./sale-cancel-rules";
import { Prisma } from "@/generated/prisma/client";
import type { Decimal } from "@prisma/client/runtime/client";
import { prisma, type DbTransaction } from "./db";
import { candidateIdsOf } from "./candidate-set-rules";
import type { OwnOffers } from "./copy-open-offers";
import { allocateEntityNumber, allocateOfferNumber } from "./holdings/copies";
import {
  getHoldingsValuationByGroup,
  getHoldingsValuationForItems,
} from "./holdings/value-summaries";
import { listItemsPaginated, type ItemListItem } from "./holdings/copy-list";
import { copiesWithoutCataloguePrice, estimateCopiesByGroup } from "./copy-estimates";
import { marketTrendCopiesByGroup } from "./copy-market-trends";
import {
  describePartialEstimate,
  estimateSets,
  offerPriceFigures,
  type OfferPriceFigureSummary,
} from "./offer-price-table";
import { offerConditionCounts, type OfferConditionCount } from "./offer-condition-counts";
import type { HoldingsSummary } from "./valuation";
import { lotCostInputs, lotIsOpeningBalance, resolveCostBasis } from "./cost-basis";
import { loadCostEstimates } from "./cost-estimates";
import { isHeld } from "./disposal";
import { normalizeRole, sortPhotos } from "./photos";
import {
  costGapsOf,
  holdingsCostParts,
  notHeldCounts,
  offerCostTotals,
  offerSetCost,
  sumCostGaps,
  type CostGaps,
  type OfferSetCost,
} from "./offer-cost";
import {
  collidingItemIdsByOffer,
  type CollisionCopy,
  type OfferMemberCopy,
} from "./offer-collision-rules";
import { loadVariantChains } from "./checklist-variant-rollup";
import { loadChecklistSlots } from "./offer-photo-checklists";
import type { PlanChecklistSlot } from "./offer-photo-plan";
import {
  aggregateOfferAsking,
  type OfferPlatformTotal,
  type OfferSummaryRow,
  type OffersAskingSummary,
} from "./offer-summary";
import { getOrFetchRate, getOrFetchRates } from "./exchange-rates";
import type { BaseCurrency } from "./currencies";
import {
  type OfferState,
  isOfferState,
  canTransition,
  isTerminalState,
  requiresSets,
  requiresPrice,
  hasPrice,
  auctionNeedsResolution,
  CLOSED_OFFER_STATES,
  OPEN_OFFER_STATES,
  LIVE_OFFER_STATES,
  isLiveState,
  flagsSoldElsewhere,
  isPreparedState,
  type OfferListingType,
  isAuctionListing,
  normalizeListingType,
  pricingReadyFor,
} from "./offer-rules";
import { sentProposalLotRefusal } from "./proposal-rules";
import {
  makeOfferLabeller,
  STAMP_LABEL_SELECT,
  type LabelSetItemRow,
  type OfferLabeller,
} from "./offer-labels";
import { offerDisplayLabel } from "./offer-set-rules";
import {
  evaluateSoldElsewhereReadiness,
  isSetSoldElsewhere,
  soldElsewhereRemoval,
} from "./offer-needs-action-remedy";
import {
  headerChangeIsDrift,
  isListedState,
  LISTED_OFFER_STATES,
} from "./offer-listing-drift";
import {
  clearListingContentChanged,
  markListingContentChanged,
} from "./offer-listing-sync";
import { claimCovers, type AllegroPaymentStatus } from "./allegro-sync-rules";
import { parseOfferAddressSearch, parseOfferNoOnlySearch } from "./offer-search";
import type { OfferSearchField } from "./offer-search-fields";
import { urlNamesPlatformOffer } from "./platform-offer-url";
import { parseEntityNoSearch } from "./quick-jump";
import { normalizeDescriptionFormat, type DescriptionFormat } from "./description-format";
import { loadColnectConditionMap } from "./colnect";
import { colnectGradeFor } from "./colnect-conditions";
import { catalogSearchValueFromLabel } from "./catalog-number";
import { composeSetCatalogKeys, composeSetSearchText } from "./offer-compose-search";
import { readEarlierOffers } from "./earlier-offers";
import { offersDueForPriceReview } from "./price-review-store";
import {
  PRICE_REVIEW_STATES,
  priceReviewReadIsFresh,
  priceReviewStatus,
  type PriceReviewReason,
} from "./price-review";
import type { EarlierOffers } from "./earlier-offers-rules";
import { colnectMarketUrl, colnectSaleCode, colnectSearchUrl, colnectStampUrl } from "./colnect-link";
import {
  listedVariantKey,
  loadOfferListedVariants,
  resolveListedStampIds,
  resolveListingCatalogItemIds,
  type ListingCatalogCopy,
  type ResolvedCatalogItemId,
} from "./listing-catalog-ids";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "./variant-classification";
import { approvalStamp, countsForRefresh, lastPostedOn, quickBuyRefreshDue } from "./offer-refresh-rules";
import {
  needsRefreshWhere,
  readRefreshThresholds,
  refreshThresholdFor,
  type RefreshThresholds,
} from "./offer-refresh";
import {
  colnectIdSharedBlocker,
  evaluateListingPreconditions,
  type ListingBlocker,
  type ListingMode,
} from "./listing-preconditions";
import { colnectEntryPeers, POSTED_STATES, type ColnectEntryPeer } from "./colnect-offer-collisions";
import {
  COLNECT_PLATFORM_MODULE,
  FACEBOOK_PLATFORM_MODULE,
  hasListingModule,
  usesPlatformCatalogue,
  usesPlatformConditions,
} from "./platform-modules";
import { assistantActsOn, offerAssistantFacts, type OfferAssistantFacts } from "./offer-assistant-runs";
import type { OfferSoldElsewhereFacts } from "./offer-fix-everything";
import {
  backfillAllegroCategory,
  getAllegroOfferListingConfig,
  learnAllegroCategoryFromReadyOffer,
  type AllegroOfferListingConfig,
} from "./allegro-offer-listing";
import {
  backfillDelcampeCategory,
  getDelcampeOfferListingConfig,
  learnDelcampeCategoryFromReadyOffer,
  type DelcampeOfferListingConfig,
} from "./delcampe-offer-listing";
import {
  evaluateCoverReadiness,
  evaluatePhotoReadiness,
  evaluatePublishPhotoHold,
  isPhotoReadinessBlocker,
  type CoverReadinessBlocker,
  type ListingCardBlocker,
  type PhotoReadinessBlocker,
  type ReadyBlocker,
} from "./offer-photo-readiness";
import {
  compareSetItems,
  hasManualItemOrder,
  nextItemSortOrder,
  sortSetItems,
} from "./offer-set-order";
import {
  renderTitleTemplate,
  renderTitleTemplateSegments,
  renderListingTemplate,
  offerTitleCopies,
  titleFallbackTokens,
  titleFallbacks,
  titleFallbackKey,
  listingFallbacks,
  templateUsesOfferContext,
  templateUsesListedAs,
  type TitleSegment,
  type TitleFallback,
  type TemplateSet,
  type TitleTemplateCopy,
  type ListingTemplateContext,
} from "./offer-title-template";
import { offerScreenUrl } from "./app-url";
import { normalizeLanguage } from "./languages";
import { TITLE_COPY_SELECT, makeTitleCopyMapper, type TitleCopyRow } from "./title-copy";
import {
  normalizePhotoSides,
  offerPhotoConfigFromRow,
  seedCollagePairing,
  type OfferPhotoConfigInput,
  type PlatformPhotoLimits,
} from "./offer-photo-config";
import { normalizeCollageGridMode, normalizeCollageGridShape } from "./collage-template-rules";
import { evaluateListingTextLimits, type PlatformTextLimits } from "./listing-text-limits";
import {
  deleteOfferPhotoBytes,
  enqueueOfferPhotoGeneration,
  readOfferPhotoReadiness,
  readOfferPhotoReadinessMany,
  type OfferPhotoReadiness,
  type OfferPhotoCoverState,
  type OfferPhotoGenerationStatus,
} from "./offer-photo-generation";
import type { OfferAreaYear } from "./listing-groups";
import {
  findCommittedCopies,
  offerCommitmentRefusal,
  readOfferCommitments,
} from "./trade-reservations";
import { describeCommittedCopies, type CommittedCopy } from "./trade-reservation-rules";
import {
  detachFacebookLot,
  facebookAuctionRefusal,
  facebookLotTypeRefusal,
  freezeFacebookPostText,
  getFacebookOfferKit,
  offerItemIds,
  resolveFacebookOffer,
  type FacebookOfferKit,
  type FacebookOfferResolution,
} from "./facebook-auctions";
import { facebookDefaultStartingPrice, isFacebookLotPosted } from "./facebook-post-rules";
import { pruneFacebookLotPhotos, syncFacebookPostLotPhotos } from "./facebook-lot-photos";
import type { PlanDrift } from "./offer-generator-rules";
import {
  buildOfferColnectMarket,
  getOfferColnectMarket,
  loadConditionNamesByGrade,
  needsConditionNames,
} from "./colnect-market";
import type { OfferColnectMarket } from "./colnect-market-rules";
import { colnectPricingFacts } from "./pricing-facts";
import { outlyingStamps, setLikeStamps } from "./pricing-strategy";
import { offersInColnectState, type ListingColnectFacts, type ListingColnectFilter } from "./listing-colnect-filter";

// Server-side domain logic for **offer-owned composition** (ADR-0013, supersedes ADR-0012 §1–§2).
// An `Offer` is a listing on one platform that **owns its composition directly**: it holds N
// `OfferSet`s, each an atomic sellable unit (one or more copies that leave together — a series
// never breaks apart). Nothing is shared between offers; the same physical copy listed elsewhere
// is a separate offer with its own sets, and the `Item` is the cross-platform thread.
//
// This module owns: offer create / edit / delete + the manual lifecycle (preparing → ready →
// (pending →) active ↔ paused → withdrawn; `sold` is set by the sale flow, #166), set add / rename / remove, the paginated
// offers list + the offer detail read model, the composable-copies picker, the non-blocking
// collision warning, and the derived **"needs action"** overlay (an active offer holding a set
// whose copy has already sold elsewhere — ADR-0013 §4). The pure state machine lives in
// `offer-rules.ts`, the label rules in `offer-set-rules.ts`. All access is owner-scoped.

// ── Errors ────────────────────────────────────────────────────────────────

export type OfferBlockReason =
  /** A merge (#3055/#3073) asked of two offers it cannot join — the same one, another platform, or one no
   *  longer being prepared. */
  | "not-joinable"
  | "not-eligible"
  | "terminal"
  | "bad-transition"
  | "no-platform"
  | "no-currency"
  | "empty"
  | "sold-set"
  /** Going live (#336) without an asking price set. */
  | "unpriced"
  /** A reorder (#306) did not carry the current composition — the client is stale. */
  | "bad-order"
  /** Recording a listing (#412) without the URL that *is* the record. */
  | "no-url"
  /** A listing URL whose sale code (#696) another offer in the collection already holds — two
   *  offers claiming one live listing. */
  | "duplicate-listing"
  /** Marking an offer ready (#418) while a listing precondition (#406) still fails. */
  | "listing-preconditions"
  /** Going live, or adding to a live listing (#639), with a copy promised in an agreed trade. Its
   *  own reason rather than a second wording of `not-eligible`: what is wrong is not the copy but a
   *  commitment made elsewhere, and the fix is on the trade's screen. */
  | "trade-committed"
  /** A Facebook auction (#1544; ADR-0061) missing its group, or naming one it may not. */
  | "facebook-group"
  /** A copy put into a second Facebook auction while one it is in is up (ADR-0061 §5). */
  | "facebook-auction"
  /** *Remove sets sold elsewhere* (#1805) with nothing to remove, or with nothing left to sell after
   *  it — the second is a listing to close, not to trim. */
  | "sold-elsewhere"
  /** Publishing a Ready offer (#2114) while its images are being made again. */
  | "photos-generating";

/** Raised when an offer action is refused by a domain guard. `message` is user-facing; the
 * server action maps it to an `{ status: "error" }` response. */
export class OfferActionBlockedError extends Error {
  readonly reason: OfferBlockReason;
  constructor(reason: OfferBlockReason, message: string) {
    super(message);
    this.name = "OfferActionBlockedError";
    this.reason = reason;
  }
}

// ── Ownership helpers ───────────────────────────────────────────────────────

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<{ baseCurrency: string }> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, baseCurrency: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  return { baseCurrency: col.baseCurrency };
}

interface OfferRef {
  collectionId: string;
  platformId: string;
  state: OfferState;
  /** How the listing is sold (#449) — what decides whether a price write is a *bid refresh* worth
   * dating, or a seller changing their own asking price. */
  listingType: OfferListingType;
  /** The stored price as a 2-dp string, so a write that leaves it where it was is not dated as a
   * fresh observation (#449). */
  price: string;
  /** The Facebook group this auction is in (#1544), or null on every offer not on Facebook — which
   * is what decides whether a copy added to it is asked about the other Facebook auctions. */
  facebookGroupId: string | null;
}

async function assertOfferOwner(ownerId: string, offerId: string): Promise<OfferRef> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      collectionId: true,
      platformId: true,
      state: true,
      listingType: true,
      price: true,
      facebookGroupId: true,
      collection: { select: { ownerId: true } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new Error("Offer not found or access denied.");
  }
  return {
    collectionId: offer.collectionId,
    platformId: offer.platformId,
    state: (isOfferState(offer.state) ? offer.state : "active") as OfferState,
    listingType: normalizeListingType(offer.listingType),
    price: offer.price.toFixed(2),
    facebookGroupId: offer.facebookGroupId,
  };
}

interface OfferSetRef {
  offerId: string;
  collectionId: string;
  offerState: OfferState;
  /** As on {@link OfferRef}: whether the offer is a Facebook auction (#1544). */
  facebookGroupId: string | null;
}

async function assertOfferSetOwner(ownerId: string, setId: string): Promise<OfferSetRef> {
  const set = await prisma.offerSet.findUnique({
    where: { id: setId },
    select: {
      offerId: true,
      offer: {
        select: {
          collectionId: true,
          state: true,
          facebookGroupId: true,
          collection: { select: { ownerId: true } },
        },
      },
    },
  });
  if (!set || set.offer.collection.ownerId !== ownerId) {
    throw new Error("Offer set not found or access denied.");
  }
  return {
    offerId: set.offerId,
    collectionId: set.offer.collectionId,
    offerState: (isOfferState(set.offer.state) ? set.offer.state : "active") as OfferState,
    facebookGroupId: set.offer.facebookGroupId,
  };
}

/** The templates a platform generates its listing texts from, plus the language they are written in.
 * A null / blank template means the field is not generated at all: the title then falls back to the
 * derived label (#209), and the description (#266) / private note (#267) simply stay empty — which is
 * also how a platform without a private-note feature is configured. */
interface PlatformTemplates {
  titleTemplate: string | null;
  descriptionTemplate: string | null;
  privateNoteTemplate: string | null;
  /** Listing language (#293), null when the platform lists in the collection's default language. */
  titleLanguage: string | null;
}

/** What the platform's description field accepts (#319) — seeded onto every offer created on it,
 * exactly as the photo defaults are, so a listing keeps the interpretation it was written for. */
interface PlatformDescriptionFormat {
  descriptionFormat: string;
}

/** The photo defaults a platform seeds onto every offer created on it (#308): which scan sides to
 * include, the per-tile label template (#312), and the collage template (#307) whose render numbers
 * are copied in. The platform's *limits* are deliberately not here — they describe what the platform
 * accepts and are read live at render time (#310). */
export interface PlatformPhotoDefaults {
  photoSides: string;
  /** #521: photograph single-copy sets on their own while this platform's photo limit has room. */
  photoPreferSingles: boolean;
  tileLabelLeftTemplate: string | null;
  tileLabelRightTemplate: string | null;
  defaultCollageTemplateId: string | null;
  /** #1673: group a set's copies by checklist, and the template the groups copy their numbers from. */
  photoGroupByChecklist: boolean;
  defaultGroupCollageTemplateId: string | null;
}

const SEED_TEMPLATE_SELECT = {
  gridMode: true,
  gridShape: true,
  pairSides: true,
  rows: true,
  columns: true,
  gapPercent: true,
  background: true,
  labelPercent: true,
} as const;

/** The offer photo columns a newly created offer starts with (#308) — the platform's sides and label
 * template, plus the collage numbers copied from its default template. A platform with no default
 * template (or one deleted since) leaves the collage numbers null: there is nothing to render until
 * a template is picked on the offer itself. The one-off collage of ticked copies (#2052) starts from
 * the same seed. */
export async function seedPhotoConfig(platform: PlatformPhotoDefaults) {
  const [template, groupTemplate] = await Promise.all([
    platform.defaultCollageTemplateId
      ? prisma.collageTemplate.findUnique({
          where: { id: platform.defaultCollageTemplateId },
          select: SEED_TEMPLATE_SELECT,
        })
      : null,
    platform.defaultGroupCollageTemplateId
      ? prisma.collageTemplate.findUnique({
          where: { id: platform.defaultGroupCollageTemplateId },
          select: SEED_TEMPLATE_SELECT,
        })
      : null,
  ]);
  return {
    // The platform says *which* sides; its template says how the two are arranged (#694), so a
    // paired template upgrades a both-sides platform to `paired` and leaves a front-only or
    // back-only one exactly as it is. Seeding **only ever upgrades** (#878): a platform with no
    // default template — or one that does not pair — has stated nothing about arrangement, so a
    // platform already on `paired` stays there rather than being silently downgraded to `both`.
    // That is `seedCollagePairing`, and it is deliberately not the picker's `applyCollagePairing`.
    photoSides: seedCollagePairing(
      normalizePhotoSides(platform.photoSides),
      template?.pairSides ?? false
    ),
    photoPreferSingles: platform.photoPreferSingles,
    photoLabelLeftTemplate: platform.tileLabelLeftTemplate?.trim() || null,
    photoLabelRightTemplate: platform.tileLabelRightTemplate?.trim() || null,
    collageGridMode: template ? normalizeCollageGridMode(template.gridMode) : null,
    collageGridShape: template ? normalizeCollageGridShape(template.gridShape) : null,
    collageRows: template?.rows ?? null,
    collageColumns: template?.columns ?? null,
    collageGapPercent: template?.gapPercent ?? null,
    collageBackground: template?.background ?? null,
    collageLabelPercent: template?.labelPercent ?? null,
    // #1673: the switch, and the group template's numbers copied the same way. Its pairing is not
    // read — which sides are photographed is one answer for the whole offer.
    photoGroupByChecklist: platform.photoGroupByChecklist,
    groupCollageGridMode: groupTemplate ? normalizeCollageGridMode(groupTemplate.gridMode) : null,
    groupCollageGridShape: groupTemplate ? normalizeCollageGridShape(groupTemplate.gridShape) : null,
    groupCollageRows: groupTemplate?.rows ?? null,
    groupCollageColumns: groupTemplate?.columns ?? null,
    groupCollageGapPercent: groupTemplate?.gapPercent ?? null,
    groupCollageBackground: groupTemplate?.background ?? null,
    groupCollageLabelPercent: groupTemplate?.labelPercent ?? null,
  };
}

/** Verify a platform exists in the collection; returns its fixed
 * currency (#196), which may be null when not set yet, alongside its listing templates + language. */
async function assertPlatform(
  collectionId: string,
  platformId: string
): Promise<
  PlatformTemplates &
    PlatformPhotoDefaults &
    PlatformDescriptionFormat & {
      platformCurrency: string | null;
      /** The platform's fallback **starting price** for a new auction (#362, narrowed in #449),
       * already a 2-dp string, or null. Read at creation only — it outranks the price suggestions
       * read off the goods (#553), and is stored only while the platform's default type is
       * `auction`. */
      defaultStartingPrice: string | null;
      /** How a new offer here is sold by default (#449), or null for "no preference" — read at
       * creation exactly as the price above is, and outranked by anything the form states. */
      defaultListingType: string | null;
      /** The extension's platform module (#406), or null for a marketplace listed by hand. Read here
       * because a generated listing text can name the catalogue entry the piece stands under
       * (`{listedAs}`, #619), which only a platform listing *against* a catalogue has. */
      platformModule: string | null;
    }
> {
  const contact = await prisma.platform.findFirst({
    where: { id: platformId, collectionId },
    select: {
      platformCurrency: true,
      defaultStartingPrice: true,
      defaultListingType: true,
      platformModule: true,
      titleTemplate: true,
      descriptionTemplate: true,
      privateNoteTemplate: true,
      descriptionFormat: true,
      titleLanguage: true,
      photoSides: true,
      photoPreferSingles: true,
      tileLabelLeftTemplate: true,
      tileLabelRightTemplate: true,
      defaultCollageTemplateId: true,
      photoGroupByChecklist: true,
      defaultGroupCollageTemplateId: true,
    },
  });
  if (!contact) {
    throw new OfferActionBlockedError("no-platform", "Choose a platform to list on.");
  }
  return {
    platformCurrency: contact.platformCurrency,
    defaultStartingPrice: contact.defaultStartingPrice?.toFixed(2) ?? null,
    defaultListingType: contact.defaultListingType,
    platformModule: contact.platformModule,
    titleTemplate: contact.titleTemplate,
    descriptionTemplate: contact.descriptionTemplate,
    privateNoteTemplate: contact.privateNoteTemplate,
    descriptionFormat: contact.descriptionFormat,
    titleLanguage: contact.titleLanguage,
    photoSides: contact.photoSides,
    photoPreferSingles: contact.photoPreferSingles,
    tileLabelLeftTemplate: contact.tileLabelLeftTemplate,
    tileLabelRightTemplate: contact.tileLabelRightTemplate,
    defaultCollageTemplateId: contact.defaultCollageTemplateId,
    photoGroupByChecklist: contact.photoGroupByChecklist,
    defaultGroupCollageTemplateId: contact.defaultGroupCollageTemplateId,
  };
}

/**
 * The platform's fixed currency (#196), inherited and locked by every offer/sale routed to it.
 * When the platform already has a currency it wins (the offer is locked to it). When it has none,
 * this is the first offer/sale on the platform: `fallback` (chosen inline on the offer/sale form)
 * is written to the platform and returned. Throws `no-currency` when unset and no fallback given.
 */
async function resolvePlatformCurrency(
  platformId: string,
  existing: string | null,
  fallback: string | null
): Promise<string> {
  if (existing) return existing;
  const first = fallback?.trim();
  if (!first) {
    throw new OfferActionBlockedError(
      "no-currency",
      "Set this platform's currency before listing an offer on it."
    );
  }
  await prisma.platform.update({
    where: { id: platformId },
    data: { platformCurrency: first },
  });
  return first;
}

// ── Labels ────────────────────────────────────────────────────────────────

/** Sets in their explicit order (#306); `id` keeps the result stable across equal positions. */
const OFFER_SETS_ORDER_BY: Prisma.OfferSetOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { id: "asc" },
];

const OFFER_SETS_SELECT = {
  id: true,
  title: true,
  items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
  saleLines: { select: { id: true }, take: 1 },
} as const;

type OfferSetItemRow = LabelSetItemRow;

type OfferSetRow = {
  id: string;
  title: string | null;
  items: OfferSetItemRow[];
  saleLines: { id: string }[];
};

/** The minimum a query needs to put a set's copies in effective order (#306), for the callers that
 * only care about the copy ids (composition, duplication) and not the labels. */
const SET_ITEM_ORDER_SELECT = {
  itemId: true,
  sortOrder: true,
  item: { select: { stamp: { select: { primaryCatalogSortKey: true } } } },
} as const;

/** Copy ids of a set, in effective order (#306). */
function orderedItemIds(
  items: readonly { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } }[]
): string[] {
  return sortSetItems(
    items.map((li) => ({
      itemId: li.itemId,
      sortOrder: li.sortOrder,
      catalogSortKey: li.item.stamp.primaryCatalogSortKey,
    }))
  ).map((r) => r.itemId);
}

/** A set's copies in effective order (#306) — explicit positions first, then catalog order. */
function orderedItems<T extends { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } }>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) =>
    compareSetItems(
      { itemId: a.itemId, sortOrder: a.sortOrder, catalogSortKey: a.item.stamp.primaryCatalogSortKey },
      { itemId: b.itemId, sortOrder: b.sortOrder, catalogSortKey: b.item.stamp.primaryCatalogSortKey }
    )
  );
}

// ── Title generation (#210) ──────────────────────────────────────────────────

/**
 * Generate a listing / set title from a platform's `template` over the copies `itemIds` (#209/#210),
 * but **only when the platform has an explicitly configured template**. A blank / null template means
 * "fall back to the derived label" (#209 — the offer name defaults to the lot label, a set to its
 * copies), so this returns null and the caller leaves the stored title unset. Loads the copies'
 * fields in one query and preserves the caller's order, so a regenerated title is stable. Returns
 * null when nothing resolves (no copies / all fields empty). Token values resolve in the platform's
 * listing `language` where a translation exists (#293), falling back to the default text.
 */
async function generateConfiguredTitle(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  template: string | null,
  language: string | null = null
): Promise<string | null> {
  if (!template?.trim() || itemIds.length === 0) return null;
  const copies = await titleCopies(ownerId, collectionId, itemIds, language);
  return renderTitleTemplate(template, copies) || null;
}

// ── Listing text generation (#266/#267) ──────────────────────────────────────

/** One set of an offer's composition as the generators see it: its stored title (null when unnamed —
 * `{setTitle}` then renders empty, and a template says `{setTitle|catalog}` to fall back) and the
 * copies it holds, in order. */
interface OfferComposition {
  title: string | null;
  itemIds: readonly string[];
}

/** The listing texts a platform's templates produce for a composition. Each is null when the platform
 * has no template for it, or when nothing resolved. */
export interface GeneratedListingTexts {
  name: string | null;
  description: string | null;
  privateNote: string | null;
}

/** Which of an offer's generated texts a caller means (#266/#267). Also the `Offer` column name. */
export type OfferTextField = "name" | "description" | "privateNote";

/** The offer's own templates (#774), as every reader of them selects them. */
interface OfferOwnTemplates {
  nameTemplate: string | null;
  descriptionTemplate: string | null;
}

/**
 * **The template one field actually renders from**: the offer's own where it has one, the platform's
 * otherwise (#774). The private note has no offer-own column by decision — a lot has nothing to say
 * in a seller-only note the platform's template does not already say — so it is the platform's or
 * nothing.
 *
 * It exists as one function because *which template applies* and *is there one to apply at all* are
 * the same question, and asking them apart is how they came to disagree: {@link regenerateOfferText}
 * preferred the offer's own while {@link getOfferDetail}'s `regeneratable` read the platform's alone,
 * so an offer carrying its own template on a platform with none showed ↻ **disabled** over wording it
 * would have rendered perfectly (#1146). A bulk lot is the case that meets it, since that is where an
 * offer-own template is normal — and the failure direction is the quiet one, a greyed-out control
 * nobody files a bug about.
 */
function effectiveTemplate(
  field: OfferTextField,
  own: OfferOwnTemplates | null,
  platform: Pick<PlatformTemplates, "titleTemplate" | "descriptionTemplate" | "privateNoteTemplate">
): string | null {
  switch (field) {
    case "name":
      return own?.nameTemplate ?? platform.titleTemplate;
    case "description":
      return own?.descriptionTemplate ?? platform.descriptionTemplate;
    case "privateNote":
      return platform.privateNoteTemplate;
  }
}

/** Whether ↻ Regenerate on this field would produce anything — the question the control is enabled
 * on, and the one the agent surface refuses on (#711). Blank counts as absent, because that is what
 * {@link generateListingTexts} does with it. */
function hasEffectiveTemplate(
  field: OfferTextField,
  own: OfferOwnTemplates | null,
  platform: Pick<PlatformTemplates, "titleTemplate" | "descriptionTemplate" | "privateNoteTemplate">
): boolean {
  return !!effectiveTemplate(field, own, platform)?.trim();
}

/**
 * Generate every listing text a platform has a template for (#209/#210, #266, #267) over one
 * composition, in a single copy load. The title renders over all the copies flat; the description and
 * private note render over the **set-grouped** scope, so their `{#set}` / `{#copy}` blocks enumerate
 * the real listing. A field whose template is blank stays null — the offer name then falls back to the
 * derived label and the longer texts stay empty. Token values resolve in the platform's listing
 * `language` where a translation exists (#293), falling back to the default text.
 *
 * `offerId` is the offer these texts belong to, for the tokens that describe the *offer* rather than
 * its copies (#415). Null while an offer is being created — its row does not exist yet — which makes
 * `{offerUrl}` render empty; {@link syncOfferContextTexts} renders it again once the id is real.
 *
 * `platformModule` (#406) decides whether `{listedAs}` (#619) can say anything: the variant a listing
 * stands under is a claim about the platform's own catalogue, so a marketplace listing by category
 * gets an empty token rather than a number read off a catalogue it is not in (#493's rule). The other
 * two unknown-variant additions are facts about the goods and are resolved for every platform.
 */
async function generateListingTexts(
  ownerId: string,
  collectionId: string,
  composition: readonly OfferComposition[],
  templates: PlatformTemplates,
  language: string | null,
  offerId: string | null,
  platformModule: string | null
): Promise<GeneratedListingTexts> {
  const configured = (t: string | null) => (t?.trim() ? t : null);
  const title = configured(templates.titleTemplate);
  const description = configured(templates.descriptionTemplate);
  const privateNote = configured(templates.privateNoteTemplate);
  const copyCount = composition.reduce((n, s) => n + s.itemIds.length, 0);
  if (copyCount === 0 || (!title && !description && !privateNote)) {
    return { name: null, description: null, privateNote: null };
  }
  const [context, listedAs] = await Promise.all([
    listingContext(collectionId, offerId, [description, privateNote]),
    listedAsByItem(collectionId, offerId, composition, platformModule, [description, privateNote]),
  ]);
  const sets = await templateSets(ownerId, collectionId, composition, language, listedAs);
  return {
    name: title ? renderOfferTitle(title, sets) : null,
    description: description ? renderListingTemplate(description, sets, context) || null : null,
    privateNote: privateNote ? renderListingTemplate(privateNote, sets, context) || null : null,
  };
}

/** An offer's title over its sets: every copy in it, whatever the packaging. One function for the
 * creation and for the *New offer* form's prefill (#1794), so the form cannot show a title the
 * created offer would not get. */
function renderOfferTitle(template: string, sets: readonly TemplateSet[]): string | null {
  return renderTitleTemplate(template, offerTitleCopies(sets)) || null;
}

/** Each copy's Estimated value in the base currency, 2-dp (#1829) — what the *New offer* form seeds
 * the price with, where it once took the catalogue value (#230). A copy that cannot be estimated
 * (unpriced, valued at a recorded figure, no longer held) is absent. Writes nothing. */
export async function previewCopyEstimates(
  ownerId: string,
  collectionId: string,
  itemIds: string[]
): Promise<Record<string, string>> {
  await assertCollectionOwner(ownerId, collectionId);
  const byCopy = await estimateCopiesByGroup(
    collectionId,
    itemIds.map((id) => ({ key: id, itemIds: [id] }))
  );
  const out: Record<string, string> = {};
  for (const [id, { copies }] of byCopy) {
    const estimate = estimateSets([copies]);
    if (estimate) out[id] = estimate.averageBase.toFixed(2);
  }
  return out;
}

/** The checklist slots each copy fills (#1869), for the *New offer* dialog's series order — the
 * photo planner's read (#1673), so a copy fills the slot its variant chain reaches. A copy on no
 * checklist is absent. Writes nothing. */
export async function previewCopyChecklistSlots(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  includeSpecialised: boolean
): Promise<Record<string, PlanChecklistSlot[]>> {
  await assertCollectionOwner(ownerId, collectionId);
  const items = await prisma.item.findMany({
    where: { collectionId, id: { in: itemIds } },
    select: { id: true, stampId: true },
  });
  const slots = await loadChecklistSlots(
    collectionId,
    items.map((item) => ({ itemId: item.id, stampId: item.stampId })),
    includeSpecialised
  );
  return Object.fromEntries(slots);
}

/** The title an offer created on `platformId` with `itemIds` would be generated, without writing
 * anything (#1794) — the *New offer* form's prefill. Null where the platform has no title template or
 * there are no copies, which is when a created offer has no title either. */
export async function previewNewOfferTitle(
  ownerId: string,
  collectionId: string,
  platformId: string,
  itemIds: string[]
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const { titleTemplate, titleLanguage } = await assertPlatform(collectionId, platformId);
  if (!titleTemplate?.trim() || itemIds.length === 0) return null;
  const sets = await templateSets(ownerId, collectionId, [{ title: null, itemIds }], titleLanguage);
  return renderOfferTitle(titleTemplate, sets);
}

/** The offer-level facts a listing text can resolve (#415) — today just the offer's own link, which
 * needs the collection's slug. Resolved only when a template actually asks for it, so the ordinary
 * generation every composition change triggers pays for no extra query. */
async function listingContext(
  collectionId: string,
  offerId: string | null,
  templates: readonly (string | null)[]
): Promise<ListingTemplateContext> {
  if (!offerId || !templates.some((t) => templateUsesOfferContext(t))) return {};
  // The short address (#416) needs both halves of its route: the collection's slug and the offer's
  // own number. Either missing — a collection deleted under us, an id that is not an offer — leaves
  // the token empty rather than producing an address that resolves to nothing.
  const [collection, offer] = await Promise.all([
    prisma.collection.findUnique({ where: { id: collectionId }, select: { slug: true } }),
    prisma.offer.findUnique({ where: { id: offerId }, select: { offerNo: true } }),
  ]);
  return {
    offerUrl: collection && offer ? offerScreenUrl(collection.slug, offer.offerNo) : null,
  };
}

/** Which catalogue entry each copy's listing stands under, for `{listedAs}` (#619) — keyed by copy
 * id, and holding only the copies that resolved to a variant at all.
 *
 * It is #616's own answer, read through the one function that derives it, so a description cannot
 * name a different variant than the form is filled with. Three things make it free for every render
 * that does not ask: a template naming no `{listedAs}` (the guard `{offerUrl}`'s slug lookup uses,
 * #415), a platform listing against no catalogue (#493), and an offer with no copies. Where it *is*
 * asked, the rollup costs one valuation pass over the whole composition — which is why the copies are
 * resolved in one call rather than one per set.
 *
 * The **title** is deliberately not offered the token's value: `{listedAs}` is not a title token, and
 * a title regenerating on every composition change must not pay for a valuation. It renders empty
 * there, `{offerUrl}`'s rule exactly. */
async function listedAsByItem(
  collectionId: string,
  offerId: string | null,
  composition: readonly OfferComposition[],
  platformModule: string | null,
  templates: readonly (string | null)[]
): Promise<Map<string, string>> {
  if (!usesPlatformCatalogue(platformModule) || !templates.some((t) => templateUsesListedAs(t))) {
    return new Map();
  }
  const itemIds = [...new Set(composition.flatMap((s) => [...s.itemIds]))];
  if (itemIds.length === 0) return new Map();
  const [items, labeller, chosen] = await Promise.all([
    prisma.item.findMany({
      where: { id: { in: itemIds }, collectionId },
      select: {
        id: true,
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
        asMainType: true,
        stamp: {
          select: { colnectId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } },
        },
        candidates: { select: { stampId: true } },
      },
    }),
    makeOfferLabeller(collectionId),
    // An offer being **created** has no row yet, so it can hold no choice — the texts render the
    // derivation, and the second pass that already exists for `{offerUrl}` (#415) is what would pick
    // one up. Nothing has to be re-decided here: a choice is recorded on an offer that exists, and
    // recording one re-runs this generation.
    offerId ? loadOfferListedVariants([offerId]) : new Map<string, string>(),
  ]);
  const resolved = await resolveListingCatalogItemIds(
    collectionId,
    items.map((item) => ({
      itemId: item.id,
      stampId: item.stampId,
      conditionId: item.conditionId,
      certificateStatusId: item.certificateStatusId,
      formatId: item.formatId,
      unknownVariant: isUnknownVariantCopy(item.stamp, item.asMainType),
      ownCatalogItemId: item.stamp.colnectId?.trim() || null,
      candidateStampIds: candidateIdsOf(item),
      listedAsStampId: offerId
        ? (chosen.get(listedVariantKey(offerId, item.stampId, item.conditionId)) ?? null)
        : null,
    })),
    labeller
  );
  // `sourceLabel` is non-null exactly where the listing was derived from a variant — an umbrella
  // matched by hand keeps its own entry and has no variant to name, and a tree that could not be
  // resolved (#617) has none either. Both leave the token empty, which the tidy passes already handle.
  return new Map(
    [...resolved].flatMap(([itemId, r]) => (r.sourceLabel ? ([[itemId, r.sourceLabel]] as const) : []))
  );
}

/** Whether a platform's listing templates hold anything that only exists once the offer's row does
 * (#415) — the one reason a freshly created offer has to render its texts a second time. */
function platformTemplatesUseOfferContext(templates: PlatformTemplates): boolean {
  return (
    templateUsesOfferContext(templates.descriptionTemplate) ||
    templateUsesOfferContext(templates.privateNoteTemplate)
  );
}

/** A composition normalised into the engine's `TemplateSet`s — one query for every copy involved,
 * preserving set order and each set's copy order (so a regenerated text is stable). `listedAs`
 * (#619) is folded onto the copies here because that is the last point a copy still has an id: the
 * engine's `TitleTemplateCopy` deliberately carries none. */
async function templateSets(
  ownerId: string,
  collectionId: string,
  composition: readonly OfferComposition[],
  language: string | null,
  listedAs: ReadonlyMap<string, string> = new Map()
): Promise<TemplateSet[]> {
  const itemIds = [...new Set(composition.flatMap((s) => [...s.itemIds]))];
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, language);
  return composition.map((s) => ({
    title: s.title,
    copies: s.itemIds.flatMap((id) => {
      const copy = byId.get(id);
      if (!copy) return [];
      const variant = listedAs.get(id);
      return [variant ? { ...copy, listedAs: variant } : copy];
    }),
  }));
}

/** An offer's present composition, in set order, for regenerating its texts over what it really
 * lists today. */
async function offerComposition(offerId: string): Promise<OfferComposition[]> {
  const sets = await prisma.offerSet.findMany({
    where: { offerId },
    select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } },
    orderBy: OFFER_SETS_ORDER_BY,
  });
  return sets.map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items) }));
}

/** The copies `itemIds` normalised for the title engine, in the caller's order (so a regenerated
 * title is stable) and resolved in `language`. Shared by generation and preview so the two can
 * never drift. */
async function titleCopies(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  language: string | null
) {
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, language);
  return itemIds.map((id) => byId.get(id)).filter((c) => c != null);
}

/** The same load, keyed by copy id — how the set-grouped generators (#266/#267) rebuild their
 * composition without depending on the flat result's ordering. Copies that no longer exist (or are
 * not in the collection) are simply absent. */
async function titleCopiesById(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  language: string | null
): Promise<Map<string, TitleTemplateCopy>> {
  if (itemIds.length === 0) return new Map();
  const [rows, mapCopy] = await Promise.all([
    prisma.item.findMany({ where: { id: { in: itemIds }, collectionId }, select: TITLE_COPY_SELECT }),
    makeTitleCopyMapper(ownerId, collectionId, language),
  ]);
  return new Map(rows.map((r: TitleCopyRow) => [r.id, mapCopy(r)]));
}

/** The title a set of `itemIds` would be given on this offer's platform, without writing anything
 * (#297/#298). Returns the title split into segments — the ones resolved from untranslated text are
 * flagged (#298) — the tokens that fell back, for the preview's summary line, and the entity fields
 * behind them, which the dialog offers to fill in place (#299).
 *
 * `language` overrides the platform's listing language, which is how the compose dialog previews a
 * title in another language (#297). Null `segments` means the platform has no template configured:
 * there is nothing to preview and the set keeps its derived label (#209). */
export async function previewOfferTitle(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<OfferTitlePreview | null> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  if (!titleTemplate?.trim() || itemIds.length === 0) return null;
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const copies = await titleCopies(ownerId, ref.collectionId, itemIds, effectiveLanguage);
  return {
    segments: renderTitleTemplateSegments(titleTemplate, copies),
    fallbackTokens: titleFallbackTokens(titleTemplate, copies),
    language: effectiveLanguage,
    gaps: titleFallbacks(titleTemplate, copies),
  };
}

/** What {@link previewOfferTitle} hands the compose dialog: the flagged title (#298) plus the gaps
 * it can fill in place (#299). */
export interface OfferTitlePreview {
  segments: TitleSegment[];
  fallbackTokens: string[];
  /** The language the preview resolved in — null for the collection's default, where nothing can
   * fall back and `gaps` is therefore always empty. */
  language: string | null;
  gaps: TitleFallback[];
}

/** The entity translations missing behind an offer's **already generated** texts (#299): every gap
 * the platform's title, description and private-note templates surface over the offer's present
 * composition, in the platform's own listing language.
 *
 * That language rather than a per-regeneration override (#297): what the offer is listed in is the
 * platform's language, and a one-off regeneration in another language is exactly that — one-off.
 * Empty for a platform with no templates, an empty offer, or a collection listing only in its own
 * default language. */
export async function offerTranslationGaps(
  ownerId: string,
  offerId: string
): Promise<{ language: string | null; gaps: TitleFallback[] }> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const templates = await assertPlatform(ref.collectionId, ref.platformId);
  const language = templates.titleLanguage;
  const composition = await offerComposition(offerId);
  if (!language || composition.length === 0) return { language, gaps: [] };
  const sets = await templateSets(ownerId, ref.collectionId, composition, language);
  const copies = sets.flatMap((s) => [...s.copies]);
  const gaps: TitleFallback[] = [
    ...(templates.titleTemplate?.trim() ? titleFallbacks(templates.titleTemplate, copies) : []),
    ...listingFallbacks(templates.descriptionTemplate, sets),
    ...listingFallbacks(templates.privateNoteTemplate, sets),
  ];
  // The three templates overlap heavily — a description usually repeats the title's tokens — so the
  // union is deduplicated on the entity row, exactly as each template's own list is.
  return { language, gaps: uniqueGaps(gaps) };
}

/** Gaps once each, on the entity row a translation would be written on, in first-seen order. */
function uniqueGaps(gaps: readonly TitleFallback[]): TitleFallback[] {
  const seen = new Set<string>();
  return gaps.filter((g) => {
    const key = titleFallbackKey(g);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The titles of `offerIds` as their title template renders them in `language` (#2603), without writing
 * anything — what a proposal shows its buyer in the buyer's language while each lot keeps its own
 * stored title. Only a title that **follows** its template is rendered: one written by hand
 * (`nameEdited`) is the collector's words and is returned as written, and so is one never generated
 * (null) or one whose template ({@link effectiveTemplate} — the offer's own, else its platform's) is
 * gone — and so is one whose platform already lists in `language`, the words it holds being the
 * template's in that language. `language` null is the collection's own default language. One copy
 * read for all of them. Keyed by offer id; an offer not in the collection is absent.
 */
export async function offerTitlesInLanguage(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  language: string | null
): Promise<Map<string, string | null>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, string | null>();
  if (offerIds.length === 0) return out;
  const { defaultLanguage } = await prisma.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { defaultLanguage: true },
  });
  const home = normalizeLanguage(defaultLanguage);
  const target = normalizeLanguage(language) ?? home;
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      platformId: true,
      name: true,
      nameEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
      sets: { select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } }, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const platforms = new Map<string, PlatformTemplates>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }
  const rendered = offers.flatMap((offer) => {
    const listedIn = normalizeLanguage(platforms.get(offer.platformId)!.titleLanguage) ?? home;
    if (offer.nameEdited || offer.name === null || listedIn === target) {
      out.set(offer.id, offer.name);
      return [];
    }
    const template = effectiveTemplate("name", offer, platforms.get(offer.platformId)!);
    if (!template?.trim()) {
      out.set(offer.id, offer.name);
      return [];
    }
    const composition = offer.sets.map((set) => ({ title: set.title, itemIds: orderedItemIds(set.items) }));
    return [{ offer, template, composition }];
  });
  if (rendered.length === 0) return out;
  const itemIds = [...new Set(rendered.flatMap((r) => r.composition.flatMap((set) => set.itemIds)))];
  const byId = await titleCopiesById(ownerId, collectionId, itemIds, target === home ? null : target);
  for (const { offer, template, composition } of rendered) {
    const sets: TemplateSet[] = composition.map((set) => ({
      title: set.title,
      copies: set.itemIds.flatMap((id) => {
        const copy = byId.get(id);
        return copy ? [copy] : [];
      }),
    }));
    // An offer whose copies render to nothing keeps its words rather than losing its title.
    out.set(offer.id, renderOfferTitle(template, sets) ?? offer.name);
  }
  return out;
}

/** The two of an offer's texts a buyer reads, and so the two a Facebook post prints (#1889). */
export type OfferPrintedText = "name" | "description";

/**
 * The entity translations missing behind **the words an offer's title and description hold now**
 * (#1889) — what a Facebook post prints of each lot. {@link offerTranslationGaps} reports every gap
 * behind the platform's templates; here a field counts only while it **follows** its template: one
 * written by hand (`*Edited`) holds the collector's words and none of the template's names, and an
 * empty one holds nothing. Each is read off the template it is regenerated from — the offer's own,
 * else the platform's ({@link effectiveTemplate}) — in the platform's listing language, so it names
 * exactly what {@link syncGeneratedTexts} would rewrite once the translation is entered.
 *
 * `wanted` says which fields each offer is asked about; the answer is keyed the same way, an offer
 * listing in the collection's default language reporting no gaps. One copy read per language.
 */
export async function offersPrintedTextGaps(
  ownerId: string,
  collectionId: string,
  wanted: ReadonlyMap<string, readonly OfferPrintedText[]>
): Promise<Map<string, { language: string | null; gaps: TitleFallback[] }>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, { language: string | null; gaps: TitleFallback[] }>();
  if (wanted.size === 0) return out;
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...wanted.keys()] }, collectionId },
    select: {
      id: true,
      platformId: true,
      name: true,
      nameEdited: true,
      description: true,
      descriptionEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
      sets: { select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } }, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const platforms = new Map<string, PlatformTemplates>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }

  // Which template each asked-about field follows, and over which composition — before any copy is read.
  const asked = offers.map((offer) => {
    const platform = platforms.get(offer.platformId)!;
    const follows = (field: OfferPrintedText) =>
      field === "name"
        ? !offer.nameEdited && offer.name !== null
        : !offer.descriptionEdited && offer.description !== null;
    const templates = (wanted.get(offer.id) ?? [])
      .filter(follows)
      .map((field) => ({ field, template: effectiveTemplate(field, offer, platform) }))
      .filter((t): t is { field: OfferPrintedText; template: string } => !!t.template?.trim());
    const composition = offer.sets.map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items) }));
    return { offerId: offer.id, language: platform.titleLanguage, templates, composition };
  });

  const byLanguage = new Map<string, Set<string>>();
  for (const a of asked) {
    if (!a.language || a.templates.length === 0) continue;
    const ids = byLanguage.get(a.language) ?? new Set<string>();
    for (const s of a.composition) for (const id of s.itemIds) ids.add(id);
    byLanguage.set(a.language, ids);
  }
  const copies = new Map<string, Map<string, TitleTemplateCopy>>();
  for (const [language, ids] of byLanguage) {
    copies.set(language, await titleCopiesById(ownerId, collectionId, [...ids], language));
  }

  for (const a of asked) {
    const byId = a.language ? copies.get(a.language) : undefined;
    if (!a.language || !byId) {
      out.set(a.offerId, { language: a.language, gaps: [] });
      continue;
    }
    // `templateSets`' shape, over the copies already read.
    const sets: TemplateSet[] = a.composition.map((s) => ({
      title: s.title,
      copies: s.itemIds.flatMap((id) => {
        const copy = byId.get(id);
        return copy ? [copy] : [];
      }),
    }));
    const gaps = a.templates.flatMap(({ field, template }) =>
      field === "name" ? titleFallbacks(template, offerTitleCopies(sets)) : listingFallbacks(template, sets)
    );
    out.set(a.offerId, { language: a.language, gaps: uniqueGaps(gaps) });
  }
  return out;
}

/** Where an offer's title and description stand against their templates (#1983). */
export interface OfferTextStatus {
  /** The title or the description was written by hand (`*Edited`), so only an explicit regenerate
   *  replaces it. */
  handWritten: boolean;
  /** A text still following its template reads otherwise than the template renders now — a template
   *  changed since, or a translation entered where nothing re-rendered it. A hand-written text is
   *  never out of date: it was never the template's. */
  outOfDate: boolean;
}

/**
 * The title and description of each offer measured against what their templates would render now,
 * writing nothing (#1983) — what a Facebook post's screen marks its lots by before *Regenerate lot
 * texts*. A field counts as out of date exactly when {@link syncGeneratedTexts} would rewrite it:
 * it follows its template (not `*Edited`), there is a template ({@link effectiveTemplate}), the render
 * is not empty, and it differs from what is stored. Terminal offers are never out of date, since
 * nothing rewrites them on its own.
 */
export async function offersTextStatus(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, OfferTextStatus>> {
  await assertCollectionOwner(ownerId, collectionId);
  const out = new Map<string, OfferTextStatus>();
  if (offerIds.length === 0) return out;
  const offers = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      platformId: true,
      state: true,
      name: true,
      nameEdited: true,
      description: true,
      descriptionEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
    },
  });
  const platforms = new Map<string, Awaited<ReturnType<typeof assertPlatform>>>();
  for (const platformId of new Set(offers.map((o) => o.platformId))) {
    platforms.set(platformId, await assertPlatform(collectionId, platformId));
  }
  for (const offer of offers) {
    const handWritten = offer.nameEdited || offer.descriptionEdited;
    const platform = platforms.get(offer.platformId)!;
    const titleTemplate = offer.nameEdited ? null : effectiveTemplate("name", offer, platform);
    const descriptionTemplate = offer.descriptionEdited ? null : effectiveTemplate("description", offer, platform);
    if ((isOfferState(offer.state) && isTerminalState(offer.state)) || (!titleTemplate?.trim() && !descriptionTemplate?.trim())) {
      out.set(offer.id, { handWritten, outOfDate: false });
      continue;
    }
    const texts = await generateListingTexts(
      ownerId,
      collectionId,
      await offerComposition(offer.id),
      { titleTemplate, descriptionTemplate, privateNoteTemplate: null, titleLanguage: platform.titleLanguage },
      platform.titleLanguage,
      offer.id,
      platform.platformModule
    );
    const differs = (rendered: string | null, stored: string | null) => rendered !== null && rendered !== stored;
    out.set(offer.id, {
      handWritten,
      outOfDate: differs(texts.name, offer.name) || differs(texts.description, offer.description),
    });
  }
  return out;
}

// ── "Needs action" derivation (ADR-0013 §4) ──────────────────────────────────

/** One flagged offer: how many of its copies are dead, and the platform it is listed on (so the
 *  filter facets can group without a second pass).
 *
 *  `deadCount` is the figure the list's badge has always shown — copies, counted once each,
 *  whatever killed them. The two beside it count the *reasons* (#367): a copy that is both sold
 *  elsewhere and held by a live auction is one dead copy and two problems, so they may sum to more
 *  than `deadCount` and deliberately are not derived from it. The notification centre needs them
 *  apart because the two ask for different things — a sold copy has to come out of the listing,
 *  a copy under the hammer has to wait for the auction to end (ADR-0013 §4, #167/#215). */
interface NeedsActionRow {
  offerId: string;
  platformId: string;
  /** Live (`active`, `pending`) or still being prepared (`preparing`, `ready`, #1876) — the bell grades
   * the two apart, a prepared offer having nothing on a platform to sell twice. */
  state: OfferState;
  deadCount: number;
  /** Copies already sold through another set (#167). */
  soldCount: number;
  /** Copies another active offer currently has in active bidding (#215). */
  biddingCount: number;
  /** Copies another active offer has already **sold on a connected platform** (#499), the sale not
   * being recorded here yet — so `sale_line_item` says nothing about them and the two sources above
   * cannot see it. */
  platformSaleCount: number;
}

/**
 * Per active offer, the number of copies held in a set that has already sold elsewhere — a set
 * whose copy is on a `sale_line_item` but **not** through that set's own sale line — or that is
 * held by *another* active offer currently in active bidding (#215). Such an offer is stale on its
 * platform: the collector removes the dead set (decrement) or withdraws. A set that sold through
 * its own line is not counted (it is the sale, not a collision), and fully-sold offers are already
 * `sold` (#166), so only live offers are considered — `active`, and `pending` beside it (#1778), whose
 * post the administrator may approve with the dead copy still in it.
 *
 * An offer still being **prepared** (`preparing`, `ready`) is asked the sale half alone (#1876): it is
 * about to be posted with a copy that has gone, which is worth flagging, but nothing of it is up yet
 * — so a bid or an unrecorded platform sale elsewhere is not a collision with it, exactly as the trade
 * reservation does not reach it (#639).
 *
 * **One SQL query, evaluated in the database** — the previous in-memory derivation had to load
 * every active offer with its sets and copy ids on each call, which is tens of thousands of rows
 * at the collection sizes this is built for. Only flagged offers come back, so the result is small
 * whatever the collection's size. `offerIds` narrows the *reported* offers (a list page asking for
 * its own rows) without narrowing what they are compared against: the collision sources are always
 * the whole collection, or a bid on page 3 would not flag the twin on page 1.
 *
 * Every collision source is reached through a plain join, deliberately: sales **accumulate without
 * bound** (in time there are more sold copies than live ones), so `sale_line_item` must stay a
 * table the planner can either scan or probe by its UNIQUE `itemId` index, whichever its statistics
 * favour — pinning it into a materialized CTE would force a full scan that grows forever. Only the
 * bidding source is materialized: it is bounded by the handful of live auctions, and pre-grouping
 * it per copy turns what was a per-row correlated subplan (~180 ms at 15k offers) into one hash
 * join. `sale_line_item.itemId` is UNIQUE (ADR-0012), so the sale join cannot multiply a copy's row
 * and `COUNT(*)` counts each dead copy exactly once even when it is both sold and bid on.
 *
 * `offerCount > 1` is the mutual case: two live auctions on the same copy flag **both** offers, not
 * an arbitrary one of them.
 */
async function needsActionRows(
  collectionId: string,
  offerIds?: string[],
  /** The offers with an unrecorded platform sale (#499), where the caller has already resolved them
   * — one request must not ask that comparison for twice. */
  platformSoldIds?: string[]
): Promise<NeedsActionRow[]> {
  if (offerIds && offerIds.length === 0) return [];
  const scope = offerIds
    ? Prisma.sql`AND o."id" IN (${Prisma.join(offerIds)})`
    : Prisma.empty;

  // Which offers have sold on a platform without the sale being recorded (#499) is decided in one
  // place — `unrecordedPlatformSales`, which compares an order against the sale claiming it — and
  // handed to the query as ids. Restating that comparison in SQL would be a second definition of
  // "recorded", which is the one thing this and the Allegro worklist must never have.
  const platformSold =
    platformSoldIds ?? [...(await unrecordedPlatformSales(collectionId)).keys()];
  const platformSoldItems = platformSold.length
    ? Prisma.sql`
      SELECT li4."itemId",
             MIN(o4."id") AS "offerId",
             COUNT(DISTINCT o4."id") AS "offerCount"
      FROM "offer" o4
      JOIN "offer_set" s4 ON s4."offerId" = o4."id"
      JOIN "offer_set_item" li4 ON li4."offerSetId" = s4."id"
      WHERE o4."id" IN (${Prisma.join(platformSold)})
        AND o4."state" = 'active'
      GROUP BY li4."itemId"`
    : // No outstanding sale anywhere: an empty relation of the right shape, so the query below needs
      // no second spelling.
      Prisma.sql`SELECT NULL::text AS "itemId", NULL::text AS "offerId", 0::bigint AS "offerCount" WHERE FALSE`;

  return prisma.$queryRaw<NeedsActionRow[]>`
    WITH platform_sold_items AS MATERIALIZED (${platformSoldItems}),
    bidding_items AS MATERIALIZED (
      SELECT li2."itemId",
             MIN(o2."id") AS "offerId",
             COUNT(DISTINCT o2."id") AS "offerCount"
      FROM "offer" o2
      JOIN "offer_set" s2 ON s2."offerId" = o2."id"
      JOIN "offer_set_item" li2 ON li2."offerSetId" = s2."id"
      WHERE o2."collectionId" = ${collectionId}
        AND o2."state" = 'active'
        AND o2."inActiveBidding" = TRUE
      GROUP BY li2."itemId"
    )
    SELECT o."id" AS "offerId", o."platformId" AS "platformId", o."state" AS "state",
           COUNT(*)::int AS "deadCount",
           COUNT(*) FILTER (
             WHERE sl."id" IS NOT NULL AND sl."offerSetId" IS DISTINCT FROM s."id"
           )::int AS "soldCount",
           COUNT(*) FILTER (
             WHERE o."state" IN ('active', 'pending')
               AND b."itemId" IS NOT NULL AND (b."offerCount" > 1 OR b."offerId" <> o."id")
           )::int AS "biddingCount",
           COUNT(*) FILTER (
             WHERE o."state" IN ('active', 'pending')
               AND p."itemId" IS NOT NULL AND (p."offerCount" > 1 OR p."offerId" <> o."id")
           )::int AS "platformSaleCount"
    FROM "offer" o
    JOIN "offer_set" s ON s."offerId" = o."id"
    JOIN "offer_set_item" li ON li."offerSetId" = s."id"
    LEFT JOIN "sale_line_item" sli ON sli."itemId" = li."itemId"
    LEFT JOIN "sale_line" sl ON sl."id" = sli."saleLineId"
    LEFT JOIN bidding_items b ON b."itemId" = li."itemId"
    LEFT JOIN platform_sold_items p ON p."itemId" = li."itemId"
    WHERE o."collectionId" = ${collectionId}
      AND o."state" IN ('active', 'pending', 'preparing', 'ready')
      ${scope}
      AND (
        (sl."id" IS NOT NULL AND sl."offerSetId" IS DISTINCT FROM s."id")
        OR (
          o."state" IN ('active', 'pending')
          AND (
            (b."itemId" IS NOT NULL AND (b."offerCount" > 1 OR b."offerId" <> o."id"))
            OR (p."itemId" IS NOT NULL AND (p."offerCount" > 1 OR p."offerId" <> o."id"))
          )
        )
      )
    GROUP BY o."id", o."platformId", o."state"
  `;
}

/** The flagged offers as the list rows want them: offer id → dead-copy count. */
async function needsActionCounts(
  collectionId: string,
  offerIds?: string[],
  platformSoldIds?: string[]
): Promise<Map<string, number>> {
  const rows = await needsActionRows(collectionId, offerIds, platformSoldIds);
  return new Map(rows.map((r) => [r.offerId, r.deadCount]));
}

/** Which of the collisions flagged an offer (#367) — see {@link NeedsActionRow}. A copy sold elsewhere
 * is two reasons, told apart by the offer's state (#1876): a live listing selling it, and an offer
 * still being prepared that holds it. */
export type OfferActionReason =
  | "sold-elsewhere"
  | "prepared-sold-elsewhere"
  | "bidding-conflict"
  | "platform-sale-conflict";

/** One flagged offer as the notification centre lists it: what to call it, where it is listed, and
 * how many of its copies this reason accounts for. */
export interface OfferNeedingAction {
  offerId: string;
  /** The stored listing title (#209), or the derived label while it has none — `offerDisplayLabel`,
   * the same fallback every offer surface that prints **one** string for an offer makes.
   *
   * That sentence was false when it was first written here: four surfaces spelled this expression
   * out by hand and three more named an offer by its contents alone. #1024 made it true — the rule
   * is spelled once, in `offer-set-rules.ts`, and the surfaces that name an offer differently say
   * there why. A surface with room for two lines hands `name` and `label` over separately instead
   * and composes them itself (#1023); that is not this fallback being skipped. */
  label: string;
  platformName: string;
  /** Copies affected **by this reason**, not the row's whole dead count. */
  count: number;
}

/** The flagged offers per reason: the full count, and the worst few of them. */
export type OffersNeedingAction = Record<
  OfferActionReason,
  { total: number; offers: OfferNeedingAction[] }
>;

/**
 * The needs-action flag split into the two things it actually reports (#367), for the notification
 * centre.
 *
 * One pass over {@link needsActionRows} feeds both buckets, and the offers named by either are
 * fetched and labelled together: the derived label needs the collection's area tree (#379), and
 * reading it twice for what is one panel would be two reads for one screen.
 *
 * Ordered **worst first** — most affected copies, then offer id so a tie cannot reorder between two
 * refreshes — because the panel shows the head of the list and the head should be the one to deal
 * with first.
 */
export async function offersNeedingAction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<OffersNeedingAction> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await needsActionRows(collectionId);

  function bucket(countOf: (row: NeedsActionRow) => number) {
    const flagged = rows
      .filter((r) => countOf(r) > 0)
      .sort((a, b) => countOf(b) - countOf(a) || a.offerId.localeCompare(b.offerId));
    return { total: flagged.length, head: flagged.slice(0, limit), countOf };
  }

  // Split by state (#1876): a live listing is selling the copy, a prepared offer is only about to.
  const sold = bucket((r) => (isLiveState(r.state) ? r.soldCount : 0));
  const preparedSold = bucket((r) => (isPreparedState(r.state) ? r.soldCount : 0));
  const bidding = bucket((r) => r.biddingCount);
  const platformSale = bucket((r) => r.platformSaleCount);

  const ids = [
    ...new Set(
      [...sold.head, ...preparedSold.head, ...bidding.head, ...platformSale.head].map(
        (r) => r.offerId
      )
    ),
  ];
  const offers = ids.length
    ? await prisma.offer.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          platform: { select: { name: true } },
          sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
        },
      })
    : [];
  // Only where something is actually unnamed: since #365/#380 a listing is titled on its first
  // composition change, so the tree read is usually not needed at all.
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(
    offers.map((o) => [
      o.id,
      { label: offerDisplayLabel(o.name, o.sets, labeller), platformName: o.platform.name },
    ])
  );

  function resolve(b: ReturnType<typeof bucket>) {
    return {
      total: b.total,
      offers: b.head.flatMap((row) => {
        const offer = byId.get(row.offerId);
        return offer
          ? [{ offerId: row.offerId, ...offer, count: b.countOf(row) }]
          : [];
      }),
    };
  }

  return {
    "sold-elsewhere": resolve(sold),
    "prepared-sold-elsewhere": resolve(preparedSold),
    "bidding-conflict": resolve(bidding),
    "platform-sale-conflict": resolve(platformSale),
  };
}

/**
 * The `where` for an offer whose live listing no longer matches this record (#542).
 *
 * **Both** halves, always: the flag is set *and* the offer is still up. Written once and read by the
 * filter, the id resolution and the notification centre, so no surface can decide for itself whether
 * a withdrawn listing still counts (it does not — what a closed listing said is history).
 */
const LISTING_DRIFT_WHERE: Prisma.OfferWhereInput = {
  listingContentChangedAt: { not: null },
  state: { in: [...LISTED_OFFER_STATES] },
};

/**
 * The `where` for an offer **sold here whose listing is still up on its own platform** (#2343): its
 * last set went into a sale on another platform. Both halves, as above — the stamp and `sold` — so an
 * offer taken back out of `sold` stops counting without anything clearing it.
 */
export const LISTING_TO_CLOSE_WHERE: Prisma.OfferWhereInput = {
  listingToCloseAt: { not: null },
  state: "sold",
};

/** One live listing that no longer matches its offer (#542), as the notification centre lists it. */
export interface ChangedListingOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it started diverging — the first change since the listing was last in step. */
  changedAt: Date;
  /** `pending`, `active` or `paused`, so the row can say a paused or pending listing is not in front
   * of buyers right now. */
  state: OfferState;
}

/**
 * Live listings changed since they were posted (#542), oldest divergence first.
 *
 * Oldest first, unlike the notice groups beside it: this is not news, it is a backlog, and the one
 * that has been wrong longest is the one that has been costing the longest. It never expires of its
 * own accord either — nothing in the app can observe a marketplace being corrected — so it leaves
 * only when the update is pushed, the offer is republished, or the collector says it is in step.
 */
export async function offersWithChangedListing(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ChangedListingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_DRIFT_WHERE };
  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        state: true,
        listingContentChangedAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      changedAt: row.listingContentChangedAt!,
      state: (isOfferState(row.state) ? row.state : "active") as OfferState,
    })),
  };
}

/** One sold offer whose listing is still up on its own platform (#2343), as the notification centre
 * lists it. */
export interface ListingToCloseOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it sold through the sale on another platform. */
  soldAt: Date;
}

/**
 * Sold offers whose listing is still up on their own platform (#2343), oldest first — a backlog, as
 * the changed listings above are, which nothing in the app can see being put right: it leaves only
 * when the collector says the listing is closed.
 */
export async function offersWithListingToClose(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ListingToCloseOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_TO_CLOSE_WHERE };
  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        listingToCloseAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      soldAt: row.listingToCloseAt!,
    })),
  };
}

/** The flagged offers as the overlays want them: one row per offer, with the platform the facet
 * counts group by. Deliberately the same shape `needsActionRows` hands back for its own flagged set,
 * since #542 folded the two into one selection. A sold offer whose listing is still up on its own
 * platform (#2343) is the same kind of work — a listing on a marketplace that only the collector can
 * put right — so *Needs action* selects it here too. */
async function listingDriftRows(
  collectionId: string,
  /** The search's own resolved ids, where one is active (#465) — narrowing the *reported* offers,
   * exactly as `needsActionRows` takes it. An empty list is an empty answer, not an open one. */
  offerIds?: string[]
): Promise<{ offerId: string; platformId: string }[]> {
  if (offerIds && offerIds.length === 0) return [];
  const rows = await prisma.offer.findMany({
    where: {
      collectionId,
      OR: [LISTING_DRIFT_WHERE, LISTING_TO_CLOSE_WHERE],
      ...(offerIds ? { id: { in: offerIds } } : {}),
    },
    select: { id: true, platformId: true },
  });
  return rows.map((r) => ({ offerId: r.id, platformId: r.platformId }));
}

/** One auction a connected platform reported on (#481), as the notification centre lists it. */
export interface OfferWithObservedBid {
  offerId: string;
  label: string;
  platformName: string;
  /** How many have bid, as the sync last read it. */
  bidderCount: number;
  /** The standing bid and its currency — the figure the sync wrote. */
  price: string;
  currency: string;
  /** When that figure was last confirmed against the platform. Null where the bid itself could not
   * be written (a listing quoted in another currency), the count having been the only observation. */
  checkedAt: Date | null;
}

/**
 * The two things the notification centre asks about an auction the app flagged itself (#481).
 *
 * - `notice` — **the app just did this**, and the collector has not seen it yet. An event, not a
 *   state: a hundred running auctions with bids on them are a hundred things already known, and a
 *   panel that listed them all until they closed would say nothing at all. The row leaves when the
 *   notice is acknowledged (opening the offer is that), or when the offer stops being live.
 * - `withdrawn` — the flag stands on an auction the platform now reports **no bidders** on, a bid
 *   having been cancelled. This one does not expire, because it is the one case where the flag is
 *   genuinely waiting on a decision: stock is being held out of every other listing for a bid that
 *   no longer exists, and only the collector can clear it (#215).
 *
 * The two never overlap: a fresh notice is raised with a bidder on the listing.
 *
 * Live offers only. A sold or withdrawn listing is not something to be told about again, and the
 * flag on it has already done its work.
 */
export type BiddingNoticeKind = "notice" | "withdrawn";

export async function offersWithObservedBidding(
  ownerId: string,
  collectionId: string,
  kind: BiddingNoticeKind,
  limit: number
): Promise<{ total: number; offers: OfferWithObservedBid[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where = {
    collectionId,
    state: "active",
    inActiveBidding: true,
    ...(kind === "notice"
      ? { biddingNoticeAt: { not: null } }
      : // Only ever a *sync-observed* zero: `bidderCount` is null on everything no sync has read,
        // so an offer flagged by hand on a platform with no connection is never claimed to have
        // lost a bid it was never known to have.
        { bidderCount: 0 }),
  } as const;

  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      // Newest first — the notice raised last, or the withdrawal seen last.
      orderBy: [
        kind === "notice" ? { biddingNoticeAt: "desc" } : { priceCheckedAt: "desc" },
        { offerNo: "desc" },
      ],
      take: limit,
      select: {
        id: true,
        name: true,
        price: true,
        currency: true,
        bidderCount: true,
        priceCheckedAt: true,
        biddingNoticeAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      bidderCount: row.bidderCount ?? 0,
      price: row.price.toFixed(2),
      currency: row.currency,
      // The date the row is *about*: when the app raised the notice, or when it last confirmed the
      // bidding on an auction whose bid has gone.
      checkedAt: kind === "notice" ? (row.biddingNoticeAt ?? row.priceCheckedAt) : row.priceCheckedAt,
    })),
  };
}

/** A listing that has **sold on a connected platform** with no sale recorded here yet (#499). */
export interface UnrecordedPlatformSale {
  /** The marketplace's own order number — what the worklist is keyed on, and what a sale recorded
   * from it carries as its `externalRef`. */
  orderId: string;
  /** What the platform says about the money: `paid`, or `unpaid` while the buyer has not settled.
   * Never `cancelled` — a withdrawn order is not a sale waiting to be recorded. */
  paymentStatus: Exclude<AllegroPaymentStatus, "cancelled">;
  boughtAt: Date;
}

/**
 * Which offers have sold on Allegro without the sale having been recorded here (#499).
 *
 * The observation is the sync's (#467) and the definition of *recorded* is the worklist's — shared
 * through `claimCovers`, so this flag and that screen can never disagree about what is outstanding.
 * What is added here is only where it is **shown**: the offer list is the screen the collector works
 * from, and until now a listing that had sold went on reading *Active* there with its copies still
 * in every other listing they are in.
 *
 * Deliberately scoped to **live** offers. Orders accumulate without bound — in time there are more
 * of them than there are listings — while what can still be flagged is bounded by what is up for
 * sale, so the read is bounded by the smaller of the two. A `sold` offer is the sale recorded, which
 * is the thing this is waiting for; a withdrawn one is a decision already taken.
 *
 * Where an offer has more than one outstanding order against it — a quantity listing bought by two
 * people — the **earliest** is reported: it is the one that has been waiting longest, and the row
 * has space for one.
 *
 * `offerIds` narrows the read to a known set — what an offer's **own screen** asks for (#505),
 * where the answer is about one listing and the collection-wide scan is the whole cost of it.
 */
export async function unrecordedPlatformSales(
  collectionId: string,
  offerIds?: string[]
): Promise<Map<string, UnrecordedPlatformSale>> {
  if (offerIds?.length === 0) return new Map();
  const lines = await prisma.allegroOrderLine.findMany({
    where: {
      collectionId,
      offerId: offerIds ? { in: offerIds } : { not: null },
      offer: { state: { in: [...OPEN_OFFER_STATES] } },
      allegroOrder: {
        // A cancelled order is not a sale (`lineAwaitsSale`), and one a merged order has taken over
        // (#495) is asked for on the order that absorbed it, never twice.
        paymentStatus: { not: "cancelled" },
        supersededByOrderId: null,
      },
    },
    orderBy: { boughtAt: "asc" },
    select: {
      offerId: true,
      allegroOrder: { select: { orderId: true, paymentStatus: true, boughtAt: true } },
    },
  });
  if (lines.length === 0) return new Map();

  const claims = await prisma.sale.findMany({
    where: { collectionId, externalRef: { in: [...new Set(lines.map((l) => l.allegroOrder.orderId))] } },
    select: {
      externalRef: true,
      status: true,
      lines: { select: { offerId: true } },
      cancelledLines: { select: { offerId: true } },
    },
  });
  // A cancelled sale (#2500) accounts for what it had sold: its order is no unrecorded sale.
  const claimByOrder = new Map(
    claims.flatMap((sale) =>
      sale.externalRef ? [[sale.externalRef, claimedSaleLines(sale).map((line) => line.offerId)] as const] : []
    )
  );

  const out = new Map<string, UnrecordedPlatformSale>();
  for (const line of lines) {
    const { orderId, paymentStatus, boughtAt } = line.allegroOrder;
    if (claimCovers(claimByOrder.get(orderId) ?? null, line.offerId)) continue;
    // Earliest first from the query, so the first one seen for an offer is the one to report.
    if (!line.offerId || out.has(line.offerId)) continue;
    out.set(line.offerId, {
      orderId,
      paymentStatus: paymentStatus === "paid" ? "paid" : "unpaid",
      boughtAt,
    });
  }
  return out;
}

/** One listing sold on a connected platform, as the notification centre lists it (#499). */
export interface PlatformSaleOffer {
  offerId: string;
  label: string;
  platformName: string;
  orderId: string;
  paymentStatus: Exclude<AllegroPaymentStatus, "cancelled">;
  boughtAt: Date;
}

/**
 * Listings sold on a connected platform with no sale recorded here (#499), for the bell.
 *
 * The same set the offer list's own chip shows — {@link unrecordedPlatformSales} — read
 * **longest-waiting first**: an order from last week with the copies still listed elsewhere is worse
 * than one from this morning, and nothing else will bring it up again on its own.
 */
export async function offersWithPlatformSale(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: PlatformSaleOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const sales = [...(await unrecordedPlatformSales(collectionId)).entries()].sort(
    ([, a], [, b]) => a.boughtAt.getTime() - b.boughtAt.getTime()
  );
  if (sales.length === 0) return { total: 0, offers: [] };

  const head = sales.slice(0, limit);
  const rows = await prisma.offer.findMany({
    where: { id: { in: head.map(([offerId]) => offerId) } },
    select: {
      id: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    total: sales.length,
    offers: head.flatMap(([offerId, sale]) => {
      const row = byId.get(offerId);
      return row
        ? [
            {
              offerId,
              label: offerDisplayLabel(row.name, row.sets, labeller),
              platformName: row.platform.name,
              ...sale,
            },
          ]
        : [];
    }),
  };
}

/** One auction that ended with a bid on it and is still waiting to be resolved (#490). */
export interface EndedAuctionOffer {
  offerId: string;
  /** The offer's own number (#416) — the Dashboard prints it beside the title (#1811). */
  offerNo: number;
  label: string;
  platformName: string;
  /** The standing bid the listing closed at, and its currency. */
  price: string;
  currency: string;
  /** When it closed — what the row is *about*, and what the panel ages ("2 days ago"). */
  endsAt: Date;
}

/**
 * Auctions the notification centre reports as needing resolution (#490).
 *
 * The same set the offer list's own chip shows — {@link endedAuctionWhere}, so "see all" lands on
 * exactly the rows counted here — read **longest closed first**: an auction that ended a week ago
 * with a buyer waiting is worse than one that ended an hour ago, and nothing else on this screen
 * will bring it up again.
 */
export async function offersWithEndedAuction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: EndedAuctionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = {
    collectionId,
    AND: endedAuctionWhere(new Date()),
  };

  const [total, rows] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.findMany({
      where,
      orderBy: [{ endsAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        offerNo: true,
        name: true,
        price: true,
        currency: true,
        endsAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      offerNo: row.offerNo,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      price: row.price.toFixed(2),
      currency: row.currency,
      // Non-null by the `where` — an auction with no closing time is never in this set.
      endsAt: row.endsAt!,
    })),
  };
}

/** One offer waiting on the collector, as the Dashboard's *Offers to handle* lists it (#1811). */
export interface WaitingOffer {
  offerId: string;
  offerNo: number;
  label: string;
  platformName: string;
  /** The instant the row is aged from — see {@link WaitingOfferAge} — or null where none is known. */
  since: Date | null;
}

/**
 * What a waiting offer is aged by, and read oldest first by (#1811):
 *
 * - `state` — when it entered the state it is in (`stateChangedAt`): a Ready offer waiting to be
 *   published, a Pending one waiting for its administrator;
 * - `posted` — when it was last put up ({@link lastPostedOn}): a quick buy due for a refresh, whose
 *   state has not changed since it first went live however often it was reposted.
 */
export type WaitingOfferAge = "state" | "posted";

/**
 * The offers a filter of the offers list selects, **oldest first** — the Dashboard's read (#1811).
 *
 * The set is the list's own: the same overlays resolved the same way and handed to the same
 * `offerListWhere` as {@link listOffersPaginated} and {@link countOffers}, so a group's count is the
 * number of rows its *see all* link opens. Only the order is the Dashboard's — work waiting is read
 * longest-waiting first, where the list is read newest first.
 *
 * The ordering instant is read for every match and sorted here rather than in the database: the
 * posting instant is the later of two columns, which `orderBy` cannot say, and these are groups of
 * work waiting rather than the collection. Only the head is labelled.
 */
export async function offersWaiting(
  ownerId: string,
  collectionId: string,
  filters: Pick<OfferListFilters, "states" | "needsRefresh">,
  age: WaitingOfferAge,
  limit: number
): Promise<{ total: number; offers: WaitingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return { total: 0, offers: [] };

  const matches = await prisma.offer.findMany({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
    select: { id: true, offerNo: true, stateChangedAt: true, listingDate: true, lastPostedAt: true },
  });
  const sinceOf = (row: (typeof matches)[number]): Date | null =>
    age === "state" ? row.stateChangedAt : lastPostedOn(row.listingDate, row.lastPostedAt);
  const head = matches
    .map((row) => ({ id: row.id, offerNo: row.offerNo, since: sinceOf(row) }))
    // Oldest first; an unknown instant last, and the offer number between two of the same instant
    // so a tie cannot reorder between two refreshes.
    .sort(
      (a, b) =>
        (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.offerNo - b.offerNo
    )
    .slice(0, limit);

  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: matches.length, offers: labelled.map(({ offer }) => offer) };
}

/**
 * The Dashboard's *Colnect prices to review* (#3046): the live Colnect offers due for a price
 * review, read through {@link offersDueForPriceReview} — the Listing *Price review* tab's own
 * derivation, so the count is the tab's. Longest due first; each row says why it is due. `null`
 * when no Colnect platform states a review period: the review is off, and the group is not shown.
 */
export async function offersDueForPriceReviewForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: (WaitingOffer & { reason: PriceReviewReason })[] } | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const enabled = await prisma.platform.count({
    where: { collectionId, platformModule: COLNECT_PLATFORM_MODULE, priceReviewDays: { not: null } },
  });
  if (enabled === 0) return null;
  const due = await offersDueForPriceReview(collectionId);
  const head = [...due.entries()]
    .map(([id, d]) => ({ id, since: d.status.dueSince, reason: d.reason }))
    .sort((a, b) => (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.id.localeCompare(b.id))
    .slice(0, limit);
  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: due.size, offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })) };
}

/** Names the head of a waiting group — number, title (or derived label) and platform — in the
 *  head's own order, each beside the row it was made from. */
async function labelWaitingOffers<T extends { id: string; since: Date | null }>(
  collectionId: string,
  head: readonly T[]
): Promise<{ offer: WaitingOffer; row: T }[]> {
  if (head.length === 0) return [];
  const offers = await prisma.offer.findMany({
    where: { id: { in: head.map((row) => row.id) } },
    select: {
      id: true,
      offerNo: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(offers.map((o) => [o.id, o]));
  return head.flatMap((row) => {
    const offer = byId.get(row.id);
    return offer
      ? [
          {
            offer: {
              offerId: row.id,
              offerNo: offer.offerNo,
              label: offerDisplayLabel(offer.name, offer.sets, labeller),
              platformName: offer.platform.name,
              since: row.since,
            },
            row,
          },
        ]
      : [];
  });
}

/** Why an offer needs action (#1811): one of the bell's collisions (#367, #1876), its listing
 *  having changed since it went up (#542), or a sold offer's listing still up on its own platform
 *  (#2343). */
export type OfferNeedsActionReason = OfferActionReason | "listing-changed" | "listing-to-close";

/** One offer of the *Needs action* set, with the reason it is listed under. */
export interface NeedsActionOffer extends WaitingOffer {
  reason: OfferNeedsActionReason;
}

/**
 * The offers list's *Needs action* set as one group, for the Dashboard (#1811) — the bell's five
 * groups (`offer-sold-elsewhere`, `offer-prepared-sold-elsewhere`, `offer-bidding-conflict`,
 * `offer-platform-sale-conflict`, `offer-listing-changed`) read from the same two derivations and put back together.
 *
 * - **The set** is the union `resolveOfferOverlays` makes for `needsAction=1`: {@link needsActionRows}
 *   and the drift `where`, so the count is the rows the group's link opens and each row is one the
 *   bell reports.
 * - **One row per offer**, under its worst reason: a collision is a double sale waiting to happen
 *   and the bell's red, so **collisions come first**, worst first as the bell reads them (most
 *   affected copies); then the offers still being prepared with a copy sold elsewhere (#1876), the
 *   bell's amber; then the listings changed since they went up, longest wrong first — again the
 *   bell's order.
 * - **The instant** is when a changed listing started diverging. A collision carries none: nothing
 *   records when the copy went elsewhere, and the bell does not age it either.
 */
export async function offersNeedingActionForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: NeedsActionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const [collisions, drifted, toClose] = await Promise.all([
    needsActionRows(collectionId),
    prisma.offer.findMany({
      where: { collectionId, ...LISTING_DRIFT_WHERE },
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingContentChangedAt: true },
    }),
    prisma.offer.findMany({
      where: { collectionId, ...LISTING_TO_CLOSE_WHERE },
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingToCloseAt: true },
    }),
  ]);

  // The bell's own order of the three, which is also the order of what each one has lost.
  const reasonOf = (row: NeedsActionRow): OfferActionReason =>
    row.soldCount > 0
      ? "sold-elsewhere"
      : row.biddingCount > 0
        ? "bidding-conflict"
        : "platform-sale-conflict";
  const byWorst = (a: NeedsActionRow, b: NeedsActionRow) =>
    b.deadCount - a.deadCount || a.offerId.localeCompare(b.offerId);
  const counted = collisions.filter(
    (row) => row.soldCount + row.biddingCount + row.platformSaleCount > 0
  );
  const flagged = counted
    .filter((row) => isLiveState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: reasonOf(row) as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  // An offer still being prepared is the bell's amber (#1876), so it follows the red collisions and
  // leads the changed listings, as the bell's own groups read.
  const prepared = counted
    .filter((row) => isPreparedState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: "prepared-sold-elsewhere" as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  const collided = new Set([...flagged, ...prepared].map((row) => row.id));
  // A sold offer is never a collision (those read live offers only) nor a changed listing (listed
  // states only), so the listings to close (#2343) need no de-duplication. They follow the red
  // collisions — the bell grades them red too, a listing still offering what has gone — and lead the
  // amber.
  const closing = toClose.map((row) => ({
    id: row.id,
    reason: "listing-to-close" as OfferNeedsActionReason,
    since: row.listingToCloseAt,
  }));
  const ordered = [
    ...flagged,
    ...closing,
    ...prepared,
    ...drifted
      .filter((row) => !collided.has(row.id))
      .map((row) => ({
        id: row.id,
        reason: "listing-changed" as OfferNeedsActionReason,
        since: row.listingContentChangedAt,
      })),
  ];

  const labelled = await labelWaitingOffers(collectionId, ordered.slice(0, limit));
  return {
    total: ordered.length,
    offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })),
  };
}

// ── Collision lookup (non-blocking warning) ─────────────────────────────────

export interface OfferCollision {
  offerId: string;
  /** What to call the offer the warning is about: the stored listing title, else the label derived
   * from its sets (`offerDisplayLabel`). One string, because the warning is a sentence naming the
   * listings inline rather than a row with two lines to give them — so it makes the fallback rather
   * than handing both fields over. It read the derived label alone until #1024, which is how the
   * selection bar's *Add to #3008 instead* could name a listing by its title while this warning
   * named the same listing by its contents. */
  offerLabel: string;
  platformName: string;
  /** How many of the candidate copies this active offer also lists. */
  sharedCount: number;
}

/**
 * **Live** offers on the same platform whose sets already list one of `itemIds` (ADR-0013 —
 * you normally keep at most one active listing of a copy per platform). Live is `active` or
 * `pending` (#1778): a listing waiting for approval goes up the moment it is approved. A *warning*
 * the compose dialog surfaces; nothing is blocked. `excludeOfferId` skips the offer being composed.
 */
export async function findOfferCollisions(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  platformId: string,
  excludeOfferId?: string
): Promise<OfferCollision[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const targets = new Set(itemIds);
  if (targets.size === 0) return [];

  const offers = await prisma.offer.findMany({
    where: {
      collectionId,
      platformId,
      state: { in: [...LIVE_OFFER_STATES] },
      ...(excludeOfferId ? { id: { not: excludeOfferId } } : {}),
      sets: { some: { items: { some: { itemId: { in: itemIds } } } } },
    },
    select: {
      id: true,
      // The stored listing title (#1024) — one scalar on a row this read already loads, so the
      // warning names a listing the way every other offer surface names it.
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });

  const labeller = await makeOfferLabeller(collectionId);
  const collisions: OfferCollision[] = [];
  for (const offer of offers) {
    const items = new Set(offer.sets.flatMap((s) => s.items.map((li) => li.itemId)));
    const shared = [...targets].filter((id) => items.has(id)).length;
    if (shared > 0) {
      collisions.push({
        offerId: offer.id,
        offerLabel: offerDisplayLabel(offer.name, offer.sets, labeller),
        platformName: offer.platform.name,
        sharedCount: shared,
      });
    }
  }
  return collisions;
}

// ── Stamp × condition collisions (#513) ─────────────────────────────────────

/** A live offer holding a set of exactly the same stamps in exactly the same conditions as the
 * copies being added (#732) — the marketplace entry a second of these copies would duplicate. The
 * copies it accounts for are the *different* ones, since one it already holds is
 * `containsItemIds`' fact. */
export interface StampConditionCollision {
  offerId: string;
  offerNo: number;
  offerLabel: string;
  platformId: string;
  platformName: string;
  state: OfferState;
  /** Which of the candidate copies this offer would duplicate — the whole selection, bar the copies
   * this offer is already the home of. */
  itemIds: string[];
}

/** The offer states a collision is reported against (#513) — every *live* one, so a duplicate is
 * caught while both listings are still drafts rather than after one is posted. */
export const COLLIDING_STATES = ["preparing", "ready", "pending", "active", "paused"] as const;

/**
 * What a collision read needs of a copy to say what it will be **listed as** (#1347): the axes the
 * listing's own resolution is made at, and whether the stamp is an unmatched umbrella at all.
 */
const COLLISION_COPY_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  // Whether the copy is its umbrella's main type (#2873), which makes it no unmatched umbrella.
  asMainType: true,
  stamp: {
    select: { colnectId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } },
  },
  candidates: { select: { stampId: true } },
} as const;

type CollisionCopyRow = Prisma.ItemGetPayload<{ select: typeof COLLISION_COPY_SELECT }>;

/** One copy as the listing's resolution takes it, under the caller's own `key`. */
function collisionListingCopy(
  key: string,
  row: CollisionCopyRow,
  listedAsStampId: string | null
): ListingCatalogCopy {
  return {
    itemId: key,
    stampId: row.stampId,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
    ownCatalogItemId: row.stamp.colnectId?.trim() || null,
    candidateStampIds: candidateIdsOf(row),
    listedAsStampId,
  };
}

/**
 * The copies being added, each carrying the stamp a **new** listing of it would stand under (#1347) —
 * the derivation, no offer's choice, since the offer these copies would create does not exist yet.
 * The candidate side of every collision read, the offer generator's included.
 */
export async function loadCollisionCandidates(
  collectionId: string,
  itemIds: readonly string[]
): Promise<CollisionCopy[]> {
  if (itemIds.length === 0) return [];
  const rows = await prisma.item.findMany({
    where: { collectionId, id: { in: [...new Set(itemIds)] } },
    select: COLLISION_COPY_SELECT,
  });
  const listed = await resolveListedStampIds(
    collectionId,
    rows.map((row) => collisionListingCopy(row.id, row, null))
  );
  return rows.map((row) => ({
    itemId: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    listedStampId: listed.get(row.id) ?? row.stampId,
  }));
}

/** Every stamp a candidate is recorded on **or** listed under — what {@link loadCollisionMembers}
 *  starts its reach from. */
export function collisionStampIds(candidates: readonly CollisionCopy[]): string[] {
  return [...new Set(candidates.flatMap((c) => [c.stampId, c.listedStampId ?? c.stampId]))];
}

/**
 * The raw read behind every stamp × condition warning: which live offers duplicate which of
 * `itemIds`, keyed by offer id. Shared by {@link findStampConditionCollisions} and
 * {@link listComposeTargets} so the picker's note and the selection bar's chip cannot disagree.
 *
 * Two queries, because the rule compares **whole compositions** (#732) and not single copies: the
 * first narrows to the sets holding one of the candidates' stamps, the second loads every copy in
 * those sets. Reading only the members that share a stamp with the selection — which is what one
 * query gives — would show a listed series 1–3 as `{2}` and match it against a `{2}` selection,
 * reporting exactly the collision the rule exists to stop reporting. The comparison itself is
 * {@link collidingItemIdsByOffer}, which is where the key lives.
 */
async function collidingItemIds(
  collectionId: string,
  itemIds: string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<Map<string, string[]>> {
  const candidates = await loadCollisionCandidates(collectionId, itemIds);
  if (candidates.length === 0) return new Map();

  const members = await loadCollisionMembers(collectionId, collisionStampIds(candidates), opts);
  if (members.length === 0) return new Map();

  return collidingItemIdsByOffer(candidates, members);
}

/**
 * The members {@link collidingItemIdsByOffer} compares a composition against: **every** copy of every
 * set of a live offer that holds one of `stampIds` (#732 — a set is compared whole, never through the
 * members it happens to share). Exported for the offer generator (#1287), which asks the same question
 * of hundreds of compositions at once and must ask it of the same members.
 *
 * `stampIds` are the stamps the candidates are recorded on and listed under
 * ({@link collisionStampIds}), and the reach is widened **up each one's variant chain** (#1347): on a
 * platform that lists an umbrella under its cheapest variant, a set holding the umbrella `523` is the
 * listing of `523I` whenever that is what it resolves to, so a `523I` candidate has to reach it. Each
 * member of an offer on such a platform then carries the stamp **its own offer** lists it under —
 * the derivation, or the variant chosen on that offer by hand — so the comparison reads exactly what
 * each listing would.
 */
export async function loadCollisionMembers(
  collectionId: string,
  stampIds: readonly string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<OfferMemberCopy[]> {
  if (stampIds.length === 0) return [];
  const chains = await loadVariantChains(collectionId, stampIds);
  const reach = [...new Set([...chains.values()].flat())];
  const candidateSets = await prisma.offerSetItem.findMany({
    where: {
      item: { stampId: { in: reach } },
      offerSet: {
        offer: {
          collectionId,
          state: { in: [...COLLIDING_STATES] },
          ...(opts.platformId ? { platformId: opts.platformId } : {}),
          ...(opts.excludeOfferId ? { id: { not: opts.excludeOfferId } } : {}),
        },
      },
    },
    select: { offerSetId: true },
    distinct: ["offerSetId"],
  });
  if (candidateSets.length === 0) return [];

  const memberships = await prisma.offerSetItem.findMany({
    where: { offerSetId: { in: candidateSets.map((s) => s.offerSetId) } },
    select: {
      itemId: true,
      offerSetId: true,
      offerSet: { select: { offerId: true, offer: { select: { platform: { select: { platformModule: true } } } } } },
      item: { select: COLLISION_COPY_SELECT },
    },
  });

  // Only an offer on a platform that lists umbrellas as a variant is compared by listed stamps, and
  // only its members are resolved — through its own choices, one query for all of them.
  const resolving = memberships.filter((m) => usesPlatformCatalogue(m.offerSet.offer.platform.platformModule));
  const memberKey = (m: (typeof memberships)[number]) => `${m.offerSetId}|${m.itemId}`;
  const chosen = await loadOfferListedVariants(resolving.map((m) => m.offerSet.offerId));
  const listed = await resolveListedStampIds(
    collectionId,
    resolving.map((m) =>
      collisionListingCopy(
        memberKey(m),
        m.item,
        chosen.get(listedVariantKey(m.offerSet.offerId, m.item.stampId, m.item.conditionId)) ?? null
      )
    )
  );

  return memberships.map((m) => ({
    offerId: m.offerSet.offerId,
    offerSetId: m.offerSetId,
    itemId: m.itemId,
    stampId: m.item.stampId,
    conditionId: m.item.conditionId,
    listedStampId: listed.get(memberKey(m)) ?? m.item.stampId,
    listsResolved: usesPlatformCatalogue(m.offerSet.offer.platform.platformModule),
  }));
}

/**
 * Live offers that would end up listing the **same thing** twice (#513, narrowed by #732) — an
 * offer already holding a set of exactly these stamps in exactly these conditions, which is the
 * entry Colnect refuses a second of. Selecting one stamp out of a listed series is not that and
 * reports nothing. A **warning**: nothing is blocked, and a collector listing deliberately on two
 * platforms passes `platformId` to ask about only the one that matters.
 */
export async function findStampConditionCollisions(
  ownerId: string,
  collectionId: string,
  itemIds: string[],
  opts: { platformId?: string; excludeOfferId?: string } = {}
): Promise<StampConditionCollision[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const byOffer = await collidingItemIds(collectionId, itemIds, opts);
  if (byOffer.size === 0) return [];

  const rows = await prisma.offer.findMany({
    where: { id: { in: [...byOffer.keys()] } },
    select: {
      id: true,
      offerNo: true,
      name: true,
      platformId: true,
      state: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = rows.some((r) => !r.name) ? await makeOfferLabeller(collectionId) : null;

  return rows
    .map((r) => ({
      offerId: r.id,
      offerNo: r.offerNo,
      offerLabel: offerDisplayLabel(r.name, r.sets, labeller),
      platformId: r.platformId,
      platformName: r.platform.name,
      state: (isOfferState(r.state) ? r.state : "active") as OfferState,
      itemIds: byOffer.get(r.id) ?? [],
    }))
    .sort((a, b) => b.itemIds.length - a.itemIds.length || a.offerNo - b.offerNo);
}

/** Another live offer on the same platform that one of this offer's sets would share a marketplace
 *  entry with (#1347) — the pair the collision warnings exist to stop, found after the fact. */
export interface OfferListingDuplicate {
  offerId: string;
  offerNo: number;
  offerLabel: string;
  state: OfferState;
}

/**
 * The live offers that already list what this one lists (#1347): on the same platform, a set of
 * exactly the same stamps in exactly the same conditions — read by what each will be **listed as**,
 * so a `523` offer resolving to `523I` finds the `523I` offer beside it.
 *
 * #732's rule asked from the other end. The warnings catch a duplicate while copies are being added;
 * this finds the pairs made before the check could see them — umbrellas that only coincide once
 * resolved (#616), and any pair created despite the warning — so they can be merged. One rule for
 * both, {@link collidingItemIdsByOffer} over {@link loadCollisionMembers}, each set of this offer
 * standing as the candidate and resolved through **this offer's** own choices, which is how it will
 * be listed. A copy both offers hold is #167's fact and is not reported here, the picker's rule.
 * Nothing for an offer that is no longer live: a closed listing duplicates nothing.
 */
export async function findOfferListingDuplicates(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferListingDuplicate[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const offer = await prisma.offer.findFirst({
    where: { id: offerId, collectionId, state: { in: [...COLLIDING_STATES] } },
    select: {
      platformId: true,
      platform: { select: { platformModule: true } },
      sets: { select: { id: true, items: { select: { item: { select: COLLISION_COPY_SELECT } } } } },
    },
  });
  if (!offer) return [];
  const rows = offer.sets.flatMap((set) => set.items.map(({ item }) => item));
  if (rows.length === 0) return [];

  // What this offer lists each copy as — its own choices included, since that is the listing.
  let listed = new Map<string, string>();
  if (usesPlatformCatalogue(offer.platform.platformModule)) {
    const chosen = await loadOfferListedVariants([offerId]);
    listed = await resolveListedStampIds(
      collectionId,
      rows.map((row) =>
        collisionListingCopy(
          row.id,
          row,
          chosen.get(listedVariantKey(offerId, row.stampId, row.conditionId)) ?? null
        )
      )
    );
  }
  const candidateOf = (row: CollisionCopyRow): CollisionCopy => ({
    itemId: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    listedStampId: listed.get(row.id) ?? row.stampId,
  });

  const members = await loadCollisionMembers(collectionId, collisionStampIds(rows.map(candidateOf)), {
    platformId: offer.platformId,
    excludeOfferId: offerId,
  });
  if (members.length === 0) return [];
  // Each set is its own composition on the marketplace (#732), so each is asked in turn.
  const duplicateIds = new Set(
    offer.sets.flatMap((set) => [
      ...collidingItemIdsByOffer(
        set.items.map(({ item }) => candidateOf(item)),
        members
      ).keys(),
    ])
  );
  if (duplicateIds.size === 0) return [];

  const others = await prisma.offer.findMany({
    where: { id: { in: [...duplicateIds] }, collectionId },
    select: {
      id: true,
      offerNo: true,
      name: true,
      state: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
    orderBy: { offerNo: "asc" },
  });
  const labeller = others.some((r) => !r.name) ? await makeOfferLabeller(collectionId) : null;
  return others.map((r) => ({
    offerId: r.id,
    offerNo: r.offerNo,
    offerLabel: offerDisplayLabel(r.name, r.sets, labeller),
    state: (isOfferState(r.state) ? r.state : "active") as OfferState,
  }));
}

// ── Read models ─────────────────────────────────────────────────────────────

export interface OfferListItem {
  id: string;
  /** The offer's short per-collection number (#416/#432) — what the row prints and the quick-jump
   * box (#431) takes as `o 12`. */
  offerNo: number;
  /** The stored listing title (#209), or null when never generated. */
  name: string | null;
  /** Label derived from the offer's sets — the display fallback when `name` is null. */
  label: string;
  platformId: string;
  platformName: string;
  url: string | null;
  /** How this listing is sold (#449) — a quick buy at a stated price, or an auction. The row shows
   * it as a chip, because what its price *means* depends on it. */
  listingType: OfferListingType;
  /** The listing's current figure: the asking price of a quick buy, the standing bid of an auction
   * (#449). One field for both — it is the live number every list, conversion and comparison wants.
   * An auction nobody has bid on carries none: the row reads "no bids yet" rather than inventing one. */
  price: string;
  /** What an auction opened at (#449), null otherwise. The row does not print it — a list is scanned
   * for what things cost *now* — but the header form is opened from here, and a field the form
   * cannot see is a field it would silently blank on save. */
  startingPrice: string | null;
  currency: string;
  /** The collection base currency, so the row can label `priceBase` (#208). */
  baseCurrency: string;
  /** Asking price converted to the base currency at the current rate (#208), or null when the offer
   * is already in the base currency, has no price yet, or no rate is known. */
  priceBase: string | null;
  state: OfferState;
  /** How many sellable sets the offer holds (its "quantity"). */
  setCount: number;
  /** Total physical copies across all sets. */
  itemCount: number;
  /** Derived (ADR-0013 §4): an active offer holding ≥1 set whose copy sold elsewhere. */
  needsAction: boolean;
  /** How many of its copies have sold elsewhere (drives the badge tooltip). */
  soldCopyCount: number;
  /** "In active bidding" (#215): an auction bid has been placed, committing the collector before
   * the sale is recorded. Independent of `state`/`sold`; freely revertible. */
  inActiveBidding: boolean;
  /** When an auction closes (#490); null on a quick buy and where no closing time is known. */
  endsAt: Date | null;
  /** When an auction's standing bid was last recorded or observed (#449/#351) — the row shows the
   * bid with its age (#1545), so a figure typed days ago looks as stale as it is. */
  priceCheckedAt: Date | null;
  /** The order this listing sold on, where a connected platform has reported one and no sale has
   * been recorded for it yet (#499). Null on everything else — including a listing whose sale *is*
   * recorded, which is what clears it. */
  platformSale: UnrecordedPlatformSale | null;
  /** Derived (#490): this auction has ended with a bid on it and nothing has resolved it — the row
   * carries a flag, because only the collector can say whether it sold or has to be relisted. */
  needsResolution: boolean;
  /** The date the listing went live (#257), or null when not recorded. */
  listingDate: Date | null;
  /** Derived (#542): the offer is **up on the platform** and something about what it lists — its
   * composition, its stated price, one of its texts — has changed since it went up, with nothing
   * pushed back to the marketplace. The instant is when it started diverging, so the row can say how
   * long the live listing has been wrong; null is a listing this record believes is in step. */
  listingOutOfDate: Date | null;
  /** Derived (#2343): the offer is **sold** here through a sale on another platform, and its listing
   * on its own platform is still up for the collector to close there. The instant it sold that way;
   * null on every other offer. */
  listingToClose: Date | null;
  /** How many days this **active quick buy** has been up since it was last posted, where that is
   * past its platform's (on Facebook, its group's) refresh threshold (#1718); null where nothing is
   * due. The row shows *Up N days · refresh*. */
  refreshDueDays: number | null;
  /** A Facebook auction's group, increment and post (#1544), all null off Facebook. On the row for
   * the header form opened from it — the `startingPrice` reason above — and for *Post together*,
   * which asks which ticked offers are auctions in one group. */
  facebookGroupId: string | null;
  bidIncrement: string | null;
  facebookPostId: string | null;
  /** The post this offer is a lot of, by the post's number and the lot's (#1842) and the post's title
   *  (#1862) — the row's *Post #N · lot M* chip, the title on its hover. `lotNo` is null in a post of
   *  one lot (#1989), whose chip is *Post #N*. Null for an offer in no post and off Facebook. */
  facebookPost: { postNo: number; title: string | null; lotNo: number | null } | null;
  /** The proposal this offer is a lot of (#2287) — the row's *Proposal #N* chip, the contact on its
   *  hover. Null for an offer in none. */
  proposal: OfferProposalRef | null;
  /** Whether the offer carries its own Facebook post template (#1780) — the header form warns that
   *  changing the listing type drops it. */
  facebookOwnTemplate: boolean;
  /** *Mark ready* is waiting for this offer's photos to be generated, and it turns Ready once they
   *  are done (#1893). */
  readyAfterPhotos: boolean;
  /** Why the last such wait did not end in Ready (#1893), null otherwise. */
  readyAfterPhotosRefusal: string | null;
  /** What the Assistant can do to this **Active** listing from the list (#1969) — update it, close it,
   *  and which of the two its *Needs action* calls for (#1804). Null for any other offer, and on a
   *  platform whose listings the Assistant can neither update nor close. */
  assistant: OfferAssistantFacts | null;
  /** The sets sold elsewhere (#1805) of an offer that flags them (`flagsSoldElsewhere`, #1876), and
   *  how many sets are left to sell without them — what the selection bar's *Remove sets sold
   *  elsewhere* and *Fix everything* read (#2581). Null where no set has sold elsewhere. */
  soldElsewhere: OfferSoldElsewhereFacts | null;
  createdAt: Date;
}

const OFFER_SELECT = {
  id: true,
  offerNo: true,
  name: true,
  platformId: true,
  url: true,
  listingType: true,
  price: true,
  startingPrice: true,
  currency: true,
  state: true,
  inActiveBidding: true,
  bidderCount: true,
  endsAt: true,
  priceCheckedAt: true,
  listingDate: true,
  lastPostedAt: true,
  listingContentChangedAt: true,
  listingToCloseAt: true,
  facebookGroupId: true,
  bidIncrement: true,
  facebookPostId: true,
  facebookLotNo: true,
  facebookPost: { select: { postNo: true, title: true, _count: { select: { lots: true } } } },
  proposal: { select: { proposalNo: true, contact: { select: { name: true } } } },
  facebookPostTemplate: true,
  readyAfterPhotosAt: true,
  readyAfterPhotosRefusal: true,
  colnectSaleId: true,
  createdAt: true,
  platform: { select: { name: true, platformModule: true } },
  sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} as const;

type OfferRow = {
  id: string;
  offerNo: number;
  name: string | null;
  platformId: string;
  url: string | null;
  listingType: string;
  price: Decimal;
  startingPrice: Decimal | null;
  currency: string;
  state: string;
  inActiveBidding: boolean;
  bidderCount: number | null;
  endsAt: Date | null;
  priceCheckedAt: Date | null;
  listingDate: Date | null;
  lastPostedAt: Date | null;
  listingContentChangedAt: Date | null;
  listingToCloseAt: Date | null;
  facebookGroupId: string | null;
  bidIncrement: Decimal | null;
  facebookPostId: string | null;
  facebookLotNo: number | null;
  facebookPost: { postNo: number; title: string | null; _count: { lots: number } } | null;
  proposal: { proposalNo: number; contact: { name: string } } | null;
  facebookPostTemplate: string | null;
  readyAfterPhotosAt: Date | null;
  readyAfterPhotosRefusal: string | null;
  colnectSaleId: string | null;
  createdAt: Date;
  platform: { name: string; platformModule: string | null };
  sets: OfferSetRow[];
};

/**
 * Whether "in active bidding" (#215) is still true of an offer that has **sold** (#469).
 *
 * It is not: the flag says a bid has been placed and the collector is committed *before the sale is
 * recorded*, so the sale is exactly what resolves it — a sold listing showing "In bidding" reads as
 * an auction still running. `addSaleLines` clears the stored flag on the same transition, and
 * this is what an offer sold before that did says; the two agree, and no surface has to remember the
 * rule. Only `sold`: a paused or withdrawn auction may genuinely still be taking bids.
 */
function biddingLive(inActiveBidding: boolean, state: OfferState): boolean {
  return inActiveBidding && state !== "sold";
}

function toListItem(
  row: OfferRow,
  baseCurrency: string,
  labeller: OfferLabeller,
  soldCopyCount = 0,
  platformSale: UnrecordedPlatformSale | null = null,
  /** The refresh threshold this offer is held to (#1718), or null for none. */
  refreshThresholdDays: number | null = null
): OfferListItem {
  const state = (isOfferState(row.state) ? row.state : "active") as OfferState;
  const listingType = normalizeListingType(row.listingType);
  return {
    id: row.id,
    offerNo: row.offerNo,
    // Both names, deliberately, and **not** `offerDisplayLabel` (#1024): an `OfferListItem` row has
    // two lines to give them, so the title leads and the derived label sits beneath it, and the
    // composition is `offer-row.tsx`'s. Flattening here would drop the one the reader did not get.
    name: row.name,
    label: labeller.offer(row.sets),
    platformId: row.platformId,
    platformName: row.platform.name,
    url: row.url,
    listingType,
    price: row.price.toFixed(2),
    startingPrice: row.startingPrice?.toFixed(2) ?? null,
    currency: row.currency,
    baseCurrency,
    priceBase: null, // filled by attachBasePrices (needs the current rate)
    state,
    setCount: row.sets.length,
    itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
    needsAction: soldCopyCount > 0,
    soldCopyCount,
    inActiveBidding: biddingLive(row.inActiveBidding, state),
    endsAt: row.endsAt,
    priceCheckedAt: row.priceCheckedAt,
    // Read against this row's own instant rather than a clock passed down the page: the rule is a
    // comparison against "now" whichever way it is reached, and the facet count below asks the
    // database the same question with `new Date()` at the same point in the request.
    needsResolution: auctionNeedsResolution(
      {
        listingType,
        state,
        endsAt: row.endsAt,
        price: row.price.toFixed(2),
        inActiveBidding: row.inActiveBidding,
        bidderCount: row.bidderCount,
        facebook: row.facebookGroupId !== null,
      },
      new Date()
    ),
    platformSale,
    listingDate: row.listingDate,
    // The stored instant, but only where the offer is still up (#542). Reading the state here rather
    // than clearing the column on the way out means a listing that sold or was withdrawn while
    // flagged simply stops reporting it — what a closed listing said is history, and it is one rule
    // in one place instead of a clean-up on every terminal transition.
    listingOutOfDate: isListedState(state) ? row.listingContentChangedAt : null,
    // Read with the state, as above (#2343): an offer taken back out of `sold` has nothing to close.
    listingToClose: state === "sold" ? row.listingToCloseAt : null,
    refreshDueDays: quickBuyRefreshDue(
      { state, listingType, listingDate: row.listingDate, lastPostedAt: row.lastPostedAt },
      refreshThresholdDays,
      new Date()
    ),
    facebookGroupId: row.facebookGroupId,
    bidIncrement: row.bidIncrement?.toFixed(2) ?? null,
    facebookPostId: row.facebookPostId,
    facebookPost:
      row.facebookPost && row.facebookLotNo !== null
        ? {
            postNo: row.facebookPost.postNo,
            title: row.facebookPost.title,
            lotNo: row.facebookPost._count.lots > 1 ? row.facebookLotNo : null,
          }
        : null,
    proposal: row.proposal ? { proposalNo: row.proposal.proposalNo, contactName: row.proposal.contact.name } : null,
    facebookOwnTemplate: row.facebookPostTemplate !== null,
    readyAfterPhotos: row.readyAfterPhotosAt !== null,
    readyAfterPhotosRefusal: row.readyAfterPhotosRefusal,
    assistant: null, // filled by attachAssistantFacts (needs the page's sales and bids)
    soldElsewhere: null, // likewise
    createdAt: row.createdAt,
  };
}

/**
 * Fill each **Active** row's `assistant` (#1969): what the Assistant can do to the listing from the
 * list, and which of Close or Update its *Needs action* calls for (#1804).
 *
 * The per-set facts are the offer screen's own — a set is sold when it has a sale line, sold
 * elsewhere when a copy left through another set's (`isSetSoldElsewhere`), and needs action when it
 * is that or holds a copy another active offer is in bidding on — asked of this page's rows in two
 * queries, so the button a row offers is the one the offer's screen highlights.
 *
 * The same per-set answers fill `soldElsewhere` (#2581) on every row whose state flags a set sold
 * elsewhere, live or still being prepared — what the selection bar's removal and *Fix everything* read.
 */
async function attachAssistantFacts(rows: OfferRow[], items: OfferListItem[]): Promise<void> {
  // Only a row the Assistant can act on, or one whose sets can have sold elsewhere (#2581), is worth
  // the two reads below.
  const stateOf = (r: OfferRow) => (isOfferState(r.state) ? r.state : "active") as OfferState;
  const actsOn = (r: OfferRow) =>
    assistantActsOn({
      state: stateOf(r),
      platformModule: r.platform.platformModule,
      url: r.url,
      colnectSaleId: r.colnectSaleId,
    });
  const asked = rows.filter((r) => actsOn(r) || flagsSoldElsewhere(stateOf(r)));
  if (asked.length === 0) return;

  const itemIds = asked.flatMap((r) => r.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const [soldRows, biddingRows] =
    itemIds.length > 0
      ? await Promise.all([
          prisma.saleLineItem.findMany({
            where: { itemId: { in: itemIds } },
            select: { itemId: true, saleLine: { select: { offerSetId: true } } },
          }),
          prisma.offerSetItem.findMany({
            where: {
              itemId: { in: itemIds },
              offerSet: { offer: { inActiveBidding: true, state: "active" } },
            },
            select: { itemId: true, offerSet: { select: { offerId: true } } },
          }),
        ])
      : [[], []];
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  // Which offers bid on each copy — a copy is in bidding *elsewhere* for every offer but those.
  const biddingOn = new Map<string, Set<string>>();
  for (const r of biddingRows) {
    const on = biddingOn.get(r.itemId) ?? new Set<string>();
    on.add(r.offerSet.offerId);
    biddingOn.set(r.itemId, on);
  }
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const row of asked) {
    const item = byId.get(row.id);
    if (!item) continue;
    const sets = row.sets.map((s) => {
      const ids = s.items.map((li) => li.itemId);
      const sold = s.saleLines.length > 0;
      const soldElsewhere = isSetSoldElsewhere({ id: s.id, sold, itemIds: ids }, soldVia);
      const bidElsewhere = ids.some((id) =>
        [...(biddingOn.get(id) ?? [])].some((offerId) => offerId !== row.id)
      );
      return { id: s.id, sold, soldElsewhere, needsAction: soldElsewhere || (!sold && bidElsewhere) };
    });
    if (actsOn(row)) {
      item.assistant = offerAssistantFacts({
        state: item.state,
        platformModule: row.platform.platformModule,
        url: row.url,
        colnectSaleId: row.colnectSaleId,
        listingOutOfDate: item.listingOutOfDate !== null,
        sets,
      });
    }
    // The removal's own question (`soldElsewhereRemoval`), asked only where the offer's state flags
    // a set sold elsewhere at all — `readSoldElsewhereSets`'s rule.
    if (flagsSoldElsewhere(item.state)) {
      const { remove, leftToSell } = soldElsewhereRemoval(sets);
      item.soldElsewhere = remove.length > 0 ? { setIds: remove.map((s) => s.id), leftToSell } : null;
    }
  }
}

/** Fill each item's `priceBase` with its asking price converted to the base currency at the current
 * rate (#208). Distinct currencies are fetched in one batch. Best-effort: a rate lookup failure (no
 * cache, offline) leaves `priceBase` null rather than breaking the list. */
async function attachBasePrices(
  collectionId: string,
  baseCurrency: string,
  // Structural, not `OfferListItem`: the bulk listing workspace's leaner row (#322) carries the same
  // three fields and wants the same conversion.
  items: { price: string; currency: string; priceBase: string | null }[]
): Promise<void> {
  const currencies = [...new Set(items.map((i) => i.currency).filter((c) => c !== baseCurrency))];
  if (currencies.length === 0) return;
  let rates: Map<string, { rate: number }>;
  try {
    rates = await getOrFetchRates(collectionId, baseCurrency as BaseCurrency, currencies);
  } catch {
    return;
  }
  for (const it of items) {
    if (it.currency === baseCurrency) continue;
    const r = rates.get(it.currency);
    const p = Number(it.price);
    if (!r || !(p > 0)) continue;
    it.priceBase = (p * r.rate).toFixed(2);
  }
}

/** Enrich a fetched page of offer rows with their derived "needs action" counts in one query
 * (scoped to this page's offers, but compared against the whole collection), then their
 * base-currency prices (#208). */
async function withNeedsAction(
  rows: OfferRow[],
  collectionId: string,
  baseCurrency: string,
  /** Already-resolved overlays, where the caller had to resolve them to filter by one — asking for
   * the same comparison twice in one request is the whole reason this argument exists. */
  resolved: {
    counts?: Map<string, number>;
    platformSales?: Map<string, UnrecordedPlatformSale>;
    refreshThresholds?: RefreshThresholds;
  } = {}
): Promise<OfferListItem[]> {
  // Whole-collection, like the needs-action comparison below: what an order says about a listing
  // does not depend on which page that listing is on. Bounded by the live offers (#499). Resolved
  // first because the needs-action pass reads it too — the sibling cascade is computed off exactly
  // this set — and one request must not ask for the same comparison twice.
  const platformSales = resolved.platformSales ?? (await unrecordedPlatformSales(collectionId));
  const platformSoldIds = [...platformSales.keys()];

  const [counts, labeller, thresholds] = await Promise.all([
    resolved.counts ??
      needsActionCounts(
        collectionId,
        rows.filter((r) => isOfferState(r.state) && flagsSoldElsewhere(r.state)).map((r) => r.id),
        platformSoldIds
      ),
    makeOfferLabeller(collectionId),
    resolved.refreshThresholds ?? readRefreshThresholds(collectionId),
  ]);
  const items = rows.map((r) =>
    toListItem(
      r,
      baseCurrency,
      labeller,
      counts.get(r.id) ?? 0,
      platformSales.get(r.id) ?? null,
      refreshThresholdFor(thresholds, r)
    )
  );
  await Promise.all([
    attachBasePrices(collectionId, baseCurrency, items),
    attachAssistantFacts(rows, items),
  ]);
  return items;
}

export interface OfferListFilters {
  platformId?: string;
  /** The states the list is narrowed to, OR-matched — empty or absent means every state. A
   * multi-select since #475: an offer is in exactly one state, but the question asked of the list
   * is routinely a group of them ("what is prepared but not yet live"). */
  states?: OfferState[];
  /** The derived "needs action" overlay (ADR-0013 §4): active offers holding a set whose copy sold
   * elsewhere. Takes precedence over `states`. */
  needsAction?: boolean;
  /** Only offers **in active bidding** (#215). A plain column rather than a derivation, and it
   * composes with everything else — it is what the notification centre's "bidding started" group
   * (#481) links to, so that "see all" lands on exactly the rows it was counting. */
  bidding?: boolean;
  /** Only auctions that have **ended with a bid on them** and are waiting to be resolved (#490).
   * The stored side of {@link auctionNeedsResolution} — every part of that rule is a column, so it
   * narrows, counts and paginates like any other filter rather than being resolved to ids. */
  endedAuction?: boolean;
  /** Only offers whose listing has **sold on a connected platform** with no sale recorded here yet
   * (#499). Derived like `needsAction` — what counts as recorded is a comparison between an order
   * and a sale — so it is resolved to ids rather than expressed as a `where`. */
  platformSale?: boolean;
  /** Only offers that are **up on the platform and no longer match this record** (#542): the flag
   * is set and the offer is `pending`, `active` or `paused`. Two columns and no comparison, so it narrows,
   * counts and paginates like any other column-backed filter rather than resolving to ids — which
   * is exactly why the signal is a stored instant and not a recomputed diff. */
  listingOutOfDate?: boolean;
  /** Only **active quick buys past their platform's refresh threshold** (#1718) — on Facebook, their
   * group's. Each platform and group counts against its own, so the thresholds are read first and
   * handed in as a `where` (see {@link resolveOfferOverlays}); the dates are columns. */
  needsRefresh?: boolean;
  /** Only live Colnect offers due for a price review (#3046) — the Listing *Price review* tab's set.
   *  Not a chip on the Offers list; the agent API's `price_review_due` reads it. */
  priceReviewDue?: boolean;
  /** Include closed (sold / withdrawn) offers. Off by default: the list hides dead listings unless
   * the user opts in (#245). Ignored when an explicit `states` filter is set. */
  includeClosed?: boolean;
  /** Free text the list is narrowed to (#465): the listing title, the derived label's inputs, the
   * offer's own number, its listing URL, or the catalog number / filing ref of a copy it holds.
   * Composes with every other filter rather than replacing them. */
  search?: string;
  /** The fields {@link search} matches, when the collector has narrowed it beside the box (#2242);
   * absent is every field. Only the Offers list's box sends it. A `#12` search is the offer number
   * whatever is here. */
  searchFields?: OfferSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice.
   *  Absent is every one. */
  catalogScope?: string[];
  /** Only the lots of one multi-lot Facebook post, by its short number (#1842) — what the *Post #N ·
   *  lot M* chip on a lot's row narrows the list to. A plain column narrowing like `bidding`, composing
   *  with every other filter. */
  facebookPostNo?: number;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedOffersResult {
  items: OfferListItem[];
  nextCursor: string | null;
}

/**
 * The `where` fragment for the offers-list search box (#465). Case-insensitive substring, over the
 * things a collector knows an offer by:
 *
 * - the **stored listing title**, and — only where there is none — the inputs the shown label is
 *   derived from (#209/#379): the set titles and the stamp names behind them. An offer that *has* a
 *   title is matched on the title, because that is what the list is showing and what the collector
 *   deliberately wrote;
 * - the **offer's own number** (#416), a bare integer following `parseEntityNoSearch` (#431) —
 *   matched *in addition to* the text, never instead of it, since `200` is also a perfectly good
 *   catalog number; written `#12` it is that offer alone, whatever is ticked (#2242);
 * - the **catalog numbers** of the copies in its sets, exactly as the sales list searches them;
 * - the **filing ref** of those copies (`A234`), for the same reason the inventory list searches it
 *   (#303): where a piece sits in the album is one of the few things a collector reliably knows
 *   about it, and an offer is findable by what is in it;
 * - the **listing URL**, at the address's own boundaries rather than as a bare substring — see
 *   `offer-search.ts` for why either half of that is never a plain `contains`.
 *
 * `fields` narrows it to the ones the collector ticked beside the Offers list's box (#2242) —
 * `title`, `offerNumber`, `catalogNumber`, `locationRef`, `listingUrl`; absent is every one.
 */
function offerSearchWhere(
  search: string,
  fields?: readonly OfferSearchField[],
  catalogScope?: readonly string[],
  exact?: boolean
): Prisma.OfferWhereInput {
  const s = search.trim();
  // `#12` is the offer's own number and nothing else, whatever is ticked (#2242; #2136's rule).
  const onlyOfferNo = parseOfferNoOnlySearch(s);
  if (onlyOfferNo !== null) return { offerNo: onlyOfferNo };

  const ticked = fields ? new Set(fields) : null;
  const on = (field: OfferSearchField) => !ticked || ticked.has(field);
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const text = searchTextFilter(s, exact);
  /** One of the offer's copies matching, whatever is asked of the copy. */
  const heldCopy = (item: Prisma.ItemWhereInput): Prisma.OfferWhereInput => ({
    sets: { some: { items: { some: { item } } } },
  });

  const or: Prisma.OfferWhereInput[] = [];
  if (on("title")) {
    or.push(
      { name: text },
      { name: null, sets: { some: { title: text } } },
      { name: null, ...heldCopy({ stamp: { name: text } }) }
    );
  }
  if (on("catalogNumber")) {
    // In the ticked catalogues only (#2529).
    const scoped = catalogVendorWhere(null, catalogScope);
    or.push(heldCopy({ stamp: { catalogNumbers: { some: { number: text, ...scoped } } } }));
  }
  if (on("locationRef")) or.push(heldCopy({ locationRef: text }));

  if (on("offerNumber")) {
    const offerNo = parseEntityNoSearch(s);
    if (offerNo !== null) or.push({ offerNo });
  }

  if (on("listingUrl")) {
    // A pasted link is compared as an address: the stored URL has to *end* at the same place, or
    // carry it followed by a query, a fragment or a further segment — so `…/sale/12` never matches
    // `…/sale/1234`.
    const { address, listingId } = parseOfferAddressSearch(s);
    if (address) {
      or.push(
        { url: { endsWith: address, mode: "insensitive" } },
        { url: { contains: `${address}/`, mode: "insensitive" } },
        { url: { contains: `${address}?`, mode: "insensitive" } },
        { url: { contains: `${address}#`, mode: "insensitive" } }
      );
    }
    // …and a listing number is found inside an address that shares nothing else with it, at the
    // boundaries `findCapturedLot` uses for the same job on an auction lot.
    if (listingId) {
      or.push(
        { url: { endsWith: `/${listingId}` } },
        { url: { endsWith: `-${listingId}` } },
        { url: { contains: `/${listingId}?` } },
        { url: { contains: `-${listingId}?` } },
        { url: { contains: `offerId=${listingId}` } }
      );
    }
  }

  // Only fields ticked that this text cannot be (a number, a link): nothing can match, said outright
  // rather than left to how an empty `OR` happens to read.
  return or.length > 0 ? { OR: or } : { id: { in: [] } };
}

/**
 * {@link auctionNeedsResolution} restated as a `where` (#490) — an auction that has ended with a bid
 * on it and has not been resolved.
 *
 * Two statements of one rule, accepted for the reason the auction lot list accepts the same thing
 * for its outcomes: every part sits on the row, so this is a handful of indexed predicates, and the
 * alternative — resolving it to ids like the needs-action overlay — would load every auction in the
 * collection to answer a question about a column. `tests/unit/offer-rules.test.ts` pins the pure
 * rule and the integration tests pin this against it.
 *
 * Returned as an `AND` list rather than one object: the bid signals are an `OR`, and the list's
 * search is already an `OR` on the same object.
 */
function endedAuctionWhere(now: Date): Prisma.OfferWhereInput[] {
  return [
    { listingType: "auction" },
    { state: { notIn: [...CLOSED_OFFER_STATES] } },
    { endsAt: { not: null, lt: now } },
    {
      OR: [
        // An auction's price is an observation, so anything above zero is a bid actually seen.
        { price: { gt: 0 } },
        { inActiveBidding: true },
        { bidderCount: { gt: 0 } },
        // A Facebook auction asks for its result whatever was typed (#1545): its bids are read by
        // nobody, so a zero is no evidence that nobody bid.
        { facebookGroupId: { not: null } },
      ],
    },
  ];
}

/**
 * The offer list's `where`, shared by the paginated list and the summary bar (#317) so both read
 * exactly the same offer set. Pass `needsActionIds` for the derived overlay (ADR-0013 §4): it is
 * resolved to ids first and, as in the list, takes precedence over the state / show-closed choice.
 *
 * `platformSoldIds` is the reclassification in #501: for the **state chips only**, a listing the
 * marketplace has already sold counts as `sold` rather than as whatever its stored state still says.
 * So "Sold" gathers it and "Active" does not, and the chip's badge describes the rows clicking it
 * produces. The default view — no state chosen — is deliberately left alone: these are the offers
 * most in need of attention, and hiding them behind a chip is the opposite of what #499 flagged them
 * for.
 */
function offerListWhere(
  collectionId: string,
  filters: Pick<
    OfferListFilters,
    | "platformId"
    | "states"
    | "includeClosed"
    | "search"
    | "searchFields"
    | "searchExact"
    | "catalogScope"
    | "bidding"
    | "endedAuction"
    | "listingOutOfDate"
    | "facebookPostNo"
  >,
  needsActionIds?: string[],
  platformSoldIds?: string[],
  /** The *Needs refresh* narrowing (#1718), built from the thresholds by the overlay pass. */
  refreshWhere?: Prisma.OfferWhereInput
): Prisma.OfferWhereInput {
  // Every narrowing goes into one `AND` list rather than onto the object as sibling keys: the
  // search is an `OR`, the ended-auction rule is an `AND`, and since #501 the state selection can be
  // either — as sibling keys the later one would silently replace the earlier instead of narrowing
  // alongside it (the `lotListWhere` rule).
  const and: Prisma.OfferWhereInput[] = [];
  if (filters.endedAuction) and.push(...endedAuctionWhere(new Date()));
  // Both halves of the flag (#542): the stamp is set *and* the offer is still up. The state half is
  // what the list item's own derivation reads, and asking it here is what stops a listing that sold
  // while flagged from being counted as work waiting to be done.
  if (filters.listingOutOfDate) and.push(LISTING_DRIFT_WHERE);
  if (refreshWhere) and.push(refreshWhere);
  if (filters.search?.trim())
    and.push(offerSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact));
  if (needsActionIds) and.push({ id: { in: needsActionIds } });
  // An explicit state filter wins; otherwise hide closed (sold / withdrawn) offers unless the user
  // opted in (#245).
  else if (filters.states?.length) and.push(stateSelectionWhere(filters.states, platformSoldIds));
  else if (!filters.includeClosed) and.push({ state: { notIn: [...CLOSED_OFFER_STATES] } });

  return {
    collectionId,
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.bidding ? { inActiveBidding: true } : {}),
    ...(filters.facebookPostNo ? { facebookPost: { postNo: filters.facebookPostNo } } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

/**
 * The state chips' `where`, with a platform-sold listing read as `sold` (#501).
 *
 * Three shapes, because the reclassification cuts both ways: picking `sold` **adds** the flagged
 * offers to whatever the states select, picking anything else **removes** them from it, and with no
 * flagged offers at all — the ordinary case — it stays the plain `state: { in: … }` it always was.
 */
function stateSelectionWhere(
  states: readonly OfferState[],
  platformSoldIds?: string[]
): Prisma.OfferWhereInput {
  const inStates: Prisma.OfferWhereInput = { state: { in: [...states] } };
  if (!platformSoldIds?.length) return inStates;
  return states.includes("sold")
    ? { OR: [inStates, { id: { in: platformSoldIds } }] }
    : { AND: [inStates, { id: { notIn: platformSoldIds } }] };
}

/** The order the offer list is read in, shared by the paginated list and the detail screen's
 * next/previous navigation (#429) so the two can never disagree about what "the next offer" is.
 * The id is a tiebreak, not a second sort key: offers created in the same transaction share a
 * timestamp, and an unstable order would both repeat a row across pages and skip its neighbour. */
const OFFER_LIST_ORDER_BY: Prisma.OfferOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

/** Paginated offers list for the Offers screen (ADR-0013). Filters by platform + state, or by the
 * derived "needs action" overlay — resolved to its flagged offer ids first, then paginated as a
 * normal `where`, so a page never costs more than the offers it shows. */
export async function listOffersPaginated(
  ownerId: string,
  collectionId: string,
  filters: OfferListFilters = {}
): Promise<PaginatedOffersResult> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  // Both overlays are comparisons across tables that no `where` can express — the needs-action flag
  // (ADR-0013 §4) and the unrecorded platform sale (#499) — so each is resolved to ids first and
  // then paginated as an ordinary `where`, which is what keeps a page costing only the offers it
  // shows. Selecting both means *both*, so the two id lists are intersected rather than being two
  // `id: { in: … }` keys that would overwrite each other.
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return { items: [], nextCursor: null };

  const rows = await prisma.offer.findMany({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
    orderBy: OFFER_LIST_ORDER_BY,
    take: pageSize + 1,
    skip: offset,
    select: OFFER_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: await withNeedsAction(page, collectionId, baseCurrency, overlays.resolved),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/**
 * How many offers a filter selection matches, whatever page anybody is holding (#711).
 *
 * **Beside {@link listOffersPaginated} and over the same `where`**, which is the point of it rather
 * than an implementation note: it resolves the overlays the same way, hands `offerListWhere` the
 * same arguments, and therefore cannot come to count a different set from the rows under it —
 * `countItems`' own rule in `items.ts`, *a count that disagrees with the rows under it is worse
 * than no count*, on the offers side.
 *
 * It exists because the agent API states a full `total` on every list (#706): an agent handed
 * twenty-five rows and no total cannot tell a page from the whole collection, so it answers
 * confidently about a slice. The screens do not need it — the offers list is an endless scroll and
 * says how many it has loaded — which is why nothing had asked for it before.
 */
export async function countOffers(
  ownerId: string,
  collectionId: string,
  filters: OfferListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return 0;
  return prisma.offer.count({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
  });
}

/**
 * The derived overlays a filter selection asks for, resolved once (#499).
 *
 * `ids` is what the page is narrowed to — undefined when neither overlay is selected, an **empty
 * array** when one is selected and matches nothing, which is a real answer and not the same as "not
 * asked". `resolved` hands the maps on so the rows can be labelled and flagged without asking for
 * the same comparison a second time.
 *
 * The platform-sale set is resolved for a **state selection** too (#501), where it is not an overlay
 * at all but the reclassification the state chips are read through — see {@link stateSelectionWhere}.
 * That is why it is returned separately from `ids`: being flagged decides which chip an offer
 * answers to, and only selecting the overlay narrows the list to the flagged ones.
 */
async function resolveOfferOverlays(
  collectionId: string,
  filters: Pick<OfferListFilters, "needsAction" | "platformSale" | "states" | "needsRefresh" | "priceReviewDue">
): Promise<{
  ids?: string[];
  /** The flagged offers, whenever anything downstream needs to tell them apart. */
  platformSoldIds?: string[];
  /** The *Needs refresh* narrowing (#1718), where it is selected. */
  refreshWhere?: Prisma.OfferWhereInput;
  resolved: {
    counts?: Map<string, number>;
    platformSales?: Map<string, UnrecordedPlatformSale>;
    refreshThresholds?: RefreshThresholds;
  };
}> {
  // The platform-sale set first, because the needs-action pass reads it as well (the sibling
  // cascade), and handing it on is what keeps one request to one comparison.
  const platformSales =
    filters.platformSale || filters.states?.length
      ? await unrecordedPlatformSales(collectionId)
      : null;
  const platformSoldIds = platformSales ? [...platformSales.keys()] : undefined;
  const counts = filters.needsAction
    ? await needsActionCounts(collectionId, undefined, platformSoldIds)
    : null;
  // **Needs action selects both problems** (#542): a live listing holding a set that sold elsewhere,
  // and a live listing whose contents no longer match the record. They are one category — a listing
  // on a marketplace that is wrong and only the collector can put right — and a second chip beside
  // the first would have split one question across two controls.
  //
  // Unioned as *ids* rather than ORed into the `where`, so everything downstream is untouched: the
  // selection still intersects with a platform-sale selection the way it always did, and an empty
  // result is still an empty result. It stays out of `needsActionCounts`, which is the *dead-copy*
  // count the rows read — drift is not a dead copy, and the row says which problem it has by which
  // badge it carries.
  const driftIds = filters.needsAction ? await listingDriftRows(collectionId) : null;
  const needsActionIds = counts
    ? [...new Set([...counts.keys(), ...(driftIds ?? []).map((r) => r.offerId)])]
    : null;
  // Only a *selected* overlay narrows the page. A state selection reads the same set, but as a
  // reclassification rather than a filter, so it must not turn into an `id: { in: … }` here.
  // *Due for a price review* (#3046): the Listing tab's own set, computed from dates, never stored.
  const reviewIds = filters.priceReviewDue ? [...(await offersDueForPriceReview(collectionId)).keys()] : null;
  const lists = [
    needsActionIds,
    filters.platformSale && platformSales ? [...platformSales.keys()] : null,
    reviewIds,
  ].filter((l): l is string[] => l !== null);
  const ids =
    lists.length === 0
      ? undefined
      : lists.reduce((a, b) => {
          const keep = new Set(b);
          return a.filter((id) => keep.has(id));
        });
  // *Needs refresh* (#1718): each platform and group holds its own threshold, so they are read and
  // turned into a `where` of dated clauses — columns all the way down, so it narrows, counts and
  // paginates like any other filter. Handed on so the rows do not read the thresholds twice.
  const refreshThresholds = filters.needsRefresh ? await readRefreshThresholds(collectionId) : null;
  return {
    ids,
    platformSoldIds,
    refreshWhere: refreshThresholds ? needsRefreshWhere(refreshThresholds, new Date()) : undefined,
    resolved: {
      counts: counts ?? undefined,
      platformSales: platformSales ?? undefined,
      refreshThresholds: refreshThresholds ?? undefined,
    },
  };
}

/** Where one offer sits in the filtered list it was opened from (#429). */
export interface OfferListNeighbours {
  previousId: string | null;
  nextId: string | null;
  /** 1-based position in the filtered list, or null when the offer is not in it at all. */
  position: number | null;
  total: number;
}

/**
 * The offer before and after this one in the list's own order (#429), under the filters the
 * collector had active — so preparing a batch is a walk through the filtered list rather than a
 * return trip to it after every offer.
 *
 * Ids only, unpaginated: it is one column over the same `where` and `orderBy` the list reads, and
 * the whole point is knowing what comes after the last row loaded so far. Reading the position out
 * of it is what makes the "3 of 12" indicator free.
 *
 * An offer that is **not** in the filtered set answers `position: null` with no neighbours — a link
 * carrying someone else's filters, or an offer that has since left them. The screen asks once and
 * keeps the answer, so advancing an offer out of its own filter does not strand the walk.
 */
export async function offerListNeighbours(
  ownerId: string,
  collectionId: string,
  offerId: string,
  filters: Pick<
    OfferListFilters,
    | "platformId"
    | "states"
    | "needsAction"
    | "includeClosed"
    | "search"
    | "searchFields"
    | "searchExact"
    | "catalogScope"
    | "bidding"
    | "endedAuction"
    | "platformSale"
    | "listingOutOfDate"
    | "needsRefresh"
    | "facebookPostNo"
  > = {}
): Promise<OfferListNeighbours> {
  await assertCollectionOwner(ownerId, collectionId);

  // The derived overlays are not columns (ADR-0013 §4, #499), so they resolve to ids first —
  // exactly as the list page and the summary bar do.
  const { ids, platformSoldIds, refreshWhere } = await resolveOfferOverlays(collectionId, filters);
  if (ids?.length === 0) {
    return { previousId: null, nextId: null, position: null, total: 0 };
  }

  const rows = await prisma.offer.findMany({
    where: offerListWhere(collectionId, filters, ids, platformSoldIds, refreshWhere),
    orderBy: OFFER_LIST_ORDER_BY,
    select: { id: true },
  });

  const index = rows.findIndex((r) => r.id === offerId);
  if (index === -1) {
    return { previousId: null, nextId: null, position: null, total: rows.length };
  }
  return {
    previousId: index > 0 ? rows[index - 1].id : null,
    nextId: index < rows.length - 1 ? rows[index + 1].id : null,
    position: index + 1,
    total: rows.length,
  };
}

/** Lifecycle order the copy's offers are listed in (#276): live listings first, terminal ones last,
 * so "where is this copy on sale right now?" is answered by the top of the popup. */
const ITEM_OFFER_RANK: Record<OfferState, number> = {
  active: 0,
  pending: 1,
  paused: 2,
  ready: 3,
  preparing: 4,
  sold: 5,
  withdrawn: 6,
};

/** What the "View offers" popup is scoped to (#276, #349): one copy, every copy of a stamp, or
 * every copy of any stamp in an issue — mirroring the read-only copies popup's targeting (#110). */
export type OfferLookupTarget =
  | { kind: "item"; itemId: string }
  | { kind: "stamp"; stampId: string }
  | { kind: "issue"; issueId: string }
  /** The copies of a checklist's stamps (#1520) — its branch on the Issues list. Exact, as an
   *  issue's are: a checklist lists the stamps it counts. */
  | { kind: "checklist"; checklistId: string };

/** The copies a target covers, as the `OfferSetItem` filter reaching them. A stamp matches
 * **exactly**, never rolled up from its variant children — the same rule the copies popup and the
 * copies-held badge follow (#348): the tree shows a child's own entry one line down, so a rollup
 * would report one listing twice. */
function offerTargetItemWhere(target: OfferLookupTarget): Prisma.OfferSetItemWhereInput {
  switch (target.kind) {
    case "item":
      return { itemId: target.itemId };
    case "stamp":
      return { item: { stampId: target.stampId } };
    case "issue":
      return {
        item: { stamp: { issueMemberships: { some: { issueId: target.issueId } } } },
      };
    case "checklist":
      return {
        item: { stamp: { checklistEntries: { some: { checklistId: target.checklistId } } } },
      };
  }
}

/** Every offer referencing a copy of the target, across all platforms and **all** states — the
 * "View offers" popup on the Copies list (#276) and on the Stamps / Issues lists (#349).
 * Unpaginated: what one stamp or issue has been listed in is a handful of offers, and the popup
 * answers a whole question rather than a page of one. Terminal offers are included (unlike the
 * offers list, which hides them by default, #245) — a sold or withdrawn listing is exactly what one
 * asks a piece's history for. */
export async function listOffersForTarget(
  ownerId: string,
  collectionId: string,
  target: OfferLookupTarget
): Promise<OfferListItem[]> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.offer.findMany({
    where: { collectionId, sets: { some: { items: { some: offerTargetItemWhere(target) } } } },
    orderBy: { createdAt: "desc" },
    select: OFFER_SELECT,
  });
  const items = await withNeedsAction(rows, collectionId, baseCurrency);
  return items.sort((a, b) => ITEM_OFFER_RANK[a.state] - ITEM_OFFER_RANK[b.state]);
}

// ── The offer behind a marketplace listing (#466) ────────────────────────────

/** The offer a marketplace listing turned out to be, as the Assistant names it on the page it is
 * standing on. Deliberately small: this answers "is this mine, and where is it here", and every
 * further question is the offer's own screen. */
export interface OfferListingMatch {
  /** The marketplace's own id this answers for, so a batch answer needs no positional matching. */
  platformOfferId: string;
  offerId: string;
  offerNo: number;
  /** What the offer is called — its stored title (#209), or the derived label while it has none. */
  title: string;
  state: OfferState;
  /** The offer's screen, **relative** to the instance. The caller is the extension, which holds a
   * base URL of its own — the one it authenticated against — so a path is both shorter and safer
   * than an absolute URL built from a `BETTER_AUTH_URL` this request never went through. */
  path: string;
  /** Which of the three threads found it, for the answer to be honest about how sure it is:
   * `listing` / `order` are Allegro's own synced ids (#467), `url` is the id recognised inside a
   * stored address. */
  matchedBy: "listing" | "order" | "url";
}

/** How many listings one lookup answers for. A page of the seller's own assortment asks about every
 * row it draws, and the collector can set that page to 1000 — so the cap is the endpoint's, not the
 * caller's, and what it drops is simply not annotated. */
export const OFFER_LISTING_LOOKUP_LIMIT = 200;

/**
 * The collection's own offers for a batch of marketplace listings, keyed on the marketplace's offer
 * ids. Unmatched ids are absent from the answer rather than present as nulls.
 *
 * Three threads, exact ones first. The sync (#467) records Allegro's id against the offer it
 * matched — on the seller's own listing (`AllegroListing`, one row per offer id) and on an order
 * line that sold it — and where either exists, the answer is Allegro's own rather than derived.
 * Everything published by hand has only `Offer.url` (#412), matched at the **address's own
 * boundaries** and never as a bare substring: an id is a run of digits, and `8795065609` sits inside
 * `18795065609`.
 *
 * That last thread is resolved **in memory** (`urlNamesPlatformOffer`) over the collection's stored
 * addresses rather than as an `OR` per id: a batch of 200 ids would otherwise be a thousand `LIKE`
 * arms, while the addresses themselves are two small columns and are read once however many
 * listings are asked about.
 *
 * Not scoped to the collection's Allegro platform (#355's setting): an offer's stored address names
 * the listing whether or not the collector has ever pointed a platform at the module, and a lookup
 * that answered nothing until a Settings tab was filled in would look broken rather than empty.
 */
export async function findOffersForListings(
  ownerId: string,
  collectionId: string,
  platformOfferIds: string[]
): Promise<OfferListingMatch[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const ids = [...new Set(platformOfferIds.filter((id) => /^\d+$/.test(id)))].slice(
    0,
    OFFER_LISTING_LOOKUP_LIMIT
  );
  if (ids.length === 0) return [];

  const collection = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { slug: true },
  });
  if (!collection) return [];

  const [listings, orderLines, addressed] = await Promise.all([
    prisma.allegroListing.findMany({
      where: { collectionId, platformOfferId: { in: ids }, offerId: { not: null } },
      select: { platformOfferId: true, offerId: true },
    }),
    prisma.allegroOrderLine.findMany({
      where: { collectionId, platformOfferId: { in: ids }, offerId: { not: null } },
      orderBy: { boughtAt: "desc" },
      select: { platformOfferId: true, offerId: true },
    }),
    // Newest first, so a relisted piece that left an older offer carrying an address ending the same
    // way lands on the current listing.
    prisma.offer.findMany({
      where: { collectionId, url: { not: null } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, url: true },
    }),
  ]);

  /** Which offer each asked-about id resolved to, and by which thread. First writer wins, so the
   *  order these are folded in is the order of preference. */
  const resolved = new Map<string, { offerId: string; matchedBy: OfferListingMatch["matchedBy"] }>();
  for (const row of listings) {
    if (row.offerId) resolved.set(row.platformOfferId, { offerId: row.offerId, matchedBy: "listing" });
  }
  for (const row of orderLines) {
    if (row.offerId && !resolved.has(row.platformOfferId)) {
      resolved.set(row.platformOfferId, { offerId: row.offerId, matchedBy: "order" });
    }
  }
  for (const id of ids) {
    if (resolved.has(id)) continue;
    const hit = addressed.find((offer) => urlNamesPlatformOffer(offer.url, id));
    if (hit) resolved.set(id, { offerId: hit.id, matchedBy: "url" });
  }
  if (resolved.size === 0) return [];

  const offers = await prisma.offer.findMany({
    where: { collectionId, id: { in: [...new Set([...resolved.values()].map((r) => r.offerId))] } },
    select: {
      id: true,
      offerNo: true,
      name: true,
      state: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const byId = new Map(offers.map((offer) => [offer.id, offer]));

  // The labeller is built once for the whole batch, and only when some offer actually needs it: a
  // collection whose offers all carry a stored title (#380) pays nothing for it.
  const labeller = offers.some((offer) => offer.name === null)
    ? await makeOfferLabeller(collectionId)
    : null;

  const matches: OfferListingMatch[] = [];
  for (const [platformOfferId, { offerId, matchedBy }] of resolved) {
    const offer = byId.get(offerId);
    if (!offer) continue;
    matches.push({
      platformOfferId,
      offerId: offer.id,
      offerNo: offer.offerNo,
      title: offerDisplayLabel(offer.name, offer.sets, labeller),
      state: offer.state as OfferState,
      path: `/c/${encodeURIComponent(collection.slug)}/offers/${offer.id}`,
      matchedBy,
    });
  }
  return matches;
}

/** Distinct platforms that currently have at least one offer, for the list-screen filter and the
 * new-offer dialog's derived-currency lock (#196) and price fallback (#362), so it carries each
 * platform's fixed currency and default asking price. */
export async function listOfferPlatforms(
  ownerId: string,
  collectionId: string
): Promise<
  {
    id: string;
    name: string;
    platformCurrency: string | null;
    /** The platform's fallback starting price for a new auction (#362/#449), or null — what the
     *  dialog pre-fills the opening figure with. */
    defaultStartingPrice: string | null;
    /** How a new offer here is sold by default (#449), or null for "no preference" — what the new-
     *  offer dialog pre-selects, for the same reason it carries the default price. */
    defaultListingType: string | null;
    /** The Assistant module that knows this platform's sale form (#406), or null where it is listed
     *  by hand. It rides with the platform because the listing workspace asks it of the platform it
     *  is posting to — whether to offer **List via Assistant** at all (#407). */
    platformModule: string | null;
  }[]
> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.offer.findMany({
    where: { collectionId },
    select: {
      platform: {
        select: {
          id: true,
          name: true,
          platformCurrency: true,
          defaultStartingPrice: true,
          defaultListingType: true,
          platformModule: true,
        },
      },
    },
    distinct: ["platformId"],
    orderBy: { platform: { name: "asc" } },
  });
  return rows.map((r) => ({
    ...r.platform,
    defaultStartingPrice: r.platform.defaultStartingPrice?.toFixed(2) ?? null,
  }));
}

export interface OfferFilterCounts {
  /** Offers per state, within the selected platform. States with no offers are absent. */
  states: Partial<Record<OfferState, number>>;
  /** Flagged offers within the selected platform — **both** problems the chip selects (#542): a set
   * that sold elsewhere (ADR-0013 §4) and a live listing changed since it was posted. */
  needsAction: number;
  /** Ended auctions with a bid on them, waiting to be resolved (#490), within the selected
   * platform. Like `needsAction` it is an overlay rather than a state, so it ignores the state
   * chips' selection and its own. */
  endedAuction: number;
  /** Listings sold on a connected platform with no sale recorded here (#499), within the selected
   * platform. An overlay too, so counted on the same terms. */
  platformSale: number;
  /** Active quick buys past their platform's refresh threshold (#1718), within the selected
   * platform — an overlay across the state chips, counted on the same terms. */
  needsRefresh: number;
  /** Offers per platform, under the selected state / needs-action / show-closed choice. */
  platforms: Record<string, number>;
  /** Total across platforms — the "All platforms" option. */
  total: number;
}

/**
 * Counts for the offer list's filter controls (#332), computed **faceted**: every control's count
 * ignores its own dimension and respects the others. So the state chips (and "Needs action") are
 * counted within the selected platform, and each platform option is counted under the selected
 * state — each count is what you would get by clicking that control, not what the list shows now.
 *
 * The needs-action facet can't be a DB `where` (ADR-0013 §4), so it is derived in memory from the
 * collection's `active` offers, exactly as the needs-action list page does.
 *
 * The search box (#465) is not a facet of its own — it has no control to count — so it narrows
 * *every* count, which is what makes the badges describe the searched set rather than the whole
 * collection.
 */
export async function offerFilterCounts(
  ownerId: string,
  collectionId: string,
  filters: Pick<
    OfferListFilters,
    | "platformId"
    | "states"
    | "needsAction"
    | "includeClosed"
    | "search"
    | "searchFields"
    | "searchExact"
    | "catalogScope"
    | "bidding"
    | "endedAuction"
    | "platformSale"
  > = {}
): Promise<OfferFilterCounts> {
  await assertCollectionOwner(ownerId, collectionId);

  const searchWhere = filters.search?.trim()
    ? offerSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact)
    : null;
  // A search is the one narrowing the derived facet cannot express, `needsActionRows` reading its
  // own SQL rather than a `where` (ADR-0013 §4). So it is resolved to ids first and handed in as
  // the scope that read already takes — no search matches means an empty scope, not an open one.
  const searchIds = searchWhere
    ? (
        await prisma.offer.findMany({
          where: { collectionId, ...searchWhere },
          select: { id: true },
        })
      ).map((r) => r.id)
    : undefined;

  // The needs-action facet comes back already grouped by platform, so both the chip's own count
  // (within the selected platform) and the platform facet under a needs-action selection are read
  // off the same few flagged rows — no id list travels back into a `where`.
  const [flagged, drifted, byState, byPlatform, endedAuction, platformSales, needsRefresh] = await Promise.all([
    needsActionRows(collectionId, searchIds),
    // The other half of what *Needs action* selects (#542). Read as its own small set rather than
    // folded into the SQL above: that query is about dead copies, and drift is not one.
    listingDriftRows(collectionId, searchIds),
    prisma.offer.groupBy({
      by: ["state"],
      where: {
        collectionId,
        ...(filters.platformId ? { platformId: filters.platformId } : {}),
        ...(searchWhere ?? {}),
      },
      _count: { _all: true },
    }),
    // The platform facet respects the state choice the same way the list does: an explicit state
    // wins, otherwise closed offers are counted only when the user opted in (#245). A needs-action
    // selection is not a state, so it is served from `flagged` instead of this query.
    filters.needsAction
      ? Promise.resolve(null)
      : prisma.offer.groupBy({
          by: ["platformId"],
          where: {
            collectionId,
            ...(searchWhere ?? {}),
            ...(filters.states?.length
              ? { state: { in: filters.states } }
              : filters.includeClosed
                ? {}
                : { state: { notIn: [...CLOSED_OFFER_STATES] } }),
          },
          _count: { _all: true },
        }),
    // The ended-auction chip's own count (#490): its own selection ignored like every facet's, and
    // the state chips' too — it is an overlay across states, exactly as "Needs action" is.
    prisma.offer.count({
      where: {
        collectionId,
        ...(filters.platformId ? { platformId: filters.platformId } : {}),
        ...(searchWhere ?? {}),
        AND: endedAuctionWhere(new Date()),
      },
    }),
    // …and the sold-on-platform chip's (#499), which is a resolved id set rather than a `where`, so
    // it is narrowed here by the platform and the search the same way every other facet is.
    unrecordedPlatformSales(collectionId),
    // …and *Needs refresh* (#1718), over the `where` the filter itself reads.
    readRefreshThresholds(collectionId).then((thresholds) =>
      prisma.offer.count({
        where: {
          collectionId,
          ...(filters.platformId ? { platformId: filters.platformId } : {}),
          ...(searchWhere ?? {}),
          AND: [needsRefreshWhere(thresholds, new Date())],
        },
      })
    ),
  ]);

  const platformSaleIds = [...platformSales.keys()];
  // Grouped rather than counted (#501): the chip's own badge is the total, and the per-state split is
  // what moves each flagged offer out of the state it is still stored in and into `sold`.
  const platformSoldByState =
    platformSaleIds.length === 0
      ? []
      : await prisma.offer.groupBy({
          by: ["state"],
          where: {
            collectionId,
            id: { in: platformSaleIds },
            ...(filters.platformId ? { platformId: filters.platformId } : {}),
            ...(searchWhere ?? {}),
          },
          _count: { _all: true },
        });
  const platformSale = platformSoldByState.reduce((n, row) => n + row._count._all, 0);

  const states: Partial<Record<OfferState, number>> = {};
  for (const row of byState) {
    if (isOfferState(row.state)) states[row.state] = row._count._all;
  }
  // A listing the marketplace has already sold is counted as **sold** (#501), whatever its stored
  // state still says — recording the sale is what moves the state, and until that happens the chips
  // would otherwise go on calling it active. `unrecordedPlatformSales` is scoped to open offers, so
  // no row is ever moved out of `sold` into itself.
  for (const row of platformSoldByState) {
    if (!isOfferState(row.state) || row.state === "sold") continue;
    states[row.state] = (states[row.state] ?? 0) - row._count._all;
    if (states[row.state] === 0) delete states[row.state];
    states.sold = (states.sold ?? 0) + row._count._all;
  }

  // What the *Needs action* chip selects, as one set (#542): a listing holding a set that sold
  // elsewhere, or a listing changed since it was posted. Deduplicated by offer, because an offer can
  // easily be both — removing the set that sold elsewhere is itself a change to a live listing — and
  // counting it twice would make the badge disagree with the list it opens.
  const needingAction = new Map<string, string>();
  for (const row of [...flagged, ...drifted]) needingAction.set(row.offerId, row.platformId);

  const platforms: Record<string, number> = {};
  let total = 0;
  if (byPlatform) {
    for (const row of byPlatform) {
      platforms[row.platformId] = row._count._all;
      total += row._count._all;
    }
  } else {
    for (const platformId of needingAction.values()) {
      platforms[platformId] = (platforms[platformId] ?? 0) + 1;
      total += 1;
    }
  }

  return {
    states,
    needsAction: filters.platformId
      ? [...needingAction.values()].filter((p) => p === filters.platformId).length
      : needingAction.size,
    endedAuction,
    platformSale,
    needsRefresh,
    platforms,
    total,
  };
}

// ── Summary bar (#317) ───────────────────────────────────────────────────────

/** What the offer list's summary bar shows over the currently filtered offers (#317): the asking
 * value it leads with, and — behind the expander — the catalog value and purchase cost of the
 * copies those offers hold, so "what am I asking" can be read against "what is it worth" and "what
 * did it cost me". */
export interface OffersSummary extends Omit<OffersAskingSummary, "platforms"> {
  /** Catalog value + cost basis over the copies under these offers, **deduplicated**: a copy listed
   * on two platforms is one piece of stock and is valued once, unlike `itemCount`. */
  holdings: HoldingsSummary;
  /** The same three figures per platform, largest asking value first. The catalog/cost columns are
   * deduplicated within each platform, so a copy listed on two of them contributes to both — the
   * platform rows answer "what is on this marketplace", and they do not sum to the total. */
  platforms: OffersSummaryPlatform[];
}

export interface OffersSummaryPlatform extends Omit<OfferPlatformTotal, "itemIds"> {
  holdings: HoldingsSummary;
}

/**
 * Aggregate figures for the offer list's summary bar (#317), over exactly the offers the list is
 * showing — same platform / state / needs-action / show-closed filters, resolved through the same
 * `where`. It deliberately re-reads the whole filtered set rather than summing the loaded pages:
 * a total that grows as you scroll is worse than no total.
 *
 * Rates are fetched once per distinct currency and handed to the pure aggregator; a lookup failure
 * (offline, no cache) leaves those offers counted as unconvertible rather than failing the bar,
 * matching how the list's own per-row conversion degrades (#208).
 */
export async function offersSummary(
  ownerId: string,
  collectionId: string,
  filters: Pick<
    OfferListFilters,
    | "platformId"
    | "states"
    | "needsAction"
    | "includeClosed"
    | "search"
    | "searchFields"
    | "searchExact"
    | "catalogScope"
    | "bidding"
    | "endedAuction"
    | "platformSale"
    | "listingOutOfDate"
    | "needsRefresh"
    | "facebookPostNo"
  > = {}
): Promise<OffersSummary> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);

  // The derived overlays are not columns (ADR-0013 §4, #499), so they resolve to ids first — exactly
  // as the list page does. Nothing matching means an empty slice, not an unfiltered one.
  const { ids, resolved, refreshWhere } = await resolveOfferOverlays(collectionId, filters);
  if (ids?.length === 0) {
    return {
      ...aggregateOfferAsking([], baseCurrency, new Map()),
      holdings: await getHoldingsValuationForItems(collectionId, []),
      platforms: [],
    };
  }

  // What has already sold on its platform (#501), so the bar can hold it out of the asking value
  // and state it on a line of its own. Reused from the overlay pass when the collector is filtering
  // by it, rather than asking for the same comparison twice.
  const platformSales = resolved.platformSales ?? (await unrecordedPlatformSales(collectionId));

  const offers = await prisma.offer.findMany({
    where: offerListWhere(collectionId, filters, ids, [...platformSales.keys()], refreshWhere),
    select: {
      id: true,
      platformId: true,
      price: true,
      currency: true,
      platform: { select: { name: true } },
      sets: { select: { items: { select: { itemId: true } } } },
    },
  });

  const rows: OfferSummaryRow[] = offers.map((o) => ({
    platformId: o.platformId,
    platformName: o.platform.name,
    price: o.price.toFixed(2),
    currency: o.currency,
    setCount: o.sets.length,
    itemIds: o.sets.flatMap((s) => s.items.map((i) => i.itemId)),
    platformSold: platformSales.has(o.id),
  }));

  const currencies = [...new Set(rows.map((r) => r.currency).filter((c) => c !== baseCurrency))];
  const rates = new Map<string, number>();
  if (currencies.length > 0) {
    try {
      for (const [currency, { rate }] of await getOrFetchRates(
        collectionId,
        baseCurrency as BaseCurrency,
        currencies
      )) {
        rates.set(currency, rate);
      }
    } catch {
      // Leave `rates` empty: those offers land in `unconvertibleCount`, which is the honest answer.
    }
  }

  const { platforms, ...asking } = aggregateOfferAsking(rows, baseCurrency, rates);

  // One valuation pass covers the total and every platform slice: the groups overlap (a copy listed
  // on two marketplaces belongs to both), and valuing each slice on its own would price it twice.
  const TOTAL = "";
  const holdingsByGroup = await getHoldingsValuationByGroup(collectionId, [
    // Over the same offers the asking value is read from, so the three figures on the bar describe
    // one set: an offer already sold on its platform is out of all of them (#501).
    {
      key: TOTAL,
      itemIds: [...new Set(rows.filter((r) => !r.platformSold).flatMap((r) => r.itemIds))],
    },
    ...platforms.map((p) => ({ key: p.platformId, itemIds: p.itemIds })),
  ]);

  return {
    ...asking,
    holdings: holdingsByGroup.get(TOTAL)!,
    // `itemIds` is the aggregator's handoff to the valuation above, not something the bar renders,
    // so it is dropped rather than shipped to the client.
    platforms: platforms.map((p) => {
      const { itemIds, ...rest } = p;
      void itemIds;
      return { ...rest, holdings: holdingsByGroup.get(p.platformId)! };
    }),
  };
}

// ── Bulk listing workspace (#322) ────────────────────────────────────────────

/** The offer's sets as the workspace reads them: the label select every offer list uses, plus each
 * copy's area links and issued year for the area/year grouping, and the two values the listing
 * preconditions are judged on (#406) — the stamp's Colnect item-ID and the copy's condition. */
const LISTING_SETS_SELECT = {
  id: true,
  title: true,
  // Whose offer the set belongs to, for the **hand-picked listing variant** an offer may record
  // (`OfferListedVariant`): the derivation is asked over as many offers' sets as the caller holds at
  // once, so each set has to say which offer's choices apply to it.
  offerId: true,
  items: {
    select: {
      itemId: true,
      sortOrder: true,
      item: {
        select: {
          stampId: true,
          conditionId: true,
          // The rest of the valuation key (#616): an unknown-variant umbrella is listed under the
          // variant that is cheapest at *this* copy's condition, certificate and format.
          certificateStatusId: true,
          formatId: true,
          // The abbreviation rides along for the Items card's condition chip: the chip resolves its
          // colour from the dictionary but is handed its own text, and a row says it in the short
          // form the rest of the app's row chips use.
          condition: { select: { name: true, abbreviation: true } },
          // Whether the copy is its umbrella's main type (#2873), which takes the derivation away.
          asMainType: true,
          stamp: {
            select: {
              // The label select already carries the area links the grouping needs (#379).
              ...STAMP_LABEL_SELECT.stamp.select,
              issuedYear: true,
              issueFormatId: true,
              colnectId: true,
              // Whether the stamp is an umbrella at all, which is what makes the derivation apply.
              canBeMainType: true,
              variants: { select: VARIANT_FLAG_SELECT },
            },
          },
          // …or whether the copy is one of several candidates (#1651), which always does.
          candidates: { select: { stampId: true } },
          // Every stamp the copy carries, for the issue-format filter (#2440): a several-stamp piece
          // matches on any of them. An ordinary copy has its one entry.
          stamps: { select: { stamp: { select: { issueFormatId: true } } } },
        },
      },
    },
  },
  saleLines: { select: { id: true }, take: 1 },
} as const;

/** One `ready` offer as the bulk listing workspace lists it: enough for the collapsed line, for
 * grouping, and for the caps the platform will refuse on (#636). The posting kit itself — the texts
 * as they are *rendered*, and the photos — is still read per card through the offer detail
 * (#266/#267) and photo-plan (#311) endpoints when the card is expanded, so opening the screen on a
 * big batch does not pay for a kit nobody has looked at. */
export interface ListingWorkspaceOffer {
  id: string;
  name: string | null;
  label: string;
  price: string;
  currency: string;
  baseCurrency: string;
  priceBase: string | null;
  setCount: number;
  itemCount: number;
  /** How many images the last generation run stored — what there is to upload right now. */
  photoCount: number;
  /** The generation job's state (#311), so a card can say "never generated" or "failed" without
   * loading the whole plan. */
  photoStatus: OfferPhotoGenerationStatus;
  /** The listing URL, when one was already recorded (an offer can be re-listed, and the activate
   * prompt should not start blank on the second pass). */
  url: string | null;
  /** The distinct (area, year) pairs across the offer's copies, for the grouping and the rail
   * (`listing-groups.ts`). One entry when every copy agrees. */
  areaYears: OfferAreaYear[];
  /** Per copy, the issue formats of the stamps it carries (#2440; null an ordinary stamp) — what
   *  the workspace's issue-format filter reads (`listing-groups.ts`). */
  copyIssueFormats: (string | null)[][];
  /** Why this offer cannot be listed as it stands: the Assistant's own preconditions (#406) — the
   * same evaluation the listing-kit endpoint refuses on (#405), so the card and the endpoint can
   * never disagree — and the platform's listing-text caps (#636), which apply on every platform,
   * Assistant or not. The preconditions say nothing about posting the listing **by hand**, and
   * Publish stays open for them, because a collector typing the form in themselves is exactly who
   * fills a gap the Assistant cannot. A text over the cap is not that kind of gap: the platform
   * refuses it whoever types it, and on Delcampe it refuses the whole uploaded batch with it. */
  blockers: ListingCardBlocker[];
}

/**
 * Every `ready` offer on one platform, for the bulk listing workspace (#322). Unpaginated on
 * purpose: this is one posting session's worth of work, the caller groups and filters it client-side
 * for instant facets (as the compose picker does), and a `ready` batch is bounded by how many
 * listings a person is about to type in by hand.
 *
 * A copy's **area** is its stamp's primary area link, falling back to any link when none is marked
 * primary — a stamp can sit in several areas, and the grouping needs the one it is filed under, not
 * a set that would make every such offer Mixed. Its **year** is `stamp.issuedYear`, the same year the
 * inventory list filters on (#142).
 */
export async function listReadyOffersForListing(
  ownerId: string,
  collectionId: string,
  platformId: string
): Promise<ListingWorkspaceOffer[]> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  // Which Assistant module, if any, can post to this platform (#406). It decides whether the listing
  // preconditions are asked at all: they are that module's own rules, and reporting "no Colnect
  // item-ID" on a Delcampe batch is noise about a form nobody is going to fill from here.
  const platform = await prisma.platform.findFirst({
    where: { id: platformId, collectionId },
    select: {
      platformModule: true,
      // The platform's own listing-text caps (#403), read live like every other surface that counts
      // against them (#310) — which is what makes a cap tightened in Settings reach a batch that was
      // marked ready under the old one (#636).
      maxTitleLength: true,
      maxDescriptionLength: true,
      maxPrivateNoteLength: true,
    },
  });
  const platformModule = platform?.platformModule ?? null;
  const textLimits: PlatformTextLimits = {
    maxTitleLength: platform?.maxTitleLength ?? null,
    maxDescriptionLength: platform?.maxDescriptionLength ?? null,
    maxPrivateNoteLength: platform?.maxPrivateNoteLength ?? null,
  };
  const rows = await prisma.offer.findMany({
    where: { collectionId, platformId, state: "ready" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      // The two long texts are read for the **batch** (#636) — against the note above, and for its
      // own reason: what the caps refuse has to be known before a file is assembled from forty
      // offers, not when the card carrying one of them is expanded.
      description: true,
      privateNote: true,
      url: true,
      price: true,
      currency: true,
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      photoEntries: { select: { id: true } },
      photoGeneration: { select: { status: true } },
    },
  });

  // Both lookups are loaded **once for the whole batch** (#404): a posting session is dozens of
  // offers over one collection's areas and a handful of conditions. The condition map is not read at
  // all where no module asks for it.
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    usesPlatformConditions(platformModule)
      ? loadColnectConditionMap(collectionId)
      : new Map<string, string>(),
  ]);
  // …and so is the item-ID derivation (#616): one pass over every copy of the batch, rather than one
  // valuation per offer. It needs the labeller, hence the second step.
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    rows.flatMap((row) => row.sets),
    platformModule,
    labeller
  );
  const items: ListingWorkspaceOffer[] = rows.map((row) => ({
    id: row.id,
    // Both names rather than `offerDisplayLabel` (#1024) — `listing-offer-card.tsx` composes
    // `name ?? label` for the card's heading and prints the title again, on its own, in the
    // **Title** field the platform's cap is counted against. One flattened string could not do
    // both: the card would stop being able to say *no title yet*.
    name: row.name,
    label: labeller.offer(row.sets),
    price: row.price.toFixed(2),
    currency: row.currency,
    baseCurrency,
    priceBase: null, // filled below, like every other offer list (#208)
    setCount: row.sets.length,
    itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
    photoCount: row.photoEntries.length,
    photoStatus: (row.photoGeneration?.status as OfferPhotoGenerationStatus) ?? "none",
    url: row.url,
    areaYears: distinctAreaYears(row.sets),
    copyIssueFormats: row.sets.flatMap((set) =>
      set.items.map(({ item }) => [
        item.stamp.issueFormatId,
        ...item.stamps.map((entry) => entry.stamp.issueFormatId),
      ])
    ),
    blockers: [
      ...listingBlockersFor(row.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
      ...evaluateListingTextLimits(row, textLimits),
    ],
  }));

  await attachBasePrices(collectionId, baseCurrency, items);
  return items;
}

// ── The Prepare screen (#1894) ────────────────────────────────────────────────────────────────────

/** One picture on a Prepare row (#1894): a generated listing image once the offer has any, and until
 *  then each copy's own first photo — the stamps the price is being set for. */
export interface PreparePicture {
  photoId: string;
  label: string;
}

/**
 * One `preparing` offer as the Prepare screen lists it (#1894): what it holds, the price table's
 * figures (#1829/#1839/#1843) read by the same computation the offer's own screen reads, its stated
 * price, and what still stands between it and Ready.
 */
/** What a Prepare row's price table says of its sets' cost beside the figure (#1736, #2333): whether it
 *  leans on an estimate or includes opening values, and the copies it is still missing, by why. */
export interface PrepareSetsTotals {
  setCount: number;
  /** The copies on the offer's sets, held or not — a cost with none says *no copies* (#2436). */
  copyCount: number;
  costEstimated: boolean;
  costOpening: boolean;
  costGaps: CostGaps;
}

export interface PrepareOffer {
  id: string;
  offerNo: number;
  /** `preparing`, or `ready` on the Listing screen's Ready tab (#2811) and a post's Ready lots. */
  state: OfferState;
  /** The listing URL already recorded, which *Publish…* starts from (#399). */
  url: string | null;
  /** The listing photos are being rendered right now (#311) — the row is asked again until done. */
  photosRendering: boolean;
  /** The stored listing title, or null — the row composes `name ?? label` (#1024). */
  name: string | null;
  label: string;
  platformId: string;
  platformName: string;
  facebookGroupId: string | null;
  facebookGroupName: string | null;
  listingType: OfferListingType;
  /** The asking price of a quick buy; `0.00` while it has none. */
  price: string;
  /** What an auction opens at — the figure the seller states on one (#449); null when unset. */
  startingPrice: string | null;
  currency: string;
  baseCurrency: string;
  setCount: number;
  itemCount: number;
  platformMinimumPrice: string | null;
  suggestedPrice: string | null;
  suggestedEstimate: OfferPriceFigureSummary["suggestedEstimate"];
  /** No Estimated, but some set is partial (#3047): what its stamps with an estimate come to. */
  estimatePartial: OfferPriceFigureSummary["estimatePartial"];
  /** Copies with no catalogue price (#3052) — while any, no pricing strategy prices the offer. */
  noCataloguePriceCount: number;
  catalogNames: string[];
  catalogPrice: string | null;
  catalogUnpricedSets: number;
  catalogFaultReducedCount: number;
  /** Copies behind the catalogue figure read from an older catalogue edition (#3070), of how many. */
  catalogOlderEditionCount: number;
  catalogPricedCopies: number;
  catalogFullPrice: string | null;
  marketPrice: { amount: string; valuedSets: number; copies: number; noEvidenceCopies: number } | null;
  marketUnconvertible: boolean;
  /** Market brought to today by the price trend (#2461); null when no trend applies. */
  marketTrendPrice: OfferPriceFigureSummary["marketTrendPrice"];
  costPrice: string | null;
  costUnconvertible: boolean;
  setsTotals: PrepareSetsTotals;
  pictures: PreparePicture[];
  /** {@link pictures} are the offer's generated listing images rather than the copies' photos. */
  picturesGenerated: boolean;
  /** The ready gate's reasons (#418), the same evaluation the offer's own screen disables **Mark
   *  ready** on — the photo half included, which *Mark ready* fixes by generating (#1893). The
   *  missing price is the screen's own to say, from the price it shows. */
  readyBlockers: ReadyBlocker[];
  readyAfterPhotos: boolean;
  readyAfterPhotosRefusal: string | null;
  /** The covers as the offer's Photos card counts them (#1665) — whether a Ready lot of a post offers
   *  its walk (#2114). */
  covers: OfferPhotoCoverState;
  /** Every copy the offer holds, set by set in the offer's own order — the order the row's expanded
   *  copies are drawn in (#1941). */
  itemIds: string[];
  /** The conditions those copies are in, each with its count, in dictionary order (#1941). */
  conditions: OfferConditionCount[];
  /** The entity translations missing behind the title, in the platform's listing language — only
   *  while the title follows its template ({@link offersPrintedTextGaps}); a hand-written title
   *  holds none of the template's names (#1941). */
  titleTranslations: { language: string | null; gaps: TitleFallback[] };
  /** The Colnect market card's content (#2454), on an offer on Colnect only — what the row's market
   *  line is drawn from (#2808). Nothing is read for it: a read is the collector's to ask for. */
  colnectMarket: OfferColnectMarket | null;
  /** Colnect's market page for the offer's first stamp linked to Colnect, in the offer's condition
   *  (#2848) — a row's quick way there, opened by the collector's click only. */
  colnectMarketUrl: string | null;
  /** How many rows the offer's Items card has (`stamp × condition`, #423) — 0 where the platform
   *  lists by category or the offer holds nothing, and the row then offers no Items window (#2810). */
  platformItemCount: number;
  /** The ancestors whose Colnect item some of the offer's stamps are listed under **as their parent
   *  item** (#3053), named once each — the row's chip *Colnect: parent item*. Empty on most offers. */
  colnectParentItems: string[];
  /** The price review (#3046): which strategy set the current price (null: typed, or set before
   *  strategies were remembered), the two dates, and — on a live Colnect offer whose platform has a
   *  period — whether it is due and whether its Colnect read is fresh enough to review on. */
  pricing: PrepareOfferPricingRecord;
}

/** What a Listing row knows of how its price was set and reviewed (#3046). */
export interface PrepareOfferPricingRecord {
  strategyId: string | null;
  strategyName: string | null;
  /** ISO; when the stated price last changed, else the listing date, else creation. */
  priceSetAt: string;
  priceReviewedAt: string | null;
  /** The platform's significance threshold in %; null counts every move. */
  thresholdPct: number | null;
  /** The live listing no longer matches the offer (#542) — an update is already waiting. */
  listingOutOfDate: boolean;
  /** Null unless the offer is live on Colnect and its platform has a review period. */
  review: {
    due: boolean;
    reason: PriceReviewReason | null;
    /** ISO; since when it is due. */
    dueSince: string | null;
    /** ISO; when the period runs out. */
    periodDueAt: string | null;
    /** The stored Colnect read is late enough to review on. */
    readFresh: boolean;
  } | null;
}

export interface PrepareOfferFilters {
  platformId?: string;
  facebookGroupId?: string;
  /** The area selection, already expanded to its subtree on the client (`resolveAreaFilterIds`). An
   *  offer matches when **every** copy's stamp is filed in it — the bulk listing workspace's rule
   *  (#322), so a narrowed sitting never holds a listing that is half from somewhere else. */
  areaIds?: string[];
  /** Only offers whose stated price is not set yet. */
  noPrice?: boolean;
  /** Only offers every stamp of which has its catalogue item-ID (`linked`), or those with a stamp
   *  still without one (`missing`) — the ready gate's `missing-catalog-id`, the row's *N unlinked*
   *  chip (#2810). */
  links?: "linked" | "missing";
  /** Only offers on Colnect whose Colnect price is in this state (#3041) — the state a pricing
   *  strategy reads (`colnectPricingFacts`), asked of every offer the other filters hold. */
  colnect?: ListingColnectFilter;
  /** Which states the page holds (#2811): the Listing screen's Preparing / Ready / Both tabs.
   *  `preparing` alone when not given — the Prepare screen's own question. */
  states?: readonly OfferState[];
  /** The *Price review* tab (#3046): the live Colnect offers due for a price review — the states
   *  are then the live ones. `reason` narrows to why they are due, `read` to whether their Colnect
   *  read is fresh enough to review on. Overrides `states` and `listable`. */
  review?: { reason?: PriceReviewReason; read?: "fresh" | "stale" };
  /** The *Ready for listing* tab (#2822): the Ready offers and the Preparing ones that could be
   *  listed now ({@link offersListableNow}). Overrides `states`. */
  listable?: boolean;
  /** The rail's year value (`list-area-year-filter.ts`: one year, `none`, or a span). An offer matches
   *  when **every** copy's stamp is of it — the bulk listing workspace's rule (#322), like the area. */
  year?: string;
  offset?: number;
  pageSize?: number;
}

/** The states the Listing screen shows (#2811): what is still being prepared and what is ready to post. */
export type PrepareListState = "preparing" | "ready";
export const PREPARE_LIST_STATES: readonly PrepareListState[] = ["preparing", "ready"];

/** How many offers a Prepare page holds — what one screen shows. */
const PREPARE_PAGE_SIZE = 25;

const PREPARE_SETS_SELECT = {
  ...LISTING_SETS_SELECT,
  items: {
    select: {
      ...LISTING_SETS_SELECT.items.select,
      item: {
        select: {
          ...LISTING_SETS_SELECT.items.select.item.select,
          // The COST (#1736): whether the copy's cost is still pending on an open lot.
          costBasis: true,
          lotId: true,
          lot: { select: { status: true, price: true, purchase: { select: { kind: true } } } },
          disposedAt: true,
          deliveryState: true,
          // The row's pictures until the offer has generated images of its own.
          photos: { select: { id: true, role: true, sortOrder: true } },
          // The row's condition chips (#1941), in the dictionary's order.
          condition: { select: { name: true, abbreviation: true, sortOrder: true } },
          // A copy that is one of several candidates (#1651) is labelled by them.
          candidates: { select: { stampId: true, stamp: STAMP_LABEL_SELECT.stamp } },
        },
      },
    },
  },
} as const;

const PREPARE_OFFER_SELECT = {
  id: true,
  offerNo: true,
  name: true,
  // The two long texts, for the platform's caps (#636) — part of the ready gate.
  description: true,
  privateNote: true,
  platformId: true,
  facebookGroupId: true,
  facebookGroup: { select: { name: true } },
  listingType: true,
  price: true,
  startingPrice: true,
  currency: true,
  readyAfterPhotosAt: true,
  readyAfterPhotosRefusal: true,
  state: true,
  url: true,
  photoGeneration: { select: { status: true } },
  // The last Colnect market read (#2454), drawn on the row (#2808).
  colnectMarketRead: true,
  colnectMarketReadAt: true,
  // The price review (#3046).
  priceSetAt: true,
  priceReviewedAt: true,
  listingDate: true,
  createdAt: true,
  listingContentChangedAt: true,
  pricingStrategy: { select: { id: true, name: true, definitionChangedAt: true } },
  platform: {
    select: {
      name: true,
      platformModule: true,
      minimumPrice: true,
      marketPriceStep: true,
      priceReviewDays: true,
      priceReviewThresholdPct: true,
      maxTitleLength: true,
      maxDescriptionLength: true,
      maxPrivateNoteLength: true,
    },
  },
  photoEntries: { select: { photoId: true, side: true }, orderBy: { sortOrder: "asc" } },
  sets: { select: PREPARE_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} satisfies Prisma.OfferSelect;

type PrepareOfferRow = Prisma.OfferGetPayload<{ select: typeof PREPARE_OFFER_SELECT }>;

/** The Prepare screen's `where`: the collection's offers in the asked states (`preparing` unless the
 *  Listing screen asks for Ready too, #2811), narrowed by its filters. */
function prepareOfferWhere(collectionId: string, filters: PrepareOfferFilters): Prisma.OfferWhereInput {
  const and: Prisma.OfferWhereInput[] = [];
  if (filters.areaIds?.length) {
    const inArea = { stampAreaLinks: { some: { collectionAreaId: { in: filters.areaIds } } } };
    // Every copy inside the selection, and at least one copy — an empty offer is in no area.
    and.push(
      { sets: { some: { items: { some: {} } } } },
      { sets: { every: { items: { every: { item: { stamp: inArea } } } } } }
    );
  }
  if (filters.noPrice) {
    // The figure the seller states (#449): a quick buy's asking price, an auction's starting price.
    and.push({
      OR: [
        { listingType: { not: "auction" }, price: { lte: 0 } },
        { listingType: "auction", OR: [{ startingPrice: null }, { startingPrice: { lte: 0 } }] },
      ],
    });
  }
  const year = readYearSelection(filters.year);
  if (year.kind !== "all") {
    const issuedYear: Prisma.IntNullableFilter =
      year.kind === "none"
        ? { equals: null }
        : year.kind === "year"
          ? // `not: null` too: under `every`, a copy with no year must count as outside it, and a
            // bare comparison with NULL is neither true nor false.
            { equals: year.year, not: null }
          : {
              not: null,
              ...(year.from !== null ? { gte: year.from } : {}),
              ...(year.to !== null ? { lte: year.to } : {}),
            };
    // Every copy of that year, and at least one copy — an empty offer has no year.
    and.push(
      { sets: { some: { items: { some: {} } } } },
      { sets: { every: { items: { every: { item: { stamp: { issuedYear } } } } } } }
    );
  }
  const states = filters.states?.length ? filters.states : (["preparing"] as const);
  return {
    collectionId,
    state: { in: [...states] },
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.facebookGroupId ? { facebookGroupId: filters.facebookGroupId } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

/**
 * The collection's `preparing` offers for the Prepare screen (#1894), a page at a time, in the
 * Offers list's own order.
 *
 * Paginated rather than read whole like the bulk listing workspace's `ready` batch (#322): a bulk
 * generation (#1287) leaves hundreds of offers in Preparing, and every row here costs a valuation and
 * a photo-plan read.
 */
export async function listPreparingOffers(
  ownerId: string,
  collectionId: string,
  filters: PrepareOfferFilters = {}
): Promise<{
  items: PrepareOffer[];
  nextCursor: string | null;
  counts?: PrepareStateCounts;
  yearFacets?: ListingYearFacet[];
}> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? PREPARE_PAGE_SIZE;
  const offset = filters.offset ?? 0;
  // Every filter but the state, so the first page can count each tab (#2811); and every filter but
  // the year, so it can count the year rail's facets (#2814) — each facet drops its own dimension.
  // The Price review tab (#3046) holds live offers, every other tab offers being prepared.
  const review = filters.review;
  const allStates: readonly OfferState[] = review ? PRICE_REVIEW_STATES : PREPARE_LIST_STATES;
  const noYear = prepareOfferWhere(collectionId, { ...filters, year: undefined, states: allStates });
  let links: Prisma.OfferWhereInput = {};
  if (filters.links) {
    const missing = await offersMissingCatalogIds(collectionId, noYear);
    links = { id: filters.links === "missing" ? { in: [...missing] } : { notIn: [...missing] } };
  }
  // The Colnect price state (#3041), like the links: not a column, so asked of every offer the other
  // filters hold, and narrowed to by id.
  if (filters.colnect) {
    const states = await offersColnectStates(collectionId, { AND: [noYear, links] });
    links = { AND: [links, { id: { in: offersInColnectState(states, filters.colnect) } }] };
  }
  const anyState: Prisma.OfferWhereInput = {
    AND: [prepareOfferWhere(collectionId, { ...filters, states: allStates }), links],
  };
  const states = filters.states?.length ? filters.states : (["preparing"] as const);
  // The offers due for a price review under the filters (#3046): its tab's rows, and its count.
  const due = review ? await offersDueForPriceReview(collectionId, { AND: [noYear, links] }) : null;
  // Ready for listing (#2822): Ready, or Preparing with nothing but the photos in the way. Asked
  // without the year so the rail's facets can count over the same set.
  // A Ready offer one of whose stamps has lost its catalogue price since is not listable either (#3052).
  const readyWithoutPrice =
    !due && filters.listable
      ? await offersMissingCataloguePrice(collectionId, { AND: [noYear, links, { state: "ready" }] })
      : new Set<string>();
  const inTab: Prisma.OfferWhereInput = due
    ? {
        id: {
          in: [...due]
            .filter(
              ([, d]) =>
                (!review?.reason || d.reason === review.reason) &&
                (!review?.read || d.readFresh === (review.read === "fresh"))
            )
            .map(([id]) => id),
        },
      }
    : filters.listable
    ? {
        OR: [
          { state: "ready", id: { notIn: [...readyWithoutPrice] } },
          {
            id: {
              in: [...(await offersListableNow(collectionId, { AND: [noYear, links, { state: "preparing" }] }))],
            },
          },
        ],
      }
    : { state: { in: [...states] } };
  const where: Prisma.OfferWhereInput = { AND: [anyState, inTab] };
  const yearFacets =
    offset === 0
      ? await prisma.offer
          .findMany({
            where: { AND: [noYear, links, inTab] },
            select: { sets: { select: { items: { select: { item: { select: { stamp: { select: { issuedYear: true } } } } } } } } },
          })
          .then((offers) =>
            listingYearFacets(offers.map((o) => o.sets.flatMap((set) => set.items.map((li) => li.item.stamp.issuedYear))))
          )
      : undefined;
  // On the Price review tab the other tabs are counted under the filters that are columns — the
  // links and Colnect-price narrowings were worked out over the live offers — and off it, the
  // review is counted the same way (#3046).
  const listingAny: Prisma.OfferWhereInput = review
    ? prepareOfferWhere(collectionId, { ...filters, states: PREPARE_LIST_STATES })
    : anyState;
  const counts =
    offset === 0
      ? await prisma.offer
          .groupBy({ by: ["state"], where: listingAny, _count: { _all: true } })
          .then((groups) => {
            const of = (state: PrepareListState) => groups.find((g) => g.state === state)?._count._all ?? 0;
            return { preparing: of("preparing"), ready: of("ready") };
          })
          .then(async (byState) =>
            filters.listable ? { ...byState, listable: await prisma.offer.count({ where }) } : byState
          )
          .then(async (byState) => ({
            ...byState,
            review: due
              ? due.size
              : (
                  await offersDueForPriceReview(
                    collectionId,
                    prepareOfferWhere(collectionId, { ...filters, states: PRICE_REVIEW_STATES })
                  )
                ).size,
          }))
      : undefined;
  const rows = await prisma.offer.findMany({
    where,
    orderBy: OFFER_LIST_ORDER_BY,
    take: pageSize + 1,
    skip: offset,
    select: PREPARE_OFFER_SELECT,
  });
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: await buildPrepareOffers(ownerId, collectionId, baseCurrency, page),
    nextCursor: hasMore ? String(offset + pageSize) : null,
    ...(counts ? { counts } : {}),
    ...(yearFacets ? { yearFacets } : {}),
  };
}

/** How many offers each Listing tab holds under the other filters (#2811), on the first page only. */
export interface PrepareStateCounts {
  preparing: number;
  ready: number;
  /** The *Ready for listing* tab's count (#2822) — only while that tab is open, since it reads every
   *  Preparing offer's gate. */
  listable?: number;
  /** The *Price review* tab's count (#3046): live Colnect offers due for a price review. */
  review: number;
}

/**
 * Which of these offers have a stamp without its catalogue item-ID (#2810) — the ready gate's
 * `missing-catalog-id`, asked of every offer the filter holds rather than of a page, because whether
 * an offer is linked is not a column: it is the #616 derivation (an umbrella listed under its
 * cheapest variant) over its copies. Only the sets are read, never a valuation, so this stays cheap
 * across the few hundred offers a Preparing list holds.
 */
async function offersMissingCatalogIds(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const offers = await prisma.offer.findMany({
    where,
    select: {
      id: true,
      platform: { select: { platformModule: true } },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const listed = offers.filter((o) => usesPlatformCatalogue(o.platform.platformModule));
  if (listed.length === 0) return new Set();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    loadColnectConditionMap(collectionId),
  ]);
  const missing = new Set<string>();
  const byModule = new Map<string | null, typeof listed>();
  for (const offer of listed) {
    const key = offer.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), offer]);
  }
  for (const [platformModule, moduleOffers] of byModule) {
    const catalogIds = await resolveSetCatalogItemIds(
      collectionId,
      moduleOffers.flatMap((o) => o.sets),
      platformModule,
      labeller
    );
    for (const offer of moduleOffers) {
      const blockers = listingBlockersFor(offer.sets, platformModule, labeller, conditionMap, catalogIds, "ready");
      if (blockers.some((b) => b.code === "missing-catalog-id")) missing.add(offer.id);
    }
  }
  return missing;
}

/**
 * The Colnect state of each of these offers that is on Colnect (#3041), keyed by id — what its
 * Listing row's Colnect column says and what a pricing strategy reads (`colnectPricingFacts`), from
 * the same parts the row is built from: the items each stamp is listed under, the ready gate's two
 * link reasons and the stored read. Only the sets and the read are loaded, never a valuation, as
 * {@link offersMissingCatalogIds} does.
 */
async function offersColnectStates(
  collectionId: string,
  where: Prisma.OfferWhereInput
): Promise<Map<string, ListingColnectFacts>> {
  const offers = await prisma.offer.findMany({
    where: { AND: [where, { platform: { platformModule: COLNECT_PLATFORM_MODULE } }] },
    select: {
      id: true,
      currency: true,
      colnectMarketRead: true,
      colnectMarketReadAt: true,
      platform: { select: { marketPriceStep: true } },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const states = new Map<string, ListingColnectFacts>();
  if (offers.length === 0) return states;
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    loadColnectConditionMap(collectionId),
  ]);
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    offers.flatMap((o) => o.sets),
    COLNECT_PLATFORM_MODULE,
    labeller
  );
  const inputs = offers.map((offer) => ({
    offer,
    input: {
      platformItems: platformItemsFor(offer.sets, labeller, conditionMap, catalogIds),
      read: offer.colnectMarketRead,
      readAt: offer.colnectMarketReadAt,
      step: offer.platform.marketPriceStep?.toFixed(2) ?? null,
      currency: offer.currency,
    },
  }));
  const names = inputs.some(({ input }) => needsConditionNames(input))
    ? await loadConditionNamesByGrade(collectionId)
    : new Map<string, string[]>();
  for (const { offer, input } of inputs) {
    const blockers = listingBlockersFor(offer.sets, COLNECT_PLATFORM_MODULE, labeller, conditionMap, catalogIds, "ready");
    const facts = colnectPricingFacts(buildOfferColnectMarket(input, names), blockers);
    // The row's *lowest is an outlier* chip (#3039), at its default threshold, and its *may be a set*
    // chip (#3085) — each only while the collector has not settled it.
    states.set(offer.id, {
      state: facts.state,
      outlier: outlyingStamps({ colnectStamps: facts.stamps }).length > 0,
      setLike: setLikeStamps({ colnectStamps: facts.stamps }).length > 0,
    });
  }
  return states;
}

/** A Prepare row's ready gate (#311/#636/#1665/#1805), from its parts — one assembly for the row
 *  ({@link buildPrepareOffers}) and for the *Ready for listing* tab ({@link offersListableNow}), so
 *  the tab never holds a row whose own chips say something is missing. */
function prepareReadyBlockers(parts: {
  listing: ReadyBlocker[];
  text: ReadyBlocker[];
  photos: ReadyBlocker[];
  soldElsewhereSets: number;
}): ReadyBlocker[] {
  return [
    ...parts.listing,
    ...parts.text,
    ...parts.photos,
    ...evaluateSoldElsewhereReadiness(parts.soldElsewhereSets, transitionVerb("ready")),
  ];
}

/** Which of these offers hold a stamp with no catalogue price (#3052) — kept off *Ready for listing*
 *  even when already Ready. Asked, as the ready gate asks it, only on a platform with a listing
 *  module. Reads the copies' ids and their valuation, nothing else. */
async function offersMissingCataloguePrice(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const offers = (
    await prisma.offer.findMany({
      where,
      select: {
        id: true,
        platform: { select: { platformModule: true } },
        sets: { select: { items: { select: { itemId: true } } } },
      },
    })
  ).filter((o) => hasListingModule(o.platform.platformModule));
  const itemsOf = (o: (typeof offers)[number]) => o.sets.flatMap((s) => s.items.map((li) => li.itemId));
  const unpriced = await copiesWithoutCataloguePrice(collectionId, offers.flatMap(itemsOf));
  return new Set(offers.filter((o) => itemsOf(o).some((id) => unpriced.has(id))).map((o) => o.id));
}

/** What {@link offersListableNow} reads of an offer: the gate's inputs and nothing a valuation needs. */
const LISTABLE_OFFER_SELECT = {
  id: true,
  name: true,
  description: true,
  privateNote: true,
  listingType: true,
  price: true,
  startingPrice: true,
  platform: {
    select: { platformModule: true, maxTitleLength: true, maxDescriptionLength: true, maxPrivateNoteLength: true },
  },
  sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} satisfies Prisma.OfferSelect;

/**
 * Which of these `preparing` offers could be listed now (#2822): priced, and nothing in their ready
 * gate but the photos — what makes a Listing row's own *List on …* go ahead, since a listing started
 * from Preparing makes the photos and marks the offer ready itself (#554/#727). The *Ready for
 * listing* tab is these and the Ready offers (the owner, 2026-12-06).
 *
 * Asked of every offer the filter holds, as {@link offersMissingCatalogIds} is, so it reads the gate's
 * inputs only: the sets, the texts, the photo plans in one batch (#2222) and the copies' sales.
 */
async function offersListableNow(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const all = await prisma.offer.findMany({ where, select: LISTABLE_OFFER_SELECT });
  // The price first: it costs nothing to ask, and an unpriced offer needs no other read.
  const offers = all.filter((o) =>
    pricingReadyFor(o.listingType as OfferListingType, "ready", o.price.toFixed(2), o.startingPrice?.toFixed(2) ?? null)
  );
  if (offers.length === 0) return new Set();
  const itemIds = offers.flatMap((o) => o.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const [labeller, conditionMap, readiness, soldRows] = await Promise.all([
    makeOfferLabeller(collectionId),
    offers.some((o) => usesPlatformConditions(o.platform.platformModule))
      ? loadColnectConditionMap(collectionId)
      : Promise.resolve(new Map<string, string>()),
    readOfferPhotoReadinessMany(offers.map((o) => o.id)),
    itemIds.length > 0
      ? prisma.saleLineItem.findMany({
          where: { itemId: { in: itemIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  const catalogIds = new Map<string, ResolvedCatalogItemId>();
  const byModule = new Map<string | null, typeof offers>();
  for (const offer of offers) {
    const key = offer.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), offer]);
  }
  for (const [platformModule, moduleOffers] of byModule) {
    if (!hasListingModule(platformModule)) continue;
    const resolved = await resolveSetCatalogItemIds(
      collectionId,
      moduleOffers.flatMap((o) => o.sets),
      platformModule,
      labeller
    );
    for (const [itemId, value] of resolved) catalogIds.set(itemId, value);
  }
  // A taken Colnect entry (#3055) keeps an offer out of the tab, as it keeps it from being listed.
  const entryPeers = offers.some((o) => o.platform.platformModule === COLNECT_PLATFORM_MODULE)
    ? await loadColnectEntryPeers(collectionId)
    : new Map<string, ColnectEntryPeer[]>();
  const listable = new Set<string>();
  for (const offer of offers) {
    const blockers = prepareReadyBlockers({
      listing: [
        ...listingBlockersFor(offer.sets, offer.platform.platformModule, labeller, conditionMap, catalogIds, "ready"),
        ...colnectSharedBlockers(entryPeers, offer.id, offer.platform.platformModule),
      ],
      text: evaluateListingTextLimits(offer, {
        maxTitleLength: offer.platform.maxTitleLength,
        maxDescriptionLength: offer.platform.maxDescriptionLength,
        maxPrivateNoteLength: offer.platform.maxPrivateNoteLength,
      }),
      photos: photoGateOf(readiness.get(offer.id)).blockers,
      soldElsewhereSets: offer.sets.filter((s) =>
        isSetSoldElsewhere(
          { id: s.id, sold: s.saleLines.length > 0, itemIds: s.items.map((li) => li.itemId) },
          soldVia
        )
      ).length,
    });
    if (blockers.every(isPhotoReadinessBlocker)) listable.add(offer.id);
  }
  return listable;
}

/** The given offers as Prepare rows, in the order asked — only those still in `states` (`preparing`
 *  unless asked otherwise) in the collection. What the bulk *Use estimated price* re-reads, so it
 *  writes the figure the server computes now rather than one a screen was holding; and what a
 *  Facebook post's screen reads its lots through while the post is not up (#2031), Ready lots
 *  included, since a Ready lot is still repriced there. */
export async function readPrepareOffers(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  states: readonly OfferState[] = ["preparing"]
): Promise<PrepareOffer[]> {
  if (offerIds.length === 0) return [];
  const { baseCurrency } = await prisma.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });
  const rows = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId, state: { in: [...states] } },
    select: PREPARE_OFFER_SELECT,
  });
  const order = new Map(offerIds.map((id, i) => [id, i]));
  rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return buildPrepareOffers(ownerId, collectionId, baseCurrency, rows);
}

/**
 * A Listing row's Colnect market as it stands, read after a kept read (#3088) — in **any open state**,
 * since the Listing screen reads Colnect for Ready rows and for the Price review tab's live ones, not
 * only Preparing ones. Null only for an offer that is not open or not on Colnect.
 */
export async function readListingRowColnectMarket(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferColnectMarket | null> {
  const [row] = await readPrepareOffers(ownerId, collectionId, [offerId], OPEN_OFFER_STATES);
  return row?.colnectMarket ?? null;
}

/**
 * Prepare rows over a page of offers, every lookup asked **once for the page** — the holdings,
 * estimates and COST estimates keyed by set across every offer, the item-ID derivation per platform
 * module, the condition map, the rates per currency, and the photo plans (#2222).
 *
 * The price table's figures come from {@link offerPriceFigures}, the function the offer's own screen
 * reads, and the ready gate is assembled from the same parts {@link getOfferDetail} assembles it from,
 * so a row cannot say something the offer's screen would not.
 */
async function buildPrepareOffers(
  ownerId: string,
  collectionId: string,
  baseCurrency: string,
  rows: PrepareOfferRow[]
): Promise<PrepareOffer[]> {
  if (rows.length === 0) return [];
  const now = new Date();
  const allSets = rows.flatMap((row) => row.sets);
  const allIds = allSets.flatMap((s) => s.items.map((li) => li.itemId));

  // Copies whose cost is still pending (#1736), exactly as the offer's own screen picks them — an
  // opening balance that is still open included (#2437).
  const pendingCopies = allSets.flatMap((s) =>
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
  const setGroups = allSets.map((s) => ({ key: s.id, itemIds: s.items.map((li) => li.itemId) }));
  const anyConditions = rows.some((row) => usesPlatformConditions(row.platform.platformModule));
  const [labeller, holdingsBySet, costEstimates, estimatesBySet, trendsBySet, conditionMap, soldRows, titleGaps] =
    await Promise.all([
    makeOfferLabeller(collectionId),
    getHoldingsValuationByGroup(collectionId, setGroups),
    loadCostEstimates(collectionId, pendingCopies),
    estimateCopiesByGroup(collectionId, setGroups),
    // Market trend (#2461): the copies' results brought to today by their stamps' price trend.
    marketTrendCopiesByGroup(collectionId, setGroups),
    anyConditions ? loadColnectConditionMap(collectionId) : Promise.resolve(new Map<string, string>()),
    // Which copies sold, and through which set (#1876).
    allIds.length > 0
      ? prisma.saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : Promise.resolve([]),
    // The translations the title is missing (#1941), the question a Facebook post asks of its lots
    // (#1889) — once for the page, one copy read per listing language.
    offersPrintedTextGaps(ownerId, collectionId, new Map(rows.map((row) => [row.id, ["name"] as const]))),
  ]);
  const pendingOpening = new Map(pendingCopies.map((c) => [c.id, c.openingBalance]));
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));

  // What each copy is listed under (#616), derived once per platform module across the page — the
  // module decides whether a catalogue is listed against at all (#493).
  const catalogIds = new Map<string, ResolvedCatalogItemId>();
  const byModule = new Map<string | null, PrepareOfferRow[]>();
  for (const row of rows) {
    const key = row.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), row]);
  }
  for (const [platformModule, moduleRows] of byModule) {
    if (!hasListingModule(platformModule)) continue;
    const resolved = await resolveSetCatalogItemIds(
      collectionId,
      moduleRows.flatMap((row) => row.sets),
      platformModule,
      labeller
    );
    for (const [itemId, value] of resolved) catalogIds.set(itemId, value);
  }
  // Copies with no catalogue price (#3052): no strategy prices an offer holding one, on any platform.
  // The ids above already carry it; the rest — offers on a platform with no listing module — are read.
  const noCataloguePrice = new Set(
    [...catalogIds].filter(([, value]) => value.noCataloguePrice).map(([itemId]) => itemId)
  );
  for (const itemId of await copiesWithoutCataloguePrice(
    collectionId,
    rows.flatMap((row) => row.sets.flatMap((s) => s.items.map((li) => li.itemId))).filter((id) => !catalogIds.has(id))
  )) {
    noCataloguePrice.add(itemId);
  }
  // Colnect ID taken by #N (#3055): one read across the collection's Colnect offers, for the page.
  const entryPeers = rows.some((row) => row.platform.platformModule === COLNECT_PLATFORM_MODULE)
    ? await loadColnectEntryPeers(collectionId)
    : new Map<string, ColnectEntryPeer[]>();

  // base → offer currency, once per currency; null where no rate is known.
  const toOfferRates = new Map<string, number | null>();
  for (const currency of new Set(rows.map((row) => row.currency))) {
    if (currency === baseCurrency) {
      toOfferRates.set(currency, 1);
      continue;
    }
    try {
      toOfferRates.set(currency, (await getOrFetchRate(collectionId, baseCurrency, currency)).rate);
    } catch {
      toOfferRates.set(currency, null);
    }
  }

  // The photo half of the ready gate (#311) and the covers (#1665), every row's in one read (#2222).
  const readiness = await readOfferPhotoReadinessMany(rows.map((row) => row.id));
  const photoGates = new Map(rows.map((row) => [row.id, photoGateOf(readiness.get(row.id))]));

  // The Colnect market reads (#2808): each Colnect row's items and its last read, the condition names
  // loaded once for the page and only when a row has a read to draw.
  // The Items card's rows (#2810), on a platform that lists against a catalogue: the row counts them
  // and the Colnect market reads them.
  const platformItemsByRow = new Map(
    rows
      .filter((row) => hasListingModule(row.platform.platformModule))
      .map((row) => [row.id, platformItemsFor(row.sets, labeller, conditionMap, catalogIds)])
  );
  const marketInputs = new Map(
    rows
      .filter((row) => row.platform.platformModule === COLNECT_PLATFORM_MODULE)
      .map((row) => [
        row.id,
        {
          platformItems: platformItemsByRow.get(row.id) ?? [],
          read: row.colnectMarketRead,
          readAt: row.colnectMarketReadAt,
          step: row.platform.marketPriceStep?.toFixed(2) ?? null,
          currency: row.currency,
        },
      ])
  );
  const marketNames = [...marketInputs.values()].some(needsConditionNames)
    ? await loadConditionNamesByGrade(collectionId)
    : new Map<string, string[]>();

  return rows.map((row) => {
    const platformModule = row.platform.platformModule;
    const sets = row.sets.map((s) => {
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
      const sold = s.saleLines.length > 0;
      const soldElsewhere = isSetSoldElsewhere({ id: s.id, sold, itemIds: items.map((li) => li.itemId) }, soldVia);
      return { id: s.id, items, holdings, cost, soldElsewhere };
    });
    const figures = offerPriceFigures(
      sets.map((s) => ({
        holdings: s.holdings,
        cost: s.cost,
        estimates: estimatesBySet.get(s.id)?.copies ?? [],
        unestimated: estimatesBySet.get(s.id)?.unestimated ?? 0,
        marketTrends: trendsBySet.get(s.id) ?? [],
      })),
      toOfferRates.get(row.currency) ?? null
    );
    const textBlockers = evaluateListingTextLimits(row, {
      maxTitleLength: row.platform.maxTitleLength,
      maxDescriptionLength: row.platform.maxDescriptionLength,
      maxPrivateNoteLength: row.platform.maxPrivateNoteLength,
    });

    // The generated images once there are any; until then each copy's first photo, front first.
    const generated = row.photoEntries.map((entry, i) => ({
      photoId: entry.photoId,
      label: `Image ${i + 1}${entry.side ? ` · ${entry.side}` : ""}`,
    }));
    const copyPictures = sets.flatMap((s) =>
      s.items.flatMap((li) => {
        const photo = li.item.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0];
        return photo ? [{ photoId: photo.id, label: labeller.copyOf(li.item) }] : [];
      })
    );

    return {
      id: row.id,
      offerNo: row.offerNo,
      name: row.name,
      label: labeller.offer(row.sets),
      state: row.state as OfferState,
      url: row.url,
      photosRendering: row.photoGeneration?.status === "queued" || row.photoGeneration?.status === "running",
      platformId: row.platformId,
      platformName: row.platform.name,
      facebookGroupId: row.facebookGroupId,
      facebookGroupName: row.facebookGroup?.name ?? null,
      listingType: normalizeListingType(row.listingType),
      price: row.price.toFixed(2),
      startingPrice: row.startingPrice?.toFixed(2) ?? null,
      currency: row.currency,
      baseCurrency,
      setCount: row.sets.length,
      itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
      platformMinimumPrice: row.platform.minimumPrice?.toFixed(2) ?? null,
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
      setsTotals: {
        setCount: sets.length,
        copyCount: sets.reduce((n, s) => n + s.items.length, 0),
        costEstimated: sets.some((s) => s.cost.estimated),
        costOpening: sets.some((s) => s.cost.opening),
        costGaps: sumCostGaps(sets.map((s) => costGapsOf(s.cost))),
      },
      pictures: generated.length > 0 ? generated : copyPictures,
      picturesGenerated: generated.length > 0,
      noCataloguePriceCount: row.sets.reduce(
        (n, s) => n + s.items.filter((li) => noCataloguePrice.has(li.itemId)).length,
        0
      ),
      readyBlockers: prepareReadyBlockers({
        listing: [
          ...listingBlockersFor(row.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
          ...colnectSharedBlockers(entryPeers, row.id, platformModule),
        ],
        text: textBlockers,
        photos: photoGates.get(row.id)?.blockers ?? [],
        soldElsewhereSets: sets.filter((s) => s.soldElsewhere).length,
      }),
      readyAfterPhotos: row.readyAfterPhotosAt !== null,
      readyAfterPhotosRefusal: row.readyAfterPhotosRefusal,
      covers: photoGates.get(row.id)?.covers ?? NO_COVERS,
      itemIds: sets.flatMap((s) => s.items.map((li) => li.itemId)),
      conditions: offerConditionCounts(sets.flatMap((s) => s.items.map((li) => li.item))),
      titleTranslations: titleGaps.get(row.id) ?? { language: null, gaps: [] },
      colnectMarket: marketInputs.has(row.id) ? buildOfferColnectMarket(marketInputs.get(row.id)!, marketNames) : null,
      colnectMarketUrl:
        row.platform.platformModule === COLNECT_PLATFORM_MODULE
          ? (platformItemsByRow.get(row.id)?.find((i) => i.marketUrl)?.marketUrl ?? null)
          : null,
      platformItemCount: platformItemsByRow.get(row.id)?.length ?? 0,
      colnectParentItems: [
        ...new Set(
          (platformItemsByRow.get(row.id) ?? []).flatMap((i) => (i.colnectParentItem ? [i.colnectParentItem] : []))
        ),
      ],
      pricing: prepareOfferPricingRecord(row, now),
    };
  });
}

/** A Listing row's price record (#3046), off its own read — no query of its own. */
function prepareOfferPricingRecord(row: PrepareOfferRow, now: Date): PrepareOfferPricingRecord {
  const reviewable =
    row.platform.platformModule === COLNECT_PLATFORM_MODULE &&
    row.platform.priceReviewDays !== null &&
    (PRICE_REVIEW_STATES as readonly string[]).includes(row.state);
  const status = priceReviewStatus(
    {
      priceSetAt: row.priceSetAt,
      priceReviewedAt: row.priceReviewedAt,
      listingDate: row.listingDate,
      createdAt: row.createdAt,
      strategyChangedAt: row.pricingStrategy?.definitionChangedAt ?? null,
      periodDays: row.platform.priceReviewDays,
    },
    now
  );
  return {
    strategyId: row.pricingStrategy?.id ?? null,
    strategyName: row.pricingStrategy?.name ?? null,
    priceSetAt: (row.priceSetAt ?? row.listingDate ?? row.createdAt).toISOString(),
    priceReviewedAt: row.priceReviewedAt?.toISOString() ?? null,
    thresholdPct: row.platform.priceReviewThresholdPct !== null ? Number(row.platform.priceReviewThresholdPct) : null,
    listingOutOfDate: row.listingContentChangedAt !== null && isListedState(row.state as OfferState),
    review: reviewable
      ? {
          due: status.due,
          reason: status.reason,
          dueSince: status.dueSince?.toISOString() ?? null,
          periodDueAt: status.periodDueAt?.toISOString() ?? null,
          readFresh: priceReviewReadIsFresh(status, row.colnectMarketReadAt),
        }
      : null,
  };
}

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
      await patchOffer(ownerId, offerId, auction ? { startingPrice: price } : { price });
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
  const offers = await prisma.offer.findMany({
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
      await patchOffer(ownerId, offerId, auction ? { startingPrice: null } : { price: "0.00" });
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

/** One of the batch's sets, exactly as {@link LISTING_SETS_SELECT} returns it. */
type ListingSetRow = Prisma.OfferSetGetPayload<{ select: typeof LISTING_SETS_SELECT }>;

/**
 * Which catalogue entry each of these copies is listed under (#616) — the stamp's own item-ID where
 * it has one, and otherwise, for an unknown-variant umbrella, the **cheapest variant's**, derived by
 * the same rule that values the copy.
 *
 * Asked over as many sets as the caller holds at once, so a posting session's whole batch is one
 * derivation rather than forty; the workspace passes every offer's sets in, an offer's own screen
 * its own. It is only *derived* where the module lists against a catalogue of its own (#493) — a
 * platform filed by category has no entry for a variant to be an entry of, and the flag being false
 * is what keeps the read from happening at all.
 *
 * `derive` overrides that judgement for the one caller whose question is not about listing: an
 * offer's own screen draws the item list on **every** platform now (#669), and a row there stands
 * under a variant for the same reason it does on a Colnect offer — the Colnect entry is the stamp's,
 * not the marketplace's. Left to the module, an Allegro offer's umbrella rows would carry a
 * **Listed as…** button whose choice the derivation then ignored.
 */
async function resolveSetCatalogItemIds(
  collectionId: string,
  sets: readonly ListingSetRow[],
  platformModule: string | null,
  labeller: OfferLabeller,
  derive?: boolean
): Promise<Map<string, ResolvedCatalogItemId>> {
  const catalogued = derive ?? usesPlatformCatalogue(platformModule);
  // What the offers themselves say to list under, where the collector has said anything. One query
  // for the whole batch, and none at all for a platform listing against no catalogue — a choice
  // about a catalogue entry has nothing to say where there is no catalogue.
  const [chosen, unpriced] = await Promise.all([
    catalogued ? loadOfferListedVariants(sets.map((set) => set.offerId)) : new Map<string, string>(),
    // Copies with no catalogue price (#3052), which the ready gate refuses on — read with the ids,
    // so every surface judging the gate has them without a read of its own.
    copiesWithoutCataloguePrice(
      collectionId,
      sets.flatMap((set) => set.items.map(({ itemId }) => itemId))
    ),
  ]);
  const resolved = await resolveListingCatalogItemIds(
    collectionId,
    sets.flatMap((set) =>
      set.items.map(({ itemId, item }) => ({
        itemId,
        stampId: item.stampId,
        conditionId: item.conditionId,
        certificateStatusId: item.certificateStatusId,
        formatId: item.formatId,
        unknownVariant: catalogued && isUnknownVariantCopy(item.stamp, item.asMainType),
        ownCatalogItemId: item.stamp.colnectId?.trim() || null,
        candidateStampIds: candidateIdsOf(item),
        listedAsStampId:
          chosen.get(listedVariantKey(set.offerId, item.stampId, item.conditionId)) ?? null,
      }))
    ),
    labeller,
    // A parent item (#3053) is a Colnect entry, read where the platform lists against a catalogue.
    { parentItems: catalogued }
  );
  for (const itemId of unpriced) {
    const entry = resolved.get(itemId);
    if (entry) entry.noCataloguePrice = true;
  }
  return resolved;
}

/**
 * The listing preconditions for one offer of the batch (#406), or **nothing** where the platform has
 * no Assistant module that can list (#471).
 *
 * Silence rather than the `no-platform-module` blocker the evaluator would return: that is a fact
 * about the platform, not something to fix on the offer, and a *Can't list* chip on every card of
 * every Delcampe batch is exactly the noise this check exists to avoid. The listing-kit endpoint
 * still refuses such a platform (#405) — a caller that asked for a posting payload asked for
 * something impossible, which is a different question from what the collector should go and fix.
 *
 * The state is the caller's, not a constant: the workspace only ever reads `ready` offers, while an
 * offer's own screen (#414) evaluates whatever it is looking at — where `not-ready` returning alone
 * is the honest answer, and the surface simply does not offer the button.
 */
function listingBlockersFor(
  sets: readonly ListingSetRow[],
  platformModule: string | null,
  labeller: OfferLabeller,
  conditionMap: Map<string, string>,
  /** What each copy is listed under (#616), from {@link resolveSetCatalogItemIds}. Required rather
   *  than defaulted: a caller that forgot it would report every umbrella as unmatched, which is the
   *  refusal this derivation exists to lift. */
  catalogIds: Map<string, ResolvedCatalogItemId>,
  state: OfferState,
  /** Which act is being judged (#462) — posting this offer, or re-filling the listing it is already
   *  live as. Only the leading state check differs; everything about the goods is asked either way. */
  mode: ListingMode = "create",
  listingUrl: string | null = null
): ListingBlocker[] {
  if (!hasListingModule(platformModule)) return [];
  return evaluateListingPreconditions({
    platformModule,
    state,
    mode,
    listingUrl,
    sets: sets.map((set) => ({
      setId: set.id,
      label: labeller.set(set),
      copies: orderedItems(set.items).map(({ itemId, item }) => ({
        itemId,
        label: labeller.copy(item.stamp),
        stampId: item.stampId,
        catalogItemId: catalogIds.get(itemId)?.catalogItemId ?? null,
        // Which of the two catalogue gaps left it null (#617), from the same resolution.
        catalogRollup: catalogIds.get(itemId)?.gap ?? null,
        noCataloguePrice: catalogIds.get(itemId)?.noCataloguePrice ?? false,
        conditionId: item.conditionId,
        conditionName: item.condition?.name ?? null,
        // The rest of the valuation key (#616), carried so a blocker raised on this copy can open
        // the price grid at the very axes it was raised on (#633).
        certificateStatusId: item.certificateStatusId,
        formatId: item.formatId,
        platformCondition: item.conditionId ? (conditionMap.get(item.conditionId) ?? null) : null,
      })),
    })),
  });
}

/** The states in which a Colnect offer holds or heads for an entry on Colnect (#3055). */
const COLNECT_ENTRY_STATES: OfferState[] = ["preparing", "ready", "pending", "active"];

/**
 * For every Colnect offer of the collection not yet on Colnect, the offer that already holds one of
 * its entries — same item, same condition (#3055, `colnect-offer-collisions.ts`).
 *
 * The question is across offers, so it reads them all: every Colnect offer preparing, ready or on
 * Colnect, resolved by the listing's own resolution so the blocker and the listing cannot disagree
 * about what an offer is listed as. One read, asked once per screen or transition.
 */
export async function loadColnectEntryPeers(
  collectionId: string,
  /** Only the offers holding a copy of one of these stamps — {@link loadColnectEntryPeersOf}'s
   *  narrowing. Absent: every Colnect offer in those states (the Listing screen's one read). */
  stampIds?: readonly string[]
): Promise<Map<string, ColnectEntryPeer[]>> {
  const offers = await prisma.offer.findMany({
    where: {
      collectionId,
      state: { in: COLNECT_ENTRY_STATES },
      platform: { platformModule: COLNECT_PLATFORM_MODULE },
      ...(stampIds
        ? { sets: { some: { items: { some: { item: { stampId: { in: [...stampIds] } } } } } } }
        : {}),
    },
    select: {
      id: true,
      offerNo: true,
      state: true,
      createdAt: true,
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  if (offers.length < 2) return new Map();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    loadColnectConditionMap(collectionId),
  ]);
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    offers.flatMap((o) => o.sets),
    COLNECT_PLATFORM_MODULE,
    labeller
  );
  return colnectEntryPeers(
    offers.map((o) => ({
      offerId: o.id,
      offerNo: o.offerNo,
      state: o.state,
      createdAt: o.createdAt,
      sets: o.sets.map((set) => ({
        copies: set.items.map(({ itemId, item }) => ({
          catalogItemId: catalogIds.get(itemId)?.catalogItemId ?? null,
          platformCondition: item.conditionId ? (conditionMap.get(item.conditionId) ?? null) : null,
          conditionId: item.conditionId,
        })),
      })),
    }))
  );
}

/**
 * The one offer's answer of {@link loadColnectEntryPeers}, read over the offers that could collide
 * with it only (#3058): an offer's screen, its ready gate and its kit asked about every Colnect offer
 * in the collection, which made each save in its Items window wait for hundreds of resolutions.
 *
 * Two offers can only head for the same Colnect item through stamps of one **tree**: a copy resolves
 * to its own stamp's item, a flagged ancestor's (#3053), or a variant of its umbrella (#616/#1651). So
 * the offers read are those holding a copy of any stamp in the trees this offer's stamps — and its
 * copies' candidates — belong to.
 */
export async function loadColnectEntryPeersOf(
  collectionId: string,
  offerId: string
): Promise<ColnectEntryPeer[]> {
  const copies = await prisma.offerSetItem.findMany({
    where: { offerSet: { offerId } },
    select: { item: { select: { stampId: true, candidates: { select: { stampId: true } } } } },
  });
  const own = [
    ...new Set(copies.flatMap(({ item }) => [item.stampId, ...item.candidates.map((c) => c.stampId)])),
  ];
  if (own.length === 0) return [];
  const family = await stampTreeIds(collectionId, own);
  return (await loadColnectEntryPeers(collectionId, family)).get(offerId) ?? [];
}

/** {@link loadColnectEntryPeersOf} as the map `colnectSharedBlockers` reads. */
async function peersMapOf(collectionId: string, offerId: string): Promise<Map<string, ColnectEntryPeer[]>> {
  return new Map([[offerId, await loadColnectEntryPeersOf(collectionId, offerId)]]);
}

/** Every stamp in the trees the given stamps belong to: up to each root, then all the way down. */
async function stampTreeIds(collectionId: string, stampIds: readonly string[]): Promise<string[]> {
  const seen = new Set(stampIds);
  const roots = new Set<string>();
  let frontier = [...stampIds];
  for (let depth = 0; frontier.length > 0 && depth < 32; depth++) {
    const rows = await prisma.stamp.findMany({
      where: { id: { in: frontier }, collectionId },
      select: { id: true, parentId: true },
    });
    frontier = [];
    for (const row of rows) {
      if (row.parentId === null) roots.add(row.id);
      else if (!seen.has(row.parentId)) {
        seen.add(row.parentId);
        frontier.push(row.parentId);
      }
    }
  }
  const tree = new Set(roots);
  frontier = [...roots];
  for (let depth = 0; frontier.length > 0 && depth < 32; depth++) {
    const kids = await prisma.stamp.findMany({
      where: { parentId: { in: frontier }, collectionId },
      select: { id: true },
    });
    frontier = kids.map((k) => k.id).filter((id) => !tree.has(id));
    for (const id of frontier) tree.add(id);
  }
  for (const id of seen) tree.add(id);
  return [...tree];
}

/** The *Same Colnect ID · N offers* blocker for one offer, or none (#3055/#3073) — only on a Colnect
 *  offer, and only where {@link loadColnectEntryPeers} found others on its entry. */
function colnectSharedBlockers(
  peers: ReadonlyMap<string, readonly ColnectEntryPeer[]>,
  offerId: string,
  platformModule: string | null
): ListingBlocker[] {
  if (platformModule !== COLNECT_PLATFORM_MODULE) return [];
  const mine = peers.get(offerId) ?? [];
  return mine.length > 0 ? [colnectIdSharedBlocker(mine)] : [];
}

/**
 * Everything that stands between one offer and **`ready`** — the state it is about to reach (#418),
 * never the one it is in: the Assistant's listing preconditions (#406) and its listing photos.
 *
 * The gate sits on `preparing → ready` and nowhere else in the lifecycle, because that transition is
 * what the collector means by "this listing is assembled": a fault caught here is fixed while the
 * offer is still being put together, rather than surfacing in the bulk listing workspace at the
 * moment there are thirty of them to post. Later transitions are deliberately left open — an offer
 * already live is a listing that exists, and refusing to pause or withdraw it over a mapping gap or
 * a stale collage would trap the collector.
 *
 * The preconditions are empty for a platform naming no Assistant module, exactly as
 * {@link listingBlockersFor} is: these are one module's rules, and a marketplace listed by hand has
 * nothing to fail. That is also why the condition map is not read for one. The **photo** check has no
 * such exemption — every marketplace is posted with images — but it only applies where there is
 * something to render at all; see {@link evaluatePhotoReadiness}.
 */
async function readReadyBlockers(collectionId: string, offerId: string): Promise<ReadyBlocker[]> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      name: true,
      description: true,
      privateNote: true,
      platform: {
        select: {
          platformModule: true,
          maxTitleLength: true,
          maxDescriptionLength: true,
          maxPrivateNoteLength: true,
        },
      },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  if (!offer) return [];
  const platformModule = offer.platform.platformModule;
  // The platform's text caps (#636), read live from the contact rather than from anything seeded on
  // the offer (#310) — so a cap tightened in Settings is asked of this transition immediately.
  const textBlockers = evaluateListingTextLimits(offer, {
    maxTitleLength: offer.platform.maxTitleLength,
    maxDescriptionLength: offer.platform.maxDescriptionLength,
    maxPrivateNoteLength: offer.platform.maxPrivateNoteLength,
  });
  const [preconditions, photos] = await Promise.all([
    (async (): Promise<ListingBlocker[]> => {
      if (!hasListingModule(platformModule)) return [];
      const [labeller, conditionMap] = await Promise.all([
        makeOfferLabeller(collectionId),
        usesPlatformConditions(platformModule)
          ? loadColnectConditionMap(collectionId)
          : new Map<string, string>(),
      ]);
      const catalogIds = await resolveSetCatalogItemIds(
        collectionId,
        offer.sets,
        platformModule,
        labeller
      );
      return [
        ...listingBlockersFor(offer.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
        // Colnect ID taken by #N (#3055): read across offers, only for a Colnect offer.
        ...(platformModule === COLNECT_PLATFORM_MODULE
          ? colnectSharedBlockers(await peersMapOf(collectionId, offerId), offerId, platformModule)
          : []),
      ];
    })(),
    readOfferPhotoBlockers(offerId),
  ]);
  return [...preconditions, ...textBlockers, ...photos];
}

/** The photo half of the ready gate (#311) for one offer: the plan's state, judged by the pure
 *  rules. Empty for an offer that has vanished under the read. */
async function readOfferPhotoBlockers(
  offerId: string
): Promise<(PhotoReadinessBlocker | CoverReadinessBlocker)[]> {
  return (await readOfferPhotoGate(offerId)).blockers;
}

interface OfferPhotoGate {
  blockers: (PhotoReadinessBlocker | CoverReadinessBlocker)[];
  covers: OfferPhotoCoverState;
}

const NO_COVERS: OfferPhotoCoverState = { needed: false, photoCount: 0, uncheckedCount: 0, otherCount: 0 };

/** {@link readOfferPhotoBlockers} with the covers counted beside them (#2114), from the one read. */
async function readOfferPhotoGate(offerId: string): Promise<OfferPhotoGate> {
  return photoGateOf(await readOfferPhotoReadiness(offerId));
}

function photoGateOf(readiness: OfferPhotoReadiness | null | undefined): OfferPhotoGate {
  return readiness
    ? {
        blockers: [...evaluatePhotoReadiness(readiness), ...evaluateCoverReadiness(readiness.uncheckedCoverCount)],
        covers: readiness.covers,
      }
    : { blockers: [], covers: NO_COVERS };
}

/**
 * Why publishing this offer waits for its photos (#2114), or null: a **Ready** offer whose images are
 * being made again — covers changed after it was marked ready — waits for the run, so it never goes up
 * with the old set. Asked by every *Publish…* / *Activate* before anything moves; never of an approval
 * or of the Assistant's capture, which record a listing already made.
 */
export async function readPublishPhotoHold(offerId: string): Promise<string | null> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { state: true, photoGeneration: { select: { status: true } } },
  });
  if (offer?.state !== "ready") return null;
  return evaluatePublishPhotoHold((offer.photoGeneration?.status as OfferPhotoGenerationStatus) ?? "none");
}

type AreaLinkedSet = {
  items: {
    item: {
      stamp: {
        issuedYear: number | null;
        stampAreaLinks: { collectionAreaId: string; isPrimary: boolean }[];
      };
    };
  }[];
};

/** The distinct (primary area, issued year) pairs across an offer's copies, in first-seen order. */
function distinctAreaYears(sets: AreaLinkedSet[]): OfferAreaYear[] {
  const seen = new Map<string, OfferAreaYear>();
  for (const set of sets) {
    for (const { item } of set.items) {
      const links = item.stamp.stampAreaLinks;
      const areaId = (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null;
      const year = item.stamp.issuedYear;
      const key = `${areaId ?? ""}:${year ?? ""}`;
      if (!seen.has(key)) seen.set(key, { areaId, year });
    }
  }
  return [...seen.values()];
}

/**
 * The Colnect sale code a listing URL states (#696), checked against the collection before it is
 * stored.
 *
 * Derived rather than kept by hand, and derived **wherever the URL is written**, so the two can
 * never come to disagree: the URL is the address a person clicks and the code is the id the app
 * joins on, and a code left behind by a corrected URL would send #462's update to somebody else's
 * listing — the one step in the app that writes to a live marketplace. A URL naming no sale code
 * therefore clears the column rather than leaving the old one standing.
 *
 * A code another offer in this collection already holds is **refused by name**. The unique index is
 * the real guard, but a raw constraint violation says nothing a collector can act on, and the thing
 * that has actually happened — two offers claiming one live listing — is worth naming: one of them
 * has the wrong address recorded on it.
 */
async function resolveColnectSaleId(
  collectionId: string,
  /** The offer the code is about to be written to, excluded from the collision check — null while
   *  it is still being created, which excludes nothing. */
  offerId: string | null,
  url: string | null
): Promise<string | null> {
  const code = colnectSaleCode(url);
  if (!code) return null;
  const claimed = await prisma.offer.findFirst({
    where: {
      collectionId,
      colnectSaleId: code,
      ...(offerId ? { id: { not: offerId } } : {}),
    },
    select: { offerNo: true },
  });
  if (claimed) {
    throw new OfferActionBlockedError(
      "duplicate-listing",
      `Offer #${claimed.offerNo} is already recorded as this Colnect listing — one live listing belongs to one offer.`
    );
  }
  return code;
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
  offerId: string,
  url: string | null,
  to: "active" | "pending" = "active"
): Promise<void> {
  // Asked **before** the transition (#696), even though `patchOffer` asks it again on the way in: a
  // collision refused after the offer had already gone Active would leave a live listing with no
  // address recorded on it, which is the very thing the URL-after-transition order exists to avoid.
  const ref = await assertOfferOwner(ownerId, offerId);
  await resolveColnectSaleId(ref.collectionId, offerId, url);
  const photoHold = await readPublishPhotoHold(offerId);
  if (photoHold) throw new OfferActionBlockedError("photos-generating", photoHold);
  await setOfferState(ownerId, offerId, to);
  await patchOffer(ownerId, offerId, { url });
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
  const ref = await assertOfferOwner(ownerId, offerId);
  // The route's caller was authorized for one collection; an offer of another is not reached through
  // it, even the same owner's (#2743).
  if (ref.collectionId !== collectionId) throw new Error("Offer not found or access denied.");

  if (ref.state === "ready") {
    await publishOffer(ownerId, offerId, trimmed);
    return "activated";
  }
  if (ref.state === "active" || ref.state === "pending") {
    const row = await prisma.offer.findUnique({ where: { id: offerId }, select: { url: true } });
    if (row?.url) return "unchanged";
    await patchOffer(ownerId, offerId, { url: trimmed });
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
  offerId: string,
  url: string,
  to: "active" | "pending" = "active"
): Promise<{ reposted: number }> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new OfferActionBlockedError("no-url", "Paste the link of the new post.");
  }
  const ref = await assertOfferOwner(ownerId, offerId);
  if (!countsForRefresh(ref)) {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active quick buy is posted again — an auction ends of its own accord."
    );
  }
  const own = await prisma.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: { facebookPostId: true },
  });
  const listings = await prisma.offer.findMany({
    where: own.facebookPostId
      ? { facebookPostId: own.facebookPostId, state: "active", listingType: "fixed" }
      : { id: offerId },
    select: { id: true, url: true, listingDate: true, lastPostedAt: true },
  });
  // The listing's own id follows its address (#696), as on every URL write. A post of several lots
  // is a Facebook post, whose link names no Colnect sale; one that did would be refused by the
  // unique index rather than written to several offers.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, offerId, trimmed);
  const now = new Date();
  await prisma.$transaction([
    prisma.offerPosting.createMany({
      data: listings.map((listing) => ({
        offerId: listing.id,
        url: listing.url,
        postedAt: lastPostedOn(listing.listingDate, listing.lastPostedAt),
        endedAt: now,
      })),
    }),
    prisma.offer.updateMany({
      where: { id: { in: listings.map((listing) => listing.id) } },
      data: {
        url: trimmed,
        colnectSaleId,
        listingContentChangedAt: null,
        ...(to === "pending" ? { state: "pending", stateChangedAt: now } : { lastPostedAt: now }),
      },
    }),
  ]);
  // A repost is a new publication (#1800): what went up again is the current template and figures —
  // the text the repost dialog showed — and that is what is frozen now, in place of the old post's.
  await freezeFacebookPostText(
    listings.map((listing) => listing.id),
    { onlyUnfrozen: false }
  );
  return { reposted: listings.length };
}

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

/** The proposal an offer is a lot of (#2287), as its row and its own screen name it. */
export interface OfferProposalRef {
  proposalNo: number;
  contactName: string;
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
export async function getOfferDetail(ownerId: string, offerId: string): Promise<OfferDetail | null> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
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
      ? await prisma.saleLineItem.findMany({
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
      ? await prisma.offerSetItem.findMany({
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
  const platformModule = offer.platform.platformModule;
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
    loadColnectConditionMap(offer.collectionId),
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
  const readyPhotoBlockers = state === "preparing" ? await readOfferPhotoBlockers(offerId) : [];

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

  const platformItems = platformItemsFor(offer.sets, labeller, conditionMap, catalogIds);
  // The parent line of the Items window (#3058), on an offer on Colnect only.
  if (platformModule === COLNECT_PLATFORM_MODULE) await attachColnectParents(platformItems, labeller);
  // The Colnect market card (#2454), on an offer on Colnect only.
  const colnectMarket =
    platformModule === COLNECT_PLATFORM_MODULE
      ? await getOfferColnectMarket(offer.collectionId, {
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
    // pays nothing for a card it will never draw.
    allegroListing: await getAllegroOfferListingConfig(ownerId, offerId),
    // Gated the same way, on the platform's own marker, so only a Delcampe offer pays for it.
    delcampeListing: await getDelcampeOfferListingConfig(ownerId, offerId),
    // A Facebook auction's card (#1544), read only for an offer naming a group.
    facebook: offer.facebookGroupId ? await getFacebookOfferKit(offerId) : null,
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
 * the grades off the condition map already read once for the whole offer (#404).
 */
function platformItemsFor(
  sets: readonly ListingSetRow[],
  labeller: OfferLabeller,
  conditionMap: Map<string, string>,
  catalogIds: Map<string, ResolvedCatalogItemId>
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
      const grade = colnectGradeFor((item.conditionId && conditionMap.get(item.conditionId)) || "");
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
        catalogUrl: colnectStampUrl(colnectId),
        // Only for a stamp with no page of its own: searching for one already matched would offer
        // the long way round to a link that is right there.
        searchUrl: colnectId
          ? null
          : colnectSearchUrl(searchLabel ? catalogSearchValueFromLabel(searchLabel) : null),
        marketUrl: colnectMarketUrl(colnectId, grade?.marketSlug ?? null),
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
async function attachColnectParents(items: OfferPlatformItem[], labeller: OfferLabeller): Promise<void> {
  const eligible = items.filter((i) => i.conditionId !== null && !i.catalogItemVariant);
  const ids = [...new Set(eligible.map((i) => i.stampId))];
  if (ids.length === 0) return;
  const stamps = await prisma.stamp.findMany({
    where: { id: { in: ids }, parentId: { not: null } },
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
      catalogUrl: colnectStampUrl(parentId),
      searchUrl: parentId ? null : colnectSearchUrl(catalogSearchValueFromLabel(label)),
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
  offerId: string
): Promise<OfferPageHeader | null> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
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
      prisma.offerSet.findMany({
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
export async function getOfferIssueIds(offerId: string): Promise<string[]> {
  const rows = await prisma.issueMember.findMany({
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
export async function listOfferCopies(ownerId: string, offerId: string): Promise<ItemListItem[]> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      collectionId: true,
      collection: { select: { ownerId: true } },
      sets: { select: { items: { select: { itemId: true } } } },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new Error("Offer not found or access denied.");
  }
  const ids = [...new Set(offer.sets.flatMap((s) => s.items.map((i) => i.itemId)))];
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, offer.collectionId, { ids, pageSize: ids.length });
  return items;
}

/** Copies eligible to add to an offer set (composition picker): *For sale*, delivered, not sold,
 * and not already in a set of this offer — up to `COPY_PICKER_BOUND`, **searched here** (#2963) with
 * the Copies list's own search. The picker used to search its read in the browser, and a pool larger
 * than the bound was only ever searched over its oldest copies, as a sale's *Add copies* was (#2960).
 * `truncated` says when the bound still cut something. */
export async function listComposableCopies(
  ownerId: string,
  collectionId: string,
  opts: {
    offerId?: string;
    /** Only the copies not yet offered on this platform (#2299) — what Generate offers would take there. */
    notOfferedPlatformId?: string;
    /** Only the copies on no open offer, on any platform (#2338) — `offerId` and `ownOffers` (a
     *  proposal's or a post's own lots) excepted. */
    notOnOpenOffer?: boolean;
    ownOffers?: OwnOffers;
    areaIds?: string[];
    /** The stamps' issue formats (#2440); empty is every one. */
    issueFormatIds?: string[];
    year?: number | "none";
  } & CopyPickerServerSearch = {}
): Promise<{ items: ItemListItem[]; truncated: boolean }> {
  const { items, nextCursor } = await listItemsPaginated(ownerId, collectionId, {
    forSale: true,
    deliveryStates: ["delivered"],
    excludeGone: true,
    notInOfferId: opts.offerId,
    notOfferedPlatformId: opts.notOfferedPlatformId,
    ...(opts.notOnOpenOffer
      ? {
          notOnOpenOffer: true,
          openOfferExcept: { ...opts.ownOffers, ...(opts.offerId ? { offerId: opts.offerId } : {}) },
        }
      : {}),
    areaIds: opts.areaIds,
    issueFormatIds: opts.issueFormatIds,
    search: opts.search,
    searchExact: opts.searchExact,
    catalogVendorId: opts.catalogVendorId,
    catalogNumber: opts.catalogNumber,
    catalogScope: opts.catalogScope,
    year: opts.year,
    sortDir: "asc",
    pageSize: COPY_PICKER_BOUND,
  });
  return { items, truncated: nextCursor !== null };
}

export interface ComposeTargetSet {
  offerSetId: string;
  label: string;
  itemIds: string[];
  itemLabels: string[];
  /** Which of the copies being added this set already holds. A destination is only *disabled* when
   * it holds every one of them (nothing left to add); holding some is a note, and those copies are
   * dropped from the add — a selection is rarely all-or-nothing (#372/#373). */
  containsItemIds: string[];
  /** What the picker's search matches this set on beyond its own labels (#867): its copies' stamp
   * names, issue names and location refs (#303), lowercased and run together. One string per set
   * rather than a field per copy — the client only ever asks *does this set match*, and a set of
   * forty singles would otherwise send forty objects to answer it. */
  searchText: string;
  /** The same set's copies' catalog numbers as **match keys** — vendor + area prefix + number,
   * normalized (#104) — so `Mi PL 200`, `PL200` and bare `200` all hit. Resolved here rather than
   * on the client because the prefix depends on the stamp's area and its issue's override (#377),
   * which is exactly what the labeller already had to work out to name the set. */
  catalogKeys: string[];
}

export interface ComposeTargetOffer {
  offerId: string;
  platformId: string;
  platformName: string;
  /** The stored listing title (#209), or null while the offer has none. The row's **primary**
   * label, spelled `name ?? label` exactly as the offers list and every other offer surface spells
   * it (#1023) — the picker used to read the derived label alone, so a listing could not be found
   * by the title the collector had written on it, while the search box promised *by offer*. */
  name: string | null;
  /** Label derived from the offer's sets. The primary label while `name` is null, and the
   * **secondary** line beneath it once there is one — a collector who recognises a listing by its
   * contents rather than by its title still can. Kept as its own field rather than concatenated
   * onto the title: one joined string truncates worse and gives the search nothing to aim at. */
  label: string;
  price: string;
  currency: string;
  state: OfferState;
  sets: ComposeTargetSet[];
  /** Which of the copies being added are already listed somewhere in this offer (any set) — an
   * offer never lists the same copy twice, so a new set may not hold them either. */
  containsItemIds: string[];
  /** Which of the copies being added this offer would duplicate (#513, narrowed by #732): one of
   * its sets already lists exactly these stamps in exactly these conditions through other copies,
   * which is the entry Colnect refuses a second of. Empty where the overlap is partial — a single
   * out of a listed series duplicates nothing. A warning the picker shows — never a reason to
   * disable the destination. */
  collidingItemIds: string[];
}

export interface ComposeTargets {
  offers: ComposeTargetOffer[];
}

const COMPOSE_TARGET_STATES = ["preparing", "ready", "pending", "active", "paused"] as const;
const COMPOSE_STATE_RANK: Record<string, number> = { preparing: 0, ready: 1, pending: 2, active: 3, paused: 4 };

/**
 * What the picker draws of an offer, and nothing else (#867).
 *
 * `OFFER_SELECT` served this read until the picker's opening cost was measured: the picker prints a
 * title, a derived label, a platform, a price and a state, so the auction pair, the drift and
 * listing dates, the bidder count and the per-set `saleLines` probe were all read and thrown away.
 * What it adds is the two fields the set's own search keys need — the copy's location ref and its
 * stamp's issue *name* — neither of which belongs in the shared select, since no other reader of a
 * set searches it.
 *
 * A superset of `STAMP_LABEL_SELECT`, because the labeller names these sets.
 */
const COMPOSE_TARGET_SELECT = {
  id: true,
  // The stored listing title (#1023). A scalar on a row this read already loads: no join, no
  // enrichment pass, and nothing else here widens — #867 narrowed this select for the picker's
  // opening time and that measurement still stands.
  name: true,
  platformId: true,
  price: true,
  currency: true,
  state: true,
  platform: { select: { name: true } },
  sets: {
    select: {
      id: true,
      title: true,
      items: {
        select: {
          itemId: true,
          sortOrder: true,
          item: {
            select: {
              locationRef: true,
              stamp: {
                select: {
                  ...STAMP_LABEL_SELECT.stamp.select,
                  issueMemberships: { select: { issueId: true, issue: { select: { name: true } } }, take: 1 },
                },
              },
            },
          },
        },
      },
    },
    orderBy: OFFER_SETS_ORDER_BY,
  },
} as const;

/** Offers copies can be added to from the inventory list (#188): the collection's non-terminal
 * offers (preparing / ready / pending / active / paused, all platforms), each with its sets, ordered
 * preparing → ready → pending → active → paused then newest first. When `itemIds` is given, the sets and
 * offers already holding any of those copies report which ones, so the picker can disable a
 * destination that has nothing left to gain and note the rest (an offer never lists a copy twice).
 *
 * **It enriches nothing** (#867). It used to hand back every copy in every set of every one of
 * those offers, run through `listItemsPaginated`, so that a set's *Show contents* had rows ready —
 * details that stay collapsed unless the collector opens one. Measured on a seeded collection that
 * was two thirds of the read's time and **94% of its response**: 4.1 MiB of JSON at 2700 listed
 * copies, for rows almost none of which are ever looked at. The rows now come from
 * {@link listComposeTargetSetCopies} when a set is actually expanded, and what stays behind is the
 * one thing the closed picker genuinely needs them for — the search keys on each set.
 *
 * **It still reads every non-terminal offer, and that is a decision.** Two narrower reads were
 * considered against the same measurement and both rejected, so that neither is proposed again as
 * an easy saving:
 *
 * - *Skip the picker on the known-destination path* — the selection bar's **Add to #3008 instead**
 *   (#513) arrives with the offer already chosen, so the list could be skipped or resolved to that
 *   one offer. But **the picker opening is the confirmation**: the shortcut exists to let the
 *   collector look at the listing that already holds these stamps before adding to it, and a path
 *   that resolves without opening removes the step it was built for. That is worth more than the
 *   latency it would buy. It would also help only that one caller — the plain *Add to offer* is the
 *   same picker paying the same cost with no destination in hand.
 * - *Narrow the list to the platform, or to the colliding offers* — the cheap quarter of the cost
 *   (25% of the time, 6% of the response). The picker's facet panel counts **All / Preparing /
 *   Ready / Active / Paused** off this very list, so a narrowed first read makes all five wrong
 *   until a second one lands, and a count that is briefly a lie is worse than one that is briefly
 *   absent.
 */
export async function listComposeTargets(
  ownerId: string,
  collectionId: string,
  itemIds: string[] = []
): Promise<ComposeTargets> {
  await assertCollectionOwner(ownerId, collectionId);
  const adding = new Set(itemIds);
  const rows = await prisma.offer.findMany({
    where: { collectionId, state: { in: [...COMPOSE_TARGET_STATES] } },
    orderBy: { createdAt: "desc" },
    select: COMPOSE_TARGET_SELECT,
  });
  const labeller = await makeOfferLabeller(collectionId);
  // Which offers would list a stamp twice in one condition (#513). Read for every listed offer at
  // once rather than per row, and on the same states this query already narrowed to.
  const colliding = await collidingItemIds(collectionId, itemIds);

  const offers: ComposeTargetOffer[] = rows
    .map((r) => {
      const sets: ComposeTargetSet[] = r.sets.map((s) => ({
        offerSetId: s.id,
        label: labeller.set(s),
        itemIds: s.items.map((li) => li.itemId),
        itemLabels: s.items.map((li) => labeller.copy(li.item.stamp)),
        containsItemIds: s.items.map((li) => li.itemId).filter((id) => adding.has(id)),
        // Built through the same pure pair the client matches with (`offer-compose-search.ts`), so
        // the two halves of one behaviour cannot drift apart unnoticed.
        searchText: composeSetSearchText(
          s.items.flatMap((li) => [
            li.item.stamp.name,
            li.item.stamp.issueMemberships[0]?.issue.name ?? null,
            li.item.locationRef,
          ])
        ),
        catalogKeys: composeSetCatalogKeys(
          s.items.flatMap((li) => labeller.catalogNumbers(li.item.stamp))
        ),
      }));
      return {
        offerId: r.id,
        platformId: r.platformId,
        platformName: r.platform.name,
        name: r.name,
        label: labeller.offer(r.sets),
        price: r.price.toFixed(2),
        currency: r.currency,
        state: (isOfferState(r.state) ? r.state : "active") as OfferState,
        sets,
        containsItemIds: [...new Set(sets.flatMap((s) => s.containsItemIds))],
        collidingItemIds: colliding.get(r.id) ?? [],
      };
    })
    .sort(
      (a, b) => (COMPOSE_STATE_RANK[a.state] ?? 9) - (COMPOSE_STATE_RANK[b.state] ?? 9)
    );

  return { offers };
}

/**
 * The enriched copies of **one** set of the picker's target offers (#867), for the rows behind its
 * *Show contents* toggle.
 *
 * This is what {@link listComposeTargets} used to do for every set of every non-terminal offer in
 * the collection before the picker had drawn anything. Per set and on demand, the same read costs
 * what one opened detail is worth, and React Query keeps it for the rest of the dialog's life.
 *
 * Scoped through the set's own offer, so a set id from another collection reads as absent rather
 * than as somebody else's copies; `null` is that answer, and the route turns it into a 404.
 */
export async function listComposeTargetSetCopies(
  ownerId: string,
  collectionId: string,
  offerSetId: string
): Promise<ItemListItem[] | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const set = await prisma.offerSet.findFirst({
    where: { id: offerSetId, offer: { collectionId } },
    select: { items: { select: { itemId: true } } },
  });
  if (!set) return null;
  const ids = set.items.map((li) => li.itemId);
  if (ids.length === 0) return [];
  return (await listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length })).items;
}

// ── Mutations ────────────────────────────────────────────────────────────────

export interface OfferInput {
  platformId: string;
  url: string | null;
  /** How the listing is sold (#449). A property of this listing, not of the platform — a marketplace
   * running both formats carries offers of either kind. Optional, defaulting to `fixed`: a caller
   * that says nothing is describing a quick buy, which is the only thing an offer could be before. */
  listingType?: OfferListingType;
  /** The listing's current figure — the asking price of a quick buy, the standing bid of an auction
   * (#449). Same column, same meaning to everything downstream: the live number. */
  price: string;
  /** First-offer fallback currency (#196): used only to set the platform's currency when it has
   * none yet. Ignored once the platform has a currency — the offer is locked to the platform's. */
  currency: string;
  /** What an auction opened at (#449), or null/absent — on a quick buy, and on an auction whose
   * opening figure was not noted. Storing it on a `fixed` listing would be a figure describing a
   * format this listing is not in, so the domain drops it there rather than keeping a contradiction. */
  startingPrice?: string | null;
  /** When an auction closes (#490), or null. Dropped on a quick buy for the same reason
   * `startingPrice` is: a fixed-price listing does not end of its own accord, and a date saying it
   * does would describe a format this listing is not in. On a connected platform the sync (#481)
   * keeps this current on its own — including through a marketplace's automatic relist. */
  endsAt?: Date | null;
  /** The date the listing went live (#257), or null when not recorded. Edited on the header form
   *  only: a new offer is not up, so it has none until **Publish** stamps it (#2322) —
   *  {@link NewOfferInput} states none. */
  listingDate: Date | null;
  /** The Facebook group the auction is in (#1544; ADR-0061) — required on the Facebook platform and
   * ignored on every other. */
  facebookGroupId?: string | null;
  /** A Facebook auction's bid increment (#1544), or null/absent for the group's default on create. */
  bidIncrement?: string | null;
  /** The title the collector gave the offer on the *New offer* form (#1794), create only. Absent is
   *  *not stated*: the platform's template titles it and keeps following the composition. Stated, it
   *  is the offer's title exactly as one written on the offer's own screen (#380): wording is
   *  `nameEdited`, and blank is no title, back on the template — saved empty, never filled in by the
   *  creation itself. Ignored by {@link updateOffer}, whose form has no title. */
  name?: string | null;
}

/**
 * What a new offer is made from (#2322): an {@link OfferInput} with no listing date — `null` is the
 * only one it may state — and, like the offer input itself, no status. Every offer the app makes starts `preparing` and goes through its
 * ordinary life from there: **Mark ready**, where its photos are made and its checks are asked, then
 * **Publish** / **Activate**, which stamps the listing date. A listing already up elsewhere is recorded
 * the same way. Settled with the collector on 2026-11-01, after a remembered *Active* had made every
 * later offer skip **Mark ready** unnoticed.
 */
export type NewOfferInput = Omit<OfferInput, "listingDate"> & { listingDate?: null };

/**
 * Everything a header form says about how an offer is priced (#449), resolved in one place so the
 * create, duplicate and edit paths cannot disagree about any of it.
 *
 * Three decisions live here:
 *
 * - **The format.** Taken from the form, falling back to the platform's own default (#449, the
 *   `defaultStartingPrice` rule of #362: read at creation and then owned by the offer) and then to
 *   `fixed`. An edit passes no platform defaults — switching platforms must not re-describe a
 *   listing that already exists.
 * - **The opening figure**, on an auction: the form's, else the platform's default starting price.
 *   That default exists only on an auction platform, which is why there is no fallback of any kind
 *   for a quick buy — its price follows from the goods, and the two suggestions that describe the
 *   goods already answer it.
 * - **No live price is invented.** An auction's `price` is an *observation* of the bidding, so a
 *   listing nobody has bid on carries none — the opening figure is never copied into it. That is
 *   what {@link pricingReadyFor} exists for: going live asks an auction for its *starting* price,
 *   not for a bid nobody has placed.
 * - **The auction-only pair.** A `fixed` listing clears both — the opening figure describes a format
 *   this listing is not in, and a quick buy's price is the seller's own, so nothing moves it behind
 *   their back and there is nothing to have last checked. An auction dates its price, the figure on
 *   the form having just been read off the listing; an undated bid is what the auction lot's
 *   `checkedAt` (#351) exists to prevent.
 */
function resolveOfferPricing(
  input: Pick<OfferInput, "listingType" | "startingPrice">,
  price: string,
  platformDefaults?: { defaultListingType: string | null; defaultStartingPrice: string | null }
): {
  listingType: OfferListingType;
  price: string;
  startingPrice: string | null;
  priceCheckedAt: Date | null;
} {
  const listingType = normalizeListingType(
    input.listingType ?? platformDefaults?.defaultListingType
  );
  if (!isAuctionListing(listingType)) {
    return { listingType, price, startingPrice: null, priceCheckedAt: null };
  }
  const submitted = input.startingPrice ?? null;
  const startingPrice =
    submitted && hasPrice(submitted) ? submitted : (platformDefaults?.defaultStartingPrice ?? submitted);
  return {
    listingType,
    price,
    startingPrice,
    priceCheckedAt: hasPrice(price) ? new Date() : null,
  };
}

/** The figure a live-bound offer is missing (#336, #449), or null when its pricing is complete: the
 * asking price on a quick buy, the **starting** price on an auction — whose current price is an
 * observation of the bidding and so is never required. Returned rather than thrown, because each
 * call site says it in its own words and the collector must be sent to the field that fixes it. */
function missingPriceField(
  listingType: OfferListingType,
  to: OfferState,
  price: string,
  startingPrice: string | null
): "asking price" | "starting price" | null {
  if (pricingReadyFor(listingType, to, price, startingPrice)) return null;
  return isAuctionListing(listingType) ? "starting price" : "asking price";
}

/**
 * Create an offer on a platform (ADR-0013, #188). It starts `preparing`, always (#2322).
 * `opts.seedItemIds` (the quick-start / add-to-offer create path, #189/#241) seeds its first set
 * **atomically** — offer + set commit together, or nothing does. `opts.seedPerCopy`
 * splits that seed into one single-copy set each (#372), the shape a quantity listing needs.
 * Currency is inherited
 * from the platform (#196) — locked to the platform's, or set from `input.currency` on the first
 * offer/sale and snapshotted here. Sets beyond the seed are composed on the detail screen.
 */
export async function createOffer(
  ownerId: string,
  collectionId: string,
  input: NewOfferInput,
  opts: {
    seedItemIds?: string[];
    seedPerCopy?: boolean;
    /** Further writes that must stand or fall with the new offer, run inside its transaction once the
     *  offer and its seed exist. Composing a series out of single offers (#1211) takes the copies'
     *  sets out of their old offers here: no new offer without that, and none of that without it. */
    inTransaction?: (tx: DbTransaction, offerId: string) => Promise<void>;
  } = {}
): Promise<string> {
  const prepared = await prepareOfferCreation(ownerId, collectionId, input, opts);
  const offerId = await prisma.$transaction(async (tx) => {
    const id = await writeOfferCreation(tx, prepared);
    await opts.inTransaction?.(tx, id);
    return id;
  });
  await finishOfferCreation(ownerId, offerId, prepared);
  return offerId;
}

/** The Facebook half of an offer (#1544), or the refusal it resolved to. */
function facebookOrRefuse(
  resolution: FacebookOfferResolution
): Extract<FacebookOfferResolution, { ok: true }> {
  if (!resolution.ok) throw new OfferActionBlockedError("facebook-group", resolution.message);
  return resolution;
}

/** How a Facebook offer is priced (#1544; ADR-0061 §6): sold as its group says where the form says
 *  nothing — an auction or, since #1671, a quick buy — and an auction opening at the group's amount
 *  where the form states none: the platform's own `defaultListingType` and `defaultStartingPrice`
 *  rule (#362, #449), with the group's settings in their place. Anything else is the platform's
 *  ordinary resolution. */
function facebookPricingDefaults(
  platform: { defaultListingType: string | null; defaultStartingPrice: string | null },
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): { defaultListingType: string | null; defaultStartingPrice: string | null } {
  if (!facebook.facebookGroupId) return platform;
  return { defaultListingType: facebook.listingType, defaultStartingPrice: facebook.defaultStartingPrice };
}

/** A Facebook offer's bid increment as it is stored: an auction's, and none on a quick buy (#1671),
 *  which has no bidding for it to step. */
function facebookIncrementFor(
  listingType: OfferListingType,
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): string | null {
  return isAuctionListing(listingType) ? facebook.bidIncrement : null;
}

/** A Facebook group's `catalogPercent` opening figure over the copies an offer is created with (#1663),
 *  or null where none of them carries a catalogue value. The share is of **one set's** worth — the
 *  copies' catalogue value averaged over the sets that carry one, in the offer's currency — because a
 *  buyer takes one set: the figure the offer's own suggested price is (#230), and what the offer form
 *  takes its share of. No rate to the offer's currency is no figure, never one in the wrong currency. */
async function catalogShareOfSets(
  collectionId: string,
  sets: string[][],
  currency: string,
  percent: number
): Promise<string | null> {
  const valued = sets.filter((itemIds) => itemIds.length > 0);
  if (valued.length === 0) return null;
  const [collection, holdings] = await Promise.all([
    prisma.collection.findUniqueOrThrow({ where: { id: collectionId }, select: { baseCurrency: true } }),
    getHoldingsValuationByGroup(
      collectionId,
      valued.map((itemIds, index) => ({ key: String(index), itemIds }))
    ),
  ]);
  let sum = 0;
  let count = 0;
  for (const summary of holdings.values()) {
    if (summary.pricedCount === 0) continue;
    sum += Number(summary.totalBaseAmount);
    count++;
  }
  if (count === 0) return null;
  let rate: number;
  try {
    rate = (await getOrFetchRate(collectionId, collection.baseCurrency, currency)).rate;
  } catch {
    return null;
  }
  return facebookDefaultStartingPrice("catalogPercent", percent, ((sum / count) * rate).toFixed(2));
}

/** A copy is in one active Facebook auction at a time (ADR-0061 §5), so a Facebook offer refuses a
 *  copy another Facebook auction that is up already holds — by name, the whole add, #639's shape:
 *  that auction may have ended without being closed here, and dropping the copy quietly would hide
 *  it. `offer.id` is null while the offer is still being created. */
async function assertNotInAnotherFacebookAuction(
  collectionId: string,
  offer: { id: string | null; facebookGroupId: string | null },
  itemIds: readonly string[]
): Promise<void> {
  if (!offer.facebookGroupId) return;
  const refusal = await facebookAuctionRefusal(collectionId, offer.id, itemIds);
  if (refusal) throw new OfferActionBlockedError("facebook-auction", refusal);
}

/** Everything {@link createOffer} decides and renders before it writes — split out so a caller making
 *  many offers in **one** transaction (#1287) creates each exactly as `createOffer` does. */
interface PreparedOfferCreation {
  collectionId: string;
  input: NewOfferInput;
  platform: Awaited<ReturnType<typeof assertPlatform>>;
  currency: string;
  pricing: ReturnType<typeof resolveOfferPricing>;
  seedComposition: { title: string | null; itemIds: string[] }[];
  texts: GeneratedListingTexts;
  photoConfig: Awaited<ReturnType<typeof seedPhotoConfig>>;
  colnectSaleId: string | null;
  facebook: Extract<FacebookOfferResolution, { ok: true }>;
}

async function prepareOfferCreation(
  ownerId: string,
  collectionId: string,
  input: NewOfferInput,
  opts: {
    seedItemIds?: string[];
    seedPerCopy?: boolean;
    /** The seed as several sets, each sold together (#1287) — the shape a multi-quantity offer of a
     *  series has. Takes precedence over `seedItemIds`. */
    seedSets?: string[][];
  }
): Promise<PreparedOfferCreation> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await assertPlatform(collectionId, input.platformId);
  // On Facebook the auction is in a group, which it must name and whose defaults it starts from
  // (#1544; ADR-0061 §6). A group with a currency of its own puts the auction in that currency —
  // settled with the collector on 2026-10-03 — and leaves the platform's lock (#196) untouched.
  const facebook = facebookOrRefuse(
    await resolveFacebookOffer(
      collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(input.platformId, platform.platformCurrency, input.currency));

  // Seed copies for the quick-start / add-to-offer create path (#189/#241): validate addability up
  // front, then write the first set inside the transaction. The offer starts `preparing` (#2322), so
  // none of what a live status asks — sets, a price, copies nobody has promised (#639) — is asked here:
  // **Mark ready** and **Publish** ask it.
  const requestedSeed = opts.seedSets ? opts.seedSets.flat() : opts.seedItemIds;
  const seedIds = requestedSeed?.length
    ? await assertAddableCopies(collectionId, requestedSeed)
    : [];
  if (requestedSeed?.length && seedIds.length === 0) {
    throw new OfferActionBlockedError("empty", "That copy can't be listed — it may have already sold.");
  }
  // A Facebook auction refuses copies another one that is up already holds (ADR-0061 §5), at any
  // state: putting them in is what the rule forbids, not only going live with them.
  await assertNotInAnotherFacebookAuction(collectionId, { id: null, facebookGroupId: facebook.facebookGroupId }, seedIds);

  // How the seed is packaged (#372): one set holding everything (a series sold together), or —
  // `seedPerCopy` — one single-copy set each, the quantity listing a stock of duplicates has to be
  // on a platform that refuses a second offer for the same stamp in the same condition.
  const addable = new Set(seedIds);
  const seedComposition = opts.seedSets
    ? opts.seedSets
        .map((set) => ({ title: null, itemIds: set.filter((itemId) => addable.has(itemId)) }))
        .filter((set) => set.itemIds.length > 0)
    : opts.seedPerCopy
      ? seedIds.map((itemId) => ({ title: null, itemIds: [itemId] }))
      : [{ title: null, itemIds: seedIds }];

  // Everything about how this listing is priced (#449): its format, the auction's opening figure and
  // the live price that follows from it — each falling back to the platform's own defaults (#362).
  // Those defaults are the *lowest* priority suggestion: a lot's suggested price (#190) and the
  // copies' catalog value (#230) both reach the form as a filled-in figure, so anything submitted
  // here already outranks them.
  //
  // A Facebook group opening at a share of catalogue value (#1663) has that share worked out here,
  // over the seed, for a creation no form priced — the Lot builder, quick offer mode, a composed
  // series, the generator. The form states its own figure, which outranks this one as above.
  const facebookDefaults =
    facebook.startingPricePercent !== null &&
    isAuctionListing(normalizeListingType(input.listingType ?? facebook.listingType)) &&
    !hasPrice(input.startingPrice ?? "")
      ? {
          ...facebook,
          defaultStartingPrice: await catalogShareOfSets(
            collectionId,
            seedComposition.map((set) => set.itemIds),
            currency,
            facebook.startingPricePercent
          ),
        }
      : facebook;
  const pricing = resolveOfferPricing(input, input.price, facebookPricingDefaults(platform, facebookDefaults));

  // Generate the listing texts (#209/#210, #266, #267) from the platform's configured templates over
  // the seed copies — the seed is the offer's first (and so far only) set. A field with no template
  // configured, or no seed copies yet, stays null: the name falls back to the derived label and the
  // longer texts stay empty until the collector composes and regenerates.
  const texts = await generateListingTexts(
    ownerId,
    collectionId,
    seedComposition,
    platform,
    platform.titleLanguage,
    // No id yet — a template using `{offerUrl}` is rendered again below, once the row exists (#415).
    null,
    platform.platformModule
  );

  // The offer's own photo configuration (#308), copied from the platform's defaults and its default
  // collage template. Held on the offer from here on, so changing a platform setting later never
  // alters this listing's photos.
  const photoConfig = await seedPhotoConfig(platform);

  // The listing's own id, where the form already knows the address (#696) — an offer is routinely
  // created for a listing that is already up. Resolved before the transaction so a code another
  // offer holds refuses the creation by name rather than as a constraint violation.
  const colnectSaleId = await resolveColnectSaleId(collectionId, null, input.url);
  return {
    collectionId,
    input,
    platform,
    currency,
    pricing,
    seedComposition,
    texts,
    photoConfig,
    colnectSaleId,
    facebook,
  };
}

/** The offer row and its seed, inside the caller's transaction. */
async function writeOfferCreation(
  tx: DbTransaction,
  prepared: PreparedOfferCreation
): Promise<string> {
  const {
    collectionId,
    input,
    platform,
    currency,
    pricing,
    seedComposition,
    texts,
    photoConfig,
    colnectSaleId,
    facebook,
  } = prepared;
  const offer = await tx.offer.create({
    data: {
      collectionId,
      // Inside the transaction, so a rolled-back creation returns the number too (#416).
      offerNo: await allocateOfferNumber(tx, collectionId),
      platformId: input.platformId,
      // A title stated on the form (#1794) is the collector's, as `patchOffer` would write it.
      ...(input.name === undefined
        ? { name: texts.name }
        : { name: input.name?.trim() || null, nameEdited: !!input.name?.trim() }),
      description: texts.description,
      privateNote: texts.privateNote,
      // The format the description is written in (#319), seeded from the platform for the same
      // reason the photo configuration is: this listing's text was composed for that field.
      descriptionFormat: normalizeDescriptionFormat(platform.descriptionFormat),
      ...photoConfig,
      url: input.url,
      colnectSaleId,
      // The whole pricing decision, resolved once above (#449): format, live price, and the
      // auction-only opening figure + check date.
      ...pricing,
      // An auction's closing time (#490), dropped on a quick buy exactly as the opening figure is:
      // a fixed-price listing has no ending of its own, so a date here would be about a format
      // this listing is not in.
      endsAt: isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null,
      // The group a Facebook offer is in (#1544), and an auction's increment; null everywhere else.
      facebookGroupId: facebook.facebookGroupId,
      bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
      currency,
      // Every new offer starts Preparing (#2322), with no listing date until **Publish** stamps one.
      state: "preparing",
    },
    select: { id: true },
  });
  // The seed is the new offer's first set(s) (#306); their copies start derived (catalog order).
  for (const [index, set] of seedComposition.entries()) {
    if (set.itemIds.length === 0) continue;
    await tx.offerSet.create({
      data: {
        offerId: offer.id,
        sortOrder: index,
        items: { create: set.itemIds.map((itemId) => ({ itemId })) },
      },
    });
  }
  return offer.id;
}

/** What follows a committed creation: the texts that need the offer's id, the category backfills, and
 *  a Facebook offer's post of one. */
async function finishOfferCreation(
  ownerId: string,
  offerId: string,
  prepared: PreparedOfferCreation
): Promise<void> {
  await syncOfferContextTexts(ownerId, offerId, prepared.platform);
  // An offer created **with** copies never passes through `addOfferSet`, so the category backfill
  // (#494) is repeated here for the same reason the texts are: the composition exists from the first
  // moment and the offer would otherwise sit with a blank Allegro card until something was added.
  await backfillAllegroCategory(ownerId, offerId);
  await backfillDelcampeCategory(offerId); // #609, the same question on the marketplace next door
  // A new Facebook offer is in a post from the moment it is made (#2116): its post of one lot, unless
  // the write that made it already put it in a post (Generate offers' *In a new post*, #2030).
  await placeInOneLotFacebookPost(offerId);
}

/**
 * Give a Facebook offer in no post its post of one lot (#2116, amending #1989 and ADR-0061 §2): every
 * Facebook offer is in a post from the moment it is made, so a post of one lot and a post of several
 * differ only in their templates — the same screen, number, title, moves and placeholders. Titled
 * with the offer's own title (#2068) and following it (`syncFollowingPostTitles`) until the post is
 * renamed by hand or gains a second lot. Run on creation, on a move onto Facebook, and on every move
 * up as a safety net. A no-op for an offer already in a post and off Facebook.
 */
export async function placeInOneLotFacebookPost(offerId: string): Promise<void> {
  const titles = await readOfferPostTitles([offerId]);
  await prisma.$transaction(async (tx) => {
    const offer = await tx.offer.findUnique({
      where: { id: offerId },
      select: { collectionId: true, facebookGroupId: true, facebookPostId: true },
    });
    if (!offer?.facebookGroupId || offer.facebookPostId) return;
    await writePostOfOne(tx, { id: offerId, ...offer, facebookGroupId: offer.facebookGroupId }, titles.get(offerId) ?? null);
  });
}

/** Lot 1 of a new post of one in the offer's group, inside the caller's transaction (#2116): numbered
 *  from the collection's counter, titled `title` — the offer's, read by the caller through
 *  `readOfferPostTitles` — and following the offer's title from then on. The offer must be in no post. */
export async function writePostOfOne(
  tx: DbTransaction,
  offer: { id: string; collectionId: string; facebookGroupId: string },
  title: string | null
): Promise<string> {
  const postNo = await allocateEntityNumber(tx, offer.collectionId, "facebookPost");
  const post = await tx.facebookPost.create({
    data: { collectionId: offer.collectionId, postNo, groupId: offer.facebookGroupId, title, titleFollowsOffer: true },
    select: { id: true },
  });
  await tx.offer.update({ where: { id: offer.id }, data: { facebookPostId: post.id, facebookLotNo: 1 } });
  return post.id;
}

/**
 * Bring the title of every post of one that follows its offer's (#2116) back in step with that
 * offer's title — after anything that can change it: its stored title (`patchOffer`), its generated
 * texts (`syncGeneratedTexts`, which every change to its sets runs), and at boot for what changed out
 * of sight (an area renamed under a derived label) and for the posts the migration made. `offerIds`
 * narrows it to those offers' posts; omitted, every following post. An offer with no title leaves its
 * post untitled (#1692). Returns how many titles it changed.
 */
export async function syncFollowingPostTitles(offerIds?: readonly string[]): Promise<number> {
  if (offerIds?.length === 0) return 0;
  const posts = await prisma.facebookPost.findMany({
    where: { titleFollowsOffer: true, ...(offerIds ? { lots: { some: { id: { in: [...offerIds] } } } } : {}) },
    select: { id: true, title: true, lots: { select: { id: true }, take: 2 } },
  });
  const ofOne = posts.filter((p) => p.lots.length === 1);
  if (ofOne.length === 0) return 0;
  const titles = await readOfferPostTitles(ofOne.map((p) => p.lots[0].id));
  let changed = 0;
  for (const post of ofOne) {
    const title = titles.get(post.lots[0].id) ?? null;
    if (title === post.title) continue;
    const { count } = await prisma.facebookPost.updateMany({
      where: { id: post.id, titleFollowsOffer: true },
      data: { title },
    });
    changed += count;
  }
  return changed;
}

/**
 * The title a post of one offer takes from it (#2068): the offer's display title — its stored title,
 * else the label derived from its sets — the reading the post's kit names the lot by. Keyed by offer
 * id; an offer with neither is left out, so its post stays untitled rather than take a stand-in
 * (#1692). The area tree is read only for a collection holding an offer with no stored title.
 */
export async function readOfferPostTitles(offerIds: readonly string[]): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (offerIds.length === 0) return titles;
  const rows = await prisma.offer.findMany({
    where: { id: { in: [...offerIds] } },
    select: {
      id: true,
      collectionId: true,
      name: true,
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labellers = new Map<string, OfferLabeller>();
  for (const row of rows) {
    const name = row.name?.trim();
    if (name) {
      titles.set(row.id, name);
      continue;
    }
    if (row.sets.length === 0) continue;
    let labeller = labellers.get(row.collectionId);
    if (!labeller) {
      labeller = await makeOfferLabeller(row.collectionId);
      labellers.set(row.collectionId, labeller);
    }
    const label = labeller.offer(row.sets).trim();
    if (label) titles.set(row.id, label);
  }
  return titles;
}

/** Render the listing texts once more, now that the offer has an id (#415). A no-op for every
 * platform whose templates do not name an offer-level token, which is why it can sit on the creation
 * path at all: the texts were already generated over the same composition a moment ago, and the only
 * thing that changed is that `{offerUrl}` now has an answer. It goes through
 * {@link syncGeneratedTexts} rather than repeating the write, so the edited-flag and terminal-state
 * rules stay in one place. */
async function syncOfferContextTexts(
  ownerId: string,
  offerId: string,
  platform: PlatformTemplates
): Promise<void> {
  if (!platformTemplatesUseOfferContext(platform)) return;
  // Only the texts that can name the offer: a title never does, and re-rendering it here would fill
  // in a title the collector cleared on the form a moment ago (#1794).
  await syncGeneratedTexts(ownerId, offerId, ["description", "privateNote"]);
}

export interface DuplicateOfferResult {
  id: string;
  /** Copies dropped from the clone because they had already sold elsewhere (ADR-0013 §4). */
  skippedCopies: number;
}

/** List the same composition on another platform (#200): clone an offer's sets + item membership
 * into a new `preparing` offer, prompting only for platform / price / currency (URL starts blank).
 * The clone is an independent snapshot (ADR-0013 §1) — editing either offer afterwards is
 * independent, since sets are copied rather than shared. Copies that have already sold elsewhere
 * (globally retired) are skipped, and any set left empty by that is dropped; the count of skipped
 * copies is returned so the caller can surface a note. Works from any source state — the clone is
 * always a fresh draft. */
export async function duplicateOffer(
  ownerId: string,
  sourceOfferId: string,
  input: NewOfferInput
): Promise<DuplicateOfferResult> {
  const ref = await assertOfferOwner(ownerId, sourceOfferId);
  const platform = await assertPlatform(ref.collectionId, input.platformId);
  // The clone is a new auction where it lands (#1544): on Facebook it names its own group, from its
  // own form, and starts from that group's defaults exactly as a fresh offer does.
  const facebook = facebookOrRefuse(
    await resolveFacebookOffer(
      ref.collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: true }
    )
  );
  const currency =
    facebook.currency ??
    (await resolvePlatformCurrency(input.platformId, platform.platformCurrency, input.currency));

  // Source composition + which of its copies have sold elsewhere (dropped from the clone).
  const sets = (
    await prisma.offerSet.findMany({
      where: { offerId: sourceOfferId },
      select: { title: true, items: { select: SET_ITEM_ORDER_SELECT } },
      orderBy: OFFER_SETS_ORDER_BY,
    })
    // The clone keeps the source's order at both levels (#306): sets in their explicit order, copies
    // in effective order — carrying the "hand-corrected" flag so a derived set stays derived.
  ).map((s) => ({ title: s.title, itemIds: orderedItemIds(s.items), manualItemOrder: hasManualItemOrder(s.items) }));
  const allItemIds = sets.flatMap((s) => s.itemIds);
  const soldRows = allItemIds.length
    ? await prisma.saleLineItem.findMany({
        where: { itemId: { in: allItemIds } },
        select: { itemId: true },
      })
    : [];
  const soldIds = new Set(soldRows.map((r) => r.itemId));

  let skippedCopies = 0;
  const cloneSets = sets
    .map((s) => {
      const keep = s.itemIds.filter((id) => !soldIds.has(id));
      skippedCopies += s.itemIds.length - keep.length;
      return { title: s.title, itemIds: keep, manualItemOrder: s.manualItemOrder };
    })
    .filter((s) => s.itemIds.length > 0);

  // Same pricing rules as a fresh creation (#449): the clone's format and opening figure are chosen
  // for its own platform. It starts `preparing` like every new offer (#2322), so nothing about it has
  // to be priced yet.
  const pricing = resolveOfferPricing(input, input.price, facebookPricingDefaults(platform, facebook));
  await assertNotInAnotherFacebookAuction(
    ref.collectionId,
    { id: null, facebookGroupId: facebook.facebookGroupId },
    cloneSets.flatMap((s) => s.itemIds)
  ); // ADR-0061 §5

  // Generate the clone's listing texts from the *new* platform's configured templates over its kept
  // sets (#209/#210, #266, #267) — the clone is a listing on another platform, so it gets that
  // platform's wording, not the source offer's. Null for every field that platform has no template for.
  const { name, description, privateNote } = await generateListingTexts(
    ownerId,
    ref.collectionId,
    cloneSets,
    platform,
    platform.titleLanguage,
    null, // as in `createOffer` (#415): the clone's own id exists only after the transaction.
    platform.platformModule
  );

  // Photo configuration follows the same rule as the texts (#308): the clone is a listing on another
  // platform, so it is seeded from *that* platform's defaults rather than copied from the source.
  const photoConfig = await seedPhotoConfig(platform);

  // As in `createOffer` (#696). A duplicate carries whatever URL its own form states — which is
  // ordinarily none, the clone being a listing that has not been posted yet — and a clone handed the
  // source's address is refused by name, since one live listing is one offer's.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, null, input.url);
  const id = await prisma.$transaction(async (tx) => {
    const offer = await tx.offer.create({
      data: {
        collectionId: ref.collectionId,
        offerNo: await allocateOfferNumber(tx, ref.collectionId), // #416, as in `createOffer`
        platformId: input.platformId,
        name,
        description,
        privateNote,
        // The format the description is written in (#319), seeded from the platform for the same
        // reason the photo configuration is: this listing's text was composed for that field.
        descriptionFormat: normalizeDescriptionFormat(platform.descriptionFormat),
        ...photoConfig,
        url: input.url,
        colnectSaleId,
        // The clone is a listing on another platform and is described by its own form (#449): the
        // same composition routinely goes up as a quick buy in one place and an auction in another,
        // so the format comes from that form (or the new platform's default) rather than being
        // carried over from the source.
        ...pricing,
        endsAt: isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null,
        facebookGroupId: facebook.facebookGroupId, // #1544, as in `createOffer`
        bidIncrement: facebookIncrementFor(pricing.listingType, facebook),
        currency,
        state: "preparing", // #2322, as in `createOffer`
      },
      select: { id: true },
    });
    for (const [index, s] of cloneSets.entries()) {
      await tx.offerSet.create({
        data: {
          offerId: offer.id,
          title: s.title,
          sortOrder: index,
          items: {
            create: s.itemIds.map((itemId, i) => ({
              itemId,
              // `itemIds` is already in effective order: a hand-corrected set is cloned with
              // explicit positions, a derived one stays derived (#306).
              sortOrder: s.manualItemOrder ? i : null,
            })),
          },
        },
      });
    }
    return offer.id;
  });

  await syncOfferContextTexts(ownerId, id, platform); // #415, as in `createOffer`
  await placeInOneLotFacebookPost(id); // #2116, as in `createOffer`
  return { id, skippedCopies };
}

/** Edit an offer's platform / URL / price. Terminal offers (sold / withdrawn) are frozen. Currency
 * is not edited here (#196): it is a per-offer snapshot inherited from the platform at creation, so
 * editing an offer never rewrites it. */
/**
 * The offer as a lot of a **sent** proposal (#2307): the refusal an edit of its title, price, format
 * or platform is answered with, and its opening figure for the header form's comparison — or null when
 * it is in no proposal, or in one that is not sent. A sent proposal stays as the buyer saw it, and the
 * offer's own screen is the other way its lots could change.
 */
async function sentProposalLot(offerId: string): Promise<{ refusal: string; startingPrice: string | null } | null> {
  const row = await prisma.offer.findUnique({
    where: { id: offerId },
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
  offerId: string,
  input: OfferInput
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  const platform = await assertPlatform(ref.collectionId, input.platformId);
  // The Facebook half (#1544): the group stays editable — an archived one may be kept, not chosen —
  // and none of its defaults are read again. A lot of a multi-lot post shares its post's group, so
  // it moves to another only by leaving the post first; a post of one not yet up moves with its
  // offer (#2116).
  const facebook = facebookOrRefuse(
    await resolveFacebookOffer(
      ref.collectionId,
      { id: input.platformId, platformModule: platform.platformModule },
      input,
      { create: false, currentGroupId: ref.facebookGroupId }
    )
  );
  const current = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { facebookPostId: true, facebookLotNo: true },
  });
  const postId = current?.facebookPostId ?? null;
  const regrouped = !!postId && !!facebook.facebookGroupId && facebook.facebookGroupId !== ref.facebookGroupId;
  if (regrouped) {
    const lots = await prisma.offer.findMany({ where: { facebookPostId: postId }, select: { state: true } });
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
    const refusal = await facebookLotTypeRefusal(postId, offerId, pricing.listingType);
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
  const sentLot = await sentProposalLot(offerId);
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
  const before = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { startingPrice: true },
  });
  // The figure the listing states moved (#3046) — the price of a quick buy, the starting price of an
  // auction, across a change of type too — which dates the price for the review and drops the
  // strategy that had set it: the form is the collector's own figure.
  const statedBefore = isAuctionListing(ref.listingType) ? (before?.startingPrice?.toFixed(2) ?? null) : ref.price;
  const statedAfter = isAuctionListing(pricing.listingType) ? pricing.startingPrice : pricing.price;
  const statedPriceChanged = amountOrNull(statedBefore) !== amountOrNull(statedAfter);
  // The listing's own id follows its address (#696), exactly as it does on the in-place edit.
  const colnectSaleId = await resolveColnectSaleId(ref.collectionId, offerId, input.url);
  const endsAt = isAuctionListing(pricing.listingType) ? (input.endsAt ?? null) : null;
  // An offer's own post template (#1780) was written for the type it had — its placeholders are that
  // type's — so a change of type, or a move off Facebook, drops it and the post follows the group's
  // template again. The form warns before saving; nothing is translated between the two types.
  const dropsOwnTemplate = !facebook.facebookGroupId || pricing.listingType !== ref.listingType;
  await prisma.$transaction(async (tx) => {
    // Moved off Facebook: a lot leaves its post, which renumbers or goes (ADR-0061 §2) — a post of
    // one goes with it (#2116).
    if (postId && !facebook.facebookGroupId) await detachFacebookLot(tx, offerId);
    // A post of one not yet up follows its offer into another group (#2116).
    if (regrouped) await tx.facebookPost.update({ where: { id: postId }, data: { groupId: facebook.facebookGroupId! } });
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
    where: { id: offerId },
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
    await pruneFacebookLotPhotos(ref.collectionId);
    await syncFacebookPostLotPhotos(postId);
  }
  // Moved onto Facebook, it is a Facebook offer, so it is in a post (#2116) — one of its own.
  if (!postId && facebook.facebookGroupId) await placeInOneLotFacebookPost(offerId);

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
    await markListingContentChanged(offerId);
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
  offerId: string,
  patch: OfferPatch,
  options: {
    /** The pricing strategy that gave this patch's price (#3046) — remembered on the offer, so an
     *  edit of that strategy makes it due for a price review. Any other write of the price clears it. */
    pricedByStrategyId?: string;
  } = {}
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const touchesFrozenField =
    patch.platformId !== undefined || patch.price !== undefined || patch.startingPrice !== undefined;
  if (isTerminalState(ref.state) && touchesFrozenField) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only and cannot be edited.`);
  }
  // A lot of a sent proposal keeps the title and price the buyer was sent (#2307).
  if (touchesFrozenField || patch.name !== undefined) {
    const sentLot = await sentProposalLot(offerId);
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
    const target = await assertPlatform(ref.collectionId, patch.platformId);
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
      ? await prisma.offer.findUnique({
          where: { id: offerId },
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
      ? await resolveColnectSaleId(ref.collectionId, offerId, patch.url)
      : null;
  // The figure the listing states changed (#3046): a quick buy's price, an auction's starting price
  // — never an auction's current bid, which is an observation. It dates the price for the review
  // and records which strategy, if any, wrote it.
  const statedPriceChanged = isAuctionListing(ref.listingType)
    ? patch.startingPrice !== undefined &&
      amountOrNull(patch.startingPrice) !== amountOrNull(before?.startingPrice?.toFixed(2) ?? null)
    : patch.price !== undefined && amountOrNull(patch.price) !== amountOrNull(ref.price);
  await prisma.offer.update({
    where: { id: offerId },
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
  if (patch.name !== undefined) await syncFollowingPostTitles([offerId]);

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
    await markListingContentChanged(offerId);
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
  offerId: string,
  config: OfferPhotoConfigInput
): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.update({
    where: { id: offerId },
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

/** Regenerate **one** of an offer's generated listing texts (#209/#210, #266, #267) — its title,
 * description or private note — from the platform's current template over the offer's present
 * composition, overwriting any manual edit. That is also how a hand-written field is handed **back**
 * to the template (#380): the ↻ clears the field's edited flag, so it follows the composition again.
 * Returns the new value (null when the platform has no
 * template for that field, or the offer lists nothing yet: the title then falls back to the derived
 * label and the longer texts stay empty). Allowed in every state — these are record-keeping, never a
 * live claim.
 *
 * `language` (#297) regenerates in a language other than the platform's own — a one-off override,
 * not remembered: only the resulting text is stored, and it stays editable (#209). */
export async function regenerateOfferText(
  ownerId: string,
  offerId: string,
  field: OfferTextField,
  language?: string | null
): Promise<string | null> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const platform = await assertPlatform(ref.collectionId, ref.platformId);
  const composition = await offerComposition(offerId);
  // The offer's own template wins where it has one (#774), exactly as it does when the composition
  // changes — ↻ is the *explicit* form of the same act, so the two must render the same text.
  const own = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  // Only the asked-for field's template is handed to the generator, so the others are neither
  // rendered nor written — a regenerated description never disturbs a hand-edited title. Which
  // template that is comes from {@link effectiveTemplate}, the same call `getOfferDetail` enables
  // the control on, so *would ↻ produce something* and *what does ↻ render* cannot part (#1146).
  const template = effectiveTemplate(field, own, platform);
  const only: PlatformTemplates = {
    titleTemplate: null,
    descriptionTemplate: null,
    privateNoteTemplate: null,
    titleLanguage: platform.titleLanguage,
    ...(field === "name"
      ? { titleTemplate: template }
      : field === "description"
        ? { descriptionTemplate: template }
        : { privateNoteTemplate: template }),
  };
  const texts = await generateListingTexts(
    ownerId,
    ref.collectionId,
    composition,
    only,
    language === undefined ? platform.titleLanguage : language,
    offerId,
    platform.platformModule
  );
  const value = texts[field];
  // What the field said before, so a ↻ that reproduces the text already there is not reported as a
  // change to the live listing (#542) — which is exactly what it is on an unedited field following
  // the template. Read only while the offer is up.
  const before = isListedState(ref.state)
    ? await prisma.offer.findUnique({
        where: { id: offerId },
        select: { name: true, description: true, privateNote: true },
      })
    : null;
  await prisma.offer.update({
    where: { id: offerId },
    data: { [field]: value, [EDITED_FLAG[field]]: false },
  });
  if (field === "name") await syncFollowingPostTitles([offerId]); // #2116
  if (before && before[field] !== value) {
    await markListingContentChanged(offerId);
  }
  return value;
}

/**
 * ↻ Regenerate on the title and on the description at once (#1983): each field with a template to
 * render from ({@link hasEffectiveTemplate}, the control's own enablement) is regenerated exactly as
 * {@link regenerateOfferText} does, a hand-written one included; a field with none is left as it is
 * rather than emptied.
 */
export async function regenerateOfferTitleAndDescription(ownerId: string, offerId: string): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const platform = await assertPlatform(ref.collectionId, ref.platformId);
  const own = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  for (const field of ["name", "description"] as const) {
    if (hasEffectiveTemplate(field, own, platform)) await regenerateOfferText(ownerId, offerId, field);
  }
}

/** The `Offer` column recording that a generated text was written by hand (#380). */
const EDITED_FLAG: Record<OfferTextField, "nameEdited" | "descriptionEdited" | "privateNoteEdited"> = {
  name: "nameEdited",
  description: "descriptionEdited",
  privateNote: "privateNoteEdited",
};

// The two writes behind `Offer.listingContentChangedAt` live in `offer-listing-sync.ts` since #700:
// **selling** part of an offer is the one change that causes drift from outside this module, and
// `sales.ts` has no business importing the offers domain to make that write. Every call below is
// unchanged; what moved is where the rule is written down, so there is one of it rather than two.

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
  offerId: string,
  /** The collection the caller was authorized for, when a route names one (#2806): an offer of
   *  another collection is not reached through it, even the same owner's — `recordOfferListed`'s
   *  rule (#2743). The offer screen's own action names none, its session reaching every one. */
  collectionId?: string
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (collectionId !== undefined && ref.collectionId !== collectionId) {
    throw new Error("Offer not found or access denied.");
  }
  if (isListedState(ref.state) && (await prisma.offerSet.count({ where: { offerId } })) === 0) {
    throw new OfferActionBlockedError(
      "empty",
      "This offer has no sets left, so its listing cannot match it. Take the listing down on the platform, then withdraw the offer."
    );
  }
  await clearListingContentChanged(offerId);
}

/**
 * **Listing closed** (#2343): the collector has ended, on its own platform, the listing of an offer
 * that sold here through a sale on another platform. Clears `listingToCloseAt` and nothing else — the
 * offer stays `sold`. A no-op on an offer carrying no such flag.
 */
export async function markOfferListingClosed(ownerId: string, offerId: string): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.updateMany({
    where: { id: offerId, listingToCloseAt: { not: null } },
    data: { listingToCloseAt: null },
  });
}

/**
 * Bring the offer's generated listing texts back in step with what it actually lists (#380).
 *
 * Called after **every** mutation that changes what {@link offerComposition} returns — a set added or
 * removed, copies added to one, a set renamed, either order rearranged. Each field is re-rendered
 * from the platform's template, and written only when:
 *
 * - the collector has **not** written that field themselves (`*Edited`, set by {@link patchOffer} and
 *   cleared by {@link regenerateOfferText}). A hand-written listing is the author's, and a listing
 *   growing by one copy is no reason to throw their wording away; and
 * - the platform actually configures a template for it. A template since cleared leaves the last
 *   generated text standing rather than emptying a live listing's description as a side effect of a
 *   settings change elsewhere.
 *
 * Terminal offers are left alone entirely: what a sold listing said is history.
 *
 * This subsumes the old title backfill (#365): an offer created empty rendered its title over no
 * copies at all, so nothing was written — composing it now writes the title, for the same reason it
 * refreshes it later.
 */
export async function syncGeneratedTexts(
  ownerId: string,
  offerId: string,
  /** The fields to bring back in step — all three unless a caller knows only some can have moved. */
  fields: readonly OfferTextField[] = ["name", "description", "privateNote"]
): Promise<void> {
  await writeGeneratedTexts(ownerId, offerId, fields);
  // The offer's title may have moved — its generated one, or the label its sets give it when it has
  // none — and a post of one following it moves with it (#2116).
  if (fields.includes("name")) await syncFollowingPostTitles([offerId]);
}

async function writeGeneratedTexts(
  ownerId: string,
  offerId: string,
  fields: readonly OfferTextField[]
): Promise<void> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      collectionId: true,
      platformId: true,
      state: true,
      nameEdited: true,
      descriptionEdited: true,
      privateNoteEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
    },
  });
  if (!offer) return;
  // A sold or withdrawn listing is a *record* of what was listed, so nothing rewrites its wording
  // behind the collector's back — ↻ Regenerate still works there, deliberately, because that is an
  // explicit act. (The only composition change a terminal offer allows is removing a set.)
  if (isOfferState(offer.state) && isTerminalState(offer.state)) return;
  const platform = await assertPlatform(offer.collectionId, offer.platformId);
  // Only the fields still following the template are rendered at all — the generator is handed
  // nothing for the others, so an edited field costs neither a render nor a write.
  // **The offer's own template wins where it has one** (#774). A listing that carries one is saying
  // that the platform's is not the right wording *for this listing* — which is the whole of what a
  // bulk lot is: a hundred unrelated stamps whose title cannot be an enumeration. Null everywhere
  // else, which is what every offer written before this says, so nothing else changes.
  const templates: PlatformTemplates = {
    titleTemplate:
      offer.nameEdited || !fields.includes("name") ? null : (offer.nameTemplate ?? platform.titleTemplate),
    descriptionTemplate:
      offer.descriptionEdited || !fields.includes("description")
        ? null
        : (offer.descriptionTemplate ?? platform.descriptionTemplate),
    privateNoteTemplate:
      offer.privateNoteEdited || !fields.includes("privateNote") ? null : platform.privateNoteTemplate,
    titleLanguage: platform.titleLanguage,
  };
  if (!templates.titleTemplate?.trim() && !templates.descriptionTemplate?.trim() && !templates.privateNoteTemplate?.trim()) {
    return;
  }
  const composition = await offerComposition(offerId);
  const texts = await generateListingTexts(
    ownerId,
    offer.collectionId,
    composition,
    templates,
    platform.titleLanguage,
    offerId,
    platform.platformModule
  );
  // A field whose template rendered nothing at all (an empty offer, every token blank) keeps what it
  // has: the derived label already stands in for a missing title, and blanking a description because
  // one render came out empty would lose more than it fixed.
  const data = Object.fromEntries(
    (Object.keys(texts) as OfferTextField[])
      .filter((field) => texts[field] !== null)
      .map((field) => [field, texts[field]])
  );
  if (Object.keys(data).length > 0) {
    await prisma.offer.update({ where: { id: offerId }, data });
  }
}

/** Move an offer through its manual lifecycle (preparing → ready → (pending →) active ↔ paused →
 * withdrawn, reversible; #246, #1778). `sold` is owned by the sale flow (#166) and rejected here.
 *
 * Publishing — `ready → active`, or the approval `pending → active` — also stamps the listing date
 * (#320); see the note at the update. Rejection — `pending → ready` — clears the pending link. */
export async function setOfferState(ownerId: string, offerId: string, to: OfferState): Promise<void> {
  await transitionOffer(ownerId, offerId, to, false);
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
export async function takeFacebookOfferBackToReady(ownerId: string, offerId: string): Promise<void> {
  await transitionOffer(ownerId, offerId, "ready", false, true);
}

/** The state an offer is in, for a caller that routes on it — the owner's offer only. */
export async function readOwnOfferState(ownerId: string, offerId: string): Promise<OfferState> {
  return (await assertOfferOwner(ownerId, offerId)).state;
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
 */
export async function markOfferReady(ownerId: string, offerId: string): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (ref.state !== "preparing") {
    throw new OfferActionBlockedError(
      "bad-transition",
      ref.state === "ready"
        ? "This offer is already ready."
        : `Only a Preparing offer can be marked ready — this one is ${ref.state}.`
    );
  }
  return transitionOffer(ownerId, offerId, "ready", true);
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
 */
export async function settleReadyAfterPhotos(offerId: string, failure: string | null): Promise<void> {
  const { count } = await prisma.offer.updateMany({
    where: { id: offerId, readyAfterPhotosAt: { not: null } },
    data: { readyAfterPhotosAt: null },
  });
  if (count === 0) return;
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: { state: true, collection: { select: { ownerId: true } } },
  });
  if (!offer || offer.state !== "preparing") return;
  let refusal: string | null = null;
  if (failure !== null) {
    refusal = `The listing photos could not be generated: ${failure}`;
  } else {
    try {
      await setOfferState(offer.collection.ownerId, offerId, "ready");
    } catch (e) {
      refusal = e instanceof Error ? e.message : "The offer could not be marked ready.";
    }
  }
  if (refusal !== null) {
    await prisma.offer.updateMany({
      where: { id: offerId, state: "preparing" },
      data: { readyAfterPhotosRefusal: refusal.slice(0, 1000) },
    });
  }
}

/**
 * The one lifecycle move, with the gate (#418/#311) and every other refusal in one place.
 * `generatePhotos` is {@link markOfferReady}'s: a ready gate that fails on the photos alone is not
 * thrown but turned into a queued generation, and every check after the gate still runs first, so a
 * missing price is refused before anything is queued. `takeDown` is
 * {@link takeFacebookOfferBackToReady}'s: the one way from a Facebook offer that is up to Ready.
 */
async function transitionOffer(
  ownerId: string,
  offerId: string,
  to: OfferState,
  generatePhotos: boolean,
  takeDown = false
): Promise<MarkReadyOutcome> {
  const ref = await assertOfferOwner(ownerId, offerId);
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
    const setCount = await prisma.offerSet.count({ where: { offerId } });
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
  const soldElsewhere = await readSoldElsewhereRefusal(offerId, ref.state, to);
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
  let awaitingPhotos = false;
  if (to === "ready" && ref.state !== "pending" && !takeDown) {
    const blockers = await readReadyBlockers(ref.collectionId, offerId);
    awaitingPhotos =
      generatePhotos && blockers.length > 0 && blockers.every(isPhotoReadinessBlocker);
    if (blockers.length > 0 && !awaitingPhotos) {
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
    const committed = await readOfferCommitments(ref.collectionId, offerId);
    if (committed.length > 0) {
      throw new OfferActionBlockedError("trade-committed", describeCommittedCopies(committed));
    }
    // …and, on a Facebook auction, whether another one that is up holds any of its copies
    // (ADR-0061 §5). Composition already refuses them; this is the other door — two drafts of the
    // same stamps, the first of which went up after the second was assembled.
    await assertNotInAnotherFacebookAuction(
      ref.collectionId,
      { id: offerId, facebookGroupId: ref.facebookGroupId },
      await offerItemIds(offerId)
    );
  }
  // The same two targets also need an asking price (#336): an offer with no price is not prepared,
  // and publishing one is never intentional. On an auction the figure that has to exist is the
  // **starting** price (#449) — the current one is an observation, and an auction that is up with
  // nobody bidding has none to make — so that is what is asked for, in the auction's own words.
  if (requiresPrice(to)) {
    const verb = transitionVerb(to);
    const row = await prisma.offer.findUnique({
      where: { id: offerId },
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
  if (awaitingPhotos) {
    await awaitPhotosThenReady(ownerId, offerId);
    return "awaiting-photos";
  }
  const publishing = (ref.state === "ready" || ref.state === "pending") && to === "active";
  const submitting = ref.state === "ready" && (to === "active" || to === "pending");
  let stamp: Prisma.OfferUpdateInput = {};
  if (publishing) {
    const listed =
      ref.state === "pending"
        ? ((await prisma.offer.findUnique({ where: { id: offerId }, select: { listingDate: true } }))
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
  await prisma.offer.update({
    where: { id: offerId },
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
    await placeInOneLotFacebookPost(offerId);
    await freezeFacebookPostText([offerId], { onlyUnfrozen: true });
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
    await learnAllegroCategoryFromReadyOffer(offerId);
    // The same moment on Delcampe (#609), and the reasoning above applies to it with more force:
    // a Delcampe listing goes up as a CSV uploaded days after the offer was described, so a register
    // that learned at publication would answer the question long after it stopped mattering.
    await learnDelcampeCategoryFromReadyOffer(offerId);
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
async function awaitPhotosThenReady(ownerId: string, offerId: string): Promise<void> {
  await prisma.offer.update({
    where: { id: offerId },
    data: { readyAfterPhotosAt: new Date(), readyAfterPhotosRefusal: null },
  });
  try {
    await enqueueOfferPhotoGeneration(ownerId, offerId);
  } catch (e) {
    await prisma.offer.update({ where: { id: offerId }, data: { readyAfterPhotosAt: null } });
    throw e;
  }
}

/** How a refusal names the move it refused — "Add at least one set before …". */
function transitionVerb(to: OfferState): string {
  if (to === "active") return "activating";
  if (to === "pending") return "submitting this offer for approval";
  return "marking this offer ready";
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
  offerId: string,
  value: boolean
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (value && ref.state !== "active") {
    throw new OfferActionBlockedError(
      "bad-transition",
      "Only an active offer can be marked in active bidding."
    );
  }
  await prisma.offer.update({
    where: { id: offerId },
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
  offerId: string
): Promise<void> {
  await assertOfferOwner(ownerId, offerId);
  await prisma.offer.updateMany({
    // `updateMany` so that acknowledging one that is already read is a no-op rather than a write:
    // the screen fires this on open, and two tabs open on one offer must not be two updates.
    where: { id: offerId, biddingNoticeAt: { not: null } },
    data: { biddingNoticeAt: null },
  });
}

/**
 * Move every set of `fromOfferId` into `intoOfferId` (#3055; used by Merge, #3073), the offer kept
 * by the owner, and delete the offer left empty. Only on the collector's click — the
 * owner's decision of 2026-12-12 is that nothing is merged on its own.
 *
 * Both offers are the collector's, in one collection and on one platform; the one joined is still
 * being prepared (`preparing` or `ready`, nothing sold through it) and the one joined into is not
 * closed. A copy the target already lists is not listed twice: it stays out of the moved set, and a
 * set left with nothing is dropped. The target's generated texts follow its new composition, and a
 * target already on the platform is marked as selling something its listing does not say yet (#542).
 */
export async function joinOfferInto(
  ownerId: string,
  fromOfferId: string,
  intoOfferId: string
): Promise<{ movedSets: number }> {
  if (fromOfferId === intoOfferId) {
    throw new OfferActionBlockedError("not-joinable", "An offer cannot be joined into itself.");
  }
  const from = await assertOfferOwner(ownerId, fromOfferId);
  const into = await assertOfferOwner(ownerId, intoOfferId);
  if (from.collectionId !== into.collectionId || from.platformId !== into.platformId) {
    throw new OfferActionBlockedError("not-joinable", "Only an offer on the same platform can be joined into.");
  }
  if (from.state !== "preparing" && from.state !== "ready") {
    throw new OfferActionBlockedError("not-joinable", "Only an offer still being prepared can be joined into another.");
  }
  if (isTerminalState(into.state)) {
    throw new OfferActionBlockedError("terminal", `A ${into.state} offer is read-only.`);
  }
  if ((await prisma.saleLine.count({ where: { offerSet: { offerId: fromOfferId } } })) > 0) {
    throw new OfferActionBlockedError("sold-set", "This offer has sold sets and cannot be joined into another.");
  }
  const [sets, targetItems] = await Promise.all([
    prisma.offerSet.findMany({
      where: { offerId: fromOfferId },
      orderBy: OFFER_SETS_ORDER_BY,
      select: { id: true, items: { select: { itemId: true } } },
    }),
    prisma.offerSetItem.findMany({ where: { offerSet: { offerId: intoOfferId } }, select: { itemId: true } }),
  ]);
  const already = new Set(targetItems.map((i) => i.itemId));
  const moving = sets.flatMap((set) => set.items.map((i) => i.itemId)).filter((id) => !already.has(id));
  await assertNotCommittedElsewhere(into.collectionId, into.state, moving); // #639
  const firstSortOrder = await nextSetSortOrder(intoOfferId);
  let movedSets = 0;
  await prisma.$transaction(async (tx) => {
    for (const set of sets) {
      const dropped = set.items.filter((i) => already.has(i.itemId)).map((i) => i.itemId);
      if (dropped.length === set.items.length) continue;
      if (dropped.length > 0) {
        await tx.offerSetItem.deleteMany({ where: { offerSetId: set.id, itemId: { in: dropped } } });
      }
      await tx.offerSet.update({
        where: { id: set.id },
        data: { offerId: intoOfferId, sortOrder: firstSortOrder + movedSets },
      });
      movedSets += 1;
    }
  });
  // What is left behind is an offer with no set worth keeping; it goes the way a deleted one does.
  await deleteOffer(ownerId, fromOfferId);
  await syncGeneratedTexts(ownerId, intoOfferId); // #380, as in addOfferSet
  await markListingContentChanged(intoOfferId); // #542, as in addOfferSet
  return { movedSets };
}

/** One offer in the **Merge** window (#3073): what the owner reads to pick the one to keep. */
export interface ColnectMergeCandidate {
  offerId: string;
  offerNo: number;
  /** `name ?? label`, as rows name an offer. */
  title: string;
  state: OfferState;
  /** Already on Colnect (`active`, or `pending` approval): never merged into another, the natural
   *  one to keep. */
  posted: boolean;
  price: string;
  currency: string;
  /** The copies' catalogue labels, in set order. */
  items: string[];
  copyCount: number;
  /** The copies' condition abbreviations, distinct, in order of first use. */
  conditions: string[];
  /** The first copy's first photo, or null. */
  photoId: string | null;
}

/**
 * The group of offers on the same Colnect entry as `offerId` (#3073), this one included, by offer
 * number — empty when it shares its entry with no other offer. Read for the Merge window only.
 */
export async function listColnectMergeGroup(ownerId: string, offerId: string): Promise<ColnectMergeCandidate[]> {
  const ref = await assertOfferOwner(ownerId, offerId);
  const peers = await loadColnectEntryPeersOf(ref.collectionId, offerId);
  if (peers.length === 0) return [];
  const ids = [offerId, ...peers.map((p) => p.offerId)];
  const [rows, labeller] = await Promise.all([
    prisma.offer.findMany({
      where: { id: { in: ids }, collectionId: ref.collectionId },
      select: {
        id: true,
        offerNo: true,
        name: true,
        state: true,
        price: true,
        currency: true,
        sets: {
          orderBy: OFFER_SETS_ORDER_BY,
          select: {
            ...OFFER_SETS_SELECT,
            items: {
              orderBy: { sortOrder: "asc" },
              select: {
                itemId: true,
                sortOrder: true,
                item: {
                  select: {
                    ...STAMP_LABEL_SELECT,
                    condition: { select: { abbreviation: true, name: true } },
                    photos: { select: { id: true, role: true, sortOrder: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    makeOfferLabeller(ref.collectionId),
  ]);
  return rows
    .map((row) => {
      const items = row.sets.flatMap((set) => set.items);
      const photo = items
        .map((li) => li.item.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0])
        .find(Boolean);
      const conditions = [
        ...new Set(
          items.map((li) => li.item.condition?.abbreviation || li.item.condition?.name || "").filter(Boolean)
        ),
      ];
      return {
        offerId: row.id,
        offerNo: row.offerNo,
        title: row.name?.trim() || labeller.offer(row.sets),
        state: row.state as OfferState,
        posted: POSTED_STATES.has(row.state),
        price: row.price.toFixed(2),
        currency: row.currency,
        items: items.map((li) => labeller.copyOf(li.item)),
        copyCount: items.length,
        conditions,
        photoId: photo?.id ?? null,
      };
    })
    .sort((a, b) => a.offerNo - b.offerNo);
}

/**
 * Merge offers into the one the owner kept (#3073): each of `otherIds` is joined into `keepId`
 * ({@link joinOfferInto} — its sets move, copies already there are dropped, the emptied offer goes).
 * An offer already on Colnect is never merged into another; it is skipped and named in the answer.
 */
export async function mergeOffersInto(
  ownerId: string,
  keepId: string,
  otherIds: readonly string[]
): Promise<{ merged: number; skippedPosted: number[] }> {
  let merged = 0;
  const skippedPosted: number[] = [];
  for (const otherId of otherIds) {
    if (otherId === keepId) continue;
    const other = await assertOfferOwner(ownerId, otherId);
    if (POSTED_STATES.has(other.state)) {
      const { offerNo } = await prisma.offer.findUniqueOrThrow({ where: { id: otherId }, select: { offerNo: true } });
      skippedPosted.push(offerNo);
      continue;
    }
    await joinOfferInto(ownerId, otherId, keepId);
    merged += 1;
  }
  return { merged, skippedPosted };
}

/** Delete an offer and all its sets (the underlying copies are untouched). Blocked when any set
 * has sold — the sale record must survive (`sale_line.offerSetId` is `Restrict`). */
export async function deleteOffer(ownerId: string, offerId: string): Promise<void> {
  const { collectionId } = await assertOfferOwner(ownerId, offerId);
  const soldSets = await prisma.saleLine.count({ where: { offerSet: { offerId } } });
  if (soldSets > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This offer has sold sets and cannot be deleted. Withdraw it instead."
    );
  }
  // Generated listing images (#311) hang off the offer. The cascade drops their rows but never the
  // files, so their bytes go first, while the rows can still be read.
  await deleteOfferPhotoBytes(offerId);
  // A lot leaves its post first, so the lots after it move up and a post left with none goes (#1544,
  // #2116) — the key alone would leave a gap in the numbering, or a post of no lot.
  const { facebookPostId: postId } = await prisma.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: { facebookPostId: true },
  });
  await prisma.$transaction(async (tx) => {
    await detachFacebookLot(tx, offerId);
    await tx.offer.delete({ where: { id: offerId } });
  });
  // A post left with one lot is laid out as text, so that lot's captioned photo goes too (#1861).
  if (postId) await syncFacebookPostLotPhotos(postId);
  await pruneFacebookLotPhotos(collectionId);
}

/** Verify copies are addable to a set: they belong to the collection, have not already sold, and —
 * when `excludeOfferId` is given — are not already listed elsewhere in that same offer (an offer
 * never lists the same copy twice). Returns the valid, addable ids **in the order they were asked
 * for**.
 *
 * That order is load-bearing rather than incidental: `addOfferSetsPerCopy` numbers a set per copy
 * from this list, and `sortOrder` on `OfferSet` is canonical — it is what a buyer reads as "the
 * second lot" (#306). Returning the ids in the order `findMany` handed the rows back made that
 * position **whatever Postgres felt like**, so a stock of duplicates ticked in one order could be
 * listed in another, with nothing anywhere saying why. Filtering the caller's own list is also what
 * makes the answer deterministic between two runs on the same data, which is how CI found this. */
async function assertAddableCopies(
  collectionId: string,
  itemIds: string[],
  excludeOfferId?: string
): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const valid = await prisma.item.findMany({
    // A copy the collector no longer holds cannot be listed (#394) — the listing would advertise
    // something they cannot ship. Enforced here rather than at each caller: this is the one
    // chokepoint every composition path goes through.
    where: { id: { in: itemIds }, collectionId, disposedAt: null },
    select: { id: true },
  });
  const validIds = new Set(valid.map((v) => v.id));
  const sold = await prisma.saleLineItem.findMany({
    where: { itemId: { in: [...validIds] } },
    select: { itemId: true },
  });
  const soldIds = new Set(sold.map((r) => r.itemId));
  const inOffer = excludeOfferId ? await itemsInOffer(excludeOfferId, [...validIds]) : new Set<string>();
  // The caller's list leads, deduplicated: a copy named twice is one copy, and one named first is
  // listed first.
  return [...new Set(itemIds)].filter(
    (id) => validIds.has(id) && !soldIds.has(id) && !inOffer.has(id)
  );
}

/** Which of `itemIds` are already held by some set of `offerId` (an offer never lists a copy
 * twice). */
async function itemsInOffer(offerId: string, itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await prisma.offerSetItem.findMany({
    where: { itemId: { in: itemIds }, offerSet: { offerId } },
    select: { itemId: true },
  });
  return new Set(rows.map((r) => r.itemId));
}

/** The position a set added to `offerId` takes (#306): the end of the offer's current order. */
async function nextSetSortOrder(offerId: string): Promise<number> {
  const last = await prisma.offerSet.aggregate({
    where: { offerId },
    _max: { sortOrder: true },
  });
  return (last._max.sortOrder ?? -1) + 1;
}

/** Refuse copies promised in an agreed trade from joining a listing that is **already live** (#639).
 *
 * The same collision the going-live gate refuses, arriving through the other door: adding a committed
 * copy to an active offer puts it in front of buyers just as surely as activating the offer around it
 * would. Asked only of a live offer — `active`, or `pending` its approval (#1778) — because those are
 * the only states that compete for anything —
 * composing a `preparing` or `ready` listing out of promised copies is how a collector gets ready for
 * a trade that may yet fall through.
 *
 * Refuses the whole add **by name** rather than dropping the offending copies the way
 * {@link assertAddableCopies} drops sold ones. A copy that has sold is gone and there is nothing to
 * decide; a copy that is promised is a decision the collector has already made and may want to
 * unmake, and silently leaving it out would hide the very fact they need. */
async function assertNotCommittedElsewhere(
  collectionId: string,
  offerState: OfferState,
  itemIds: readonly string[]
): Promise<void> {
  if (!isLiveState(offerState)) return;
  const refusal = await offerCommitmentRefusal(collectionId, itemIds);
  if (refusal) throw new OfferActionBlockedError("trade-committed", refusal);
}

/** Add one set (holding `itemIds`, sold together) to an offer. A single copy makes a single-item
 * set; several copies make a komplet. Returns the new set id. */
export async function addOfferSet(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  title?: string | null,
  language?: string | null
): Promise<string> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy to the set.");
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Set/lot title (#210): an explicit title wins; otherwise pre-fill from the platform's configured
  // template over this set's copies. Null (no template) leaves the label derived from the copies.
  const explicit = title?.trim() || null;
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  // `language` (#297) is the compose dialog's per-add override; without one the platform's own
  // listing language applies. Nothing about the choice is stored — the title it produced is.
  const effectiveLanguage = language === undefined ? titleLanguage : language;
  const setTitle = explicit ?? (await generateConfiguredTitle(ownerId, ref.collectionId, addable, titleTemplate, effectiveLanguage));
  const set = await prisma.offerSet.create({
    data: {
      offerId,
      title: setTitle,
      sortOrder: await nextSetSortOrder(offerId),
      items: { create: addable.map((itemId) => ({ itemId })) },
    },
    select: { id: true },
  });
  // The composition changed — re-render the texts still following the platform's templates (#380),
  // which is also what gives an offer created empty the title it could not be generated with (#365).
  await syncGeneratedTexts(ownerId, offerId);
  // A live listing now sells something its entry does not mention (#542) — this is the case #513 is
  // the trigger for, and the one the flag was added to catch.
  await markListingContentChanged(offerId);
  // …and, on an Allegro offer, work out what it is being listed as (#494). A backfill, never a
  // refresh: it writes only while the offer has no category, so a correction is never undone by
  // adding a set. It cannot fail this mutation — see `backfillAllegroCategory`.
  await backfillAllegroCategory(ownerId, offerId);
  await backfillDelcampeCategory(offerId); // #609, as above — an offer is on one platform, so one of
                                           // the two is always a no-op
  return set.id;
}

/** Add each copy as its **own** single-item set — the fast path for a stock of duplicates (a
 * "quantity" listing of interchangeable singles). Returns the new set ids. */
export async function addOfferSetsPerCopy(
  ownerId: string,
  offerId: string,
  itemIds: string[],
  language?: string | null
): Promise<string[]> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError("empty", "Add at least one available copy.");
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.state, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Pre-fill each single-copy set's title from the platform's configured template (#210), computed
  // per copy so each stands alone. Null (no template) leaves each label derived from its copy.
  const { titleTemplate, titleLanguage } = await assertPlatform(ref.collectionId, ref.platformId);
  const effectiveLanguage = language === undefined ? titleLanguage : language; // per-add override (#297)
  const titles = new Map<string, string | null>();
  for (const itemId of addable) {
    titles.set(itemId, await generateConfiguredTitle(ownerId, ref.collectionId, [itemId], titleTemplate, effectiveLanguage));
  }
  const ids: string[] = [];
  const firstSortOrder = await nextSetSortOrder(offerId);
  await prisma.$transaction(async (tx) => {
    for (const [index, itemId] of addable.entries()) {
      const set = await tx.offerSet.create({
        data: {
          offerId,
          title: titles.get(itemId) ?? null,
          sortOrder: firstSortOrder + index,
          items: { create: [{ itemId }] },
        },
        select: { id: true },
      });
      ids.push(set.id);
    }
  });
  await syncGeneratedTexts(ownerId, offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(offerId); // #542, as in addOfferSet
  await backfillAllegroCategory(ownerId, offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(offerId); // #609, as in addOfferSet
  return ids;
}

/** Add copies to an **existing** set, turning a single into a series / komplet (#188). The owning
 * offer must be non-terminal; each copy must belong to the collection, be unsold, and not already
 * be listed anywhere in that offer. Copies that fail those checks are dropped rather than rejecting
 * the whole add — the selection may have been made before one of them sold — and the number
 * actually added is returned so the caller can say so. */
export async function addItemsToOfferSet(
  ownerId: string,
  setId: string,
  itemIds: string[]
): Promise<number> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const addable = await assertAddableCopies(ref.collectionId, itemIds, ref.offerId);
  if (addable.length === 0) {
    throw new OfferActionBlockedError(
      "empty",
      itemIds.length === 1
        ? "That copy can't be added — it may have sold or already be in this offer."
        : "None of those copies can be added — they may have sold or already be in this offer."
    );
  }
  await assertNotCommittedElsewhere(ref.collectionId, ref.offerState, addable); // #639
  await assertNotInAnotherFacebookAuction(ref.collectionId, { id: ref.offerId, facebookGroupId: ref.facebookGroupId }, addable); // ADR-0061 §5
  // Where the copies land (#306): a derived set stays derived (they slot into their catalog
  // positions), a hand-corrected one appends them at the end, in the order they were picked.
  const existing = await prisma.offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { sortOrder: true },
  });
  // `null` is a derived set staying derived, so it must be carried, never counted up from.
  const base = nextItemSortOrder(existing);
  await prisma.$transaction(
    addable.map((itemId, i) =>
      prisma.offerSetItem.create({
        data: { offerSetId: setId, itemId, sortOrder: base === null ? null : base + i },
      })
    )
  );
  await syncGeneratedTexts(ownerId, ref.offerId); // #380/#365, as in addOfferSet
  await markListingContentChanged(ref.offerId); // #542, as in addOfferSet
  await backfillAllegroCategory(ownerId, ref.offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(ref.offerId); // #609, as in addOfferSet
  return addable.length;
}

// ── Generating offers in bulk (#1287) ────────────────────────────────────────

/**
 * Why an offer on `platformId` could not be created the way quick offer mode creates one — no price,
 * no URL (#537) — or null when it could. The refusals `createOffer` raises before writing anything,
 * asked ahead so a bulk pass says so in its preview rather than on confirming. The offers start
 * Preparing (#2322), so a price is not one of them.
 */
export async function quickOfferCreationBlock(
  ownerId: string,
  collectionId: string,
  platformId: string,
  facebookGroupId: string | null = null
): Promise<string | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await assertPlatform(collectionId, platformId);
  // On Facebook the offers are in the group picked beside the button (#1663), sold as it says (#1671)
  // and priced from it.
  const facebook = await resolveFacebookOffer(
    collectionId,
    { id: platformId, platformModule: platform.platformModule },
    { facebookGroupId },
    { create: true }
  );
  if (!facebook.ok) return facebook.message;
  if (!platform.platformCurrency && !facebook.currency) {
    return "This platform has no currency yet. List one offer on it through the ordinary form first — that is where its currency is set.";
  }
  return null;
}

/** A generated pass refused because a copy or an offer is no longer where its plan put it (#717). The
 *  caller names it; this module only knows which. */
export class GenerationChangedError extends OfferActionBlockedError {
  readonly drift: PlanDrift;
  constructor(drift: PlanDrift) {
    super("not-eligible", "The copies or offers changed since the preview.");
    this.drift = drift;
  }
}

export interface GeneratedOffersInput {
  platformId: string;
  /** On Facebook, the group every new offer is an auction in and when it closes (#1663). */
  facebookGroupId: string | null;
  endsAt: Date | null;
  /** One entry per new offer: its sets, each a list of copies sold together. */
  newOffers: string[][][];
  /** Sets added to existing offers, one entry per offer, with the offer as the plan read it. */
  additions: { offerId: string; state: OfferState; setCount: number; sets: string[][] }[];
}

/**
 * Write a generated pass (#1287) — **all of it or none of it**, in one transaction.
 *
 * Every new offer is created exactly as quick offer mode creates one (`createOfferAction` with a
 * platform and nothing else, Preparing): no price, no URL, texts generated from the platform's
 * templates. Every added set is added exactly as `addOfferSet` adds one — its title from the platform's
 * template, at the end of the offer's order — and a listed offer receiving sets is flagged as changed
 * after listing (#542).
 *
 * The plan was checked against a fresh read before this is called; inside the transaction it is asked
 * once more — no copy sold or gone onto an offer on the platform or under bid, no receiving offer
 * changed state, set count or bidding — so a change landing between the read and the write rolls the
 * whole pass back. A copy that cannot be listed at all refuses rather than leaving a hole.
 */
export async function writeGeneratedOffers(
  ownerId: string,
  collectionId: string,
  input: GeneratedOffersInput,
  opts: {
    /** Further writes that must stand or fall with the pass, run inside its transaction once every
     *  offer exists, given the new offers in the pass's order: putting them into one new post (#2030). */
    inTransaction?: (tx: DbTransaction, createdOfferIds: string[]) => Promise<void>;
  } = {}
): Promise<{ createdOfferIds: string[]; changedOfferIds: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const itemIds = [...input.newOffers.flat(2), ...input.additions.flatMap((addition) => addition.sets.flat())];
  const addable = new Set(await assertAddableCopies(collectionId, itemIds));
  const lost = itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });

  const platform = await assertPlatform(collectionId, input.platformId);
  const additions: (GeneratedOffersInput["additions"][number] & { titles: (string | null)[] })[] = [];
  for (const addition of input.additions) {
    const ref = await assertOfferOwner(ownerId, addition.offerId);
    if (
      ref.collectionId !== collectionId ||
      ref.platformId !== input.platformId ||
      ref.state !== addition.state ||
      // On Facebook a pass grows only the auctions in its own group (#1663).
      (platform.platformModule === FACEBOOK_PLATFORM_MODULE && ref.facebookGroupId !== input.facebookGroupId)
    ) {
      throw new GenerationChangedError({ kind: "offer", offerId: addition.offerId });
    }
    await assertNotCommittedElsewhere(collectionId, ref.state, addition.sets.flat()); // #639
    await assertNotInAnotherFacebookAuction(collectionId, { id: addition.offerId, facebookGroupId: ref.facebookGroupId }, addition.sets.flat()); // ADR-0061 §5
    const titles: (string | null)[] = [];
    for (const set of addition.sets) {
      titles.push(await generateConfiguredTitle(ownerId, collectionId, set, platform.titleTemplate, platform.titleLanguage));
    }
    additions.push({ ...addition, titles });
  }

  const prepared: PreparedOfferCreation[] = [];
  for (const sets of input.newOffers) {
    prepared.push(
      await prepareOfferCreation(
        ownerId,
        collectionId,
        // What `readOfferInput` makes of quick offer mode's form: a platform and — on Facebook — the
        // group and its closing time (#1663), nothing else.
        {
          platformId: input.platformId,
          url: null,
          price: "0.00",
          startingPrice: null,
          endsAt: input.endsAt,
          currency: "",
          facebookGroupId: input.facebookGroupId,
        },
        { seedSets: sets }
      )
    );
  }

  const createdOfferIds = await prisma.$transaction(
    async (tx) => {
      if (additions.length > 0) {
        const rows = await tx.offer.findMany({
          where: { id: { in: additions.map((addition) => addition.offerId) } },
          select: { id: true, state: true, inActiveBidding: true, _count: { select: { sets: true } } },
        });
        for (const addition of additions) {
          const row = rows.find((r) => r.id === addition.offerId);
          if (
            !row ||
            row.state !== addition.state ||
            row._count.sets !== addition.setCount ||
            (row.state === "active" && row.inActiveBidding)
          ) {
            throw new GenerationChangedError({ kind: "offer", offerId: addition.offerId });
          }
        }
      }
      const taken = await tx.offerSetItem.findFirst({
        where: {
          itemId: { in: itemIds },
          offerSet: {
            offer: {
              OR: [
                { platformId: input.platformId, state: { notIn: [...CLOSED_OFFER_STATES] } },
                { state: "active", inActiveBidding: true },
              ],
            },
          },
        },
        select: { itemId: true },
      });
      const sold = taken ?? (await tx.saleLineItem.findFirst({ where: { itemId: { in: itemIds } }, select: { itemId: true } }));
      if (sold) throw new GenerationChangedError({ kind: "copy", itemId: sold.itemId });

      const created: string[] = [];
      for (const offer of prepared) created.push(await writeOfferCreation(tx, offer));
      for (const addition of additions) {
        const last = await tx.offerSet.aggregate({ where: { offerId: addition.offerId }, _max: { sortOrder: true } });
        const first = (last._max.sortOrder ?? -1) + 1;
        for (const [index, set] of addition.sets.entries()) {
          await tx.offerSet.create({
            data: {
              offerId: addition.offerId,
              title: addition.titles[index],
              sortOrder: first + index,
              items: { create: set.map((itemId) => ({ itemId })) },
            },
          });
        }
      }
      await markListingContentChanged(additions.map((addition) => addition.offerId), tx); // #542
      await opts.inTransaction?.(tx, created);
      return created;
    },
    // A pass over a large intake is hundreds of offers; the default five seconds is not a bound on it.
    { timeout: 120_000, maxWait: 10_000 }
  );

  for (const [index, offerId] of createdOfferIds.entries()) {
    await finishOfferCreation(ownerId, offerId, prepared[index]);
  }
  for (const { offerId } of additions) {
    await syncGeneratedTexts(ownerId, offerId); // #380/#365, as in addOfferSet
    await backfillAllegroCategory(ownerId, offerId); // #494, as in addOfferSet
    await backfillDelcampeCategory(offerId); // #609, as in addOfferSet
  }
  return { createdOfferIds, changedOfferIds: additions.map((addition) => addition.offerId) };
}

/**
 * Add one set to an existing offer **as part of a larger write** (#1369: a composed series going to
 * the offer that already lists it, as a further set). The set is added exactly as `addOfferSet` adds
 * one — its title from the platform's template, at the end of the offer's order, the texts and the
 * category backfills after — and a listed offer is flagged as changed after listing (#542).
 *
 * The offer is asked again inside the transaction, **before** `beforeAdd` runs: still in the state and
 * holding the number of sets it was read with, and not in active bidding (#334). After `beforeAdd` —
 * which is where the caller takes the copies out of wherever they were — no copy may sit in an open
 * offer on the platform, under a bid, or in a sale. Either refusal is a {@link GenerationChangedError}
 * naming the offer or the copy, and rolls everything back.
 */
export async function addSetToOfferInTransaction(
  ownerId: string,
  collectionId: string,
  input: { offerId: string; platformId: string; itemIds: string[]; expected: { state: OfferState; setCount: number } },
  opts: { beforeAdd?: (tx: DbTransaction) => Promise<void> } = {}
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const offerChanged = () => new GenerationChangedError({ kind: "offer", offerId: input.offerId });
  const ref = await assertOfferOwner(ownerId, input.offerId);
  if (ref.collectionId !== collectionId || ref.platformId !== input.platformId || ref.state !== input.expected.state) {
    throw offerChanged();
  }
  const addable = new Set(await assertAddableCopies(collectionId, input.itemIds));
  const lost = input.itemIds.find((itemId) => !addable.has(itemId));
  if (lost) throw new GenerationChangedError({ kind: "copy", itemId: lost });
  await assertNotCommittedElsewhere(collectionId, ref.state, input.itemIds); // #639
  await assertNotInAnotherFacebookAuction(collectionId, { id: input.offerId, facebookGroupId: ref.facebookGroupId }, input.itemIds); // ADR-0061 §5
  const platform = await assertPlatform(collectionId, input.platformId);
  const title = await generateConfiguredTitle(ownerId, collectionId, input.itemIds, platform.titleTemplate, platform.titleLanguage);

  await prisma.$transaction(async (tx) => {
    const row = await tx.offer.findUnique({
      where: { id: input.offerId },
      select: { state: true, inActiveBidding: true, _count: { select: { sets: true } } },
    });
    if (
      !row ||
      row.state !== input.expected.state ||
      row._count.sets !== input.expected.setCount ||
      (row.state === "active" && row.inActiveBidding)
    ) {
      throw offerChanged();
    }
    await opts.beforeAdd?.(tx);
    const taken = await tx.offerSetItem.findFirst({
      where: {
        itemId: { in: input.itemIds },
        offerSet: {
          offer: {
            OR: [
              { platformId: input.platformId, state: { notIn: [...CLOSED_OFFER_STATES] } },
              { state: "active", inActiveBidding: true },
            ],
          },
        },
      },
      select: { itemId: true },
    });
    const sold = taken ?? (await tx.saleLineItem.findFirst({ where: { itemId: { in: input.itemIds } }, select: { itemId: true } }));
    if (sold) throw new GenerationChangedError({ kind: "copy", itemId: sold.itemId });

    const last = await tx.offerSet.aggregate({ where: { offerId: input.offerId }, _max: { sortOrder: true } });
    await tx.offerSet.create({
      data: {
        offerId: input.offerId,
        title,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
        items: { create: input.itemIds.map((itemId) => ({ itemId })) },
      },
    });
    await markListingContentChanged(input.offerId, tx); // #542
  });

  await syncGeneratedTexts(ownerId, input.offerId); // #380/#365, as in addOfferSet
  await backfillAllegroCategory(ownerId, input.offerId); // #494, as in addOfferSet
  await backfillDelcampeCategory(input.offerId); // #609, as in addOfferSet
}

/** Reorder an offer's sets (#306). `setIds` must be a **full permutation** of the offer's current
 * sets — a partial list is rejected rather than silently applied, so a stale client (a set added or
 * removed in another tab) cannot half-write an order. Positions are rewritten dense and 0-based. */
export async function reorderOfferSets(
  ownerId: string,
  offerId: string,
  setIds: string[]
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, offerId);
  if (isTerminalState(ref.state)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.state} offer is read-only.`);
  }
  const current = await prisma.offerSet.findMany({ where: { offerId }, select: { id: true } });
  assertPermutation(
    current.map((s) => s.id),
    setIds,
    "The offer's sets changed — reload and try reordering again."
  );
  await prisma.$transaction(
    setIds.map((id, index) =>
      prisma.offerSet.update({ where: { id }, data: { sortOrder: index } })
    )
  );
  // Order is part of the composition the texts are rendered over (#380) — a description enumerating
  // the listing lists it in this order.
  await syncGeneratedTexts(ownerId, offerId);
  // …and for the same reason it is drift (#542): the live entry enumerates the old order.
  await markListingContentChanged(offerId);
}

/** Reorder the copies inside one set (#306), hand-correcting it away from derived catalog order.
 * `itemIds` must be a full permutation of the set's current copies; every copy gets an explicit
 * position, so the set becomes hand-corrected as a whole. */
export async function reorderOfferSetItems(
  ownerId: string,
  setId: string,
  itemIds: string[]
): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  const current = await prisma.offerSetItem.findMany({
    where: { offerSetId: setId },
    select: { itemId: true },
  });
  assertPermutation(
    current.map((li) => li.itemId),
    itemIds,
    "The set's copies changed — reload and try reordering again."
  );
  await prisma.$transaction(
    itemIds.map((itemId, index) =>
      prisma.offerSetItem.update({
        where: { offerSetId_itemId: { offerSetId: setId, itemId } },
        data: { sortOrder: index },
      })
    )
  );
  await syncGeneratedTexts(ownerId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(ref.offerId); // #542, as in reorderOfferSets
}

/** Drop a set's hand-corrected copy order (#306): every position back to null, so the set derives
 * its order from the catalog sort key again. */
export async function resetOfferSetItemOrder(ownerId: string, setId: string): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  if (isTerminalState(ref.offerState)) {
    throw new OfferActionBlockedError("terminal", `A ${ref.offerState} offer is read-only.`);
  }
  await prisma.offerSetItem.updateMany({ where: { offerSetId: setId }, data: { sortOrder: null } });
  await syncGeneratedTexts(ownerId, ref.offerId); // #380, as in reorderOfferSets
  await markListingContentChanged(ref.offerId); // #542, as in reorderOfferSets
}

/** Guard for the reorder mutations: `next` must contain exactly the ids in `current`, once each. */
function assertPermutation(current: string[], next: string[], message: string): void {
  const have = new Set(current);
  const seen = new Set<string>();
  for (const id of next) {
    if (!have.has(id) || seen.has(id)) throw new OfferActionBlockedError("bad-order", message);
    seen.add(id);
  }
  if (seen.size !== have.size) throw new OfferActionBlockedError("bad-order", message);
}

/** Rename a set (its label falls back to its copies when blank). */
export async function updateOfferSet(ownerId: string, setId: string, title: string | null): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  await prisma.offerSet.update({ where: { id: setId }, data: { title: title?.trim() || null } });
  // A set's title is what `{setTitle}` renders (#266), so it is composition as far as the texts are
  // concerned (#380), and drift as far as the live listing is (#542).
  await syncGeneratedTexts(ownerId, ref.offerId);
  await markListingContentChanged(ref.offerId);
}

/**
 * Each of an offer's sets with whether it sold here and whether it **sold elsewhere** — the question
 * {@link isSetSoldElsewhere} answers, over the sale lines that took its copies. Asked only of an offer
 * in a state that flags it ({@link flagsSoldElsewhere}); for any other, no set is sold elsewhere.
 * Shared by the removal (#1805) and the gate that holds a prepared offer back (#1876), so the sets the
 * one refuses over are the sets the other takes off.
 */
async function readSoldElsewhereSets(
  state: OfferState,
  sets: readonly {
    id: string;
    saleLines: readonly unknown[];
    items: readonly { itemId: string }[];
  }[]
): Promise<{ id: string; sold: boolean; soldElsewhere: boolean }[]> {
  const allIds = sets.flatMap((s) => s.items.map((li) => li.itemId));
  const soldRows =
    flagsSoldElsewhere(state) && allIds.length > 0
      ? await prisma.saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : [];
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  return sets.map((s) => {
    const sold = s.saleLines.length > 0;
    const itemIds = s.items.map((li) => li.itemId);
    return { id: s.id, sold, soldElsewhere: isSetSoldElsewhere({ id: s.id, sold, itemIds }, soldVia) };
  });
}

/**
 * Why moving a prepared offer `from → to` is refused over its sets sold elsewhere (#1876), or null
 * when it is not: the step goes to Ready, Pending or Active out of `preparing` / `ready`, and a set
 * has sold elsewhere. {@link setOfferState} asks it of every such step; a Facebook post asks it of
 * each of its lots **before** moving any, so a post never goes up with half its lots.
 */
export async function readSoldElsewhereRefusal(
  offerId: string,
  from: OfferState,
  to: OfferState
): Promise<string | null> {
  if (!requiresSets(to) || !isPreparedState(from)) return null;
  const count = await countSetsSoldElsewhere(offerId, from);
  return evaluateSoldElsewhereReadiness(count, transitionVerb(to))[0]?.message ?? null;
}

/** The sets of an offer that a {@link readSoldElsewhereSets} would report sold elsewhere, counted. */
async function countSetsSoldElsewhere(offerId: string, state: OfferState): Promise<number> {
  const sets = await prisma.offerSet.findMany({
    where: { offerId },
    select: {
      id: true,
      saleLines: { select: { id: true }, take: 1 },
      items: { select: { itemId: true } },
    },
  });
  return (await readSoldElsewhereSets(state, sets)).filter((s) => s.soldElsewhere).length;
}

/**
 * Remove from an offer every set sold elsewhere (#1805) — the hand-run errand of #700 in one
 * action. A live offer, or one still being prepared (#1876), which may not move on until they go. `setIds` is what the collector confirmed: only those of them **still** sold elsewhere go,
 * so the action removes exactly what the confirmation listed and nothing it did not. A set sold
 * through this offer is never one of them — it is this offer's own sale record. Refused when the
 * removal would leave nothing to sell: that listing can only come down (#1277), and emptying it
 * here would only hide the sets that say why.
 *
 * Afterwards it is any change of sets: the texts follow (#380), the listing is out of step (#542),
 * and the photo fingerprint no longer matches whatever was rendered from the old composition.
 */
export async function removeOfferSetsSoldElsewhere(
  ownerId: string,
  offerId: string,
  setIds: readonly string[]
): Promise<{ removed: number }> {
  const offer = await prisma.offer.findUnique({
    where: { id: offerId },
    select: {
      state: true,
      collection: { select: { ownerId: true } },
      sets: {
        select: {
          id: true,
          saleLines: { select: { id: true }, take: 1 },
          items: { select: { itemId: true } },
        },
      },
    },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new Error("Offer not found or access denied.");
  }
  const state = (isOfferState(offer.state) ? offer.state : "active") as OfferState;
  const sets = await readSoldElsewhereSets(state, offer.sets);
  const { remove, leftToSell } = soldElsewhereRemoval(sets);
  const confirmed = new Set(setIds);
  const ids = remove.filter((s) => confirmed.has(s.id)).map((s) => s.id);
  if (ids.length === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      "No set in this offer has sold elsewhere any more — reload the offer."
    );
  }
  if (leftToSell === 0) {
    throw new OfferActionBlockedError(
      "sold-elsewhere",
      isPreparedState(state)
        ? "Nothing would be left to sell — withdraw the offer instead."
        : "Nothing would be left to sell — close the listing instead."
    );
  }
  // `saleLines: none` restates the guard `removeOfferSet` makes: a set with a sale line is a record.
  const { count } = await prisma.offerSet.deleteMany({
    where: { id: { in: ids }, offerId, saleLines: { none: {} } },
  });
  await syncGeneratedTexts(ownerId, offerId);
  await markListingContentChanged(offerId);
  return { removed: count };
}

/** Remove a set from its offer (its copies stay in inventory). This is the coordination action —
 * removing a set whose copy sold elsewhere decrements the listing. Blocked once the set itself has
 * sold (`sale_line.offerSetId` is `Restrict`). */
export async function removeOfferSet(ownerId: string, setId: string): Promise<void> {
  const ref = await assertOfferSetOwner(ownerId, setId);
  const soldLines = await prisma.saleLine.count({ where: { offerSetId: setId } });
  if (soldLines > 0) {
    throw new OfferActionBlockedError(
      "sold-set",
      "This set has sold and cannot be removed — its sale record references it."
    );
  }
  await prisma.offerSet.delete({ where: { id: setId } });
  // The listing lists one set fewer — the texts still following the template say so (#380), and the
  // live entry still offers it until somebody goes and takes it down (#542).
  await syncGeneratedTexts(ownerId, ref.offerId);
  await markListingContentChanged(ref.offerId);
}
