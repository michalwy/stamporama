"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import type { MarketVerdict } from "@/lib/colnect-market-rules";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { CollectionAreaData } from "@/lib/areas";
import type { PrepareOffer } from "@/lib/offers/prepare";
import type { PriceFigureSource } from "@/lib/offers/listing-actions";
import {
  colnectReadable,
  estimatedPriceTarget,
  listingBulkConfirm,
  listingBulkNothing,
  listingBulkTargets,
  uncheckedCovers,
  unpricedOffer as unpriced,
  type ListingBulkAction,
} from "@/lib/listing-bulk-scope";
import { LISTING_COLNECT_FILTERS, readListingColnectFilter } from "@/lib/listing-colnect-filter";
import { formatEntityNo } from "@/lib/quick-jump";
import { rowsInView, selectionInView } from "@/lib/rows-in-view";
import { keptAfterBulkRun, toggleRowsInView } from "@/lib/offer-selection";
import { ListFilterSidebar } from "@/app/c/[collectionSlug]/shared/list-filter-sidebar";
import { resolveAreaFilterIds } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useSubtreeScope } from "@/app/c/[collectionSlug]/shared/subtree-scope";
import { useListAreaYearFilter } from "@/app/c/[collectionSlug]/shared/use-list-area-year-filter";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { usePersistedFilterParams } from "@/app/c/[collectionSlug]/shared/use-persisted-filter-params";
import { FilterChip, FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { ConfirmDialog } from "@/app/dialog-shell";
import Link from "next/link";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { usePinnedSelectionBar } from "@/app/c/[collectionSlug]/shared/sticky-header";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import { Icon } from "@/app/icons";
import { useToast } from "@/app/toast-provider";
import {
  fetchPrepareOffersPage,
  useInvalidateOffers,
  useOfferPlatforms,
  usePrepareOffersInfinite,
  type ListingTab,
  type PrepareFilters,
} from "../use-offers-query";
import { OffersCoverWalk } from "../[offerId]/offer-cover-walk";
import { anyMarketTrend, PriceStripColnectColumn, PriceStripTrendColumn } from "../[offerId]/offer-price-table";
import { PrepareOfferRow } from "../prepare/prepare-offer-row";
import { PrepareItemsWindow } from "../prepare/prepare-offer-windows";
import { usePrepareMarketReads } from "../prepare/use-prepare-market-reads";
import {
  LISTING_ELEMENT_ID,
  useAssistantHandoff,
  useAssistantPresence,
} from "../assistant-handoff";
import { AssistantOutcome } from "../assistant-listing";
import { ActivateOfferDialog, type PublishTarget } from "../activate-offer-dialog";
import { ListingKitWindow } from "./listing-kit-window";
import { ApplyPricingDialog } from "./apply-pricing-dialog";
import { ReviewPricesDialog } from "./review-prices-dialog";
import { PriceReviewLine, PriceReviewRowActions } from "./price-review-line";
import { usePricingStrategies } from "../pricing/use-pricing-strategies";
import { useListingQueue } from "./use-listing-queue";
import { useListingPhotosAhead } from "./use-listing-photos-ahead";
import { useLinkAllWalk } from "./use-link-all-walk";
import { AuctionLotCatalogValuesDialog } from "@/app/c/[collectionSlug]/auctions/auction-lot-catalog-values-dialog";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { catalogueFillEntries, unpricedVariantTreeLine, type CatalogueFillLine } from "@/lib/lot-catalogue-fill";
import { useVariantPriceGrid } from "@/app/c/[collectionSlug]/shared/use-variant-price-grid";
import { MATCH_ELEMENT_ID } from "../assistant-match-handoff";
import { linkWalkCounts, linkWalkProgressLabel, linkWalkRow, linkWalkSummary, type LinkWalkRow } from "@/lib/link-all-walk";
import {
  GATHER_PAGE_SIZE,
  gatherRemainingPages,
  listingPhotosAhead,
  listingPhotosAheadLabel,
  listingRunLabel,
  listingRunSummary,
} from "@/lib/listing-runs";
import {
  COLNECT_PLATFORM_MODULE,
  DELCAMPE_PLATFORM_MODULE,
  hasListingModule,
  usesPlatformCatalogue,
} from "@/lib/platform-modules";
import { isPhotoReadinessBlocker } from "@/lib/offer-photo-readiness";
import { priceListStep } from "@/lib/price-list-step";

// The Listing screen (#2811): Prepare (#1894) and Bulk listing (#322) as one, since the collector
// works Preparing → Ready → Active in one sitting. Tabs choose the states shown — Preparing, Ready or
// Both — and every other filter is shared: the platform (and its Facebook group), the area and year
// rails (#2814), *No price yet* and the catalogue links (#2810).
//
// Prepare's half: each row's price typed in place with the figures it is weighed against beside it,
// and the ticked rows priced at their estimate, checked for covers (#1942), read on Colnect's market
// (#2808, on demand only) or marked ready together. Preparing offers used to be priced one at a time,
// which after a bulk generation (#1287) is hundreds of round trips.
//
// Bulk listing's half: **List on <platform>** on every row that can be listed — a Preparing one is
// marked ready on the way, after its photos, as on the offer's screen (#554, #727) — and on a Ready row
// the posting kit in a window (**Kit…**), **Publish…** with the listing URL, and the ⋮. A listing saved
// on the platform activates the offer (#412), and the row leaves the list. The batch photo actions
// (#323) and Delcampe's Easy Uploader bundle (#610) act on the ticked offers, not on everything shown.
//
// It is the Offers list's selection model (#1031), not a new one: a filter never unticks anything,
// and with offers ticked every bulk action reaches only the ticked rows in view (`rows-in-view.ts`,
// `offer-selection.ts`). With **nothing** ticked (#3029, the owner 2026-12-12) the bar's buttons that
// make sense over a whole list reach every offer the tab and filters match, on every page — gathered
// first, then confirmed with the count (`listing-bulk-scope.ts`).

const BULK_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.3125rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  fontSize: "0.8125rem",
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** The line under a row that says where a run has it: the listing queue (#2816), Link all (#3780). */
const RUN_LINE: React.CSSProperties = { padding: "0.25rem 1.25rem 0.375rem 2.5rem", fontSize: "0.75rem" };

const WALK_TONE: Record<LinkWalkRow["tone"], string> = {
  normal: "var(--color-text-secondary)",
  success: "var(--color-success)",
  warning: "var(--color-warning)",
  error: "var(--color-error)",
};

const LINK_BTN: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
  textDecoration: "underline",
};

/** The tail of every hint of a button acting on the whole filtered list (#3029). */
const ALL_FILTERED_HINT =
  "Nothing is ticked, so it reaches every offer on this tab the filters match, on every page — not only the rows loaded so far — and asks first, naming how many.";

/** What a bulk run could not do, named against its row (#323's rule). */
interface BulkSkip {
  offerNo: number;
  message: string;
}

/** How many offers one *Use … price* request prices (#2826): small enough that the button's count
 *  moves every second or two, large enough not to pay a page read per offer. */
const PRICING_CHUNK = 5;

/** The Listing tabs (#2811), in the order an offer passes through them. */
const TABS: { key: ListingTab; label: string }[] = [
  { key: "preparing", label: "Preparing" },
  { key: "ready", label: "Ready" },
  { key: "both", label: "Both" },
  // Ready, and Preparing with nothing but the photos in the way (#2822): what *List on …* takes.
  { key: "listable", label: "Ready for listing" },
  // Live Colnect offers whose price is due for a re-check (#3046) — shown where the collection lists on
  // Colnect.
  { key: "review", label: "Price review" },
];

/** The filters the screen keeps only in the address, remembered per collection (#2850) — area, year
 *  and platform have memories of their own, shared with the other lists. */
const REMEMBERED_FILTER_KEYS = ["tab", "noPrice", "links", "group", "colnect", "reviewReason", "reviewRead"] as const;

function readTab(value: string | null): ListingTab {
  return value === "preparing" || value === "ready" || value === "listable" || value === "review" ? value : "both";
}

/** What stands between a row and **List on <platform>** (#2811): the ready gate's reasons other than
 *  the photos, which the click generates, and a missing price — what the offer's screen judges it by. */
function listingBlockerCount(offer: PrepareOffer): number {
  return offer.readyBlockers.filter((b) => !isPhotoReadinessBlocker(b)).length + (unpriced(offer) ? 1 : 0);
}

export function ListingPanel({
  collectionId,
  collectionSlug,
  areas,
}: {
  collectionId: string;
  collectionSlug: string;
  areas: CollectionAreaData[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [isPending, startTransition] = useTransition();
  const { invalidateAll, settlePreparePrice, settlePrepareMarket, settleListingRows } = useInvalidateOffers();
  const assistantPresent = useAssistantPresence();

  const { data: platforms = [] } = useOfferPlatforms(collectionId);
  // The platform is the Offers list's own remembered filter (#325), as the bulk listing workspace's
  // is: the URL wins where it names one.
  const [storedPlatform, rememberPlatform] = usePersistedCollectionValue("offers-platform", collectionId);
  const platformFromUrl = searchParams.has("platform") ? (searchParams.get("platform") ?? "") : null;
  const platformId =
    (platformFromUrl ??
      (storedPlatform && platforms.some((p) => p.id === storedPlatform) ? storedPlatform : "")) ||
    undefined;
  // The tab and the narrowings are remembered per collection (#2850, the owner on 2026-12-06), the
  // Copies list's rule (#693): the URL wins where it names one, the stored set fills in otherwise, and
  // `updateParams` — the one funnel every filter control writes through — stores the set after each
  // change.
  const { readParam, remember } = usePersistedFilterParams(
    "listing-filters",
    collectionId,
    REMEMBERED_FILTER_KEYS,
    searchParams
  );
  // The Facebook group, only while the platform is Facebook (#1544). A remembered one applies only
  // while it is one of the platform's groups: the platform is remembered apart, and the Offers list
  // can change it.
  const storedGroup = searchParams.has("group") ? null : readParam("group");
  const { data: groupChoices } = useQuery({
    queryKey: ["facebook-group-choices", collectionId, platformId ?? "", null],
    queryFn: async () => {
      const { facebookGroupChoicesAction } = await import("@/app/actions/facebook");
      return facebookGroupChoicesAction(collectionId, platformId!, null);
    },
    enabled: !!platformId,
    staleTime: 30_000,
  });
  const groups = groupChoices?.isFacebook ? groupChoices.groups : [];
  const groupParam =
    (storedGroup ? (groups.some((g) => g.id === storedGroup) ? storedGroup : undefined) : searchParams.get("group")) ||
    undefined;
  const groupId = platformId ? groupParam : undefined;
  // Which states are shown (#2811); Both unless the address names one.
  const tab = readTab(readParam("tab"));
  // Ready for listing holds only priced, fully linked offers (#2822), so *No price yet* and the links
  // narrowing would contradict it (#2829): they are not offered there and not applied, but stay in
  // the address, so they are back on the tab they were set on.
  const listableTab = tab === "listable";
  // The Price review tab (#3046) holds live offers, which always have a price and are linked: the
  // two narrowings do not apply there either.
  const reviewTab = tab === "review";
  const noPrice = !listableTab && !reviewTab && readParam("noPrice") === "1";
  // Linked or not (#2810) — asked only of a platform that lists against a catalogue, where an unlinked
  // stamp is what stops a listing; kept in the URL like the other narrowings.
  const platformModule = platforms.find((p) => p.id === platformId)?.platformModule ?? null;
  const linksApply = usesPlatformCatalogue(platformModule);
  const platformName = platforms.find((p) => p.id === platformId)?.name ?? null;
  const linksParam = readParam("links");
  const links =
    linksApply && !listableTab && !reviewTab && (linksParam === "linked" || linksParam === "missing")
      ? linksParam
      : undefined;
  // The Colnect price state (#3041) — asked while the list can hold Colnect offers: the platform is
  // Colnect, or no platform is picked and the collection lists on Colnect. Remembered like the others.
  const colnectApplies = platformId
    ? platformModule === COLNECT_PLATFORM_MODULE
    : platforms.some((p) => p.platformModule === COLNECT_PLATFORM_MODULE);
  const colnect = colnectApplies ? readListingColnectFilter(readParam("colnect")) : undefined;
  // The Price review tab is offered wherever the collection lists on Colnect (Colnect only for now,
  // the owner 2026-12-12); its own narrowings: why the offers are due, and whether their read is fresh.
  const reviewApplies = platforms.some((p) => p.platformModule === COLNECT_PLATFORM_MODULE);
  const reviewReasonParam = readParam("reviewReason");
  const reviewReason =
    reviewTab && (reviewReasonParam === "period" || reviewReasonParam === "strategy") ? reviewReasonParam : undefined;
  const reviewReadParam = readParam("reviewRead");
  const reviewRead =
    reviewTab && (reviewReadParam === "fresh" || reviewReadParam === "stale") ? reviewReadParam : undefined;

  // The area and the year, the selection every list rail shares (#143, #844).
  const { filterAreaId, year } = useListAreaYearFilter(collectionId, areas);
  const [includeSubAreas] = useSubtreeScope("area");
  const areaIds = useMemo(
    () => resolveAreaFilterIds(areas, filterAreaId, includeSubAreas) ?? undefined,
    [areas, filterAreaId, includeSubAreas]
  );

  const filters: PrepareFilters = useMemo(
    () => ({ platformId, groupId, areaIds, noPrice, links, colnect, tab, year: year || undefined, reviewReason, reviewRead }),
    [platformId, groupId, areaIds, noPrice, links, colnect, tab, year, reviewReason, reviewRead]
  );

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      remember(updates);
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/offers/listing${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams, remember]
  );

  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, isLoading, isError, refetch } = usePrepareOffersInfinite(
    collectionId,
    filters
  );
  // An offer met twice is kept once: the pages are read by offset, and a row settled out of the list
  // while its next page was on the way (#3398) can put one offer on two pages.
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages.flatMap((p) => p.items) ?? []).filter((o) => (seen.has(o.id) ? false : !!seen.add(o.id)));
  }, [data]);
  const counts = data?.pages[0]?.counts;
  const platform = platforms.find((p) => p.id === platformId);

  /* ── Selection — the Offers list's (#1031) ─────────────────────────────────────────────────────── */
  const filterSignature = JSON.stringify(filters);
  const [selection, setSelection] = useState<Map<string, PrepareOffer>>(() => new Map());
  const selectedOffers = useMemo(() => [...selection.values()], [selection]);
  const inView = useMemo(() => rowsInView([rows.map((r) => r.id)]), [rows]);
  // The ticked offers in view, **as the rows now read** — a price typed since the tick counts.
  const selectedInView = useMemo(() => {
    const current = new Map(rows.map((r) => [r.id, r]));
    return selectionInView(selectedOffers, inView).map((o) => current.get(o.id) ?? o);
  }, [selectedOffers, inView, rows]);
  const hiddenSelectedCount = selectedOffers.length - selectedInView.length;
  const allLoadedSelected = rows.length > 0 && rows.every((r) => selection.has(r.id));

  const [bulkSkips, setBulkSkips] = useState<BulkSkip[]>([]);
  const [skipsSig, setSkipsSig] = useState(filterSignature);
  if (skipsSig !== filterSignature) {
    setSkipsSig(filterSignature);
    if (bulkSkips.length > 0) setBulkSkips([]);
  }

  const toggleSelected = useCallback((offer: PrepareOffer) => {
    setSelection((prev) => {
      const next = new Map(prev);
      if (next.has(offer.id)) next.delete(offer.id);
      else next.set(offer.id, offer);
      return next;
    });
  }, []);

  /** Ticked, without a price, and with an estimate to take — what *Use estimated price* acts on; an
   *  offer with only a partial one is taken too, and named with why it was not priced (#3047). */
  const estimable = selectedInView.filter(estimatedPriceTarget);

  /** Ticked and with photos left to check, in the list's order — what *Check covers* walks (#1942). */
  const toCover = rows.filter((r) => selection.has(r.id) && uncheckedCovers(r) > 0);
  const coverCount = toCover.reduce((sum, o) => sum + uncheckedCovers(o), 0);
  const [walking, setWalking] = useState<{ id: string; offerNo: number }[] | null>(null);

  /** Ticked, without a price, and with a known cost to take — what *Use cost as price* acts on (#2826). */
  const costable = selectedInView.filter((o) => unpriced(o) && o.costPrice !== null);

  /** A bulk pricing run in flight (#2826): which figure, and how many of the batch are done — the
   *  button says so, since twenty offers take long enough to wonder whether the click took. */
  const [pricing, setPricing] = useState<{ source: PriceFigureSource | "clear"; done: number; total: number } | null>(
    null
  );

  /** *Use estimated price* / *Use cost as price*: the batch in chunks of {@link PRICING_CHUNK}, so the
   *  button can count them off, each chunk's refusals named against their rows. A figure under the
   *  platform's minimum is raised to it on the server (the owner, 2026-12-06). Each chunk's rows are
   *  read back by id and written in place (#3398) — the list was read again whole after every chunk,
   *  a read per five offers — and the list is read once, when the run ends. */
  function applyPrices(source: PriceFigureSource, batch: PrepareOffer[] = source === "estimated" ? estimable : costable) {
    if (batch.length === 0 || pricing) return;
    const noById = new Map(batch.map((o) => [o.id, o.offerNo] as const));
    setPricing({ source, done: 0, total: batch.length });
    setBulkSkips([]);
    void (async () => {
      const { applyEstimatedPricesAction, applyCostPricesAction } = await import("@/app/actions/offers");
      const action = source === "estimated" ? applyEstimatedPricesAction : applyCostPricesAction;
      let priced = 0;
      let raised = 0;
      const skips: BulkSkip[] = [];
      for (let i = 0; i < batch.length; i += PRICING_CHUNK) {
        const chunk = batch.slice(i, i + PRICING_CHUNK);
        const result = await action(
          collectionId,
          chunk.map((o) => o.id)
        );
        priced += result.succeeded.length;
        raised += result.raised.length;
        skips.push(...result.skipped.map((s) => ({ offerNo: noById.get(s.offerId) ?? 0, message: s.message })));
        setPricing({ source, done: Math.min(i + chunk.length, batch.length), total: batch.length });
        setBulkSkips([...skips]);
        void settleListingRows(
          collectionId,
          chunk.map((o) => o.id)
        );
      }
      setPricing(null);
      void invalidateAll(collectionId);
      const what = source === "estimated" ? "estimated value" : "cost";
      toast({
        message: [
          priced > 0
            ? `${priced} offer${priced === 1 ? "" : "s"} priced at ${priced === 1 ? "its" : "their"} ${what}`
            : `No offer was priced`,
          ...(raised > 0 ? [`${raised} raised to the platform's minimum price`] : []),
          ...(skips.length > 0 ? [`${skips.length} skipped — see below`] : []),
        ].join(" · "),
      });
    })();
  }

  /** *Clear prices* (#3041): the batch's stated prices emptied in chunks of {@link PRICING_CHUNK}, the
   *  button counting them off as *Use … price* does; a Ready offer, or one with no price, is named
   *  against its row. Only the app's price changes. */
  function clearPrices(batch: readonly PrepareOffer[]) {
    if (batch.length === 0 || pricing) return;
    const noById = new Map(batch.map((o) => [o.id, o.offerNo] as const));
    setPricing({ source: "clear", done: 0, total: batch.length });
    setBulkSkips([]);
    void (async () => {
      const { clearOfferPricesAction } = await import("@/app/actions/offers");
      let cleared = 0;
      const skips: BulkSkip[] = [];
      for (let i = 0; i < batch.length; i += PRICING_CHUNK) {
        const chunk = batch.slice(i, i + PRICING_CHUNK);
        const result = await clearOfferPricesAction(
          collectionId,
          chunk.map((o) => o.id)
        );
        cleared += result.succeeded.length;
        skips.push(...result.skipped.map((s) => ({ offerNo: noById.get(s.offerId) ?? 0, message: s.message })));
        setPricing({ source: "clear", done: Math.min(i + chunk.length, batch.length), total: batch.length });
        setBulkSkips([...skips]);
        void settleListingRows(
          collectionId,
          chunk.map((o) => o.id)
        );
      }
      setPricing(null);
      void invalidateAll(collectionId);
      toast({
        message: [
          cleared > 0 ? `${cleared} price${cleared === 1 ? "" : "s"} cleared` : "No price was cleared",
          ...(skips.length > 0 ? [`${skips.length} skipped — see below`] : []),
        ].join(" · "),
      });
    })();
  }

  /* ── Colnect market reads (#2808) ────────────────────────────────────────────────────────────── */
  const marketReads = usePrepareMarketReads(collectionId, rows, (offerId, market) =>
    void settlePrepareMarket(collectionId, offerId, market)
  );
  /** The collector's word on one Colnect listing of a row (#3085): kept, then that row redrawn. */
  async function setMarketVerdict(offerId: string, saleCode: string, verdict: MarketVerdict | null): Promise<string | null> {
    const { setColnectMarketVerdictAction } = await import("@/app/actions/offers");
    const result = await setColnectMarketVerdictAction(collectionId, offerId, saleCode, verdict);
    if (result.status === "error") return result.message;
    await settlePrepareMarket(collectionId, offerId, result.colnectMarket);
    return null;
  }
  /** Ticked and with a stamp linked to Colnect — what *Check Colnect market* reads. */
  const marketReadable = selectedInView.filter(colnectReadable);
  /** With nothing ticked, what *Check Colnect market* reaches: on the Price review tab the offers whose
   *  read is older than their due date (#3046), elsewhere the unread ones (#3029). */
  const marketAction: ListingBulkAction = reviewTab ? "review-market" : "market";
  const anyColnect = rows.some((r) => r.colnectMarket !== null);

  function readMarkets(batch: readonly PrepareOffer[] = marketReadable) {
    marketReads.read(batch);
  }

  /* ── Pricing strategies (#2953) ──────────────────────────────────────────────────────────────── */
  const { data: savedStrategies } = usePricingStrategies(collectionId);
  /** The strategies that can be run: one this build cannot read is listed in the editor only. */
  const strategies = useMemo(() => (savedStrategies ?? []).filter((s) => s.doc !== null), [savedStrategies]);
  // The strategy *Apply pricing* runs: the collection's default until another is picked here, and
  // that pick lasts as long as the screen is open — the default is what is meant to last.
  const [pickedStrategyId, setPickedStrategyId] = useState<string | null>(null);
  const strategy =
    strategies.find((s) => s.id === pickedStrategyId) ?? strategies.find((s) => s.isDefault) ?? strategies[0] ?? null;
  /** *Apply pricing* is showing its preview. */
  const [applyingPricing, setApplyingPricing] = useState(false);
  /** On the Price review tab (#3046): a strategy picked for every offer, or null for each offer's own
   *  (the owner's B, 2026-12-12) — the tab's default, and kept apart from Apply pricing's pick. */
  const [reviewStrategyId, setReviewStrategyId] = useState<string | null>(null);
  const reviewStrategy = strategies.find((s) => s.id === reviewStrategyId) ?? null;
  const pricingScreen = `/c/${collectionSlug}/offers/pricing`;

  /** The bar's *Mark ready* is running (#2826), over how many — its button says so rather than
   *  sitting still. */
  const [markingReady, setMarkingReady] = useState<number | null>(null);
  /** The ticked offers in view still being prepared — what *Mark ready* acts on. */
  const toMarkReady = selectedInView.filter((o) => o.state === "preparing");

  /** Mark offers ready (#1893) — the ticked Preparing ones in view, or one row's: missing photos are
   *  generated first and the offer turns Ready once they are done; anything else is refused and named
   *  against its row. */
  function markReady(batch: PrepareOffer[] = toMarkReady, fromBar = false) {
    if (batch.length === 0) return;
    const noById = new Map(batch.map((o) => [o.id, o.offerNo] as const));
    if (fromBar) setMarkingReady(batch.length);
    startTransition(async () => {
      const { markOffersReadyAction } = await import("@/app/actions/offers");
      const result = await markOffersReadyAction(collectionId, batch.map((o) => o.id));
      setMarkingReady(null);
      invalidateAll(collectionId);
      setBulkSkips(result.skipped.map((s) => ({ offerNo: noById.get(s.offerId) ?? 0, message: s.message })));
      setSelection((prev) =>
        keptAfterBulkRun(
          prev,
          batch.map((o) => o.id),
          result.skipped.map((s) => s.offerId)
        )
      );
      const waiting = result.awaitingPhotos.length;
      const ready = result.succeeded.length - waiting;
      const parts = [
        ...(ready > 0 ? [`${ready} offer${ready === 1 ? "" : "s"} marked ready`] : []),
        ...(waiting > 0
          ? [`${waiting} ${waiting === 1 ? "turns" : "turn"} ready once ${waiting === 1 ? "its" : "their"} photos are done`]
          : []),
      ];
      if (parts.length > 0) toast({ message: parts.join(" · ") });
    });
  }

  /* ── Mark reviewed, price kept (#3046) ──────────────────────────────────────────────────────── */
  /** The ticked due offers in view — what *Mark reviewed* acts on. */
  const toMarkReviewed = listingBulkTargets("reviewed", selectedInView);
  /** Record a review of these offers' prices as they stand: they leave the tab until due again. */
  function markReviewed(batch: readonly PrepareOffer[] = toMarkReviewed) {
    if (batch.length === 0) return;
    const noById = new Map(batch.map((o) => [o.id, o.offerNo] as const));
    startTransition(async () => {
      const { markOffersPriceReviewedAction } = await import("@/app/actions/pricing-strategies");
      const result = await markOffersPriceReviewedAction(
        collectionId,
        batch.map((o) => o.id)
      );
      invalidateAll(collectionId);
      setBulkSkips(result.skipped.map((s) => ({ offerNo: noById.get(s.offerId) ?? 0, message: s.message })));
      setSelection((prev) =>
        keptAfterBulkRun(
          prev,
          batch.map((o) => o.id),
          result.skipped.map((s) => s.offerId)
        )
      );
      const n = result.reviewed.length;
      if (n > 0) toast({ message: `${n} offer${n === 1 ? "" : "s"} marked reviewed — price kept` });
    });
  }

  /* ── Listing (#2811, the Bulk listing workspace's #322/#407/#412) ─────────────────────────────── */
  const [actionError, setActionError] = useState<string | undefined>();
  /** *Delete (N)* is asking for confirmation (#2824). */
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** Delete the ticked offers in view (#2824) — the Offers list's own bulk delete (#1031): an offer
   *  with a sold set is refused and named against its row, and exactly the refused ones stay ticked.
   *  The copies stay in the inventory. */
  function deleteTicked() {
    const batch = selectedInView;
    if (batch.length === 0) return;
    const noById = new Map(batch.map((o) => [o.id, o.offerNo] as const));
    setActionError(undefined);
    startTransition(async () => {
      const { deleteOffersAction } = await import("@/app/actions/offers");
      const result = await deleteOffersAction(collectionId, batch.map((o) => o.id));
      invalidateAll(collectionId);
      if (result.succeeded.length === 0) {
        // Nothing went: the reason stays in the dialog, next to the decision that met it.
        setActionError(
          result.skipped.length === 1
            ? result.skipped[0].message
            : `None of these ${batch.length} offers could be deleted.`
        );
        return;
      }
      setConfirmDelete(false);
      setBulkSkips(result.skipped.map((s) => ({ offerNo: noById.get(s.offerId) ?? 0, message: s.message })));
      setSelection((prev) =>
        keptAfterBulkRun(
          prev,
          batch.map((o) => o.id),
          result.skipped.map((s) => s.offerId)
        )
      );
      const n = result.succeeded.length;
      toast({ message: `${n} offer${n === 1 ? "" : "s"} deleted — their copies are still in inventory` });
    });
  }
  const [publishing, setPublishing] = useState<PrepareOffer | null>(null);
  const [kitFor, setKitFor] = useState<PrepareOffer | null>(null);
  // The Items window lives here, not in its row (#3058): saving an item-ID or the parent flag in it
  // can take the row out of the list, and the window must stay open with the result in place.
  const [itemsFor, setItemsFor] = useState<PrepareOffer | null>(null);
  const refresh = useCallback(() => void invalidateAll(collectionId), [collectionId, invalidateAll]);
  // An offer saved on the platform activates itself (#412) and leaves the list; the photo step (#727)
  // changes the row's pictures; marking it ready changes its state. Each is a step of a listing run
  // that changes its own row and no other (#3398): that row is read by id and written in place — or
  // taken out, once listed — and the list is read whole once, when the queue ends. Reading it whole
  // at every step is what kept the rows stale and the server busy for as long as a queue ran.
  const settleRow = useCallback(
    (offerId: string) => void settleListingRows(collectionId, [offerId]),
    [collectionId, settleListingRows]
  );
  const rowListed = useCallback(
    (offerId: string) => void settleListingRows(collectionId, [offerId], { gone: true }),
    [collectionId, settleListingRows]
  );
  const { handoff, start: startHandoff, dismiss: dismissHandoff, nodeRef } = useAssistantHandoff(
    collectionId,
    { onActivated: rowListed, onPhotosGenerated: settleRow }
  );
  const handoffRunning =
    handoff?.state === "generating" || handoff?.state === "loading" || handoff?.state === "running";

  /** List one row on its platform through the Assistant — from Preparing as well (#554): marked ready
   *  after its photos, as the offer's own screen does, a refusal stopping the run in its own words. */
  function listViaAssistant(offer: PrepareOffer) {
    setActionError(undefined);
    if (offer.state === "ready") {
      void startHandoff(offer.id);
      return;
    }
    void startHandoff(offer.id, "create", async () => {
      const { setOfferStateAction } = await import("@/app/actions/offers");
      const result = await setOfferStateAction(collectionId, offer.id, "ready");
      if (result.status !== "success") return result.message;
      settleRow(offer.id);
      if (result.awaitingPhotos) {
        return "The offer changed while its photos were generated, so they are being generated again — it turns ready when they are done; list it then.";
      }
      return null;
    });
  }

  /** Record the listing by hand (#399): `pending` when it went to approval rather than straight up (#1778). */
  function publish(url: string, target: PublishTarget) {
    const offer = publishing;
    if (!offer) return;
    setActionError(undefined);
    startTransition(async () => {
      const { publishOfferAction } = await import("@/app/actions/offers");
      const result = await publishOfferAction(collectionId, offer.id, url, target);
      if (result.status === "success") {
        setPublishing(null);
        if (handoff?.offerId === offer.id) dismissHandoff();
        refresh();
      } else setActionError(result.message);
    });
  }

  /** Step a Ready offer back to Preparing (#246) — reversible, so no confirmation. */
  function sendBack(offer: PrepareOffer) {
    setActionError(undefined);
    startTransition(async () => {
      const { setOfferStateAction } = await import("@/app/actions/offers");
      const result = await setOfferStateAction(collectionId, offer.id, "preparing");
      if (result.status === "success") refresh();
      else setActionError(result.message);
    });
  }

  /* ── List the ticked rows one after another (#2816) ───────────────────────────────────────────── */
  // The rows that wait on their photos are asked after by id, and the queue's photos made ahead are
  // followed, so a waiting row and the strip can say how far ahead they are (#3398).
  const photosAhead = useListingPhotosAhead(collectionId, reviewTab ? undefined : data?.pages);
  const queue = useListingQueue({
    handoff,
    start: listViaAssistant,
    dismiss: dismissHandoff,
    prefetch: photosAhead.prefetch,
  });
  const runByOffer = new Map(queue.runs.map((r) => [r.offerId, r]));
  const photosAheadLabel = queue.busy
    ? listingPhotosAheadLabel(listingPhotosAhead(queue.runs, photosAhead.photosOf))
    : null;
  const listingBusy = queue.busy || !!handoffRunning;
  /** The ticked rows in view the row's own button could list: a platform the Assistant lists on,
   *  nothing but the photos in the way, not already waiting for its photos. */
  const listableNow = (o: PrepareOffer) =>
    hasListingModule(platforms.find((p) => p.id === o.platformId)?.platformModule ?? null) &&
    listingBlockerCount(o) === 0 &&
    !o.readyAfterPhotos;
  const toList = selectedInView.filter(listableNow);
  const listLabel = platform && hasListingModule(platform.platformModule) ? `List on ${platform.name}` : "List via Assistant";
  const listAllLabel =
    platform && hasListingModule(platform.platformModule) ? `List all on ${platform.name}` : "List all via Assistant";
  const wasQueueBusy = useRef(false);
  useEffect(() => {
    if (wasQueueBusy.current && !queue.busy) {
      refresh();
      const summary = listingRunSummary(queue.runs);
      if (summary) toast({ message: `Listing: ${summary}` });
    }
    wasQueueBusy.current = queue.busy;
  }, [queue.busy, queue.runs, refresh, toast]);

  /* ── A row's catalogue values (#2840) ──────────────────────────────────────────────────────────── */
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = new Map(areas.map((a) => [a.id, a.name]));
  const [fillFor, setFillFor] = useState<{ offer: PrepareOffer; lines: CatalogueFillLine[] } | null>(null);
  // The variant price grid (#618), for a copy whose value is its variants' (#2863).
  const variantPrices = useVariantPriceGrid({ collectionId, onSaved: refresh });
  /** The row's Catalogue `—`: its copies read as fill lines, and the window opened over the ones
   *  missing a value. Where the only gap is an unknown-variant copy with no variant priced (#2863),
   *  the variant price grid opens over that copy's tree instead — narrowed to its condition,
   *  certificate and format, as the Items window's *Price variants* opens it — since the fill window
   *  has no field for a value that is its variants'. A word only where there is truly nothing. */
  async function openFill(offer: PrepareOffer) {
    const res = await fetch(`/api/collections/${collectionId}/offers/catalogue-fill?ids=${offer.id}`);
    if (!res.ok) {
      toast({ message: "Could not read the offer's copies — try again." });
      return;
    }
    const lines: CatalogueFillLine[] = (await res.json()).offers?.[offer.id] ?? [];
    if (catalogueFillEntries(lines).length > 0) {
      setFillFor({ offer, lines });
      return;
    }
    const tree = unpricedVariantTreeLine(lines);
    if (tree?.conditionId) {
      variantPrices.open(
        { kind: "stamp", stampId: tree.stampId, subtree: true },
        { conditionId: tree.conditionId, certificateStatusId: tree.certificateStatusId, formatId: tree.formatId }
      );
      return;
    }
    toast({
      message:
        "Nothing to type here: every copy has a catalogue value or a catalogue mark, or its condition is not settled.",
    });
  }

  /* ── Link all without the Items window (#2820) ───────────────────────────────────────────────── */
  const { nodeRef: walkNodeRef, payload: walkPayload, ...walk } = useLinkAllWalk(collectionId);
  // What the walk did is said from the row as it now reads (#3780): which of its stamps it still
  // reports unlinked, or null for an offer with no row loaded.
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const stillUnlinked = (offerId: string): ReadonlySet<string> | null => {
    const row = rowById.get(offerId);
    return row ? new Set(row.readyBlockers.flatMap((b) => (b.code === "missing-catalog-id" ? b.stampIds : []))) : null;
  };
  const walkCounts = linkWalkCounts(walk.walk, stillUnlinked);
  const walkRows = new Map<string, LinkWalkRow>();
  for (const { offerId } of walk.walk.offers) {
    if (!rowById.has(offerId)) continue;
    const said = linkWalkRow(walk.walk, offerId, walk.search, stillUnlinked(offerId));
    if (said) walkRows.set(offerId, said);
  }
  const walkProgress = walk.busy ? linkWalkProgressLabel(walk.progress) : null;
  /** Ticked rows with a stamp still unlinked, in the list's order — what the bar's *Link all* walks
   *  (#2838). Offered where any row in view lists against a catalogue. */
  const toLink = rows.filter((r) => selection.has(r.id) && r.readyBlockers.some((b) => b.code === "missing-catalog-id"));
  const anyUnlinkable = rows.some((r) => usesPlatformCatalogue(platforms.find((p) => p.id === r.platformId)?.platformModule ?? null));

  function enqueueListable(offers: readonly PrepareOffer[], what: string) {
    const listable = offers.filter(listableNow);
    const left = offers.length - listable.length;
    queue.enqueue(listable);
    if (left > 0) {
      toast({
        message: `${left} ${what ? `${what} ` : ""}offer${left === 1 ? " was" : "s were"} left out — ${left === 1 ? "it" : "they"} cannot be listed through the Assistant as ${left === 1 ? "it stands" : "they stand"}`,
      });
    }
  }

  function listTicked() {
    enqueueListable(selectedInView, "ticked");
  }

  /** List every offer on Ready for listing, ticked or not (#2907): not only the rows loaded so far
   *  but every one the filters match — the rest of the list is loaded first — in the list's order
   *  (the owner, 2026-12-08). The queue's own rules hold: the next form only after Save. */
  const [gatheringAll, setGatheringAll] = useState(false);
  const listAllCount = listableTab ? (counts?.listable ?? rows.length) : 0;
  async function listAll() {
    setGatheringAll(true);
    try {
      // The rest of the tab is read outside the list's own query (#2930): loaded into it, every
      // re-read during the queue — each Save, each mark-ready, the photo poll — re-read every page.
      const lastPage = data?.pages.at(-1);
      let all: PrepareOffer[];
      try {
        all = await gatherRemainingPages(rows, hasNextPage ? lastPage?.nextCursor : null, (cursor) =>
          fetchPrepareOffersPage(collectionId, filters, cursor, GATHER_PAGE_SIZE)
        );
      } catch {
        toast({ message: "Could not load the rest of the list — nothing was queued. Try again." });
        return;
      }
      enqueueListable(all, "");
    } finally {
      setGatheringAll(false);
    }
  }

  /* ── The ticked offers' photos (#323) and Delcampe's Easy Uploader bundle (#610) ─────────────── */
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [bulkPending, setBulkPending] = useState<"regenerate" | "zip" | "delcampe" | null>(null);
  const [bulkNotice, setBulkNotice] = useState<string | undefined>();
  const [exportRefusals, setExportRefusals] = useState<{ offerId: string; label: string; reasons: string[] }[]>([]);
  const isDelcampe = platform?.platformModule === DELCAMPE_PLATFORM_MODULE;

  /** Queue the ticked offers' photos — or a whole filtered list's (#3029) — for rendering again;
   *  offers with nothing to render are reported. */
  function regenerate(batch: readonly PrepareOffer[] = selectedInView) {
    const ids = batch.map((o) => o.id);
    setActionError(undefined);
    setBulkNotice(undefined);
    setBulkPending("regenerate");
    startTransition(async () => {
      const { generateOffersPhotosAction } = await import("@/app/actions/offers");
      const result = await generateOffersPhotosAction(collectionId, ids);
      setBulkPending(null);
      setConfirmRegenerate(false);
      if (result.status === "error" && !result.result) {
        setActionError(result.message);
        return;
      }
      const { queued, skipped } = result.result ?? { queued: 0, skipped: [] };
      if (queued === 0) {
        setActionError(result.status === "error" ? result.message : undefined);
        return;
      }
      refresh();
      setBulkNotice(
        `Regenerating ${queued === 1 ? "1 offer" : `${queued} offers`}${
          skipped.length > 0 ? ` · ${skipped.length} skipped (${skipped[0].message}${skipped.length > 1 ? " …" : ""})` : ""
        }`
      );
    });
  }

  /** The ticked offers' upload sets as one ZIP, a folder per offer (#323). */
  async function downloadZip() {
    setActionError(undefined);
    setBulkNotice(undefined);
    setBulkPending("zip");
    try {
      const res = await fetch(`/api/collections/${collectionId}/offers/photos/zip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offerIds: selectedInView.map((o) => o.id) }),
      });
      if (!res.ok) {
        const message = await res
          .json()
          .then((b) => (b as { error?: string }).error)
          .catch(() => undefined);
        setActionError(message ?? "Failed to build the archive.");
        return;
      }
      const offerCount = Number(res.headers.get("X-Offer-Count") ?? 0);
      const imageCount = Number(res.headers.get("X-Image-Count") ?? 0);
      const skipped = Number(res.headers.get("X-Skipped-Count") ?? 0);
      saveBlob(await res.blob(), res.headers.get("Content-Disposition"), "offers-photos.zip");
      setBulkNotice(
        `Downloaded ${imageCount} ${imageCount === 1 ? "photo" : "photos"} from ${offerCount} ${
          offerCount === 1 ? "offer" : "offers"
        }${skipped > 0 ? ` · ${skipped} with nothing to upload left out` : ""}`
      );
    } catch {
      setActionError("Failed to build the archive.");
    } finally {
      setBulkPending(null);
    }
  }

  /** The Easy Uploader bundle for the ticked offers (#610): one CSV plus the pictures it names. A
   *  refusal is a list, one line per offer, and nothing is exported until each is fixed. */
  async function downloadDelcampeBundle() {
    setActionError(undefined);
    setBulkNotice(undefined);
    setExportRefusals([]);
    setBulkPending("delcampe");
    try {
      const res = await fetch(`/api/collections/${collectionId}/offers/delcampe-export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offerIds: selectedInView.map((o) => o.id) }),
      });
      if (!res.ok) {
        const body = await res
          .json()
          .then((b) => b as { error?: string; refusals?: typeof exportRefusals })
          .catch(() => undefined);
        setActionError(body?.error ?? "Failed to build the upload bundle.");
        setExportRefusals(body?.refusals ?? []);
        return;
      }
      const rowCount = Number(res.headers.get("X-Row-Count") ?? 0);
      const imageCount = Number(res.headers.get("X-Image-Count") ?? 0);
      saveBlob(await res.blob(), res.headers.get("Content-Disposition"), "delcampe-upload.zip");
      setBulkNotice(
        `Exported ${rowCount} ${rowCount === 1 ? "row" : "rows"} and ${imageCount} ${
          imageCount === 1 ? "picture" : "pictures"
        } · upload the CSV through Delcampe's Easy Uploader with the pictures beside it`
      );
    } catch {
      setActionError("Failed to build the upload bundle.");
    } finally {
      setBulkPending(null);
    }
  }

  /* ── With nothing ticked: the whole filtered list (#3029) ─────────────────────────────────────── */
  /** Which button is gathering the rest of the list — it says so while the pages come in. */
  const [gathering, setGathering] = useState<ListingBulkAction | "pricing" | null>(null);
  /** The action waiting for its confirmation: the offers it reaches, of how many the filters match. */
  const [allRun, setAllRun] = useState<{
    action: ListingBulkAction;
    offers: PrepareOffer[];
    matched: number;
    /** Over the ticked rows — only *Clear prices* asks first there — or the whole filtered list. */
    scope?: "ticked" | "filtered";
  } | null>(null);
  /** *Apply pricing* opened over the whole filtered list rather than the ticked rows. */
  const [pricingOffers, setPricingOffers] = useState<PrepareOffer[] | null>(null);

  /** Every offer the tab and filters match: the loaded rows, then the pages after them, read outside
   *  the list's own query as *List all* does (#2930). Null when a page failed — half a list is not
   *  "all", so nothing runs. */
  async function gatherFiltered(): Promise<PrepareOffer[] | null> {
    const lastPage = data?.pages.at(-1);
    try {
      return await gatherRemainingPages(rows, hasNextPage ? lastPage?.nextCursor : null, (cursor) =>
        fetchPrepareOffersPage(collectionId, filters, cursor, GATHER_PAGE_SIZE)
      );
    } catch {
      toast({ message: "Could not load the rest of the list — nothing was started. Try again." });
      return null;
    }
  }

  /** How many offers an action would reach, where every page is already loaded — else unknown until
   *  the button gathers them. */
  const knownTargets = (action: ListingBulkAction): number | null =>
    hasNextPage ? null : listingBulkTargets(action, rows).length;

  /** Gather the whole filtered list, keep what the action applies to, and ask first. */
  async function startOnFiltered(action: ListingBulkAction) {
    if (gathering) return;
    setGathering(action);
    try {
      const all = await gatherFiltered();
      if (!all) return;
      const targets = listingBulkTargets(action, all);
      if (targets.length === 0) {
        toast({ message: listingBulkNothing(action, all.length) });
        return;
      }
      setActionError(undefined);
      setAllRun({ action, offers: targets, matched: all.length });
    } finally {
      setGathering(null);
    }
  }

  /** *Apply pricing* over the whole filtered list: its preview is the confirmation. */
  async function applyPricingOnFiltered() {
    if (gathering) return;
    setGathering("pricing");
    try {
      const all = await gatherFiltered();
      if (!all) return;
      if (all.length === 0) {
        toast({ message: "No offer matches these filters." });
        return;
      }
      setPricingOffers(all);
      setApplyingPricing(true);
    } finally {
      setGathering(null);
    }
  }

  /** The confirmed action, run by the same code the ticked rows' button runs. */
  function runOnFiltered() {
    const run = allRun;
    if (!run) return;
    setAllRun(null);
    setBulkSkips([]);
    switch (run.action) {
      case "estimated":
      case "cost":
        applyPrices(run.action, run.offers);
        return;
      case "clear":
        clearPrices(run.offers);
        return;
      case "covers":
        setWalking(run.offers.map((o) => ({ id: o.id, offerNo: o.offerNo })));
        return;
      case "link":
        void walk.enqueueMany(run.offers);
        return;
      case "market":
        readMarkets(run.offers);
        return;
      case "ready":
        markReady(run.offers, true);
        return;
      case "regenerate":
        regenerate(run.offers);
        return;
      case "review-market":
        readMarkets(run.offers);
        return;
      case "reviewed":
        markReviewed(run.offers);
        return;
    }
  }

  /* ── Enter and Tab move down the price column, Shift+Tab up it (#2489) ─────────────────────────── */
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const focusStep = useCallback(
    (offerId: string, step: 1 | -1): boolean => {
      const targetId = priceListStep(
        rows.map((r) => r.id),
        offerId,
        step,
        (id) => inputs.current.has(id)
      );
      const el = targetId ? inputs.current.get(targetId) : undefined;
      if (el) {
        el.focus();
        el.select();
        return true;
      }
      // Past the last loaded row: the next page comes in for the price after it.
      if (step === 1 && hasNextPage && !isFetchingNextPage) void fetchNextPage();
      return false;
    },
    [rows, hasNextPage, isFetchingNextPage, fetchNextPage]
  );

  const hasFilters =
    !!platformId || !!filterAreaId || !!year || noPrice || !!links || !!colnect || !!reviewReason || !!reviewRead;
  const tabNoun = reviewTab
    ? "due for a price review"
    : tab === "preparing"
      ? "being prepared"
      : tab === "ready"
        ? "ready"
        : tab === "listable"
          ? "ready for listing"
          : "being prepared or ready";

  /**
   * The selection bar's actions, on one line (the owner, 2026-12-12: the buttons wrapped). The
   * everyday ones stay buttons — the pricing strategy and *Apply pricing*, *Link all*, *Check Colnect
   * market*, *List on <platform>* — the fixed figures (*Use estimated price*, *Use cost as price*) sit in
   * the strategy's menu, and the occasional ones (*Mark ready* — a row lists straight from Preparing —
   * *Check covers*, *Regenerate photos*, the downloads, *Delete offers*) under **More**. `ticked`: over
   * the ticked rows in view; else over every offer the filters match (#3029), gathered and confirmed
   * first.
   */
  function bulkBar(ticked: boolean) {
    const muted: React.CSSProperties = { cursor: "default", color: "var(--color-text-muted)" };
    const noAssistant =
      "The Stamporama Assistant is not installed in this browser, or it has not been connected to this instance";
    const scopeHint = ticked ? "" : ` ${ALL_FILTERED_HINT}`;
    const tickFirst = "Tick the offers first — this one never reaches the whole list.";
    /** The count a label carries: the ticked rows', or — nothing ticked — known only once every page
     *  is loaded; `null` then, and the label ends in an ellipsis. */
    const countOf = (action: ListingBulkAction, tickedCount: number): number | null =>
      ticked ? tickedCount : knownTargets(action);
    const labelWith = (label: string, n: number | null) => (n === null ? `${label}…` : `${label} (${n})`);
    const run = (action: ListingBulkAction, onTicked: () => void) =>
      ticked ? onTicked() : void startOnFiltered(action);
    const none = (action: ListingBulkAction, tickedWhy: string) =>
      ticked ? tickedWhy : listingBulkNothing(action, rows.length);

    const nEstimated = countOf("estimated", estimable.length);
    const nCost = countOf("cost", costable.length);
    const clearable = listingBulkTargets("clear", selectedInView);
    const nClear = countOf("clear", clearable.length);
    // Covers count photos, as the walk does.
    const nCovers = ticked
      ? coverCount
      : hasNextPage
        ? null
        : rows.reduce((sum, o) => sum + uncheckedCovers(o), 0);
    const nLink = countOf("link", toLink.length);
    const nMarket = countOf(marketAction, marketReadable.length);
    const nReviewed = countOf("reviewed", toMarkReviewed.length);
    const nReady = countOf("ready", toMarkReady.length);

    /* ── Pricing: the strategy, Apply pricing, and the fixed figures in the strategy's menu ── */
    const pricingBusy = isPending || pricing !== null || gathering !== null;
    const pricingLabel = pricing
      ? `${pricing.source === "clear" ? "Clearing" : "Pricing"} ${pricing.done}/${pricing.total}…`
      : gathering === "pricing" || gathering === "estimated" || gathering === "cost" || gathering === "clear"
        ? "Loading the list…"
        : null;
    const fixedEntries: RowAction[] = [
      {
        key: "estimated",
        heading: "Fixed figure, offers without a price",
        label: labelWith("Use estimated price", nEstimated),
        icon: "prices",
        disabled: pricingBusy || nEstimated === 0,
        hint:
          nEstimated === 0
            ? none("estimated", "None of the ticked offers is without a price and has an estimated value to take.")
            : undefined,
        onSelect: () => run("estimated", () => applyPrices("estimated")),
      },
      {
        key: "cost",
        label: labelWith("Use cost as price", nCost),
        icon: "prices",
        disabled: pricingBusy || nCost === 0,
        hint:
          nCost === 0
            ? none("cost", "None of the ticked offers is without a price and has a known cost to take.")
            : undefined,
        onSelect: () => run("cost", () => applyPrices("cost")),
      },
      {
        key: "clear",
        label: labelWith("Clear prices", nClear),
        icon: "clear",
        separatorBefore: true,
        disabled: pricingBusy || nClear === 0,
        hint:
          nClear === 0
            ? none("clear", "None of the ticked offers is being prepared with a price to clear.")
            : "Only in the app — nothing is sent to Colnect",
        onSelect: () =>
          run("clear", () =>
            setAllRun({ action: "clear", offers: clearable, matched: selectedInView.length, scope: "ticked" })
          ),
      },
    ];
    const reviewControl = (
      // The Price review tab's half (#3046): which strategy — each offer's own unless one is picked —
      // and *Review prices*, the Apply pricing preview read against the significance threshold.
      <span style={{ display: "inline-flex", flexShrink: 0 }}>
        <RowActionsMenu
          ariaLabel="Choose the pricing strategy the review runs"
          align="start"
          actions={[
            {
              key: "own",
              heading: "Pricing strategy",
              label: "Each offer's own strategy",
              checked: reviewStrategy === null,
              hint: "Each offer by the strategy that set its price; one priced by hand by the default",
              onSelect: () => setReviewStrategyId(null),
            },
            ...strategies.map(
              (st, i): RowAction => ({
                key: st.id,
                label: st.name,
                separatorBefore: i === 0,
                checked: st.id === reviewStrategy?.id,
                hint: st.isDefault ? "The default" : undefined,
                onSelect: () => setReviewStrategyId(st.id),
              })
            ),
            { key: "edit", label: "Edit strategies…", icon: "edit", href: pricingScreen, separatorBefore: true },
          ]}
          trigger={{
            icon: "prices",
            label: reviewStrategy?.name ?? "Each offer's own strategy",
            style: { ...BULK_BTN, borderRadius: "0.375rem 0 0 0.375rem" },
            hint: "The pricing strategy Review prices runs: by default each offer's own.",
          }}
        />
        <Tooltip
          content={`Run the strategy again on ${ticked ? "each ticked offer" : "every offer the filters match"} and see, before anything is written, which prices change enough to update — the platform's percentage or more, or first place on Colnect gained or lost — and which are kept and counted as reviewed.${scopeHint} Check Colnect market first: an offer whose read is older than its due date is skipped. Nothing is sent to Colnect.`}
        >
          <button
            type="button"
            onClick={() => (ticked ? setApplyingPricing(true) : void applyPricingOnFiltered())}
            disabled={pricingBusy || strategies.length === 0}
            aria-busy={pricingLabel !== null}
            style={{
              ...BULK_BTN,
              marginLeft: "-1px",
              borderRadius: "0 0.375rem 0.375rem 0",
              border: "1px solid var(--color-action-primary)",
              background: "var(--color-action-primary)",
              color: "#fff",
              ...(pricingBusy || strategies.length === 0 ? { cursor: "default", opacity: 0.6 } : {}),
            }}
          >
            {pricingLabel ??
              (ticked
                ? `Review prices (${selectedInView.length})`
                : labelWith("Review prices", hasNextPage ? null : rows.length))}
          </button>
        </Tooltip>
      </span>
    );
    const pricingControl = reviewTab ? reviewControl : strategy ? (
      // One control in two halves (#2953): which strategy — and the fixed figures — and run it.
      <span style={{ display: "inline-flex", flexShrink: 0 }}>
        <RowActionsMenu
          ariaLabel="Choose the pricing strategy, or price at a fixed figure"
          align="start"
          actions={[
            ...strategies.map(
              (st, i): RowAction => ({
                key: st.id,
                heading: i === 0 ? "Pricing strategy" : undefined,
                label: st.name,
                checked: st.id === strategy.id,
                hint: st.isDefault ? "The default" : undefined,
                onSelect: () => setPickedStrategyId(st.id),
              })
            ),
            { ...fixedEntries[0], separatorBefore: true },
            ...fixedEntries.slice(1),
            { key: "edit", label: "Edit strategies…", icon: "edit", href: pricingScreen, separatorBefore: true },
          ]}
          trigger={{
            icon: strategy.isDefault ? "primary" : "prices",
            label: strategy.name,
            style: { ...BULK_BTN, borderRadius: "0.375rem 0 0 0.375rem" },
            hint: "The pricing strategy Apply pricing runs — and Use estimated price and Use cost as price for the offers without a price.",
          }}
        />
        <Tooltip
          content={`See what the strategy would do with ${ticked ? "each ticked offer" : "every offer the filters match"} — the price it has, the price it gets and the rule that decides — before any price is set.${scopeHint} Only prices in the app change; nothing is sent to Colnect.`}
        >
          <button
            type="button"
            onClick={() => (ticked ? setApplyingPricing(true) : void applyPricingOnFiltered())}
            disabled={pricingBusy}
            aria-busy={pricingLabel !== null}
            style={{
              ...BULK_BTN,
              marginLeft: "-1px",
              borderRadius: "0 0.375rem 0.375rem 0",
              border: "1px solid var(--color-action-primary)",
              background: "var(--color-action-primary)",
              color: "#fff",
              ...(pricingBusy ? { cursor: "default", opacity: 0.6 } : {}),
            }}
          >
            {pricingLabel ??
              (ticked
                ? `Apply pricing (${selectedInView.length})`
                : labelWith("Apply pricing", hasNextPage ? null : rows.length))}
          </button>
        </Tooltip>
      </span>
    ) : (
      // No strategy to run yet: the fixed figures, and the way to build one.
      <RowActionsMenu
        ariaLabel="Price the offers without a price"
        align="start"
        actions={[
          ...fixedEntries,
          { key: "edit", label: "Pricing strategies…", icon: "edit", href: pricingScreen, separatorBefore: true },
        ]}
        trigger={{
          icon: "prices",
          label: pricingLabel ?? "Price",
          style: BULK_BTN,
          hint: "Use estimated price or Use cost as price for the offers without a price — or build your own price rules on the Pricing strategies screen.",
        }}
      />
    );

    /* ── More: the occasional actions ── */
    const reviewMoreEntries: RowAction[] = [
      {
        key: "reviewed",
        label: labelWith("Mark reviewed, price kept", nReviewed),
        icon: "check",
        disabled: isPending || gathering !== null || nReviewed === 0,
        hint:
          nReviewed === 0
            ? none("reviewed", "None of the ticked offers is due for a price review.")
            : "You checked these prices yourself: each keeps its price and leaves this tab until its period runs out again. Nothing is read or sent.",
        onSelect: () => run("reviewed", () => markReviewed()),
      },
      {
        key: "covers",
        label: labelWith("Check covers", nCovers),
        icon: "visible",
        disabled: isPending || gathering !== null || nCovers === 0,
        hint:
          nCovers === 0
            ? none("covers", "None of the ticked offers has photos left to check for symbols.")
            : undefined,
        onSelect: () => run("covers", () => setWalking(toCover.map((o) => ({ id: o.id, offerNo: o.offerNo })))),
      },
    ];
    const moreEntries: RowAction[] = reviewTab ? reviewMoreEntries : [
      ...(tab !== "ready"
        ? [
            {
              key: "ready",
              label: markingReady !== null ? `Marking ${markingReady} ready…` : labelWith("Mark ready", nReady),
              icon: "check",
              disabled: isPending || pricing !== null || gathering !== null || nReady === 0,
              hint:
                nReady === 0 ? none("ready", "None of the ticked offers is still being prepared.") : undefined,
              onSelect: () => run("ready", () => markReady(toMarkReady, true)),
            } satisfies RowAction,
          ]
        : []),
      {
        key: "covers",
        label: labelWith("Check covers", nCovers),
        icon: "visible",
        disabled: isPending || gathering !== null || nCovers === 0,
        hint:
          nCovers === 0
            ? none("covers", "None of the ticked offers has photos left to check for symbols.")
            : undefined,
        onSelect: () => run("covers", () => setWalking(toCover.map((o) => ({ id: o.id, offerNo: o.offerNo })))),
      },
      {
        key: "regenerate",
        label: ticked ? "Regenerate photos" : labelWith("Regenerate photos", hasNextPage ? null : rows.length),
        icon: "refresh",
        disabled: bulkPending !== null || gathering !== null,
        onSelect: () => run("regenerate", () => setConfirmRegenerate(true)),
      },
      {
        key: "zip",
        label: bulkPending === "zip" ? "Preparing the ZIP…" : "Download ZIP",
        icon: "download",
        disabled: !ticked || bulkPending !== null,
        hint: ticked ? "The ticked offers' upload sets, a folder per offer" : tickFirst,
        onSelect: () => void downloadZip(),
      },
      // Delcampe's own listing path is a file (#610); absent on every other platform.
      ...(isDelcampe
        ? [
            {
              key: "delcampe",
              label: bulkPending === "delcampe" ? "Building the bundle…" : "Download Easy Uploader bundle",
              icon: "download",
              disabled: !ticked || bulkPending !== null,
              hint: ticked ? "One CSV plus the pictures it names" : tickFirst,
              onSelect: () => void downloadDelcampeBundle(),
            } satisfies RowAction,
          ]
        : []),
      // Last and in red, as on the Offers list (#2824): the one action here that cannot be undone. Held
      // while a listing runs, which may be on a ticked row; never over the whole list.
      {
        key: "delete",
        label: ticked ? `Delete offers (${selectedInView.length})` : "Delete offers",
        icon: "delete",
        danger: true,
        separatorBefore: true,
        disabled: !ticked || isPending || listingBusy || walk.busy,
        hint: !ticked
          ? tickFirst
          : listingBusy || walk.busy
            ? "Waits while a listing or a Link all is running"
            : undefined,
        onSelect: () => {
          setActionError(undefined);
          setConfirmDelete(true);
        },
      },
    ];
    const moreLabel =
      markingReady !== null
        ? `Marking ${markingReady} ready…`
        : bulkPending === "zip"
          ? "Preparing the ZIP…"
          : bulkPending === "delcampe"
            ? "Building the bundle…"
            : gathering === "ready" || gathering === "covers" || gathering === "regenerate" || gathering === "reviewed"
              ? "Loading the list…"
              : "More";

    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          marginLeft: "auto",
          flexShrink: 0,
          whiteSpace: "nowrap",
        }}
      >
        {pricingControl}
        {/* The Price review tab's offers are live on Colnect and linked (#3083): nothing to link or list. */}
        {anyUnlinkable && !reviewTab && (
          <Tooltip
            content={
              !assistantPresent
                ? noAssistant
                : nLink === 0
                  ? none("link", "None of the ticked offers has an unlinked stamp.")
                  : `Link the unlinked stamps of ${ticked ? "the ticked offers" : "every offer the filters match"} one after another, as each row's ⚡ Link all does: match each in the Assistant window and the next search opens. Keep this screen open until it ends.${scopeHint}`
            }
          >
            <button
              type="button"
              onClick={() => run("link", () => void walk.enqueueMany(toLink))}
              disabled={!assistantPresent || nLink === 0 || gathering !== null}
              aria-busy={gathering === "link"}
              style={{ ...BULK_BTN, ...(!assistantPresent || nLink === 0 || gathering !== null ? muted : {}) }}
            >
              <Icon name="assistant" size="sm" />{" "}
              {gathering === "link" ? "Loading the list…" : labelWith("Link all", nLink)}
            </button>
          </Tooltip>
        )}
        {(anyColnect || reviewTab) && (
          <Tooltip
            content={
              !assistantPresent
                ? noAssistant
                : nMarket === 0
                  ? none(marketAction, "None of the ticked offers is on Colnect with a stamp linked to Colnect.")
                  : ticked
                    ? "Read Colnect's market for the ticked offers, one after another in your own Colnect session, a few seconds apart — a failed read stops the rest."
                    : reviewTab
                      ? `Read Colnect's market for every offer the filters match whose last read is older than the day it became due — one after another in your own Colnect session, a few seconds apart; a failed read stops the rest. Then Review prices judges them.${scopeHint}`
                      : `Read Colnect's market for every offer the filters match that is linked to Colnect and has no Colnect price read yet — one after another in your own Colnect session, a few seconds apart; a failed read stops the rest.${scopeHint}`
            }
          >
            <button
              type="button"
              onClick={() => run(marketAction, () => readMarkets())}
              disabled={!assistantPresent || nMarket === 0 || gathering !== null}
              aria-busy={gathering === marketAction || marketReads.pending > 0}
              style={{ ...BULK_BTN, ...(!assistantPresent || nMarket === 0 || gathering !== null ? muted : {}) }}
            >
              <Icon name="assistant" size="sm" />{" "}
              {gathering === marketAction
                ? "Loading the list…"
                : marketReads.pending > 0
                  ? `Reading Colnect market ${marketReads.progress.done}/${marketReads.progress.total}…`
                  : labelWith("Check Colnect market", nMarket)}
            </button>
          </Tooltip>
        )}
        {marketReads.pending > 1 && (
          <button type="button" onClick={marketReads.cancel} style={LINK_BTN}>
            Stop reading ({marketReads.pending - 1} waiting)
          </button>
        )}
        {ticked && !reviewTab && toList.length > 0 && (
          <Tooltip
            content={
              !assistantPresent
                ? noAssistant
                : "List the ticked offers one after another: each one's form opens filled in, and the next one opens only after you have saved it on the platform. Nothing is submitted for you."
            }
          >
            <button
              type="button"
              onClick={listTicked}
              disabled={!assistantPresent || listingBusy}
              style={{ ...BULK_BTN, ...(!assistantPresent || listingBusy ? muted : {}) }}
            >
              <Icon name="assistant" size="sm" /> {listLabel} ({toList.length})
            </button>
          </Tooltip>
        )}
        {!ticked && listableTab && listAllCount > 0 && (
          <Tooltip
            content={
              !assistantPresent
                ? noAssistant
                : "List every offer on this tab that the filters match — not only the rows loaded so far — one after another, in the list's order: each one's form opens filled in, and the next one opens only after you have saved it on the platform. Nothing is submitted for you."
            }
            align="end"
          >
            <button
              type="button"
              onClick={() => void listAll()}
              disabled={!assistantPresent || listingBusy || gatheringAll}
              aria-busy={gatheringAll}
              style={{ ...BULK_BTN, ...(!assistantPresent || listingBusy || gatheringAll ? muted : {}) }}
            >
              <Icon name="assistant" size="sm" /> {gatheringAll ? "Loading the list…" : `${listAllLabel} (${listAllCount})`}
            </button>
          </Tooltip>
        )}
        <RowActionsMenu
          ariaLabel={ticked ? "More actions on the ticked offers" : "More actions on every offer the filters match"}
          actions={moreEntries}
          trigger={{
            icon: "selectionActions",
            label: moreLabel,
            style: BULK_BTN,
            hint: reviewTab
              ? `Mark reviewed, price kept and Check covers.${scopeHint}`
              : `Mark ready, Check covers, Regenerate photos, the downloads and Delete offers.${scopeHint}`,
          }}
        />
      </div>
    );
  }

  // The selection bar pins at the top edge while the rows scroll (#1979) — nothing above it on
  // this screen is pinned, so there is no toolbar height to sit under.
  const { sentinelRef: selectionBarSentinelRef, style: selectionBarPinStyle } = usePinnedSelectionBar(0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", flex: 1 }}>
      {/* Toolbar: the tabs, the platform (and its Facebook group), the year, and the narrowings. */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
        <div role="tablist" aria-label="Offers shown" style={TABS_STYLE}>
          {TABS.filter((t) => t.key !== "review" || reviewApplies).map((t, i) => {
            const n = !counts
              ? null
              : t.key === "preparing"
                ? counts.preparing
                : t.key === "ready"
                  ? counts.ready
                  : t.key === "listable"
                    ? (counts.listable ?? null)
                    : t.key === "review"
                      ? counts.review
                      : counts.preparing + counts.ready;
            const on = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => updateParams({ tab: t.key === "both" ? "" : t.key })}
                style={{
                  ...TAB_STYLE,
                  ...(i > 0 ? { borderLeft: "1px solid var(--color-border-strong)" } : {}),
                  ...(on ? TAB_ON : {}),
                }}
              >
                {t.label}
                {n !== null && <span style={{ fontWeight: 400, opacity: 0.8 }}> {n}</span>}
              </button>
            );
          })}
        </div>
        <select
          aria-label="Filter by platform"
          value={platformId ?? ""}
          onChange={(e) => {
            rememberPlatform(e.target.value);
            updateParams({ platform: e.target.value, group: "" });
          }}
          style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
        >
          <option value="">All platforms</option>
          {platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {groups.length > 0 && (
          <select
            aria-label="Filter by Facebook group"
            value={groupId ?? ""}
            onChange={(e) => updateParams({ group: e.target.value })}
            style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
          >
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.archived ? `${g.name} (archived)` : g.name}
              </option>
            ))}
          </select>
        )}
        {reviewTab && (
          <>
            <select
              aria-label="Filter by why the offers are due"
              value={reviewReason ?? ""}
              onChange={(e) => updateParams({ reviewReason: e.target.value })}
              style={{
                ...FILTER_CONTROL_STYLE,
                cursor: "pointer",
                ...(reviewReason ? { borderColor: "var(--color-accent)", color: "var(--color-accent)" } : {}),
              }}
            >
              <option value="">Due because: any</option>
              <option value="period">Due because: period ran out</option>
              <option value="strategy">Due because: strategy edited</option>
            </select>
            <select
              aria-label="Filter by the Colnect read"
              value={reviewRead ?? ""}
              onChange={(e) => updateParams({ reviewRead: e.target.value })}
              style={{
                ...FILTER_CONTROL_STYLE,
                cursor: "pointer",
                ...(reviewRead ? { borderColor: "var(--color-accent)", color: "var(--color-accent)" } : {}),
              }}
            >
              <option value="">Colnect read: any</option>
              <option value="stale">Colnect read: before due date</option>
              <option value="fresh">Colnect read: fresh</option>
            </select>
          </>
        )}
        {!listableTab && !reviewTab && (
          <FilterChip
            label="No price yet"
            active={noPrice}
            onClick={() => updateParams({ noPrice: noPrice ? "" : "1" })}
          />
        )}
        {linksApply && !listableTab && !reviewTab && (
          <>
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", marginLeft: "0.5rem" }}>
              {platformName ? `${platformName} links:` : "Links:"}
            </span>
            <FilterChip label="All" active={!links} onClick={() => updateParams({ links: "" })} />
            <FilterChip
              label="Linked"
              active={links === "linked"}
              onClick={() => updateParams({ links: links === "linked" ? "" : "linked" })}
            />
            <FilterChip
              label="Missing links"
              active={links === "missing"}
              onClick={() => updateParams({ links: links === "missing" ? "" : "missing" })}
            />
          </>
        )}
        {colnectApplies && (
          <select
            aria-label="Filter by Colnect price"
            value={colnect ?? ""}
            onChange={(e) => updateParams({ colnect: e.target.value })}
            style={{
              ...FILTER_CONTROL_STYLE,
              cursor: "pointer",
              marginLeft: "0.5rem",
              ...(colnect ? { borderColor: "var(--color-accent)", color: "var(--color-accent)" } : {}),
            }}
          >
            <option value="">Colnect price: any</option>
            {LISTING_COLNECT_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                Colnect price: {f.label.toLowerCase()}
              </option>
            ))}
          </select>
        )}
      </div>

      {bulkNotice && <p style={NOTICE}>{bulkNotice}</p>}
      {exportRefusals.length > 0 && (
        <div style={{ ...NOTICE, borderColor: "var(--color-warning)" }}>
          <ul style={{ margin: 0, paddingLeft: "1.125rem", display: "grid", gap: "0.25rem" }}>
            {exportRefusals.map((refusal) => (
              <li key={refusal.offerId}>
                <Link
                  href={`/c/${collectionSlug}/offers/${refusal.offerId}`}
                  style={{ color: "var(--color-accent)", textDecoration: "none" }}
                >
                  {refusal.label}
                </Link>
                {" — "}
                {refusal.reasons.join("; ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {actionError && !publishing && !confirmRegenerate && !confirmDelete && (
        <p style={{ ...NOTICE, borderColor: "var(--color-error)", background: "var(--color-error-soft)", color: "var(--color-error)" }}>
          {actionError}
        </p>
      )}

      <div
        style={{
          display: "flex",
          gap: 0,
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          overflow: "clip",
          flex: 1,
          minHeight: "24rem",
          background: "var(--color-bg-elevated)",
        }}
      >
        {/* The area tree and the year rail (#2814): a year counts the offers whose every copy is of it,
            under the other filters and the tab. */}
        <ListFilterSidebar
          areas={areas}
          filterAreaId={filterAreaId}
          onNavigateArea={(id) => updateParams({ areaId: id ?? "all" })}
          yearFacets={data?.pages[0]?.yearFacets}
          yearsLoading={isLoading}
          numberFacets={data?.pages[0]?.numberFacets}
          numbersLoading={isLoading}
          selectedYear={year || null}
          onSelectYear={(y) => updateParams({ year: y ?? "all" })}
        />

        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            borderLeft: "1px solid var(--color-border)",
          }}
        >
          {/* Mounted for the screen's life, so the selection bar's pin can tell when it is stuck. */}
          <div ref={selectionBarSentinelRef} style={{ height: 0 }} aria-hidden />
          {isLoading && <Empty>Loading the offers {tabNoun}…</Empty>}

          {isError && rows.length === 0 && (
            <LoadFailed onRetry={() => void refetch()} style={{ padding: "2rem", fontSize: "0.9375rem" }}>
              The offers could not be loaded.
            </LoadFailed>
          )}

          {!isLoading && !isError && rows.length === 0 && (
            <Empty>
              {hasFilters
                ? `No offer ${tabNoun} matches these filters.`
                : reviewTab
                  ? "No live Colnect offer is due for a price review. An offer comes here once its price is older than the Colnect platform's price review period (Settings → Platforms), or when the strategy that set it is edited."
                  : tab === "ready"
                  ? "No offer is ready. Price an offer on the Preparing tab and mark it ready."
                  : tab === "listable"
                    ? "No offer is ready for listing. An offer being prepared appears here once it is priced and nothing but its photos is missing."
                    : "No offers are being prepared. New offers start here, and leave once they are listed."}
            </Empty>
          )}

          {rows.length > 0 && (
            <>
              {/* The selection bar, drawn while there are rows: the select-all box lives in it.
                  Pinned while the rows scroll (#1979). */}
              <div
                style={{
                  ...selectionBarPinStyle,
                  display: "flex",
                  alignItems: "center",
                  gap: "0.625rem",
                  padding: "0.5rem 1.25rem 0.5rem 0",
                  background: selectedOffers.length ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
                }}
              >
                <Tooltip
                  content={
                    allLoadedSelected
                      ? "Deselect all"
                      : `Select the ${rows.length} offer${rows.length === 1 ? "" : "s"} loaded so far`
                  }
                  style={{ ...SELECT_STRIP, alignSelf: "stretch" }}
                >
                  <CheckCell bleed={{ top: "0.5rem", bottom: "0.5rem" }} style={{ flex: 1 }}>
                    <input
                      type="checkbox"
                      checked={allLoadedSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = selectedInView.length > 0 && !allLoadedSelected;
                      }}
                      onChange={() => {
                        setBulkSkips([]);
                        setSelection((prev) => toggleRowsInView(prev, rows));
                      }}
                      aria-label="Select all loaded offers"
                      style={{ cursor: "pointer" }}
                    />
                  </CheckCell>
                </Tooltip>
                {selectedOffers.length > 0 ? (
                  <>
                    <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)", whiteSpace: "nowrap" }}>
                      {hiddenSelectedCount > 0
                        ? `${selectedInView.length} of ${selectedOffers.length} ticked offers in view`
                        : `${selectedOffers.length} offer${selectedOffers.length === 1 ? "" : "s"} selected`}
                    </span>
                    {hiddenSelectedCount > 0 && (
                      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                        {hiddenSelectedCount === 1
                          ? "The other one is still ticked and comes back when the filter is released."
                          : `The other ${hiddenSelectedCount} are still ticked and come back when the filter is released.`}
                      </span>
                    )}
                    <Tooltip
                      content={
                        hiddenSelectedCount > 0
                          ? `Untick all ${selectedOffers.length}, including the ${hiddenSelectedCount} the filter is hiding`
                          : ""
                      }
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelection(new Map());
                          setBulkSkips([]);
                        }}
                        style={LINK_BTN}
                      >
                        Clear
                      </button>
                    </Tooltip>
                    {selectedInView.length > 0 && bulkBar(true)}
                  </>
                ) : (
                  <>
                    <Tooltip content="Type each price — Enter or Tab moves to the next. Tick offers to act on only those.">
                      <span
                        style={{
                          fontSize: "0.8125rem",
                          color: "var(--color-text-muted)",
                          cursor: "help",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        Nothing ticked — the buttons act on every offer the filters match
                      </span>
                    </Tooltip>
                    {bulkBar(false)}
                  </>
                )}
              </div>

              {bulkSkips.length > 0 && (
                <div
                  role="status"
                  style={{
                    padding: "0.5rem 1.25rem 0.5rem 2.5rem",
                    borderTop: "1px solid var(--color-border)",
                    background: "var(--color-bg-page)",
                    fontSize: "0.8125rem",
                    color: "var(--color-warning)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.25rem",
                  }}
                >
                  {bulkSkips.map((s, i) => (
                    <span key={`${s.offerNo}-${i}`}>
                      <strong style={{ fontWeight: 600 }}>{formatEntityNo(s.offerNo)}</strong> {s.message}
                    </span>
                  ))}
                </div>
              )}

              {/* A Colnect market run a failed read stopped (#3101): where, why, and the rest to resume. */}
              {marketReads.stopped && (
                <div
                  role="status"
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    flexWrap: "wrap",
                    gap: "0.25rem 0.75rem",
                    padding: "0.5rem 1.25rem 0.5rem 2.5rem",
                    borderTop: "1px solid var(--color-border)",
                    background: "var(--color-bg-page)",
                    fontSize: "0.8125rem",
                  }}
                >
                  <span style={{ color: "var(--color-warning)" }}>
                    Reading Colnect market stopped
                    {marketReads.stopped.offerNo !== null && (
                      <>
                        {" at "}
                        <strong style={{ fontWeight: 600 }}>{formatEntityNo(marketReads.stopped.offerNo)}</strong>
                      </>
                    )}
                    : {/[.!?]$/.test(marketReads.stopped.message.trim())
                      ? marketReads.stopped.message.trim()
                      : `${marketReads.stopped.message.trim()}.`}{" "}
                    {marketReads.stopped.unread}{" "}
                    {marketReads.stopped.unread === 1 ? "offer was" : "offers were"} not read.
                  </span>
                  <Tooltip content="Read them now, the one that failed first, a few seconds apart as before. Fix what the message names first.">
                    <button
                      type="button"
                      onClick={marketReads.resume}
                      disabled={!assistantPresent}
                      style={{ ...LINK_BTN, color: "var(--color-text-primary)" }}
                    >
                      Resume ({marketReads.stopped.unread})
                    </button>
                  </Tooltip>
                  <button type="button" onClick={marketReads.dismissStopped} style={LINK_BTN}>
                    Dismiss
                  </button>
                </div>
              )}

              {walk.shown && (
                <div
                  role="status"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    padding: "0.5rem 1.25rem 0.5rem 2.5rem",
                    borderTop: "1px solid var(--color-border)",
                    background: "var(--color-bg-page)",
                    fontSize: "0.8125rem",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  <Icon name="assistant" size="sm" />
                  <span style={{ color: walk.current && walk.search.state === "failed" ? "var(--color-error)" : "var(--color-text-primary)" }}>
                    {walk.current
                      ? `Linking ${formatEntityNo(walk.current.offerNo)} · ${walk.current.label}: ${walk.search.message ?? "Opening the search…"}`
                      : walk.busy
                        ? "Link all: reading the next offer's stamps…"
                        : "Link all finished"}
                  </span>
                  {walkProgress && (
                    <span style={{ color: "var(--color-text-primary)", fontWeight: 600, whiteSpace: "nowrap" }}>{walkProgress}</span>
                  )}
                  <span>{linkWalkSummary(walkCounts.waiting, walkCounts.linked, walkCounts.skipped, walkCounts)}</span>
                  <span style={{ flex: 1 }} />
                  {walk.busy && (
                    <Tooltip content="Keep this screen open (a background tab is fine) until the walk ends: each match is saved as it is made, and the screen hands over the next search. Leaving it stops the stamps still waiting.">
                      <span style={{ cursor: "help", textDecoration: "underline dotted" }}>Keep this screen open</span>
                    </Tooltip>
                  )}
                  {walk.current && (
                    <Tooltip content="Cannot link this one (Colnect has no such item, say)? Move on to the next stamp. The Colnect tab stays open; a match made there later is still saved.">
                      <button type="button" onClick={walk.skip} style={LINK_BTN}>
                        Skip to next stamp
                      </button>
                    </Tooltip>
                  )}
                  <button type="button" onClick={walk.stop} style={LINK_BTN}>
                    {walk.busy ? "Stop" : "Dismiss"}
                  </button>
                  {/* The walk's match handoff (#1380): the task in as text, the Assistant's answer back
                      as attributes. Drawn above the rows so it is the node the Assistant finds first. */}
                  <div ref={walkNodeRef} id={MATCH_ELEMENT_ID} hidden>
                    {walkPayload}
                  </div>
                </div>
              )}

              {queue.runs.length > 0 && (
                <div
                  role="status"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.75rem",
                    padding: "0.5rem 1.25rem 0.5rem 2.5rem",
                    borderTop: "1px solid var(--color-border)",
                    background: "var(--color-bg-page)",
                    fontSize: "0.8125rem",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  <Icon name="assistant" size="sm" />
                  <span style={{ color: "var(--color-text-primary)" }}>
                    {queue.running
                      ? `${formatEntityNo(queue.running.offerNo)}: ${queue.running.message ?? "Listing…"}`
                      : "Listing queue finished"}
                  </span>
                  <span>
                    {[
                      ...(queue.runs.some((r) => r.status === "queued")
                        ? [`${queue.runs.filter((r) => r.status === "queued").length} queued`]
                        : []),
                      ...(photosAheadLabel ? [photosAheadLabel] : []),
                      ...(listingRunSummary(queue.runs) ? [listingRunSummary(queue.runs)] : []),
                    ].join(" · ")}
                  </span>
                  <span style={{ flex: 1 }} />
                  {queue.awaitingSave && (
                    <Tooltip content="Move on to the next offer without this one. Its form stays open on the platform; if you save it later, it is still recorded.">
                      <button type="button" onClick={queue.skip} style={LINK_BTN}>
                        Skip
                      </button>
                    </Tooltip>
                  )}
                  {queue.runs.some((r) => r.status === "queued") && (
                    <Tooltip content="Drop the offers not started yet — they stay as they were. The one open finishes.">
                      <button type="button" onClick={queue.cancel} style={LINK_BTN}>
                        Cancel queue
                      </button>
                    </Tooltip>
                  )}
                  {!queue.busy && (
                    <button type="button" onClick={queue.clearFinished} style={LINK_BTN}>
                      Dismiss
                    </button>
                  )}
                </div>
              )}

              <PriceStripTrendColumn.Provider value={anyMarketTrend(rows)}>
                <PriceStripColnectColumn.Provider value={rows.some((row) => row.colnectMarket !== null)}>
                  {rows.map((offer) => (
                    <PrepareOfferRow
                      key={offer.id}
                      ref={(el) => {
                        if (el) inputs.current.set(offer.id, el);
                        else inputs.current.delete(offer.id);
                      }}
                      collectionId={collectionId}
                      collectionSlug={collectionSlug}
                      areas={areas}
                      offer={offer}
                      selected={selection.has(offer.id)}
                      onToggle={toggleSelected}
                      onStep={(step) => focusStep(offer.id, step)}
                      onSaved={(field, value) => void settlePreparePrice(collectionId, offer.id, field, value)}
                      onChanged={() => void invalidateAll(collectionId)}
                      market={{
                        status: marketReads.status(offer.id),
                        assistantPresent,
                        onRead: () => void marketReads.read([offer]),
                        onVerdict: (saleCode, verdict) => setMarketVerdict(offer.id, saleCode, verdict),
                      }}
                      showState={tab === "both" || tab === "listable"}
                      status={reviewTab ? <PriceReviewLine offer={offer} /> : undefined}
                      onLinkAll={() => walk.enqueueNow(offer)}
                      linkWalk={walkRows.get(offer.id)}
                      onFillCatalogue={() => void openFill(offer)}
                      onOpenItems={() => setItemsFor(offer)}
                      // Only a Ready row has actions of its own (#3077): none on the Preparing tab, and a
                      // narrow column where Ready rows can show, so the freed width goes to the row.
                      // The Price review tab's column is fixed too (#3099): a row with no listing link
                      // drew it narrower, and its price strip slid right.
                      actionsWidth={reviewTab ? "9.5rem" : "8.5rem"}
                      actions={
                        reviewTab ? (
                          <PriceReviewRowActions offer={offer} collectionSlug={collectionSlug} />
                        ) : tab === "preparing" ? undefined : (
                        <ListingRowActions
                          offer={offer}
                          collectionSlug={collectionSlug}
                          isPending={isPending}
                          onKit={() => setKitFor(offer)}
                          onPublish={() => {
                            setActionError(undefined);
                            setPublishing(offer);
                          }}
                          onSendBack={() => sendBack(offer)}
                        />
                        )
                      }
                      below={
                        <>
                          {walkRows.has(offer.id) && (
                            <div style={{ ...RUN_LINE, color: WALK_TONE[walkRows.get(offer.id)!.tone] }}>
                              {walkRows.get(offer.id)!.label}
                            </div>
                          )}
                          {handoff?.offerId === offer.id ? (
                            <div style={{ borderTop: "1px solid var(--color-border)" }}>
                              <AssistantOutcome handoff={handoff} onDismiss={dismissHandoff} />
                            </div>
                          ) : runByOffer.has(offer.id) ? (
                            <div
                              style={{
                                ...RUN_LINE,
                                color:
                                  runByOffer.get(offer.id)!.status === "failed"
                                    ? "var(--color-error)"
                                    : "var(--color-text-secondary)",
                              }}
                            >
                              {listingRunLabel(runByOffer.get(offer.id)!, photosAhead.photosOf(offer.id))}
                            </div>
                          ) : null}
                        </>
                      }
                    />
                  ))}
                </PriceStripColnectColumn.Provider>
              </PriceStripTrendColumn.Provider>
              <InfiniteScrollSentinel
                onLoadMore={fetchNextPage}
                hasMore={!!hasNextPage}
                isLoading={isFetchingNextPage}
              />
            </>
          )}
        </div>
      </div>
      {/* The one handoff node the Assistant answers market reads on (#2454, #2808). */}
      {marketReads.node}
      {/* The listing handoff (#407): machine-readable, never shown — one node for the page. */}
      {handoff?.payload && (
        <div ref={nodeRef} id={LISTING_ELEMENT_ID} hidden>
          {handoff.payload}
        </div>
      )}
      {itemsFor && (
        <PrepareItemsWindow
          collectionId={collectionId}
          areas={areas}
          offer={itemsFor}
          autoLinkAll={false}
          onClose={() => setItemsFor(null)}
        />
      )}
      {kitFor && (
        <ListingKitWindow
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          offerId={kitFor.id}
          title={`${formatEntityNo(kitFor.offerNo)} · Listing kit · ${kitFor.name ?? kitFor.label}`}
          onClose={() => setKitFor(null)}
        />
      )}
      {publishing && (
        <ActivateOfferDialog
          collectionId={collectionId}
          offerLabel={publishing.name ?? publishing.label}
          platformName={publishing.platformName}
          initialUrl={publishing.url}
          isPending={isPending}
          error={actionError}
          onClose={() => {
            if (!isPending) {
              setPublishing(null);
              setActionError(undefined);
            }
          }}
          onConfirm={publish}
        />
      )}
      {variantPrices.dialog}
      {fillFor && (
        <AuctionLotCatalogValuesDialog
          collectionId={collectionId}
          lines={fillFor.lines}
          areaNameById={areaNameById}
          primaryVendorByArea={primaryVendorByArea}
          vendorMapFor={vendorMapFor}
          onClose={() => setFillFor(null)}
          onSaved={() => void invalidateAll(collectionId)}
        />
      )}
      {applyingPricing && reviewTab && strategies.length > 0 && (
        <ReviewPricesDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          offers={pricingOffers ?? selectedInView}
          strategies={strategies}
          initialStrategyId={reviewStrategy?.id ?? null}
          marketReads={marketReads}
          assistantPresent={!!assistantPresent}
          onApplied={() => void invalidateAll(collectionId)}
          onClose={() => {
            setApplyingPricing(false);
            setPricingOffers(null);
          }}
        />
      )}
      {applyingPricing && !reviewTab && strategy && (
        <ApplyPricingDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          offers={pricingOffers ?? selectedInView}
          strategies={strategies}
          initialStrategyId={strategy.id}
          marketReads={marketReads}
          assistantPresent={!!assistantPresent}
          onApplied={() => void invalidateAll(collectionId)}
          onClose={() => {
            setApplyingPricing(false);
            setPricingOffers(null);
          }}
        />
      )}
      {allRun && (
        <ConfirmDialog
          {...listingBulkConfirm(allRun.action, allRun.offers.length, allRun.matched, allRun.scope)}
          variant="primary"
          onConfirm={runOnFiltered}
          onClose={() => setAllRun(null)}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${selectedInView.length} offer${selectedInView.length === 1 ? "" : "s"}`}
          message="This permanently removes these offers and their sets. The copies stay in your inventory. This cannot be undone. An offer with a sold set is skipped and named — withdraw it instead."
          actionLabel="Delete offers"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={actionError}
          onConfirm={deleteTicked}
          onClose={() => {
            if (!isPending) {
              setConfirmDelete(false);
              setActionError(undefined);
            }
          }}
        />
      )}
      {/* Regenerating replaces stored images that may already be live in a listing (#311), and a
          batch is minutes of rendering — asked for once, deliberately. */}
      {confirmRegenerate && (
        <ConfirmDialog
          title="Regenerate photos for the ticked offers?"
          message={
            <>
              Every one of the {selectedInView.length} ticked {selectedInView.length === 1 ? "offer" : "offers"} is
              queued for re-rendering. Their current images stay in place and keep being served until a run
              finishes, so anything already uploaded to a listing is unaffected. Offers with nothing to render
              are skipped.
            </>
          }
          actionLabel="Regenerate"
          pendingLabel="Queueing…"
          variant="primary"
          isPending={bulkPending === "regenerate"}
          error={actionError}
          onConfirm={() => regenerate()}
          onClose={() => {
            if (bulkPending !== "regenerate") {
              setConfirmRegenerate(false);
              setActionError(undefined);
            }
          }}
        />
      )}
      {walking && (
        <OffersCoverWalk
          collectionId={collectionId}
          offers={walking}
          onClose={() => setWalking(null)}
          onChanged={() => void invalidateAll(collectionId)}
        />
      )}
    </div>
  );
}

const TABS_STYLE: React.CSSProperties = {
  display: "inline-flex",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.5rem",
  overflow: "hidden",
  marginRight: "0.5rem",
};
const TAB_STYLE: React.CSSProperties = {
  padding: "0.3125rem 0.875rem",
  border: "none",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-secondary)",
  fontSize: "0.8125rem",
  fontWeight: 600,
  cursor: "pointer",
};
const TAB_ON: React.CSSProperties = { background: "var(--color-accent)", color: "#fff" };

const NOTICE: React.CSSProperties = {
  margin: 0,
  padding: "0.5rem 0.75rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-page)",
  color: "var(--color-text-secondary)",
  fontSize: "0.8125rem",
};

const ROW_LINK: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  fontSize: "0.75rem",
  fontWeight: 600,
  cursor: "pointer",
};

/**
 * A row's own actions (#2811): on a Ready row **Kit…**, **Publish…** and the ⋮ (Open offer, Back to
 * preparing), as Bulk listing's card had — for a platform listed by hand. A Preparing row has none:
 * *List on <platform>* and *Mark ready* are the bar's, over the ticked rows — one row is one tick
 * (the owner, 2026-12-12: nobody lists row by row, #3077). The column is drawn on every row all the
 * same, so the price strips stay aligned on the Both tab.
 */
function ListingRowActions({
  offer,
  collectionSlug,
  isPending,
  onKit,
  onPublish,
  onSendBack,
}: {
  offer: PrepareOffer;
  collectionSlug: string;
  isPending: boolean;
  onKit: () => void;
  onPublish: () => void;
  onSendBack: () => void;
}) {
  if (offer.state !== "ready") return null;
  const menu: RowAction[] = [
    { key: "open", label: "Open offer", icon: "open", href: `/c/${collectionSlug}/offers/${offer.id}` },
    { key: "preparing", label: "Back to preparing", icon: "revert", disabled: isPending, onSelect: onSendBack },
  ];
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      <Tooltip content="The posting kit — title, price, description, private note and photos, each to copy">
        <button type="button" onClick={onKit} style={ROW_LINK}>
          Kit…
        </button>
      </Tooltip>
      <Tooltip content="Mark this offer live and record its listing URL" align="end">
        <button type="button" onClick={onPublish} disabled={isPending} style={ROW_LINK}>
          Publish…
        </button>
      </Tooltip>
      <RowActionsMenu actions={menu} ariaLabel="Offer actions" />
    </div>
  );
}

/** Save a file the server built, under the name it gives. */
function saveBlob(blob: Blob, disposition: string | null, fallbackName: string) {
  const fileName = /filename="([^"]+)"/.exec(disposition ?? "")?.[1] ?? fallbackName;
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>{children}</div>
  );
}
