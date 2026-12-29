"use client";

import { conditioned } from "@/lib/piece-condition";
import type { ScanningSetup } from "@/lib/scanning-profile";
import { intakeDocumentName, intakeDocumentRef } from "@/lib/purchase-kind";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  ConfirmDialog,
  LabelWithError,
} from "@/app/dialog-shell";
import { type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import type { AreaCatalogEntry, CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { LocationTreeSelect, buildLocationTree } from "@/app/location-tree-select";
import type { StampConditionData } from "@/lib/conditions";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import {
  lotsInState,
  parseDispositionFilter,
  parseLotCopyFilter,
  parseLotStateFilter,
} from "@/lib/intake-filter-params";
import type {
  CopyDispositionFilter,
  LotCopyFilter,
  LotCopySort,
  LotStateFilter,
} from "@/lib/intake/intake-copies";
import type { ItemListItem, ItemScanOrigin } from "@/lib/holdings/copy-list";
import type { IssueHeader } from "@/lib/issues";
import type {
  ChecklistSetCompleteness,
  SetCompletenessByIssue,
} from "@/lib/lot-set-completeness";
import type { PurchaseDetail, LotSummary } from "@/lib/lots";
import {
  EMPTY_LOT_CATALOG_BASIS,
  costPercent,
  divergentCopyPercent,
  formatCostPercent,
  lotCostToCatalog,
  orderCostToCatalog,
  type CostToCatalog,
  type CostToCatalogLot,
  type LotCatalogBasis,
} from "@/lib/cost-to-catalog";
import { estimateCopyCost } from "@/lib/purchase-allocation";
import {
  EMPTY_SELECTION,
  containerBoxState,
  dropDispositionContainers,
  dropFilteredContainers,
  dropLotStateContainers,
  isRowSelected,
  resolveSelection,
  selectionMayReachClosedLot,
  toggleContainer,
  toggleRow,
  type CopyContainer,
  type CopyRef,
  type CopySelection,
} from "@/lib/lot-selection";
import {
  useLotCopiesInfinite,
  usePurchaseCopiesInfinite,
  useLotSummary,
  usePurchaseSummary,
  usePurchaseReturn,
  useLotReturn,
  useLotSetCompleteness,
  usePurchaseSetCompleteness,
  useInvalidateLotCopies,
  useLotSelectionCount,
  useLotSelectionRefs,
  bulkScopeFields,
  type BulkScopeClient,
  type IntakeFilterParams,
  type LotCopiesParams,
  type OrderFilterParams,
} from "./use-lot-copies-query";
import {
  copyRowPatch,
  copyRowUndo,
  lotCopiesKeys,
  type CopyRowChanges,
  type IntakeWriteScope,
} from "./lot-copies-keys";
import { useSettledRefresh } from "./use-settled-refresh";
import { ACTION_ITEMS_KEY } from "@/app/c/[collectionSlug]/action-items-bell";
import { invalidateWithoutActionItems } from "@/app/c/[collectionSlug]/action-items-refresh";
import { stampKeys } from "@/app/c/[collectionSlug]/stamps/use-stamps-query";
import { issueKeys } from "@/app/c/[collectionSlug]/issues/use-issues-query";
import type { PurchaseActionState } from "@/app/actions/purchases";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import { InventoryItemRow } from "@/app/c/[collectionSlug]/inventory/inventory-item-row";
import { GoalChangeMark } from "@/app/c/[collectionSlug]/goals/goal-change-mark";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import {
  DELIVERY_STATES,
  deliveryStateLabel,
  deliveryStateToken,
} from "@/lib/delivery-state";
import {
  PURCHASE_STATUSES,
  PURCHASE_STATUS_META,
  arrivalAsksForLocation,
  describePurchaseWorkLeft,
  hasPurchaseArrived,
  isPurchaseWorkDone,
  purchaseStatusLabel,
  type PurchaseStatus,
  type PurchaseWorkLeft,
} from "@/lib/purchase-status";
import { InventoryItemFormDialog } from "@/app/c/[collectionSlug]/inventory/inventory-item-form-dialog";
import {
  inventoryKeys,
  useCollectionLocations,
  useInvalidateInventory,
} from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import { IdentifyVariantDialog } from "@/app/c/[collectionSlug]/inventory/identify-variant-dialog";
import { PurchaseFormDialog } from "@/app/c/[collectionSlug]/purchases/purchase-form-dialog";
import {
  DeletePurchaseDialog,
  purchaseDeletedMessage,
} from "@/app/c/[collectionSlug]/purchases/delete-purchase-dialog";
import { useToast } from "@/app/toast-provider";
import { AttachCopiesDialog } from "./attach-copies-dialog";
import { MoveToLotDialog, type MoveLotOption, type MoveLotRefusal } from "./move-to-lot-dialog";
import { RemoveFromLotDialog } from "./remove-from-lot-dialog";
import { SortModeDialog, sortQueueKeyPrefix } from "./sort-mode-dialog";
import { MoveCopiesToDocumentDialog } from "./move-copies-to-document-dialog";
import { PurchaseExpensesCard } from "./purchase-expenses-card";
import { PurchaseNoteCard } from "./purchase-note-card";
import { PurchasePhoneCard } from "./purchase-phone-card";
import { PurchasePhotosCard } from "./purchase-photos-card";
import type { NotedStamp } from "@/lib/phone-purchase-rules";
import { PurchaseSuppliesCard } from "./purchase-supplies-card";
import { PurchasePostageCard } from "./purchase-postage-card";
import type { CarrierData } from "@/lib/carriers";
import type { PostageStampData } from "@/lib/postage-stamps";
import type { PackingSupplyData } from "@/lib/packing-supplies";
import { ScansCard } from "@/app/c/[collectionSlug]/scans/scans-card";
import { replaceAddressParams } from "@/app/c/[collectionSlug]/shared/address-params";
import {
  TileIdentifyChainDialogs,
  useTileIdentifyChain,
} from "@/app/c/[collectionSlug]/identify/tile-identify-chain";
import { useInvalidateScans } from "@/app/c/[collectionSlug]/shared/use-scans-query";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { useInvalidatePurchases } from "../use-purchases-query";
import { useAreaVendorMaps, type AreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { PinToSidebarButton } from "@/app/c/[collectionSlug]/shared/pin-to-sidebar-button";
import { formatEntityNo } from "@/lib/quick-jump";
import { useOverflowing } from "@/app/c/[collectionSlug]/shared/use-overflowing";
import {
  STUCK_SHADOW,
  useMeasuredHeight,
  useStuck,
} from "@/app/c/[collectionSlug]/shared/sticky-header";
import { HoldingsSummaryBar } from "@/app/c/[collectionSlug]/shared/holdings-summary-bar";
import { LotIssueGroupHeader } from "@/app/c/[collectionSlug]/shared/lot-issue-group-header";
import { LotGroupHeader } from "@/app/c/[collectionSlug]/shared/lot-group-header";
import {
  appendBulkChanges,
  type BulkCopyChanges,
} from "@/app/c/[collectionSlug]/shared/bulk-copy-changes";
import { QuickPriceDialog } from "@/app/c/[collectionSlug]/shared/quick-price-dialog";
import {
  useHydrated,
  usePersistentToggle,
  usePersistentString,
} from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import {
  arrivalLotId,
  byLotWithArrival,
  withAskedForLot,
} from "@/app/c/[collectionSlug]/shared/lot-arrival";
import {
  usePurchaseCollapsedGroups,
  usePurchaseDispositionFilter,
  usePurchaseFilter,
  usePurchaseLotExpansion,
  usePurchaseLotStateFilter,
} from "@/app/c/[collectionSlug]/shared/purchase-ui-state";
import { ORDER_GROUP_SCOPE } from "@/lib/purchase-ui-state";
import { scanBatchName, scanTileNumber } from "@/lib/scan-batch-label";
import { TILE_ARRIVAL_PARAM } from "@/app/c/[collectionSlug]/scans/tile-arrival";
import {
  INTAKE_GROUP_AXES,
  NO_GROUP_KEY,
  withGroupScope,
  type IntakeGroupAxis,
  type IntakeGroupNode,
  type IntakeGroupScope,
} from "@/lib/intake-groups";
import {
  readLastLocation,
  writeLastLocation,
} from "@/app/c/[collectionSlug]/shared/add-copy-defaults";
import {
  StampPickerBrowser,
  type PickedIssue,
} from "@/app/c/[collectionSlug]/inventory/stamp-picker-browser";
import { type PickedStamp } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import { useJustAdded } from "@/app/c/[collectionSlug]/shared/use-just-added";
import { scrollIntoView } from "@/app/c/[collectionSlug]/shared/motion";
import { useCardExpansion } from "@/app/c/[collectionSlug]/shared/use-card-expansion";
import {
  LocationRefField,
  useLocationRefUsage,
} from "@/app/c/[collectionSlug]/shared/location-ref-field";
import { resolveLocationRefChoice } from "@/lib/location-ref";
import { Icon } from "@/app/icons";
import {
  dispositionChipColors,
  dispositionToggleColors,
  type DispositionKey,
} from "@/app/c/[collectionSlug]/shared/disposition-colors";
import {
  CHIP,
  DISPOSITION_FLAGS,
  DispositionChips,
  INPUT_STYLE,
  IntakeConditionDialog,
  pickedSelection,
  type PendingSelection,
} from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { SeedOriginNote } from "@/app/c/[collectionSlug]/shared/seed-origin-note";
import { describeLotCopiesToReview } from "@/lib/copy-review";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";
import { CaretCell, CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";

/** When to release the arrival mark on a deep-linked lot card (#876). A **floor** under the 2s
 * `.arrival-flash` animation in `globals.css`, not a duration of its own: the animation starts a
 * commit or two after this timer does (the card holds the flash until the persisted view
 * preferences have been read), and dropping the class early would cut the fade off part-way.
 * Nothing is on screen once the animation has ended, so overshooting costs nothing. The auction
 * sale's arrival uses the same figure for the same reason (#850). */
const ARRIVAL_FLASH_MS = 2400;

/** The most of the window the pinned order header may take (#1410). Collapsed it is two short
 *  cards, well inside this on a laptop; opened, the value bar scrolls inside the cap rather than
 *  pushing the stack under it halfway down the screen. */
const PINNED_HEADER_MAX_HEIGHT = "25vh";

/** The label in front of a group of toolbar controls ("Group by", "Sort copies") — the same shape
 *  the offer and auction-sale toolbars use, which is what lets the three read as one control row. */
const TOOLBAR_LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

// The inline row dropdown offers the states in the shared lifecycle order (#121) — see
// `DELIVERY_STATES` in `@/lib/delivery-state`.

// The happy-path copy progression for the per-copy quick-advance button (#159): each step
// advances one state along this line. "delivered" is terminal (no button), and the exception
// outcomes (not_delivered, damaged) are off this path, so a copy in one shows no advance
// button either.
const DELIVERY_ADVANCE_ORDER = ["ordered", "in_transit", "to_sort", "delivered"];

/** The same three, as the order-level *Kept for* filter (#622). Labelled identically to the flags
 * above on purpose: the chip that files a copy *For sale* and the chip that shows only the for-sale
 * copies are about one thing, and two vocabularies for it would read as two. */
const DISPOSITION_FILTERS: readonly {
  key: CopyDispositionFilter;
  /** The flag it narrows to, whose colour a lit chip takes (#1646). */
  flag: DispositionKey;
  label: string;
  hint: string;
}[] = [
  {
    key: "in-collection",
    flag: "inCollection",
    label: "In collection",
    hint: "Show only the copies kept for the collection",
  },
  { key: "for-sale", flag: "forSale", label: "For sale", hint: "Show only the copies kept as stock" },
  {
    key: "for-trade",
    flag: "forTrade",
    label: "For trade",
    hint: "Show only the copies kept for trading",
  },
];

/** Which lots the order shows by their state (#1394): the ones still being worked, or the ones
 * already closed — cost frozen, copies read-only (#571). Neither lit is both, which is the default. */
const LOT_STATE_CHIPS: readonly { key: LotStateFilter; label: string; hint: string }[] = [
  { key: "open", label: "Open", hint: "Show only the lots still being worked" },
  {
    key: "closed",
    label: "Closed",
    hint: "Show only the closed lots — their cost is frozen and their copies read-only",
  },
];

/** The *what still needs something* axis (`LotCopyFilter`) as toolbar chips (#743). Order-level
 * beside *Kept for*, so the flat and by-issue views can be narrowed by it too — it is one question
 * asked of the whole parcel, and the counts it shows are the order's. */
const NEEDS_FILTERS: readonly {
  key: Exclude<LotCopyFilter, "none">;
  /** Semantic token the chip is tinted with — the same one the lot headers count in. */
  token: string;
  label: (count: number) => string;
  hint: string;
}[] = [
  {
    key: "to-sort",
    token: "warning",
    label: (n) => `${n} to sort`,
    hint: "Copies that have arrived and still await sorting — click to show only them",
  },
  {
    key: "unpriced",
    token: "error",
    label: (n) => `${n} unpriced`,
    hint: "Copies with no catalog price — they would block closing their lot",
  },
  {
    key: "no-photos",
    token: "accent",
    label: (n) => `${n} no photos`,
    hint: "Copies with no photo attached — click to show only them",
  },
];

/** The two filter axes as the params every read on this screen takes (#622/#743). One builder, so
 * the panel's summary, the lot cards and the order-level view cannot end up asking for different
 * things — and so the containers a tick records mean what the list was showing. */
function intakeFilterParams(
  filter: LotCopyFilter,
  disposition: CopyDispositionFilter | null
): IntakeFilterParams {
  return {
    ...(filter === "none" ? {} : { filter }),
    ...(disposition ? { disposition } : {}),
  };
}

function tintChip(token: string, label: string): { style: React.CSSProperties; label: string } {
  if (token === "muted") return { style: CHIP, label };
  return {
    label,
    style: {
      ...CHIP,
      color: `var(--color-${token})`,
      borderColor: `var(--color-${token}-border, var(--color-border))`,
      background: `var(--color-${token}-soft, var(--color-bg-page))`,
    },
  };
}

interface PurchaseDetailPanelProps {
  collectionId: string;
  collectionSlug: string;
  /** The resolution this collection's cards are scanned at (#598), carried down to the tile viewer
   * where the ruler and the perforation gauge live. */
  scanning: ScanningSetup;
  /** Today as yyyy-mm-dd, from the page's request-time clock — what the header dialog (#752)
   *  defaults a date to. Unused while editing an order that already has one. */
  today: string;
  purchase: PurchaseDetail;
  issueHeaderById: Record<string, IssueHeader>;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  /** The collection's packing supplies (#1897) — what a supply line can name. */
  packingSupplies: PackingSupplyData[];
  /** The postage stamps the collector has (#3753) — what a postage line can name. */
  postageStamps: PostageStampData[];
  carriers: CarrierData[];
  /** The stamps the phone noted as bought when it started this purchase (#2006); empty otherwise. */
  notedStamps: NotedStamp[];
  /** The purchase's photos (#2011), in the order they were added. */
  photoIds: string[];
}

export function PurchaseDetailPanel({
  collectionId,
  collectionSlug,
  scanning,
  today,
  purchase,
  issueHeaderById,
  areas,
  locations: serverLocations,
  conditions,
  certificateStatuses,
  packingSupplies,
  postageStamps,
  carriers,
  notedStamps,
  photoIds,
}: PurchaseDetailPanelProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Storage locations, re-read client-side rather than taken from the server render (#624). Filing
  // a parcel is exactly when a collector realises a new location is needed, and they add it in
  // another tab: the picker here has to reflect that without a reload, which a prop from the RSC
  // pass never can. The server-rendered list stands in until the first read answers, so the first
  // paint is unchanged.
  const locations = useCollectionLocations(collectionId).data ?? serverLocations;
  const { invalidateLotCopies, invalidateLotCopiesAfter, refreshAfterCopyEdit } =
    useInvalidateLotCopies();
  // The purchase list is a client-side infinite query with a 30s stale time, so it survives a
  // back-navigation from here and would keep showing the pre-edit delivery status (#440).
  const { invalidateList: invalidatePurchaseList } = useInvalidatePurchases();
  // What the catalogue screens say about a stamp — held counts, goal state, the stamp's own
  // photo — all move when a copy is taken in, and none of it lives in the two namespaces above.
  const { invalidateList: invalidateInventory } = useInvalidateInventory();
  const [isPending, startTransition] = useTransition();
  const [addingLot, setAddingLot] = useState(false);
  /** Sort mode (#3024): the to-sort copies, put away one at a time. */
  const [sortMode, setSortMode] = useState(false);
  const [sortModeError, setSortModeError] = useState<string | undefined>();
  // The order header's own edit (#752) — supplier, platform, date, currency, status and shipping,
  // through the Purchases list's own dialog. Everything below the header has its own controls.
  const [editingHeader, setEditingHeader] = useState(false);
  // The order's other lines (#1907): an Expenses, Packing supplies or Postage stamps card is drawn only once it has
  // one, so adding the first is the header's `⋮`, and the dialog it opens is held here.
  const [addingExpense, setAddingExpense] = useState(false);
  // The Note card's editor (#2378): the card is drawn only once there is a note, so writing the first
  // is the header's `⋮ → Add note`.
  const [editingNote, setEditingNote] = useState(false);
  // The Photos card's file input, which the header's `⋮ → Add photos` opens (#2011).
  const photoInput = useRef<HTMLInputElement>(null);
  const [addingSupplies, setAddingSupplies] = useState(false);
  const [addingPostage, setAddingPostage] = useState(false);
  // *Move copies to…* (#2123): every copy of the order to a lot of another document.
  const [movingCopies, setMovingCopies] = useState(false);
  // The header's Delete (#2126): the list's confirmation, and the list again once it is done.
  const [deleting, setDeleting] = useState(false);
  const { toast } = useToast();
  const [arriving, setArriving] = useState(false);
  // Marking the order completed with work still left on it (#1449): the dialog that says what.
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // Briefly highlight a lot right after it is created, so the new card is easy to spot once
  // the panel refreshes with it (#158).
  const [justAddedLotId, markLotAdded] = useJustAdded();
  // Which lot the collector arrived to see (#387). A copy's "Go to purchase" lands here with
  // `?lot=<id>`; the card for it opens, scrolls into view and flashes once.
  //
  // That is **all** it does (#876). The param carries one fact — how you got here — which is true
  // for a second and irrelevant afterwards, so it is *consumed on arrival*: latched here, dropped
  // from the address bar, and released again once the flash has run. What it replaced was a
  // persistent ring and a labelled strip with a ✕ to dismiss it, which asked the collector to
  // acknowledge their own click. The auction sale was given the same treatment first (#850).
  const searchParams = useSearchParams();
  // Only a lot **this order holds** is an arrival (#911). A param naming anything else has nothing
  // to point at, so it resolves to null — and everything below, the consumption included, is
  // conditional on that. See `shared/lot-arrival.ts` for why a param that pointed at nothing stays
  // in the address bar rather than being tidied away over a screen that did not react.
  const requestedLotId = searchParams.get("lot");
  const lotIds = useMemo(() => purchase.lots.map((l) => l.id), [purchase.lots]);
  // Read once, on the render the screen opens on: the param is about to be taken out of the URL,
  // and both the flash and the card's own seeded expansion must outlive that.
  const [arrivedLotId, setArrivedLotId] = useState<string | null>(() =>
    arrivalLotId(requestedLotId, lotIds)
  );
  // Take the param out of the address bar as soon as it has been read. A reload is then an
  // ordinary order screen — the provenance is spent, and re-flashing it minutes later would be
  // telling the collector something that stopped being true the moment they arrived. That one
  // param only, so the intake filters in the URL survive, and in place of the entry it came in,
  // since undoing an arrival is not a step anyone walks back through.
  useEffect(() => {
    // Read back through the same rule the latch used: the param is consumed **because** it was
    // answered, and a `?lot=` naming no lot of this order is answered by nothing.
    if (!arrivalLotId(searchParams.get("lot"), lotIds)) return;
    replaceAddressParams((params) => params.delete("lot"));
  }, [searchParams, lotIds]);
  // And release the mark once the flash is over, so a card that remounts later — the grouping
  // toggled, a filter changed — does not replay an arrival from ten minutes ago. No load gate is
  // needed here, unlike the auction sale's: the order and its lots arrive as props from the server
  // render, so the cards are on screen from the first commit.
  useEffect(() => {
    if (!arrivedLotId) return;
    const timer = setTimeout(() => setArrivedLotId(null), ARRIVAL_FLASH_MS);
    return () => clearTimeout(timer);
  }, [arrivedLotId]);
  // Which lots are shown by their state (#1394): open, closed, or — neither chosen — both. The
  // third order-level filter, remembered per order with the other two and for the same reason.
  //
  // It is the one filter here that hides a whole **lot** rather than copies inside one, which
  // gives it the problem the auction sale met in #1356: a copy's *Go to purchase* on a closed lot,
  // landing on an order remembered as *Open*, would open, scroll to and flash nothing. The answer
  // is that screen's — **the lot asked for is drawn whatever the filter says, and everything else
  // stays narrowed**. Nothing is written to the filter for it; the lot is latched here for as long
  // as the screen is open (unlike `arrivedLotId`, which lets go after the flash), and a reload has
  // no `?lot=` left to latch.
  const [storedLotState, setStoredLotState] = usePurchaseLotStateFilter(collectionId, purchase.id);
  const lotState = parseLotStateFilter(storedLotState);
  const [askedForLotId] = useState<string | null>(() => arrivalLotId(requestedLotId, lotIds));
  const { lots: shownLots, exception: askedForLot } = withAskedForLot(
    purchase.lots,
    lotsInState(purchase.lots, lotState),
    askedForLotId
  );

  // Lot cards are collapsed by default (#382): an order is read as its lots, and a lot's copies
  // are a second question. A lot added while the screen is open opens itself, as does the one
  // that was navigated to.
  // Remembered per order, so a part-finished intake pass resumes where it stopped rather than
  // being clicked back into shape after every reload.
  const lotExpansionStore = usePurchaseLotExpansion(collectionId, purchase.id);
  const lotExpansion = useCardExpansion(
    // The cards on screen, so *Expand all* is about what the collector can see (#1394).
    shownLots.map((l) => l.id),
    // The latched value, not the URL: the hook seeds the deep-linked card on its first render, and
    // the param is gone from the address bar by the second one.
    arrivedLotId,
    lotExpansionStore
  );

  // Order-level grouping of the copies view (#121, #1189): lot cards or one stream, and inside
  // that, headings by area, by year of issue and by issue. Every chip off is a flat list of every
  // copy in the order. Persisted per collection; the default is unchanged — by lot, by issue.
  const [storedByLot, setStoredByLot] = usePersistentToggle(
    `${LS_GROUP_BY_LOT}:${collectionId}`,
    true
  );
  const [byIssue, setByIssue] = usePersistentToggle(`${LS_GROUP_BY_ISSUE}:${collectionId}`, true);
  // The two the collector sorts by (#1189). Off by default: the ungrouped list is what this screen
  // did before, and a new heading appearing over an order already half worked through would be a
  // change nobody asked for.
  const [byArea, setByArea] = usePersistentToggle(`${LS_GROUP_BY_AREA}:${collectionId}`, false);
  const [byYear, setByYear] = usePersistentToggle(`${LS_GROUP_BY_YEAR}:${collectionId}`, false);

  // The heading axes as one ordered value, **always in nesting order** (#1189): area outside year
  // outside issue. The chips are independent, but what they mean together is fixed — so `Area` +
  // `Year` is "areas, with the years inside each", which is the two-level view the collector asked
  // for, and no combination of presses can produce the other order.
  const groupAxes = useMemo(
    () =>
      INTAKE_GROUP_AXES.filter((a) =>
        a === "area" ? byArea : a === "year" ? byYear : byIssue
      ),
    [byArea, byYear, byIssue]
  );

  // **An arrival switches the view to Group by lot** (#911). Only that view draws lot cards, so
  // everything the arrival treatment does — open the card, scroll to it, flash it — needs it; and
  // a link that behaves differently depending on how the collector last left the screen is the
  // defect, not the symptom (#885).
  //
  // Held as its own flag rather than read off `arrivedLotId`, which goes null a couple of seconds
  // in: the flash ending must not snap the view back out from under the collector.
  //
  // It is **transient and never written to the preference** (#382 persists that deliberately). It
  // ends when the collector touches *Group by* themselves, which is why the setter below clears it
  // — the chip they press is the choice they meant, and it is that choice that gets remembered.
  const [arrivalHoldsView, setArrivalHoldsView] = useState<boolean>(() => arrivedLotId !== null);
  const byLot = byLotWithArrival(storedByLot, arrivalHoldsView);
  const setByLot = useCallback(
    (next: boolean) => {
      setArrivalHoldsView(false);
      setStoredByLot(next);
    },
    [setStoredByLot]
  );

  // Sort order for the copies shown inside each lot (and inside the flat / by-issue copy
  // views) (#157). "added" preserves creation order (the historic default); the other keys
  // sort copies by year, catalog number, catalog value, or stamp name. Persisted per
  // collection, alongside the grouping toggles. The actual sort happens where the copies are
  // rendered (LotCard / OrderCopiesView), which already hold the per-area vendor maps.
  const [sortKey, setSortKey] = usePersistentString(`${LS_SORT_KEY}:${collectionId}`, "added");
  const [sortDir, setSortDir] = usePersistentString(`${LS_SORT_DIR}:${collectionId}`, "asc");

  // What the copies on screen are kept for (#622) — the filing pass's other question, beside the
  // header chips' "which of these still need something". Held at the **order** level, unlike those
  // chips: a card of stock copies is filed in one act whatever lot each piece came out of, and one
  // control governing every view is what lets *the for-sale copies still to sort* be asked once.
  //
  // **Remembered per order**, which reverses the original call (#622) that this alone of the view
  // controls must not persist, on the grounds that a filter surviving a reload has the collector
  // open an order and find most of it missing. That risk is real and unchanged; it is outweighed by
  // what the filter is *for*. A filing pass is the long job on this screen, it runs over several
  // sittings, and having to re-narrow the screen each time was the friction being paid — while the
  // filter, unlike a stale expansion, announces itself: the chip stays lit for as long as it is on,
  // so the missing copies are explained on the screen that is hiding them.
  const [storedDisposition, setStoredDisposition] = usePurchaseDispositionFilter(
    collectionId,
    purchase.id
  );
  // Read back through the endpoints' own parser rather than cast: the stored value reaches five
  // query strings, and a hand-edited entry must not put an unknown filter into any of them.
  const dispositionFilter = parseDispositionFilter(storedDisposition) ?? null;
  const setDispositionFilter: (value: CopyDispositionFilter | null) => void = setStoredDisposition;

  // *What still needs something* (#121/#177) — the other filter axis, and **order-level since
  // #743**, where it used to be a chip on each lot card. It was always one question asked of the
  // parcel ("show me what is still unpriced"), and holding it per lot meant the two views with no
  // lot cards — the flat list and the by-issue list across every lot — could not be narrowed by it
  // at all. Remembered per order beside the disposition, and read back through the endpoints' own
  // parser for the same reason: the stored value reaches five query strings.
  const [storedFilter, setStoredFilter] = usePurchaseFilter(collectionId, purchase.id);
  const filterMode = parseLotCopyFilter(storedFilter) ?? "none";

  // Order-level catalog-value-vs-cost figure (#179): the same holdings summary as the Copies
  // screen (#134), aggregated over every copy in the purchase. Undefined until it loads (the
  // bar renders a fixed-height skeleton so nothing shifts).
  // The same filters the order view reads with, so the two share one cached summary rather than
  // making the order pay for a second whole-order valuation. The holdings inside it are over every
  // copy whatever is filtered — the bar is about the order, not about the current view.
  const orderFilters: IntakeFilterParams = intakeFilterParams(filterMode, dispositionFilter);
  // …plus the lot state for the read itself (#1394), which the containers a tick records never
  // carry — see `LotStateFilter`.
  const orderReadFilters: OrderFilterParams = { ...orderFilters, ...(lotState ? { lotState } : {}) };
  // One read for the whole screen: the bar's holdings, and the counts the toolbar chips carry
  // (#743). Those counts are over the whole order whatever is filtered, exactly as the lot cards'
  // are over the whole lot — a chip counting only what its own filter left would drop to zero the
  // moment it was pressed (#623).
  //
  // Not asked before the remembered view is read (#3759): the first render knows only the defaults, and
  // asking under those as well makes the server add up every copy of the order twice on each visit.
  const hydrated = useHydrated();
  const orderSummary = usePurchaseSummary(
    collectionId,
    purchase.id,
    orderReadFilters,
    groupAxes,
    hydrated
  ).data;
  const purchaseHoldings = orderSummary?.holdings;

  // What the order has earned back so far (#559): the cost side above read against the sale side.
  // The bar draws itself away until a copy of this order has actually sold.
  const purchaseReturn = usePurchaseReturn(collectionId, purchase.id).data;

  // "Add lot with stamps" flow (#121): pick a stamp/issue → set condition/certificate/location
  // → set the lot's title/price, then create the lot with its copies in one step. The lot is
  // only created at the final step, so backing out earlier creates nothing.
  const [wsStep, setWsStep] = useState<"none" | "picker" | "condition" | "lot">("none");
  const [wsSelection, setWsSelection] = useState<PendingSelection | null>(null);
  const [wsIntake, setWsIntake] = useState<{
    conditionId: string;
    certificateStatusId: string;
    locationId: string;
    locationRef: string;
    // Serialized photo change-set (#148), carried forward to the final create step. Staged
    // uploads persist server-side until the create promotes them (or the orphan-GC sweeps them
    // if the wizard is abandoned).
    photoChangeSet: string;
    // Physical format chosen at the condition step (#573), blank meaning single. Single-stamp
    // picks only — the step offers no format for a whole checklist, so blank is what arrives.
    formatId: string;
    // Disposition flags chosen at the condition step (#160), carried to the final create step.
    inCollection: string;
    forSale: string;
    forTrade: string;
  } | null>(null);
  function resetWithStamps() {
    setWsStep("none");
    setWsSelection(null);
    setWsIntake(null);
    setError(undefined);
  }

  // *Which copies the action bar is about* (#565/#571) — see `lot-selection.ts` for the model.
  //
  // Held **here**, above every view of this order's copies, not inside a lot card. A batch on the
  // desk does not respect lot boundaries: copies from three lots go onto one transport card in one
  // act, so a selection per card would draw an action bar over each of them and make the collector
  // press the same button once per lot. It also means switching how the copies are grouped — by
  // lot, by issue, flat — is a change of *view* and leaves what was picked standing.
  //
  // Ticked copies are held across the filter chips on purpose: narrowing to "to sort", ticking a
  // run, then clearing the chip is one pass over a lot. Whole containers taken *under* a chip are
  // the exception and are retired when that chip changes (`dropFilteredContainers`), since "all 40
  // to sort" must not silently become "all 900".
  const [selection, setSelection] = useState<CopySelection>(EMPTY_SELECTION);
  // A plain function, not a `useCallback`: it is only ever read from event handlers (`onBulkDone`,
  // the bar's `onClear`), so its identity is never a dependency — and hand-memoizing it stopped the
  // React Compiler from optimizing this component at all once the disposition filter stopped being
  // a `useState` setter the compiler could recognise.
  const clearSelection = () => setSelection(EMPTY_SELECTION);

  // The pinned order header (#1410) heads the stack: its height is where everything else pins, and
  // it shows once the foot of the value bar in the page has passed under that line. The pinned
  // selection bar (#621) comes next, and its height is added for every lot header, whose own height
  // is added again for the issue headers inside it.
  const [pinnedHeaderRef, pinnedHeaderHeight] = useMeasuredHeight<HTMLDivElement>();
  const { sentinelRef: headerEndRef, stuck: headerPinned } = useStuck(pinnedHeaderHeight);
  const [selectionBarRef, selectionBarHeight] = useMeasuredHeight<HTMLDivElement>();
  const { sentinelRef: selectionBarSentinelRef, stuck: selectionBarStuck } =
    useStuck(pinnedHeaderHeight);

  /** *Select the whole order* under every filter axis (#622/#743), the lot state included since
   *  closed lots' copies can be ticked (#2936): what the bar offers is what the screen is showing,
   *  so with a chip on it means every copy that chip leaves, not every copy. */
  const wholeOrderContainer: CopyContainer = orderReadFilters;

  /** Press a disposition chip — the same bargain `changeFilter` below strikes: the loose ticks are
   *  the collector's own and stay, the containers taken under the old axis go with it, since "every
   *  for-sale copy here" must not become "every copy here". */
  function changeDisposition(next: CopyDispositionFilter | null) {
    setDispositionFilter(next);
    setSelection(dropDispositionContainers);
  }

  /** Press a *needs* chip — the same bargain (#565): the loose ticks are the collector's own and
   *  stay, the containers taken under the old chip go with it, since "all 40 to sort" must not
   *  silently become "all 900". Screen-wide now that the chip is, so a container naming any lot is
   *  retired, not just the pressed card's. */
  function changeFilter(next: LotCopyFilter) {
    setStoredFilter(next === "none" ? null : next);
    setSelection(dropFilteredContainers);
  }


  const { invalidateScans, invalidateScansQuietly } = useInvalidateScans();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  /** The picker → condition chain a scan tile is identified through (#567/#584/#595). The screen
   * keeps the runner and the error slot; the chain keeps where it is and what it is carrying. */
  const tileChain = useTileIdentifyChain({ setError });

  /** Re-read what a write on one lot or copy can have moved (#1409): the lots it touched, the
   *  order's own figures, and the rows of the cards that are open — never every lot's header. A
   *  written copy or stamp is turned into lots by the server, which alone knows where the copies
   *  sit and which of them a stamp's price reaches. Should it fail to say, everything is re-read. */
  async function refreshTouchedLots(scope: IntakeWriteScope) {
    // A copy's own row edit (#2262): its row is already set, and its lot is the one it names.
    if (scope.rowPatched) return refreshAfterCopyEdit(collectionId, new Set(scope.lotIds ?? []));
    let lotIds: Set<string> | null = new Set(scope.lotIds ?? []);
    if (scope.itemIds?.length || scope.stampIds?.length) {
      const { resolveTouchedLotsAction } = await import("@/app/actions/purchases");
      const r = await resolveTouchedLotsAction(collectionId, purchase.id, {
        lotIds: scope.lotIds,
        itemIds: scope.itemIds,
        stampIds: scope.stampIds,
      });
      lotIds = r.status === "success" ? new Set(r.lotIds) : null;
    }
    await invalidateLotCopiesAfter(collectionId, lotIds);
  }

  /** The caches that say what is held of a stamp, marked out of date where nothing on screen reads them
   *  (#3758): the next tile's window then reads them fresh when it opens, and nothing is read now. */
  function markCopiesStale() {
    for (const queryKey of [
      lotCopiesKeys.all(collectionId),
      inventoryKeys.all(collectionId),
      stampKeys.all(collectionId),
      issueKeys.all(collectionId),
      sortQueueKeyPrefix(collectionId),
    ]) {
      void invalidateWithoutActionItems(queryClient, { queryKey, type: "inactive", refetchType: "none" });
    }
  }

  /** What a written copy can have moved outside the order's own page. */
  function refreshCopies(copies: IntakeWriteScope | "all") {
    // Copies stream in via paginated client queries (#172), so a server refresh alone
    // won't reflect copy/lot mutations — invalidate the lot-copies pages and summaries too.
    if (copies === "all") void invalidateLotCopies(collectionId);
    else void refreshTouchedLots(copies);
    invalidatePurchaseList(collectionId);
    // …and everything the **catalogue** side says about the stamps these copies point at: the
    // copies-held badge and goal mark on every picker row (#348/#3128), the holdings line in
    // the intake step itself (#562), and the stamp's own thumbnail, which a copy's first front
    // photo may have just become (#149's auto-seed, reached from the tile path too).
    //
    // Cheap to be generous with: these queries are inactive while this screen is up, so
    // invalidating them only marks them stale and the refetch happens when the picker is next
    // opened. What it buys is that the picker cannot open on the state of the collection as it
    // was before the last copy was taken in — which is exactly what it did.
    invalidateInventory(collectionId);
    // The Stamps list and the Issues tree for the same reason, and because the stamp edit
    // reached from a purchase row is one of the writes that comes through here (#918).
    void invalidateStampsAndIssues(collectionId);
    // Sort mode's queue (#3370): a copy or its stamp edited from Sort mode shows there at once.
    // Not read at all while Sort mode is closed.
    void queryClient.invalidateQueries({ queryKey: sortQueueKeyPrefix(collectionId) });
  }

  /** The tile window's outcomes and the chain's writes, read again on the page behind them once the
   *  collector has stopped going from tile to tile (#3758). */
  const [tileWindowOpen, setTileWindowOpen] = useState(false);
  const refreshWhenSettled = useSettledRefresh(
    tileWindowOpen || tileChain.tileStep !== "none",
    ({ copies }) => {
      router.refresh();
      // The notification centre follows the order's own summaries, which are on screen (#367); an
      // outcome that touched no copy reads none of them, so it is asked by name.
      if (copies) refreshCopies(copies);
      else void queryClient.invalidateQueries({ queryKey: [ACTION_ITEMS_KEY, collectionId] });
    },
    // Left before that: everything is marked, and which lots were touched is not asked. The
    // notification centre is asked by name, since caches already marked send no event to follow.
    ({ copies }) => {
      router.refresh();
      if (copies) refreshCopies("all");
      void queryClient.invalidateQueries({ queryKey: [ACTION_ITEMS_KEY, collectionId] });
    }
  );

  function run(
    fn: () => Promise<{
      status: string;
      message?: string;
      id?: string;
      refresh?: IntakeWriteScope;
    }>,
    onDone?: (result: { status: string; message?: string; id?: string }) => void
  ) {
    setError(undefined);
    startTransition(async () => {
      const result = await fn();
      if (result.status === "success") {
        // A write that says what it touched re-reads that (#1409); one that does not is about the
        // whole order, and re-reads all of it.
        const scope = result.refresh;
        if (scope?.whenSettled) {
          // The window is closed before anything is marked, or it would read itself again on its way
          // out — and be ahead of the next one in the line of server actions (#3758).
          flushSync(() => onDone?.(result));
          markCopiesStale();
          refreshWhenSettled({ copies: scope });
          return;
        }
        // The server render carries the lots' own lines — status, price, copy count — and the
        // issue headings; a write that moved none of them leaves it, and every lot card with it,
        // alone.
        if (!scope || scope.orderChanged) router.refresh();
        refreshCopies(scope ?? "all");
        onDone?.(result);
      } else if (result.status === "error") {
        setError(result.message);
      }
    });
  }

  // The lots *Move to lot…* chooses among (#1918), named as the tile identification names them.
  const moveLots: MoveLotOption[] = useMemo(
    () =>
      purchase.lots.map((l, i) => ({
        id: l.id,
        label: l.title ?? `Lot ${i + 1}`,
        status: l.status,
        itemCount: l.itemCount,
      })),
    [purchase.lots]
  );

  // The bar's own copy of the bulk dialogs (Store / Move). The cards keep theirs for the per-copy
  // actions on a row; these two belong to the selection, which lives here.
  const selectionEditing = useCopyEditing({
    collectionId,
    purchaseId: purchase.id,
    areas,
    locations,
    conditions,
    certificateStatuses,
    isPending,
    run,
    onBulkDone: clearSelection,
    moveLots,
  });

  // Whole containers resolve to a server-side scope, since their copies run past the loaded rows;
  // a handful of ticks is just a list (#565/#172/#571). Closed lots are in it (#2936): closing a
  // lot froze its money, not the sorting of its copies, so Store and Move to location reach them —
  // only *Move to lot…*, which changes the split, is withheld (`selectionReachesClosedLot`).
  const resolvedSelection = resolveSelection(selection);
  const selectionScope: BulkScopeClient | null =
    resolvedSelection.kind === "scope"
      ? { purchaseId: purchase.id, ...resolvedSelection.scope }
      : null;
  const closedLotIds = new Set(purchase.lots.filter((l) => l.status !== "open").map((l) => l.id));
  const selectionReachesClosedLot = selectionMayReachClosedLot(selection, closedLotIds);
  // A scope cannot be counted on the client — a group ticked under a chip has no local figure and
  // `unpriced` is a valuation, not a column — so the bar's number comes from where the write will
  // read it. An id list needs no round trip.
  const scopeCount = useLotSelectionCount(collectionId, selectionScope).data?.count;
  const selectionCount =
    resolvedSelection.kind === "ids"
      ? resolvedSelection.ids.length
      : resolvedSelection.kind === "scope"
        ? scopeCount
        : 0;
  const selectionTarget: BulkTarget | null =
    resolvedSelection.kind === "ids"
      ? { kind: "ids", ids: resolvedSelection.ids }
      : selectionScope
        ? { kind: "scope", scope: selectionScope, count: selectionCount ?? 0 }
        : null;

  // Apply a delivery-status transition, shared by the inline select and the quick-advance
  // button (#159). Arriving moves copies to "to sort" and can bulk-file them, so it goes
  // through `startArrival` rather than a bare status write (#141).
  //
  // *Completed* (#1449) follows arrival and has its own two doors: from *Arrived* it is marked —
  // at once when nothing is left, through a dialog saying what is when something is — and from
  // *Completed* back to *Arrived* is a bare status write, not a second arrival.
  function applyStatus(next: PurchaseStatus) {
    if (next === purchase.status) return;
    setError(undefined);
    if (next === "completed") {
      if (workDone) markCompleted();
      else setCompleting(true);
      return;
    }
    if (next === "arrived") {
      if (purchase.status === "completed") {
        run(async () => {
          const { reopenCompletedPurchaseAction } = await import("@/app/actions/purchases");
          return reopenCompletedPurchaseAction(collectionId, purchase.id);
        });
      } else {
        startArrival();
      }
      return;
    }
    run(async () => {
      const { setPurchaseStatusAction } = await import("@/app/actions/purchases");
      return setPurchaseStatusAction(collectionId, purchase.id, next);
    });
  }

  /** Mark the order arrived: through the location dialog when it has copies to file, at once when
   *  it has none — an order of packing supplies alone has nothing to put anywhere. */
  function startArrival() {
    setError(undefined);
    if (arrivalAsksForLocation(purchase.lots)) setArriving(true);
    else markArrived(null);
  }

  function markArrived(locationId: string | null) {
    const fd = new FormData();
    if (locationId) fd.set("locationId", locationId);
    run(
      async () => {
        const { markPurchaseArrivedAction } = await import("@/app/actions/purchases");
        return markPurchaseArrivedAction(collectionId, purchase.id, fd);
      },
      () => setArriving(false)
    );
  }

  function markCompleted() {
    run(
      async () => {
        const { markPurchaseCompletedAction } = await import("@/app/actions/purchases");
        return markPurchaseCompletedAction(collectionId, purchase.id);
      },
      () => setCompleting(false)
    );
  }

  // What stands between this order and *Completed* (#1449). *To sort* comes off the order summary,
  // which every copy write re-reads; the tiles and the lots' states off the server render, which
  // identification and closing refresh. Unknown until the summary has loaded, and until then the
  // order cannot be completed — a suggestion made before the count is in could be wrong.
  const workLeft: PurchaseWorkLeft | null = orderSummary
    ? {
        toSort: orderSummary.toSortCount,
        tiles: purchase.unidentifiedTileCount + purchase.parkedTileCount,
        openLots: purchase.lots.filter((l) => l.status === "open").length,
      }
    : null;
  const workDone = workLeft !== null && isPurchaseWorkDone(workLeft);
  const canComplete = purchase.status === "arrived" && workLeft !== null;

  // The next status in the fixed progression, for the one-click advance button (#159). Null at
  // the terminal "completed" state (or an unrecognized status), where the button is hidden — and
  // while *Arrived* cannot be completed yet.
  const statusIdx = PURCHASE_STATUSES.indexOf(purchase.status as PurchaseStatus);
  const nextStatus =
    statusIdx >= 0 && statusIdx < PURCHASE_STATUSES.length - 1
      ? PURCHASE_STATUSES[statusIdx + 1]
      : null;
  const advanceTo = nextStatus === "completed" && !canComplete ? null : nextStatus;

  // An opening balance (#1323) is this same screen over a document that bought nothing: it is named by
  // its title, and has no supplier, platform, shipping or delivery status to show or to set.
  const openingBalance = purchase.kind === "opening_balance";
  // What the status control offers. An opening balance has no delivery status, but is marked
  // completed as a purchase is (#1461): stored `arrived` while it is being worked, which it calls
  // *In progress*, and `completed` once finished — the same two doors, under its own words.
  const statusOptions: { value: PurchaseStatus; label: string; token: string }[] = openingBalance
    ? [
        { value: "arrived", label: "In progress", token: "muted" },
        { value: "completed", ...PURCHASE_STATUS_META.completed },
      ]
    : PURCHASE_STATUSES.map((value) => ({ value, ...PURCHASE_STATUS_META[value] }));

  // The order's header row and its value bar, each drawn twice (#1410): where they sit, and again in
  // the pinned layer once the page has scrolled them away. One element and one set of props, so the
  // pinned copy cannot drift from the one it stands in for.
  const hasCopies = purchase.lots.some((l) => l.itemCount > 0);
  const headerLineActions: RowAction[] = [
    ...(purchase.note
      ? []
      : [
          {
            key: "add-note",
            label: "Add note",
            icon: "notes" as const,
            disabled: isPending,
            onSelect: () => {
              setError(undefined);
              setEditingNote(true);
            },
          },
        ]),
    ...(openingBalance
      ? []
      : [
          {
            key: "add-expense",
            label: "Add expense",
            icon: "add" as const,
            disabled: isPending,
            onSelect: () => {
              setError(undefined);
              setAddingExpense(true);
            },
          },
        ]),
    {
      key: "add-photos",
      label: "Add photos",
      icon: "purchasePhotos" as const,
      disabled: isPending,
      onSelect: () => {
        setError(undefined);
        photoInput.current?.click();
      },
    },
    ...(packingSupplies.length > 0
      ? [
          {
            key: "add-supplies",
            label: "Add packing supplies",
            icon: "add" as const,
            disabled: isPending,
            onSelect: () => {
              setError(undefined);
              setAddingSupplies(true);
            },
          },
        ]
      : []),
    // Offered to a collector who has none yet too: a new kind is made in the dialog (#3753).
    {
      key: "add-postage",
      label: "Add postage stamps",
      icon: "add" as const,
      disabled: isPending,
      onSelect: () => {
        setError(undefined);
        setAddingPostage(true);
      },
    },
    // Moving the whole order's copies to another document (#2123) — offered once there is a copy to
    // move. A closed lot holding copies is not hidden here: the dialog names it, to be reopened.
    ...(hasCopies
      ? [
          {
            key: "move-copies",
            label: "Move copies to…",
            icon: "move" as const,
            hint: "Every copy, to a lot of another purchase or opening balance",
            separatorBefore: true,
            disabled: isPending,
            onSelect: () => {
              setError(undefined);
              setMovingCopies(true);
            },
          },
        ]
      : []),
    // The list row's Delete (#2126), with the list's rule: a lot holding a copy refuses the delete
    // (the copies are the collection, not the document's), so the entry says so instead of offering
    // a confirmation that can only end in the server's refusal.
    {
      key: "delete",
      label: "Delete",
      icon: "delete" as const,
      danger: true,
      separatorBefore: true,
      disabled: isPending || hasCopies,
      hint: hasCopies ? "Not while its lots hold copies" : undefined,
      onSelect: () => {
        setError(undefined);
        setDeleting(true);
      },
    },
  ];
  const headerRow = (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
      <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
        {openingBalance ? purchase.title : purchase.contactName ?? "No supplier"}
      </h2>
      {openingBalance && (
        <Tooltip content="Stamps brought into the collection without being bought. Its copies are in hand from the start, and a lot's opening value, when it has one, is split across the copies as a purchase price would be.">
          <span style={CHIP}>Opening balance</span>
        </Tooltip>
      )}
      {!openingBalance && purchase.platformName && (
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          via {purchase.platformName}
        </span>
      )}
      {/* Where this order came from, when it was settled from a parcel of won lots (#28). The
          bidding record outlives this purchase — deleting it only clears the link — so it is
          worth a way back to. */}
      {purchase.auctionSale && (
        <Tooltip content="Settled from this auction sale — the bids, the lots that were lost, and what each one went for.">
          <Link
            href={`/c/${collectionSlug}/auctions/sales/${purchase.auctionSale.id}`}
            style={{ fontSize: "0.8125rem", color: "var(--color-accent)", textDecoration: "none" }}
          >
            <Icon name="auctionSale" size="sm" /> {purchase.auctionSale.name}
          </Link>
        </Tooltip>
      )}
      {/* …and where it came from when it came from an exchange (#644). Worth saying more loudly
          than the auction link, because it changes how every figure below should be read: no
          money was spent here. The lot prices are the cost basis of the copies that went the
          other way, carried over rather than paid, so the trade is where they came from. */}
      {purchase.trade && (
        <Tooltip content="This order is the incoming half of a trade. No money was spent: each lot is priced at the cost basis of the copies that went the other way, carried over so nothing is invented as profit.">
          <Link
            href={`/c/${collectionSlug}/trades/${purchase.trade.id}`}
            style={{ fontSize: "0.8125rem", color: "var(--color-accent)", textDecoration: "none" }}
          >
            <Icon name="trades" size="sm" /> Traded with {purchase.trade.partnerName} · #
            {purchase.trade.tradeNo}
          </Link>
        </Tooltip>
      )}
      {/* The order date, moved up out of a row of its own (#852). That second row held the
          date, the currency, a shipping chip and the order total; the last two are now rows of
          the values table below and the currency rides on every amount there, so the whole row
          went and the header is a line shorter for it. */}
      <Tooltip content={openingBalance ? "The date of this opening balance" : "When this order was placed"}>
        <span style={CHIP}>{purchase.purchasedAt}</span>
      </Tooltip>
      <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "0.5rem" }}>
        {/* Kept at the top of the sidebar for the weeks an opening balance is being entered (#2504). */}
        <PinToSidebarButton
          collectionId={collectionId}
          kind="purchase"
          id={purchase.id}
          href={`/purchases/${purchase.id}`}
          label={[
            `${openingBalance ? "Opening balance" : "Purchase"} ${formatEntityNo(purchase.purchaseNo)}`,
            intakeDocumentName(purchase),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        {(() => {
          const s = statusOptions.find((o) => o.value === purchase.status) ?? {
            label: purchase.status,
            token: "muted",
          };
          return (
            <>
            <Tooltip
              content={
                openingBalance
                  ? "Mark this opening balance completed once its sorting is done — saves immediately, and it can be moved back to In progress at any time."
                  : "Set the order's delivery status — saves immediately. Choose Arrived to run the arrival flow, and Completed once its sorting is done."
              }
            >
              <select
                aria-label={openingBalance ? "Opening balance completion" : "Purchase status"}
                value={purchase.status}
                disabled={isPending}
                onChange={(e) => applyStatus(e.target.value as PurchaseStatus)}
                style={{
                  ...tintChip(s.token, s.label).style,
                  // Use longhand border props so toggling between muted (no borderColor)
                  // and tinted (borderColor set) statuses doesn't mix the `border`
                  // shorthand with `borderColor` and trip React's rerender warning.
                  border: undefined,
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor:
                    s.token === "muted"
                      ? "var(--color-border)"
                      : `var(--color-${s.token}-border, var(--color-border))`,
                  cursor: "pointer",
                  paddingRight: "1.25rem",
                  appearance: "auto",
                }}
              >
                {statusOptions.map(({ value: v, label }) => (
                  // *Completed* only follows *Arrived* (#1449).
                  <option
                    key={v}
                    value={v}
                    disabled={v === "completed" && purchase.status !== "completed" && !canComplete}
                  >
                    {label}
                  </option>
                ))}
              </select>
            </Tooltip>
            {/* One-click advance to the next step in the fixed progression (#159). Hidden at
                the terminal "completed" status, and on an opening balance, which has no
                progression — only the mark, suggested below (#1461). */}
            {advanceTo && !openingBalance && (
              <Tooltip content={`Advance to ${purchaseStatusLabel(advanceTo)}`}>
                <button
                  type="button"
                  aria-label={`Advance status to ${purchaseStatusLabel(advanceTo)}`}
                  onClick={() => applyStatus(advanceTo)}
                  disabled={isPending}
                  style={{
                    ...CHIP,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: isPending ? "default" : "pointer",
                    fontWeight: 600,
                    lineHeight: 1,
                    padding: "0.25rem 0.5rem",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  →
                </button>
              </Tooltip>
            )}
            </>
          );
        })()}
        {/* The header's own edit (#752): the fields printed on this card and in the line
            below it — supplier, platform, date, currency, shipping — through the Purchases
            list's own dialog, so there is still exactly one editor per order. It sits with the
            status control because that is the other thing on this card that changes the order
            itself rather than its lots. */}
        <Tooltip
          content={
            openingBalance
              ? "Edit the title, date and currency. The lots below are edited on their own cards."
              : "Edit this order's header — supplier, platform, date, currency and shipping. The lots below are edited on their own cards."
          }
        >
          <button
            type="button"
            onClick={() => {
              setError(undefined);
              setEditingHeader(true);
            }}
            disabled={isPending}
            style={{
              ...CHIP,
              display: "inline-flex",
              alignItems: "center",
              gap: "0.25rem",
              cursor: isPending ? "default" : "pointer",
              fontWeight: 600,
              color: "var(--color-text-secondary)",
            }}
          >
            <Icon name="edit" size="sm" /> Edit header
          </button>
        </Tooltip>
        {/* The order's other lines (#1907) — beside *Edit header*, since they too belong to the order
            rather than to a lot. An expense is a purchase's only; *Add packing supplies* waits for a
            supply to be defined, so a collector who never packs parcels is not offered it (#1897). */}
        {headerLineActions.length > 0 && (
          <RowActionsMenu actions={headerLineActions} ariaLabel="Purchase actions" />
        )}
        {/* The suggestion (#1449): once nothing is left, the step the order is waiting for is
            completing it, and it takes the place *Mark arrived* had. Only ever a suggestion — the
            status control above completes an order with work left too, after saying what. */}
        {purchase.status === "arrived" && workDone && (
          <Tooltip
            content={
              openingBalance
                ? "Nothing is left on this opening balance: every copy is sorted, no scan tile is waiting and every lot is closed. Completing it lists it under the Completed filter; it can be moved back at any time."
                : "Nothing is left on this order: every copy is sorted, no scan tile is waiting and every lot is closed. Completing it takes it out of the Arrived filter; it can be moved back at any time."
            }
          >
            <button
              type="button"
              onClick={() => applyStatus("completed")}
              disabled={isPending}
              style={{
                ...INPUT_STYLE,
                width: "auto",
                cursor: "pointer",
                fontWeight: 600,
                color: "#fff",
                background: "var(--color-action-primary)",
                border: "none",
                padding: "0.375rem 0.875rem",
              }}
            >
              Mark completed
            </button>
          </Tooltip>
        )}
        {!openingBalance && !hasPurchaseArrived(purchase.status) && (
          <Tooltip
            content={
              hasCopies
                ? "Mark the whole order arrived: its copies move to “to sort”, ready to be filed"
                : "Mark the whole order arrived"
            }
          >
            <button
              type="button"
              onClick={startArrival}
              disabled={isPending}
              style={{
                ...INPUT_STYLE,
                width: "auto",
                cursor: "pointer",
                fontWeight: 600,
                color: "#fff",
                background: "var(--color-action-primary)",
                border: "none",
                padding: "0.375rem 0.875rem",
              }}
            >
              Mark arrived
            </button>
          </Tooltip>
        )}
      </span>
    </div>
  );
  const orderSummaryBar = {
    total: purchaseHoldings,
    ret: purchaseReturn,
    // What the order cost, in its own currency and in the base one (#852) — the figure the header
    // used to state in part and never in whole. It leads the bar, so it is on screen collapsed; the
    // price/shipping breakdown is behind the expander, those two being what the collector already
    // had separately.
    // Not on an opening balance (#1323): nothing was paid, so an order total with a shipping row
    // under it would state something untrue. Its opening value leads instead (#1325).
    spend: openingBalance ? undefined : purchase.spend,
    openingValue: purchase.openingValue ?? undefined,
    // What the order cost as a share of catalogue (#1395), over every lot with a figure of its own —
    // an upper bound when any of those is (#1510). An opening balance states its opening value's
    // share the same way (#2129); a lot with no value has no figure and is left out of it.
    costToCatalog:
      orderSummary
        ? orderCostToCatalog(
            purchase.lots.map((l) => costToCatalogLot(l, orderSummary.lotCatalogBasis[l.id]))
          )
        : null,
    // How many copies the document holds across its lots (#2143), counted as the Intake documents
    // list counts them (#2125) — every one filed, sold ones included — so the two always agree.
    itemCount: purchase.lots.reduce((sum, l) => sum + l.itemCount, 0),
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {/* The order's header and value bar, pinned (#1410). A large order is a long page, and once
          its lots are being worked the figures a check needs — what it cost, what it is worth, how
          far it is accounted — had scrolled away with the header that says which order it is.

          A **layer of its own rather than the header made sticky**, because pinned, the bar takes
          its collapsed form: a sticky element that shrank on pinning would give its height back to
          the flow and every row beneath would jump by it — the shift the Copies list's banners were
          taken apart over (#848, #884, #885). So the header and the bar stay exactly where they
          are, and a copy of both is shown over the page once they have scrolled under it. The
          layer is out of the flow — zero height, sticky at the top of this column, its content
          hung beneath it — so appearing, disappearing and expanding move nothing.

          It is **always rendered and only hidden** until needed, for the reason the selection bar's
          slot is: what pins below it (the selection bar, the tile bar, the lot and group headers)
          measures its height, and a layer that mounted on demand would report nothing until the
          first time it showed. The height is the same whether it shows or not, so nothing pinned
          below it moves when it comes and goes either.

          The pinned bar opens collapsed every time — its own state, not the remembered choice of
          the bar in the page, and remounted on each pin — and can be opened there; the layer is
          capped at a share of the window and the bar scrolls inside it past that, since a pinned
          block that eats half a laptop screen defeats the point. The negative margin hands back
          the column gap a zero-height item would otherwise still claim. */}
      <div style={{ position: "sticky", top: 0, height: 0, marginBottom: "-1.25rem", zIndex: 6 }}>
        <div
          ref={pinnedHeaderRef}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            visibility: headerPinned ? "visible" : "hidden",
            maxHeight: PINNED_HEADER_MAX_HEIGHT,
            display: "flex",
            flexDirection: "column",
            gap: "0.5rem",
            padding: "0.5rem 0",
            // Opaque, because the lots scroll beneath it.
            background: "var(--color-bg-page)",
            boxShadow: STUCK_SHADOW,
          }}
        >
          <div
            style={{
              flex: "0 0 auto",
              border: "1px solid var(--color-border)",
              borderRadius: "0.75rem",
              background: "var(--color-bg-elevated)",
              padding: "0.625rem 1rem",
            }}
          >
            {headerRow}
          </div>
          <div style={{ flex: "0 1 auto", minHeight: 0, overflowY: "auto" }}>
            <HoldingsSummaryBar key={headerPinned ? "pinned" : "resting"} {...orderSummaryBar} />
          </div>
        </div>
      </div>

      {/* Header summary */}
      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          background: "var(--color-bg-elevated)",
          padding: "1.25rem 1.5rem",
        }}
      >
        {headerRow}
        {purchase.fxRateToBase == null && purchase.currency !== purchase.baseCurrency && (
          <p style={{ margin: "0.75rem 0 0", fontSize: "0.75rem", color: "var(--color-warning, var(--color-text-muted))" }}>
            No exchange rate to {purchase.baseCurrency} is known for this purchase yet, so
            base-currency cost-basis cannot be computed on close. Add a rate first.
          </p>
        )}
      </div>

      {/* Catalog value vs. actual purchase cost across the whole order (#179), and what selling
          the order's copies has realized (#559) — one bar over the one set of copies */}
      {/* Two of these bars sit on this page — this one over the whole order, and one inside every
          expanded lot — so the expanded/collapsed choice is keyed by **role** rather than shared
          (#845). The order's values and a lot's values are different questions, opened for
          different reasons, and one key would have made them open and close together. */}
      <div style={{ position: "relative" }}>
        <HoldingsSummaryBar
          {...orderSummaryBar}
          storageKey={`stamporama:purchase:summaryExpanded:${collectionId}`}
        />
        {/* Where the pinned layer takes over: once the foot of this bar has passed under it. */}
        <div
          ref={headerEndRef}
          aria-hidden
          style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 0 }}
        />
      </div>

      {/* The document's note (#2378), under the figures and above the work — what was agreed, what is
          still missing from the parcel. Drawn once it has one, or while the first is written. */}
      <PurchaseNoteCard
        collectionId={collectionId}
        purchaseId={purchase.id}
        note={purchase.note}
        editing={editingNote}
        onEditingChange={setEditingNote}
        isPending={isPending}
        error={error}
        run={run}
        clearError={() => setError(undefined)}
      />

      {/* Started on the phone (#2006): the mark, the stamps it noted and *Done at the desk*, above
          everything the desk does to complete it. */}
      <PurchasePhoneCard
        collectionId={collectionId}
        purchaseId={purchase.id}
        collectionSlug={collectionSlug}
        toCompleteSince={purchase.toCompleteSince}
        notedStamps={notedStamps}
        isPending={isPending}
        run={run}
      />

      {/* What was bought, as a whole (#2011) — mostly taken on the phone at the fair. Drawn once it
          has a photo; mounted regardless, because the header's *Add photos* opens its file input. */}
      <PurchasePhotosCard
        collectionId={collectionId}
        purchaseId={purchase.id}
        photoIds={photoIds}
        inputRef={photoInput}
        isPending={isPending}
        error={error}
        run={run}
        clearError={() => setError(undefined)}
      />

      {movingCopies && (
        <MoveCopiesToDocumentDialog
          collectionId={collectionId}
          purchaseId={purchase.id}
          sourceName={openingBalance ? "this opening balance" : "this purchase"}
          lots={moveLots}
          onClose={() => setMovingCopies(false)}
          onDone={() => {
            setMovingCopies(false);
            // Every lot of the order may have lost copies: the whole order is re-read.
            run(async () => ({ status: "success" }));
          }}
        />
      )}

      {deleting && (
        <DeletePurchaseDialog
          kind={purchase.kind}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (isPending) return;
            setDeleting(false);
            setError(undefined);
          }}
          onConfirm={() => {
            setError(undefined);
            // Not through `run`: its refresh would re-render a document that no longer exists.
            startTransition(async () => {
              const { deletePurchaseAction } = await import("@/app/actions/purchases");
              const result = await deletePurchaseAction(collectionId, purchase.id);
              if (result.status === "success") {
                invalidatePurchaseList(collectionId);
                toast({ message: purchaseDeletedMessage(purchase.kind) });
                // The list restores the filters it was left with (#1392), so the bare path is it.
                router.push(`/c/${collectionSlug}/purchases`);
              } else if (result.status === "error") setError(result.message);
            });
          }}
        />
      )}

      {/* The order's non-inventory lines (#1390), right under the bar whose *Price* row counts them.
          A purchase's only: an opening balance paid for nothing. Drawn only once it has a line
          (#1907); mounted regardless, because the header's *Add expense* dialog is its own. */}
      {!openingBalance && (
        <PurchaseExpensesCard
          collectionId={collectionId}
          purchaseId={purchase.id}
          currency={purchase.currency}
          expenses={purchase.expenses}
          adding={addingExpense}
          onAddingChange={setAddingExpense}
          isPending={isPending}
          error={error}
          run={run}
          clearError={() => setError(undefined)}
        />
      )}

      {/* The order's packing supplies (#1897): each line a batch of envelopes or cards in its
          supply's stock. On an opening balance too — supplies already on the shelf come in as stamps
          do. Drawn only once it has a line, as the Expenses card is (#1907). */}
      <PurchaseSuppliesCard
        collectionId={collectionId}
        purchaseId={purchase.id}
        currency={purchase.currency}
        openingBalance={openingBalance}
        lines={purchase.supplyLines}
        supplies={packingSupplies}
        adding={addingSupplies}
        onAddingChange={setAddingSupplies}
        isPending={isPending}
        error={error}
        run={run}
        clearError={() => setError(undefined)}
      />

      {/* Postage stamps for franking letters (#3753), each line a batch of its kind. On an opening balance
          too, and drawn only once it has a line, as the packing supplies are. */}
      <PurchasePostageCard
        collectionId={collectionId}
        purchaseId={purchase.id}
        currency={purchase.currency}
        openingBalance={openingBalance}
        lines={purchase.postageLines}
        stamps={postageStamps}
        carriers={carriers}
        baseCurrency={purchase.spend.baseCurrency}
        adding={addingPostage}
        onAddingChange={setAddingPostage}
        isPending={isPending}
        error={error}
        run={run}
        clearError={() => setError(undefined)}
      />

      {/* Card scans (#566, moved here by #586). **Above the lots**, because that is the order the
          pass runs in and the level the card exists at: a parcel arrives, its cards are scanned and
          cut, and only then does each piece become a copy on one of the lines below. A stockbook
          purchase has one lot and reads exactly as it did; a settled auction gains what a section
          per lot could not express.

          It is a section of the order rather than of the screen's copy views, so the by-lot / by-issue
          toggle below leaves it alone — how the copies are grouped is a question about copies. */}
      <ScansCard
        collectionId={collectionId}
        // For the picker a parked tile's shortlist is built from (#607) — the same one this panel
        // opens for the identification itself.
        areas={areas}
        scanning={scanning}
        purchaseId={purchase.id}
        unidentifiedTileCount={purchase.unidentifiedTileCount}
        parkedTileCount={purchase.parkedTileCount}
        discardedTileCount={purchase.discardedTileCount}
        unreviewedCutCount={purchase.unreviewedCutCount}
        commitDetectedCuts={purchase.commitDetectedCuts}
        scanSheetCount={purchase.scanSheetCount}
        documentName={intakeDocumentRef(purchase)}
        canIdentify={purchase.lots.some((l) => l.status === "open")}
        onIdentifyTiles={tileChain.onIdentifyTiles}
        onIdentifyAsPiece={tileChain.onIdentifyAsPiece}
        onReidentifyTile={tileChain.onReidentifyTile}
        onIdentifyIssueRun={tileChain.onIdentifyIssueRun}
        onRepeatIdentification={tileChain.onRepeatIdentification}
        onChanged={() => router.refresh()}
        onTileOutcome={(touchedCopy) => {
          if (touchedCopy) markCopiesStale();
          refreshWhenSettled({ copies: touchedCopy ? "all" : null });
        }}
        onTileWindow={setTileWindowOpen}
        stickyTop={pinnedHeaderHeight}
      />

      {/* Lots — heading, grouping, sorting and the two ways in, on **one** row (#588). The three
          controls are read together ("show me the lots, grouped like this, sorted like that") and
          three stacked lines pushed the first lot card a screenful down on a long order. Wraps
          rather than compressing: a narrow window drops the trailing groups to a second line
          instead of squeezing the select. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "1.25rem",
          flexWrap: "wrap",
        }}
      >
        <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          Lots
        </h3>

        {/* Order-level grouping (#121, #1189): lot cards, then headings by area, year of issue and
            issue — nesting in the order the chips are printed in, whichever of them are on. All
            off = flat list. Only lot-level management (add stamps, close, price…) lives in the
            by-lot view (#121).

            Four independent chips rather than a *Group by …* select, because this row already
            composed two of them and the collector's two asks — *by area* and *areas with years
            inside* — are one press apart that way. The nesting order is fixed rather than
            chosen: a stack the collector could reorder is a second thing to remember for a view
            whose point is that it needs no thought, and area-outside-year is the order a sorting
            pass actually wants. */}
        {purchase.lots.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Group by</span>
            {(
              [
                { on: byLot, set: setByLot, label: "Lot" },
                { on: byArea, set: setByArea, label: "Area" },
                { on: byYear, set: setByYear, label: "Year" },
                { on: byIssue, set: setByIssue, label: "Issue" },
              ] as const
            ).map(({ on, set, label }) => (
              <button
                key={label}
                type="button"
                aria-pressed={on}
                onClick={() => set(!on)}
                style={{
                  ...CHIP,
                  cursor: "pointer",
                  fontWeight: on ? 600 : 500,
                  color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
                  borderColor: on ? "var(--color-accent)" : "var(--color-border)",
                  background: on ? "var(--color-accent-soft)" : "var(--color-bg-page)",
                }}
              >
                {on && <Icon name="check" size="xs" />} {label}
              </button>
            ))}
            {!byLot && groupAxes.length === 0 && (
              <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>Flat list</span>
            )}
          </div>
        )}

        {/* Open or closed lots (#1394). First of the filters, since it is the coarsest: it decides
            which lots are on screen at all, and the two rows after it narrow the copies inside them
            — *Open* with *to sort* is what is left to do. One value at a time, like *Kept for*;
            neither lit is both. */}
        {purchase.lots.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Lot state</span>
            {LOT_STATE_CHIPS.map(({ key, label, hint }) => {
              const on = lotState === key;
              return (
                <Tooltip key={key} content={on ? "Click to show every lot again" : hint}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setStoredLotState(on ? null : key);
                      // The same bargain as the other two chips (#2936): loose ticks stay, the
                      // containers taken under the old lot state go with it.
                      setSelection(dropLotStateContainers);
                    }}
                    style={{
                      ...CHIP,
                      cursor: "pointer",
                      fontWeight: on ? 600 : 500,
                      color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
                      borderColor: on ? "var(--color-accent)" : "var(--color-border)",
                      background: on ? "var(--color-accent-soft)" : "var(--color-bg-page)",
                    }}
                  >
                    {on && <Icon name="check" size="xs" />} {label}
                  </button>
                </Tooltip>
              );
            })}
            {/* Named rather than left to be noticed (#1356's band): a lit *Open* over a closed card
                reads as a filter that is not working. */}
            {byLot && askedForLot && (
              <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                plus the lot you opened
              </span>
            )}
          </div>
        )}

        {/* What still needs something (#743): the counts that used to sit on each lot header, as one
            order-level narrowing. A filing pass asks it of the parcel — "show me everything still
            unpriced" — and only the toolbar can answer that for the flat and by-issue views, which
            have no lot headers to hang a chip on. One value at a time: the three are the values of
            one axis, not three toggles. Combinable with *Kept for*, which is a separate axis. */}
        {purchase.lots.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Still needs</span>
            {NEEDS_FILTERS.map(({ key, token, label, hint }) => {
              const count =
                key === "to-sort"
                  ? (orderSummary?.toSortCount ?? 0)
                  : key === "unpriced"
                    ? (orderSummary?.blockingCount ?? 0)
                    : (orderSummary?.noPhotoCount ?? 0);
              const on = filterMode === key;
              // A chip with nothing behind it is not worth a slot on the row — but the one that is
              // *on* always stays, or the filter hiding every copy would take its own way out with
              // it. (Its count is over the whole order, so it only reaches zero on an empty order.)
              if (count === 0 && !on) return null;
              return (
                <Tooltip key={key} content={on ? "Click to show every copy again" : hint}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => changeFilter(on ? "none" : key)}
                    style={{
                      ...tintChip(token, "").style,
                      cursor: "pointer",
                      fontWeight: on ? 700 : 500,
                      boxShadow: on ? `0 0 0 1px var(--color-${token})` : undefined,
                    }}
                  >
                    {key === "unpriced" && <Icon name="warning" size="sm" />} {label(count)}
                  </button>
                </Tooltip>
              );
            })}
          </div>
        )}

        {/* Disposition filter (#622): show only the copies kept for one purpose, so a filing pass
            can be about the stock or about the collection-bound pieces rather than about
            everything. Combinable with the *Still needs* chips above — "still to sort" and "for
            sale" are two halves of one question. A copy carries the three flags independently, so
            these are three separate narrowings and not a three-way switch. */}
        {purchase.lots.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Kept for</span>
            {DISPOSITION_FILTERS.map(({ key, flag, label, hint }) => {
              const on = dispositionFilter === key;
              return (
                <Tooltip key={key} content={on ? "Click to show every copy again" : hint}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => changeDisposition(on ? null : key)}
                    style={{
                      ...CHIP,
                      cursor: "pointer",
                      fontWeight: on ? 600 : 500,
                      ...dispositionToggleColors(flag, on),
                    }}
                  >
                    {on && <Icon name="check" size="xs" />} {label}
                  </button>
                </Tooltip>
              );
            })}
          </div>
        )}

        {/* Sort order for the copies inside each lot (also the flat / by-issue copy views) (#157).
            Sorts the stamps within a lot, not the lot cards themselves. */}
        {purchase.lots.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Sort copies</span>
            <select
              aria-label="Sort copies by"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value)}
              style={{ ...CHIP, cursor: "pointer", appearance: "auto", paddingRight: "1.25rem" }}
            >
              <option value="added">Order added</option>
              <option value="year">Year</option>
              <option value="catalog">Catalog no.</option>
              <option value="price">Price</option>
              <option value="name">Name</option>
            </select>
            <Tooltip content={sortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}>
              <button
                type="button"
                onClick={() => setSortDir(sortDir === "asc" ? "desc" : "asc")}
                aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}`}
                style={{ ...CHIP, cursor: "pointer", fontWeight: 600 }}
              >
                {sortDir === "asc" ? "↑ Asc" : "↓ Desc"}
              </button>
            </Tooltip>
          </div>
        )}

        {/* Lot cards start collapsed (#382), so the order screen needs the same way out of that
            baseline the offers and auction-sale screens have — hence here, on the toolbar that
            already governs how the lots read. */}
        {purchase.lots.length > 0 && byLot && (
          <button
            type="button"
            onClick={lotExpansion.toggleAll}
            style={{ ...CHIP, cursor: "pointer" }}
          >
            {lotExpansion.allExpanded ? "Collapse all" : "Expand all"}
          </button>
        )}

        {/* The two ways to make a lot, kept at the right edge: they act on the list below rather
            than on how it is drawn, which is what every other control on this row does. */}
        <div style={{ display: "flex", gap: "0.5rem", marginLeft: "auto" }}>
          {/* Sort mode (#3024): the filing pass one copy at a time, over what the filters show —
              always *to sort*, under the *Kept for* and *Lot state* chips. Counted only when the
              list itself is narrowed to *to sort*, the one case the summary already counts exactly. */}
          {purchase.lots.length > 0 && (
            <Tooltip
              content={
                (orderSummary?.toSortCount ?? 0) === 0
                  ? "Nothing on this order is still to sort"
                  : "Put the copies still to sort away one at a time: find each on its card, place it, store the pile"
              }
            >
              <button
                type="button"
                onClick={() => {
                  setSortModeError(undefined);
                  setSortMode(true);
                }}
                disabled={isPending || (orderSummary?.toSortCount ?? 0) === 0}
                style={{
                  ...INPUT_STYLE,
                  width: "auto",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.375rem",
                  cursor: (orderSummary?.toSortCount ?? 0) === 0 ? "not-allowed" : "pointer",
                  opacity: (orderSummary?.toSortCount ?? 0) === 0 ? 0.6 : 1,
                  fontWeight: 600,
                  color: "var(--color-text-primary)",
                  background: "var(--color-bg-elevated)",
                  border: "1px solid var(--color-border-strong)",
                  padding: "0.375rem 0.875rem",
                }}
              >
                <Icon name="scan" size="sm" /> Sort mode
                {filterMode === "to-sort" && orderSummary ? ` · ${orderSummary.filteredCount}` : ""}
              </button>
            </Tooltip>
          )}
          <Tooltip content="Create an empty priced lot, then identify copies into it">
            <button
              type="button"
              onClick={() => setAddingLot(true)}
              disabled={isPending}
              style={{
                ...INPUT_STYLE,
                width: "auto",
                cursor: "pointer",
                fontWeight: 600,
                color: "var(--color-text-primary)",
                background: "var(--color-bg-elevated)",
                border: "1px solid var(--color-border-strong)",
                padding: "0.375rem 0.875rem",
              }}
            >
              Add lot
            </button>
          </Tooltip>
          <Tooltip content="Pick a stamp or issue first, then create the lot around it">
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setWsStep("picker");
              }}
              disabled={isPending}
              style={{
                ...INPUT_STYLE,
                width: "auto",
                cursor: "pointer",
                fontWeight: 600,
                color: "#fff",
                background: "var(--color-action-primary)",
                border: "none",
                padding: "0.375rem 0.875rem",
              }}
            >
              Add lot with stamps
            </button>
          </Tooltip>
        </div>
      </div>

      {error && (
        <div style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{error}</div>
      )}

      {/* Selection action bar (#565/#571) — one for the whole order, above every view of its
          copies, and **pinned** while they scroll (#621): a card of forty is ticked from the top of
          a lot and filed from wherever the last tick happened to be, so a bar that scrolled away
          made *Store* a trip back up the page.
          It pins rather than floats, which is the objection it used to answer: the lot header and
          the issue header pin *below* it — each one measured, none of them overlapping — so the
          three read as one stack and cover nothing, exactly the nesting #172 built. */}
      {/* The pinned slot is mounted for the whole life of the screen and merely *hidden* while
          nothing is ticked: it is what the headers below measure themselves against, and a wrapper
          that came and went with the selection would report a height of zero for the first bar it
          ever showed. Hidden with `display: none` rather than by not rendering, so it claims neither
          space nor one of this column's gaps until it has a bar in it. */}
      <div
        ref={selectionBarSentinelRef}
        style={{ height: 0, display: selectionTarget ? "block" : "none" }}
        aria-hidden
      />
      <div
        ref={selectionBarRef}
        style={{
          display: selectionTarget ? "block" : "none",
          position: "sticky",
          top: pinnedHeaderHeight,
          // Above both pinned headers: they slide beneath this bar, never over it.
          zIndex: 5,
          boxShadow: selectionTarget && selectionBarStuck ? STUCK_SHADOW : undefined,
        }}
      >
        {selectionTarget && (
          <CopySelectionBar
            count={selectionCount}
            isPending={isPending}
            onSelectAll={
              containerBoxState(selection, wholeOrderContainer) === "on"
                ? null
                : () => setSelection((sel) => toggleContainer(sel, wholeOrderContainer))
            }
            wholeOrderIsFiltered={!!dispositionFilter || filterMode !== "none"}
            onClear={clearSelection}
            onStore={() => selectionEditing.setBulkStore(selectionTarget)}
            onMove={() => selectionEditing.setBulkMove(selectionTarget)}
            onMoveToLot={
              selectionEditing.canMoveToLot
                ? () => selectionEditing.setMoveToLot({ target: selectionTarget, fromLotId: null })
                : null
            }
            moveToLotBlocked={selectionReachesClosedLot}
            onRemove={() => selectionEditing.setRemoveTarget(selectionTarget)}
          />
        )}
      </div>

      {purchase.lots.length === 0 ? (
        <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          No lots yet. Add a priced lot, then identify copies into it.
        </p>
      ) : byLot && shownLots.length === 0 ? (
        <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          {lotState === "open" ? "Every lot in this order is closed." : "No lot in this order is closed yet."}
        </p>
      ) : byLot ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {/* Mapped over every lot and not over `shownLots`: a card's index is its place in the
              order, which is what names an untitled lot (*Lot 3*), and hiding a lot before it must
              not renumber it. */}
          {purchase.lots.map((lot, idx) => !shownLots.includes(lot) ? null : (
            <LotCard
              key={lot.id}
              index={idx}
              lot={lot}
              justAdded={lot.id === justAddedLotId}
              arrived={lot.id === arrivedLotId}
              expanded={lotExpansion.isExpanded(lot.id)}
              onToggleExpanded={() => lotExpansion.toggle(lot.id)}
              onCollapse={() => lotExpansion.collapse(lot.id)}
              issueHeaderById={issueHeaderById}
              collectionId={collectionId}
              purchaseId={purchase.id}
              scanning={scanning}
              currency={purchase.currency}
              baseCurrency={purchase.baseCurrency}
              openingBalance={openingBalance}
              areas={areas}
              locations={locations}
              conditions={conditions}
              certificateStatuses={certificateStatuses}
              isPending={isPending}
              unidentifiedTileCount={purchase.unidentifiedTileCount}
              parkedTileCount={purchase.parkedTileCount}
              groupAxes={groupAxes}
              sortKey={sortKey}
              sortDir={sortDir}
              filterMode={filterMode}
              dispositionFilter={dispositionFilter}
              stickyTop={pinnedHeaderHeight + selectionBarHeight}
              selection={selection}
              setSelection={setSelection}
              moveLots={moveLots}
              onRun={run}
            />
          ))}
        </div>
      ) : (
        <OrderCopiesView
          collectionId={collectionId}
          purchaseId={purchase.id}
          lots={purchase.lots}
          issueHeaderById={issueHeaderById}
          baseCurrency={purchase.baseCurrency}
          areas={areas}
          locations={locations}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          groupAxes={groupAxes}
          sortKey={sortKey}
          sortDir={sortDir}
          filterMode={filterMode}
          dispositionFilter={dispositionFilter}
          lotState={lotState}
          stickyTop={pinnedHeaderHeight + selectionBarHeight}
          isPending={isPending}
          selection={selection}
          setSelection={setSelection}
          moveLots={moveLots}
          run={run}
        />
      )}


      {/* Identifying a tile: the stamp, then everything else intake asks (#567) */}
      <TileIdentifyChainDialogs
        chain={tileChain}
        collectionId={collectionId}
        areas={areas}
        scanning={scanning}
        conditions={conditions}
        certificateStatuses={certificateStatuses}
        locations={locations}
        isPending={isPending}
        error={error}
        setError={setError}
        // The one question #586 left to identification. Only the order's **open** lots, since a
        // closed one takes no new copy at all (ADR-0009 §3) and offering it would be offering a
        // refusal.
        lotChoice={{
          purchaseId: purchase.id,
          lots: purchase.lots
            .map((l, i) => ({ id: l.id, label: l.title ?? `Lot ${i + 1}`, status: l.status }))
            .filter((l) => l.status === "open"),
        }}
        run={run}
        onIdentified={() => void invalidateScansQuietly(collectionId)}
      />

      {/* The Purchases list's own header dialog (#120), opened over this order (#752). It edits the
          header and nothing else — the lots and their copies have their own controls below — so
          `run` is what carries the save: the same refresh and the same invalidations every other
          write on this screen goes through, including the list this page was opened from. */}
      {editingHeader && (
        <PurchaseFormDialog
          mode="edit"
          collectionId={collectionId}
          baseCurrency={purchase.baseCurrency}
          today={today}
          purchase={purchase}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setEditingHeader(false);
              setError(undefined);
            }
          }}
          onSubmit={(fd) =>
            run(
              async () => {
                const { updatePurchaseAction } = await import("@/app/actions/purchases");
                return updatePurchaseAction(collectionId, purchase.id, fd);
              },
              () => setEditingHeader(false)
            )
          }
        />
      )}

      {addingLot && (
        <LotDialog
          title="Add lot"
          actionLabel="Add lot"
          openingBalance={openingBalance}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setAddingLot(false);
              setError(undefined);
            }
          }}
          onSubmit={(fd) =>
            run(
              async () => {
                const { createLotAction } = await import("@/app/actions/purchases");
                return createLotAction(collectionId, purchase.id, fd);
              },
              (result) => {
                setAddingLot(false);
                if (result.id) markLotAdded(result.id);
              }
            )
          }
        />
      )}

      {/* Mark order arrived: status → arrived, ordered copies → to sort, optional bulk location */}
      {arriving && (
        <LocationPickerDialog
          title="Mark order arrived"
          message={
            <>
              Marks the whole order arrived and moves its <strong>ordered</strong> copies to{" "}
              <strong>to sort</strong>. Optionally file every copy into one location now (e.g. an
              incoming box) — you can refine each copy later while sorting.
            </>
          }
          actionLabel="Mark arrived"
          locations={locations}
          allowNone
          rememberForCollectionId={collectionId}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setArriving(false);
              setError(undefined);
            }
          }}
          onConfirm={markArrived}
        />
      )}

      {/* Mark order completed with work still left (#1449): say what, and allow it anyway. An
          opening balance is marked the same way, in its own words (#1461). */}
      {completing && workLeft && (
        <ConfirmDialog
          title={openingBalance ? "Mark opening balance completed" : "Mark order completed"}
          message={
            <>
              This {openingBalance ? "opening balance" : "order"} still has{" "}
              {describePurchaseWorkLeft(workLeft).join(", ")}. Mark it completed anyway if you are
              leaving that for later on purpose — nothing becomes read-only, and it can be moved back
              to <strong>{openingBalance ? "In progress" : "Arrived"}</strong> at any time.
            </>
          }
          actionLabel="Mark completed"
          pendingLabel="Marking…"
          variant="primary"
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setCompleting(false);
              setError(undefined);
            }
          }}
          onConfirm={markCompleted}
        />
      )}

      {sortMode && (
        <SortModeDialog
          collectionId={collectionId}
          purchaseId={purchase.id}
          disposition={dispositionFilter}
          lotState={lotState}
          areas={areas}
          locations={locations}
          baseCurrency={purchase.baseCurrency}
          isPending={isPending}
          error={sortModeError}
          onClose={() => setSortMode(false)}
          // The purchase screen's own dialogs, opened over Sort mode (#3370).
          onEditCopy={selectionEditing.setEditCopyItem}
          onEditStamp={selectionEditing.setEditStampItem}
          // A copy found damaged on its way to the strip (#3385, the owner, 2026-12-18): marked
          // *Damaged* (the row's own delivery status, which takes it out of the to-sort round), or
          // removed from its lot (the row menu's *Remove from lot*, which deletes it).
          onDiscard={(item, how, onDiscarded) => {
            setSortModeError(undefined);
            run(
              async () => {
                const fd = new FormData();
                fd.set("itemIds", item.id);
                if (how === "remove") {
                  const { removeLotItemsAction } = await import("@/app/actions/purchases");
                  const r = await removeLotItemsAction(collectionId, purchase.id, fd);
                  if (r.status === "error") {
                    setSortModeError(r.message);
                    return r;
                  }
                  if (r.refusals.length > 0) {
                    const message = r.refusals.map((x) => `${x.copy}: ${x.reason}`).join(" ");
                    setSortModeError(message);
                    return { status: "error", message };
                  }
                  void invalidateScans(collectionId);
                  return {
                    status: "success",
                    refresh: { lotIds: r.lotIds, orderChanged: true },
                  };
                }
                fd.set("purchaseId", purchase.id);
                appendBulkChanges(fd, { deliveryState: "damaged" });
                const { bulkUpdateLotItemsAction } = await import("@/app/actions/purchases");
                const r = await bulkUpdateLotItemsAction(collectionId, fd);
                if (r.status === "error") setSortModeError(r.message);
                return withTouchedLots(r);
              },
              (result) => {
                if (result.status === "success") onDiscarded();
              }
            );
          }}
          onStore={(itemIds, { locationId, locationRef }, onStored) => {
            setSortModeError(undefined);
            run(
              async () => {
                const fd = new FormData();
                fd.set("itemIds", itemIds.join(","));
                fd.set("purchaseId", purchase.id);
                // The Store dialog's own write (#565/#571): storing is sorting, so the copies are
                // marked delivered with their address; the disposition is left as it is (the owner,
                // 2026-12-11, #3024).
                appendBulkChanges(fd, {
                  markSorted: true,
                  keepDisposition: true,
                  locationId,
                  locationRef,
                });
                const { bulkUpdateLotItemsAction } = await import("@/app/actions/purchases");
                const r = await bulkUpdateLotItemsAction(collectionId, fd);
                if (r.status === "error") setSortModeError(r.message);
                return withTouchedLots(r);
              },
              (result) => {
                if (result.status === "success") onStored();
              }
            );
          }}
        />
      )}

      {/* Add lot with stamps — step 1: pick a stamp or a whole issue */}
      {wsStep === "picker" && (
        <StampPickerBrowser
          collectionId={collectionId}
          areas={areas}
          onPick={(picked: PickedStamp) => {
            setWsSelection(pickedSelection(picked));
            setError(undefined);
            setWsStep("condition");
          }}
          onPickIssue={(picked: PickedIssue) => {
            setWsSelection({
              kind: "checklist",
              checklistId: picked.checklistId,
              label: picked.label,
              requiredCount: picked.requiredCount,
            });
            setError(undefined);
            setWsStep("condition");
          }}
          onClose={resetWithStamps}
        />
      )}

      {/* Add lot with stamps — step 2: condition + certificate + location for the copies */}
      {wsStep === "condition" && wsSelection && (
        <IntakeConditionDialog
          selection={wsSelection}
          collectionId={collectionId}
          locationMemory="add"
          scanning={scanning}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          locations={locations}
          isPending={isPending}
          error={error}
          submitLabel="Continue"
          onBack={() => {
            setError(undefined);
            setWsStep("picker");
          }}
          onClose={resetWithStamps}
          onSubmit={(fd) => {
            // Capture the intake choice; the lot is created only at the final price step.
            setWsIntake({
              conditionId: (fd.get("conditionId") as string) ?? "",
              certificateStatusId: (fd.get("certificateStatusId") as string) ?? "",
              locationId: (fd.get("locationId") as string) ?? "",
              locationRef: (fd.get("locationRef") as string) ?? "",
              photoChangeSet: (fd.get("photoChangeSet") as string) ?? "",
              formatId: (fd.get("formatId") as string) ?? "",
              inCollection: (fd.get("inCollection") as string) ?? "false",
              forSale: (fd.get("forSale") as string) ?? "false",
              forTrade: (fd.get("forTrade") as string) ?? "false",
            });
            setError(undefined);
            setWsStep("lot");
          }}
        />
      )}

      {/* Add lot with stamps — step 3: title + price, then create the lot with its copies */}
      {wsStep === "lot" && wsSelection && wsIntake && (
        <LotDialog
          title="Add lot with stamps"
          actionLabel="Create lot"
          openingBalance={openingBalance}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) resetWithStamps();
          }}
          onSubmit={(fd) => {
            if (wsSelection.kind === "stamp") fd.set("stampId", wsSelection.stampId);
            else fd.set("checklistId", wsSelection.checklistId);
            fd.set("conditionId", wsIntake.conditionId);
            fd.set("certificateStatusId", wsIntake.certificateStatusId);
            fd.set("locationId", wsIntake.locationId);
            fd.set("locationRef", wsIntake.locationRef);
            fd.set("formatId", wsIntake.formatId);
            fd.set("inCollection", wsIntake.inCollection);
            fd.set("forSale", wsIntake.forSale);
            fd.set("forTrade", wsIntake.forTrade);
            if (wsIntake.photoChangeSet) fd.set("photoChangeSet", wsIntake.photoChangeSet);
            run(
              async () => {
                const { createLotWithStampsAction } = await import("@/app/actions/purchases");
                return createLotWithStampsAction(collectionId, purchase.id, fd);
              },
              (result) => {
                resetWithStamps();
                if (result.id) markLotAdded(result.id);
              }
            );
          }}
        />
      )}

      {/* The Store / Move dialogs the selection bar opens. */}
      {selectionEditing.dialogs}
    </div>
  );
}

interface LotCardProps {
  index: number;
  lot: LotSummary;
  /** The lot is on an opening balance (#1323): its price is an optional opening value, and it has no
   *  share of any shipping to show. */
  openingBalance: boolean;
  /** Flash the card once right after this lot is created (#158). */
  justAdded: boolean;
  /** The lot named by `?lot=` when the screen opened — what a copy's "Go to purchase" arrived to
   * see (#387), latched by the panel and released once the flash has run (#876). It is scrolled
   * into view and flashed **once**: provenance, not state, so nothing is kept and there is nothing
   * to dismiss. Null again a couple of seconds after an arrival. */
  arrived: boolean;
  /** Whether this lot's copies are shown. Owned by the panel (#382) so the whole order shares
   * one collapsed-by-default rule and a lot added here opens by itself. */
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Shut this card — what a successful close does to it (#1405). */
  onCollapse: () => void;
  issueHeaderById: Record<string, IssueHeader>;
  collectionId: string;
  /** The order this lot belongs to — the card's own remembered view state (its collapsed groups)
   * is kept in that order's entry, so it can be evicted with it. */
  purchaseId: string;
  /** The collection's stated scan resolution (#598), on its way to the tile viewer's measuring
   * tools through the condition dialog this card opens. */
  scanning: ScanningSetup;
  
  currency: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  isPending: boolean;
  /** Scan tiles still waiting on the **order** (#586). The close dialog's nudge, which the tiles
   * moving up to the purchase did not retire: a tile still has no catalogue price and so no weight
   * in this lot's cost split, and it is still the collector's memory that needs the reminder — it
   * is only the scope of "which tiles" that widened from the lot to the parcel they came in. */
  unidentifiedTileCount: number;
  /** Scan tiles **parked** on the order (#597) — still to be identified, waiting on a check that
   * cannot be made at the desk. Named in the close dialog beside the waiting ones for exactly the
   * same reason: either could still become a copy on the lot being closed, and a parked one is the
   * likelier of the two to be forgotten, having deliberately left the queue. */
  parkedTileCount: number;
  /** Group this lot's copies by issue (the order-level "By issue" toggle, #121). */
  /** The heading axes, outermost first (#1189); empty for a flat list. */
  groupAxes: readonly IntakeGroupAxis[];
  /** Copy sort order (order-level control, #157): the field and direction to sort this lot's
   * copies by before rendering. */
  sortKey: string;
  sortDir: string;
  /** The order-level *Still needs* chip (#743) — `to-sort` / `unpriced` / `no photos`, or `none`.
   * Held by the panel since it governs every view of the order at once; this card's own header
   * counts are what it is pressed from, and they no longer press it. */
  filterMode: LotCopyFilter;
  /** The order-level *Kept for* filter (#622), narrowing this card's copies to one disposition.
   * A separate axis from `filterMode` — both may be on, and the list means their intersection. */
  dispositionFilter: CopyDispositionFilter | null;
  /** How far down the viewport this card's own sticky header pins (#621): the height of the pinned
   * selection bar above it, so the two stack instead of overlapping. */
  stickyTop: number;
  /** The order's one selection (#571), held above the cards: a batch on the desk routinely spans
   *  lots, and a selection per card would put an action bar over every one of them. */
  selection: CopySelection;
  setSelection: React.Dispatch<React.SetStateAction<CopySelection>>;
  /** The purchase's lots, for a copy's *Move to lot…* (#1918). */
  moveLots: MoveLotOption[];
  onRun: RunFn;
}

type RunFn = (
  /** `refresh` is what the write touched (#1409); absent, the whole order is re-read. */
  fn: () => Promise<{
    status: string;
    message?: string;
    id?: string;
    refresh?: IntakeWriteScope;
  }>,
  onDone?: (result: { status: string; message?: string; id?: string }) => void
) => void;

/** A bulk write's result, carrying the lots its copies sit in as what it touched (#1409). A result
 *  without them — an error, or a server that did not say — carries nothing, so the whole order is
 *  re-read. */
function withTouchedLots(r: PurchaseActionState) {
  return r.status === "success" && r.lotIds ? { ...r, refresh: { lotIds: r.lotIds } } : r;
}

/** A bulk-action target: either an explicit id list (a single copy from its row menu) or a
 * server-resolved scope with its copy count (a whole lot/issue, which may exceed one page and
 * so can no longer be enumerated client-side, #172). */
type BulkTarget =
  /** `copy` is set when the target is one copy opened from its own row: the change is then that
   *  row's edit (#2262), set at once, rather than a bulk write. */
  | { kind: "ids"; ids: string[]; copy?: ItemListItem }
  | { kind: "scope"; scope: BulkScopeClient; count: number };

function bulkTargetCount(t: BulkTarget): number {
  return t.kind === "ids" ? t.ids.length : t.count;
}

/** Shared copy-editing machinery (#121) used by both the by-lot cards and the order-level
 * flat / by-issue views: the per-copy dialogs (edit copy, edit stamp, identify variant, quick
 * catalog price), the bulk move / mark-sorted dialogs, and `runBulk`. Returns the openers, the
 * shared error, and a `dialogs` node the caller renders once. Keeping this in one place means
 * the two groupings drive identical editing behaviour. */
function useCopyEditing(ctx: {
  collectionId: string;
  /** The order the copies are on, named by a move this screen makes (#2277). */
  purchaseId: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  isPending: boolean;
  run: RunFn;
  /** Called after any bulk change lands, so a caller holding a selection can drop it — the copies
   * it named have just been acted on (#565). */
  onBulkDone?: () => void;
  /** The purchase's lots, which *Move to lot…* chooses among (#1918). */
  moveLots: MoveLotOption[];
}) {
  const { collectionId, areas, locations, conditions, certificateStatuses, isPending, run } = ctx;
  const { onBulkDone, moveLots, purchaseId } = ctx;
  const { invalidateScans } = useInvalidateScans();
  // Catalog-number rendering context for the quick-price dialog (#147): reuse the same
  // per-area vendor maps the copy rows use so numbers format identically.
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const askUmbrella = useUmbrellaPricesQuestion();
  const [editStampItem, setEditStampItem] = useState<ItemListItem | null>(null);
  const [editCopyItem, setEditCopyItem] = useState<ItemListItem | null>(null);
  const [identifyItem, setIdentifyItem] = useState<ItemListItem | null>(null);
  const [quickPriceItem, setQuickPriceItem] = useState<ItemListItem | null>(null);
  // A piece has no condition to price (#2383); its row prices its stamps instead.
  const quickPriceSubject = quickPriceItem ? conditioned(quickPriceItem) : null;
  const [copyError, setCopyError] = useState<string | undefined>();
  const [bulkMove, setBulkMove] = useState<BulkTarget | null>(null);
  const [bulkStore, setBulkStore] = useState<BulkTarget | null>(null);
  /** *Move to lot…* (#1918): the copies, and the lot a single one is on (left out of the choice). */
  const [moveToLot, setMoveToLot] = useState<{
    target: BulkTarget;
    fromLotId: string | null;
  } | null>(null);
  /** What a move that landed did not take — the dialog stays open to name them. */
  const [moveRefusals, setMoveRefusals] = useState<MoveLotRefusal[] | null>(null);
  /** *Remove from lot…* on the ticked copies (#3010), and what a removal that landed did not take. */
  const [removeTarget, setRemoveTarget] = useState<BulkTarget | null>(null);
  const [removeRefusals, setRemoveRefusals] = useState<MoveLotRefusal[] | null>(null);
  /** Whether *Move to lot…* has anywhere to go: a second lot on the purchase. */
  const canMoveToLot = moveLots.length > 1;
  const { toast } = useToast();
  const { patchCopyRow } = useInvalidateLotCopies();
  /** Each copy's latest row edit (#2262), so a save that a later click on the same copy has
   *  overtaken neither sets the row back to its own answer nor undoes the later click. */
  const rowEdits = useRef(new Map<string, number>());

  /**
   * One copy's edit from its own row (#2262) — a disposition chip, the delivery status, the
   * location. The row shows the change at once and the save follows; nothing waits on it, so the
   * next chip, on this copy or another, can be clicked straight away. The lists of copies are not
   * read again: the row is set from what the server says it now holds, and the counts are re-read
   * around it. A failed save puts the row back and says why.
   */
  function editCopyRow(item: ItemListItem, changes: CopyRowChanges) {
    const patch = copyRowPatch(changes);
    const undo = copyRowUndo(item, patch);
    const edit = (rowEdits.current.get(item.id) ?? 0) + 1;
    rowEdits.current.set(item.id, edit);
    const latest = () => rowEdits.current.get(item.id) === edit;
    patchCopyRow(collectionId, item.id, patch);
    run(async () => {
      const fd = new FormData();
      appendBulkChanges(fd, changes);
      const { updateLotCopyAction } = await import("@/app/actions/purchases");
      const r = await updateLotCopyAction(collectionId, item.id, fd);
      if (r.status === "error") {
        if (latest()) patchCopyRow(collectionId, item.id, undo);
        toast({ message: r.message, tone: "error" });
        // Said here, beside the row it was about; the screen's own error line stays clear.
        return { status: "reverted" };
      }
      if (latest()) patchCopyRow(collectionId, item.id, r.copy);
      return { ...r, refresh: { lotIds: r.lotIds, rowPatched: true } };
    });
  }

  /** Apply a bulk change to an explicit id list (a single copy from its row menu). */
  function runBulk(itemIds: string[], changes: BulkCopyChanges) {
    setCopyError(undefined);
    run(
      async () => {
        const fd = new FormData();
        fd.set("itemIds", itemIds.join(","));
        fd.set("purchaseId", purchaseId);
        appendBulkChanges(fd, changes);
        const { bulkUpdateLotItemsAction } = await import("@/app/actions/purchases");
        const r = await bulkUpdateLotItemsAction(collectionId, fd);
        if (r.status === "error") setCopyError(r.message);
        return withTouchedLots(r);
      },
      () => {
        setBulkMove(null);
        setBulkStore(null);
        onBulkDone?.();
      }
    );
  }

  /** Apply a bulk change to a server-resolved scope (whole issue groups, or a whole filtered
   * list), so it covers copies beyond the loaded page (#172/#571). */
  function runScopedBulk(scope: BulkScopeClient, changes: BulkCopyChanges) {
    setCopyError(undefined);
    run(
      async () => {
        const fd = new FormData();
        fd.set("collectionId", collectionId);
        for (const [name, value] of bulkScopeFields(scope)) fd.set(name, value);
        appendBulkChanges(fd, changes);
        const { bulkUpdateLotItemsScopedAction } = await import("@/app/actions/purchases");
        const r = await bulkUpdateLotItemsScopedAction(fd);
        if (r.status === "error") setCopyError(r.message);
        return withTouchedLots(r);
      },
      () => {
        setBulkMove(null);
        setBulkStore(null);
        onBulkDone?.();
      }
    );
  }

  /** Dispatch a bulk change to whichever target kind was opened. */
  function applyBulk(target: BulkTarget, changes: BulkCopyChanges) {
    if (target.kind === "ids") runBulk(target.ids, changes);
    else runScopedBulk(target.scope, changes);
  }

  /** Move copies to another lot of the purchase (#1918). The lots the copies left and the one they
   *  joined are re-read, and so is the order's own render, whose lot lines carry their copy counts.
   *  The card-scan strip too: a tile that became one of these copies shows the lot it is on now. */
  function runMoveToLot(target: BulkTarget, lotId: string) {
    setCopyError(undefined);
    let refused: MoveLotRefusal[] = [];
    run(
      async () => {
        const fd = new FormData();
        if (target.kind === "ids") fd.set("itemIds", target.ids.join(","));
        else {
          fd.set("scoped", "true");
          for (const [name, value] of bulkScopeFields(target.scope)) fd.set(name, value);
        }
        const { moveCopiesToLotAction } = await import("@/app/actions/purchases");
        const r = await moveCopiesToLotAction(collectionId, lotId, fd);
        if (r.status === "error") {
          setCopyError(r.message);
          return r;
        }
        refused = r.refusals;
        void invalidateScans(collectionId);
        return { status: "success", refresh: { lotIds: r.lotIds, orderChanged: true } };
      },
      () => {
        onBulkDone?.();
        if (refused.length > 0) setMoveRefusals(refused);
        else setMoveToLot(null);
      }
    );
  }

  function closeMoveToLot() {
    if (isPending) return;
    setMoveToLot(null);
    setMoveRefusals(null);
    setCopyError(undefined);
  }

  /** Delete the ticked copies (#3010) — *Remove from lot*, for many. The lots they left are re-read,
   *  and so is the order's own render, whose lot lines carry their copy counts; the card-scan strip
   *  too, since its tiles name the copies they became. */
  function runRemove(target: BulkTarget) {
    setCopyError(undefined);
    let refused: MoveLotRefusal[] = [];
    run(
      async () => {
        const fd = new FormData();
        if (target.kind === "ids") fd.set("itemIds", target.ids.join(","));
        else {
          fd.set("scoped", "true");
          for (const [name, value] of bulkScopeFields(target.scope)) fd.set(name, value);
        }
        const { removeLotItemsAction } = await import("@/app/actions/purchases");
        const r = await removeLotItemsAction(collectionId, purchaseId, fd);
        if (r.status === "error") {
          setCopyError(r.message);
          return r;
        }
        refused = r.refusals;
        void invalidateScans(collectionId);
        return { status: "success", refresh: { lotIds: r.lotIds, orderChanged: true } };
      },
      () => {
        onBulkDone?.();
        if (refused.length > 0) setRemoveRefusals(refused);
        else setRemoveTarget(null);
      }
    );
  }

  function closeRemove() {
    if (isPending) return;
    setRemoveTarget(null);
    setRemoveRefusals(null);
    setCopyError(undefined);
  }

  /** The collector's *Confirm* on one copy the agent API added or corrected (#2551). */
  function confirmCopyReview(item: ItemListItem) {
    run(async () => {
      const { confirmCopyApiReviewsAction } = await import("@/app/actions/purchases");
      const r = await confirmCopyApiReviewsAction(collectionId, { itemIds: [item.id] });
      return { ...r, refresh: { lotIds: item.lotId ? [item.lotId] : [], orderChanged: false } };
    });
  }

  function removeCopy(item: ItemListItem) {
    run(async () => {
      const { removeLotItemAction } = await import("@/app/actions/purchases");
      const r = await removeLotItemAction(collectionId, item.id);
      // The lot it left, named here: once off the lot, the copy no longer says which it was.
      return { ...r, refresh: { lotIds: item.lotId ? [item.lotId] : [], orderChanged: true } };
    });
  }

  const dialogs = (
    <>
      {quickPriceSubject && (
        <QuickPriceDialog
          subject={quickPriceSubject}
          collectionId={collectionId}
          areaName={
            quickPriceSubject.areaId ? (areaNameById.get(quickPriceSubject.areaId) ?? null) : null
          }
          primaryVendorId={
            quickPriceSubject.areaId
              ? (primaryVendorByArea.get(quickPriceSubject.areaId) ?? null)
              : null
          }
          vendorMap={vendorMapFor(quickPriceSubject.areaId, quickPriceSubject.issueId)}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setQuickPriceItem(null);
              setCopyError(undefined);
            }
          }}
          onVariantsSaved={() => {
            const it = quickPriceSubject;
            setCopyError(undefined);
            // The variants' prices are already in; this is the re-read. The umbrella's lineage
            // reaches its variants, so every lot holding a copy of the tree is re-read (#1409).
            run(
              async () => ({ status: "success", refresh: { stampIds: [it.stampId] } }),
              () => setQuickPriceItem(null)
            );
          }}
          onSubmit={(entries) => {
            const it = quickPriceSubject;
            setCopyError(undefined);
            run(
              async () => {
                const { quickSetCatalogPricesAction } = await import("@/app/actions/stamps");
                const r = await quickSetCatalogPricesAction(
                  collectionId,
                  it.stampId,
                  it.conditionId,
                  it.certificateStatusId,
                  entries
                );
                if (r.status === "error") setCopyError(r.message);
                // A price is the stamp's, so it reaches every lot holding a copy it values.
                return { ...r, refresh: { stampIds: [it.stampId] } };
              },
              () => setQuickPriceItem(null)
            );
          }}
        />
      )}

      {editCopyItem && (
        <InventoryItemFormDialog
          mode="edit"
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          item={editCopyItem}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setEditCopyItem(null);
              setCopyError(undefined);
            }
          }}
          onSubmit={(fd) => {
            const itemId = editCopyItem.id;
            // A copy re-pointed at another stamp can fall under another issue heading, which the
            // server render supplies.
            const restamped = fd.get("stampId") !== editCopyItem.stampId;
            setCopyError(undefined);
            run(
              async () => {
                const { updateItemAction } = await import("@/app/actions/items");
                const r = await updateItemAction(collectionId, itemId, fd);
                if (r.status === "error") setCopyError(r.message);
                return { ...r, refresh: { itemIds: [itemId], orderChanged: restamped } };
              },
              () => setEditCopyItem(null)
            );
          }}
        />
      )}

      {editStampItem && (
        <StampFormDialog
          mode="edit"
          stampId={editStampItem.stampId}
          collectionId={collectionId}
          stamp={{
            name: editStampItem.stampName,
            issuedDay: editStampItem.issuedDay,
            issuedMonth: editStampItem.issuedMonth,
            issuedYear: editStampItem.issuedYear,
            catalogNumbers: editStampItem.catalogNumbers,
            // Shown wherever a stamp is edited (#3053), with *On Colnect as its parent item* on a variant.
            colnectId: editStampItem.colnectId ?? null,
          }}
          areaVendors={[...vendorMapFor(editStampItem.areaId, editStampItem.issueId).values()]}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setEditStampItem(null);
              setCopyError(undefined);
            }
          }}
          onSubmit={(fd) => {
            const stampId = editStampItem.stampId;
            setCopyError(undefined);
            run(
              async () => {
                const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
                const r = await askUmbrella((answer) =>
                  updateStampWithCatalogAction(collectionId, stampId, withUmbrellaAnswer(fd, answer))
                );
                if (r.status === "error") setCopyError(r.message);
                return { ...r, refresh: { stampIds: [stampId] } };
              },
              () => setEditStampItem(null)
            );
          }}
        />
      )}

      {identifyItem && (
        <IdentifyVariantDialog
          collectionId={collectionId}
          areas={areas}
          item={identifyItem}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setIdentifyItem(null);
              setCopyError(undefined);
            }
          }}
          onSubmit={(fd) => {
            const itemId = identifyItem.id;
            const stampId = identifyItem.stampId;
            setCopyError(undefined);
            run(
              async () => {
                const { resolveItemVariantAction } = await import("@/app/actions/items");
                const r = await resolveItemVariantAction(collectionId, itemId, fd);
                if (r.status === "error") setCopyError(r.message);
                // The stamp too: the variants under it may have been priced on the way.
                return {
                  ...r,
                  refresh: { itemIds: [itemId], stampIds: [stampId], orderChanged: true },
                };
              },
              () => setIdentifyItem(null)
            );
          }}
        />
      )}

      {bulkMove && (
        <LocationPickerDialog
          title="Move copies to location"
          message={
            <>
              Move {bulkTargetCount(bulkMove)} cop{bulkTargetCount(bulkMove) === 1 ? "y" : "ies"}{" "}
              into one location, changing nothing else about them. Choose <em>None</em> to clear
              their location instead.
            </>
          }
          actionLabel="Move here"
          locations={locations}
          allowNone
          rememberForCollectionId={collectionId}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setBulkMove(null);
              setCopyError(undefined);
            }
          }}
          onConfirm={(locationId) => {
            if (bulkMove.kind === "ids" && bulkMove.copy) {
              editCopyRow(bulkMove.copy, { locationId: locationId || null });
              setBulkMove(null);
              setCopyError(undefined);
            } else applyBulk(bulkMove, { locationId: locationId || null });
          }}
        />
      )}

      {moveToLot && (
        <MoveToLotDialog
          count={bulkTargetCount(moveToLot.target)}
          lots={moveLots}
          currentLotId={moveToLot.fromLotId}
          isPending={isPending}
          error={copyError}
          refusals={moveRefusals}
          onClose={closeMoveToLot}
          onConfirm={(lotId) => runMoveToLot(moveToLot.target, lotId)}
        />
      )}

      {removeTarget && (
        <RemoveFromLotDialog
          count={bulkTargetCount(removeTarget)}
          isPending={isPending}
          error={copyError}
          refusals={removeRefusals}
          onClose={closeRemove}
          onConfirm={() => runRemove(removeTarget)}
        />
      )}

      {bulkStore && (
        <StoreCopiesDialog
          count={bulkTargetCount(bulkStore)}
          scope={bulkStore.kind === "ids" ? { itemIds: bulkStore.ids } : bulkStore.scope}
          locations={locations}
          collectionId={collectionId}
          isPending={isPending}
          error={copyError}
          onClose={() => {
            if (!isPending) {
              setBulkStore(null);
              setCopyError(undefined);
            }
          }}
          onConfirm={({ disposition, locationId, locationRef }) =>
            applyBulk(bulkStore, {
              // Storing *is* sorting (#565/#571): the delivery lifecycle already says a
              // `delivered` copy is "sorted and filed", so this is one act with an address on it.
              markSorted: true,
              // A null disposition is the dialog's "leave as is" (#274): send no flags and
              // suppress the server's `inCollection` default.
              ...(disposition ?? { keepDisposition: true }),
              // An absent location is the dialog's own "leave as is" — declaring a batch sorted
              // must not overwrite the filings made copy by copy during the pass (#571). The ref
              // rides with the location it addresses, so it goes only when one was chosen.
              ...(locationId ? { locationId, locationRef } : {}),
            })
          }
        />
      )}
    </>
  );

  return {
    copyError,
    setCopyError,
    runBulk,
    removeCopy,
    confirmCopyReview,
    editCopyRow,
    setBulkMove,
    setBulkStore,
    canMoveToLot,
    setMoveToLot,
    setRemoveTarget,
    setEditCopyItem,
    setEditStampItem,
    setIdentifyItem,
    setQuickPriceItem,
    dialogs,
  };
}

type CopyEditing = ReturnType<typeof useCopyEditing>;

/** One copy row, shared by the by-lot and order-level views (#121): the inventory row plus
 * the lot-specific delivery/disposition/cost chips and the per-copy action menu, all wired to
 * the shared `copy` editing machinery. Inline editing is enabled only when `open` (its lot is
 * still open). */
function CopyRow({
  collectionId,
  item,
  open,
  estimate,
  lotRatio,
  highlight,
  baseCurrency,
  areas,
  locations,
  primaryVendorByArea,
  vendorMapFor,
  copy,
}: {
  collectionId: string;
  item: ItemListItem;
  open: boolean;
  estimate: number | null;
  /** The copy's lot's cost as a share of catalogue (#1395), which its own figure is held against. */
  lotRatio: CostToCatalog | null;
  highlight: boolean;
  baseCurrency: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  primaryVendorByArea: Map<string, string | null>;
  /** Catalog-entry lookup resolved from the copy's area *and* issue, so a per-issue prefix
   * override (#377) reaches the row. */
  vendorMapFor: AreaVendorMaps["vendorMapFor"];
  copy: CopyEditing;
}) {
  const primaryVendorId = item.areaId ? (primaryVendorByArea.get(item.areaId) ?? null) : null;
  const vendorMap = vendorMapFor(item.areaId, item.issueId);
  return (
    <InventoryItemRow
      collectionId={collectionId}
      item={item}
      areas={areas}
      locations={locations}
      baseCurrency={baseCurrency}
      primaryVendorId={primaryVendorId}
      vendorMap={vendorMap}
      isLast={false}
      readOnly={!open}
      opensPage
      highlight={highlight}
      onSetCatalogPrice={open ? () => copy.setQuickPriceItem(item) : undefined}
      onSetLocation={
        open ? () => copy.setBulkMove({ kind: "ids", ids: [item.id], copy: item }) : undefined
      }
      hideDispositions
      // The intake screen's own delivery control lives in `trailingChips` below (#272).
      hideDeliveryState
      // What this copy would change in its collecting goals, not where the stamp stands (#3391).
      goalMark={
        <GoalChangeMark
          collectionId={collectionId}
          purchaseId={item.purchase?.id ?? null}
          copy={{
            itemId: item.id,
            stampId: item.stampId,
            conditionId: item.conditionId,
            certificateStatusId: item.certificateStatusId,
            formatId: item.formatId,
            keepThisOne: item.keepThisOne,
            inCollection: item.inCollection,
            forSale: item.forSale,
            forTrade: item.forTrade,
            noPosition: item.multiStamp || item.candidateTrees >= 2,
          }}
        />
      }
      trailingChips={
        <LotCopyChips
          item={item}
          baseCurrency={baseCurrency}
          estimate={estimate}
          lotRatio={lotRatio}
          onSetDeliveryState={
            open ? (state) => copy.editCopyRow(item, { deliveryState: state }) : undefined
          }
          onSetDisposition={
            open ? (flag, value) => copy.editCopyRow(item, { [flag]: value }) : undefined
          }
        />
      }
      actionsOverride={[
        {
          key: "edit-copy",
          label: "Edit copy",
          icon: "edit",
          onSelect: () => copy.setEditCopyItem(item),
        },
        ...(item.variantToSettle
          ? ([
              {
                key: "identify",
                label: "Identify variant",
                icon: "variant",
                onSelect: () => copy.setIdentifyItem(item),
              },
            ] satisfies RowAction[])
          : []),
        {
          key: "edit-stamp",
          label: "Edit stamp (prices…)",
          icon: "variant",
          onSelect: () => copy.setEditStampItem(item),
        },
        // Only off an open lot, and only with another lot to go to: a closed lot's cost is split.
        ...(open && copy.canMoveToLot
          ? ([
              {
                key: "move-to-lot",
                label: "Move to lot…",
                icon: "move",
                onSelect: () =>
                  copy.setMoveToLot({
                    target: { kind: "ids", ids: [item.id] },
                    fromLotId: item.lotId,
                  }),
              },
            ] satisfies RowAction[])
          : []),
        // What the agent API added or corrected waits for the collector (#2551); confirming it is the
        // only thing that takes the marker off.
        ...(item.apiReview
          ? ([
              {
                key: "confirm-review",
                label: "Confirm review",
                icon: "check",
                onSelect: () => copy.confirmCopyReview(item),
              },
            ] satisfies RowAction[])
          : []),
        {
          key: "remove",
          label: "Remove from lot",
          icon: "remove",
          danger: true,
          separatorBefore: true,
          onSelect: () => copy.removeCopy(item),
        },
      ]}
    />
  );
}

// The pinned-header helpers this screen's cards use now live in `shared/sticky-header.ts` (#637):
// the trade screen pins its sections and their group headings the same way, and two copies of "am I
// stuck yet" would drift.

/** A lot as the cost-to-catalogue figure reads it (#1395): its state and pool off the purchase's own
 * read model — the same pool the live estimate splits — beside its copies' basis from the summary. */
function costToCatalogLot(lot: LotSummary, basis: LotCatalogBasis | undefined): CostToCatalogLot {
  return {
    open: lot.status === "open",
    valued: lot.price != null,
    poolBase: lot.poolBase != null ? Number(lot.poolBase) : null,
    basis: basis ?? EMPTY_LOT_CATALOG_BASIS,
  };
}

/** A copy's live cost-basis estimate for an open lot: its share of the base-currency pool by
 * catalog-price weight, using the whole-lot weight denominator from the summary (#172). Never
 * persisted — the real snapshot is frozen on close. The arithmetic is `estimateCopyCost`, the one
 * the copy's own page and the copies list read theirs by (#1696). Null when the lot is closed, no
 * FX rate is known, or the copy carries no positive weight / was not delivered. */
function estimateFor(
  item: ItemListItem,
  poolBase: number | null,
  weightBase: number,
  open: boolean
): number | null {
  if (!open) return null;
  return estimateCopyCost(
    { deliveryState: item.deliveryState, weight: item.value.baseAmount },
    poolBase,
    weightBase
  ).amount;
}

/** The plain-text controls in the selection action bar (#565) — "select all matching", "clear".
 * Underlined text rather than buttons, so the one real action in the bar reads as the button. */
const SELECTION_LINK: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
  textDecoration: "underline",
};

const COPIES_MUTED_STYLE: React.CSSProperties = {
  padding: "0.875rem 1.25rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

/** Presentational paginated copy list: renders the flattened pages of a copies infinite-query
 * plus the shared infinite-scroll sentinel. The query is passed in so the same rendering serves
 * the lot-scoped and purchase-scoped sources (#172). */
function CopyPageList({
  query,
  renderRow,
  emptyText,
}: {
  query: ReturnType<typeof useLotCopiesInfinite>;
  renderRow: (item: ItemListItem) => React.ReactNode;
  emptyText: string;
}) {
  const items = (query.data?.pages ?? []).flatMap((p) => p.items);

  if (query.isLoading) {
    return <div style={COPIES_MUTED_STYLE}>Loading copies…</div>;
  }
  if (query.isError) {
    return (
      <div style={{ ...COPIES_MUTED_STYLE, color: "var(--color-error)" }}>
        Failed to load copies.
      </div>
    );
  }
  if (items.length === 0) {
    return <div style={COPIES_MUTED_STYLE}>{emptyText}</div>;
  }
  return (
    <>
      {/* One argument on purpose: `map` would otherwise pass its index into whatever second
          parameter a caller's `renderRow` happens to declare. */}
      {items.map((it) => renderRow(it))}
      <InfiniteScrollSentinel
        onLoadMore={() => query.fetchNextPage()}
        hasMore={!!query.hasNextPage}
        isLoading={query.isFetchingNextPage}
      />
    </>
  );
}

/**
 * *What the ticked copies can be done to* (#565/#571) — the two acts, side by side.
 *
 * **Store** puts copies away: an address, the ref card they sit on, what they are kept for, and
 * `delivered`. **Move to location** changes where they live and claims nothing else. They are two
 * buttons rather than one dialog with a *mark them sorted* box, because a collector relocating a
 * card who does not notice a pre-ticked box would silently declare copies sorted that nobody
 * touched — two names that mean different things cannot be got wrong that way.
 *
 * Shared by the lot card and the order-level views, since sorting is what all three are for.
 */
function CopySelectionBar({
  count,
  isPending,
  onSelectAll,
  wholeOrderIsFiltered,
  onClear,
  onStore,
  onMove,
  onMoveToLot,
  moveToLotBlocked,
  onRemove,
}: {
  /** Undefined while the server is still counting a scope — the bar keeps its shape and says so
   *  rather than flashing a wrong number. */
  count: number | undefined;
  isPending: boolean;
  /** Offered while the order is not already wholly ticked. It is the one affordance that reaches
   *  every copy from any view — the flat copy list has no heading to hang a checkbox on — and it
   *  is resolved on the server like every other container (#172). */
  onSelectAll: (() => void) | null;
  /** Whether a disposition chip is narrowing the order (#622) — so the offer says which "whole"
   *  it means rather than promising more than it takes. */
  wholeOrderIsFiltered: boolean;
  onClear: () => void;
  onStore: () => void;
  onMove: () => void;
  /** *Move to lot…* (#1918); null when the purchase has no second lot to move to. */
  onMoveToLot: (() => void) | null;
  /** The selection can reach a closed lot's copy (#2936), whose cost is already split — so the
   *  button stays, disabled, and says why rather than offering a move that refuses those copies. */
  moveToLotBlocked: boolean;
  /** *Remove from lot…* (#3010): deletes the ticked copies, after one confirmation. */
  onRemove: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        padding: "0.5rem 1.25rem",
        borderBottom: "1px solid var(--color-border)",
        background: "var(--color-accent-soft)",
      }}
    >
      <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)" }}>
        {count == null
          ? "Counting the selection…"
          : `${count} cop${count === 1 ? "y" : "ies"} selected`}
      </span>
      {onSelectAll && (
        <Tooltip
          content={
            wholeOrderIsFiltered
              ? "Selects every copy this filter is showing across the order, including the ones further down that have not loaded yet."
              : "Selects every copy in this order, including the ones further down that have not loaded yet."
          }
        >
          <button type="button" onClick={onSelectAll} style={SELECTION_LINK}>
            {wholeOrderIsFiltered ? "Select everything shown" : "Select the whole order"}
          </button>
        </Tooltip>
      )}
      <button type="button" onClick={onClear} style={SELECTION_LINK}>
        Clear
      </button>
      <span style={{ flex: 1 }} />
      <Tooltip content="Take these copies off their lots. A copy on a purchase exists only to fill its lot, so this deletes them.">
        <button
          type="button"
          disabled={isPending || !count}
          onClick={onRemove}
          style={{
            ...INPUT_STYLE,
            width: "auto",
            cursor: isPending ? "not-allowed" : "pointer",
            fontWeight: 600,
            color: "var(--color-error)",
            padding: "0.3125rem 0.75rem",
            whiteSpace: "nowrap",
          }}
        >
          <Icon name="remove" size="sm" /> Remove from lot…
        </button>
      </Tooltip>
      {onMoveToLot && (
        <Tooltip
          content={
            moveToLotBlocked
              ? "Some of these copies are on a closed lot, whose cost is already split. Reopen that lot, or select only copies of open lots, to move them to another lot."
              : "Put these copies on another lot of this purchase, and change nothing else about them."
          }
        >
          <button
            type="button"
            disabled={isPending || !count || moveToLotBlocked}
            onClick={onMoveToLot}
            style={{
              ...INPUT_STYLE,
              width: "auto",
              cursor: isPending || moveToLotBlocked ? "not-allowed" : "pointer",
              fontWeight: 600,
              padding: "0.3125rem 0.75rem",
              whiteSpace: "nowrap",
            }}
          >
            <Icon name="move" size="sm" /> Move to lot…
          </button>
        </Tooltip>
      )}
      <Tooltip content="Change where these copies live, and nothing else about them.">
        <button
          type="button"
          disabled={isPending || !count}
          onClick={onMove}
          style={{
            ...INPUT_STYLE,
            width: "auto",
            cursor: isPending ? "not-allowed" : "pointer",
            fontWeight: 600,
            padding: "0.3125rem 0.75rem",
            whiteSpace: "nowrap",
          }}
        >
          <Icon name="location" size="sm" /> Move to location…
        </button>
      </Tooltip>
      <Tooltip content="Put these copies away: a location, an optional ref, a disposition, and mark them delivered.">
        <button
          type="button"
          disabled={isPending || !count}
          onClick={onStore}
          style={{
            ...INPUT_STYLE,
            width: "auto",
            cursor: isPending ? "not-allowed" : "pointer",
            fontWeight: 600,
            color: "#fff",
            background: "var(--color-action-primary)",
            border: "none",
            padding: "0.3125rem 0.75rem",
            whiteSpace: "nowrap",
          }}
        >
          <Icon name="check" size="sm" /> Store…
        </button>
      </Tooltip>
    </div>
  );
}

/** A lot-scoped paginated copy list (optionally narrowed to one issue group). */
function LotCopyFlatList({
  collectionId,
  lotId,
  params,
  renderRow,
  emptyText,
}: {
  collectionId: string;
  lotId: string;
  params: LotCopiesParams;
  renderRow: (item: ItemListItem) => React.ReactNode;
  emptyText: string;
}) {
  const query = useLotCopiesInfinite(collectionId, lotId, params);
  return <CopyPageList query={query} renderRow={renderRow} emptyText={emptyText} />;
}

/** A purchase-scoped paginated copy list (across every lot), for the order-level view (#172). */
function PurchaseCopyFlatList({
  collectionId,
  purchaseId,
  params,
  renderRow,
  emptyText,
}: {
  collectionId: string;
  purchaseId: string;
  params: LotCopiesParams;
  renderRow: (item: ItemListItem) => React.ReactNode;
  emptyText: string;
}) {
  const query = usePurchaseCopiesInfinite(collectionId, purchaseId, params);
  return <CopyPageList query={query} renderRow={renderRow} emptyText={emptyText} />;
}

/** A collapsible issue-group section (grouped-by-issue view): a sticky header (built from the
 * summary group + issue header) over the group's copies, supplied as `children` so the copy
 * list can be lot-scoped (by-lot view) or purchase-scoped (order view) (#172). */
function IssueGroupSection({
  group,
  header,
  areaName,
  primaryVendorId,
  vendorMap,
  collapsed,
  countLabel,
  stickyTop,
  onToggle,
  select,
  completeness,
  children,
}: {
  group: { key: string; label: string; count: number };
  header: IssueHeader | null;
  areaName: string | null;
  primaryVendorId: string | null;
  vendorMap: Map<string, AreaCatalogEntry>;
  collapsed: boolean;
  /** Wording for the group's copy count. "in lot" ordinarily; "shown" while a filter is narrowing
   * the groups (#622/#623), since the number is then the matching copies rather than the group's
   * whole size. */
  countLabel?: string;
  /** Where this issue header pins — just below the pinned lot header/label above it. */
  stickyTop: number;
  onToggle: () => void;
  /** Tick this whole group into the screen's selection (#571). */
  select?: { state: "on" | "off" | "partial"; onChange: () => void; label: string };
  /** This issue's per-checklist for-sale completeness (#563), absent while it loads. */
  completeness?: ChecklistSetCompleteness[];
  children: React.ReactNode;
}) {
  const { sentinelRef, stuck } = useStuck(stickyTop);
  return (
    <div style={{ borderBottom: "1px solid var(--color-border)" }}>
      <div ref={sentinelRef} style={{ height: 0 }} />
      <div
        style={{
          position: "sticky",
          top: stickyTop,
          zIndex: 2,
          boxShadow: stuck ? STUCK_SHADOW : undefined,
        }}
      >
        <LotIssueGroupHeader
          header={header}
          fallbackLabel={group.label}
          copyCount={group.count}
          {...(countLabel ? { countLabel } : {})}
          areaName={areaName}
          primaryVendorId={primaryVendorId}
          vendorMap={vendorMap}
          collapsed={collapsed}
          onToggle={onToggle}
          select={select}
          completeness={completeness}
        />
      </div>
      {!collapsed && (
        <div
          style={{
            background: "var(--color-bg-elevated)",
            borderTop: "1px solid var(--color-border)",
            marginLeft: "1.25rem",
            borderLeft: "2px solid var(--color-border)",
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** What an issue heading needs to draw itself, resolved once per card rather than per heading. */
interface IssueGroupChrome {
  issueHeaderById: Record<string, IssueHeader>;
  areaNameById: Map<string, string>;
  primaryVendorByArea: Map<string, string | null>;
  vendorMapFor: AreaVendorMaps["vendorMapFor"];
  /** Per-checklist for-sale completeness by issue id (#563), absent while it loads. */
  setCompleteness?: SetCompletenessByIssue;
}

/**
 * The headings a grouped item list draws, however many levels deep (#1189).
 *
 * One recursive renderer rather than a branch per combination of chips: area, year and issue nest
 * in a fixed order, so *what the list looks like* is entirely the shape of the tree the summary
 * sent — the client's only job is to walk it and hand each leaf the scope it was counted under.
 * That scope goes straight back as query parameters, which is what guarantees the rows under a
 * heading are the copies the heading counted.
 */
function CopyGroupSections({
  nodes,
  scope,
  stickyTop,
  collapsedGroups,
  onToggleGroup,
  countLabel,
  issueChrome,
  selectForIssue,
  renderList,
}: {
  nodes: IntakeGroupNode[];
  /** The narrowing accumulated from the levels above; `{}` at the top. */
  scope: IntakeGroupScope;
  stickyTop: number;
  /** Collapsed headings, by their path — so a heading keeps its state when the chips change. */
  collapsedGroups: Set<string>;
  onToggleGroup: (path: string) => void;
  countLabel?: string;
  issueChrome: IssueGroupChrome;
  /** Tick a whole issue heading into the selection (#571). Takes the node, so a caller can
   * decline on a heading holding nothing writable — `undefined` draws no box. */
  selectForIssue?: (
    node: IntakeGroupNode
  ) => { state: "on" | "off" | "partial"; onChange: () => void; label: string } | undefined;
  renderList: (scope: IntakeGroupScope) => React.ReactNode;
}) {
  return (
    <>
      {nodes.map((node) => (
        <CopyGroupSection
          key={node.path}
          node={node}
          scope={scope}
          stickyTop={stickyTop}
          collapsedGroups={collapsedGroups}
          onToggleGroup={onToggleGroup}
          countLabel={countLabel}
          issueChrome={issueChrome}
          selectForIssue={selectForIssue}
          renderList={renderList}
        />
      ))}
    </>
  );
}

function CopyGroupSection({
  node,
  scope,
  stickyTop,
  collapsedGroups,
  onToggleGroup,
  countLabel,
  issueChrome,
  selectForIssue,
  renderList,
}: {
  node: IntakeGroupNode;
  scope: IntakeGroupScope;
  stickyTop: number;
  collapsedGroups: Set<string>;
  onToggleGroup: (path: string) => void;
  countLabel?: string;
  issueChrome: IssueGroupChrome;
  selectForIssue?: (
    node: IntakeGroupNode
  ) => { state: "on" | "off" | "partial"; onChange: () => void; label: string } | undefined;
  renderList: (scope: IntakeGroupScope) => React.ReactNode;
}) {
  const childScope = withGroupScope(scope, node.axis, node.key);
  const collapsed = collapsedGroups.has(node.path);
  const [headerRef, headerHeight] = useMeasuredHeight<HTMLDivElement>();

  if (node.axis === "issue") {
    const header = node.key === NO_GROUP_KEY ? null : issueChrome.issueHeaderById[node.key];
    const areaId = header?.collectionAreaId ?? null;
    return (
      <IssueGroupSection
        group={{ key: node.key, label: node.label, count: node.count }}
        header={header ?? null}
        areaName={areaId ? (issueChrome.areaNameById.get(areaId) ?? null) : null}
        primaryVendorId={areaId ? (issueChrome.primaryVendorByArea.get(areaId) ?? null) : null}
        vendorMap={issueChrome.vendorMapFor(areaId, node.key === NO_GROUP_KEY ? null : node.key)}
        collapsed={collapsed}
        {...(countLabel ? { countLabel } : {})}
        stickyTop={stickyTop}
        completeness={issueChrome.setCompleteness?.[node.key]}
        onToggle={() => onToggleGroup(node.path)}
        // **No tick box once an area or year heading sits above** (#1189). The container a tick
        // records is `{ lot, issueKey }` and is turned back into SQL by the bulk write, which
        // knows nothing about the pile this heading is inside — so on a lot where one issue's
        // copies fall under two years (`issuedYear` differs within an issue) the write would
        // reach copies the collector cannot see, which is the one thing bulk actions must never
        // do. Turning the new chips off gives the tick back.
        select={
          scope.areaKey == null && scope.yearKey == null
            ? selectForIssue?.(node)
            : undefined
        }
      >
        {renderList(childScope)}
      </IssueGroupSection>
    );
  }

  return (
    <div style={{ borderBottom: "1px solid var(--color-border)" }}>
      <div
        ref={headerRef}
        style={{
          position: "sticky",
          top: stickyTop,
          // The same level as the issue heading (#172's `2`) and below the lot header's `3`,
          // because the *geometry* is what keeps these apart: each level pins at its parent's
          // bottom edge, so two headings of this stack can never occupy the same band. A higher
          // value for the outer one would say they compete, and they do not.
          zIndex: 2,
        }}
      >
        <LotGroupHeader
          label={node.label}
          copyCount={node.count}
          {...(countLabel ? { countLabel } : {})}
          collapsed={collapsed}
          onToggle={() => onToggleGroup(node.path)}
        />
      </div>
      {!collapsed && (
        <div
          style={{
            background: "var(--color-bg-elevated)",
            borderTop: "1px solid var(--color-border)",
            marginLeft: "0.75rem",
            borderLeft: "2px solid var(--color-border)",
          }}
        >
          {node.children.length > 0 ? (
            <CopyGroupSections
              nodes={node.children}
              scope={childScope}
              stickyTop={stickyTop + headerHeight}
              collapsedGroups={collapsedGroups}
              onToggleGroup={onToggleGroup}
              countLabel={countLabel}
              issueChrome={issueChrome}
              selectForIssue={selectForIssue}
              renderList={renderList}
            />
          ) : (
            renderList(childScope)
          )}
        </div>
      )}
    </div>
  );
}

function LotCard({
  scanning,
  index,
  lot,
  justAdded,
  arrived,
  expanded,
  onToggleExpanded,
  onCollapse,
  issueHeaderById,
  collectionId,
  purchaseId,
  currency,
  baseCurrency,
  openingBalance,
  areas,
  locations,
  conditions,
  certificateStatuses,
  isPending,
  unidentifiedTileCount,
  parkedTileCount,
  groupAxes,
  sortKey,
  sortDir,
  filterMode,
  dispositionFilter,
  stickyTop,
  selection,
  setSelection,
  moveLots,
  onRun,
}: LotCardProps) {
  const [dialog, setDialog] = useState<
    | "none"
    | "picker"
    | "intake-condition"
    | "attach"
    | "move-copies"
    | "edit-price"
    | "delete"
    | "close"
    | "reopen"
  >("none");
  const [pending, setPending] = useState<PendingSelection | null>(null);
  // Collapsed headings are remembered per lot, inside the order's entry; the grouping itself is
  // an order-level choice passed in as `groupAxes` (#121, #1189).
  const [collapsedGroups, setCollapsedGroups] = usePurchaseCollapsedGroups(
    collectionId,
    purchaseId,
    lot.id
  );
  // Collapsing a heading, at whatever level: the stored key is the heading's **path** (#1189), so
  // the areas stay shut when the collector opens a year inside one, and a heading keeps its state
  // when a chip above it is turned on or off.
  const toggleGroup = useCallback(
    (path: string) =>
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }),
    [setCollapsedGroups]
  );
  const [blockMessage, setBlockMessage] = useState<string | undefined>();
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  // Sticky lot header (#172): pin the name/counts/pool block to the viewport top while its
  // copies scroll, show a drop shadow once pinned, and measure its height so issue-group
  // headers can pin just beneath it.
  const { sentinelRef: headerSentinelRef, stuck: headerStuck } = useStuck(stickyTop);
  const [headerRef, headerHeight] = useMeasuredHeight<HTMLDivElement>();

  // A closed lot shuts itself (#1405): there is nothing left to do in it, and it would otherwise
  // hold the space the next lot needs. The header's viewport position is taken just before, and
  // the window is scrolled after the commit so the header is still there. That matters only when
  // the header is pinned — the collector is down among this lot's copies, the card's top is above
  // the viewport, and without the correction the collapse would leave the scroll offset pointing
  // somewhere below the lot. With the header unpinned the difference is zero and nothing moves.
  //
  // Not the compensation #885 rejected for the selection bar: that one scrolled *down* and clamped
  // on a short page. This one scrolls *up*, by at most the part of the card above the viewport,
  // which the scroll offset always has room for.
  const collapseAnchorRef = useRef<number | null>(null);
  function collapseKeepingHeader() {
    if (!expanded) return;
    collapseAnchorRef.current = headerRef.current?.getBoundingClientRect().top ?? null;
    onCollapse();
  }
  useLayoutEffect(() => {
    const before = collapseAnchorRef.current;
    if (expanded || before == null) return;
    collapseAnchorRef.current = null;
    const after = headerRef.current?.getBoundingClientRect().top;
    if (after != null && after !== before) window.scrollBy(0, after - before);
  }, [expanded, headerRef]);

  // Whether the persisted view prefs are read. The copies list waits for it, so grouping/collapse don't
  // flash from their defaults to the stored values for a returning user (#121).
  const hydrated = useHydrated();

  // Held until the persisted view preferences have been read: both the scroll and the flash fire
  // on this flag, and a card that is still collapsed at that moment is scrolled to at a height it
  // is about to stop having, then flashed while the copies list unfolds underneath it.
  const arrivedNow = arrived && hydrated;

  // Bring the lot the collector came here for into view, once. `block: "center"` rather than the
  // default: this card's own header is sticky, so a card scrolled to the top edge would sit under
  // the toolbar it just scrolled past. Through `shared/motion.ts`, which decides gliding or instant
  // from `prefers-reduced-motion` — under that preference the flash holds still instead of fading
  // (#877), and a page smooth-scrolling itself would have been the one piece of motion left (#1022).
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (arrivedNow) scrollIntoView(cardRef.current, { block: "center" });
  }, [arrivedNow]);

  const copy = useCopyEditing({
    collectionId,
    purchaseId,
    areas,
    locations,
    conditions,
    certificateStatuses,
    isPending,
    run: onRun,
    moveLots,
  });
  const { copyError, setCopyError } = copy;

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = new Map(areas.map((a) => [a.id, a.name]));

  const open = lot.status === "open";

  // The order's chip applies to every card, a closed one included (#743). It used to collapse to
  // "none" on a closed lot, which was right while it was that card's own chip — the count it was
  // pressed from was hidden there — but a screen-wide narrowing that quietly skipped some cards
  // would have the collector reading "unpriced only" over a list holding priced copies.
  //
  // The two filter axes as one value (#622/#743), so the reads, the summary and the containers a
  // tick records cannot end up disagreeing about what is on screen.
  const intakeFilters: IntakeFilterParams = intakeFilterParams(filterMode, dispositionFilter);

  // Whole-lot aggregates (counts, cost-estimate denominator, derived label, issue groups) that
  // the paginated copy list can no longer compute client-side (#172). Fetched once per lot.
  // Keyed by the filters the list is reading with (#623): the issue groups it reports are the ones
  // those filters leave with copies in them, so a group emptied by a chip stops being drawn instead
  // of heading a "No copies.".
  //
  // Once the remembered view is read (#3759), as the order's own summary is: before that every order is
  // drawn by lot, and an order remembered as one list would ask for its lots' figures only to drop them.
  const summaryQuery = useLotSummary(collectionId, lot.id, intakeFilters, groupAxes, hydrated);
  const summary = summaryQuery.data;
  // What this lot has earned back (#559), on the same bar as its cost. Only while the card is
  // open: a collapsed lot draws no bar, so the query would answer nobody.
  const lotReturn = useLotReturn(collectionId, lot.id, hydrated && expanded).data;
  // How close the for-sale stock is to a complete set, per checklist (#563). One read for every
  // issue group on the card — the copies are paged, the groups are not — and only while the card is
  // open *and* grouped by issue, which is the only place the figure is drawn.
  const setCompleteness = useLotSetCompleteness(
    collectionId,
    lot.id,
    hydrated && expanded && groupAxes.includes("issue")
  ).data;
  const totalCount = summary?.totalCount ?? lot.itemCount;
  // Copies actually in the `to sort` state — the header chip and its filter (#375). Copies still
  // `ordered` or `in transit` have not arrived, so nothing about them is waiting on the collector.
  const toSortCount = summary?.toSortCount ?? 0;
  // The wider "not yet through the sort pass" count (ordered / to sort / in transit), used only
  // to warn before closing (#121) — closing a lot whose copies are still ordered is worth a word.
  const unsortedCount = summary?.unsortedCount ?? 0;
  // A copy blocks a close when it stays in the allocation but has no usable catalog weight.
  const blockingCount = summary?.blockingCount ?? 0;
  // Copies with no attached photo yet — surfaced so the collector can find what still needs
  // photographing (#177). Relevant on open and closed lots alike.
  const noPhotoCount = summary?.noPhotoCount ?? 0;
  // Copies the agent API added or corrected and nobody has confirmed (#2551).
  const apiReviewCount = summary?.apiReviewCount ?? 0;
  // Denominator for the live per-copy cost estimate (Σ positive base weight over staying copies).
  const weightBase = summary?.estimateWeightBase ?? 0;
  const groupTree = summary?.groupTree ?? [];
  // What the lot cost as a share of catalogue (#1395) — on its bar, and what a copy's own figure is
  // held against. On an opening balance it is the lot value's share (#2129), and none without one.
  const lotRatio = summary ? lotCostToCatalog(costToCatalogLot(lot, summary.catalogBasis)) : null;

  // Live cost-basis estimate for an open lot needs the base-currency pool, so it is unavailable
  // when no FX rate is known.
  const poolBaseNum = lot.poolBase != null ? Number(lot.poolBase) : null;
  const lotName = lot.title ?? summary?.derivedLabel ?? `Lot ${index + 1}`;
  const [lotNameRef, lotNameCut] = useOverflowing<HTMLSpanElement>(lotName);
  const statusChip = open ? tintChip("accent", "Open") : tintChip("success", "Closed");

  const listParams: LotCopiesParams = {
    sort: sortKey as LotCopySort,
    sortDir: sortDir as "asc" | "desc",
    filter: filterMode,
    ...(dispositionFilter ? { disposition: dispositionFilter } : {}),
  };

  // How many copies the current filters are showing — the number "select everything matching"
  // claims, counted over the whole lot by the summary rather than off the loaded page (#565), and
  // over both axes since #622.
  const filteredCount = summary?.filteredCount ?? totalCount;

  // The container this lot's header checkbox stands for. It carries the chip the tick was taken
  // under, so the write means the set the collector was looking at (#565); pressing a chip retires
  // it (`onFilterChange` below), which is what keeps a filter nothing here can evaluate from ever
  // being judged against a row.
  const lotContainer: CopyContainer = {
    lotId: lot.id,
    ...intakeFilters,
  };
  const lotBoxState = containerBoxState(selection, lotContainer);

  function renderRow(it: ItemListItem) {
    const row = (
      <CopyRow
        collectionId={collectionId}
        item={it}
        open={open}
        estimate={estimateFor(it, poolBaseNum, weightBase, open)}
        lotRatio={lotRatio}
        highlight={blockedIds.has(it.id)}
        baseCurrency={baseCurrency}
        areas={areas}
        locations={locations}
        primaryVendorByArea={primaryVendorByArea}
        vendorMapFor={vendorMapFor}
        copy={copy}
      />
    );
    // A closed lot's copies are ticked like any other (#2936): the row's own controls stay
    // read-only, since they reach the lot's money, but storing a copy is sorting, not money.
    // Where the copy sits comes from the copy itself, not from the heading it happens to be under,
    // so the same selection reads correctly grouped or flat (#571).
    const ref: CopyRef = { id: it.id, lotId: it.lotId ?? null, issueKey: it.issueId ?? "__none__" };
    const checked = isRowSelected(selection, ref);
    return (
      <div
        key={it.id}
        style={{
          display: "flex",
          alignItems: "stretch",
          background: checked ? "var(--color-accent-soft)" : undefined,
        }}
      >
        <CheckCell style={SELECT_STRIP}>
          <input
            type="checkbox"
            checked={checked}
            // Unticking a copy a group or the lot above it covers is an *exclusion*, not a shorter
            // list — the container's other copies run past the loaded rows and cannot be
            // enumerated to replace it (#571). So the box is never frozen, at any level.
            onChange={() => setSelection((s) => toggleRow(s, ref))}
            aria-label="Select this copy"
            style={{ cursor: "pointer" }}
          />
        </CheckCell>
        <div style={{ flex: 1, minWidth: 0 }}>{row}</div>
      </div>
    );
  }

  const actions: RowAction[] = [
    // The collector's *Confirm* on every copy here the agent API added or corrected (#2551) — open
    // or closed, since closing a lot reviews nothing. One copy at a time is the row's own ⋮.
    ...(apiReviewCount > 0
      ? ([
          {
            key: "confirm-review",
            label: `Confirm ${apiReviewCount} cop${apiReviewCount === 1 ? "y" : "ies"} to review`,
            icon: "check",
            hint: "Added or corrected through the agent API",
            onSelect: () =>
              onRun(async () => {
                const { confirmCopyApiReviewsAction } = await import("@/app/actions/purchases");
                const r = await confirmCopyApiReviewsAction(collectionId, { lotId: lot.id });
                if (r.status === "error") setCopyError(r.message);
                return { ...r, refresh: { lotIds: [lot.id], orderChanged: false } };
              }),
          },
        ] satisfies RowAction[])
      : []),
    ...(open
      ? ([
          // "Add stamps" is surfaced as a standalone quick-access button in the header, not here.
          // Attaching an *existing* copy is the correction path beside it (#388) — rare enough to
          // live in the menu, unlike intake, which is what this screen is for.
          {
            key: "attach",
            label: "Attach existing copies…",
            icon: "link",
            hint: "For a copy entered by hand, or filed under the wrong purchase",
            onSelect: () => setDialog("attach"),
          },
          // Its counterpart the other way (#2123): every copy of this lot to another document.
          ...(lot.itemCount > 0
            ? [
                {
                  key: "move-copies",
                  label: "Move copies to…",
                  icon: "move",
                  hint: "Every copy of this lot, to a lot of another purchase or opening balance",
                  onSelect: () => setDialog("move-copies"),
                } satisfies RowAction,
              ]
            : []),
          { key: "price", label: "Edit lot", icon: "edit", onSelect: () => setDialog("edit-price") },
          // The whole-lot bulk entries that used to sit here are gone (#571): the lot header's own
          // checkbox selects every copy the list is showing, and the bar above the rows carries
          // Store and Move. A menu entry beside them would be the third door again.
          {
            key: "close",
            label: "Close lot",
            icon: "locked",
            separatorBefore: true,
            onSelect: () => setDialog("close"),
          },
          {
            key: "delete",
            label: "Delete lot",
            icon: "delete",
            danger: true,
            separatorBefore: true,
            onSelect: () => setDialog("delete"),
          },
        ] satisfies RowAction[])
      : ([
          { key: "reopen", label: "Reopen lot", icon: "unlocked", onSelect: () => setDialog("reopen") },
        ] satisfies RowAction[])),
  ];

  function closeDialog() {
    if (!isPending) {
      setDialog("none");
      setCopyError(undefined);
    }
  }

  return (
    <div
      ref={cardRef}
      // The arrival, said once and then gone (#876): #158's tint plus a ring that fades out with
      // it. Both are painted outside the box model or onto the card's own surface, so nothing
      // below this card moves either as the flash appears or as it passes. What it replaced was a
      // persistent ring and a labelled strip with a ✕: the strip asked the collector to
      // acknowledge how they had got here, which is the interaction budget of something that needs
      // a decision, and the ring implied the state was worth dismissing permanently. It is not
      // state, it is provenance.
      //
      // `.arrival-flash` rather than `.just-added-flash` for a reason this card shares with the
      // auction sale's (#850): the sticky lot header below carries an opaque --color-bg-elevated of
      // its own — always, not only once pinned, since a sticky element that gains a background on
      // sticking would flicker — so a tint on the card shows only *below* the part being pointed
      // at. The ring is what makes it visible there, and the two live in one `@keyframes` because
      // two classes each declaring `animation` do not compose.
      //
      // One class or the other, never both, for that same reason. The two cannot overlap in
      // practice — an arrival is latched on the render the screen opens on and a lot created here
      // is not on it — but the pair reads as a choice rather than as an accident of ordering.
      className={arrivedNow ? "arrival-flash" : justAdded ? "just-added-flash" : undefined}
      style={{
        border: `1px solid ${blockMessage ? "var(--color-error)" : "var(--color-border)"}`,
        borderRadius: "0.75rem",
        background: "var(--color-bg-elevated)",
        overflow: "clip",
      }}
    >
      {/* Lot header + pool line — pinned to the top while scrolling through this lot's copies
          (#172), so the lot name / counts / pool / actions stay in view; released at the card's
          bottom, where the next lot's header takes over. A drop shadow appears once pinned.
          `overflow: clip` on the card (unlike `hidden`) does not trap the sticky, so this
          degrades to a normal header if a browser disagrees. */}
      <div ref={headerSentinelRef} style={{ height: 0 }} />
      <div
        ref={headerRef}
        style={{
          position: "sticky",
          top: stickyTop,
          zIndex: 3,
          background: "var(--color-bg-elevated)",
          boxShadow: headerStuck ? STUCK_SHADOW : undefined,
        }}
      >
      <div style={{ padding: "0.875rem 1.25rem", display: "flex", alignItems: "center", gap: "0.625rem" }}>
        {/* The third checkbox, one level up from an issue group's (#571). It works on a collapsed
            card on purpose: lot cards start collapsed, and making a whole-lot action wait for an
            expand would be the click the ⋮ entries used to save, back by another route. */}
        {/* The box and the caret are clickable across their whole cells, to the header line's top
            and bottom (#1589). */}
        {filteredCount > 0 && (
          <CheckCell bleed={{ top: "0.875rem", bottom: "0.875rem", left: "1.25rem", right: "0.3125rem" }}>
            <Tooltip
              content={
                filterMode === "none" && !dispositionFilter
                  ? "Select every copy in this lot"
                  : "Select every copy the current filter is showing"
              }
            >
              <input
                type="checkbox"
                checked={lotBoxState === "on"}
                ref={(el) => {
                  if (el) el.indeterminate = lotBoxState === "partial";
                }}
                onChange={() => setSelection((sel) => toggleContainer(sel, lotContainer))}
                aria-label="Select every copy this lot is showing"
                style={{ margin: 0, cursor: "pointer" }}
              />
            </Tooltip>
          </CheckCell>
        )}
        <CaretCell
          expanded={expanded}
          onToggle={onToggleExpanded}
          bleed={{
            top: "0.875rem",
            bottom: "0.875rem",
            left: filteredCount > 0 ? "0.3125rem" : "1.25rem",
            right: "0.3125rem",
          }}
        />
        {/* The title takes the width the row has and is shortened only when it genuinely does not
            fit (#1412): a title copied off an auction is long, and the end a fixed cap cut off is
            usually what tells two lots apart. It is the one item on this row that gives way — the
            chips and the price beside it never wrap (`nowrap`), so they keep their place — and a
            title it had to shorten is shown whole on hover. */}
        <Tooltip
          content={
            lot.title
              ? lotNameCut
                ? lotName
                : undefined
              : lotNameCut
                ? `${lotName} — derived from the lot's copies; add a title to name it`
                : "Derived from the lot's copies — add a title to name it"
          }
          maxWidth="32rem"
          style={{ minWidth: 0 }}
        >
          <span
            ref={lotNameRef}
            style={{
              fontWeight: 600,
              color: "var(--color-text-primary)",
              fontStyle: lot.title ? undefined : "italic",
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {lotName}
          </span>
        </Tooltip>
        <span style={statusChip.style}>{statusChip.label}</span>
        <span style={CHIP}>
          {totalCount} cop{totalCount === 1 ? "y" : "ies"}
        </span>
        {/* What this lot still needs, as **counts** (#743). The filter itself is the toolbar's — one
            chip governing every view — but the per-lot breakdown is what a card is worked through
            against, so the numbers stay where they were and simply stopped being buttons. Each is
            over the whole lot, whatever the toolbar is currently showing. */}
        {toSortCount > 0 && open && (
          <Tooltip content="Copies of this lot that have arrived and still await sorting">
            <span style={tintChip("warning", "").style}>{toSortCount} to sort</span>
          </Tooltip>
        )}
        {blockingCount > 0 && open && (
          <Tooltip content="Copies with no catalog price — these would block closing this lot">
            <span style={tintChip("error", "").style}>
              <Icon name="warning" size="sm" /> {blockingCount} unpriced
            </span>
          </Tooltip>
        )}
        {noPhotoCount > 0 && (
          <Tooltip content="Copies of this lot with no photo attached">
            <span style={tintChip("accent", "").style}>{noPhotoCount} no photos</span>
          </Tooltip>
        )}
        {/* What the agent API added or corrected here, waiting for the collector (#2551) — on a
            closed lot too, since closing does not review anything. */}
        {apiReviewCount > 0 && (
          <Tooltip content={describeLotCopiesToReview(apiReviewCount)}>
            <span style={{ ...tintChip("warning", "").style, fontWeight: 600 }}>
              {apiReviewCount} to review · API
            </span>
          </Tooltip>
        )}
        <span style={{ flex: 1 }} />
        {lot.price == null ? (
          // No opening value (#1323): said in words, never `0.00` (#1184).
          <Tooltip content="This lot has no opening value, so its copies' cost is not applicable">
            <span style={{ fontSize: "0.8125rem", fontStyle: "italic", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
              No opening value
            </span>
          </Tooltip>
        ) : (
          <Tooltip content={openingBalance ? "Opening value" : "Lot price"}>
            <span
              style={{
                fontSize: "0.875rem",
                fontVariantNumeric: "tabular-nums",
                color: "var(--color-text-secondary)",
                whiteSpace: "nowrap",
              }}
            >
              {lot.price} {currency}
            </span>
          </Tooltip>
        )}
        {open && (
          <Tooltip content="Identify stamps into this lot">
            <button
              type="button"
              onClick={() => setDialog("picker")}
              disabled={isPending}
              style={{
                ...INPUT_STYLE,
                width: "auto",
                cursor: "pointer",
                fontWeight: 600,
                color: "#fff",
                background: "var(--color-action-primary)",
                border: "none",
                padding: "0.3125rem 0.75rem",
                whiteSpace: "nowrap",
              }}
            >
              <Icon name="add" size="sm" /> Add stamps
            </button>
          </Tooltip>
        )}
        <RowActionsMenu actions={actions} ariaLabel={`Lot ${index + 1} actions`} />
      </div>

      {/* Pool line — part of the pinned header block. An opening balance has no shipping, so its pool
          is its value and says nothing the price beside the title has not (#1323); only the
          base-currency equivalent is worth a chip there. */}
      <div style={{ padding: "0 1.25rem 0.625rem 2.35rem", display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
        {!openingBalance && (
        <Tooltip content="Pool = price + share of shipping (transaction currency)">
          <span style={CHIP}>
            Pool {lot.poolTx} {currency}
          </span>
        </Tooltip>
        )}
        {currency !== baseCurrency && lot.poolBase != null && (
          <Tooltip content={openingBalance ? "Opening value in base currency at the frozen rate" : "Pool in base currency at the frozen rate"}>
            <span style={CHIP}>
              ≈ {lot.poolBase} {baseCurrency}
            </span>
          </Tooltip>
        )}
      </div>
      </div>

      {blockMessage && (
        <div
          style={{
            margin: "0 1.25rem 0.75rem 2.35rem",
            padding: "0.5rem 0.75rem",
            borderRadius: "0.375rem",
            fontSize: "0.8125rem",
            color: "var(--color-error)",
            background: "var(--color-error-soft, var(--color-bg-page))",
            border: "1px solid var(--color-error-border, var(--color-border))",
          }}
        >
          {blockMessage}
        </div>
      )}

      {/* Copies */}
      {expanded && (
        <div style={{ borderTop: "1px solid var(--color-border)" }}>
          {totalCount === 0 ? (
            <div style={COPIES_MUTED_STYLE}>No stamps identified into this lot yet.</div>
          ) : !hydrated ? (
            // Placeholder shown for the initial render (matching SSR) until the persisted
            // grouping/collapse prefs are read, so the list doesn't flash its defaults first.
            <div style={COPIES_MUTED_STYLE}>Loading copies…</div>
          ) : (
            <>
              {/* Catalog value vs. actual purchase cost for this lot (#179), and what selling its
                  copies has brought back (#559) — one bar, since both are about these copies */}
              <div style={{ padding: "0.75rem 1.25rem" }}>
                {/* Every lot bar on the page shares one key (#845), deliberately: they are the
                    same question asked of different lots, so "do I want lot detail today" is the
                    preference, not "do I want it for lot 3". A key per lot would grow localStorage
                    a row at a time and leave a newly opened lot collapsed beside an expanded one. */}
                <HoldingsSummaryBar
                  total={summary?.holdings}
                  ret={lotReturn}
                  // A lot gets the same total (#852): its price plus its share of the order's
                  // shipping, which is what a cost basis is split from. The pool chips above say
                  // the sum but never the share, and they are the *collapsed* lot's only answer,
                  // so both stay — the chip is the shut lot's line, this is the open one's table.
                  spend={openingBalance ? undefined : lot.spend}
                  // An opening balance's lot leads with its own opening value instead (#1325).
                  openingValue={lot.openingValue ?? undefined}
                  costToCatalog={lotRatio}
                  storageKey={`stamporama:purchase:lotSummaryExpanded:${collectionId}`}
                />
              </div>

              {groupAxes.length > 0 ? (
                <CopyGroupSections
                  nodes={groupTree}
                  scope={{}}
                  stickyTop={stickyTop + headerHeight}
                  collapsedGroups={collapsedGroups}
                  onToggleGroup={toggleGroup}
                  countLabel={filterMode !== "none" || dispositionFilter ? "shown" : undefined}
                  issueChrome={{
                    issueHeaderById,
                    areaNameById,
                    primaryVendorByArea,
                    vendorMapFor,
                    setCompleteness,
                  }}
                  selectForIssue={({ key: issueKey }) => ({
                    state: containerBoxState(selection, { ...lotContainer, issueKey }),
                    onChange: () =>
                      setSelection((sel) => toggleContainer(sel, { ...lotContainer, issueKey })),
                    label: "Select this issue's copies",
                  })}
                  renderList={(scope) => (
                    <LotCopyFlatList
                      collectionId={collectionId}
                      lotId={lot.id}
                      params={{ ...listParams, ...scope }}
                      renderRow={renderRow}
                      emptyText="No copies."
                    />
                  )}
                />
              ) : (
                <LotCopyFlatList
                  collectionId={collectionId}
                  lotId={lot.id}
                  params={listParams}
                  renderRow={renderRow}
                  emptyText={
                    filterMode === "unpriced"
                      ? "No unpriced copies."
                      : filterMode === "to-sort"
                        ? "Nothing left to sort."
                        : filterMode === "no-photos"
                          ? "Every copy has a photo."
                          : // A lot with copies, none of them kept for what the order-level chip
                            // asks (#622) — which is not the same thing as an empty lot.
                            dispositionFilter && totalCount > 0
                            ? "No copies in this lot are kept for that."
                            : "No stamps identified into this lot yet."
                  }
                />
              )}
            </>
          )}
        </div>
      )}

      {/* Intake: browse popup to pick a stamp or a whole issue */}
      {dialog === "picker" && (
        <StampPickerBrowser
          collectionId={collectionId}
          areas={areas}
          onPick={(picked: PickedStamp) => {
            setPending(pickedSelection(picked));
            setCopyError(undefined);
            setDialog("intake-condition");
          }}
          onPickIssue={(picked: PickedIssue) => {
            setPending({
              kind: "checklist",
              checklistId: picked.checklistId,
              label: picked.label,
              requiredCount: picked.requiredCount,
            });
            setCopyError(undefined);
            setDialog("intake-condition");
          }}
          onClose={() => setDialog("none")}
        />
      )}

      {/* Intake: condition + certificate before creating the copies */}
      {dialog === "intake-condition" && pending && (
        <IntakeConditionDialog
          selection={pending}
          collectionId={collectionId}
          locationMemory="add"
          scanning={scanning}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          locations={locations}
          isPending={isPending}
          error={copyError}
          onBack={() => {
            if (!isPending) {
              setCopyError(undefined);
              setDialog("picker");
            }
          }}
          onClose={closeDialog}
          onSubmit={(fd) => {
            setCopyError(undefined);
            if (pending.kind === "stamp") fd.set("stampId", pending.stampId);
            else fd.set("checklistId", pending.checklistId);
            const pendingNow = pending;
            onRun(
              async () => {
                const { intakeStampsAction } = await import("@/app/actions/purchases");
                const r = await intakeStampsAction(collectionId, lot.id, fd);
                if (r.status === "error") setCopyError(r.message);
                // The stamp as well as the lot: the intake step prices the stamp and its variants
                // (#593, #1337), and those prices reach every lot holding a copy they value.
                const stampIds = pendingNow.kind === "stamp" ? [pendingNow.stampId] : [];
                return { ...r, refresh: { lotIds: [lot.id], stampIds, orderChanged: true } };
              },
              () => {
                setDialog("none");
                setPending(null);
              }
            );
          }}
        />
      )}

      {/* Attach copies that already exist (#388) — the counterpart to intake above, which
          creates them. */}
      {dialog === "attach" && (
        <AttachCopiesDialog
          collectionId={collectionId}
          lotId={lot.id}
          lotLabel={lotName}
          areas={areas}
          locations={locations}
          baseCurrency={baseCurrency}
          onClose={closeDialog}
          onDone={() => {
            setDialog("none");
            // The dialog owns the mutation; this only refreshes the order and its copy pages.
            onRun(async () => ({ status: "success" }));
          }}
        />
      )}

      {/* Move every copy of this lot to another document (#2123). */}
      {dialog === "move-copies" && (
        <MoveCopiesToDocumentDialog
          collectionId={collectionId}
          purchaseId={purchaseId}
          sourceLotId={lot.id}
          sourceName={lotName}
          lots={[{ id: lot.id, label: lotName, status: lot.status, itemCount: lot.itemCount }]}
          onClose={closeDialog}
          onDone={() => {
            setDialog("none");
            onRun(async () => ({
              status: "success",
              refresh: { lotIds: [lot.id], orderChanged: true },
            }));
          }}
        />
      )}

      {/* Per-copy + bulk editing dialogs (shared with the order-level view) */}
      {copy.dialogs}

      {/* Edit lot (title + price) */}
      {dialog === "edit-price" && (
        <LotDialog
          title="Edit lot"
          actionLabel="Save"
          initialTitle={lot.title}
          initialPrice={lot.price}
          openingBalance={openingBalance}
          isPending={isPending}
          error={copyError}
          onClose={closeDialog}
          onSubmit={(fd) =>
            onRun(
              async () => {
                const { updateLotAction } = await import("@/app/actions/purchases");
                const r = await updateLotAction(collectionId, lot.id, fd);
                if (r.status === "error") setCopyError(r.message);
                // Every lot's pool moves with a price — the shipping is split by it — and the pools
                // arrive with the server render, so that is what is re-read beyond this lot.
                return { ...r, refresh: { lotIds: [lot.id], orderChanged: true } };
              },
              () => setDialog("none")
            )
          }
        />
      )}

      {/* Delete lot */}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete lot"
          message={
            lot.itemCount > 0
              ? `This removes this lot line and its ${lot.itemCount} cop${
                  lot.itemCount === 1 ? "y" : "ies"
                } from the purchase. This cannot be undone.`
              : "This removes this lot line from the purchase."
          }
          actionLabel="Delete lot"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={copyError}
          onClose={closeDialog}
          onConfirm={() =>
            onRun(
              async () => {
                const { deleteLotAction } = await import("@/app/actions/purchases");
                const r = await deleteLotAction(collectionId, lot.id);
                if (r.status === "error") setCopyError(r.message);
                return r;
              },
              () => setDialog("none")
            )
          }
        />
      )}

      {/* Close lot */}
      {dialog === "close" && (
        <ConfirmDialog
          title="Close lot"
          message={
            <>
              {unsortedCount > 0
                ? `${unsortedCount} cop${
                    unsortedCount === 1 ? "y is" : "ies are"
                  } still unsorted (ordered / to sort / in transit). You can still close — closing runs the cost allocation and freezes each copy's cost-basis — but sorting first is recommended. Closing is blocked only if a copy lacks a primary-catalog price for its condition.`
                : lot.price == null
                  ? "This lot has no opening value, so closing freezes no cost — every copy's cost stays not applicable. Closing is still blocked if any copy lacks a primary-catalog price for its condition."
                  : "Closing runs the cost allocation and freezes each copy's cost-basis. Closing is blocked if any copy lacks a primary-catalog price for its condition."}
              {/* A warning, never a block (#566) — the same call the unsorted count makes. A tile
                  has no stamp, so no catalogue price, so no weight in the split: closing without it
                  is arithmetically fine, and it is the collector's memory that needs the nudge.
                  Counted over the **order** since #586, because that is where a card lives now:
                  any of those tiles could still become a copy on this lot, which is exactly why
                  closing it while they wait is worth mentioning. */}
              {unidentifiedTileCount > 0 && (
                <>
                  {" "}
                  <strong>
                    {unidentifiedTileCount} scan tile
                    {unidentifiedTileCount === 1 ? " is" : "s are"} still unidentified
                  </strong>{" "}
                  on this order and {unidentifiedTileCount === 1 ? "takes" : "take"} no share of the
                  cost — they survive the close, but nothing will remind you of them afterwards.
                </>
              )}
              {/* The parked ones are named separately (#597): they are outstanding in the same way
                  and none of the arithmetic changes, but they have deliberately left the queue, so
                  the chip that would otherwise nag about them is silent — which makes this the one
                  place they are put back in front of the collector before the money is frozen. */}
              {parkedTileCount > 0 && (
                <>
                  {" "}
                  <strong>
                    {parkedTileCount} tile{parkedTileCount === 1 ? " is" : "s are"} parked to be
                    checked
                  </strong>{" "}
                  and could still become {parkedTileCount === 1 ? "a copy" : "copies"} on this lot.
                </>
              )}
            </>
          }
          actionLabel="Close lot"
          pendingLabel="Closing…"
          isPending={isPending}
          error={copyError}
          onClose={closeDialog}
          onConfirm={() => {
            setCopyError(undefined);
            setBlockMessage(undefined);
            startCloseTransition();
          }}
        />
      )}

      {/* Reopen lot */}
      {dialog === "reopen" && (
        <ConfirmDialog
          title="Reopen lot"
          message={
            lot.price == null
              ? "Reopening lets you correct the lot, then close it again. Its copies' cost stays not applicable — the lot has no opening value."
              : "Reopening returns every copy's cost-basis to pending so you can correct the lot, then close it again."
          }
          actionLabel="Reopen lot"
          pendingLabel="Reopening…"
          isPending={isPending}
          error={copyError}
          onClose={closeDialog}
          onConfirm={() =>
            onRun(
              async () => {
                const { reopenLotAction } = await import("@/app/actions/purchases");
                const r = await reopenLotAction(collectionId, lot.id);
                if (r.status === "error") setCopyError(r.message);
                return { ...r, refresh: { lotIds: [lot.id], orderChanged: true } };
              },
              () => setDialog("none")
            )
          }
        />
      )}
    </div>
  );

  // Close needs bespoke handling: a "blocked" result is neither success nor a plain error.
  function startCloseTransition() {
    onRun(
      async () => {
        const { closeLotAction } = await import("@/app/actions/purchases");
        const r = await closeLotAction(collectionId, lot.id);
        if (r.status === "blocked") {
          setBlockMessage(r.message);
          setBlockedIds(new Set(r.itemIds));
          setDialog("none");
          // Report as a benign non-success so the shared runner does not also set a
          // generic error; the inline banner carries the detail.
          return { status: "handled" };
        }
        if (r.status === "error") setCopyError(r.message);
        if (r.status === "success") {
          setBlockMessage(undefined);
          setBlockedIds(new Set());
        }
        return { ...r, refresh: { lotIds: [lot.id], orderChanged: true } };
      },
      // Only on success: a refused close keeps the card open, so what blocked it stays in view.
      () => {
        setDialog("none");
        collapseKeepingHeader();
      }
    );
  }
}

/** The order-level copies view (#121), shown when "By lot" grouping is off: every copy in the
 * purchase in one place — a single flat, globally-ordered list, or grouped by issue **across all
 * lots** — with the same inline delivery / disposition / location editing and per-copy menu as
 * the lot cards. Copies stream from one purchase-wide paginated endpoint (#172), so there are no
 * per-lot boundaries here. Lot-level management (add stamps, close, price…) has no home in this
 * view; switch to the by-lot view for that. Each copy stays editable only while its own lot is
 * open, and its estimate uses its own lot's pool + weight base. */
function OrderCopiesView({
  collectionId,
  purchaseId,
  lots,
  issueHeaderById,
  baseCurrency,
  areas,
  locations,
  conditions,
  certificateStatuses,
  groupAxes,
  sortKey,
  sortDir,
  filterMode,
  dispositionFilter,
  lotState,
  stickyTop,
  isPending,
  selection,
  setSelection,
  moveLots,
  run,
}: {
  collectionId: string;
  purchaseId: string;
  lots: LotSummary[];
  issueHeaderById: Record<string, IssueHeader>;
  baseCurrency: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  /** The heading axes, outermost first (#1189); empty for a flat list. */
  groupAxes: readonly IntakeGroupAxis[];
  sortKey: string;
  sortDir: string;
  /** The order-level *Still needs* chip (#743). This view had no way to read it while it was a
   * per-lot chip — there are no lot headers here — which is exactly why it moved to the toolbar. */
  filterMode: LotCopyFilter;
  /** The order-level *Kept for* filter (#622). Both axes are the same values the lot cards read, so
   * switching the grouping does not change what is on screen. */
  dispositionFilter: CopyDispositionFilter | null;
  /** Open or closed lots only (#1394). Read by this view's list and summary, never by the
   * containers its boxes record — see `LotStateFilter`. */
  lotState: LotStateFilter | undefined;
  /** Where the pinned selection bar ends (#621), so the issue headers pin below it. */
  stickyTop: number;
  isPending: boolean;
  /** The order's one selection (#571), shared with the by-lot view — switching how the copies are
   *  grouped is a change of view, not of what was picked. */
  selection: CopySelection;
  setSelection: React.Dispatch<React.SetStateAction<CopySelection>>;
  /** The purchase's lots, for a copy's *Move to lot…* (#1918). */
  moveLots: MoveLotOption[];
  run: RunFn;
}) {
  const copy = useCopyEditing({
    collectionId,
    purchaseId,
    areas,
    locations,
    conditions,
    certificateStatuses,
    isPending,
    run,
    moveLots,
  });
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const hydrated = useHydrated();
  const [collapsedGroups, setCollapsedGroups] = usePurchaseCollapsedGroups(
    collectionId,
    purchaseId,
    ORDER_GROUP_SCOPE
  );
  // Collapsing a heading, at whatever level: the stored key is the heading's **path** (#1189), so
  // the areas stay shut when the collector opens a year inside one, and a heading keeps its state
  // when a chip above it is turned on or off.
  const toggleGroup = useCallback(
    (path: string) =>
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }),
    [setCollapsedGroups]
  );

  // Each copy's lot drives its editability (its lot must be open) and its estimate (its lot's
  // pool + weight base). Pool + status come from the purchase's lots; the per-lot weight base
  // (Σ catalog weight) comes from the purchase summary.
  const poolBaseByLot = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const l of lots) m.set(l.id, l.poolBase != null ? Number(l.poolBase) : null);
    return m;
  }, [lots]);
  const lotStatusByLot = useMemo(() => new Map(lots.map((l) => [l.id, l.status])), [lots]);
  // The same filters the panel reads this summary with, so both share one cached answer — and the
  // issue groups come back over the copies those filters show (#623).
  const intakeFilters: IntakeFilterParams = intakeFilterParams(filterMode, dispositionFilter);
  // The reads add the lot state (#1394), and so do the heading boxes below (#2936): a closed lot's
  // copies can be ticked, so an issue heading ticked under *Open* must not reach the closed ones.
  const readFilters: OrderFilterParams = { ...intakeFilters, ...(lotState ? { lotState } : {}) };
  const summary = usePurchaseSummary(
    collectionId,
    purchaseId,
    readFilters,
    groupAxes,
    hydrated
  ).data;
  const groupTree = summary?.groupTree ?? [];
  // Each lot's cost as a share of catalogue (#1395), which a copy's own figure is held against.
  const lotRatioByLot = useMemo(() => {
    const m = new Map<string, CostToCatalog | null>();
    if (summary) {
      for (const l of lots) {
        m.set(l.id, lotCostToCatalog(costToCatalogLot(l, summary.lotCatalogBasis[l.id])));
      }
    }
    return m;
  }, [lots, summary]);
  // The same figure as the lot cards' (#563), but *from here* means "arrived in this parcel" —
  // these groups are merged across every lot of the order, which is what this view is for.
  const setCompleteness = usePurchaseSetCompleteness(
    collectionId,
    purchaseId,
    groupAxes.includes("issue")
  ).data;

  const listParams: LotCopiesParams = {
    sort: sortKey as LotCopySort,
    sortDir: sortDir as "asc" | "desc",
    ...readFilters,
  };

  const renderRow = (it: ItemListItem) => {
    const lotId = it.lotId ?? "";
    const open = lotStatusByLot.get(lotId) === "open";
    const poolBase = poolBaseByLot.get(lotId) ?? null;
    const weightBase = summary?.lotWeightBase[lotId] ?? 0;
    const row = (
      <CopyRow
        collectionId={collectionId}
        item={it}
        open={open}
        estimate={estimateFor(it, poolBase, weightBase, open)}
        lotRatio={lotRatioByLot.get(lotId) ?? null}
        highlight={false}
        baseCurrency={baseCurrency}
        areas={areas}
        locations={locations}
        primaryVendorByArea={primaryVendorByArea}
        vendorMapFor={vendorMapFor}
        copy={copy}
      />
    );
    // Every copy can be ticked, a closed lot's too (#2936), exactly as on its own lot card.
    const ref: CopyRef = { id: it.id, lotId: it.lotId ?? null, issueKey: it.issueId ?? "__none__" };
    const checked = isRowSelected(selection, ref);
    return (
      <div
        key={it.id}
        style={{
          display: "flex",
          alignItems: "stretch",
          background: checked ? "var(--color-accent-soft)" : undefined,
        }}
      >
        <CheckCell style={SELECT_STRIP}>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => setSelection((sel) => toggleRow(sel, ref))}
            aria-label="Select this copy"
            style={{ cursor: "pointer" }}
          />
        </CheckCell>
        <div style={{ flex: 1, minWidth: 0 }}>{row}</div>
      </div>
    );
  };

  return (
    <div
      style={{
        border: "1px solid var(--color-border)",
        borderRadius: "0.75rem",
        background: "var(--color-bg-elevated)",
        overflow: "clip",
      }}
    >
      {!hydrated ? (
        <div style={COPIES_MUTED_STYLE}>Loading copies…</div>
      ) : lots.length === 0 ? (
        <div style={COPIES_MUTED_STYLE}>No copies identified into this order yet.</div>
      ) : groupAxes.length > 0 ? (
        <CopyGroupSections
          nodes={groupTree}
          scope={{}}
          stickyTop={stickyTop}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
          countLabel={filterMode !== "none" || dispositionFilter || lotState ? "shown" : undefined}
          issueChrome={{
            issueHeaderById,
            areaNameById,
            primaryVendorByArea,
            vendorMapFor,
            setCompleteness,
          }}
          selectForIssue={(node) =>
            // A heading the filters emptied (kept in place so the list does not jump) has nothing
            // to tick, and a box that writes nothing is worse than no box.
            node.count > 0
              ? {
                  state: containerBoxState(selection, { issueKey: node.key, ...readFilters }),
                  onChange: () =>
                    setSelection((sel) =>
                      toggleContainer(sel, { issueKey: node.key, ...readFilters })
                    ),
                  label: "Select this issue's copies",
                }
              : undefined
          }
          renderList={(scope) => (
            <PurchaseCopyFlatList
              collectionId={collectionId}
              purchaseId={purchaseId}
              params={{ ...listParams, ...scope }}
              renderRow={renderRow}
              emptyText="No copies."
            />
          )}
        />
      ) : (
        <PurchaseCopyFlatList
          collectionId={collectionId}
          purchaseId={purchaseId}
          params={listParams}
          renderRow={renderRow}
          emptyText={
            filterMode === "unpriced"
              ? "No unpriced copies."
              : filterMode === "to-sort"
                ? "Nothing left to sort."
                : filterMode === "no-photos"
                  ? "Every copy has a photo."
                  : dispositionFilter
                    ? "No copies in this order are kept for that."
                    : lotState === "open"
                      ? "No copies in this order's open lots."
                      : lotState === "closed"
                        ? "No copies in this order's closed lots."
                        : "No copies identified into this order yet."
          }
        />
      )}
      {copy.dialogs}
    </div>
  );
}

