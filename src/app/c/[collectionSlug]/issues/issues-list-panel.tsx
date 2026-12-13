"use client";

import { ListPresetsControl } from "@/app/c/[collectionSlug]/shared/list-presets-control";
import { ISSUES_VIEW } from "@/app/c/[collectionSlug]/shared/list-view-specs";
import { useCallback, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogSecondaryButton,
  LabelWithError,
} from "@/app/dialog-shell";
import {
  createIssueAction,
  updateIssueAction,
  deleteIssueAction,
  addStampToIssueAction,
  addStampRangeToIssueAction,
  addVariantRangeAction,
  moveStampNodeAction,
  reparentStampNodeAction,
  moveIssueToAreaAction,
  mergeIssuesAction,
  getIssueRangeSuggestionsAction,
  applyIssueRangeSuggestionAction,
  type IssueActionState,
} from "@/app/actions/issues";
import { MoveIssueAreaDialog } from "./move-issue-area-dialog";
import { AddStampRangeDialog } from "./add-stamp-range-dialog";
import { ChecklistDisplaySwitcher, useChecklistDisplayMode } from "./checklist-display-switcher";
import { SpecialisedChecklistsToggle } from "@/app/c/[collectionSlug]/shared/specialised-checklists";
import {
  AddVariantRangeDialog,
  type AddVariantRangeParent,
} from "@/app/c/[collectionSlug]/shared/add-variant-range-dialog";
import { MergeIssueDialog } from "./merge-issue-dialog";
import { useToast } from "@/app/toast-provider";
import { RangeExtendedDialog } from "./range-extended-dialog";
import { ReparentStampDialog } from "./reparent-stamp-dialog";
import { singleYear } from "@/lib/list-area-year-filter";
import type { IssueListItem, IssueSortBy, StampNodeData, IssueRangeSuggestion } from "@/lib/issues";
import type { CollectionAreaData } from "@/lib/areas";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { IssueDialog } from "@/app/c/[collectionSlug]/shared/issue-form-dialog";
import { DeleteIssueDialog } from "./delete-issue-dialog";
import { CatalogImportDialog } from "./catalog-import-dialog";
import { AddShownIssuesWantsDialog } from "@/app/c/[collectionSlug]/wants/add-shown-issues-wants-dialog";
import { appendIssueListScopeParams } from "@/lib/issue-list-params";
import { Icon } from "@/app/icons";
import { DeleteStampDialog } from "@/app/c/[collectionSlug]/shared/delete-stamp-dialog";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import {
  issueKeys,
  useIssuesInfinite,
  useIssueYears,
  useIssueAreaFacets,
  useInvalidateIssues,
  ISSUE_SORT_KEYS,
  ISSUE_SORT_OPTIONS,
  type IssueListFilters,
  type IssueYearFacetFilters,
  type IssueAreaFacetFilters,
} from "./use-issues-query";
import {
  IssueRow,
  InfiniteScrollSentinel,
  type AddStampParent,
  type ExpandStampSignal,
  type IssueRowCallbacks,
  type StampTreeSelection,
} from "./issue-row";
import { useRowsInView } from "@/app/c/[collectionSlug]/inventory/use-rows-in-view";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { ApplySizePresetDialog } from "@/app/c/[collectionSlug]/shared/apply-size-preset-dialog";
import { AddToChecklistDialog } from "@/app/c/[collectionSlug]/shared/add-to-checklist-dialog";
import {
  carriedByTick,
  describeStampSelection,
  existingTicks,
  selectionReach,
  toggleStampTick,
} from "@/lib/stamp-tree-selection";
import { ListFilterSidebar } from "@/app/c/[collectionSlug]/shared/list-filter-sidebar";
import { useListAreaYearFilter } from "@/app/c/[collectionSlug]/shared/use-list-area-year-filter";
import { useGoalFilter } from "@/app/c/[collectionSlug]/goals/goal-filter-control";
import { useCatalogSearchScope } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import {
  ListToolbar,
  LIST_BANNER_STYLE,
} from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { TagFilterControl } from "@/app/c/[collectionSlug]/shared/tag-filter-control";
import { IssueFormatFilter } from "@/app/c/[collectionSlug]/shared/issue-format-filter";
import { ISSUE_FORMAT_FILTER_PARAM, parseIssueFormatIds } from "@/lib/issue-format-filter";
import { tagFilterFromParams, DEFAULT_TAG_FILTER_MODE, type TagFilterOpts } from "@/lib/tag-filter";
import { usePersistedSort } from "@/app/c/[collectionSlug]/shared/use-persisted-sort";
import { ConditionPriceSwitcher } from "@/app/c/[collectionSlug]/shared/condition-price-switcher";
import { useDisplayCondition } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { FormatPriceSwitcher } from "@/app/c/[collectionSlug]/shared/format-price-switcher";
import { useDisplayFormat } from "@/app/c/[collectionSlug]/shared/use-display-format";
import { effectivePrimaryVendorId, resolveAreaFilterIds } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useSubtreeScope } from "@/app/c/[collectionSlug]/shared/subtree-scope";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { parseCatalogSearch } from "@/lib/catalog-number";
import { usePersistedSearchFields } from "@/app/c/[collectionSlug]/shared/use-persisted-search-fields";
import { SearchFieldsControl } from "@/app/c/[collectionSlug]/shared/search-fields-control";
import { ISSUE_SEARCH_FIELDS, ISSUE_SEARCH_FIELD_KEYS } from "@/lib/issue-search-fields";
import { readQuotedSearch } from "@/lib/search-fields";
import type { StampFilterQuery } from "@/lib/issue-stamp-match";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";
import { formControl } from "@/app/control-style";

// ── Styles ──────────────────────────────────────────────────────────────────

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const FORM_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
};

// ── Panel ───────────────────────────────────────────────────────────────────

