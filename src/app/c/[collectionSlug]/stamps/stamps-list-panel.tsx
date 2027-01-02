"use client";

import { useRailAxis } from "@/app/c/[collectionSlug]/shared/use-rail-axis";
import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { ListPresetsControl } from "@/app/c/[collectionSlug]/shared/list-presets-control";
import { STAMPS_VIEW } from "@/app/c/[collectionSlug]/shared/list-view-specs";
import { useCallback, useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CollectionAreaData } from "@/lib/areas";
import type { StampListItem, StampSortBy } from "@/lib/stamps";
import { ListFilterSidebar } from "@/app/c/[collectionSlug]/shared/list-filter-sidebar";
import { useListAreaYearFilter } from "@/app/c/[collectionSlug]/shared/use-list-area-year-filter";
import { GAP_PARAM, readGapFilter } from "@/lib/collecting-goal-gap-rules";
import { useGoalFilter } from "@/app/c/[collectionSlug]/goals/goal-filter-control";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import { ListToolbar, type SortOption } from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { useCatalogSearchScope } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { usePersistedSort } from "@/app/c/[collectionSlug]/shared/use-persisted-sort";
import { IssueFilterAutocomplete } from "./issue-filter-autocomplete";
import { ConditionPriceSwitcher } from "@/app/c/[collectionSlug]/shared/condition-price-switcher";
import { useDisplayCondition } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { FormatPriceSwitcher } from "@/app/c/[collectionSlug]/shared/format-price-switcher";
import { useDisplayFormat } from "@/app/c/[collectionSlug]/shared/use-display-format";
import { resolveAreaFilterIds } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useSubtreeScope } from "@/app/c/[collectionSlug]/shared/subtree-scope";
import { parseCatalogSearch } from "@/lib/catalog-number";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { usePersistedSearchFields } from "@/app/c/[collectionSlug]/shared/use-persisted-search-fields";
import { SearchFieldsControl } from "@/app/c/[collectionSlug]/shared/search-fields-control";
import { STAMP_SEARCH_FIELDS, STAMP_SEARCH_FIELD_KEYS } from "@/lib/stamp-search-fields";
import {
  useStampsInfinite,
  useStampNumbers,
  useStampYears,
  useStampAreaFacets,
  type StampListFilters,
  type StampYearFacetFilters,
  type StampAreaFacetFilters,
} from "./use-stamps-query";
import { filterTriggerStyle } from "@/app/c/[collectionSlug]/shared/filter-popover";
import { Icon } from "@/app/icons";
import { IssueFormatFilter } from "@/app/c/[collectionSlug]/shared/issue-format-filter";
import { MultiSelectFilter } from "@/app/c/[collectionSlug]/shared/multi-select-filter";
import { TagFilterControl } from "@/app/c/[collectionSlug]/shared/tag-filter-control";
import { tagFilterFromParams, DEFAULT_TAG_FILTER_MODE, type TagFilterOpts } from "@/lib/tag-filter";
import { useCollectionStampAttributes } from "@/app/c/[collectionSlug]/shared/use-stamp-attributes";
import {
  STAMP_ATTRIBUTE_KINDS,
  STAMP_ATTRIBUTE_LABELS,
  stampAttributeFiltersFromParams,
  type StampAttributeFilters,
} from "@/lib/stamp-attribute-kinds";
import { StampRow } from "./stamp-row";
import { useToast } from "@/app/toast-provider";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { DeleteStampDialog } from "@/app/c/[collectionSlug]/shared/delete-stamp-dialog";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";

type DialogState =
  | { kind: "none" }
  | { kind: "edit-stamp"; stamp: StampListItem }
  | { kind: "delete-stamp"; stamp: StampListItem };

interface StampsListPanelProps {
  collectionId: string;
  collectionSlug: string;
  areas: CollectionAreaData[];
  baseCurrency: string;
}

const STAMP_SORT_OPTIONS: SortOption[] = [
  { value: "issueDate", label: "Issue date" },
  { value: "catalogNumber", label: "Catalog number" },
  { value: "name", label: "Stamp name" },
  { value: "issueName", label: "Issue name" },
];