interface LotDialogProps {
  title: string;
  actionLabel: string;
  initialTitle?: string | null;
  initialPrice?: string | null;
  /** On an opening balance the price is an **optional opening value** (#1323): blank means none,
   *  which is never the same as `0`. */
  openingBalance?: boolean;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (formData: FormData) => void;
}

/** Dialog for a lot's title (optional) and price (add lot / edit lot). */
function LotDialog({
  title,
  actionLabel,
  initialTitle,
  initialPrice,
  openingBalance = false,
  isPending,
  error,
  onClose,
  onSubmit,
}: LotDialogProps) {
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }
  return (
    <DialogShell title={title} onClose={onClose} maxWidth="24rem">
      <form style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }} onSubmit={handleSubmit}>
        <DialogBody>
          <div style={{ marginBottom: "1rem" }}>
            <LabelWithError htmlFor="lot-title">Title (optional)</LabelWithError>
            <TextInput
              id="lot-title"
              name="title"
              placeholder="e.g. Album Polska 1950s"
              defaultValue={initialTitle ?? ""}
              autoFocus
              disabled={isPending}
              style={INPUT_STYLE}
            />
            <p style={{ margin: "0.375rem 0 0", fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
              Leave blank to label the lot by the stamps you add to it.
            </p>
          </div>
          <LabelWithError htmlFor="lot-price">
            {openingBalance ? "Opening value (optional)" : "Lot price"}
          </LabelWithError>
          <NumericInput
            kind="amount"
            id="lot-price"
            name="price"
            required={!openingBalance}
            defaultValue={initialPrice ?? ""}
            disabled={isPending}
            style={INPUT_STYLE}
          />
          {openingBalance && (
            <p style={{ margin: "0.375rem 0 0", fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
              What this material is worth to you, split across its copies as a purchase price would
              be. Leave blank when it has none — its copies&rsquo; cost is then not applicable.
            </p>
          )}
        </DialogBody>
        <DialogActions actionLabel={isPending ? "Saving…" : actionLabel} onCancel={onClose} disabled={isPending} error={error} />
      </form>
    </DialogShell>
  );
}


/** A small dialog that picks one storage location (tree-select) and confirms — reused by the
 * arrival flow (optional "incoming box") and the bulk "move copies to location" actions
 * (#121). With `allowNone` the confirm is enabled with no location chosen (arrival / clearing);
 * otherwise a location must be selected. When `rememberForCollectionId` is set, the picker
 * pre-fills with the last location these two used in that collection — their own memory (#3408),
 * apart from identification's and storing's — and stores the chosen one on
 * confirm, so repeated filing defaults to where you just filed. */
function LocationPickerDialog({
  title,
  message,
  actionLabel,
  locations,
  initialLocationId,
  allowNone = false,
  rememberForCollectionId,
  isPending,
  error,
  onClose,
  onConfirm,
}: {
  title: string;
  message: React.ReactNode;
  actionLabel: string;
  locations: LocationData[];
  initialLocationId?: string;
  allowNone?: boolean;
  rememberForCollectionId?: string;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (locationId: string) => void;
}) {
  const [locationId, setLocationIdNow] = useState(() => {
    if (initialLocationId) return initialLocationId;
    if (!rememberForCollectionId) return "";
    // Restore the last-used location, but only if it still exists and can hold copies.
    return readLastLocation("move", rememberForCollectionId, locations);
  });
  // *last used* beside Location while it holds the remembered one (#3408).
  const [fromLast, setFromLast] = useState(!initialLocationId && locationId !== "");
  const setLocationId = (id: string) => {
    setLocationIdNow(id);
    setFromLast(false);
  };
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);
  const canConfirm = !isPending && (allowNone || locationId !== "");
  return (
    <DialogShell title={title} onClose={onClose} maxWidth="26rem">
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (rememberForCollectionId && locationId) {
            writeLastLocation("move", rememberForCollectionId, locationId);
          }
          onConfirm(locationId);
        }}
      >
        <DialogBody>
          <p style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
            {message}
          </p>
          <LabelWithError htmlFor="loc-picker-button">
            Location
            <SeedOriginNote origin={fromLast ? "last-used" : null} />
          </LabelWithError>
          {locations.length === 0 ? (
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              No locations defined yet. Add some on the Locations screen first.
            </p>
          ) : (
            <LocationTreeSelect
              locations={locations}
              locationTree={locationTree}
              name="locationId"
              selectedId={locationId}
              onSelectedIdChange={setLocationId}
              onlyAssignableSelectable
              disabled={isPending}
              noneOptionLabel="— None"
            />
          )}
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Working…" : actionLabel}
          onCancel={onClose}
          disabled={!canConfirm}
          error={error}
        />
      </form>
    </DialogShell>
  );
}

