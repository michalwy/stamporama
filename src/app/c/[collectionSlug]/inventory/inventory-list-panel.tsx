"use client";

import { ListPresetsControl, useDetachListPreset } from "@/app/c/[collectionSlug]/shared/list-presets-control";
import { COPIES_VIEW } from "@/app/c/[collectionSlug]/shared/list-view-specs";
import { conditioned } from "@/lib/piece-condition";
import { useCallback, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { StampConditionData } from "@/lib/conditions";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampFormatData } from "@/lib/stamp-formats";
import type { StampSubtypeData } from "@/lib/subtypes";
import type { ItemIssueRef, ItemListItem, ItemSortBy } from "@/lib/items";
import { ISSUE_FILTER_PARAM, showIssueCopiesUpdate } from "@/lib/copy-issue-filter";
import { issueGroupLabel } from "@/lib/issue-groups";
import type { CopyGroupAxes } from "@/lib/copy-groups";
import { DIRECT_PLATFORM_MODULE } from "@/lib/platform-modules";
import {
  type CopyGroupMode,
  COPY_GROUP_MODES,
  COPY_GROUP_MODE_LABEL,
  asCopyGroupMode,
  copyGroupingSortReason,
  describeCopyGrouping,
} from "@/lib/copy-grouping";
import type { LocationGroupBy } from "@/lib/location-groups";
import {
  DISPOSITION_FILTERS,
  REMEMBERED_FILTER_KEYS,
  copyBehindFiltersHref,
} from "./copies-list-filters";
import {
  CopiesFilterControls,
  FILTER_WIDTH,
  NO_SHRINK,
  SPARE_FILTERS,
} from "./copies-filter-controls";
import { isDelivered } from "@/lib/delivery-state";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { QuickPriceDialog } from "@/app/c/[collectionSlug]/shared/quick-price-dialog";
import { buildLocationTree } from "@/app/location-tree-select";
import { ConfirmDialog } from "@/app/dialog-shell";
import { ListFilterSidebar } from "@/app/c/[collectionSlug]/shared/list-filter-sidebar";
import { useListAreaYearFilter } from "@/app/c/[collectionSlug]/shared/use-list-area-year-filter";
import { useGoalFilter } from "@/app/c/[collectionSlug]/goals/goal-filter-control";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { usePersistedFilterParams } from "@/app/c/[collectionSlug]/shared/use-persisted-filter-params";
import { resolveAreaFilterIds } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useSubtreeScope } from "@/app/c/[collectionSlug]/shared/subtree-scope";
import { LIST_BANNER_STYLE, ListToolbar } from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { COPY_LIST_SORT_KEYS, COPY_LIST_SORT_OPTIONS } from "@/lib/copy-list-sort";
import { asMultiStampFilter, MULTI_STAMP_GROUP_KEY } from "@/lib/multi-stamp";
import { asCompletenessFilter } from "@/lib/completeness-filter";
import { asHeldFilter } from "@/lib/held-filter";
import { SingleSelectFilter } from "@/app/c/[collectionSlug]/shared/single-select-filter";
import { FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import {
  FILTER_MENU_HEADING_STYLE,
  FilterFooterToggle,
} from "@/app/c/[collectionSlug]/shared/filter-popover";
import { DEFAULT_TAG_FILTER_MODE, isTagFilterMode } from "@/lib/tag-filter";
import { parseCatalogSearch } from "@/lib/catalog-number";
import { NO_AREA, decadeValue, parseDecade } from "@/lib/list-area-year-filter";
import { usePersistedSort } from "@/app/c/[collectionSlug]/shared/use-persisted-sort";
import { usePersistedSearchFields } from "@/app/c/[collectionSlug]/shared/use-persisted-search-fields";
import { SearchFieldsControl } from "@/app/c/[collectionSlug]/shared/search-fields-control";
import { useCatalogSearchScope } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { COPY_SEARCH_FIELDS, COPY_SEARCH_FIELD_KEYS } from "@/lib/copy-search-fields";
import { readQuotedSearch } from "@/lib/search-fields";
import { formatItemNo, parseItemNoOnlySearch } from "@/lib/item-number";
import { formatEntityNo } from "@/lib/quick-jump";
import {
  useStampConditionCollisions,
  useInvalidateOffers,
} from "@/app/c/[collectionSlug]/offers/use-offers-query";
import { QuickOfferBar } from "./quick-offer-bar";
import { OfferGeneratorDialog, type OfferGeneratorInput } from "./offer-generator-dialog";
import {
  rememberFacebookGroup,
  useFacebookGroupChoice,
} from "@/app/c/[collectionSlug]/offers/use-facebook-group-choice";
import type { FacebookCreateChoice } from "@/lib/facebook-post-rules";
import {
  itemFilterParams,
  useInventoryItemsInfinite,
  useCopyGroupsInfinite,
  useLocationGroupsInfinite,
  useIssueGroupsInfinite,
  useIssueGroupCompleteness,
  useHoldingsValuation,
  useItemCount,
  useItemYears,
  useItemAreaFacets,
  useInvalidateInventory,
  useCopyByNumber,
  useSelectableItemIds,
  type InventoryItemFilters,
  type InventoryYearFacetFilters,
  type InventoryAreaFacetFilters,
} from "./use-inventory-query";
import { useRowsInView } from "./use-rows-in-view";
import { useGroupSelectStates } from "./use-select-all";
import {
  flatHeaderBoxState,
  groupedHeaderBoxState,
  selectAllOffer,
} from "@/lib/select-all";
import { rowsInView, selectionInView } from "@/lib/rows-in-view";
import { usePersistedFlag } from "@/app/c/[collectionSlug]/shared/use-persisted-flag";
import { useGroupExpansion } from "@/app/c/[collectionSlug]/shared/use-group-expansion";
import { usePersistentString } from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import { HoldingsSummaryBar } from "@/app/c/[collectionSlug]/shared/holdings-summary-bar";
import { InventoryCopyList, SELECT_STRIP, type CopyRowActions } from "./inventory-copy-list";
import {
  buildSelectionActions,
  selectionMenuActions,
  type SelectionAction,
} from "./selection-actions";
import { DuplicateGroupList } from "./duplicate-group-list";
import { LocationGroupList } from "./location-group-list";
import { IssueGroupList } from "./issue-group-list";
import { InventoryItemFormDialog } from "./inventory-item-form-dialog";
import { useToast } from "@/app/toast-provider";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { DisposeCopyDialog } from "./dispose-copy-dialog";
import { RecordReplacementDialog } from "./replacements/record-replacement-dialog";
import { IdentifyVariantDialog } from "./identify-variant-dialog";
import { VariantHistoryDialog } from "./variant-history-dialog";
import { AddToOfferDialog } from "./add-to-offer-dialog";
import { SellCopiesDialog } from "./sell-copies-dialog";
import { CopiesCollageDialog } from "./copies-collage-dialog";
import { CopiesPhotoScaleDialog } from "./copies-photo-scale-dialog";
import { isInStockForSale } from "@/lib/sale-rules";
import { BulkEditCopiesDialog } from "./bulk-edit-copies-dialog";
import {
  appendBulkChanges,
  type BulkCopyChanges,
} from "@/app/c/[collectionSlug]/shared/bulk-copy-changes";
import { OffersPopupDialog } from "@/app/c/[collectionSlug]/offers/offers-popup-dialog";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { usePlatforms } from "@/app/c/[collectionSlug]/shared/use-platforms";
import { useLastUsedPlatform } from "@/app/c/[collectionSlug]/offers/use-last-used-platform";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import { WantReviewDialog } from "@/app/c/[collectionSlug]/wants/want-review-dialog";
import type { ArrivingCopy } from "@/lib/want-rules";
import type { WantMatchForCopy } from "@/lib/wants";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";

type DialogState =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; item: ItemListItem }
  | { kind: "editStamp"; item: ItemListItem }
  | { kind: "identify"; item: ItemListItem }
  | { kind: "history"; item: ItemListItem }
  | { kind: "delete"; item: ItemListItem }
  // One entry point, one or many copies (#373): a row's own action passes `[item]`, the bulk bar
  // passes the whole selection. `targetOfferId` opens the picker with one offer already picked —
  // the bar's "add to the conflicting offer instead" shortcut (#513).
  | { kind: "addToOffer"; items: ItemListItem[]; targetOfferId?: string }
  // Straight into offer creation, packaging already decided (#277, #497) — so the picker and the
  // "Add as" control are both skipped. `packaging` is what the two quick bulk buttons carry.
  | { kind: "addToNewOffer"; items: ItemListItem[]; packaging?: "per-copy" | "one-set" }
  | { kind: "viewOffers"; item: ItemListItem }
  // The disposal axis (#394/#395). Marking needs a reason and a note, so it is a form; reversing
  // it is one fact with nothing to fill in, so it is a confirmation.
  | { kind: "dispose"; item: ItemListItem }
  | { kind: "restore"; item: ItemListItem }
  // A replacement pair from the row (#1936): `side` is the side this copy takes.
  | { kind: "replacement"; item: ItemListItem; side: "new" | "old" }
  | { kind: "quickPrice"; item: ItemListItem }
  // Location and disposition over the whole selection (#682) — the bulk bar's own dialog, and the
  // only one here that acts on copies rather than on a copy.
  | { kind: "bulkEdit"; items: ItemListItem[] }
  // Sold straight onto a sale as one set, on no offer (#2021) — the ticked copies in stock.
  | { kind: "sell"; items: ItemListItem[] }
  // A one-off collage of the ticked copies in view, for a buyer (#2052) — nothing is made or kept.
  | { kind: "collage"; itemIds: string[] }
  // The ticked copies' photos with no scale given one (#2061).
  | { kind: "photoScale"; itemIds: string[] }
  // Quick offer mode's platform over many copies at once (#1287).
  | {
      kind: "generateOffers";
      platformId: string;
      platformName: string;
      /** The bar's Facebook group and closing time, read when the dialog opened (#1663). */
      facebook: FacebookCreateChoice;
      /** That group's *Max lots per post* (#2480), what the dialog's limit starts from; null is none. */
      maxLotsPerPost: number | null;
      /** The platform is Direct, so the new offers may go into a proposal (#2287). */
      direct: boolean;
      input: OfferGeneratorInput;
    };

/** Can this copy go into an offer? For sale, in hand and still held — the offer composition
 * picker's own eligibility (#164/#188/#394), asked of the selection rather than of the checkbox
 * since #682 widened who gets one. */
function isListableCopy(item: ItemListItem): boolean {
  return item.forSale && isDelivered(item.deliveryState) && item.disposedAt == null;
}

/** Marks the *set aside* half of the platform select (#506). The two readings share one control and
 * one `<select>` value space, so the review options are prefixed rather than given a second control
 * nobody would connect to the first. */
const EXCLUDED_OPTION_PREFIX = "excluded:";

/** How many copies one read fetches when a select-all is extended to every matching copy (#2538). */
const EXTEND_SLICE = 500;

/**
 * The listing buttons while the selection **collides** with a live offer (#660).
 *
 * The banner beside them already says so, and per real use it is still possible to read past it and
 * create the duplicate anyway — so the warning is repeated on the two controls that would create it,
 * in the same amber the banner and the rest of the app mark work-to-do with. Nothing else changes:
 * both buttons still do exactly what they say, because the collector may know precisely what they
 * are doing (#513's rule — a warning beside the buttons, never a disabled button).
 *
 * Two of them, because the pair is not one shape: the ＋ New offer shortcuts are outlined and the
 * Add-to-offer button is filled, and a single override would flatten one into the other.
 */
const COLLIDING_OUTLINE: React.CSSProperties = {
  color: "var(--color-warning)",
  borderColor: "var(--color-warning)",
  background: "var(--color-warning-soft)",
};

const COLLIDING_FILLED: React.CSSProperties = {
  color: "#fff",
  background: "var(--color-warning)",
};

/** How the selection bar draws one of its buttons (#991) — the shapes #497 and #660 settled, keyed
 * by the entry's `tone` now that the buttons are drawn from `selection-actions.ts`. */
function selectionButtonStyle(action: SelectionAction): React.CSSProperties {
  const base: React.CSSProperties = {
    ...FILTER_CONTROL_STYLE,
    cursor: action.disabled ? "default" : "pointer",
    fontWeight: 600,
  };
  switch (action.tone) {
    case "filled":
      return {
        ...base,
        color: "#fff",
        background: "var(--color-action-primary)",
        border: "none",
        padding: "0.375rem 0.875rem",
        ...(action.colliding ? COLLIDING_FILLED : {}),
      };
    case "outline":
      return {
        ...base,
        color: "var(--color-accent)",
        borderColor: "var(--color-accent)",
        background: "var(--color-bg-elevated)",
        padding: "0.375rem 0.75rem",
        ...(action.colliding ? COLLIDING_OUTLINE : {}),
      };
    case "link":
      return {
        background: "none",
        border: "none",
        padding: 0,
        cursor: "pointer",
        fontSize: "0.8125rem",
        fontWeight: 600,
        color: "var(--color-accent)",
        textDecoration: "underline",
      };
    default:
      return {
        ...base,
        color: "var(--color-text-secondary)",
        borderColor: "var(--color-border-strong)",
        background: "var(--color-bg-elevated)",
        padding: "0.375rem 0.75rem",
      };
  }
}

/** A comma-separated multi-select filter (#425, #427), memoised so the filter objects it feeds stay
 * referentially stable and do not refetch every render. Takes the value *in force* — which since
 * #693 is the URL's or the remembered one — rather than reading the URL itself. An absent or
 * all-blank value is the empty list: the absence of the filter, never an empty set. */
function useCsvValue(raw: string | null): string[] {
  return useMemo(() => (raw ? raw.split(",").filter(Boolean) : []), [raw]);
}

interface InventoryListPanelProps {
  collectionId: string;
  collectionSlug: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  /** The collection's physical formats (#343) — drives the format filter, and absent when empty. */
  formats: StampFormatData[];
  /** The collection's stamp subtypes (ADR-0010) — drives the subtype filter (#1002), absent when empty. */
  subtypes: StampSubtypeData[];
  baseCurrency: string;
  /** The issue the address narrows the list to (#2308), resolved by the page so its chip can name
   *  it; null when none is set or the id is not this collection's. */
  issueFilter: ItemIssueRef | null;
}