export function StampsListPanel({
  collectionId,
  collectionSlug,
  areas,
  baseCurrency,
}: StampsListPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Area + year, the one selection every list rail shares (#143, #844): the address bar wins where
  // it names one, the per-collection memory fills in otherwise, and whichever answered is mirrored
  // back into both — the precedence and the two mirrors are `use-list-area-year-filter.ts`.
  const { filterAreaId, year } = useListAreaYearFilter(collectionId, areas);
  // The Goal filter (#3128): in the address beside area and year, never remembered.
  const { goal } = useGoalFilter(collectionId);
  // The stamps of a goal's scope on no counted checklist (#3619): in force only when the list was
  // opened from that figure, and dropped where the address does not state it whole.
  const gapParam = searchParams.get(GAP_PARAM);
  const gap = gapParam && readGapFilter(gapParam) ? gapParam : undefined;

  // Whether a selected area brings its sub-areas with it is the collector's choice (#385); the
  // toggle lives in the area sidebar and the resolution is shared so every list agrees.
  const [includeSubAreas] = useSubtreeScope("area");
  const filterAreaIds = useMemo(
    () => resolveAreaFilterIds(areas, filterAreaId, includeSubAreas) ?? undefined,
    [filterAreaId, areas, includeSubAreas]
  );
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [isPending, startTransition] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const [actionError, setActionError] = useState<string | undefined>();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();

  const search = searchParams.get("search") ?? "";
  // The fields that box matches (#2240, the Copies list's #2238), ticked beside it and remembered
  // per collection — outside the URL, so a link into the list carries none of it. Sent only with a
  // search, so an empty box asks the request it always did.
  const searchFields = usePersistedSearchFields(
    "stamps-search-fields",
    collectionId,
    STAMP_SEARCH_FIELD_KEYS
  );
  const narrowedSearchFields = search ? searchFields.narrowed : undefined;
  const { sortBy, sortDir, persistSort } = usePersistedSort<StampSortBy>(
    "stamps", "issueDate", "asc",
    searchParams.get("sortBy"),
    searchParams.get("sortDir"),
    ["issueDate", "catalogNumber", "name", "issueName"]
  );
  // The catalogues a number is searched in (#2529) — one remembered choice every list and picker
  // shares, ticked beside the catalogue box; it replaced the single remembered vendor (#115).
  const { vendors: catalogVendors, scope: catalogScope } = useCatalogSearchScope();
  const catalogNumber = searchParams.get("catalogNumber") ?? "";
  const issueId = searchParams.get("issueId") ?? "";

  // Catalogue-attribute filters (#737), URL-backed like every other filter on this screen, so a
  // narrowing survives a reload and can be shared. Empty is "every value", not "states none".
  const attributeFilters: StampAttributeFilters = useMemo(
    () => stampAttributeFiltersFromParams(searchParams),
    [searchParams]
  );
  const { data: attributeLists } = useCollectionStampAttributes(collectionId);

  // The tag filter (#1182), URL-backed like the attribute ones beside it: the ids and the mode
  // together, read through the one parser the route reads them back with.
  const tagFilter: TagFilterOpts = useMemo(() => tagFilterFromParams(searchParams), [searchParams]);

  const { conditions, displayConditionId, setDisplayConditionId } =
    useDisplayCondition(collectionId);
  const { formats, displayFormatId, setDisplayFormatId } = useDisplayFormat(collectionId);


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

  const filters: StampListFilters = useMemo(
    () => ({
      areaIds: filterAreaIds,
      search: search || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      issueId: issueId || undefined,
      ...attributeFilters,
      ...tagFilter,
      goal,
      gap,
      year: year || undefined,
      displayConditionId: displayConditionId || undefined,
      displayFormatId: displayFormatId || undefined,
      sortBy,
      sortDir,
    }),
    [goal, gap, filterAreaIds, search, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, issueId, attributeFilters, tagFilter, year, displayConditionId, displayFormatId, sortBy, sortDir]
  );

  const yearFacetFilters: StampYearFacetFilters = useMemo(
    () => ({
      areaIds: filterAreaIds,
      search: search || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      issueId: issueId || undefined,
      ...attributeFilters,
      ...tagFilter,
      goal,
      gap,
    }),
    [goal, gap, filterAreaIds, search, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, issueId, attributeFilters, tagFilter]
  );

  const { byNumber } = useRailAxis(year || null);
  const { data: yearFacets, isLoading: yearsLoading } = useStampYears(
    collectionId,
    yearFacetFilters,
    !byNumber
  );
  const { data: numberFacets, isLoading: numbersLoading } = useStampNumbers(
    collectionId,
    yearFacetFilters,
    byNumber
  );

  // The area rail's counts (#843): the same filter set one axis over — the year stays in, the area
  // selection drops out, so a row says what selecting it would list.
  const areaFacetFilters: StampAreaFacetFilters = useMemo(
    () => ({
      search: search || undefined,
      searchFields: narrowedSearchFields,
      catalogVendorId: effectiveCatalogVendorId || undefined,
      catalogNumber: effectiveCatalogNumber || undefined,
      catalogScope: sentCatalogScope,
      issueId: issueId || undefined,
      year: year || undefined,
      ...attributeFilters,
      ...tagFilter,
      goal,
      gap,
    }),
    [goal, gap, search, narrowedSearchFields, effectiveCatalogVendorId, effectiveCatalogNumber, sentCatalogScope, issueId, year, attributeFilters, tagFilter]
  );

  const { data: areaFacets } = useStampAreaFacets(collectionId, areaFacetFilters);

  const updateParams = useCallback(
    (updates: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }
      const qs = params.toString();
      router.push(`/c/${collectionSlug}/stamps${qs ? `?${qs}` : ""}`);
    },
    [router, collectionSlug, searchParams]
  );

  const {
    data,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    isLoading,
    isError,
    refetch,
  } = useStampsInfinite(collectionId, filters);

  const allStamps = useMemo(
    () => data?.pages.flatMap((p) => p.items) ?? [],
    [data]
  );

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);

  function handleNavigateFilter(areaId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    // "all" sentinel (not delete) so an explicit "all areas" is distinguishable
    // from an absent param that falls back to the store (#143).
    params.set("areaId", areaId ?? "all");
    const qs = params.toString();
    router.push(`/c/${collectionSlug}/stamps${qs ? `?${qs}` : ""}`);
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
    void invalidateStampsAndIssues(collectionId);
  }

  // Confirmation toasts (#541). Both actions here are taken from a dialog over a long, virtualised
  // list, and both can move the row out of the current filter — an edited catalog number lands under
  // a different year, a deleted stamp leaves nothing behind at all.
  const { toast } = useToast();

  const hasActiveFilters = !!(
    search ||
    catalogNumber ||
    issueId ||
    gap ||
    year ||
    Object.keys(attributeFilters).length > 0 ||
    (tagFilter.tagIds?.length ?? 0) > 0
  );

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
        numberFacets={numberFacets}
        numbersLoading={numbersLoading}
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
          presets={<ListPresetsControl collectionId={collectionId} spec={STAMPS_VIEW} />}
          search={search}
          onSearchChange={(v) => updateParams({ search: v })}
          /* The fields that box matches (#2240). */
          searchFields={
            <SearchFieldsControl
              fields={STAMP_SEARCH_FIELDS}
              ticked={searchFields.ticked}
              onChange={searchFields.setTicked}
            />
          }
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(sb, sd) => { persistSort(sb as StampSortBy, sd); updateParams({ sortBy: sb, sortDir: sd }); }}
          sortOptions={STAMP_SORT_OPTIONS}
          catalogNumber={catalogNumber}
          onCatalogNumberChange={(num) => updateParams({ catalogVendorId: "", catalogNumber: num })}
        >
          {/* The toolbar wraps: the four attribute filters below join controls that already fill
              a line on their own. */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.5rem",
              flex: 1,
            }}
          >
            {gap && (
              <button
                type="button"
                aria-label="Remove the filter: on no counted checklist"
                onClick={() => updateParams({ [GAP_PARAM]: "" })}
                style={filterTriggerStyle({ active: true })}
              >
                On no counted checklist
                <Icon name="close" size="xs" />
              </button>
            )}
            <IssueFilterAutocomplete
              collectionId={collectionId}
              areaIds={filterAreaIds}
              selectedIssueId={issueId}
              onSelect={(id) => updateParams({ issueId: id })}
            />
            <ConditionPriceSwitcher
              conditions={conditions}
              value={displayConditionId}
              onChange={setDisplayConditionId}
            />
            {/* Condition and format together name one cell of the price grid (#343); the format
                control renders nothing at all when the collection defines no formats. */}
            <FormatPriceSwitcher
              formats={formats}
              value={displayFormatId}
              onChange={setDisplayFormatId}
            />
            {/* Catalogue attributes (#737) — one multi-select per dictionary, because the question
                asked of a list is routinely a group of values ("the carmine shades"). A dictionary
                with no entries gets no control: most collections never fill all four, and a filter
                over a vocabulary that does not exist narrows nothing. Denomination and perforation
                have no control here — they are free text and the search box matches them. */}
            {STAMP_ATTRIBUTE_KINDS.map((kind) => {
              const options = attributeLists?.[kind] ?? [];
              if (options.length === 0) return null;
              const key = `${kind}Ids` as const;
              const labels = STAMP_ATTRIBUTE_LABELS[kind];
              return (
                <MultiSelectFilter
                  key={kind}
                  options={options.map((o) => ({ id: o.id, label: o.name }))}
                  selected={attributeFilters[key] ?? []}
                  onChange={(ids) => updateParams({ [key]: ids.join(",") })}
                  allLabel={`All ${labels.plural}`}
                  itemNoun={labels.plural}
                  ariaLabel={`Filter by ${labels.noun}`}
                />
              );
            })}
            {/* The issue format (#2440) — the form the stamp was issued in, after the four
                dictionaries it travels with in the URL. */}
            <IssueFormatFilter
              collectionId={collectionId}
              selected={attributeFilters.issueFormatIds ?? []}
              onChange={(ids) => updateParams({ issueFormatIds: ids.join(",") })}
            />
            {/* The collector's own labels (#1182), last on the line: an invented vocabulary rather
                than a catalogue fact, so it reads after the four dictionaries that are. */}
            <TagFilterControl
              collectionId={collectionId}
              tagIds={tagFilter.tagIds ?? []}
              mode={tagFilter.tagMode ?? DEFAULT_TAG_FILTER_MODE}
              onChange={({ tagIds, mode }) =>
                updateParams({
                  tagIds: tagIds.join(","),
                  // The mode rides only with the ids, so a cleared filter leaves no stale word in
                  // the URL, and *any* — the default — is never spelled out.
                  tagMode: tagIds.length > 0 && mode === "all" ? "all" : "",
                })
              }
            />
          </div>
        </ListToolbar>

        {/* Stamps list */}
        {isLoading && (
          <div
            style={{
              padding: "2rem",
              color: "var(--color-text-muted)",
              fontSize: "0.9375rem",
            }}
          >
            Loading stamps...
          </div>
        )}

        {isError && allStamps.length === 0 && (
          <LoadFailed onRetry={() => void refetch()} style={{ padding: "2rem", fontSize: "0.9375rem" }}>
            The stamps could not be loaded.
          </LoadFailed>
        )}

        {!isLoading && !isError && allStamps.length === 0 && (
          <div
            style={{
              padding: "2rem",
              color: "var(--color-text-muted)",
              fontSize: "0.9375rem",
            }}
          >
            {hasActiveFilters
              ? "No stamps match your search."
              : filterAreaId
                ? "No stamps in this area."
                : "No stamps yet. Add stamps through the Issues page."}
          </div>
        )}

        {allStamps.length > 0 && (
          <div style={{ flex: 1 }}>
            {allStamps.map((stamp, idx) => {
              const areaId = stamp.areaId;
              const primaryVendorId = areaId
                ? (primaryVendorByArea.get(areaId) ?? null)
                : null;
              // The stamp's issue may override its area's prefix (#377).
              const vendorMap = vendorMapFor(areaId, stamp.issues[0]?.issueId ?? null);

              return (
                <StampRow
                  key={stamp.id}
                  stamp={stamp}
                  collectionId={collectionId}
                  areas={areas}
                  baseCurrency={baseCurrency}
                  primaryVendorId={primaryVendorId}
                  vendorMap={vendorMap}
                  isLast={idx === allStamps.length - 1 && !hasNextPage}
                  onEdit={(s) => setDialog({ kind: "edit-stamp", stamp: s })}
                  onDelete={(s) => setDialog({ kind: "delete-stamp", stamp: s })}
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

      {/* ── Edit dialog ── */}
      {dialog.kind === "edit-stamp" && (
        <StampFormDialog
          mode="edit"
          stampId={dialog.stamp.id}
          collectionId={collectionId}
          stamp={dialog.stamp}
          areaVendors={[
            ...vendorMapFor(
              dialog.stamp.areaId,
              dialog.stamp.issues[0]?.issueId ?? null
            ).values(),
          ]}
          isPending={isPending}
          onClose={closeDialog}
          onSubmit={(fd) => {
            startTransition(async () => {
              const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
              const stamp = dialog.stamp;
              const result = await askUmbrella((answer) =>
                updateStampWithCatalogAction(collectionId, stamp.id, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") {
                handleSuccess();
                toast({
                  message: `${stamp.name ?? "Stamp"} saved`,
                  href: `/c/${collectionSlug}/stamps/${stamp.id}`,
                  linkLabel: "Open stamp",
                });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {dialog.kind === "delete-stamp" && (
        <DeleteStampDialog
          collectionId={collectionId}
          stampId={dialog.stamp.id}
          stampName={dialog.stamp.name ?? "(unnamed)"}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onConfirm={(mode) => {
            startTransition(async () => {
              const { deleteStampAction } = await import("@/app/actions/stamps");
              const name = dialog.stamp.name ?? "Stamp";
              const result = await deleteStampAction(collectionId, dialog.stamp.id, mode);
              if (result.status === "success") {
                handleSuccess();
                toast({ message: `${name} deleted` });
              } else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}
    </div>
  );
}