type DialogState =
  | { kind: "none" }
  | { kind: "create-issue" }
  | { kind: "import-catalog" }
  | { kind: "want-missing"; scopeQuery: string }
  | {
      kind: "edit-issue";
      issue: IssueListItem;
    }
  | {
      kind: "delete-issue";
      issue: IssueListItem;
    }
  | {
      kind: "add-stamp";
      issueId?: string;
      parent?: AddStampParent;
      /** Start the stamp on this checklist — added from its branch (#1520). */
      checklistId?: string;
    }
  | { kind: "edit-stamp"; issueId: string; stamp: StampNodeData }
  | { kind: "move-issue-area"; issue: IssueListItem }
  | {
      kind: "add-stamp-range";
      issue: IssueListItem;
      /** The checklist the run joins — added from its branch (#1520). */
      checklist?: { id: string; name: string };
    }
  | { kind: "add-variant-range"; issue: IssueListItem; parent: AddVariantRangeParent }
  | { kind: "merge-issue"; issue: IssueListItem }
  | {
      kind: "range-extended";
      issueId: string;
      issueLabel: string;
      suggestions: IssueRangeSuggestion[];
    }
  | { kind: "move-stamp"; issueId: string; stampId: string }
  | { kind: "reparent-stamp"; issueId: string; stampId: string }
  | { kind: "delete-stamp"; issueId: string; stampId: string; stampName: string };

interface IssuesListPanelProps {
  collectionId: string;
  collectionSlug: string;
  areas: CollectionAreaData[];
  baseCurrency: string;
}