/** The issue filter's chip (#2308): the issue's name and year, and **×** to remove it. */
function IssueFilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span
      style={{
        ...FILTER_CONTROL_STYLE,
        display: "inline-flex",
        alignItems: "center",
        gap: "0.375rem",
        whiteSpace: "nowrap",
        color: "var(--color-accent)",
        borderColor: "var(--color-accent)",
        background: "var(--color-accent-soft)",
        fontWeight: 600,
      }}
    >
      <Icon name="issues" />
      Issue: {label}
      <Tooltip content="Show every issue's copies again">
        <button
          type="button"
          aria-label="Remove the issue filter"
          onClick={onRemove}
          style={{
            display: "inline-flex",
            border: "none",
            background: "none",
            padding: 0,
            cursor: "pointer",
            color: "inherit",
          }}
        >
          <Icon name="close" />
        </button>
      </Tooltip>
    </span>
  );
}

export function InventoryListPanel({
  collectionId,
  collectionSlug,
  areas,
  locations,
  conditions,
  certificateStatuses,
  formats,
  subtypes,
  baseCurrency,
  issueFilter,
}: InventoryListPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [isPending, startTransition] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const [actionError, setActionError] = useState<string | undefined>();
  const { invalidateList } = useInvalidateInventory();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();

  // The platforms an offer can be made on (#1955): switched on. The filters asking about offers on a
  // platform list the same, since a switched-off one takes no new offers to ask about.
  const { data: allPlatforms = [] } = usePlatforms(collectionId);
  const offerPlatforms = useMemo(() => allPlatforms.filter((p) => p.enabled), [allPlatforms]);
  const [lastPlatformId, rememberPlatform] = useLastUsedPlatform(collectionId);

  // Area + year, the one selection every list rail shares (#143, #844): the address bar wins where
  // it names one, the per-collection memory fills in otherwise, and whichever answered is mirrored
  // back into both — the precedence and the two mirrors are `use-list-area-year-filter.ts`.
  // *No area* (#1401) is a value this list's rail offers beside the tree, so the shared hook is told
  // it names something rather than dropping it as an area the collection does not have.
  const railAreas = useMemo(() => [...areas, { id: NO_AREA }], [areas]);
  const { filterAreaId, year: railYear } = useListAreaYearFilter(collectionId, railAreas);
  // The Goal filter (#3128): in the address beside area and year, never remembered.
  const { goal } = useGoalFilter(collectionId);
  // A decade (#1401): the collection structure screen opens the year dimension by decade, and its
  // count links here narrowed to the same ten years. Its own parameter rather than a spelling of the
  // shared `year`, which the Stamps and Wants lists read from the same memory and could not honour;
  // not remembered, and in force only while the rail names no single year. It reaches the queries as
  // the decade spelling of the `year` filter, which every route reads through `readYearFilter`.
  const decade = railYear ? null : parseDecade(searchParams.get("decade"));
  const year = decade !== null ? decadeValue(decade) : railYear;

  // Whether a selected area brings its sub-areas with it is the collector's choice (#385); the
  // toggle lives in the area sidebar and the resolution is shared so every list agrees.
  const [includeSubAreas] = useSubtreeScope("area");
  const filterAreaIds = useMemo(
    () => resolveAreaFilterIds(areas, filterAreaId, includeSubAreas) ?? undefined,
    [filterAreaId, areas, includeSubAreas]
  );

  // Every filter below is remembered per collection (#693): the URL wins where it names one, the
  // stored set fills in otherwise, and `updateParams` — the one funnel every filter control writes
  // through — stores the set as it stands after each change.
  const { readParam: readFilterParam, remember: rememberFilters } = usePersistedFilterParams(
    "inventory-filters",
    collectionId,
    REMEMBERED_FILTER_KEYS,
    searchParams
  );

  // The search box is the one filter *not* remembered: it is a lookup one finishes, and a fresh
  // visit narrowed to a phrase nobody remembers typing reads as a broken list rather than a
  // remembered one.
  const search = searchParams.get("search") ?? "";
  // The issue a row's *Show this issue's copies* narrowed the list to (#2308): set in the search's
  // place, kept in the address so the view reloads and links, and — like the search — never
  // remembered. While it is set it wins over the area and the year, which are left as they were on
  // the rail: they are shared with the other lists (#143), and an issue they would hide is still
  // the one that was asked for.
  const issueId = searchParams.get(ISSUE_FILTER_PARAM) ?? "";
  // The fields that box matches (#2238), ticked beside it and remembered per collection — apart from
  // the filters, so *Reset filters* leaves it alone, and outside the URL like the text itself. Sent
  // only with a search, so an empty box asks the request it always did.
  const searchFields = usePersistedSearchFields(
    "inventory-search-fields",
    collectionId,
    COPY_SEARCH_FIELD_KEYS
  );
  const narrowedSearchFields = search ? searchFields.narrowed : undefined;
  // Condition, format and delivery state are **multi-selects** (#425, #427): a copy is in exactly
  // one of each, but the question asked of the list is routinely a group of them — "the mint
  // grades", "everything still on its way to me" — and asking it three times over is not the same as
  // asking it once. Comma-separated in the URL exactly as `areaIds` is; an empty list is the absence
  // of the filter.
  const conditionIds = useCsvValue(readFilterParam("conditionIds"));
  // Format is a *filter* here, not a price switcher (#343): a copy's format is a fact it carries,
  // so the list narrows to it exactly the way it narrows to a condition. `"single"` is a real
  // choice — the copies with no format — which an absent value could not express.
  const formatIds = useCsvValue(readFilterParam("formatIds"));
  // Subtype is the one dictionary this list could not filter by until #1002 — and the list is where
  // offers are made, so it is how a forgery is kept out of a selection or a deliberate sale narrowed
  // to them (ADR-0049 §7). `"none"` is the base stamps, which carry no subtype (ADR-0010 §2): without
  // it as a tickable value, *everything but forgeries* could not be asked at all.
  const subtypeIds = useCsvValue(readFilterParam("subtypeIds"));
  const issueFormatIds = useCsvValue(readFilterParam("issueFormatIds"));
  // Certificate is the fourth fact a copy carries that this list reasons about — it is a
  // duplicate-grouping axis, a valuation axis and a listing axis — and until #428 it was the one with
  // no filter at all. `"none"` is a tickable value, not the absence of the filter: null *is* a value
  // here (ADR-0006 §2), exactly as `"single"` is for format.
  const certificateStatusIds = useCsvValue(readFilterParam("certificateStatusIds"));
  // The collector's own labels (#1182), and the **reading** to apply to them. The ids are a
  // comma-joined list like every other multi-select here; the mode is its own word, and an
  // unrecognised one falls back to *any* rather than showing nothing — a stale or hand-edited link
  // should narrow, not break.
  const tagIds = useCsvValue(readFilterParam("tagIds"));
  const rawTagMode = readFilterParam("tagMode");
  const tagMode = isTagFilterMode(rawTagMode) ? rawTagMode : DEFAULT_TAG_FILTER_MODE;
  // The copy's faults (#1557) — any of the ticked ones, `none` the copies with no fault.
  const faultIds = useCsvValue(readFilterParam("faultIds"));
  const locationId = readFilterParam("locationId") ?? "";
  // Whether a picked location brings the boxes filed under it (#385). Server-side, unlike the
  // area axis — the location subtree is resolved in `resolveLocationScope`.
  const [includeSubLocations, setIncludeSubLocations] = useSubtreeScope("location");
  const noPhotos = readFilterParam("noPhotos") === "true";
  // Its opposite (#2491): only the copies with a photo — what offers are generated from.
  const withPhotos = readFilterParam("withPhotos") === "true";
  const missingCatalogValue = readFilterParam("missingCatalogValue") === "true";
  const variantToSettle = readFilterParam("variantToSettle") === "true";
  // Written through the agent API and not yet confirmed (#2985).
  const toReview = readFilterParam("toReview") === "true";
  // On no open offer, on any platform (#2338) — the copies to prefer for a new offer or proposal.
  const notOnOpenOffer = readFilterParam("notOnOpenOffer") === "true";
  // "For sale, not yet offered on platform X" (#259), remembered per collection (#275): the URL
  // param wins when present (shareable), else fall back to the stored selection on a fresh visit.
  // A stale value (platform since removed) is ignored so the filter can't silently narrow to nothing.
  const [storedNotOfferedPlatform, rememberNotOfferedPlatform] = usePersistedCollectionValue(
    "inventory-not-offered-platform",
    collectionId
  );
  const notOfferedPlatformParam = searchParams.has("notOfferedPlatform")
    ? (searchParams.get("notOfferedPlatform") ?? "")
    : (storedNotOfferedPlatform ?? "");
  const notOfferedPlatformId =
    notOfferedPlatformParam && offerPlatforms.some((p) => p.id === notOfferedPlatformParam)
      ? notOfferedPlatformParam
      : "";
  // The other reading of the same control (#506): the copies deliberately set aside from a platform.
  // A second URL param rather than a mode flag, because the two are different filters and a link
  // should say which one it carries; they are mutually exclusive, so setting either clears the
  // other. Validated against the platform list exactly as the worklist one is.
  const excludedPlatformParam = searchParams.get("excludedPlatform") ?? "";
  const excludedPlatformId =
    excludedPlatformParam && offerPlatforms.some((p) => p.id === excludedPlatformParam)
      ? excludedPlatformParam
      : "";
  // Which platform the screen is working through, whichever way round it is being asked (#506).
  // It is what the row's and the bulk bar's one-click entries act on: a decision is always about
  // one platform, and with none picked the copy form is where the whole set is edited.
  const scopedPlatform = useMemo(
    () =>
      offerPlatforms.find((p) => p.id === (notOfferedPlatformId || excludedPlatformId)) ?? null,
    [offerPlatforms, notOfferedPlatformId, excludedPlatformId]
  );
  // Which platform seeds the "create new offer" sub-flow of Add to offer (#241). The list's own
  // "not offered on X" filter (#259) wins: while it is set, the screen *is* that platform's
  // worklist, and listing what it shows anywhere else would be a surprise. Without it, the last
  // platform used is the only signal.
  const preferredPlatform = useMemo(() => {
    const id = notOfferedPlatformId || lastPlatformId;
    return id ? offerPlatforms.find((p) => p.id === id) : undefined;
  }, [offerPlatforms, notOfferedPlatformId, lastPlatformId]);

  // Physical delivery state (#272): the axis the row chip shows, and a multi-select like the
  // condition one (#427) — the states worth asking about come in groups ("ordered, in transit, to
  // sort" is one question: what is still on its way).
  const deliveryStates = useCsvValue(readFilterParam("deliveryStates"));
  // Sold copies are hidden by default (#207); this toggle brings them back into the list.
  const includeGone = readFilterParam("includeGone") === "true";
  // Copies no longer held are hidden the same way (#394/#395): the list answers "what do I have".
  const includeDisposed = readFilterParam("includeDisposed") === "true";
  // For or against the pieces carrying several stamps (#748; ADR-0044 §7). They live on this list
  // rather than a screen of their own, so the list is where they are found — or set aside. Absent
  // is both; an unrecognised value reads as absent rather than as a list that can never match.
  const multiStamp = asMultiStampFilter(readFilterParam("multiStamp"));
  // The issue's completeness (#1884) — the issue group header's chips as a filter. Absent is *All*;
  // an unrecognised value reads as absent, as above.
  const complete = asCompletenessFilter(readFilterParam("complete"));
  // How many times a stamp is held (#1932) — the `×N` duplicate grouping draws, as a filter. Absent
  // is *Any*; an unrecognised value reads as absent, as above.
  const held = asHeldFilter(readFilterParam("held"));
  // How the rows are grouped (#372, #421, #424). A client preference rather than URL state — it
  // changes *what the rows are*, not what is being looked at, and it is a way of working the
  // collector keeps. The modes answer different questions: what stock do I have in duplicate (#372),
  // where is it filed (#421, at two levels of one axis), and what have I got of this series (#424).
  // Which axes join the duplicate key is remembered separately, so switching away and back does not
  // lose the split.
  const [storedGroupMode, setGroupMode] = usePersistentString(
    `stamporama:inventory:groupMode:${collectionId}`,
    "none"
  );
  // Narrowed on the way out of storage: everything below reads a mode rather than a string, and a
  // value the product no longer has reads as no grouping rather than as a list whose rows never
  // arrive (`copy-grouping.ts`).
  const groupMode = asCopyGroupMode(storedGroupMode);
  const groupDuplicates = groupMode === "duplicates";
  // A filing grouping needs somewhere to file things: with no locations defined it is not offered,
  // and a remembered choice from before they were deleted falls back to the flat list rather than to
  // a screen of one "No location" row.
  const locationGroupBy: LocationGroupBy | null =
    locations.length === 0
      ? null
      : groupMode === "location"
        ? "location"
        : groupMode === "ref"
          ? "ref"
          : null;
  // Grouping by issue needs no precondition the way the filing modes do: every collection has
  // stamps, and the copies belonging to no issue are a legitimate group rather than a degenerate one.
  const groupIssues = groupMode === "issue";
  /** Nothing is collapsed: the list is the copies themselves. */
  const flatList = !groupDuplicates && !locationGroupBy && !groupIssues;
  /** The grouping actually in force, which is not always the one in storage: a filing grouping
   *  remembered from before the last location was deleted falls back to the flat list above. The
   *  **control** reads this rather than the stored value (#868), so it cannot sit there saying
   *  *Group by location* over a list that is not grouped — and neither can the sort control beside
   *  it grey itself out over a list whose order the collector really can set. */
  const effectiveGroupMode: CopyGroupMode = flatList ? "none" : groupMode;
  // Off by default (#1537): one group per stamp, whatever condition its copies are in. A collector
  // who had never touched it reads no stored value, which is exactly that default.
  const [groupByCondition, setGroupByCondition] = usePersistedFlag(
    `stamporama:inventory:groupByCondition:${collectionId}`
  );
  const [groupByFormat, setGroupByFormat] = usePersistedFlag(
    `stamporama:inventory:groupByFormat:${collectionId}`
  );
  const [groupByCertificate, setGroupByCertificate] = usePersistedFlag(
    `stamporama:inventory:groupByCertificate:${collectionId}`
  );
  const axes: CopyGroupAxes = useMemo(
    () => ({ condition: groupByCondition, format: groupByFormat, certificate: groupByCertificate }),
    [groupByCondition, groupByFormat, groupByCertificate]
  );
  // The stacks *Held* counts (#1932) are the rows on screen: split by the switches while the list
  // is grouped by duplicates, and one per stamp otherwise — the switches apply to that grouping
  // alone, and say so. Absent while the filter is off, so the switches never re-key a query.
  const heldAxes = held && groupDuplicates ? axes : undefined;
  const { sortBy, sortDir, persistSort } = usePersistedSort<ItemSortBy>(
    "inventory", "created", "asc",
    searchParams.get("sortBy"),
    searchParams.get("sortDir"),
    COPY_LIST_SORT_KEYS
  );
  /** Which of the four spare filters (#846) are on — the selection the one control they share
   * reads from. Their individual booleans stay above, because that is what the query takes. */
  const spareFilters = useMemo(() => {
    const set = new Set<string>();
    for (const { key } of SPARE_FILTERS) {
      if (readFilterParam(key) === "true") set.add(key);
    }
    return set;
  }, [readFilterParam]);

  const activeDispositions = useMemo(() => {
    const set = new Set<string>();
    for (const { key } of DISPOSITION_FILTERS) {
      if (readFilterParam(key) === "true") set.add(key);
    }
    return set;
  }, [readFilterParam]);

  // Prefixed catalog search (#146): the inventory list has no dedicated vendor
  // dropdown, so its single search box doubles as the catalog input. Parse a leading
  // vendor abbreviation ("Mi PL 200") against the collection's vendors and pass the
  // bare number + resolved vendor alongside the raw text, so the query matches
  // catalog numbers even when the typed prefix isn't a substring of the stored value.
  // The catalogues a number is searched in (#2529) — the one remembered choice every list and
  // picker shares, ticked beside the box while *Catalogue number* is one of its fields. Sent only
  // with a search, so an empty box asks the request it always did; a typed prefix still wins.
  const { vendors: catalogVendors, scope: catalogScope } = useCatalogSearchScope();
  const sentCatalogScope = search ? catalogScope : undefined;
  // Read without the double quotes of an exact search (#2545), which the server takes off too.
  const parsedCatalog = useMemo(
    () => parseCatalogSearch(readQuotedSearch(search).text, catalogVendors),
    [search, catalogVendors]
  );

  const filters: InventoryItemFilters = useMemo(
    () => ({
      areaIds: issueId ? undefined : filterAreaIds,
      issueId: issueId || undefined,
      search: search || undefined,
      catalogVendorId: parsedCatalog.vendorId ?? undefined,
      catalogNumber: parsedCatalog.number || undefined,
      catalogScope: sentCatalogScope,
      searchFields: narrowedSearchFields,
      conditionIds: conditionIds.length > 0 ? conditionIds : undefined,
      certificateStatusIds:
        certificateStatusIds.length > 0 ? certificateStatusIds : undefined,
      formatIds: formatIds.length > 0 ? formatIds : undefined,
      subtypeIds: subtypeIds.length > 0 ? subtypeIds : undefined,
      issueFormatIds: issueFormatIds.length > 0 ? issueFormatIds : undefined,
      // The mode rides only with the ids, so an untouched filter keys the same cache entry whichever
      // reading was last left in the control.
      tagIds: tagIds.length > 0 ? tagIds : undefined,
      tagMode: tagIds.length > 0 ? tagMode : undefined,
      faultIds: faultIds.length > 0 ? faultIds : undefined,
      locationId: locationId || undefined,
      locationExact: locationId && !includeSubLocations ? true : undefined,
      year: issueId ? undefined : year || undefined,
      goal,
      inCollection: activeDispositions.has("inCollection") || undefined,
      forSale: activeDispositions.has("forSale") || undefined,
      forTrade: activeDispositions.has("forTrade") || undefined,
      noPhotos: noPhotos || undefined,
      withPhotos: withPhotos || undefined,
      missingCatalogValue: missingCatalogValue || undefined,
      variantToSettle: variantToSettle || undefined,
      toReview: toReview || undefined,
      notOnOpenOffer: notOnOpenOffer || undefined,
      notOfferedPlatformId: notOfferedPlatformId || undefined,
      excludedPlatformId: excludedPlatformId || undefined,
      deliveryStates: deliveryStates.length > 0 ? deliveryStates : undefined,
      includeGone: includeGone || undefined,
      includeDisposed: includeDisposed || undefined,
      multiStamp,
      complete,
      held,
      heldAxes,
      sortBy,
      sortDir,
    }),
    [goal, filterAreaIds, issueId, search, parsedCatalog, sentCatalogScope, narrowedSearchFields, conditionIds, certificateStatusIds, formatIds, subtypeIds, issueFormatIds, tagIds, tagMode, faultIds, locationId, includeSubLocations, year, activeDispositions, noPhotos, withPhotos, missingCatalogValue, variantToSettle, toReview, notOnOpenOffer, notOfferedPlatformId, excludedPlatformId, deliveryStates, includeGone, includeDisposed, multiStamp, complete, held, heldAxes, sortBy, sortDir]
  );

  const yearFacetFilters: InventoryYearFacetFilters = useMemo(
    () => ({
      areaIds: filterAreaIds,
      search: search || undefined,
      catalogVendorId: parsedCatalog.vendorId ?? undefined,
      catalogNumber: parsedCatalog.number || undefined,
      catalogScope: sentCatalogScope,
      searchFields: narrowedSearchFields,
      conditionIds: conditionIds.length > 0 ? conditionIds : undefined,
      certificateStatusIds:
        certificateStatusIds.length > 0 ? certificateStatusIds : undefined,
      formatIds: formatIds.length > 0 ? formatIds : undefined,
      subtypeIds: subtypeIds.length > 0 ? subtypeIds : undefined,
      issueFormatIds: issueFormatIds.length > 0 ? issueFormatIds : undefined,
      tagIds: tagIds.length > 0 ? tagIds : undefined,
      tagMode: tagIds.length > 0 ? tagMode : undefined,
      faultIds: faultIds.length > 0 ? faultIds : undefined,
      locationId: locationId || undefined,
      locationExact: locationId && !includeSubLocations ? true : undefined,
      goal,
      inCollection: activeDispositions.has("inCollection") || undefined,
      forSale: activeDispositions.has("forSale") || undefined,
      forTrade: activeDispositions.has("forTrade") || undefined,
      noPhotos: noPhotos || undefined,
      withPhotos: withPhotos || undefined,
      missingCatalogValue: missingCatalogValue || undefined,
      variantToSettle: variantToSettle || undefined,
      toReview: toReview || undefined,
      notOnOpenOffer: notOnOpenOffer || undefined,
      notOfferedPlatformId: notOfferedPlatformId || undefined,
      excludedPlatformId: excludedPlatformId || undefined,
      deliveryStates: deliveryStates.length > 0 ? deliveryStates : undefined,
      includeGone: includeGone || undefined,
      includeDisposed: includeDisposed || undefined,
      multiStamp,
      complete,
      held,
      heldAxes,
    }),
    [goal, filterAreaIds, search, parsedCatalog, sentCatalogScope, narrowedSearchFields, conditionIds, certificateStatusIds, formatIds, subtypeIds, issueFormatIds, tagIds, tagMode, faultIds, locationId, includeSubLocations, activeDispositions, noPhotos, withPhotos, missingCatalogValue, variantToSettle, toReview, notOnOpenOffer, notOfferedPlatformId, excludedPlatformId, deliveryStates, includeGone, includeDisposed, multiStamp, complete, held, heldAxes]
  );

  const { data: yearFacets, isLoading: yearsLoading } = useItemYears(
    collectionId,
    yearFacetFilters
  );

  // The area rail's counts (#843): the year facets' filter set one axis over — the year stays in,
  // the area selection drops out, so a row says what selecting it would list. Spread from the year
  // filters rather than restated, so a filter added to one rail cannot be forgotten on the other.
  const areaFacetFilters: InventoryAreaFacetFilters = useMemo(() => {
    const rest: InventoryYearFacetFilters = { ...yearFacetFilters };
    delete rest.areaIds;
    return { ...rest, year: year || undefined };
  }, [yearFacetFilters, year]);

  const { data: areaFacets } = useItemAreaFacets(collectionId, areaFacetFilters);

  // The copies whose stamp is filed in no area (#1401), the facet's `NO_AREA` row — offered on the
  // rail only when there are some, or when the list is already narrowed to them.
  const noAreaCount = areaFacets?.find((f) => f.areaId === NO_AREA)?.count ?? 0;
  const noAreaEntry =
    noAreaCount > 0 || filterAreaId === NO_AREA
      ? {
          label: "No area",
          title: "Copies whose stamp is filed in no area",
          count: noAreaCount,
          selected: filterAreaId === NO_AREA,
          onSelect: () => handleNavigateFilter(NO_AREA),
        }
      : undefined;

  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);

  // The open wants a freshly added copy could satisfy (#532; ADR-0032 §7). Raised after the add
  // dialog has closed, and never on an edit — an edit is not a copy arriving.
  const [wantReview, setWantReview] = useState<{
    copies: ArrivingCopy[];
    matches: WantMatchForCopy[];
  } | null>(null);

  // Per-area vendor maps + area names for the quick-price dialog (#228), resolved once here so the
  // dialog can format catalog numbers identically to the rows (mirrors the purchase intake view).
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      // Both, in the same breath (#325/#693). A cleared filter leaves the URL, so remembering it
      // here — with the update's own `""` winning over what is stored — is what makes switching a
      // filter off stick rather than being read straight back on the next render.
      rememberFilters(updates);
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/inventory${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams, rememberFilters]
  );

  function handleNavigateFilter(areaId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    // "all" sentinel (not delete) so an explicit "all areas" is distinguishable
    // from an absent param that falls back to the store (#143).
    params.set("areaId", areaId ?? "all");
    const qs = params.toString();
    router.push(`/c/${collectionSlug}/inventory${qs ? `?${qs}` : ""}`);
  }

  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, isLoading } =
    useInventoryItemsInfinite(collectionId, filters, flatList);
  const groupsQuery = useCopyGroupsInfinite(collectionId, filters, axes, groupDuplicates);
  const locationGroupsQuery = useLocationGroupsInfinite(
    collectionId,
    filters,
    locationGroupBy ?? "location",
    !!locationGroupBy
  );
  const issueGroupsQuery = useIssueGroupsInfinite(collectionId, filters, groupIssues);
  // The holdings bar counts exactly what the list is showing (#151), and since #692 that is the
  // filtered set whatever the grouping mode: no mode narrows the copies on its own any more, so
  // there is nothing left here to re-narrow with.
  const { data: holdingsTotal } = useHoldingsValuation(collectionId, filters);
  // How many copies the filter holds (#845) — the figure the summary bar states and the
  // cursor-paginated list can never know about itself.
  const { data: itemCount } = useItemCount(collectionId, filters);

  const allCopies = useMemo(
    () => data?.pages.flatMap((p) => p.items) ?? [],
    [data]
  );
  const allGroups = useMemo(
    () => groupsQuery.data?.pages.flatMap((p) => p.groups) ?? [],
    [groupsQuery.data]
  );
  const allLocationGroups = useMemo(
    () => locationGroupsQuery.data?.pages.flatMap((p) => p.groups) ?? [],
    [locationGroupsQuery.data]
  );
  const allIssueGroups = useMemo(
    () => issueGroupsQuery.data?.pages.flatMap((p) => p.groups) ?? [],
    [issueGroupsQuery.data]
  );
  // The multi-stamp bucket (#748) of whichever grouping sets the carriers apart — duplicates and
  // issue, both of which would otherwise file a piece under its leading stamp. It rides on the last
  // page, so it appears once the groups before it have all loaded, and only while that grouping is
  // the one in force.
  const multiStampGroup = useMemo(() => {
    const pages = groupDuplicates
      ? groupsQuery.data?.pages
      : groupIssues
        ? issueGroupsQuery.data?.pages
        : undefined;
    return pages?.find((p) => p.multiStampGroup)?.multiStampGroup ?? null;
  }, [groupDuplicates, groupIssues, groupsQuery.data, issueGroupsQuery.data]);
  // The issues on screen, asked for in one go (#594). The issue-less group is left out: it is a
  // bucket of copies, not a set that can be complete.
  const issueGroupIds = useMemo(
    () => allIssueGroups.map((g) => g.issueId).filter((id): id is string => id !== null),
    [allIssueGroups]
  );
  const { data: issueGroupCompleteness } = useIssueGroupCompleteness(
    collectionId,
    filters,
    issueGroupIds,
    groupIssues
  );

  // Which group rows are open (#538). One state for all three groupings — exactly one is ever on
  // screen, and keying it on `groupMode` is what drops it when the list becomes a different list.
  // Held at the panel so the Expand all / Collapse all control can speak for the whole list, the
  // call `useCardExpansion` (#382) makes for the lot / set cards on the detail screens.
  const groupKeys = useMemo(
    () =>
      (groupDuplicates
        ? allGroups
        : locationGroupBy
          ? allLocationGroups
          : groupIssues
            ? allIssueGroups
            : []
      )
        .map((g) => g.key)
        // The bucket is a group like any other to Expand all / Collapse all.
        .concat(multiStampGroup ? [MULTI_STAMP_GROUP_KEY] : []),
    [
      groupDuplicates,
      locationGroupBy,
      groupIssues,
      allGroups,
      allLocationGroups,
      allIssueGroups,
      multiStampGroup,
    ]
  );
  const groupExpansion = useGroupExpansion(groupKeys, groupMode);

  /*
   * Multi-select (#373).
   *
   * **A filter change no longer throws the selection away** (#1021). Until then the selection was
   * keyed on the filter set and reset during render, and the reason was written down beside it:
   *
   * > *"The selection is keyed on the filter set and reset when it changes (adjusted during render,
   * > never a `setState` in an effect): a selection surviving a filter change would act on copies
   * > no longer on screen."*
   *
   * **That reasoning is superseded rather than overruled, and the distinction is the whole of this
   * change (2026-09-10).** Its fear was precise and it was right at the time — a surviving
   * selection *would* have acted on copies no longer on screen. Under the rule the user chose that
   * day it cannot: the bar counts and acts on the ticked rows **in view**, so the hazard the reset
   * existed to prevent is gone, and what the reset was still costing was the whole selection every
   * time a chip was pressed. The rule and what it rejects are in
   * [`ui-patterns.md`](../../../../../docs/agents/ui-patterns.md); it is the same rule the
   * card-scans strip took in #1020. **A later reader finding a selection that survives a filter
   * change is meant to find this paragraph** — the hazard was known, and it is handled by the
   * narrowing below and not by ignoring it.
   *
   * It holds the **copies themselves**, not their ids: grouping (#398) ticks copies loaded by a
   * group's own member query, and there is no flat page here to resolve those ids against.
   */
  const filterSignature = JSON.stringify(filters);
  const [selection, setSelection] = useState<Map<string, ItemListItem>>(() => new Map());
  const selectedIds = useMemo(() => new Set(selection.keys()), [selection]);
  /** Every ticked copy, filter or no filter — what the bar counts *from*, and never what an action
   * is handed. */
  const selectedCopies = useMemo(() => [...selection.values()], [selection]);
  const toggleSelected = useCallback((item: ItemListItem) => {
    setSelection((prev) => {
      const items = new Map(prev);
      if (items.has(item.id)) items.delete(item.id);
      else items.set(item.id, item);
      return items;
    });
  }, []);
  const setManySelected = useCallback((batch: ItemListItem[], selected: boolean) => {
    setSelection((prev) => {
      const items = new Map(prev);
      for (const item of batch) {
        if (selected) items.set(item.id, item);
        else items.delete(item.id);
      }
      return items;
    });
  }, []);
  /**
   * **Every copy matching the filters, taken from the bar** (#2538) — the copies the collector
   * extended a select-all to, and the filter set they matched under.
   *
   * This is the one place a bulk action reaches rows that are not drawn, and it is the collector's
   * own explicit act: the bar named the count before it was taken and names it after. They count as
   * *in view* below **while the filters are the ones they were taken under**; a change of filters
   * does to them what it does to any selection (#1021), hiding the ones the new filters do not
   * show, and nothing grows or shrinks the set by itself. It is the copies that matched **when it
   * was taken**.
   */
  const [matched, setMatched] = useState<{ sig: string; ids: readonly string[] } | null>(null);
  /** Clearing is the collector's own act and clears **everything**, rows the filter is hiding
   * included — unticking only what is on screen would empty the bar and leave ticks standing that
   * nothing on screen could then reach. The bar's hint says so while any are hidden. */
  const clearSelection = useCallback(() => {
    setSelection(new Map());
    setMatched(null);
  }, []);

  /**
   * The ticked copies **in view** — what the bar counts, labels and acts on (#1021).
   *
   * *In view* cannot be a predicate here the way it is on the scans strip: these filters are
   * resolved server-side, so nothing on the client can ask whether a copy ticked ten minutes ago
   * still matches a search or an area subtree. What the screen can say is which rows it holds, and
   * that is the same answer from the other end — the flat pages it has loaded, plus the members
   * each group row has fetched. `use-rows-in-view.ts` carries what that includes, what it
   * deliberately does not (a fold is not a filter), and the one thing it cannot see.
   */
  const { inView: reportedRows, register: registerRowsInView } = useRowsInView(filterSignature);
  const copiesInView = useMemo(
    // The flat list needs no reporter — its pages are right here. In a grouped mode the flat query
    // is disabled and this is empty, so the two halves never double-count. The copies a select-all
    // was extended to (#2538) join them under the filters they were taken under.
    () =>
      rowsInView([
        allCopies.map((c) => c.id),
        [...reportedRows],
        matched && matched.sig === filterSignature ? matched.ids : [],
      ]),
    [allCopies, reportedRows, matched, filterSignature]
  );
  const selectedInView = useMemo(
    () => selectionInView(selectedCopies, copiesInView),
    [selectedCopies, copiesInView]
  );
  /** Ticked, and hidden by the filter. The figure the bar's second line is about. */
  const hiddenSelectedCount = selectedCopies.length - selectedInView.length;

  /*
   * **Select all** (#2538), two steps as in Gmail. The header box over the rows ticks what is
   * **loaded on screen** — the flat list's pages, or every loaded group by the rule its own box
   * follows (#398), outliers left out. Then, while it is ticked and more copies match than are
   * ticked, the bar offers to extend to **every copy matching the filters**, naming the count; the
   * pure half is `lib/select-all.ts`.
   */
  const groupSelect = useGroupSelectStates(
    `${filterSignature}|${groupMode}|${groupDuplicates ? JSON.stringify(axes) : ""}`
  );
  const [selectAllRequest, setSelectAllRequest] = useState({ nonce: 0, select: true });
  const loadedSelectableCopies = useMemo(
    () => allCopies.filter((c) => c.disposedAt == null),
    [allCopies]
  );
  const headerBox = flatList
    ? flatHeaderBoxState(
        loadedSelectableCopies.map((c) => c.id),
        selectedIds
      )
    : groupedHeaderBoxState(groupSelect.states);
  const setHeaderBox = (next: boolean) => {
    if (!next) {
      // Unticking it clears the selection — all of it, as *Clear* does, and every group still
      // walking its pages for an earlier request is told to stop.
      clearSelection();
      if (!flatList) setSelectAllRequest((r) => ({ nonce: r.nonce + 1, select: false }));
      return;
    }
    if (flatList) setManySelected(loadedSelectableCopies, true);
    else setSelectAllRequest((r) => ({ nonce: r.nonce + 1, select: true }));
  };
  const { data: selectableIds } = useSelectableItemIds(
    collectionId,
    filters,
    groupDuplicates ? axes : null,
    headerBox.checked
  );
  const extendOffer = selectAllOffer({
    headerChecked: headerBox.checked,
    matchingIds: selectableIds?.ids,
    selected: selectedIds,
  });
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | undefined>();
  async function extendSelection() {
    if (extendOffer.kind !== "extend") return;
    const matchingIds = selectableIds?.ids ?? [];
    setExtending(true);
    setExtendError(undefined);
    try {
      // The rows themselves, read only now that the offer is taken — the count needed none of
      // them. In slices, so a selection of thousands is not one request.
      const { getItemListItemsAction } = await import("@/app/actions/items");
      const items: ItemListItem[] = [];
      for (let i = 0; i < extendOffer.missing.length; i += EXTEND_SLICE) {
        items.push(
          ...(await getItemListItemsAction(
            collectionId,
            extendOffer.missing.slice(i, i + EXTEND_SLICE)
          ))
        );
      }
      setManySelected(items, true);
      setMatched({ sig: filterSignature, ids: matchingIds });
    } catch {
      setExtendError("The copies could not be read. Nothing more was selected.");
    } finally {
      setExtending(false);
    }
  }
  /** Every copy the filters match is ticked, and none the filters hide — the bar says *All N*. */
  const allMatchingSelected = extendOffer.kind === "all" && hiddenSelectedCount === 0;

  // The part of the selection an **offer** can be made of — for sale, in hand, still held (the
  // composition picker's own eligibility, #164/#188/#394). Since #682 the checkbox no longer asks
  // that question, so the listing actions ask it here instead: they act on this subset and are not
  // offered at all when it is empty. Narrowing beats disabling, because the same selection is a
  // perfectly good target for the location and disposition actions beside them.
  //
  // **Over the copies in view, so the two narrowings compose rather than compete** (#1021): a copy
  // has to be on screen *and* qualify. They are different questions and the labels say so
  // separately — *in view* is what the bar's headline carries, *qualifies* is what these buttons
  // carry — because blurring them into one number would leave the collector unable to tell which
  // of the two took a copy out.
  const listableCopies = useMemo(() => selectedInView.filter(isListableCopy), [selectedInView]);
  // …and the part that can be **sold** without an offer (#2021): in stock, whatever it is kept for.
  const sellableCopies = useMemo(() => selectedInView.filter(isInStockForSale), [selectedInView]);

  // Setting a copy aside from a platform, or bringing it back (#506). No dialog on either path: it
  // is one reversible flag, and a confirmation for something the very next click can undo is noise.
  // The failure has nowhere to be shown for the same reason, so it gets the strip above the list.
  const [exclusionError, setExclusionError] = useState<string | undefined>();
  const applyPlatformExclusion = useCallback(
    (items: ItemListItem[], platformId: string, excluded: boolean, clearAfter: boolean) => {
      startTransition(async () => {
        const { setItemPlatformExclusionAction } = await import("@/app/actions/items");
        const result = await setItemPlatformExclusionAction(
          collectionId,
          items.map((i) => i.id),
          platformId,
          excluded
        );
        if (result.status === "error") {
          setExclusionError(result.message);
          return;
        }
        setExclusionError(undefined);
        invalidateList(collectionId);
        // A selection that has been dealt with is left ticked only long enough to invite doing it
        // twice; a single row's toggle never touched the selection, so it leaves it alone.
        if (clearAfter) clearSelection();
      });
    },
    [collectionId, invalidateList, clearSelection]
  );
  /* ── Quick offer mode (#537) ───────────────────────────────────────────────────────────────────
   * A listing pass over many near-identical copies: the platform is set once in the bar, and every "Add to new offer" from then on creates the offer without the create
   * dialog. Not persisted, deliberately — see `QuickOfferBar`: a mode that skips a confirmation must
   * never be in force on a screen the collector has just opened.
   */
  const [quickOffer, setQuickOffer] = useState(false);
  const [quickPlatformId, setQuickPlatformId] = useState("");
  const [quickCreated, setQuickCreated] = useState(0);
  const [quickError, setQuickError] = useState<string | undefined>();
  const { invalidateAll: invalidateOffers } = useInvalidateOffers();
  const quickPlatform = useMemo(
    () => offerPlatforms.find((p) => p.id === quickPlatformId) ?? null,
    [offerPlatforms, quickPlatformId]
  );
  // On Facebook every offer is in a group (#1663), picked in the bar beside the platform.
  const quickFacebook = useFacebookGroupChoice(collectionId, quickPlatformId);
  const { choice: quickFacebookChoice, remember: rememberQuickFacebook } = quickFacebook;
  // Armed only once the bar carries a platform that can actually take an offer: its currency is
  // fixed at the platform (#196) and choosing one belongs in the create form, so a platform without
  // one falls back to the ordinary dialog rather than failing per click — and so does Facebook until
  // the bar names the group.
  const quickOfferActive =
    quickOffer &&
    !!quickPlatform?.platformCurrency &&
    !quickFacebook.loading &&
    quickFacebook.missing === null;

  /** Create one offer from `items`, seeded with them, on the bar's platform (#537), Preparing (#2322).
   * `perCopy` splits several copies into one single-copy set each — the same packaging choice the
   * dialog's footer carries, made here by which button was pressed (#497). No price and no URL: the
   * pass is about getting the listings *made*, and both land on the offer's own screen afterwards. */
  const createQuickOffer = useCallback(
    (items: ItemListItem[], perCopy: boolean) => {
      if (!quickPlatform) return;
      setQuickError(undefined);
      startTransition(async () => {
        const formData = new FormData();
        formData.set("platformId", quickPlatform.id);
        // On Facebook, the bar's group and the closing time it gives (#1663).
        const facebook = quickFacebookChoice();
        if (facebook.facebookGroupId) formData.set("facebookGroupId", facebook.facebookGroupId);
        if (facebook.endsAt) formData.set("endsAt", facebook.endsAt);
        const { createOfferAction } = await import("@/app/actions/offers");
        const created = await createOfferAction(
          collectionId,
          formData,
          items.map((i) => i.id),
          perCopy && items.length > 1
        );
        if (created.status !== "success") {
          setQuickError(created.message);
          return;
        }
        rememberPlatform(quickPlatform.id);
        rememberQuickFacebook();
        setQuickCreated((n) => n + 1);
        invalidateOffers(collectionId);
        invalidateList(collectionId);
        // Same rule as every other bulk act on this list: what has been dealt with is unticked, so
        // the next press of the same button cannot list it twice.
        clearSelection();
      });
    },
    [
      quickPlatform,
      quickFacebookChoice,
      rememberQuickFacebook,
      collectionId,
      rememberPlatform,
      invalidateOffers,
      invalidateList,
      clearSelection,
    ]
  );

  // The stamp × condition conflict for the selection (#513, narrowed by #732): live offers on the
  // platform in scope that already list a set of exactly these stamps in exactly these conditions
  // — the entry Colnect refuses a second of. A partial overlap is not one: listing one stamp out
  // of a listed series is its own entry on the marketplace, and warning about it would fire on an
  // ordinary, correct action.
  // Only asked while a platform *is* in scope (#506's shared reading of the platform filter): a
  // collision is always a collision on some platform, and with none named there is no listing being
  // planned to warn about.
  // Asked of the **listable** copies only (#682): a copy that is not for sale or not in hand is
  // going nowhere near an offer, so it can collide with none.
  const listableIdList = useMemo(() => listableCopies.map((c) => c.id), [listableCopies]);
  const { data: selectionCollisions = [] } = useStampConditionCollisions(
    collectionId,
    listableIdList,
    scopedPlatform?.id ?? null,
    listableIdList.length > 0
  );
  // The offer the bar's shortcut points at: the one accounting for the most of the selection, which
  // is how `findStampConditionCollisions` already orders them.
  const collisionOffer = selectionCollisions[0];

  // Whether the whole selection is already set aside from the platform in scope — which is what the
  // bulk button offers to undo. "All of them", not "any": with a mixed selection the useful action
  // is still to set the rest aside, and the excluded ones absorb it as a no-op.
  const selectionExcluded =
    !!scopedPlatform &&
    selectedInView.length > 0 &&
    selectedInView.every((c) => c.excludedPlatformIds.includes(scopedPlatform.id));

  /**
   * Ask the want list what a copy that has just **arrived** could satisfy, and put the review up if
   * anything does (#532; ADR-0032 §7).
   *
   * The action only hands a copy over when it reached the collector's hands — added already
   * delivered, or edited into `delivered` from a state that was not — so this needs no test of its
   * own for *when*. Only raised when something matches: a review with nothing in it is a dialog
   * that says "no news".
   */
  async function raiseWantReview(copy: ArrivingCopy | undefined) {
    if (!copy) return;
    const { findWantsSatisfiedByAction } = await import("@/app/actions/wants");
    const matches = await findWantsSatisfiedByAction(collectionId, [copy]);
    if (matches.length > 0) setWantReview({ copies: [copy], matches });
  }

  function closeDialog() {
    if (!isPending) {
      setDialog({ kind: "none" });
      setActionError(undefined);
    }
  }

  function handleSuccess() {
    setDialog({ kind: "none" });
    setActionError(undefined);
    invalidateList(collectionId);
    // The stamp edit reached from a row lands here, and a copy write moves the copies-held badge
    // the Stamps list draws — both stale the catalogue side (#918).
    void invalidateStampsAndIssues(collectionId);
    // What was picked has been dealt with; leaving it ticked invites doing it twice.
    clearSelection();
  }

  // Confirmation toasts (#541). This list groups, filters and hides in more ways than any other —
  // by area, by location, by duplicate group, by delivery state — so a saved copy routinely lands
  // somewhere the collector is not looking, and a disposed one leaves the view entirely.
  const { toast } = useToast();

  // The collector's *Confirm* on what the agent API wrote (#2985) — the ticked copies in view that
  // carry the marker, through the one door that takes it off.
  const reviewCopies = useMemo(() => selectedInView.filter((c) => c.apiReview), [selectedInView]);
  const confirmReviews = useCallback(
    (items: ItemListItem[]) => {
      startTransition(async () => {
        const { confirmCopyApiReviewsAction } = await import("@/app/actions/purchases");
        const result = await confirmCopyApiReviewsAction({ itemIds: items.map((i) => i.id) });
        if (result.status === "error") {
          toast({ message: result.message, tone: "error" });
          return;
        }
        toast({ message: `${items.length === 1 ? "1 copy" : `${items.length} copies`} confirmed` });
        invalidateList(collectionId);
        clearSelection();
      });
    },
    [collectionId, invalidateList, clearSelection, toast]
  );

  const listLoading = groupDuplicates
    ? groupsQuery.isLoading
    : locationGroupBy
      ? locationGroupsQuery.isLoading
      : groupIssues
        ? issueGroupsQuery.isLoading
        : isLoading;
  const listEmpty = groupDuplicates
    ? allGroups.length === 0 && !multiStampGroup
    : locationGroupBy
      ? allLocationGroups.length === 0
      : groupIssues
        ? allIssueGroups.length === 0 && !multiStampGroup
        : allCopies.length === 0;

  // A `#123` search (#2136) is one copy, so an empty answer is worth explaining: the copy does not
  // exist, or the filters — the default that hides sold and written-off copies among them — hide
  // it. Read only once the list has come back empty, and whatever the grouping.
  const onlyItemNo = parseItemNoOnlySearch(readQuotedSearch(search).text);
  const { data: copyBehindFilters } = useCopyByNumber(
    collectionId,
    onlyItemNo,
    !listLoading && listEmpty
  );
  // Until the lookup answers (or if it fails) the list says what it says for any search.
  const explainOnlyItemNo = onlyItemNo !== null && copyBehindFilters !== undefined;

  // **Every copy still held is selectable** (#682). It used to be the offer picker's own
  // eligibility — for sale and in hand (#164/#188) — because listing was the only thing a selection
  // was for; filing a batch into a location and re-flagging one are about exactly the copies that
  // test excludes, and a checkbox that appears only on stock would have put the collection's own
  // copies out of reach of the two actions written for them. A **disposed** copy still gets none
  // (#394): it is not there to be moved or re-flagged, and its row says so.
  /**
   * What the selection can be told to do, as **one array** (#991): the bar draws it as buttons and a
   * ticked row's gutter draws it as a menu, so a bulk action added to `buildSelectionActions` is on
   * both without a second edit — and on every grouping, since the menu rides on `copySelection`.
   */
  const selectionActions = useMemo(
    () =>
      buildSelectionActions({
        inView: selectedInView.length,
        listable: listableCopies.length,
        sellable: sellableCopies.length,
        toReview: reviewCopies.length,
        collision: collisionOffer
          ? {
              offerRef: formatEntityNo(collisionOffer.offerNo),
              offerLabel: collisionOffer.offerLabel,
              platformName: collisionOffer.platformName,
            }
          : null,
        exclusion: scopedPlatform
          ? { platformName: scopedPlatform.name, excluded: selectionExcluded }
          : null,
        quickOffer:
          quickOfferActive && quickPlatform
            ? { platformName: quickPlatform.name }
            : null,
        isPending,
        on: {
          bulkEdit: () => setDialog({ kind: "bulkEdit", items: selectedInView }),
          setExclusion: (excluded) => {
            if (scopedPlatform)
              applyPlatformExclusion(selectedInView, scopedPlatform.id, excluded, true);
          },
          newOffer: (packaging) =>
            quickOfferActive
              ? createQuickOffer(listableCopies, packaging === "per-copy")
              : setDialog({ kind: "addToNewOffer", items: listableCopies, packaging }),
          addToOffer: () => setDialog({ kind: "addToOffer", items: listableCopies }),
          sell: () => setDialog({ kind: "sell", items: sellableCopies }),
          collage: () => setDialog({ kind: "collage", itemIds: selectedInView.map((c) => c.id) }),
          photoScale: () =>
            setDialog({ kind: "photoScale", itemIds: selectedInView.map((c) => c.id) }),
          confirmReview: () => confirmReviews(reviewCopies),
          addToCollisionOffer: () => {
            if (collisionOffer)
              setDialog({
                kind: "addToOffer",
                items: listableCopies,
                targetOfferId: collisionOffer.offerId,
              });
          },
        },
      }),
    [
      selectedInView,
      listableCopies,
      sellableCopies,
      collisionOffer,
      scopedPlatform,
      selectionExcluded,
      quickOfferActive,
      quickPlatform,
      isPending,
      applyPlatformExclusion,
      createQuickOffer,
      reviewCopies,
      confirmReviews,
    ]
  );
  const selectionMenu = useMemo(
    () => ({
      label: `Actions for the ${selectedInView.length} selected cop${
        selectedInView.length === 1 ? "y" : "ies"
      }`,
      actions: selectionMenuActions(selectionActions),
    }),
    [selectionActions, selectedInView.length]
  );

  const copySelection = useMemo(
    () => ({
      selected: selectedIds,
      onToggle: toggleSelected,
      onSetMany: setManySelected,
      isEligible: (item: ItemListItem) => item.disposedAt == null,
      // What a group is putting on screen (#1021), so the bar can count and act on the ticked rows
      // in view. Rides on the selection because that is the prop already reaching all three
      // grouped branches; the flat list needs none.
      onRowsInView: registerRowsInView,
      // The gutter shortcut to the bar (#991), on the same prop for the same reason.
      menu: selectionMenu,
      // The header box speaking to every loaded group, and the groups answering it (#2538).
      selectAllRequest,
      onGroupSelectState: groupSelect.report,
    }),
    [
      selectedIds,
      toggleSelected,
      setManySelected,
      registerRowsInView,
      selectionMenu,
      selectAllRequest,
      groupSelect.report,
    ]
  );

  // The row `⋮` menu (#125), built once and given to **every** branch below — the flat list and all
  // three groupings alike (#516). A grouping decides what a copy is listed under; it has never been
  // a reason for the copy to offer fewer actions, and the grouped branches passing `readOnly` is
  // exactly how the menu went missing the moment one was switched on.
  const rowActions: CopyRowActions = useMemo(
    () => ({
      onEdit: (it) => setDialog({ kind: "edit", item: it }),
      onEditStamp: (it) => setDialog({ kind: "editStamp", item: it }),
      onIdentify: (it) => setDialog({ kind: "identify", item: it }),
      onViewHistory: (it) => setDialog({ kind: "history", item: it }),
      onDelete: (it) => setDialog({ kind: "delete", item: it }),
      onAddToOffer: (it) => setDialog({ kind: "addToOffer", items: [it] }),
      // In quick offer mode (#537) this is the whole act: one click, one offer, no dialog.
      onAddToNewOffer: (it) =>
        quickOfferActive
          ? createQuickOffer([it], false)
          : setDialog({ kind: "addToNewOffer", items: [it] }),
      // …and the entry says so, since a menu that reads the same in both modes would be the only
      // thing on screen not admitting which one is in force.
      quickOffer:
        quickOfferActive && quickPlatform
          ? { platformName: quickPlatform.name }
          : undefined,
      onViewOffers: (it) => setDialog({ kind: "viewOffers", item: it }),
      onShowIssueCopies: (issue) => updateParams(showIssueCopiesUpdate(issue.id)),
      purchaseHref: (it) =>
        it.purchase ? `/c/${collectionSlug}/purchases/${it.purchase.id}?lot=${it.lotId}` : null,
      onDispose: (it) => setDialog({ kind: "dispose", item: it }),
      onRestore: (it) => setDialog({ kind: "restore", item: it }),
      onRecordReplacement: (it, side) => setDialog({ kind: "replacement", item: it, side }),
      exclusionPlatform: scopedPlatform,
      onSetPlatformExclusion: (it, platformId, excluded) =>
        applyPlatformExclusion([it], platformId, excluded, false),
      onSetCatalogPrice: (it) => setDialog({ kind: "quickPrice", item: it }),
    }),
    [
      collectionSlug,
      updateParams,
      scopedPlatform,
      applyPlatformExclusion,
      quickOfferActive,
      quickPlatform,
      createQuickOffer,
    ]
  );

  // Everything this screen's own reset can put back (#733) — deliberately *not* the area or the
  // year, which `use-collection-filter-store` shares with the Stamps and Wants lists (#143): a reset
  // here that silently re-shaped two other screens would be a bigger act than the button says.
  const hasResettableFilters =
    !!search ||
    !!issueId ||
    conditionIds.length > 0 ||
    certificateStatusIds.length > 0 ||
    formatIds.length > 0 ||
    subtypeIds.length > 0 ||
    issueFormatIds.length > 0 ||
    tagIds.length > 0 ||
    faultIds.length > 0 ||
    !!locationId ||
    noPhotos ||
    withPhotos ||
    missingCatalogValue ||
    variantToSettle ||
    toReview ||
    notOnOpenOffer ||
    !!notOfferedPlatformId ||
    !!excludedPlatformId ||
    deliveryStates.length > 0 ||
    includeGone ||
    includeDisposed ||
    !!multiStamp ||
    !!complete ||
    !!held ||
    activeDispositions.size > 0;

  // The empty state asks a wider question — "is anything narrowing this list" — and the year is
  // narrowing it whoever set it.
  const hasActiveFilters = hasResettableFilters || !!year;

  // One write through the single `updateParams` funnel (#693): naming every key with `""` is what
  // clears the *remembered* set too, since a filter cleared to nothing leaves the URL and a key not
  // named in the update would be read straight back out of storage. The platform worklist keeps its
  // own stored value (#275), so it is cleared beside them. The applied preset goes with them
  // (#2534), whatever it held — the sort and the grouping it may carry stay on screen.
  const detachPreset = useDetachListPreset(collectionId, COPIES_VIEW.list);
  const resetFilters = useCallback(() => {
    detachPreset();
    rememberNotOfferedPlatform("");
    updateParams({
      ...Object.fromEntries(REMEMBERED_FILTER_KEYS.map((key) => [key, ""])),
      search: "",
      [ISSUE_FILTER_PARAM]: "",
      notOfferedPlatform: "",
      excludedPlatform: "",
    });
  }, [detachPreset, updateParams, rememberNotOfferedPlatform]);

  // A piece has no condition to price (#2383); its row prices its stamps instead.
  const quickPriceSubject = dialog.kind === "quickPrice" ? conditioned(dialog.item) : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: "1rem" }}>
      {/* Header: the holdings summary, alone. The screen's actions used to sit beside it and
          are in the filter bar now (#847), where the Offers screen has kept its own — the controls
          were spread across the width, and using two of them in a row was a trip across the
          window. */}
      <HoldingsSummaryBar
        total={holdingsTotal}
        storageKey={`stamporama:inventory:summaryExpanded:${collectionId}`}
        itemCount={itemCount?.count}
      />

      {/* Sidebar + list, mirroring the stamps list layout (#106) */}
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
        <ListFilterSidebar
          goalFilterCollectionId={collectionId}
          areas={areas}
          filterAreaId={filterAreaId}
          onNavigateArea={handleNavigateFilter}
          areaExtraEntry={noAreaEntry}
          areaFacets={areaFacets}
          quickAddCollectionId={collectionId}
          yearFacets={yearFacets}
          yearsLoading={yearsLoading}
          selectedYear={railYear || null}
          onSelectYear={(y) => updateParams({ year: y ?? "all", decade: "" })}
          yearSpan={decade !== null ? { label: `${decade}–${decade + 9}`, from: decade, to: decade + 9 } : null}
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
          {/* Toolbar: shared search + sort, inventory-specific filters as children */}
          <ListToolbar
            presets={<ListPresetsControl collectionId={collectionId} spec={COPIES_VIEW} />}
            search={search}
            onSearchChange={(v) => updateParams({ search: v })}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={(sb, sd) => {
              persistSort(sb as ItemSortBy, sd);
              updateParams({ sortBy: sb, sortDir: sd });
            }}
            sortOptions={COPY_LIST_SORT_OPTIONS}
            /* Not removed under the duplicate grouping, greyed with the reason on it (#868) — its
               groups bring their own total order, and a control that disappears on a pick takes its
               width off the bar and its explanation with it. Under the filing and issue groupings it
               orders the copies inside each group (#2300). */
            sortDisabledReason={copyGroupingSortReason(effectiveGroupMode)}
            /* The bar's order is the user's (#846) and it ends *grouping, sorting* — so the sort
               control follows the filters rather than sitting between the search box and the first
               of them, where it read as one more way of narrowing the list. */
            sortLast
            /* Shorter than the 20rem default (#846). This box is a lookup one finishes, not a way
               of working — it is the one control here that is never left set — and on a row
               carrying eleven others its width was the cheapest to give back. */
            searchMaxWidth="13rem"
            /* A copy's own number (#2136): `#123` finds that copy alone, where a bare `123` is a
               catalogue number too. */
            searchPlaceholder="Search… or #123"
            /* The fields that box matches (#2238); `#123` stays the copy number whatever is ticked. */
            searchFields={
              <SearchFieldsControl
                fields={COPY_SEARCH_FIELDS}
                ticked={searchFields.ticked}
                onChange={searchFields.setTicked}
              />
            }
            /* The catalogues a number is searched in (#2529), while that is one of the fields. */
            searchCatalogScope={searchFields.ticked.includes("catalogNumber")}
            /* The screen's actions, trailing the filters as they do on Offers (#847) — the
               arrangement is followed rather than re-invented, and the primary one is filled for
               the same reason it is there. They are what the screen *does*, so they are one group
               apart from the eleven controls that narrow it, and the row's answer to running out
               of width is the Offers one too: the filter half shrinks and wraps within itself
               first, and only once that is exhausted does this group drop to a line of its own,
               still right-aligned. */
            actions={
              <>
                {/* Quick offer mode (#537). Offered only where there is a platform to list on.
                    Switching it on seeds the platform from the same signal the create dialog uses:
                    the worklist filter, else the last platform listed on. */}
                {offerPlatforms.length > 0 && (
                  <Tooltip content="Set the platform and status once, then every “Add to new offer” creates the offer on the spot — for listing many copies in one pass.">
                    <button
                      type="button"
                      onClick={() => {
                        if (quickOffer) {
                          setQuickOffer(false);
                          return;
                        }
                        setQuickPlatformId(
                          (prev) => prev || preferredPlatform?.id || offerPlatforms[0]?.id || ""
                        );
                        setQuickCreated(0);
                        setQuickError(undefined);
                        setQuickOffer(true);
                      }}
                      style={{
                        ...FILTER_CONTROL_STYLE,
                        cursor: "pointer",
                        flexShrink: 0,
                        // Weight and border width are held constant across the two states: this is
                        // a button one presses and unpresses, and a label that thickens on click
                        // re-lays the whole row out under the cursor. Only the colours say which
                        // state it is in.
                        fontWeight: 600,
                        color: quickOffer ? "var(--color-accent)" : "var(--color-text-secondary)",
                        borderColor: quickOffer ? "var(--color-accent)" : "var(--color-border-strong)",
                        background: quickOffer ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
                      }}
                    >
                      <Icon name="newOffer" size="sm" /> Quick offer mode
                    </button>
                  </Tooltip>
                )}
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
                    flexShrink: 0,
                  }}
                >
                  Add copy
                </button>
              </>
            }
            /* Both of the list's banners, as rows of the pinned block, so they stay put while the
               rows scroll under them. Quick offer mode's parameters go **first** (#537/#848) — the
               only thing on screen saying a click will now list something without asking — because
               quick offer is the mode you are in and the selection is what you are doing inside
               it.

               Each pushes the list down when it arrives, and for the selection bar that is a
               deliberate step back (#885): it had a mechanism that held the rows still, it worked
               only on a list long enough to scroll, and a screen that jumps or not depending on how
               many rows are on it is worse to work with than one that always jumps. The reasoning
               and both rejected mechanisms are on `ListToolbar`'s `footer` prop; the redesign that
               is expected to settle it properly is #849. */
            footer={
              <>
                {quickOffer && (
                  <QuickOfferBar
                    platforms={offerPlatforms}
                    platformId={quickPlatformId}
                    onPlatformIdChange={setQuickPlatformId}
                    facebook={quickFacebook}
                    created={quickCreated}
                    error={quickError}
                    isPending={isPending}
                    generateScope={
                      selectedInView.length > 0
                        ? `the ${selectedInView.length} ticked cop${selectedInView.length === 1 ? "y" : "ies"} in view`
                        : "every copy the list's filters show"
                    }
                    onGenerate={() => {
                      if (!quickPlatform) return;
                      setDialog({
                        kind: "generateOffers",
                        platformId: quickPlatform.id,
                        platformName: quickPlatform.name,
                        facebook: quickFacebook.choice(),
                        maxLotsPerPost: quickFacebook.group?.maxLotsPerPost ?? null,
                        direct: quickPlatform.platformModule === DIRECT_PLATFORM_MODULE,
                        // What the collector can see (#1021): the ticked rows in view when there are
                        // any, else the list's filters — never a copy a filter hides.
                        input:
                          selectedInView.length > 0
                            ? { kind: "ticked", itemIds: selectedInView.map((c) => c.id) }
                            : { kind: "filtered", filters: itemFilterParams(filters).toString() },
                      });
                    }}
                    onExit={() => setQuickOffer(false)}
                  />
                )}
                {/* **The bar counts and acts on the ticked copies in view** (#1021), and it is up
                    while *anything* is ticked rather than while anything is in view — with all of
                    them hidden it reads `0 of 5`, which is the only place those five are visible
                    and the only way left to clear them. A bar that vanished would leave a selection
                    nothing on screen could reach, reappearing later with nothing to explain it. */}
                {selectedCopies.length > 0 ? (
                  <div style={LIST_BANNER_STYLE}>
                    <span
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: 600,
                        color: "var(--color-accent)",
                      }}
                    >
                      {hiddenSelectedCount > 0
                        ? // The noun follows the **total**, not the number in view: `0 of 1 ticked
                          // copies` is the reachable case, and it reads as a template rather than
                          // as a sentence.
                          `${selectedInView.length} of ${selectedCopies.length} ticked cop${
                            selectedCopies.length === 1 ? "y" : "ies"
                          } in view`
                        : allMatchingSelected && extendOffer.kind === "all"
                          ? // Every copy the filters match (#2538): the count is always named, so an
                            // action over hundreds of copies is never taken unknowingly.
                            `All ${extendOffer.total} cop${extendOffer.total === 1 ? "y" : "ies"} selected`
                          : `${selectedCopies.length} cop${selectedCopies.length === 1 ? "y" : "ies"} selected`}
                    </span>
                    {/* The second step of select all (#2538): the header box ticked what is loaded,
                        and more copies match than that. Offered only while the box is ticked, so it
                        follows the act it extends. */}
                    {extendOffer.kind === "extend" && (
                      <Tooltip content="Ticks every copy the filters match, including the ones not scrolled to yet. Actions on the bar then reach all of them.">
                        <button
                          type="button"
                          onClick={() => void extendSelection()}
                          disabled={extending}
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            cursor: extending ? "wait" : "pointer",
                            fontSize: "0.8125rem",
                            fontWeight: 600,
                            color: "var(--color-accent)",
                            textDecoration: "underline",
                          }}
                        >
                          {extending
                            ? "Selecting…"
                            : `Select all ${extendOffer.total} cop${extendOffer.total === 1 ? "y" : "ies"} matching the filters`}
                        </button>
                      </Tooltip>
                    )}
                    {extendError && (
                      <span role="alert" style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>
                        {extendError}
                      </span>
                    )}
                    {/* What became of the rest, in the two terms that stop the number reading as a
                        lost selection — still ticked, and back when the filter is released. Drawn
                        only while any are hidden, so a resting bar reads exactly as it always
                        did. */}
                    {hiddenSelectedCount > 0 && (
                      <span
                        style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}
                      >
                        {hiddenSelectedCount === 1
                          ? "The other one is still ticked and comes back when the filter is released."
                          : `The other ${hiddenSelectedCount} are still ticked and come back when the filter is released.`}
                      </span>
                    )}
                    {/* Clearing is the collector's own act and reaches the hidden rows too, so the
                        hint says so while there are any. Empty content draws no bubble, which is
                        what keeps this one code path rather than two. */}
                    <Tooltip
                      content={
                        hiddenSelectedCount > 0
                          ? `Untick all ${selectedCopies.length}, including the ${hiddenSelectedCount} the filter is hiding`
                          : ""
                      }
                    >
                      <button
                        type="button"
                        onClick={clearSelection}
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          cursor: "pointer",
                          fontSize: "0.8125rem",
                          color: "var(--color-text-secondary)",
                          textDecoration: "underline",
                        }}
                      >
                        {allMatchingSelected ? "Clear selection" : "Clear"}
                      </button>
                    </Tooltip>
                    {/* The conflict this selection would create on the platform in scope (#513,
                        #732): another live offer already lists exactly these stamps in exactly these
                        conditions, and Colnect refuses a second of that entry. Stated where the
                        listing actions are, with the shortcut that resolves it — adding to that offer
                        instead of making a new one. No count of copies: the rule is all-or-nothing on
                        the whole composition, so it is always the whole selection. A warning beside
                        the buttons, never a disabled button: the collector may know exactly what they
                        are doing. */}
                    {collisionOffer && (
                      <Tooltip
                        content={selectionCollisions
                          .map((c) => `${formatEntityNo(c.offerNo)} ${c.offerLabel}`)
                          .join(" · ")}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.375rem",
                            fontSize: "0.8125rem",
                            color: "var(--color-warning)",
                          }}
                        >
                          <Icon name="warning" size="sm" />
                          This is already offered on {collisionOffer.platformName} in this condition
                        </span>
                      </Tooltip>
                    )}
                    {/* The bar's actions, drawn from the array the gutter menu is drawn from (#991).
                        The collision shortcut is prose beside the warning above; the rest are one
                        group pushed to the bar's right end. Every one of them acts on the copies
                        **in view**, which is why the array is empty when none of the ticked copies
                        are — a row of buttons acting on nothing is worse than no row (#1021). What
                        each action is and when it is offered is written in `selection-actions.ts`. */}
                    {selectionActions
                      .filter((a) => a.tone === "link")
                      .map((a) => (
                        <Tooltip key={a.key} content={a.description}>
                          <button type="button" onClick={a.onSelect} style={selectionButtonStyle(a)}>
                            {a.barLabel}
                          </button>
                        </Tooltip>
                      ))}
                    {selectionActions.some((a) => a.tone !== "link") && (
                    <div
                      style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginLeft: "auto" }}
                    >
                      {selectionActions
                        .filter((a) => a.tone !== "link")
                        .map((a) => (
                          <Tooltip key={a.key} content={a.description}>
                            <button
                              type="button"
                              disabled={a.disabled}
                              onClick={a.onSelect}
                              style={selectionButtonStyle(a)}
                            >
                              {a.icon && <Icon name={a.icon} size="sm" />} {a.barLabel}
                            </button>
                          </Tooltip>
                        ))}
                    </div>
                    )}
                  </div>
                ) : null}
              </>
            }
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.5rem",
                flex: "1 1 auto",
                minWidth: 0,
              }}
            >
              {/* The order of this bar is the user's, set in #846: search, the platform worklist,
                  delivery, disposition, condition, certificate, format, location, the spare
                  filters, grouping, sorting. It reads outward from *which copies* to *how they are
                  shown*, and the two controls that are not filters at all — the spare-filter
                  bundle and grouping — sit at the end where they cannot be mistaken for one. */}

              {/* "For sale, not yet offered on platform X" (#259): pick a platform to surface
                  for-sale copies still needing a listing there. Lists every platform
                  (not just ones with existing offers), since the point is to catch platforms
                  that haven't been used yet. Only shown once at least one platform
                  exists. */}
              {/* Beside *Not on any open offer* (#2338) the worklist has nothing to add about offers —
                  a copy on no open offer anywhere is on none on this platform — so it says so and
                  is drawn without the accent a narrowing filter wears. */}
              {offerPlatforms.length > 0 && (
                <Tooltip
                  content={
                    notOnOpenOffer && notOfferedPlatformId
                      ? "Nothing to add while Not on any open offer is on — those copies are on no open offer here either. It still keeps to the copies for sale and not kept off this platform."
                      : "Show for-sale copies with no active offer on the chosen platform — or the copies deliberately kept off it"
                  }
                >
                  <select
                    value={
                      excludedPlatformId
                        ? `${EXCLUDED_OPTION_PREFIX}${excludedPlatformId}`
                        : notOfferedPlatformId
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      const excluded = value.startsWith(EXCLUDED_OPTION_PREFIX);
                      const notOffered = excluded ? "" : value;
                      // Only the worklist choice is remembered (#275): the review of what was set
                      // aside (#506) is something one goes to look at and then leaves, and a
                      // remembered one would greet the next visit with the copies deliberately
                      // *not* being worked on.
                      rememberNotOfferedPlatform(notOffered);
                      updateParams({
                        notOfferedPlatform: notOffered,
                        excludedPlatform: excluded
                          ? value.slice(EXCLUDED_OPTION_PREFIX.length)
                          : "",
                      });
                    }}
                    /* A native `<select>` takes its width from its **widest option**, so picking
                       one does not resize it — but bolding the text does, since every option is
                       then measured in bold. Colour and border say this filter is on; the weight
                       is held constant (#868), the same call #847 already made on the quick offer
                       button one group along, and for the same reason: a label that thickens on
                       click re-lays the row out under the cursor. */
                    style={{
                      ...FILTER_CONTROL_STYLE,
                      ...(notOnOpenOffer && notOfferedPlatformId
                        ? { color: "var(--color-text-muted)", border: "1px dashed var(--color-border-strong)" }
                        : notOfferedPlatformId || excludedPlatformId
                        ? {
                            color: "var(--color-accent)",
                            border: "1px solid var(--color-accent)",
                            background: "var(--color-accent-soft)",
                          }
                        : null),
                    }}
                    aria-label="Filter by a platform's listing worklist"
                  >
                    <option value="">For sale: any platform</option>
                    {/* The two halves of one question (#506): what still needs listing there, and
                        what was deliberately taken out of that answer. One control, because the
                        second only ever exists to correct the first. */}
                    <optgroup label="Still to list">
                      {offerPlatforms.map((p) => (
                        <option key={p.id} value={p.id}>
                          Not offered on {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Set aside">
                      {offerPlatforms.map((p) => (
                        <option
                          key={p.id}
                          value={`${EXCLUDED_OPTION_PREFIX}${p.id}`}
                        >
                          Never listed on {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </Tooltip>
              )}

              {/* Delivery, disposition, condition, certificate, format, subtype, the several-stamp
                  pieces, tags, location and the spare switches — the bar the collection structure
                  screen carries too (#1401), so the two narrow the same way. */}
              <CopiesFilterControls
                collectionId={collectionId}
                conditions={conditions}
                certificateStatuses={certificateStatuses}
                formats={formats}
                subtypes={subtypes}
                locations={locations}
                locationTree={locationTree}
                deliveryStates={deliveryStates}
                activeDispositions={activeDispositions}
                conditionIds={conditionIds}
                certificateStatusIds={certificateStatusIds}
                formatIds={formatIds}
                subtypeIds={subtypeIds}
                issueFormatIds={issueFormatIds}
                multiStamp={multiStamp}
                complete={complete}
                held={held}
                tagIds={tagIds}
                tagMode={tagMode}
                faultIds={faultIds}
                locationId={locationId}
                includeSubLocations={includeSubLocations}
                setIncludeSubLocations={setIncludeSubLocations}
                spareFilters={spareFilters}
                updateParams={updateParams}
              />

              {/* Grouping (#372, #421, #424), as **one dropdown carrying its own sub-controls**
                  (#868). *Duplicates* collapses the list to one row per `stamp × condition` —
                  Colnect's own rule, since it refuses a second offer for the same stamp in the
                  same condition — *Location* and *Ref* collapse it by where the copies are filed,
                  and *Issue* by the series they belong to. Exactly one can be in effect, which is
                  why it is a one-of control rather than a chip each.

                  The two splits join a further axis to the duplicate key; with both on, every
                  group has one unambiguous per-copy catalog value. They were drawn **beside** the
                  select and only once *Group duplicates* was chosen, and that is the defect this
                  issue states in general: *choosing a filter must never change the layout of the
                  filter bar*. A control that appears on a pick cannot be found before the pick, it
                  moves everything to its right at the moment the collector is working the bar, and
                  it makes the bar's width depend on what is selected. Inside the panel they cost
                  the bar nothing, so they are simply always there — the correction #846 made to
                  the location subtree switch one control along, spelled the same way.

                  **Disabled rather than hidden while another grouping is in effect**, under a
                  heading that says when they apply. They are not settings of *grouping*; they are
                  settings of the duplicate key, and there is no honest reading of "split by format"
                  over issue groups — inventing one would be inventing product behaviour. Disabled
                  and labelled is what stops that from being "present but meaningless": a collector
                  who has never grouped duplicates learns from the panel that duplicates has
                  further settings, which is the discoverability the old arrangement could not
                  offer at all. They also keep showing their stored state, so a split left on last
                  week is visibly waiting rather than silently applied.

                  The trigger **summarises** them (`describeCopyGrouping`), which is worth more
                  than a wider panel on a row this dense; it is a fixed 14rem box, so the summary
                  cannot push the bar around either. The ▦ that stood beside the select is gone
                  (#846): the label says *Group …* in every state it can be in. */}
              <Tooltip
                style={NO_SHRINK}
                content="Collapse the list into groups: interchangeable duplicates, the copies filed in one place, or what you hold of one issue. Grouping never changes which copies are shown — the filters decide that."
              >
                <SingleSelectFilter
                  ariaLabel="Group rows"
                  width={FILTER_WIDTH.grouping}
                  value={effectiveGroupMode}
                  onChange={setGroupMode}
                  triggerLabel={describeCopyGrouping(effectiveGroupMode, axes)}
                  active={effectiveGroupMode !== "none"}
                  options={COPY_GROUP_MODES.filter(
                    // A filing grouping needs somewhere to file things.
                    (mode) => locations.length > 0 || (mode !== "location" && mode !== "ref")
                  ).map((mode) => ({ id: mode, label: COPY_GROUP_MODE_LABEL[mode] }))}
                  footer={
                    // Always drawn since #1537: every collection has conditions to split by, so the
                    // heading always has at least one switch under it.
                    <>
                      {/* The heading saying **when** the split switches apply (#868). It is what
                          keeps controls that are disabled four times out of five from
                          reading as decoration: they are not settings of grouping, they are
                          settings of one grouping, and a reader who has never used that grouping
                          learns here that it has them. */}
                      <span style={FILTER_MENU_HEADING_STYLE}>When grouping duplicates</span>
                      <FilterFooterToggle
                        label="Split by condition"
                        hint="Treat copies in different conditions as different items, instead of grouping every condition of a stamp together."
                        disabledHint="Applies only while the list is grouped by duplicates."
                        checked={groupByCondition}
                        onChange={setGroupByCondition}
                        disabled={!groupDuplicates}
                      />
                      {formats.length > 0 && (
                        <FilterFooterToggle
                          label="Split by format"
                          hint="Treat a pair, block or strip as a different item from a single, instead of grouping them together."
                          disabledHint="Applies only while the list is grouped by duplicates."
                          checked={groupByFormat}
                          onChange={setGroupByFormat}
                          disabled={!groupDuplicates}
                        />
                      )}
                      {certificateStatuses.length > 0 && (
                        <FilterFooterToggle
                          label="Split by certificate"
                          hint="Treat a certified copy as a different item from an uncertified one, instead of grouping them together."
                          disabledHint="Applies only while the list is grouped by duplicates."
                          checked={groupByCertificate}
                          onChange={setGroupByCertificate}
                          disabled={!groupDuplicates}
                        />
                      )}
                    </>
                  }
                />
              </Tooltip>

              {/* Back to an unfiltered list in one click (#733). Drawn as bare accent text rather
                  than one more chip: it is not a filter, and a control that looks like its
                  neighbours reads as one more way of narrowing the list. Same shape as the Allegro
                  worklist's *Clear filters*.

                  #733 rendered it **only while something was on**, which made it the most frequent
                  breach of #868's rule on this bar: the first tick of any filter grew the row by a
                  control, and on a narrow window that is a whole extra line appearing under the
                  pointer. It now always occupies its slot and is merely **invisible** while there
                  is nothing to reset — `visibility: hidden`, which reserves the space and takes the
                  control out of the tab order and the accessibility tree, so nothing is offered
                  that cannot be done.

                  Invisible rather than disabled-but-legible, which is what the sort control beside
                  it got: the two failures the rule names are not the same here. A sort control that
                  vanishes leaves a collector wondering where their ordering went, so it stays and
                  says why. There is nothing to discover about a reset with nothing to reset, and
                  #733's own objection — noise on a row this dense — still stands. */}
              <Tooltip
                style={NO_SHRINK}
                content="Clear every filter on this screen, the search box and the issue included. The area and the year are shared with the other lists and are left as they are."
              >
                <button
                  type="button"
                  onClick={resetFilters}
                  aria-hidden={!hasResettableFilters}
                  tabIndex={hasResettableFilters ? undefined : -1}
                  style={{
                    ...FILTER_CONTROL_STYLE,
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                    color: "var(--color-accent)",
                    whiteSpace: "nowrap",
                    visibility: hasResettableFilters ? "visible" : "hidden",
                  }}
                >
                  Reset filters
                </button>
              </Tooltip>
            </div>
          </ListToolbar>

          {/* The issue filter (#2308), named where the search box would have said what narrowed the
              list. In the flow like the alert below, for #864's reason. */}
          {issueId && (
            <div style={{ margin: "0.75rem 1rem 0", display: "flex" }}>
              <IssueFilterChip
                label={
                  issueFilter && issueFilter.id === issueId
                    ? issueGroupLabel(issueFilter.id, issueFilter.name, issueFilter.year)
                    : "Unknown issue"
                }
                onRemove={() => updateParams({ [ISSUE_FILTER_PARAM]: "" })}
              />
            </div>
          )}

          {/* A platform-exclusion write that failed (#506) has no dialog to report into, so it
              reports here, directly above the rows it did not change.

              **It is in the flow, so putting it up pushes every row down, and that is the accepted
              behaviour rather than an oversight — the user's call on #864, which settles it as correct as
              it stands.** Do not
              reach for a mechanism that compensates for its height. Everything that appears on this
              screen displaces: the quick-offer bar and the selection bar do it from `ListToolbar`'s
              `footer` slot, whose own documentation carries the full account of the two
              compensations that were built and rejected.

              The short version is that the second of them worked by paying for the strip's height
              out of the scroll position, and `window.scrollBy` clamps at zero — so a list long
              enough to scroll held still and a shorter one shifted anyway (#884), which left the
              screen's behaviour depending on how many rows happened to be on it. The user removed
              it after living with it (#885): **a uniform flaw is easier to work with than an
              unpredictable one.** An alert is likelier than a selection bar to come up on a short
              list, so it is the control that mechanism served worst.

              Compensating for this alert alone would also recreate precisely the inconsistency
              #885 removed — one strip on this screen holding the rows still while its neighbours
              move them — with the control swapped rather than the problem solved. The shape gets
              fixed by the **redesign of the selection bar (#849)**, which is where a strip that
              does not have to be paid for at all belongs; a third compensation is a thing to argue
              for on that issue, not to write here. */}
          {exclusionError && (
            <div
              role="alert"
              style={{
                margin: "0.75rem 1rem 0",
                padding: "0.5rem 0.75rem",
                borderRadius: "0.375rem",
                border: "1px solid var(--color-error-border, var(--color-border))",
                background: "var(--color-error-soft, var(--color-bg-page))",
                color: "var(--color-error)",
                fontSize: "0.8125rem",
              }}
            >
              {exclusionError}
            </div>
          )}

          {/* List — flat copies, one row per duplicate group (#372), per place (#421), or per
              issue (#424) */}
          {listLoading && (
            <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
              {groupDuplicates
                ? "Grouping duplicates…"
                : locationGroupBy
                  ? "Grouping by location…"
                  : groupIssues
                    ? "Grouping by issue…"
                    : "Loading copies…"}
            </div>
          )}

          {!listLoading && listEmpty && explainOnlyItemNo && (
            <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
              {copyBehindFilters ? (
                <>
                  Copy {formatItemNo(onlyItemNo!)} exists, but the filters hide it.{" "}
                  <Tooltip content="Clears every filter on this list, the area and the year included, and shows sold, traded and written-off copies when this one is.">
                    <button
                      type="button"
                      onClick={() =>
                        router.push(copyBehindFiltersHref(`/c/${collectionSlug}`, copyBehindFilters))
                      }
                      style={{
                        border: "none",
                        background: "none",
                        padding: 0,
                        font: "inherit",
                        cursor: "pointer",
                        color: "var(--color-accent)",
                      }}
                    >
                      Show it
                    </button>
                  </Tooltip>
                </>
              ) : (
                `There is no copy ${formatItemNo(onlyItemNo!)} in this collection.`
              )}
            </div>
          )}

          {!listLoading && listEmpty && !explainOnlyItemNo && (
            <div style={{ padding: "2rem", color: "var(--color-text-muted)", fontSize: "0.9375rem" }}>
              {groupDuplicates
                ? "No copies match these filters, so there is nothing to group as duplicates."
                : locationGroupBy
                ? "No copies match these filters, so there is nothing filed to group."
                : groupIssues
                ? "No copies match these filters, so there is nothing to group by issue."
                : hasActiveFilters
                  ? "No copies match these filters."
                  : filterAreaId
                    ? "No copies in this area."
                    : "No copies yet. Add your first physical copy."}
            </div>
          )}

          {/* The list's header line (#2538): the **select-all box** at its left, in the same
              gutter as the rows' boxes so it reads as the column's own, and — grouped — Expand all
              at its right. Select all ticks what is loaded on screen; the bar then offers the rest
              of what the filters match. */}
          {!listLoading && !listEmpty && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                padding: "0.25rem 1.25rem 0.25rem 0",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <Tooltip
                content={
                  headerBox.checked
                    ? "Untick everything selected"
                    : flatList
                      ? "Select every copy loaded on screen"
                      : "Select the copies of every group loaded on screen, as each group's own box would"
                }
                style={SELECT_STRIP}
              >
                <CheckCell
                  disabled={flatList && loadedSelectableCopies.length === 0}
                  bleed={{ top: "0.25rem", bottom: "0.25rem" }}
                  style={{ flex: 1 }}
                >
                  <input
                    type="checkbox"
                    checked={headerBox.checked}
                    disabled={flatList && loadedSelectableCopies.length === 0}
                    ref={(el) => {
                      // "Some of them" is a third state the DOM only exposes as a property.
                      if (el) el.indeterminate = headerBox.partial;
                    }}
                    onChange={(e) => setHeaderBox(e.target.checked)}
                    aria-label="Select all"
                    style={{ cursor: "pointer" }}
                  />
                </CheckCell>
              </Tooltip>
              {/* Expand all / Collapse all (#538), mirroring the control the detail screens' lot
                  and set cards carry (#202/#382) — on the line directly above the rows it
                  operates, right-aligned. It is not a filter and does not belong among them; in the
                  toolbar it read as one more way of narrowing the list. Absent without grouping,
                  the flat list having nothing to open. Opening a group fetches its copies, so this
                  is a real request rather than a display toggle, and the label says which way it
                  goes next. */}
              {!flatList && groupKeys.length > 0 && (
                <Tooltip
                  content={
                    groupExpansion.allExpanded
                      ? "Close every group, back to one line each."
                      : "Open every group and load the copies under it."
                  }
                  style={{ marginLeft: "auto" }}
                >
                  <button
                    type="button"
                    onClick={groupExpansion.toggleAll}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      cursor: "pointer",
                      fontSize: "0.8125rem",
                      fontWeight: 600,
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    {groupExpansion.allExpanded ? "Collapse all" : "Expand all"}
                  </button>
                </Tooltip>
              )}
            </div>
          )}

          {groupDuplicates && (allGroups.length > 0 || multiStampGroup) && (
            <div style={{ flex: 1 }}>
              <DuplicateGroupList
                collectionId={collectionId}
                groups={allGroups}
                axes={axes}
                baseFilters={filters}
                areas={areas}
                locations={locations}
                baseCurrency={baseCurrency}
                hasNextPage={!!groupsQuery.hasNextPage}
                isFetchingNextPage={groupsQuery.isFetchingNextPage}
                onLoadMore={groupsQuery.fetchNextPage}
                expansion={groupExpansion}
                selection={copySelection}
                rowActions={rowActions}
                multiStampGroup={multiStampGroup}
              />
            </div>
          )}

          {locationGroupBy && allLocationGroups.length > 0 && (
            <div style={{ flex: 1 }}>
              <LocationGroupList
                collectionId={collectionId}
                groups={allLocationGroups}
                by={locationGroupBy}
                baseFilters={filters}
                areas={areas}
                locations={locations}
                baseCurrency={baseCurrency}
                hasNextPage={!!locationGroupsQuery.hasNextPage}
                isFetchingNextPage={locationGroupsQuery.isFetchingNextPage}
                onLoadMore={locationGroupsQuery.fetchNextPage}
                expansion={groupExpansion}
                selection={copySelection}
                rowActions={rowActions}
              />
            </div>
          )}

          {groupIssues && (allIssueGroups.length > 0 || multiStampGroup) && (
            <div style={{ flex: 1 }}>
              <IssueGroupList
                collectionId={collectionId}
                groups={allIssueGroups}
                baseFilters={filters}
                areas={areas}
                locations={locations}
                baseCurrency={baseCurrency}
                hasNextPage={!!issueGroupsQuery.hasNextPage}
                isFetchingNextPage={issueGroupsQuery.isFetchingNextPage}
                onLoadMore={issueGroupsQuery.fetchNextPage}
                expansion={groupExpansion}
                selection={copySelection}
                rowActions={rowActions}
                completeness={issueGroupCompleteness}
                multiStampGroup={multiStampGroup}
              />
            </div>
          )}

          {flatList && allCopies.length > 0 && (
            <div style={{ flex: 1 }}>
              <InventoryCopyList
                collectionId={collectionId}
                copies={allCopies}
                areas={areas}
                locations={locations}
                baseCurrency={baseCurrency}
                hasNextPage={!!hasNextPage}
                isFetchingNextPage={isFetchingNextPage}
                onLoadMore={fetchNextPage}
                selection={copySelection}
                {...rowActions}
              />
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit dialog */}
      {(dialog.kind === "add" || dialog.kind === "edit") && (
        <InventoryItemFormDialog
          mode={dialog.kind}
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          item={dialog.kind === "edit" ? dialog.item : undefined}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            startTransition(async () => {
              if (dialog.kind === "add") {
                const { createItemAction } = await import("@/app/actions/items");
                const result = await createItemAction(collectionId, fd);
                if (result.status === "success") {
                  handleSuccess();
                  // The copy's own number is only known where it has *arrived* (#532) — an ordered
                  // one is not enriched — so the link is offered where there is one to offer and the
                  // confirmation stands alone otherwise.
                  toast(
                    result.copy
                      ? {
                          message: `Copy #${result.copy.itemNo} added`,
                          href: `/c/${collectionSlug}/inventory/${result.copy.itemId}`,
                          linkLabel: "Open copy",
                        }
                      : { message: "Copy added" }
                  );
                  await raiseWantReview(result.copy);
                } else if (result.status === "error") setActionError(result.message);
              } else if (dialog.kind === "edit") {
                const { updateItemAction } = await import("@/app/actions/items");
                const itemId = dialog.item.id;
                const itemNo = dialog.item.itemNo;
                const result = await updateItemAction(itemId, fd);
                if (result.status === "success") {
                  handleSuccess();
                  toast({
                    message: `Copy #${itemNo} saved`,
                    href: `/c/${collectionSlug}/inventory/${itemId}`,
                    linkLabel: "Open copy",
                  });
                  // An edit raises the review too, but only the one that turned the copy
                  // `delivered` — which is how a copy bought at auction and settled into a purchase
                  // finally reaches this question (#532; ADR-0032 §7).
                  await raiseWantReview(result.copy);
                } else if (result.status === "error") setActionError(result.message);
              }
            });
          }}
        />
      )}

      {/* Edit the copy's underlying stamp (#243): the shared stamp edit dialog, reused
          exactly as the stamps list and purchase intake do, opened straight from the row. */}
      {dialog.kind === "editStamp" && (
        <StampFormDialog
          mode="edit"
          stampId={dialog.item.stampId}
          collectionId={collectionId}
          stamp={{
            name: dialog.item.stampName,
            issuedDay: dialog.item.issuedDay,
            issuedMonth: dialog.item.issuedMonth,
            issuedYear: dialog.item.issuedYear,
            catalogNumbers: dialog.item.catalogNumbers,
            // Shown wherever a stamp is edited (#3053), with *On Colnect as its parent item* on a variant.
            colnectId: dialog.item.colnectId ?? null,
          }}
          areaVendors={[...vendorMapFor(dialog.item.areaId, dialog.item.issueId).values()]}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            const stampId = dialog.item.stampId;
            setActionError(undefined);
            startTransition(async () => {
              const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
              const result = await askUmbrella((answer) =>
                updateStampWithCatalogAction(stampId, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") handleSuccess();
              else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* Identify variant */}
      {dialog.kind === "identify" && (
        <IdentifyVariantDialog
          collectionId={collectionId}
          areas={areas}
          item={dialog.item}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            startTransition(async () => {
              const { resolveItemVariantAction } = await import("@/app/actions/items");
              const result = await resolveItemVariantAction(dialog.item.id, fd);
              if (result.status === "success") handleSuccess();
              else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* Refinement history */}
      {dialog.kind === "history" && (
        <VariantHistoryDialog
          collectionId={collectionId}
          item={dialog.item}
          onClose={closeDialog}
        />
      )}

      {dialog.kind === "collage" && (
        <CopiesCollageDialog
          collectionId={collectionId}
          itemIds={dialog.itemIds}
          platforms={offerPlatforms}
          lastPlatformId={lastPlatformId}
          onClose={closeDialog}
        />
      )}

      {dialog.kind === "photoScale" && (
        <CopiesPhotoScaleDialog
          collectionId={collectionId}
          itemIds={dialog.itemIds}
          onClose={closeDialog}
        />
      )}

      {dialog.kind === "sell" && (
        <SellCopiesDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          baseCurrency={baseCurrency}
          itemIds={dialog.items.map((c) => c.id)}
          // The list stays put (#2345): only the sold copies' ticks go, any others stay.
          onSold={() => setManySelected(dialog.items, false)}
          onClose={closeDialog}
        />
      )}

      {/* Add copies to an offer: the full picker (#188), or straight into offer creation when the
          "Add to new offer" action was used (#277). Same dialog, `startInCreate` skips the picker. */}
      {(dialog.kind === "addToOffer" || dialog.kind === "addToNewOffer") && (
        <AddToOfferDialog
          collectionId={collectionId}
          items={dialog.items}
          areas={areas}
          locations={locations}
          baseCurrency={baseCurrency}
          // No platform filter here, so seed the "create new offer" sub-flow from the last-used
          // platform (#241) and record it when one is created.
          initialPlatform={preferredPlatform}
          onPlatformUsed={rememberPlatform}
          startInCreate={dialog.kind === "addToNewOffer"}
          initialTargetOfferId={dialog.kind === "addToOffer" ? dialog.targetOfferId : undefined}
          initialPackaging={dialog.kind === "addToNewOffer" ? dialog.packaging : undefined}
          onClose={closeDialog}
          onDone={handleSuccess}
        />
      )}

      {dialog.kind === "generateOffers" && (
        <OfferGeneratorDialog
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          baseCurrency={baseCurrency}
          platformId={dialog.platformId}
          platformName={dialog.platformName}
          facebook={dialog.facebook}
          groupMaxLotsPerPost={dialog.maxLotsPerPost}
          direct={dialog.direct}
          input={dialog.input}
          onClose={() => setDialog({ kind: "none" })}
          onDone={({ createdOffers, changedOffers, posts, proposal }) => {
            setDialog({ kind: "none" });
            rememberPlatform(dialog.platformId);
            if (dialog.facebook.facebookGroupId) {
              rememberFacebookGroup(collectionId, dialog.platformId, dialog.facebook.facebookGroupId);
            }
            setQuickCreated((n) => n + createdOffers);
            invalidateOffers(collectionId);
            invalidateList(collectionId);
            // What has been listed is unticked, as after every other bulk act on this list.
            clearSelection();
            toast({
              message:
                `${createdOffers} offer${createdOffers === 1 ? "" : "s"} created` +
                (posts.length === 1 ? ` as the lots of post #${posts[0].postNo}` : "") +
                (posts.length > 1
                  ? ` as the lots of ${posts.length} posts, ${posts.map((p) => `#${p.postNo}`).join(", ")}`
                  : "") +
                (proposal ? ` as lots of proposal #${proposal.proposalNo}` : "") +
                (changedOffers > 0 ? `, ${changedOffers} existing offer${changedOffers === 1 ? "" : "s"} added to` : ""),
              // The post's screen is where the batch is priced and put up (#2030).
              // Split by the group's limit (#2480), the link opens the first of the posts.
              ...(posts.length > 0
                ? {
                    href: `/c/${collectionSlug}/offers/posts/${posts[0].postNo}`,
                    linkLabel: posts.length === 1 ? "Open post" : "Open the first post",
                  }
                : {}),
              // And a proposal's, where its lots are priced for the buyer (#2287).
              ...(proposal
                ? { href: `/c/${collectionSlug}/offers/proposals/${proposal.proposalNo}`, linkLabel: "Open proposal" }
                : {}),
            });
          }}
        />
      )}

      {/* Where the selection is kept, what it is kept for (#682) and what it is (#723). The intake
          screen's own bulk write (#121/#565) over an id list: one action for both screens, so a copy
          filed from here and one filed while its purchase was being sorted are written the same
          way. */}
      {dialog.kind === "bulkEdit" && (
        <BulkEditCopiesDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          copies={dialog.items}
          locations={locations}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          formats={formats}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(changes: BulkCopyChanges) => {
            const items = dialog.items;
            setActionError(undefined);
            startTransition(async () => {
              const fd = new FormData();
              fd.set("itemIds", items.map((i) => i.id).join(","));
              appendBulkChanges(fd, changes);
              const { bulkUpdateLotItemsAction } = await import("@/app/actions/purchases");
              const result = await bulkUpdateLotItemsAction(fd);
              if (result.status === "success") {
                handleSuccess();
                // #541: this list groups, filters and hides in more ways than any other, so a
                // filed or re-flagged copy routinely lands somewhere the collector is not looking.
                toast({
                  message: `${items.length} cop${items.length === 1 ? "y" : "ies"} updated`,
                });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* Every offer this copy is in (#276): read-only, all platforms and states. Closing returns
          to the list; a row opens the offer's detail screen. */}
      {dialog.kind === "viewOffers" && (
        <OffersPopupDialog
          collectionId={collectionId}
          target={{
            kind: "item",
            itemId: dialog.item.id,
            label: dialog.item.stampName ?? formatItemNo(dialog.item.itemNo),
          }}
          onClose={closeDialog}
        />
      )}

      {/* Quick-add catalog value (#228): the shared price dialog (#147/#170), opened from the
          row action on copies with no catalog value for their condition. */}
      {quickPriceSubject && (
        <QuickPriceDialog
          subject={quickPriceSubject}
          collectionId={collectionId}
          areaName={quickPriceSubject.areaId ? (areaNameById.get(quickPriceSubject.areaId) ?? null) : null}
          primaryVendorId={
            quickPriceSubject.areaId ? (primaryVendorByArea.get(quickPriceSubject.areaId) ?? null) : null
          }
          vendorMap={vendorMapFor(quickPriceSubject.areaId, quickPriceSubject.issueId)}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onVariantsSaved={handleSuccess}
          onSubmit={(entries) => {
            const it = quickPriceSubject;
            setActionError(undefined);
            startTransition(async () => {
              const { quickSetCatalogPricesAction } = await import("@/app/actions/stamps");
              const result = await quickSetCatalogPricesAction(
                it.stampId,
                it.conditionId,
                it.certificateStatusId,
                entries
              );
              if (result.status === "success") handleSuccess();
              else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* No longer held (#394/#395): reason + note. The domain's refusals — a copy that has not
          arrived, or one sitting in a live offer — come back as the dialog's error, naming the
          offer to withdraw first. */}
      {dialog.kind === "dispose" && (
        <DisposeCopyDialog
          item={dialog.item}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            const id = dialog.item.id;
            setActionError(undefined);
            startTransition(async () => {
              const { disposeItemAction } = await import("@/app/actions/items");
              const itemNo = dialog.item.itemNo;
              const result = await disposeItemAction(id, fd);
              if (result.status === "success") {
                handleSuccess();
                toast({
                  message: `Copy #${itemNo} marked as no longer held`,
                  href: `/c/${collectionSlug}/inventory/${id}`,
                  linkLabel: "Open copy",
                });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* Replaces… / Replaced by… (#1936): the dialog records the pair itself and re-reads the
          inventory, so the panel has nothing to do but close it. */}
      {dialog.kind === "replacement" && (
        <RecordReplacementDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          item={dialog.item}
          side={dialog.side}
          onClose={closeDialog}
        />
      )}

      {/* The copy turned up again: one fact with nothing to fill in, so a confirmation rather
          than a form. */}
      {dialog.kind === "restore" && (
        <ConfirmDialog
          title="Mark as held again"
          message="This copy goes back into the collection: it counts towards collection value again and can be listed for sale."
          actionLabel="Mark as held"
          pendingLabel="Saving…"
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onConfirm={() => {
            const id = dialog.item.id;
            startTransition(async () => {
              const { restoreItemAction } = await import("@/app/actions/items");
              const itemNo = dialog.item.itemNo;
              const result = await restoreItemAction(id);
              if (result.status === "success") {
                handleSuccess();
                toast({
                  message: `Copy #${itemNo} is held again`,
                  href: `/c/${collectionSlug}/inventory/${id}`,
                  linkLabel: "Open copy",
                });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* Delete confirmation */}
      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete copy"
          message="This permanently removes this physical copy record. This cannot be undone."
          actionLabel="Delete copy"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onConfirm={() => {
            startTransition(async () => {
              const { deleteItemAction } = await import("@/app/actions/items");
              const itemNo = dialog.item.itemNo;
              const result = await deleteItemAction(dialog.item.id);
              if (result.status === "success") {
                handleSuccess();
                toast({ message: `Copy #${itemNo} deleted` });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {/* The open wants the copy just added could satisfy (#532). Closes nothing on its own. */}
      {wantReview && (
        <WantReviewDialog
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          baseCurrency={baseCurrency}
          copies={wantReview.copies}
          matches={wantReview.matches}
          onClose={() => setWantReview(null)}
        />
      )}
    </div>
  );
}