/**
 * Record, in one act, that a batch of copies has been **put away** (#565/#571): where they now
 * live, the ref card they sit on, what they are being kept for, and `delivered`.
 *
 * **One dialog, because it was never two writes.** *Mark all copies sorted*, *File copies* and
 * *Move all copies* were three doors onto the same bulk update, and which one a collector opened
 * decided what they were allowed to say — file a whole issue group and there was nowhere to type
 * the ref. Store asks all of it at once; *Move to location* stays separate because it makes no
 * claim that anything was worked through (#571).
 *
 * **Every field may be left alone**, and that is what makes the merge a superset rather than a
 * trade. The location's *Leave as is* is today's mark-sorted with no location chosen — the
 * documented path for a batch whose copies were filed one at a time during the pass, where a
 * blanket address would overwrite exactly the decisions that took longest to make. The
 * disposition's own *Leave as is* (#274) is the same idea, and is deliberately distinct from
 * turning all three chips off, which *clears* the dispositions.
 *
 * Sorting a lot sends its copies two ways and it is one act either way — stock onto transport cards
 * carrying a running ref (`A147`), keepers into an album where the album itself is the address. So
 * the ref is what differs, not whether the copy gets put away, and it is optional for that reason.
 * A ref still needs a location to sit in (`assertRefHasLocation`), since it addresses a place
 * *inside* one — so *Leave as is* and a ref together is refused.
 *
 * Nothing is **allocated** here. The index cards are printed blank and ahead of time (the strip is
 * on the Locations screen), the stamps are packed onto a card, and only then is the filing
 * recorded — so the app offers the number the strip is up to and takes confirmation, rather than
 * handing out refs behind the collector's back.
 *
 * **The card offered is the one being packed, not the next blank one** (#629). A transport card
 * takes twenty stamps and is filled over several sittings, so *continuing* `A147` is the ordinary
 * act and *starting* `A148` is the exception — and an app that opened on the next free number made
 * the collector type the previous one back in, every time, which is precisely the ref most easily
 * mistyped. Starting a new card is therefore an explicit press (*Next ref*) rather than a default,
 * and it fills the box the same way typing does: it is a suggestion the collector can still edit.
 *
 * Both come from the **target location**, never the lot: the box is shared across every purchase,
 * and a per-lot counter would drop two `A147`s from two stockbooks into one box. A location nothing
 * has ever been ref'd in offers nothing and stays blank — the normal case for an album, and the
 * reason the ref is optional at all.
 */
