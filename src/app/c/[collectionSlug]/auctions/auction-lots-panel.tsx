"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { ListPresetsControl, useDetachListPreset } from "@/app/c/[collectionSlug]/shared/list-presets-control";
import { AUCTION_LOTS_VIEW } from "@/app/c/[collectionSlug]/shared/list-view-specs";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ConfirmDialog } from "@/app/dialog-shell";
import type { CollectionAreaData } from "@/lib/areas";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import {
  LIST_BANNER_STYLE,
  STICKY_TOOLBAR_STYLE,
} from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useMeasuredHeight, usePinnedSelectionBar } from "@/app/c/[collectionSlug]/shared/sticky-header";
import { usePersistedFlag } from "@/app/c/[collectionSlug]/shared/use-persisted-flag";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import {
  ListSearchBox,
  useDebouncedSearch,
} from "@/app/c/[collectionSlug]/shared/list-search-box";
import { usePersistedSearchFields } from "@/app/c/[collectionSlug]/shared/use-persisted-search-fields";
import { SearchFieldsControl } from "@/app/c/[collectionSlug]/shared/search-fields-control";
import {
  AUCTION_LOT_SEARCH_FIELDS,
  AUCTION_LOT_SEARCH_FIELD_KEYS,
} from "@/lib/auction-lot-search-fields";
import {
  AUCTION_LOT_OUTCOMES,
  AUCTION_LOT_OUTCOME_LABEL,
  isAuctionLotOutcome,
  NOT_PURCHASED_LABEL,
  type AuctionLotOutcome,
} from "@/lib/auction-rules";
import { SingleSelectFilter } from "@/app/c/[collectionSlug]/shared/single-select-filter";
import {
  FILTER_MENU_HEADING_STYLE,
  FilterFooterToggle,
} from "@/app/c/[collectionSlug]/shared/filter-popover";
import { lotNarrowings, type LotNarrowing } from "./lot-params";
import {
  CLOSING_ANY_LABEL,
  CLOSING_WINDOWS,
  OUTCOME_ANY_LABEL,
  describeLotClosingFilter,
  describeLotOutcomeFilter,
  withCount,
} from "./lot-filter-labels";
import {
  useAuctionLotCounts,
  useAuctionLotExposure,
  useAuctionLotsInfinite,
  useAuctionParties,
  useInvalidateAuctions,
  type AuctionClosingWindow,
  type LotSignal,
  type AuctionLotFilters,
  type AuctionLotView,
} from "./use-auctions-query";
import { AuctionExposureBar } from "./auction-exposure-bar";
import { AuctionLotRow } from "./auction-lot-row";
import { AuctionLotFormDialog } from "./auction-lot-form-dialog";
import { useToast } from "@/app/toast-provider";
import { AuctionLotLinesDialog } from "./auction-lot-lines-dialog";
import { SIGNALS } from "./auction-controls";
import { FilterChip, FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { TagFilterControl } from "@/app/c/[collectionSlug]/shared/tag-filter-control";
import { useCollectionTags } from "@/app/c/[collectionSlug]/shared/use-tags";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import {
  DEFAULT_TAG_FILTER_MODE,
  isTagFilterMode,
  tagFilterTriggerLabel,
  TAG_FILTER_PARAM,
  TAG_MODE_PARAM,
  type TagFilterMode,
} from "@/lib/tag-filter";
import { rowsInView, selectionInView } from "@/lib/rows-in-view";
import { keptAfterBulkRun, toggleRowsInView } from "@/lib/offer-selection";
import { AuctionLotTagsDialog } from "./auction-lot-tags-dialog";
import { SaleFinishQuestion } from "./sale-finish-question";
import type { AuctionSaleFinishAsk } from "@/lib/auctions";
import { Icon } from "@/app/icons";
import { API_REVIEW_LABEL } from "@/lib/auction-review";

/**
 * The two fixed widths the toolbar's dropdowns are given (#868): a trigger sized to its own label
 * changes width on a pick, and everything to its right moves. Each holds its longest possible
 * reading — `Outcome: any + closed` and `Closing: This week` — with room to spare, so the label is
 * never the half that gets ellipsised away.
 */
const FILTER_WIDTH = { outcome: "12rem", closing: "10.5rem", tags: "10rem" } as const;

/** What a `Tooltip` around a fixed-width bar control needs to keep that width: it renders an
 *  `inline-flex` span, and **that span** is the row's flex child rather than the control inside it,
 *  so without this the width holds only until the row runs out of room. */
const NO_SHRINK: React.CSSProperties = { flexShrink: 0 };

type DialogState =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; lot: AuctionLotView }
  | { kind: "lines"; lot: AuctionLotView }
  | { kind: "delete"; lot: AuctionLotView }
  | { kind: "tags"; lots: AuctionLotView[] }
  // Closing a sale's last open lot asks whether to finish the sale too (#1954).
  | { kind: "finish"; ask: AuctionSaleFinishAsk };

/** The selection bar's quiet buttons — the Offers list's `LINK_BTN`. */
const LINK_BTN: React.CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: "0.8125rem",
  color: "var(--color-accent)",
  fontWeight: 600,
};

/**
 * The clock every row on the list ages against (closing times, staleness). One instant shared by
 * the whole list, refreshed each minute — per-row `new Date()` calls would disagree with each other
 * and re-render nothing when the minute turns.
 */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

interface AuctionLotsPanelProps {
  collectionId: string;
  collectionSlug: string;
  /** Needed by the composition editor (#353): the stamp picker browses by area, and catalog
   * numbers are prefix-formatted from each area's own vendor map (#357). */
  areas: CollectionAreaData[];
}

/**
 * The flat list of lots across every sale — the primary auction screen (ADR-0021 §9).
 *
 * The sale is a **column, not a level**: "everything I have running on Allegro" is a filter here
 * rather than a walk through per-seller parcels, because scanning closing times and refreshing bids
 * is the daily job while the settlement bucket only matters twice. Grouping by sale is available
 * and off by default, which is the same relationship the bulk listing workspace (#322) has with its
 * groups.
 */