export function IssuesListPanel({
  collectionId,
  collectionSlug,
  areas,
  baseCurrency,
}: IssuesListPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Area + year, the one selection every list rail shares (#143, #844): the address bar wins where
  // it names one, the per-collection memory fills in otherwise, and whichever answered is mirrored
  // back into both — the precedence and the two mirrors are `use-list-area-year-filter.ts`.
  const { filterAreaId, year } = useListAreaYearFilter(collectionId, areas);
  // The Goal filter (#3128): in the address beside area and year, never remembered.
  const { goal } = useGoalFilter(collectionId);

  // Whether a selected area brings its sub-areas with it is the collector's choice (#385); the
  // toggle lives in the area sidebar and the resolution is shared so every list agrees.
  const [includeSubAreas] = useSubtreeScope("area");
  const filterAreaIds = useMemo(
    () => resolveAreaFilterIds(areas, filterAreaId, includeSubAreas) ?? undefined,
    [filterAreaId, areas, includeSubAreas]
  );
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [actionState, setActionState] = useState<IssueActionState>({
    status: "idle",
  });
  const [isPending, startTransition] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const [autoExpandIssueId, setAutoExpandIssueId] = useState<string | null>(null);
  // The parent a sub-stamp was just added under (#359) — the tree expands it so the new child is
  // visible instead of disappearing behind a collapsed arrow. The nonce makes a repeat add under
  // the same parent a fresh signal.
  const [autoExpandStamp, setAutoExpandStamp] = useState<ExpandStampSignal | null>(null);
  const { invalidateMembers } = useInvalidateIssues();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();

  const search = searchParams.get("search") ?? "";
  // The fields that box matches (#2239, the Copies list's control #2238), ticked beside it and
  // remembered per collection — apart from the URL and from every filter, since it is how the box
  // reads what is typed. Sent only with a search, so an empty box asks the request it always did.
  const searchFields = usePersistedSearchFields(
    "issues-search-fields",
    collectionId,
    ISSUE_SEARCH_FIELD_KEYS
  );
  const narrowedSearchFields = search ? searchFields.narrowed : undefined;
  const { sortBy, sortDir, persistSort } = usePersistedSort<IssueSortBy>(
    "issues", "year", "asc",
    searchParams.get("sortBy"),
    searchParams.get("sortDir"),
    ISSUE_SORT_KEYS
  );
  // The catalogues a number is searched in (#2529) — one remembered choice every list and picker
  // shares, ticked beside the catalogue box; it replaced the single remembered vendor (#115).
  const { vendors: catalogVendors, scope: catalogScope } = useCatalogSearchScope();
  const catalogNumber = searchParams.get("catalogNumber") ?? "";

  // The tag filter (#1182) — the issue's **own** labels, nothing inherited from its stamps, which is
  // why it does not join `stampFilter` below.
  const tagFilter: TagFilterOpts = useMemo(() => tagFilterFromParams(searchParams), [searchParams]);
  // The issue format (#2440), URL-backed beside the tags: the issues holding a stamp in one of them.
  const issueFormatParam = searchParams.get(ISSUE_FORMAT_FILTER_PARAM);
  const issueFormatIds = useMemo(() => parseIssueFormatIds(issueFormatParam), [issueFormatParam]);

  const { conditions, displayConditionId, setDisplayConditionId } =
    useDisplayCondition(collectionId);
  const { formats, displayFormatId, setDisplayFormatId } = useDisplayFormat(collectionId);
  // Branches or one run for an issue with several checklists (#1520), for every issue at once.
  const [checklistDisplay, setChecklistDisplay] = useChecklistDisplayMode(collectionId);

  // Prefixed catalog search (#146): a vendor abbreviation typed into the number box
  // ("Mi PL 200") resolves and wins over the ticked catalogues; a bare number is matched in the
  // ticked ones (#2529), or in every one while all are ticked.
  const parsedCatalog = useMemo(
    () => parseCatalogSearch(catalogNumber, catalogVendors),
    [catalogNumber, catalogVendors]
  );
  const effectiveCatalogVendorId = parsedCatalog.vendorId ?? "";
  const effectiveCatalogNumber = parsedCatalog.number;
  // Sent only when there is a number to read — the box's or the search's — so an empty search asks
  // the request it always did.
  const sentCatalogScope = effectiveCatalogNumber || search ? catalogScope : undefined;

  // The quick search box gets the same prefix parsing (#289): "Mi PL 200" or "BL31" is
  // never stored verbatim, so alongside the plain text we send the parsed vendor (when an
  // abbreviation led the input) and the bare number, which the server ORs into the search.
  // Read without the double quotes of an exact search (#2545), which the server takes off too.
  const quotedSearch = useMemo(() => readQuotedSearch(search), [search]);
  const parsedSearch = useMemo(
    () => parseCatalogSearch(quotedSearch.text, catalogVendors),
    [quotedSearch, catalogVendors]
  );

  const filters: IssueListFilters = useMemo(
    () => ({
      areaIds: filterAreaIds,
      search: search || undefined,
      searchCatalogVendorId: parsedSearch.vendorId ?? undefined,
      searchCatalogNumber: parsedSearch.number || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      ...tagFilter,
      issueFormatIds,
      goal,
      year: year || undefined,
      displayConditionId: displayConditionId || undefined,
      displayFormatId: displayFormatId || undefined,
      sortBy,
      sortDir,
    }),
    [goal, filterAreaIds, search, parsedSearch, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, tagFilter, issueFormatIds, year, displayConditionId, displayFormatId, sortBy, sortDir]
  );

  // The half of the filter set a stamp *inside* an issue can satisfy (#631). Handed to every row so
  // an expanded tree shows the variants that matched and the numbering they hang under, rather than
  // the whole tree an Infla-shaped issue would bury them in. Area and year are the issue's own.
  const stampFilter: StampFilterQuery = useMemo(
    () => ({
      search: quotedSearch.text || undefined,
      searchExact: quotedSearch.exact || undefined,
      searchFields: narrowedSearchFields,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      searchCatalogVendorId: parsedSearch.vendorId ?? undefined,
      searchCatalogNumber: parsedSearch.number || undefined,
      catalogScope: sentCatalogScope,
    }),
    [quotedSearch, narrowedSearchFields, effectiveCatalogNumber, effectiveCatalogVendorId, parsedSearch, sentCatalogScope]
  );

  const yearFacetFilters: IssueYearFacetFilters = useMemo(
    () => ({
      areaIds: filterAreaIds,
      search: search || undefined,
      searchCatalogVendorId: parsedSearch.vendorId ?? undefined,
      searchCatalogNumber: parsedSearch.number || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      ...tagFilter,
      issueFormatIds,
      goal,
    }),
    [goal, filterAreaIds, search, parsedSearch, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, tagFilter, issueFormatIds]
  );

  const { data: yearFacets, isLoading: yearsLoading } = useIssueYears(
    collectionId,
    yearFacetFilters
  );

  // The area rail's counts (#843) — everything the year facets are counted against, plus the year,
  // minus the area selection. Each row then says what selecting it would list.
  const areaFacetFilters: IssueAreaFacetFilters = useMemo(
    () => ({
      search: search || undefined,
      searchCatalogVendorId: parsedSearch.vendorId ?? undefined,
      searchCatalogNumber: parsedSearch.number || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      ...tagFilter,
      issueFormatIds,
      year: year || undefined,
      goal,
    }),
    [goal, search, parsedSearch, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, tagFilter, issueFormatIds, year]
  );

  const { data: areaFacets } = useIssueAreaFacets(collectionId, areaFacetFilters);

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/issues${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams]
  );

  const {
    data,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    isLoading,
  } = useIssuesInfinite(collectionId, filters);

  const allIssues = useMemo(
    () => data?.pages.flatMap((p) => p.items) ?? [],
    [data]
  );

  const areaById = useMemo(
    () => new Map(areas.map((a) => [a.id, a])),
    [areas]
  );

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);

  /*
   * Multi-select on the stamp tree (#808), on the Copies list's model (#373, #1021).
   *
   * **It lives here, in the panel, and nowhere more durable.** A filter, an area or a year on this
   * list is a `router.push` to this same screen, which keeps the panel mounted — so the ticks survive
   * every way of narrowing the list — while leaving for another screen unmounts it, which is what
   * clears them on navigation. No URL state and no storage: a selection is what the collector is
   * doing now, not a view to share or come back to.
   *
   * **A tick carries the stamp's whole subtree** — every descendant at any depth, variant or distinct
   * entry — ADR-0048 §7's rule, so that the count on the bar and the stamps a preset write reaches
   * (#809) are the same set. The reasoning is `stamp-tree-selection.ts`.
   *
   * **The bar counts and acts on the ticks in view**; the rest stay ticked and come back when the
   * filter is released (`ui-patterns.md`). *In view* is what the rows report their trees drawing,
   * narrowed or folded — the same register the Copies list's groups use. It is never reset on a
   * filter change, unlike that list's: an issue row narrows its tree synchronously from the filter
   * it is handed, so a row surviving the change reports its new tree on the same commit rather than
   * last filter's members, and a reset would drop the reports of rows whose tree did not change —
   * they would never send them again.
   */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const { inView: stampsInView, register: registerStampsInView } = useRowsInView("issues");
  const askedIds = useMemo(() => [...ticked].sort(), [ticked]);
  // Which ticks still exist, and what each carries. Keyed under the issues prefix, so every write on
  // this screen that already refreshes the tree (`invalidateStampsAndIssues`) re-asks it too — a
  // stamp deleted or given a new child changes the answer. The previous answer stands in while the
  // next loads, and `existingTicks` / `selectionReach` both refuse to read it about an id it was
  // never asked about.
  const { data: selectionData } = useQuery({
    queryKey: [...issueKeys.all(collectionId), "selection-subtrees", askedIds],
    enabled: askedIds.length > 0,
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const { getStampSelectionSubtreesAction } = await import("@/app/actions/stamps");
      return getStampSelectionSubtreesAction(collectionId, askedIds);
    },
  });
  const selectionAnswer = askedIds.length > 0 ? selectionData : undefined;
  const tickedStamps = useMemo(
    () => existingTicks([...ticked], selectionAnswer),
    [ticked, selectionAnswer]
  );
  const tickedInView = useMemo(
    () => tickedStamps.filter((id) => stampsInView.has(id)),
    [tickedStamps, stampsInView]
  );
  const selectionReached = useMemo(
    () => selectionReach(tickedInView, selectionAnswer?.subtrees),
    [tickedInView, selectionAnswer]
  );
  const carriedStamps = useMemo(
    () => carriedByTick(tickedInView, selectionAnswer?.subtrees),
    [tickedInView, selectionAnswer]
  );
  const selectionWording = describeStampSelection(
    tickedStamps.length,
    tickedInView.length,
    selectionReached?.size ?? null
  );
  /** Clearing is the collector's own act and clears everything, hidden ticks included. */
  const clearTicks = useCallback(() => setTicked(new Set()), []);
  // The preset apply over the selection (#809; ADR-0048 §4) — #806's dialog, handed the ticks in
  // view as a `stamps` subject. Its preview expands them through the same walk the bar's reach does.
  const [applyPresetOpen, setApplyPresetOpen] = useState(false);
  // The ticks in view put on a checklist spanning issues (#1416) — the ticks alone, not what they
  // carry: a set names `309`, and a copy of `309A` already counts for it (#661).
  const [addToChecklistOpen, setAddToChecklistOpen] = useState(false);
  const stampSelection = useMemo<StampTreeSelection>(
    () => ({
      ticked,
      carried: carriedStamps,
      onToggle: (stampId, absorbed) => setTicked((prev) => toggleStampTick(prev, stampId, absorbed)),
      registerInView: registerStampsInView,
    }),
    [ticked, carriedStamps, registerStampsInView]
  );

  function openDialog(d: DialogState) {
    setActionState({ status: "idle" });
    setAutoExpandIssueId(null);
    setDialog(d);
  }

  function closeDialog() {
    if (!isPending) setDialog({ kind: "none" });
  }

  function handleSuccess() {
    setDialog({ kind: "none" });
    // Both caches on every write from this screen (#918). Issue writes go through here, and an
    // issue's name, year and checklists are drawn on the *stamp* rows that belong to it — the
    // mirror of the direction below, and the half that was missing everywhere.
    void invalidateStampsAndIssues(collectionId);
  }

  function handleStampSuccess(issueId: string) {
    setDialog({ kind: "none" });
    invalidateMembers(collectionId, issueId);
    void invalidateStampsAndIssues(collectionId);
  }

  /** After a bulk add-range (#219) or merge (#218), refresh the issue and — if the new
   *  stamps push its declared catalog range beyond its bounds — prompt to widen or keep
   *  it, mirroring the Add-stamp widen-vs-keep choice. Otherwise just close. */
  async function finishWithRangeCheck(issueId: string, issueLabel: string) {
    invalidateMembers(collectionId, issueId);
    void invalidateStampsAndIssues(collectionId);
    setAutoExpandIssueId(issueId);
    const suggestions = await getIssueRangeSuggestionsAction(collectionId, issueId);
    if (suggestions.length > 0) {
      setActionState({ status: "idle" });
      setDialog({ kind: "range-extended", issueId, issueLabel, suggestions });
    } else {
      setDialog({ kind: "none" });
    }
  }

  function submitAction(
    action: (fd: FormData) => Promise<IssueActionState>,
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    startTransition(async () => {
      const result = await action(new FormData(e.currentTarget));
      setActionState(result);
      if (result.status === "success") handleSuccess();
    });
  }

  function handleAddStampSubmit(issueId: string, fd: FormData) {
    const newIssueName = fd.get("newIssueName") as string | null;
    const newIssueYear = fd.get("newIssueYear") as string | null;
    // Read the parent before the dialog closes, so the tree can expand it on success (#359).
    const parentStampId =
      dialog.kind === "add-stamp" ? (dialog.parent?.stampId ?? null) : null;

    startTransition(async () => {
      if (!issueId && (newIssueName !== null || newIssueYear !== null)) {
        setDialog({ kind: "none" });
        void invalidateStampsAndIssues(collectionId);
        return;
      }
      if (!issueId) {
        setActionState({
          status: "error",
          message: "Please select or create an issue.",
        });
        return;
      }
      const result = await askUmbrella((answer) =>
        addStampToIssueAction(collectionId, issueId, withUmbrellaAnswer(fd, answer))
      );
      setActionState(result);
      if (result.status === "success") {
        if (parentStampId) {
          setAutoExpandStamp((prev) => ({
            stampId: parentStampId,
            nonce: (prev?.nonce ?? 0) + 1,
          }));
        }
        handleStampSuccess(issueId);
      }
    });
  }

  function handleNavigateFilter(areaId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    // Set the `all` sentinel (not delete) so an explicit "all areas" on this list
    // is distinguishable from an absent param that falls back to the store (#143).
    params.set("areaId", areaId ?? "all");
    const qs = params.toString();
    router.push(`/c/${collectionSlug}/issues${qs ? `?${qs}` : ""}`);
  }

  // Confirmation toasts (#541). This screen is a tree scoped to one area, and its three most
  // consequential actions — move to another area, merge into another issue, delete — take the issue
  // out of the branch the collector is looking at. The link matters most there: the issue still
  // exists, it is simply somewhere else, and the toast is the way back to it.
  const { toast } = useToast();

  const issueHref = (issueId: string) => `/c/${collectionSlug}/issues/${issueId}`;

  function handleCreateIssueSubmit(areaId: string, fd: FormData) {
    startTransition(async () => {
      const result = await createIssueAction(collectionId, areaId, fd);
      setActionState(result);
      if (result.status === "success") {
        if (result.issueId) setAutoExpandIssueId(result.issueId);
        handleSuccess();
        toast({
          message: `${(fd.get("name") as string) || "Issue"} created`,
          ...(result.issueId
            ? { href: issueHref(result.issueId), linkLabel: "Open issue" }
            : {}),
        });
      }
    });
  }

  const error =
    actionState.status === "error" ? actionState.message : undefined;

  const callbacks: IssueRowCallbacks = {
    onEdit: (issue) => openDialog({ kind: "edit-issue", issue }),
    onDelete: (issue) => openDialog({ kind: "delete-issue", issue }),
    onMoveIssueArea: (issue) => openDialog({ kind: "move-issue-area", issue }),
    onAddStampRange: (issue, checklist) =>
      openDialog({ kind: "add-stamp-range", issue, checklist }),
    onAddVariantRange: (issue, parent) =>
      openDialog({ kind: "add-variant-range", issue, parent }),
    onMergeIssue: (issue) => openDialog({ kind: "merge-issue", issue }),
    onAddStamp: (issueId, parent, checklistId) =>
      openDialog({ kind: "add-stamp", issueId, parent, checklistId }),
    onEditStamp: (issueId, stamp) =>
      openDialog({ kind: "edit-stamp", issueId, stamp }),
    onDeleteStamp: (issueId, stampId, stampName) =>
      openDialog({ kind: "delete-stamp", issueId, stampId, stampName }),
    onMoveStamp: (issueId, stampId) =>
      openDialog({ kind: "move-stamp", issueId, stampId }),
    onReparentStamp: (issueId, stampId) =>
      openDialog({ kind: "reparent-stamp", issueId, stampId }),
  };

  return (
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
        areaFacets={areaFacets}
        quickAddCollectionId={collectionId}
        yearFacets={yearFacets}
        yearsLoading={yearsLoading}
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
        {/* Toolbar */}
        <ListToolbar
          presets={<ListPresetsControl collectionId={collectionId} spec={ISSUES_VIEW} />}
          search={search}
          onSearchChange={(v) => updateParams({ search: v })}
          /* The fields that box matches (#2239); `#12` stays the issue number whatever is ticked. */
          searchFields={
            <SearchFieldsControl
              fields={ISSUE_SEARCH_FIELDS}
              ticked={searchFields.ticked}
              onChange={searchFields.setTicked}
            />
          }
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(sb, sd) => { persistSort(sb as IssueSortBy, sd); updateParams({ sortBy: sb, sortDir: sd }); }}
          sortOptions={ISSUE_SORT_OPTIONS}
          catalogNumber={catalogNumber}
          onCatalogNumberChange={(num) => updateParams({ catalogVendorId: "", catalogNumber: num })}
          /* The stamp selection's bar (#808), the Copies list's shape (#1021): up while anything is
             ticked — with every tick hidden it reads `0 of 5` and keeps only Clear, the one control
             still reaching them — naming the ticks in view, the subtree they carry, and what became
             of the rest. */
          footer={
            tickedStamps.length > 0 ? (
              <div style={LIST_BANNER_STYLE}>
                <span
                  style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)" }}
                >
                  {selectionWording.headline}
                </span>
                {selectionWording.reach && (
                  <Tooltip content="A ticked stamp brings all its variants and child stamps with it, at any depth.">
                    <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                      {selectionWording.reach}
                    </span>
                  </Tooltip>
                )}
                {selectionWording.hidden && (
                  <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                    {selectionWording.hidden}
                  </span>
                )}
                <Tooltip content={selectionWording.clearHint}>
                  <button
                    type="button"
                    onClick={clearTicks}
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
                    Clear
                  </button>
                </Tooltip>
                {/* The bulk actions, pushed right, acting on the ticks **in view** — and absent
                    rather than disabled when none are (#1021): nothing here could honestly be
                    offered over stamps the collector cannot see. */}
                {tickedInView.length > 0 && (
                  <div
                    style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginLeft: "auto" }}
                  >
                    <Tooltip content="Put the ticked stamps — without the variants they bring along — on a checklist that spans issues, or start a new one from them.">
                      <button
                        type="button"
                        onClick={() => setAddToChecklistOpen(true)}
                        style={{
                          ...FILTER_CONTROL_STYLE,
                          cursor: "pointer",
                          fontWeight: 600,
                          color: "var(--color-text-secondary)",
                          borderColor: "var(--color-border-strong)",
                          background: "var(--color-bg-elevated)",
                          padding: "0.375rem 0.75rem",
                        }}
                      >
                        <Icon name="checklists" size="sm" /> Add to checklist…
                      </button>
                    </Tooltip>
                    {/* The fourth way of naming the stamps a preset is written onto (#809): stamps
                        that share a size without sharing an issue or a checklist. The same dialog,
                        preview and default as from an issue row; only the subject differs. */}
                    <Tooltip content="Write a width and height — typed, or from a size preset — onto the selected stamps and everything they carry. The dialog counts them before anything is written.">
                      <button
                        type="button"
                        onClick={() => setApplyPresetOpen(true)}
                        style={{
                          ...FILTER_CONTROL_STYLE,
                          cursor: "pointer",
                          fontWeight: 600,
                          color: "var(--color-text-secondary)",
                          borderColor: "var(--color-border-strong)",
                          background: "var(--color-bg-elevated)",
                          padding: "0.375rem 0.75rem",
                        }}
                      >
                        <Icon name="sizePreset" size="sm" /> Apply size…
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>
            ) : undefined
          }
          /* The bar in four groups, in the collector's order (#2086): search, then what narrows the
             list — the catalogue search the toolbar draws first, the issue's tags, the specialised
             switch — then how it is shown, then the actions at the right end, as on the Copies list
             (#846/#847). It wraps between groups, never inside one. */
          filters={
            <>
              {/* The collector's own labels (#1182). The **issue's** tags: nothing is inherited, so
                  an issue matches on what is hung on it and never on what is hung on the stamps
                  inside it — and the expanded tree under a matching row is left exactly as it was,
                  because a filter about issues has nothing to say about which variants are worth
                  showing. */}
              <TagFilterControl
                collectionId={collectionId}
                tagIds={tagFilter.tagIds ?? []}
                mode={tagFilter.tagMode ?? DEFAULT_TAG_FILTER_MODE}
                onChange={({ tagIds, mode }) =>
                  updateParams({
                    tagIds: tagIds.join(","),
                    // The mode rides only with the ids: a cleared filter leaves no stale word
                    // behind, and *any* — the default — is never spelled out.
                    tagMode: tagIds.length > 0 && mode === "all" ? "all" : "",
                  })
                }
              />
              {/* The issue format (#2440): the issues holding a stamp in one of the ticked formats.
                  Like the tags, it picks issues and leaves the expanded tree under a row whole. */}
              <IssueFormatFilter
                collectionId={collectionId}
                selected={issueFormatIds}
                onChange={(ids) => updateParams({ [ISSUE_FORMAT_FILTER_PARAM]: ids.join(",") })}
              />
              {/* Specialised checklists (#1617): out of every chip, branch, badge and total until
                  on. A toggle chip among the filters, where it reads as one, rather than beside the
                  selects of the view (#2086). */}
              <SpecialisedChecklistsToggle />
            </>
          }
          view={
            <>
              <ChecklistDisplaySwitcher value={checklistDisplay} onChange={setChecklistDisplay} />
              {/* Condition and format together name one cell of the price grid (#343), so they
                  read as one phrase — *Price for … as …* — and stay on one line. The format control
                  renders nothing at all when the collection defines no formats. */}
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", flexShrink: 0 }}>
                <ConditionPriceSwitcher
                  conditions={conditions}
                  value={displayConditionId}
                  onChange={setDisplayConditionId}
                />
                <FormatPriceSwitcher
                  formats={formats}
                  value={displayFormatId}
                  onChange={setDisplayFormatId}
                />
              </span>
            </>
          }
          actions={
            <>
              <button
                type="button"
                onClick={() => openDialog({ kind: "create-issue" })}
                style={{
                  ...FILTER_CONTROL_STYLE,
                  cursor: "pointer",
                  fontWeight: 600,
                  color: "#fff",
                  background: "var(--color-action-primary)",
                  border: "none",
                  padding: "0.375rem 0.875rem",
                  whiteSpace: "nowrap",
                }}
              >
                + Add issue
              </button>
              {/* The bulk door onto the same thing (#716–#718): a whole country's catalogue typed in
                  a spreadsheet, rather than one issue at a time in the dialog beside it. Secondary,
                  since it is the rarer of the two. */}
              <button
                type="button"
                onClick={() => openDialog({ kind: "import-catalog" })}
                style={{
                  ...FILTER_CONTROL_STYLE,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  cursor: "pointer",
                  fontWeight: 600,
                  color: "var(--color-text-secondary)",
                  padding: "0.375rem 0.875rem",
                  whiteSpace: "nowrap",
                }}
              >
                <Icon name="import" size="sm" />
                Import CSV
              </button>
              {/* Want everything missing across the issues the list shows (#2664) — the one-issue
                  add from a row's menu, over an area, its sub-areas and years at once. The run is
                  named by the very query string the rows were read with, so it covers what is on
                  screen; nothing to cover is a disabled button with its reason. */}
              <Tooltip
                content={
                  allIssues.length === 0
                    ? "The list shows no issues"
                    : "Want every stamp missing from the checklists of the issues the list shows — the area, its sub-areas, the years and every filter in force. The dialog counts them before anything is written."
                }
              >
                <button
                  type="button"
                  disabled={allIssues.length === 0}
                  onClick={() => {
                    const params = new URLSearchParams();
                    appendIssueListScopeParams(params, filters);
                    openDialog({ kind: "want-missing", scopeQuery: params.toString() });
                  }}
                  style={{
                    ...FILTER_CONTROL_STYLE,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.3rem",
                    cursor: allIssues.length === 0 ? "not-allowed" : "pointer",
                    opacity: allIssues.length === 0 ? 0.5 : 1,
                    fontWeight: 600,
                    color: "var(--color-text-secondary)",
                    padding: "0.375rem 0.875rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  <Icon name="wants" size="sm" />
                  Add missing to want list…
                </button>
              </Tooltip>
            </>
          }
        />

        {/* Issues list */}
        {isLoading && (
          <div
            style={{
              padding: "2rem",
              color: "var(--color-text-muted)",
              fontSize: "0.9375rem",
            }}
          >
            Loading issues...
          </div>
        )}

        {!isLoading && allIssues.length === 0 && (
          <div
            style={{
              padding: "2rem",
              color: "var(--color-text-muted)",
              fontSize: "0.9375rem",
            }}
          >
            {search || catalogNumber || year || (tagFilter.tagIds?.length ?? 0) > 0 || issueFormatIds.length > 0
              ? "No issues match your search."
              : filterAreaId
                ? "No issues in this area."
                : "No issues yet. Add one to get started."}
          </div>
        )}

        {allIssues.length > 0 && (
          <div style={{ flex: 1 }}>
            {allIssues.map((issue, idx) => {
              const area = areaById.get(issue.collectionAreaId);
              const primaryVendorId =
                primaryVendorByArea.get(issue.collectionAreaId) ?? null;
              // The issue's own prefix overrides win over its area's (#377).
              const vendorMap = vendorMapFor(issue.collectionAreaId, issue.id);

              return (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  collectionId={collectionId}
                  areas={areas}
                  baseCurrency={baseCurrency}
                  primaryVendorId={primaryVendorId}
                  vendorMap={vendorMap}
                  isLast={idx === allIssues.length - 1 && !hasNextPage}
                  showAreaChip
                  areaName={area?.name}
                  onFilterByArea={handleNavigateFilter}
                  callbacks={callbacks}
                  defaultExpanded={issue.id === autoExpandIssueId}
                  expandStamp={autoExpandStamp}
                  displayConditionId={displayConditionId || undefined}
                  displayFormatId={displayFormatId}
                  formats={formats}
                  stampFilter={stampFilter}
                  selection={stampSelection}
                  checklistDisplay={checklistDisplay}
                />
              );
            })}
            <InfiniteScrollSentinel
              onLoadMore={fetchNextPage}
              hasMore={!!hasNextPage}
              isLoading={isFetchingNextPage}
            />
          </div>
        )}
      </div>

      {/* ── Dialogs ── */}

      {/* What was dealt with is unticked, as on the Copies list: a selection left standing after its
          write invites doing it twice. Nothing else is refreshed — the tree draws no sizes. */}
      {applyPresetOpen && tickedInView.length > 0 && (
        <ApplySizePresetDialog
          scope={{
            collectionId,
            subject: { kind: "stamps", stampIds: tickedInView },
            subjectLabel:
              tickedInView.length === 1 ? "1 selected stamp" : `${tickedInView.length} selected stamps`,
            onApplied: clearTicks,
          }}
          onClose={() => setApplyPresetOpen(false)}
        />
      )}

      {addToChecklistOpen && tickedInView.length > 0 && (
        <AddToChecklistDialog
          collectionId={collectionId}
          stampIds={tickedInView}
          onAdded={clearTicks}
          onClose={() => setAddToChecklistOpen(false)}
        />
      )}

      {dialog.kind === "create-issue" && (
        <IssueDialog
          mode="create"
          collectionId={collectionId}
          areas={areas}
          defaultAreaId={filterAreaId ?? undefined}
          defaultYear={singleYear(year) ?? undefined}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={handleCreateIssueSubmit}
        />
      )}

      {dialog.kind === "want-missing" && (
        <AddShownIssuesWantsDialog
          collectionId={collectionId}
          scopeQuery={dialog.scopeQuery}
          // Its own close, as the import's: the dialog owns its pending state.
          onClose={() => setDialog({ kind: "none" })}
        />
      )}

      {dialog.kind === "import-catalog" && (
        <CatalogImportDialog
          collectionId={collectionId}
          areas={areas}
          defaultAreaId={filterAreaId}
          // Its own close, not `closeDialog`: the import owns its pending state and refuses to be
          // dismissed mid-write itself, where `closeDialog` would consult the *panel's* transition,
          // which this dialog never enters.
          onClose={() => setDialog({ kind: "none" })}
        />
      )}

      {dialog.kind === "edit-issue" && (
        <IssueDialog
          mode="edit"
          collectionId={collectionId}
          areas={areas}
          issue={dialog.issue}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) => {
            startTransition(async () => {
              const issueId = dialog.issue.id;
              const result = await updateIssueAction(collectionId, issueId, fd);
              setActionState(result);
              if (result.status === "success") {
                handleSuccess();
                toast({
                  message: `${(fd.get("name") as string) || "Issue"} saved`,
                  href: issueHref(issueId),
                  linkLabel: "Open issue",
                });
              }
            });
          }}
        />
      )}

      {dialog.kind === "delete-issue" && (
        <DeleteIssueDialog
          collectionId={collectionId}
          issueId={dialog.issue.id}
          issueName={dialog.issue.name ?? "(unnamed)"}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onConfirm={() => {
            startTransition(async () => {
              const name = dialog.issue.name ?? "Issue";
              const result = await deleteIssueAction(
                collectionId,
                dialog.issue.id
              );
              setActionState(result);
              if (result.status === "success") {
                handleSuccess();
                toast({ message: `${name} deleted` });
              }
            });
          }}
        />
      )}

      {dialog.kind === "delete-stamp" && (
        <DeleteStampDialog
          stampId={dialog.stampId}
          stampName={dialog.stampName}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onConfirm={(mode) => {
            startTransition(async () => {
              const { deleteStampAction } = await import("@/app/actions/stamps");
              const result = await deleteStampAction(dialog.stampId, mode);
              if (result.status === "success") handleStampSuccess(dialog.issueId);
              else if (result.status === "error") setActionState(result);
            });
          }}
        />
      )}

      {dialog.kind === "edit-stamp" &&
        (() => {
          const { issueId, stamp } = dialog;
          const issue = allIssues.find((i) => i.id === issueId);
          if (!issue) return null;
          // Resolved through the issue, so a per-issue prefix override (#377) labels the
          // catalog-number inputs with the prefix the numbers will actually carry.
          const areaVendors = [...vendorMapFor(issue.collectionAreaId, issue.id).values()];
          return (
            <StampFormDialog
              mode="edit"
              stampId={stamp.stampId}
              collectionId={collectionId}
              stamp={{
                ...stamp,
                // The issue's checklists, each ticked where this stamp is on it (#531) — the row
                // carries only the ids it belongs to, and the picker needs the boxes it does not.
                issues: [
                  {
                    issueId,
                    checklists: issue.checklists.map((c) => ({
                      id: c.id,
                      name: c.name,
                      kind: c.kind,
                      on: stamp.checklistIds.includes(c.id),
                    })),
                  },
                ],
              }}
              areaVendors={areaVendors}
              isPending={isPending}
              error={error}
              onClose={closeDialog}
              onSubmit={(fd) => {
                startTransition(async () => {
                  const { updateStampWithCatalogAction } = await import(
                    "@/app/actions/stamps"
                  );
                  const result = await askUmbrella((answer) =>
                    updateStampWithCatalogAction(stamp.stampId, withUmbrellaAnswer(fd, answer))
                  );
                  if (result.status === "success")
                    handleStampSuccess(issueId);
                  else if (result.status === "error")
                    setActionState(result);
                });
              }}
            />
          );
        })()}

      {dialog.kind === "add-stamp" &&
        dialog.issueId &&
        (() => {
          const issue = allIssues.find((i) => i.id === dialog.issueId);
          if (!issue) return null;
          // Already deduplicated by vendor, and carrying the issue's own prefix override (#377).
          const uniqueAreaVendors = [...vendorMapFor(issue.collectionAreaId, issue.id).values()];
          return (
            <StampFormDialog
              mode="add"
              collectionId={collectionId}
              issues={[issue]}
              areaVendors={uniqueAreaVendors}
              prefilledIssueId={issue.id}
              prefilledParentStampId={dialog.parent?.stampId}
              prefilledChecklistIds={dialog.checklistId ? [dialog.checklistId] : undefined}
              prefilledParentIssuedYear={dialog.parent?.issuedYear ?? null}
              defaultCatalogNumbers={dialog.parent?.catalogNumbers}
              isPending={isPending}
              error={error}
              onClose={closeDialog}
              onSubmit={handleAddStampSubmit}
            />
          );
        })()}

      {dialog.kind === "add-stamp" && !dialog.issueId && (
        <StampFormDialog
          mode="add"
          collectionId={collectionId}
          issues={allIssues}
          areaVendors={[]}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={handleAddStampSubmit}
        />
      )}

      {dialog.kind === "move-issue-area" && (
        <MoveIssueAreaDialog
          collectionId={collectionId}
          issue={dialog.issue}
          areas={areas}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) =>
            startTransition(async () => {
              const result = await moveIssueToAreaAction(
                collectionId,
                dialog.issue.id,
                fd
              );
              setActionState(result);
              if (result.status === "success") {
                const issueId = dialog.issue.id;
                handleStampSuccess(issueId);
                // The one toast on this screen that is genuinely load-bearing: the issue has just
                // left the area branch on screen, so without the link there is no way back to it
                // short of finding it again.
                toast({
                  message: `${dialog.issue.name ?? "Issue"} moved to another area`,
                  href: issueHref(issueId),
                  linkLabel: "Open issue",
                });
              }
            })
          }
        />
      )}

      {dialog.kind === "add-stamp-range" &&
        (() => {
          const areaId = dialog.issue.collectionAreaId;
          const issueLabel =
            (dialog.issue.name ?? "(unnamed)") +
            (dialog.issue.year ? ` (${dialog.issue.year})` : "");
          return (
            <AddStampRangeDialog
              collectionId={collectionId}
              issueId={dialog.issue.id}
              issueName={issueLabel}
              checklistName={dialog.checklist?.name}
              areaId={areaId}
              vendors={[...vendorMapFor(areaId, dialog.issue.id).values()]}
              primaryVendorId={effectivePrimaryVendorId(areas, areaId)}
              isPending={isPending}
              error={error}
              onClose={closeDialog}
              onSubmit={(fd) =>
                startTransition(async () => {
                  if (dialog.checklist) fd.set("checklistId", dialog.checklist.id);
                  const result = await addStampRangeToIssueAction(
                    collectionId,
                    dialog.issue.id,
                    fd
                  );
                  setActionState(result);
                  if (result.status === "success") {
                    await finishWithRangeCheck(dialog.issue.id, issueLabel);
                  }
                })
              }
            />
          );
        })()}

      {dialog.kind === "add-variant-range" &&
        (() => {
          const areaId = dialog.issue.collectionAreaId;
          const issueLabel =
            (dialog.issue.name ?? "(unnamed)") +
            (dialog.issue.year ? ` (${dialog.issue.year})` : "");
          const { id: issueId } = dialog.issue;
          const { stampId } = dialog.parent;
          return (
            <AddVariantRangeDialog
              collectionId={collectionId}
              issueId={issueId}
              issueName={issueLabel}
              areaId={areaId}
              parent={dialog.parent}
              vendors={[...vendorMapFor(areaId, issueId).values()]}
              primaryVendorId={effectivePrimaryVendorId(areas, areaId)}
              isPending={isPending}
              error={error}
              onClose={closeDialog}
              onSubmit={(fd) =>
                startTransition(async () => {
                  const result = await askUmbrella((answer) =>
                    addVariantRangeAction(collectionId, issueId, stampId, withUmbrellaAnswer(fd, answer))
                  );
                  setActionState(result);
                  if (result.status === "success") {
                    // Open the base stamp so the run it just gained is on screen (#359).
                    setAutoExpandStamp((prev) => ({
                      stampId,
                      nonce: (prev?.nonce ?? 0) + 1,
                    }));
                    handleStampSuccess(issueId);
                  }
                })
              }
            />
          );
        })()}

      {dialog.kind === "merge-issue" &&
        (() => {
          const source = dialog.issue;
          const sourceLabel =
            (source.name ?? "(unnamed)") + (source.year ? ` (${source.year})` : "");
          const targets = allIssues
            .filter(
              (i) => i.id !== source.id && i.collectionAreaId === source.collectionAreaId
            )
            .map((i) => ({
              id: i.id,
              label: (i.name ?? "(unnamed)") + (i.year ? ` (${i.year})` : ""),
            }));
          return (
            <MergeIssueDialog
              collectionId={collectionId}
              sourceIssueId={source.id}
              sourceLabel={sourceLabel}
              targets={targets}
              isPending={isPending}
              error={error}
              onClose={closeDialog}
              onSubmit={(fd) =>
                startTransition(async () => {
                  const result = await mergeIssuesAction(collectionId, source.id, fd);
                  setActionState(result);
                  if (result.status === "success" && result.issueId) {
                    invalidateMembers(collectionId, source.id);
                    const targetLabel =
                      targets.find((t) => t.id === result.issueId)?.label ?? "the issue";
                    const targetId = result.issueId;
                    await finishWithRangeCheck(targetId, targetLabel);
                    toast({
                      message: `${sourceLabel} merged into ${targetLabel}`,
                      href: issueHref(targetId),
                      linkLabel: "Open issue",
                    });
                  }
                })
              }
            />
          );
        })()}

      {dialog.kind === "range-extended" && (
        <RangeExtendedDialog
          issueLabel={dialog.issueLabel}
          suggestions={dialog.suggestions}
          isPending={isPending}
          error={error}
          onKeep={() => setDialog({ kind: "none" })}
          onWiden={() => {
            const { issueId, suggestions } = dialog;
            startTransition(async () => {
              for (const s of suggestions) {
                await applyIssueRangeSuggestionAction(
                  collectionId,
                  issueId,
                  s.catalogVendorId,
                  s.proposedFirst,
                  s.proposedLast
                );
              }
              void invalidateStampsAndIssues(collectionId);
              setDialog({ kind: "none" });
            });
          }}
        />
      )}

      {dialog.kind === "move-stamp" &&
        (() => {
          const { issueId, stampId } = dialog;
          const currentIssue = allIssues.find((i) => i.id === issueId);
          const otherIssues = allIssues.filter(
            (i) =>
              i.id !== issueId &&
              i.collectionAreaId === currentIssue?.collectionAreaId
          );
          return (
            <DialogShell title="Move stamp to issue" onClose={closeDialog}>
              <form
                style={FORM_STYLE}
                onSubmit={(e) =>
                  submitAction(
                    (fd) =>
                      moveStampNodeAction(
                        collectionId,
                        issueId,
                        stampId,
                        fd
                      ),
                    e
                  )
                }
              >
                <DialogBody>
                  {otherIssues.length === 0 ? (
                    <p
                      style={{
                        margin: 0,
                        color: "var(--color-text-muted)",
                        fontSize: "0.9375rem",
                      }}
                    >
                      No other issues in this area to move to.
                    </p>
                  ) : (
                    <div>
                      <LabelWithError htmlFor="f-move-issue">
                        Target issue
                      </LabelWithError>
                      <select
                        id="f-move-issue"
                        name="targetIssueId"
                        style={INPUT_STYLE}
                        disabled={isPending}
                      >
                        {otherIssues.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name ?? "(unnamed)"}
                            {i.year ? ` (${i.year})` : ""}
                          </option>
                        ))}
                      </select>
                      <p
                        style={{
                          marginTop: "0.75rem",
                          fontSize: "0.8125rem",
                          color: "var(--color-text-muted)",
                        }}
                      >
                        Child stamps will move with this node.
                      </p>
                    </div>
                  )}
                </DialogBody>
                {otherIssues.length === 0 ? (
                  <div
                    style={{
                      padding: "1rem 1.5rem",
                      display: "flex",
                      justifyContent: "flex-end",
                    }}
                  >
                    <DialogSecondaryButton onClick={closeDialog}>
                      Close
                    </DialogSecondaryButton>
                  </div>
                ) : (
                  <DialogActions
                    actionLabel={isPending ? "Moving…" : "Move"}
                    onCancel={closeDialog}
                    disabled={isPending}
                    error={error}
                  />
                )}
              </form>
            </DialogShell>
          );
        })()}

      {/* Where the stamp hangs *within* the issue (#656) — the same correction as the move above it,
          one level down. Its own dialog because the choice is over a tree rather than a flat list of
          issues, and because the answer may be "no parent at all". */}
      {dialog.kind === "reparent-stamp" && (
        <ReparentStampDialog
          collectionId={collectionId}
          issueId={dialog.issueId}
          stampId={dialog.stampId}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) => {
            const { issueId, stampId } = dialog;
            startTransition(async () => {
              const result = await askUmbrella((answer) =>
                reparentStampNodeAction(collectionId, issueId, stampId, withUmbrellaAnswer(fd, answer))
              );
              setActionState(result);
              // The tree's own shape changed, so the issue's members are re-read — and the list with
              // them, since a stamp that has just become a variant changes what its new parent's row
              // says about itself (#238/#239).
              if (result.status === "success") handleStampSuccess(issueId);
            });
          }}
        />
      )}
    </div>
  );
}