function StoreCopiesDialog({
  count,
  scope,
  locations,
  collectionId,
  isPending,
  error,
  onClose,
  onConfirm,
}: {
  count: number;
  /** The copies being stored, as the server reads them — so the figure strip can leave out the
   *  ones already on the card (#1535). A row's own single copy goes as a bare id list. */
  scope: BulkScopeClient;
  locations: LocationData[];
  collectionId: string;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (result: {
    /** The disposition to write, or null for "leave each copy's own untouched" (#274). */
    disposition: { inCollection: boolean; forSale: boolean; forTrade: boolean } | null;
    /** Blank means "leave each copy where it sits" — no location is written at all (#571). */
    locationId: string;
    locationRef: string;
  }) => void;
}) {
  const params = useParams<{ collectionSlug: string }>();
  // Storing's own remembered location (#3408), shared with Sort mode: putting copies away never
  // changes where identification files the next tile.
  const [locationId, setLocationIdNow] = useState(() =>
    readLastLocation("store", collectionId, locations)
  );
  const [fromLast, setFromLast] = useState(locationId !== "");
  const setLocationId = (id: string) => {
    setLocationIdNow(id);
    setFromLast(false);
  };
  const [flags, setFlags] = useState({ inCollection: true, forSale: false, forTrade: false });
  // "Leave as is" is a mode over the three chips, not a fourth flag: the chips keep whatever
  // they were set to, so stepping in and back out of it does not lose the choice made first.
  // It leads, because storing a batch is rarely the moment its destiny is decided.
  const [keepDisposition, setKeepDisposition] = useState(true);
  // Only the *typed* ref is state; until the collector types, the box simply shows the card this
  // location is up to. Derived rather than copied in, so switching location re-offers on its own —
  // and once they have typed, what they typed stands, because a typed ref is their answer to "where
  // is this strip actually up to". *Next ref* writes through the same field, so a generated number
  // is as editable as a typed one and reverting to the current card is a second press away.
  const [typedRef, setTypedRef] = useState<string | null>(null);
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);

  const usage = useLocationRefUsage(collectionId, locationId);
  const filingRefs = useLotSelectionRefs(collectionId, scope, locationId);
  // The field's own reading — what the box shows, and whether that ref is already in use. Read
  // here too because the action label names it (`Add to A147`) and the submit writes it.
  const { trimmed: trimmedRef, collision } = resolveLocationRefChoice(typedRef, usage.data);

  const copies = `${count} cop${count === 1 ? "y" : "ies"}`;
  return (
    <DialogShell title="Store copies" onClose={onClose} maxWidth="26rem">
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (locationId) writeLastLocation("store", collectionId, locationId);
          onConfirm({
            disposition: keepDisposition ? null : flags,
            locationId,
            locationRef: trimmedRef,
          });
        }}
      >
        <DialogBody>
          <p style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
            Puts {copies} away and marks {count === 1 ? "it" : "them"}{" "}
            <strong>delivered</strong>.{" "}
            <InfoHint>
              Copies already sorted, damaged or not delivered keep their delivery status. Location,
              ref and disposition still apply to them.
            </InfoHint>
          </p>

          <LabelWithError htmlFor="store-copies-location">
            Location
            <SeedOriginNote origin={fromLast ? "last-used" : null} />
          </LabelWithError>
          {locations.length === 0 ? (
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              No locations defined yet. Add some on the Locations screen first.
            </p>
          ) : (
            <LocationTreeSelect
              locations={locations}
              locationTree={locationTree}
              name="locationId"
              selectedId={locationId}
              onSelectedIdChange={(id) => {
                setLocationId(id);
                // The counter belongs to the location, so a ref typed for the last one means
                // nothing here — drop back to the new location's own suggestion.
                setTypedRef(null);
              }}
              onlyAssignableSelectable
              disabled={isPending}
              noneOptionLabel="— Leave as is"
            />
          )}

          <div style={{ marginTop: "1rem" }}>
            <LocationRefField
              id="store-copies-ref"
              locationId={locationId}
              typedRef={typedRef}
              onTypedRefChange={setTypedRef}
              disabled={isPending}
              count={count}
              filingRefs={filingRefs.data}
              usage={usage}
              printCardsHref={(printFrom) =>
                `/c/${params.collectionSlug}/locations/ref-cards?locationId=${locationId}${
                  printFrom ? `&start=${encodeURIComponent(printFrom)}` : ""
                }`
              }
            />
          </div>

          <div style={{ marginTop: "1rem" }}>
            <LabelWithError htmlFor="store-copies-disposition">Disposition</LabelWithError>
            <div id="store-copies-disposition" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <Tooltip content="Keep whatever disposition each copy already carries — only the delivery status (and anything set above) change">
                <button
                  type="button"
                  aria-pressed={keepDisposition}
                  disabled={isPending}
                  onClick={() => setKeepDisposition(true)}
                  style={{
                    ...CHIP,
                    cursor: isPending ? "not-allowed" : "pointer",
                    fontWeight: keepDisposition ? 600 : 500,
                    color: keepDisposition ? "var(--color-accent)" : "var(--color-text-secondary)",
                    borderColor: keepDisposition ? "var(--color-accent)" : "var(--color-border)",
                    background: keepDisposition ? "var(--color-accent-soft)" : "var(--color-bg-page)",
                  }}
                >
                  {keepDisposition && <Icon name="check" size="xs" />} Leave as is
                </button>
              </Tooltip>
              {/* The three flags are one selection against "Leave as is": picking any of them
                  leaves that mode, and turning them all off *clears* the dispositions. */}
              {DISPOSITION_FLAGS.map((d) => {
                const on = !keepDisposition && flags[d.key];
                return (
                  <button
                    key={d.key}
                    type="button"
                    aria-pressed={on}
                    disabled={isPending}
                    onClick={() => {
                      if (keepDisposition) {
                        setKeepDisposition(false);
                        setFlags((f) => (f[d.key] ? f : { ...f, [d.key]: true }));
                        return;
                      }
                      setFlags((f) => ({ ...f, [d.key]: !f[d.key] }));
                    }}
                    style={{
                      ...CHIP,
                      cursor: isPending ? "not-allowed" : "pointer",
                      fontWeight: on ? 600 : 500,
                      ...dispositionToggleColors(d.key, on),
                      opacity: keepDisposition ? 0.6 : 1,
                    }}
                  >
                    <Icon name={on ? "check" : "add"} size="xs" /> {d.label}
                  </button>
                );
              })}
            </div>
          </div>
        </DialogBody>
        <DialogActions
          actionLabel={
            isPending
              ? "Storing…"
              : !locationId
                ? "Store copies"
                : collision > 0
                  ? `Add to ${trimmedRef}`
                  : trimmedRef
                    ? `Store as ${trimmedRef}`
                    : "Store copies"
          }
          onCancel={onClose}
          disabled={isPending}
          error={error}
        />
      </form>
    </DialogShell>
  );
}