export function AuctionLotsPanel({
  collectionId,
  collectionSlug,
  areas,
}: AuctionLotsPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const now = useMinuteClock();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [isPending, startTransition] = useTransition();
  const [actionError, setActionError] = useState<string | undefined>();
  const { invalidateAll } = useInvalidateAuctions();
  const { data: parties } = useAuctionParties(collectionId);
  // Asked here rather than by the row: a closed lot leaves this list, and its row with it (#1954).
  const recordedOutcome = (askToFinish?: AuctionSaleFinishAsk | null) => {
    invalidateAll(collectionId);
    if (askToFinish) setDialog({ kind: "finish", ask: askToFinish });
  };

  // Remembered filter selections, per collection, with the URL winning whenever it carries one —
  // the offers list's rule (#325), so a shared link still means exactly what it says.
  //
  // **Every filter on this list is remembered** — the user's decision of 2026-09-10 (#1018). Four
  // of them were deliberately URL-only until then, and the arguments for that are kept below,
  // marked superseded, rather than deleted: they were weighed and overridden, not overlooked.
  const [storedOutcome, rememberOutcome] = usePersistedCollectionValue("auction-outcome", collectionId);
  const [storedSeller, rememberSeller] = usePersistedCollectionValue("auction-seller", collectionId);
  const [storedPlatform, rememberPlatform] = usePersistedCollectionValue(
    "auction-platform",
    collectionId
  );
  const [storedSearch, rememberSearch] = usePersistedCollectionValue("auction-search", collectionId);
  const [storedClosing, rememberClosing] = usePersistedCollectionValue(
    "auction-closing",
    collectionId
  );
  const [storedSignal, rememberSignal] = usePersistedCollectionValue("auction-signal", collectionId);
  const [storedUndescribed, rememberUndescribed] = usePersistedCollectionValue(
    "auction-undescribed",
    collectionId
  );
  const [storedDuplicate, rememberDuplicate] = usePersistedCollectionValue(
    "auction-duplicate",
    collectionId
  );
  const [storedToReview, rememberToReview] = usePersistedCollectionValue(
    "auction-to-review",
    collectionId
  );
  const [storedTagIds, rememberTagIds] = usePersistedCollectionValue("auction-tags", collectionId);
  const [storedTagMode, rememberTagMode] = usePersistedCollectionValue(
    "auction-tag-mode",
    collectionId
  );
  const [storedConditionToSettle, rememberConditionToSettle] = usePersistedCollectionValue(
    "auction-condition-to-settle",
    collectionId
  );
  const [storedNotPurchased, rememberNotPurchased] = usePersistedCollectionValue(
    "auction-not-purchased",
    collectionId
  );

  const outcomeRaw = searchParams.has("outcome")
    ? (searchParams.get("outcome") ?? "")
    : (storedOutcome ?? "");
  const outcome = isAuctionLotOutcome(outcomeRaw) ? outcomeRaw : undefined;

  // Only a *stored* party is checked against the loaded lists: one whose sales have since gone
  // would silently narrow the list to nothing, and unlike a link nobody typed it this time.
  const sellerFromUrl = searchParams.has("seller") ? (searchParams.get("seller") ?? "") : null;
  const sellerId =
    (sellerFromUrl ??
      (storedSeller && parties?.sellers.some((s) => s.id === storedSeller) ? storedSeller : "")) ||
    undefined;
  const platformFromUrl = searchParams.has("platform") ? (searchParams.get("platform") ?? "") : null;
  const platformId =
    (platformFromUrl ??
      (storedPlatform && parties?.platforms.some((p) => p.id === storedPlatform)
        ? storedPlatform
        : "")) ||
    undefined;

  // Closing-time window.
  //
  // **Superseded 2026-09-10 (#1018) — the reasoning is kept, not deleted.** This filter used to be
  // URL-only, on the argument that *"'ended' is a job you go and do, and coming back tomorrow to a
  // list silently narrowed to old lots would hide everything that is actually running."* That
  // hazard is real and does not go away; what changed is that the user weighed it against using
  // this screen every day and decided the list should come back as he left it. The narrowing is
  // answered by being **said out loud** instead — the band under the toolbar names every filter in
  // force and clears them in one press — rather than by refusing to remember it. **Do not "fix"
  // this back on the strength of the argument above: it has already been made and rejected.**
  const closingRaw = searchParams.has("closing")
    ? (searchParams.get("closing") ?? "")
    : (storedClosing ?? "");
  const closing = CLOSING_WINDOWS.some((w) => w.value === closingRaw)
    ? (closingRaw as AuctionClosingWindow)
    : undefined;

  // Derived-state filter. **Superseded 2026-09-10 (#1018)**, same as the window above: it was
  // URL-only because *"these are questions asked of today's list ('what can I still bid on?'), not
  // a view to come back to."*
  const signalRaw = searchParams.has("signal")
    ? (searchParams.get("signal") ?? "")
    : (storedSignal ?? "");
  const signal = SIGNALS.some((s) => s.value === signalRaw) ? (signalRaw as LotSignal) : undefined;

  // "What still needs describing?" (#442). **Superseded 2026-09-10 (#1018)**: it was URL-only
  // because *"it is a batch of work to sit down to, not the shape the list should keep having
  // tomorrow."*
  const undescribed =
    (searchParams.has("undescribed") ? searchParams.get("undescribed") : storedUndescribed) === "1" ||
    undefined;

  // "Am I about to buy the same stamp twice?" (#369). **Superseded 2026-09-10 (#1018)**: it was
  // URL-only for the same reason as the three above, and it is still the door the notification
  // centre's duplicate group opens — which is why the URL keeps winning over what is stored.
  const duplicate =
    (searchParams.has("duplicate") ? searchParams.get("duplicate") : storedDuplicate) === "1" ||
    undefined;

  // "Which lots still have a condition to settle?" (#1623) — remembered like every filter here
  // (#1018), the URL winning where it names one.
  const conditionToSettle =
    (searchParams.has("conditionToSettle")
      ? searchParams.get("conditionToSettle")
      : storedConditionToSettle) === "1" || undefined;
  // "What did the assistant write that I have not looked at?" (#1626). Remembered like every other
  // filter here (#1018), with the URL winning.
  const toReview =
    (searchParams.has("toReview") ? searchParams.get("toReview") : storedToReview) === "1" ||
    undefined;
  // "What have I won and not yet paid for and turned into a purchase?" (#1812) — the door the
  // dashboard's *Won, not yet purchased* group opens. Remembered like every other filter (#1018),
  // with the URL winning.
  const notPurchased =
    (searchParams.has("notPurchased") ? searchParams.get("notPurchased") : storedNotPurchased) ===
      "1" || undefined;

  // "Which lot was that?" (#484) — remembered like the outcome and the two parties, and overridden
  // by the URL whenever it carries one, so a link to a searched list still means what it says.
  const search = (searchParams.has("search") ? searchParams.get("search") : storedSearch) || "";
  // The fields that box matches (#2244, the Copies list's control from #2238), ticked beside it and
  // remembered per collection — apart from the filters, so *Clear filters* leaves it alone, and
  // outside the URL. Sent only with a search, so an empty box asks the request it always did.
  const searchFields = usePersistedSearchFields(
    "auction-search-fields",
    collectionId,
    AUCTION_LOT_SEARCH_FIELD_KEYS
  );
  const narrowedSearchFields = search ? searchFields.narrowed : undefined;

  // The collector's own labels (#1625) — remembered like every other filter here, the URL winning
  // when it carries them, in `tag-filter.ts`' own param names. The ids and the mode are one filter,
  // so the mode is read from wherever the ids came from: a link naming tags and no mode means *any*,
  // not whatever mode was last remembered.
  const tagsFromUrl = searchParams.has(TAG_FILTER_PARAM);
  const tagIdsRaw = (tagsFromUrl ? searchParams.get(TAG_FILTER_PARAM) : storedTagIds) ?? "";
  const tagIdsKey = tagIdsRaw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .join(",");
  const tagIds = useMemo(() => (tagIdsKey ? tagIdsKey.split(",") : []), [tagIdsKey]);
  const tagModeRaw = tagsFromUrl ? searchParams.get(TAG_MODE_PARAM) : storedTagMode;
  const tagMode: TagFilterMode = isTagFilterMode(tagModeRaw) ? tagModeRaw : DEFAULT_TAG_FILTER_MODE;
  const { data: tagDictionary } = useCollectionTags(collectionId);

  const [groupBySale, setGroupBySale] = usePersistedFlag(
    `stamporama:auctions:groupBySale:${collectionId}`
  );

  // Lots that are done — won, lost, observed, cancelled — are out of the list unless asked for
  // (#504), the rule the offers list hides its sold and withdrawn listings by (#245). A watchlist is
  // what is still to be decided; everything else is filed, and it accumulates for ever. Remembered
  // per collection — as every filter on this list now is (#1018); it used to be the one contrasted
  // against the URL-only closing window, and that contrast has gone.
  //
  // It is the one switch that **widens** rather than narrows, which is why the band below never
  // announces it and why `lotNarrowings` returns nothing for it. *Clear filters* does turn it off,
  // on the Copies list's rule (#733): a reset puts the screen back to its default.
  //
  // A link may name it — `?includeClosed=1`, the parameter the request carries — and the address then
  // wins over the remembered switch, like every filter here: a contact page's *Lots tracked* (#1709)
  // counts closed lots too, and the list it opens has to hold them. Flipping the switch drops the
  // parameter, so what is flipped is what is shown.
  const [storedIncludeClosed, rememberIncludeClosed] = usePersistedFlag(
    `stamporama:auctions:includeClosed:${collectionId}`
  );
  const includeClosed = searchParams.has("includeClosed")
    ? searchParams.get("includeClosed") === "1"
    : storedIncludeClosed;

  const filters: AuctionLotFilters = useMemo(
    () => ({
      outcome,
      includeClosed: includeClosed || undefined,
      closing,
      signal,
      undescribed,
      conditionToSettle,
      duplicate,
      toReview,
      notPurchased,
      search: search || undefined,
      searchFields: narrowedSearchFields,
      sellerId,
      platformId,
      tagIds: tagIds.length > 0 ? tagIds : undefined,
      tagMode: tagIds.length > 0 ? tagMode : undefined,
    }),
    [
      outcome,
      includeClosed,
      closing,
      signal,
      undescribed,
      conditionToSettle,
      duplicate,
      toReview,
      notPurchased,
      search,
      narrowedSearchFields,
      sellerId,
      platformId,
      tagIds,
      tagMode,
    ]
  );

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/auctions${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams]
  );

  const setIncludeClosed = useCallback(
    (next: boolean) => {
      rememberIncludeClosed(next);
      if (searchParams.has("includeClosed")) updateParams({ includeClosed: "" });
    },
    [rememberIncludeClosed, searchParams, updateParams]
  );

  const [localSearch, setLocalSearch] = useDebouncedSearch(search, (value) => {
    rememberSearch(value);
    updateParams({ search: value });
  });

  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, isLoading, isError, refetch } =
    useAuctionLotsInfinite(collectionId, filters);
  const { data: counts } = useAuctionLotCounts(collectionId, filters);
  const { data: exposure } = useAuctionLotExposure(collectionId, filters);
  const rows = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data]);

  /* ── Ticked lots (#1625) ──────────────────────────────────────────────────────────────────────
   * The Offers list's selection, on lots, and under its rules (`ui-patterns.md`, #1020/#1031): a
   * filter never unticks anything, and the bar counts and acts on the ticked lots **in view** — the
   * rows the current filters loaded — while the ticks a filter is hiding stay ticked and come back
   * when it is released. The one action is tagging, so the selection exists for that.
   */
  const [selection, setSelection] = useState<Map<string, AuctionLotView>>(() => new Map());
  const selectedCount = selection.size;
  /** The ticked lots in view, read off the loaded rows rather than off the selection, so a lot
   * re-tagged a moment ago is handed on with the tags it carries now. */
  const lotsInView = useMemo(() => rowsInView([rows.map((r) => r.id)]), [rows]);
  const selectedInView = useMemo(
    () =>
      selectionInView([...selection.values()], lotsInView).map(
        (picked) => rows.find((r) => r.id === picked.id) ?? picked
      ),
    [selection, lotsInView, rows]
  );
  const hiddenSelectedCount = selectedCount - selectedInView.length;
  const toggleSelected = useCallback((lot: AuctionLotView) => {
    setSelection((prev) => {
      const next = new Map(prev);
      if (next.has(lot.id)) next.delete(lot.id);
      else next.set(lot.id, lot);
      return next;
    });
  }, []);
  /** Clearing is the collector's own act and clears everything, the ticks a filter hides included. */
  const clearSelection = useCallback(() => setSelection(new Map()), []);
  const allLoadedSelected = rows.length > 0 && rows.every((r) => selection.has(r.id));
  const toggleAllLoaded = useCallback(() => setSelection((prev) => toggleRowsInView(prev, rows)), [rows]);

  // Grouping is a presentation of the rows already loaded, exactly as the listing workspace groups
  // its batch (#322) — the server order is preserved within each group, so the reading order inside
  // a sale is the same one the ungrouped list gives.
  const groups = useMemo(() => {
    if (!groupBySale) return null;
    const bySale = new Map<string, { name: string; lots: AuctionLotView[] }>();
    for (const lot of rows) {
      const group = bySale.get(lot.saleId) ?? { name: lot.saleName, lots: [] };
      group.lots.push(lot);
      bySale.set(lot.saleId, group);
    }
    return [...bySale.entries()].map(([saleId, group]) => ({ saleId, ...group }));
  }, [rows, groupBySale]);

  function closeDialog() {
    if (!isPending) {
      setDialog({ kind: "none" });
      setActionError(undefined);
    }
  }

  function handleSuccess() {
    setDialog({ kind: "none" });
    setActionError(undefined);
    invalidateAll(collectionId);
  }

  // Confirmation toasts (#541). A lot has no page of its own — the row *is* the lot — so none of
  // these carries a link. What they add is the confirmation for a dialog that closed over a list
  // grouped by sale and filtered by outcome, where a saved lot may be nowhere in view.
  const { toast } = useToast();

  /** How a lot is named in a one-line message: its number on the platform where it has one, its
   * title otherwise, and "Lot" when it has neither — a lot being assembled routinely has neither. */
  function lotLabel(lot: { lotNo: string | null; title: string | null }): string {
    return lot.lotNo ? `Lot ${lot.lotNo}` : (lot.title ?? "Lot");
  }

  /** Every inline edit takes the same path: run it, refresh the list (and the sale totals two
   * screens away), surface a refusal in the toolbar rather than silently reverting. */
  function runLotAction(action: () => Promise<{ status: "success" } | { status: "error"; message: string }>) {
    setActionError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result.status === "success") invalidateAll(collectionId);
      else setActionError(result.message);
    });
  }

  // What is narrowing the list right now, decided by the pure rule in `lot-params.ts` so that a
  // filter added later cannot slip past the band without somebody having said whether it narrows.
  const narrowings = useMemo(() => lotNarrowings(filters), [filters]);
  const hasActiveFilters = narrowings.length > 0;

  /** How the band names one filter — in the words of the control that set it, so the collector can
   * find the thing to switch off. The seller and platform selects name a contact, so those two are
   * looked up in the parties already loaded and fall back to the bare word. */
  function narrowingLabel({ key, value }: LotNarrowing): string {
    switch (key) {
      case "outcome":
        return AUCTION_LOT_OUTCOME_LABEL[value as AuctionLotOutcome] ?? value;
      case "closing":
        // `bandLabel`, not `label`: in the dropdown the option sits under a trigger already saying
        // *Closing*, while here it is one name in a run of filters with nothing to say which
        // dimension it came from — so *Closing today* rather than a bare *Today* (#1070).
        return CLOSING_WINDOWS.find((w) => w.value === value)?.bandLabel ?? value;
      case "signal":
        return SIGNALS.find((s) => s.value === value)?.label ?? value;
      case "undescribed":
        return "Not described";
      case "conditionToSettle":
        return "Condition to settle";
      case "duplicate":
        return "Duplicate";
      case "toReview":
        return API_REVIEW_LABEL;
      case "notPurchased":
        return NOT_PURCHASED_LABEL;
      case "search":
        return `Search “${value}”`;
      case "sellerId":
        return parties?.sellers.find((s) => s.id === value)?.name ?? "Seller";
      case "platformId":
        return parties?.platforms.find((p) => p.id === value)?.name ?? "Platform";
      case "tagIds": {
        // The filter control's own trigger wording, mode included — the band names the filter in the
        // words of the control that set it.
        const ids = new Set(value.split(","));
        const names = (tagDictionary ?? []).filter((t) => ids.has(t.id)).map((t) => t.name);
        return names.length > 0 ? tagFilterTriggerLabel(names, tagMode) : "Tags";
      }
      default:
        return value;
    }
  }

  /**
   * Back to the whole watchlist in one press (#1018) — the Copies list's *Reset filters* (#733),
   * and the same three obligations.
   *
   * **Every remembered value is cleared in the same breath as the URL**, which is #693's trap and
   * is not optional here: this screen reads `searchParams.has(key) ? url : stored`, so a parameter
   * deleted from the address without its stored twin being cleared falls straight back to the
   * remembered value and re-applies the filter that was just switched off. Now that all ten are
   * remembered, that is true of every one of them rather than of four.
   *
   * `includeClosed` goes back to its default even though it **widens** the list: a reset restores
   * the screen, and the Copies list resets its two *Include* switches for the same reason.
   * `groupBySale` is left alone — a grouping is how the rows are read, not what the list holds,
   * which is the line the Copies list draws around its own grouping.
   *
   * The applied filter preset goes with them (#2534), whatever it held.
   */
  const detachPreset = useDetachListPreset(collectionId, AUCTION_LOTS_VIEW.list);
  const resetFilters = useCallback(() => {
    detachPreset();
    rememberOutcome("");
    rememberSeller("");
    rememberPlatform("");
    rememberSearch("");
    rememberClosing("");
    rememberSignal("");
    rememberUndescribed("");
    rememberConditionToSettle("");
    rememberDuplicate("");
    rememberTagIds("");
    rememberTagMode("");
    rememberToReview("");
    rememberNotPurchased("");
    rememberIncludeClosed(false);
    // The box holds its own debounced copy, so the input has to be told as well or it goes on
    // showing a phrase that is no longer narrowing anything.
    setLocalSearch("");
    updateParams({
      outcome: "",
      seller: "",
      platform: "",
      search: "",
      closing: "",
      signal: "",
      undescribed: "",
      conditionToSettle: "",
      duplicate: "",
      [TAG_FILTER_PARAM]: "",
      [TAG_MODE_PARAM]: "",
      toReview: "",
      notPurchased: "",
      includeClosed: "",
    });
  }, [
    rememberOutcome,
    rememberSeller,
    rememberPlatform,
    rememberSearch,
    rememberClosing,
    rememberSignal,
    rememberUndescribed,
    rememberConditionToSettle,
    rememberDuplicate,
    rememberTagIds,
    rememberTagMode,
    rememberToReview,
    rememberNotPurchased,
    rememberIncludeClosed,
    setLocalSearch,
    updateParams,
    detachPreset,
  ]);

  /** The ticked lots in view that actually carry the marker, read off the rows as they are now
   * rather than as they were when ticked — a lot confirmed from its own menu since is not one. */
  const toConfirm = useMemo(
    () => rows.filter((r) => selection.has(r.id) && r.apiReview !== null),
    [rows, selection]
  );
  /** *Confirm* the ticked lots in view (#1626). What the run covered is unticked; a tick the filter
   * was hiding stays, never having been in the batch. */
  function confirmTicked() {
    const covered = selectedInView.map((lot) => lot.id);
    const batch = toConfirm.map((lot) => lot.id);
    setActionError(undefined);
    startTransition(async () => {
      const { confirmAuctionLotReviewsAction } = await import("@/app/actions/auctions");
      const result = await confirmAuctionLotReviewsAction(collectionId, batch);
      if (result.status === "success") {
        setSelection((prev) => keptAfterBulkRun(prev, covered, []));
        invalidateAll(collectionId);
        toast({
          message:
            result.confirmed === 1 ? "1 lot confirmed" : `${result.confirmed} lots confirmed`,
        });
      } else setActionError(result.message);
    });
  }

  // The selection bar pins right under the pinned toolbar (#1979), as on the Offers list.
  const [toolbarRef, toolbarHeight] = useMeasuredHeight<HTMLDivElement>();
  const { sentinelRef: selectionBarSentinelRef, style: selectionBarPinStyle } = usePinnedSelectionBar(toolbarHeight);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: "1rem" }}>
      {/* What the filtered watchlist can cost (#523) — above the toolbar rather than inside it,
          because it is a reading of the list rather than a control over it, and the toolbar is what
          stays pinned while the rows scroll (#358). */}
      <AuctionExposureBar exposure={exposure} />

      {/* Toolbar — pinned while the rows scroll under it (#358), carrying the page background so
          rows never show through it. */}
      <div
        ref={toolbarRef}
        style={{
          ...STICKY_TOOLBAR_STYLE,
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          gap: "0.5rem",
          padding: "0.5rem 0",
          background: "var(--color-bg-page)",
        }}
      >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        {/* The filter half **grows into the row** (#558). Without `flex: 1 1 auto` it sat at its
            content width while the actions beside it took every spare pixel as an auto margin — so
            the filters wrapped onto a second line with a visible gap of unused space to their
            right, which reads as a toolbar breaking for no reason. Growing hands that space to the
            controls that can use it, and `minWidth: 0` lets the half shrink below its content when
            the row really is full, which is when wrapping is the honest answer. */}
        <div style={{ display: "flex", flex: "1 1 auto", minWidth: 0, gap: "0.375rem", alignItems: "center", flexWrap: "wrap" }}>
          {/* Find one lot among the whole watchlist by what is known about it (#484): what it is
              called, what was noted about it, the house's number for it or ours, or the sale it is
              in. Server-side — the list is paginated, so it cannot be a client facet. */}
          <ListSearchBox
            value={localSearch}
            onChange={setLocalSearch}
            placeholder="Search lot, notes, sale, seller…"
            label="Search lots"
            /* The fields that box matches (#2244); `#12` stays the lot's own number whatever is
               ticked. */
            searchFields={
              <SearchFieldsControl
                fields={AUCTION_LOT_SEARCH_FIELDS}
                ticked={searchFields.ticked}
                onChange={searchFields.setTicked}
              />
            }
          />
          <ListPresetsControl collectionId={collectionId} spec={AUCTION_LOTS_VIEW} />
          <span
            style={{
              width: "1px",
              height: "1.25rem",
              background: "var(--color-border)",
              margin: "0 0.25rem",
            }}
          />
          {/* What to do about a lot, before what became of it: on a live watchlist the derived
              states are the working set, while the recorded outcomes are how it is filed.

              **No `toggle` here, deliberately** (#1075): these five write one `signal` param and
              at most one is ever lit, so they are a one-of choice and `aria-pressed` on each would
              describe them as five independent switches. The two booleans further along the bar do
              take it. That split is the whole of this issue, and a bulk swap is how it gets got
              wrong. */}
          {SIGNALS.map(({ value, label, hint }) => {
            const active = signal === value;
            return (
              <Tooltip key={value} content={hint}>
                <FilterChip
                  label={label}
                  count={counts ? counts.signals[value] : undefined}
                  active={active}
                  onClick={() => {
                    const next = active ? "" : value;
                    rememberSignal(next);
                    updateParams({ signal: next });
                  }}
                />
              </Tooltip>
            );
          })}
          <span
            style={{
              width: "1px",
              height: "1.25rem",
              background: "var(--color-border)",
              margin: "0 0.25rem",
            }}
          />
          {/* **Two single-select groups, two dropdowns** (#1070, the shape the user ratified on
              #1019). Five outcome chips plus *Show closed*, and three closing chips, of which at
              most one was ever lit: a group of N chips picking one value *is* a dropdown, and this
              one was already written that way in the code — in the dividers and in the single-select
              semantics — before anybody drew it that way.

              **Folding these two increases discoverability rather than reducing it**, which is the
              opposite of the usual trade and is why this is not tidying. #1019 exists because the
              user missed the *Ended* chip while asking for the filter it already provides; in a
              four-option control labelled *Closing* it cannot be missed. The signals above stayed
              chips for the mirror-image reason — their counts are the reason to look at the screen
              at all, and a count behind a click is a count nobody reads.

              Counts ride on the options, spelled exactly as `All sellers (3)` beside them (#1029),
              and each *any* row is a facet row like every other control here: its own dimension
              dropped, the rest kept. Neither can be summed from the options under it, which is why
              the endpoint counts both — see `allOutcomes` / `allClosing` in `auctions.ts`. */}
          <Tooltip
            style={NO_SHRINK}
            content="How the bidding went, worked out from the figures rather than recorded. Lots that are done are out of the list unless you ask for them."
          >
            <SingleSelectFilter
              ariaLabel="Filter by outcome"
              width={FILTER_WIDTH.outcome}
              value={outcome ?? ""}
              onChange={(next) => {
                rememberOutcome(next);
                updateParams({ outcome: next });
              }}
              triggerLabel={describeLotOutcomeFilter(outcome, includeClosed)}
              /* `includeClosed` **widens** the list, so the band under the toolbar never names it
                 (#1018) — which is exactly why the control has to. It was a chip that lit; folded
                 in here, the accent and the trigger's own `+ closed` are what is left to say it is
                 doing something at rest. */
              active={outcome !== undefined || includeClosed}
              options={[
                { id: "", label: withCount(OUTCOME_ANY_LABEL, counts?.allOutcomes) },
                ...AUCTION_LOT_OUTCOMES.map((value) => ({
                  id: value,
                  label: withCount(
                    AUCTION_LOT_OUTCOME_LABEL[value],
                    counts ? (counts.outcomes[value] ?? 0) : undefined
                  ),
                })),
              ]}
              footer={
                <>
                  {/* The escape hatch for the hide-by-default rule (#504), now **inside** the
                      control it relaxes rather than beside it. It exists solely to let this
                      single-select hold both halves at once — searching for a lot you cannot
                      remember the fate of, above all — and out on the bar there was nothing saying
                      which group it belonged to. `ui-patterns.md` draws that line: a control that
                      *qualifies* a choice goes inside the control it qualifies (#846/#868).

                      Disabled rather than hidden while an outcome is picked, under a heading naming
                      when it applies — the Copies list's splits, and the same reasoning: picking an
                      outcome is already a request for closed lots, so the switch has no say, and
                      until now it was silently ignored with nothing on screen admitting it. */}
                  <span style={FILTER_MENU_HEADING_STYLE}>When no outcome is picked</span>
                  <FilterFooterToggle
                    label="Show closed"
                    hint="Include lots that are done — won, lost, observed or cancelled."
                    disabledHint="Picking an outcome already asks for closed lots."
                    checked={includeClosed}
                    onChange={setIncludeClosed}
                    disabled={outcome !== undefined}
                  />
                </>
              }
            />
          </Tooltip>
          <Tooltip
            style={NO_SHRINK}
            content="When the lot closes. Ended lots are muted in the list on purpose — this is how you go and find them to record what happened."
          >
            <SingleSelectFilter
              ariaLabel="Filter by closing time"
              width={FILTER_WIDTH.closing}
              value={closing ?? ""}
              onChange={(next) => {
                rememberClosing(next);
                updateParams({ closing: next });
              }}
              triggerLabel={describeLotClosingFilter(closing)}
              active={closing !== undefined}
              options={[
                { id: "", label: withCount(CLOSING_ANY_LABEL, counts?.allClosing) },
                ...CLOSING_WINDOWS.map(({ value, label }) => ({
                  id: value,
                  label: withCount(label, counts ? counts.closing[value] : undefined),
                })),
              ]}
            />
          </Tooltip>
          <span
            style={{
              width: "1px",
              height: "1.25rem",
              background: "var(--color-border)",
              margin: "0 0.25rem",
            }}
          />
          {/* Its own segment, after the controls that ask about the bidding: this one asks what is
              missing from the record, and it is the only chip here that a cancelled lot can never
              answer to. It stays a chip because it is a **boolean**, not one of a set — there is no
              single-select group here to fold (#1070). */}
          <Tooltip content="Lots with nothing recorded as being in them — no catalogue value to bid against, and nothing to file if you win. Cancelled lots are left out.">
            <FilterChip
              label="Not described"
              count={counts ? counts.undescribed : undefined}
              active={!!undescribed}
              // Independent of everything else on this bar — it can be on with any signal, any
              // seller, any platform — so a reader is told which chips are on (#1075). The signal
              // chips above deliberately take none: they are a one-of set, and pressed/unpressed
              // would describe that control wrongly.
              toggle
              onClick={() => {
                const next = undescribed ? "" : "1";
                rememberUndescribed(next);
                updateParams({ undescribed: next });
              }}
            />
          </Tooltip>
          {/* The same kind of question about the description (#1623): lots where some line's
              condition is unknown or one of several, whose figures are therefore ranges and which
              cannot be settled into a purchase until each line has one. A boolean, so a chip. */}
          <Tooltip content="Lots where a line's condition is unknown or one of several — their values are ranges, and a won one cannot be settled into its purchase until each line has one condition.">
            <FilterChip
              label="Condition to settle"
              count={counts ? counts.conditionToSettle : undefined}
              active={!!conditionToSettle}
              toggle
              onClick={() => {
                const next = conditionToSettle ? "" : "1";
                rememberConditionToSettle(next);
                updateParams({ conditionToSettle: next });
              }}
            />
          </Tooltip>
          {/* Beside it because it asks the same kind of question — what is wrong with the record
              rather than how the bidding is going — though this one is about money: two lots you
              are winning that hold the same stamp at the same condition and format. */}
          <Tooltip content="Lots holding a stamp another lot you are winning also holds, at the same condition and format — you are on course to buy it twice. Only lots you are leading on, or that closed with you ahead, are compared.">
            <FilterChip
              label="Duplicate"
              count={counts ? counts.duplicate : undefined}
              active={!!duplicate}
              // The other independent boolean on the filter half, and on with *Not described* is a
              // combination the collector can actually be in (#1075).
              toggle
              onClick={() => {
                const next = duplicate ? "" : "1";
                rememberDuplicate(next);
                updateParams({ duplicate: next });
              }}
            />
          </Tooltip>
          {/* The third question about the record (#1626): what the agent API wrote that the
              collector has not confirmed. A boolean, so a chip (#1070). */}
          <Tooltip content="Lots the agent API added or changed that you have not confirmed yet. Confirm one from its ⋮ menu, or tick several and confirm them together.">
            <FilterChip
              label={API_REVIEW_LABEL}
              count={counts ? counts.toReview : undefined}
              active={!!toReview}
              toggle
              onClick={() => {
                const next = toReview ? "" : "1";
                rememberToReview(next);
                updateParams({ toReview: next });
              }}
            />
          </Tooltip>
          {/* The last question about the record (#1812): a lot won and never turned into a purchase
              — still to be paid for, and its stamps nowhere in the collection yet. It picks its own
              outcome, so it shows closed lots without *Show closed*. A boolean, so a chip. */}
          <Tooltip content="Lots you won that are not in a purchase yet — still to be paid for and settled from their sale. Shows closed lots on its own, without Show closed.">
            <FilterChip
              label={NOT_PURCHASED_LABEL}
              count={counts ? counts.notPurchased : undefined}
              active={!!notPurchased}
              toggle
              onClick={() => {
                const next = notPurchased ? "" : "1";
                rememberNotPurchased(next);
                updateParams({ notPurchased: next });
              }}
            />
          </Tooltip>
          <span
            style={{
              width: "1px",
              height: "1.25rem",
              background: "var(--color-border)",
              margin: "0 0.25rem",
            }}
          />
          {/* Both *All* rows are facet rows like every other control here: their own dimension
              dropped and the rest kept, so each is the sum of the options under it (#1029).
              `counts.total` is the list as it stands — the number these read until then, which
              said `All sellers (3)` over a choice that would have shown the whole watchlist. */}
          <select
            aria-label="Filter by seller"
            value={sellerId ?? ""}
            onChange={(e) => {
              rememberSeller(e.target.value);
              updateParams({ seller: e.target.value });
            }}
            style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
          >
            <option value="">
              {counts ? `All sellers (${counts.allSellers})` : "All sellers"}
            </option>
            {(parties?.sellers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {counts ? `${s.name} (${counts.sellers[s.id] ?? 0})` : s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by platform"
            value={platformId ?? ""}
            onChange={(e) => {
              rememberPlatform(e.target.value);
              updateParams({ platform: e.target.value });
            }}
            style={{ ...FILTER_CONTROL_STYLE, cursor: "pointer" }}
          >
            <option value="">
              {counts ? `All platforms (${counts.allPlatforms})` : "All platforms"}
            </option>
            {(parties?.platforms ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {counts ? `${p.name} (${counts.platforms[p.id] ?? 0})` : p.name}
              </option>
            ))}
          </select>
          {/* The collector's own labels (#1625) — the control the Issues, Stamps and Copies lists
              share, at a fixed width so a pick never moves the bar (#868). Absent in a collection
              with no tags at all. */}
          <TagFilterControl
            collectionId={collectionId}
            tagIds={tagIds}
            mode={tagMode}
            width={FILTER_WIDTH.tags}
            onChange={({ tagIds: nextIds, mode: nextMode }) => {
              const ids = nextIds.join(",");
              const modeParam = nextIds.length > 0 && nextMode !== DEFAULT_TAG_FILTER_MODE ? nextMode : "";
              rememberTagIds(ids);
              rememberTagMode(modeParam);
              updateParams({ [TAG_FILTER_PARAM]: ids, [TAG_MODE_PARAM]: modeParam });
            }}
          />
        </div>

        <div style={{ marginLeft: "auto", flexShrink: 0, display: "flex", gap: "0.5rem", alignItems: "center" }}>
          {actionError && (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{actionError}</span>
          )}
          {/* **Not a filter, so not on the filter half** (#1070 move 1) — the one move in that
              change that is a defect fix rather than a choice, and #1019 named it: of the sixteen
              chips on this bar, one was not a filter at all. Grouping decides how the rows are
              read, never which rows the list holds, which is the same line *Clear filters* draws
              around it (#1018) and the same one the Copies list draws around its own grouping. It
              sits with the actions because that is what it is: something you do to the view. */}
          <FilterChip
            label="Group by sale"
            active={groupBySale}
            // The clearest toggle on the bar: it is not one of anything, it is a view switch with
            // two states, and *on* is the whole of what it says (#1075).
            toggle
            onClick={() => setGroupBySale(!groupBySale)}
          />
          <button
            type="button"
            onClick={() => setDialog({ kind: "add" })}
            style={{
              ...FILTER_CONTROL_STYLE,
              cursor: "pointer",
              fontWeight: 600,
              color: "#fff",
              background: "var(--color-action-primary)",
              border: "none",
              padding: "0.375rem 0.875rem",
            }}
          >
            Add lot
          </button>
        </div>
      </div>

        {/* **A narrowed list says so** (#1018), and this is the half that makes remembering the
            other four filters honest. Every one of them is now restored on arrival, so the list a
            collector opens tomorrow can be narrowed by a decision made yesterday — a persisted
            `Ended` hides every live lot — and that is behaviour depending on state nobody can see
            before they act, which is what #885 was reverted for and #911 fixed one screen over.

            **A lit chip is not enough here, and this thread is the proof.** The offers list answers
            a filter arrived at by a link with a chip lit *because* it is on (#481) — sound there,
            because the collector clicked the link a second ago. When this band was written the bar
            carried sixteen chips, two selects and a search box, and the issue behind it started
            with the user not finding the *Ended* chip at all. A control he could not find while
            looking for it is not a control that will announce itself while he is not.

            **#1070 folded that bar to seven chips and four dropdowns and the band is still right.**
            A dropdown announces itself far better than a chip — its trigger reads `Closing: Ended`
            whether or not anybody opens it, which is the half of this argument the chips could not
            meet — but announcing *itself* is not the band's job. The band says how much is hidden
            and names every filter at once, and neither of those is something four controls can do
            by each being legible on its own.

            So it is a band, in its own row, and it says three things a chip cannot: that the list
            is narrowed at all, **how much is hidden** (`8 of 143` — the denominator is the list
            with nothing narrowing it, `unfiltered`), and which filters are doing it, named in the
            words of the controls above so each one can be found and switched off.

            **Inside the sticky block rather than between it and the rows** (#848): a banner
            describing the list has to stay on screen while the list scrolls under it, or it is gone
            exactly when the collector is deep in rows wondering where everything went. It is in the
            flow and so it pushes the rows down, which is #885's accepted behaviour on every list
            here — do not reach for a mechanism that compensates for its height.

            **Drawn only while something is narrowing**, which reads like the arrangement #733
            removed from the Copies bar and is not the same thing. That objection is about a control
            appearing *within* the filter row — the first tick grows the row and reflows it under
            the pointer. This is a whole row arriving beside it; it reflows nothing, and its own
            absence is the honest statement that nothing is narrowing the list. Keeping it always
            drawn would mean a permanent strip saying "no filters", which is noise on the one screen
            already carrying too many controls (#1019).

            **The clear lives here rather than on the filter row**, and that is deliberate: the row
            above is already the densest in the app, an open design question of its own (#1019), and
            a control that only matters while the band is up belongs in the band. */}
        {hasActiveFilters && (
          <div style={LIST_BANNER_STYLE}>
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-primary)" }}>
              {counts ? (
                <>
                  Showing <strong>{counts.total}</strong> of {counts.unfiltered} lot
                  {counts.unfiltered === 1 ? "" : "s"} —{" "}
                </>
              ) : (
                <>This list is narrowed — </>
              )}
              {narrowings.map(narrowingLabel).join(" · ")}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              style={{
                ...FILTER_CONTROL_STYLE,
                marginLeft: "auto",
                border: "none",
                background: "none",
                cursor: "pointer",
                color: "var(--color-accent)",
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>

      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          overflow: "clip",
          flex: 1,
          minHeight: "20rem",
          background: "var(--color-bg-elevated)",
        }}
      >
        {/* Mounted for the screen's life, so the selection bar's pin can tell when it is stuck. */}
        <div ref={selectionBarSentinelRef} style={{ height: 0 }} aria-hidden />
        {isLoading && (
          <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
            Loading lots…
          </div>
        )}

        {isError && rows.length === 0 && (
          <LoadFailed onRetry={() => void refetch()} style={{ padding: "2rem", fontSize: "0.9375rem" }}>
            The lots could not be loaded.
          </LoadFailed>
        )}

        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
            {search
              ? "No lots match your search."
              : hasActiveFilters
              ? "No lots match this filter."
              : "No lots tracked yet. Add one by naming the seller and the platform — the settlement it belongs to follows from those."}
          </div>
        )}

        {/* The selection bar (#1625) — the Offers list's, and drawn on its rule: always while there
            are rows, so the select-all box and the feature itself can be found before anything is
            ticked; the actions arrive with the selection. It counts and acts on the ticked lots in
            view, and while every ticked lot is hidden it keeps only *Clear*. Two actions: *Tags…*
            (#1625) and *Confirm* (#1626), the to-review marker on the ticked lots that carry it.
            It pins under the toolbar while the rows scroll (#1979). */}
        {rows.length > 0 && (
          <div
            style={{
              ...selectionBarPinStyle,
              display: "flex",
              alignItems: "center",
              gap: "0.625rem",
              padding: "0.5rem 1.25rem 0.5rem 0",
              borderBottom: "1px solid var(--color-border)",
              background: selectedCount ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
            }}
          >
            <Tooltip
              content={
                allLoadedSelected
                  ? "Deselect all"
                  : `Select the ${rows.length} lot${rows.length === 1 ? "" : "s"} loaded so far`
              }
              style={{ ...SELECT_STRIP, alignSelf: "stretch" }}
            >
              <CheckCell bleed={{ top: "0.5rem", bottom: "0.5rem" }} style={{ flex: 1 }}>
                <input
                  type="checkbox"
                  checked={allLoadedSelected}
                  // Asked of the rows in view, the set it acts on — over a filter hiding every ticked
                  // lot it reads plainly "off".
                  ref={(el) => {
                    if (el) el.indeterminate = selectedInView.length > 0 && !allLoadedSelected;
                  }}
                  onChange={toggleAllLoaded}
                  aria-label="Select all loaded lots"
                  style={{ cursor: "pointer" }}
                />
              </CheckCell>
            </Tooltip>
            {selectedCount > 0 ? (
              <>
                <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)" }}>
                  {hiddenSelectedCount > 0
                    ? `${selectedInView.length} of ${selectedCount} ticked lots in view`
                    : `${selectedCount} lot${selectedCount === 1 ? "" : "s"} selected`}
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
                      ? `Untick all ${selectedCount}, including the ${hiddenSelectedCount} the filter is hiding`
                      : ""
                  }
                >
                  <button type="button" onClick={clearSelection} style={LINK_BTN}>
                    Clear
                  </button>
                </Tooltip>
                {selectedInView.length > 0 && (
                  <>
                  <Tooltip content="Put tags on these lots or take them off. Tags you do not name stay as they are.">
                    <button
                      type="button"
                      onClick={() => setDialog({ kind: "tags", lots: selectedInView })}
                      disabled={isPending}
                      style={{
                        ...FILTER_CONTROL_STYLE,
                        marginLeft: "auto",
                        cursor: "pointer",
                        fontWeight: 600,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.375rem",
                      }}
                    >
                      <Icon name="tags" size="sm" />
                      {hiddenSelectedCount > 0 ? `Tags for ${selectedInView.length}…` : "Tags…"}
                    </button>
                  </Tooltip>
                  <Tooltip
                    align="end"
                    content={
                      toConfirm.length > 0
                        ? "You have reviewed what the agent API wrote on these lots — remove their To review mark."
                        : "None of the ticked lots is waiting for review."
                    }
                  >
                    <button
                      type="button"
                      onClick={confirmTicked}
                      disabled={isPending || toConfirm.length === 0}
                      style={{
                        ...FILTER_CONTROL_STYLE,
                        fontWeight: 600,
                        cursor: isPending || toConfirm.length === 0 ? "not-allowed" : "pointer",
                      }}
                    >
                      {toConfirm.length > 0 ? `Confirm ${toConfirm.length}` : "Confirm"}
                    </button>
                  </Tooltip>
                  </>
                )}
              </>
            ) : (
              <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                Select lots to tag them or confirm them together
              </span>
            )}
          </div>
        )}

        {rows.length > 0 &&
          (groups ? (
            groups.map((group, groupIdx) => (
              <div key={group.saleId}>
                <div
                  style={{
                    padding: "0.5rem 1.25rem",
                    background: "var(--color-bg-page)",
                    borderTop: groupIdx === 0 ? undefined : "1px solid var(--color-border)",
                    borderBottom: "1px solid var(--color-border)",
                    fontSize: "0.8125rem",
                    fontWeight: 600,
                    color: "var(--color-text-secondary)",
                    display: "flex",
                    gap: "0.5rem",
                  }}
                >
                  <Link
                    href={`/c/${collectionSlug}/auctions/sales/${group.saleId}`}
                    style={{ color: "var(--color-accent)", textDecoration: "none" }}
                  >
                    {group.name}
                  </Link>
                  <span style={{ color: "var(--color-text-muted)", fontWeight: 500 }}>
                    {group.lots.length} lot{group.lots.length === 1 ? "" : "s"}
                  </span>
                </div>
                {group.lots.map((lot, idx) => (
                  <AuctionLotRow
                    key={lot.id}
                    lot={lot}
                    collectionSlug={collectionSlug}
                    collectionId={collectionId}
                    now={now}
                    showSale={false}
                    linkToSale
                    isLast={idx === group.lots.length - 1}
                    isPending={isPending}
                    onEdit={(row) => setDialog({ kind: "edit", lot: row })}
                    onDelete={(row) => setDialog({ kind: "delete", lot: row })}
                    onSetBid={(row, value) =>
                      runLotAction(async () => {
                        const { setAuctionLotBidAction } = await import("@/app/actions/auctions");
                        return setAuctionLotBidAction(collectionId, row.id, value);
                      })
                    }
                    onSetMyBid={(row, value) =>
                      runLotAction(async () => {
                        const { setAuctionLotMyBidAction } = await import("@/app/actions/auctions");
                        return setAuctionLotMyBidAction(collectionId, row.id, value);
                      })
                    }
                    onSetMaxBid={(row, value) =>
                      runLotAction(async () => {
                        const { setAuctionLotMaxBidAction } = await import("@/app/actions/auctions");
                        return setAuctionLotMaxBidAction(collectionId, row.id, value);
                      })
                    }
                    onSetBidAndCeiling={(row, myBid, maxBid) =>
                      runLotAction(async () => {
                        const { setAuctionLotMyBidAndCeilingAction } = await import("@/app/actions/auctions");
                        return setAuctionLotMyBidAndCeilingAction(collectionId, row.id, myBid, maxBid);
                      })
                    }
                    onMarkChecked={(row) =>
                      runLotAction(async () => {
                        const { touchAuctionLotCheckedAction } = await import(
                          "@/app/actions/auctions"
                        );
                        return touchAuctionLotCheckedAction(collectionId, row.id);
                      })
                    }
                    onEditComposition={(row) => setDialog({ kind: "lines", lot: row })}
                    onOutcomeRecorded={recordedOutcome}
                    selection={{ selected: selection.has(lot.id), onToggle: toggleSelected }}
                  />
                ))}
              </div>
            ))
          ) : (
            <>
              {rows.map((lot, idx) => (
                <AuctionLotRow
                  key={lot.id}
                  lot={lot}
                  collectionSlug={collectionSlug}
                  collectionId={collectionId}
                  now={now}
                  linkToSale
                  isLast={idx === rows.length - 1 && !hasNextPage}
                  isPending={isPending}
                  onEdit={(row) => setDialog({ kind: "edit", lot: row })}
                  onDelete={(row) => setDialog({ kind: "delete", lot: row })}
                  onSetBid={(row, value) =>
                    runLotAction(async () => {
                      const { setAuctionLotBidAction } = await import("@/app/actions/auctions");
                      return setAuctionLotBidAction(collectionId, row.id, value);
                    })
                  }
                  onSetMyBid={(row, value) =>
                    runLotAction(async () => {
                      const { setAuctionLotMyBidAction } = await import("@/app/actions/auctions");
                      return setAuctionLotMyBidAction(collectionId, row.id, value);
                    })
                  }
                  onSetMaxBid={(row, value) =>
                    runLotAction(async () => {
                      const { setAuctionLotMaxBidAction } = await import("@/app/actions/auctions");
                      return setAuctionLotMaxBidAction(collectionId, row.id, value);
                    })
                  }
                  onSetBidAndCeiling={(row, myBid, maxBid) =>
                    runLotAction(async () => {
                      const { setAuctionLotMyBidAndCeilingAction } = await import("@/app/actions/auctions");
                      return setAuctionLotMyBidAndCeilingAction(collectionId, row.id, myBid, maxBid);
                    })
                  }
                  onMarkChecked={(row) =>
                    runLotAction(async () => {
                      const { touchAuctionLotCheckedAction } = await import("@/app/actions/auctions");
                      return touchAuctionLotCheckedAction(collectionId, row.id);
                    })
                  }
                  onEditComposition={(row) => setDialog({ kind: "lines", lot: row })}
                  onOutcomeRecorded={recordedOutcome}
                  selection={{ selected: selection.has(lot.id), onToggle: toggleSelected }}
                />
              ))}
            </>
          ))}

        {rows.length > 0 && (
          <InfiniteScrollSentinel
            onLoadMore={fetchNextPage}
            hasMore={!!hasNextPage}
            isLoading={isFetchingNextPage}
          />
        )}
      </div>

      {(dialog.kind === "add" || dialog.kind === "edit") && (
        <AuctionLotFormDialog
          mode={dialog.kind}
          collectionId={collectionId}
          lot={dialog.kind === "edit" ? dialog.lot : undefined}
          areas={areas}
          onClose={closeDialog}
          onSaved={() => {
            const adding = dialog.kind === "add";
            const label = dialog.kind === "edit" ? lotLabel(dialog.lot) : "Lot";
            handleSuccess();
            toast({ message: adding ? `${label} added` : `${label} saved` });
          }}
        />
      )}

      {/* What the lot contains, and what that is worth (#353). Its own dialog rather than a tab on
          the lot form: composition is a list that grows, and it is read far more often than the
          lot's own fields are edited. */}
      {dialog.kind === "lines" && (
        <AuctionLotLinesDialog
          collectionId={collectionId}
          lot={dialog.lot}
          areas={areas}
          onClose={closeDialog}
          onChanged={() => invalidateAll(collectionId)}
        />
      )}

      {dialog.kind === "finish" && (
        <SaleFinishQuestion
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          ask={dialog.ask}
          onDone={closeDialog}
        />
      )}

      {dialog.kind === "tags" && (
        <AuctionLotTagsDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          lots={dialog.lots}
          onClose={closeDialog}
          onApplied={(count) => {
            // The lots the pass reached are done with; a tick the filter was hiding was never in it,
            // so it stays — a bulk action never unticks a row the collector cannot see.
            const reached = new Set(dialog.lots.map((l) => l.id));
            setSelection((prev) => new Map([...prev].filter(([id]) => !reached.has(id))));
            handleSuccess();
            toast({ message: `Tags changed on ${count} lot${count === 1 ? "" : "s"}` });
          }}
        />
      )}

      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete lot"
          message="This removes the lot and anything recorded about what it contains. The sale it belongs to stays. This cannot be undone."
          actionLabel="Delete lot"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onConfirm={() => {
            setActionError(undefined);
            startTransition(async () => {
              const { deleteAuctionLotAction } = await import("@/app/actions/auctions");
              const label = lotLabel(dialog.lot);
              const result = await deleteAuctionLotAction(collectionId, dialog.lot.id);
              if (result.status === "success") {
                handleSuccess();
                toast({ message: `${label} deleted — the sale it belonged to stays` });
              } else setActionError(result.message);
            });
          }}
        />
      )}
    </div>
  );
}