/** A collapsible issue header for the grouped-by-issue lot view, rendered to read like a
 * row on the issues list (area chip · title · catalog chips · required/total badge), plus a
 * count of how many of the lot's copies fall under it. Falls back to a plain label for
 * copies with no issue. */
/** Lot-specific chips appended to a copy's inventory row (#121), in lifecycle order:
 * **delivery status** → **disposition** → **cost-basis**. On an open lot the delivery chip is
 * an inline dropdown and the disposition chip expands to toggles (both edit the copy in place,
 * the fast path for sorting); moving delivery to `delivered` auto-expands the disposition
 * editor so the collector picks in-collection / for-sale / for-trade. Cost-basis is the frozen
 * snapshot once the lot is closed, otherwise a live estimate (never persisted). */
function LotCopyChips({
  item,
  baseCurrency,
  estimate,
  lotRatio,
  onSetDeliveryState,
  onSetDisposition,
}: {
  item: ItemListItem;
  baseCurrency: string;
  estimate: number | null;
  lotRatio: CostToCatalog | null;
  onSetDeliveryState?: (state: string) => void;
  onSetDisposition?: (flag: "inCollection" | "forSale" | "forTrade", value: boolean) => void;
}) {
  const delivery = {
    label: deliveryStateLabel(item.deliveryState),
    token: deliveryStateToken(item.deliveryState),
  };
  const chipStyle = tintChip(delivery.token, delivery.label).style;

  // The copy's own cost as a share of catalogue (#1395), **only where it differs from its lot's**:
  // the pool is split by the very value this compares against, so every copy shares its lot's
  // figure until its catalogue value moves after the lot was closed.
  const ownPercent = divergentCopyPercent(
    {
      costBasis: item.costBasis != null ? Number(item.costBasis) : null,
      catalogValue: item.value.baseAmount,
    },
    lotRatio
  );

  // Next step along the happy-path progression, for the per-copy quick-advance button (#159).
  // Null at "delivered" and on the exception outcomes, where the button is hidden.
  const advIdx = DELIVERY_ADVANCE_ORDER.indexOf(item.deliveryState);
  const nextDelivery =
    advIdx >= 0 && advIdx < DELIVERY_ADVANCE_ORDER.length - 1
      ? DELIVERY_ADVANCE_ORDER[advIdx + 1]
      : null;

  return (
    <>
      {/* Added or corrected through the agent API and not yet confirmed (#2551): drawn by the
          shared copy row itself since #2985, so it is not repeated here. */}
      {onSetDeliveryState ? (
        <Tooltip content="Set this copy's delivery status">
          <select
            aria-label="Delivery status"
            value={item.deliveryState}
            onChange={(e) => onSetDeliveryState(e.target.value)}
            style={{
              ...chipStyle,
              cursor: "pointer",
              paddingRight: "1.25rem",
              // A native select for keyboard/click reliability, tinted like the chip.
              appearance: "auto",
            }}
          >
            {DELIVERY_STATES.map((s) => (
              <option key={s} value={s}>
                {deliveryStateLabel(s)}
              </option>
            ))}
          </select>
        </Tooltip>
      ) : (
        <span style={chipStyle}>{delivery.label}</span>
      )}

      {/* One-click advance to the next step in the happy-path progression (#159). Only while
          the copy is editable (lot open) and not at a terminal/exception state. */}
      {onSetDeliveryState && nextDelivery && (
        <Tooltip content={`Advance to ${deliveryStateLabel(nextDelivery)}`}>
          <button
            type="button"
            aria-label={`Advance delivery status to ${deliveryStateLabel(nextDelivery)}`}
            onClick={() => onSetDeliveryState(nextDelivery)}
            style={{
              ...CHIP,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              fontWeight: 600,
              lineHeight: 1,
              padding: "0.125rem 0.375rem",
              color: "var(--color-text-secondary)",
            }}
          >
            →
          </button>
        </Tooltip>
      )}

      {onSetDisposition ? (
        <DispositionInline item={item} onSet={onSetDisposition} />
      ) : (
        DISPOSITION_FLAGS.filter((d) => item[d.key]).map((d) => (
          <span key={d.key} style={{ ...CHIP, ...dispositionChipColors(d.key) }}>
            {d.label}
          </span>
        ))
      )}

      {item.costBasis != null ? (
        <Tooltip
          content={
            ownPercent != null && lotRatio
              ? `Frozen cost-basis (base currency) — ${formatCostPercent(ownPercent)} of this copy's catalog value, where its lot as a whole cost ${formatCostPercent(costPercent(lotRatio))}: its catalog value has changed since the lot was closed.`
              : "Frozen cost-basis (base currency)"
          }
        >
          <span style={{ ...CHIP, fontVariantNumeric: "tabular-nums" }}>
            cost {item.costBasis} {baseCurrency}
            {ownPercent != null ? ` · ${formatCostPercent(ownPercent)} of catalog` : ""}
          </span>
        </Tooltip>
      ) : item.lotValued === false ? (
        // A lot with no opening value (#1323): the cost is not applicable, open or closed — never an
        // estimate, never pending and never `0`.
        <Tooltip content="This copy's lot has no opening value, so its cost is not applicable.">
          <span style={{ ...CHIP, color: "var(--color-text-muted)" }}>cost n/a</span>
        </Tooltip>
      ) : estimate != null ? (
        <Tooltip content="Estimated cost-basis if the lot closed now — computed live, frozen when you close the lot.">
          <span
            style={{
              ...CHIP,
              fontVariantNumeric: "tabular-nums",
              color: "var(--color-text-muted)",
              fontStyle: "italic",
            }}
          >
            ~{estimate.toFixed(2)} {baseCurrency}
          </span>
        </Tooltip>
      ) : (
        <Tooltip content="Cost-basis can't be estimated yet — this copy has no catalog price for its condition (or the purchase has no base-currency rate).">
          <span style={{ ...CHIP, color: "var(--color-text-muted)" }}>cost —</span>
        </Tooltip>
      )}

      {/* Which card this copy was identified off (#1188). A lot's copies arrive from several
          places and, once they are rows, nothing said which sheet any of them came from — so
          checking a row against the original meant going back to the scans and matching by eye.
          **Absent, not blank, for a copy that came from anywhere else**: an empty space is the
          honest statement, and this list has always mixed the two kinds of row, so a dash would
          only invite the question of which scan it meant. */}
      {item.scan && <ScanOriginChip scan={item.scan} />}
    </>
  );
}

/**
 * Which card **and which tile of it** a copy was identified off (#1188, #1924) — *Klaser Polska 1 ·
 * tile 26*. The card says which sheet to pull from the pile; on a card of forty only the tile's
 * number says where on it to look, and it is the number the strip, the cut editor and the
 * identification dialogs give the same square.
 *
 * **Pressing it opens the card on the scans section** with the tile scrolled to and flashed
 * (`tile-arrival.ts`). On this order it keeps every other parameter the screen is carrying; a copy
 * attached here from another order's lot links to that order, where its tile is.
 */
function ScanOriginChip({ scan }: { scan: ItemScanOrigin }) {
  const { collectionSlug, purchaseId } = useParams<{
    collectionSlug: string;
    purchaseId: string;
  }>();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const here = scan.tilePurchaseId === purchaseId;
  const params = new URLSearchParams(here ? searchParams.toString() : "");
  params.set(TILE_ARRIVAL_PARAM, scan.tileId);
  const href = `${here ? pathname : `/c/${collectionSlug}/purchases/${scan.tilePurchaseId}`}?${params}`;
  return (
    <Tooltip content="Identified from this card scan — open it on this tile">
      <Link
        href={href}
        scroll={false}
        style={{
          ...CHIP,
          color: "var(--color-text-muted)",
          textDecoration: "none",
          display: "inline-flex",
          alignItems: "center",
          gap: "0.25rem",
          whiteSpace: "nowrap",
        }}
      >
        <Icon name="scan" size="xs" />
        {/* A card's name is up to 60 characters (#587) and this is one chip on a crowded row: the
            **name** gives way rather than pushing the figures off the end, and the tile number
            never does — it is the half of the chip that finds the stamp. `title` is forbidden here,
            so the ellipsis is the honest end of a long name. */}
        <span style={{ maxWidth: "10rem", overflow: "hidden", textOverflow: "ellipsis" }}>
          {scanBatchName(scan.batchNo, scan.label)}
        </span>
        <span>· tile {scanTileNumber(scan.tilePosition)}</span>
      </Link>
    </Tooltip>
  );
}

/** Inline disposition editor for a lot copy (#121, #160): always shows the three flags as
 * toggle chips that persist instantly on click — no expand or confirm step. */
function DispositionInline({
  item,
  onSet,
}: {
  item: ItemListItem;
  onSet: (flag: "inCollection" | "forSale" | "forTrade", value: boolean) => void;
}) {
  return (
    <DispositionChips
      values={{
        inCollection: item.inCollection,
        forSale: item.forSale,
        forTrade: item.forTrade,
      }}
      onToggle={(flag, value) => onSet(flag, value)}
    />
  );
}



// The last condition/certificate/disposition chosen for an add-copy are remembered across every
// entry point (#121, #234), the location per use case (#3408) — see shared/add-copy-defaults.
// Persisted order-level view preferences (#121): whether copies group by lot and/or by issue, and
// how the copies inside sort. Held **per collection** — they are a way of reading an order, not a
// fact about one, so a collector who works by issue works by issue everywhere. What belongs to one
// order (its expanded lots, collapsed groups and filters) lives in that order's own entry instead,
// under a cap — see shared/purchase-ui-state. Suffixed with the ids by the caller.
const LS_GROUP_BY_LOT = "stamporama:lot:groupByLot";
const LS_GROUP_BY_ISSUE = "stamporama:lot:groupByIssue";
const LS_GROUP_BY_AREA = "stamporama:lot:groupByArea";
const LS_GROUP_BY_YEAR = "stamporama:lot:groupByYear";
const LS_SORT_KEY = "stamporama:lot:sortKey";
const LS_SORT_DIR = "stamporama:lot:sortDir";

