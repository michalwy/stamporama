"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  PICKER_DIALOG_HEIGHT,
  DialogShell,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import { numberFacetsOfKeys } from "@/lib/catalog-number-ranges";
import { railSelects } from "@/lib/list-area-year-filter";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { countHiddenTicks, hiddenTicksSuffix } from "@/lib/picker-hidden-ticks";
import { ListFilterSidebar } from "@/app/c/[collectionSlug]/shared/list-filter-sidebar";
import type { AnchorRect } from "@/app/anchored-placement";
import { useCollectionFilterStore } from "@/app/c/[collectionSlug]/shared/use-collection-filter-store";
import { CatalogScopeControl } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { useCopyPickerSearch } from "@/app/c/[collectionSlug]/shared/use-copy-picker-search";
import { usePersistedSearch } from "@/app/c/[collectionSlug]/shared/use-persisted-search";
import { resolveAreaFilterIds } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useSubtreeScope } from "@/app/c/[collectionSlug]/shared/subtree-scope";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { InventoryItemRow } from "@/app/c/[collectionSlug]/inventory/inventory-item-row";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import { useTitleLanguages } from "@/app/c/[collectionSlug]/shared/use-title-languages";
import { TitlePreviewText, TitleFallbackNote } from "@/app/c/[collectionSlug]/shared/title-preview";
import {
  TranslationGapsPanel,
  TranslationGapPopover,
} from "@/app/c/[collectionSlug]/shared/translation-gaps";
import { languageLabel, normalizeLanguage } from "@/lib/languages";
import type { OfferTitlePreview } from "@/lib/offers/listing-texts";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import { useComposableCopies, useListedElsewhere, useOfferCollisions } from "../use-offers-query";
import { ListedElsewherePickSummary, ListedElsewhereTwinChip } from "../listed-elsewhere-note";
import { Icon } from "@/app/icons";
import { IssueFormatFilter } from "@/app/c/[collectionSlug]/shared/issue-format-filter";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import type { OwnOffers } from "@/lib/copy-open-offers";
import {
  NotOnOpenOfferToggle,
  ownOffersNote,
  useNotOnOpenOffer,
} from "@/app/c/[collectionSlug]/shared/not-on-open-offer";

const SEARCH_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
};

const TRUNCATED_STYLE: React.CSSProperties = {
  margin: 0,
  padding: "0.5rem 1rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-subtle)",
};

const HINT_STYLE: React.CSSProperties = {
  padding: "2rem 1.5rem",
  textAlign: "center",
  fontSize: "0.875rem",
  color: "var(--color-text-muted)",
};

interface ComposeSetDialogProps {
  collectionId: string;
  /** The offer the set is added to — or null while the offer is not made yet (#2291), when the copies
   *  picked go to `onPick` instead of into a set. */
  offerId: string | null;
  platformId: string;
  /** The platform's listing language (#293) — the language selector's default (#297). */
  platformTitleLanguage: string | null;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  /** Pick the copies of an offer not made yet (#2291) — *New lot…* on a post's screen — rather than add
   *  them: handed over with how they are packaged, and the title is the next step's to show. */
  onPick?: (copies: ItemListItem[], perCopy: boolean) => void;
  /** Pick the copies of **new offers** (#2299, *New lots…* on a proposal) rather than of a set: only the
   *  copies not yet offered on the platform are listed — what Generate offers would take there — and
   *  with several picked the footer asks whether each becomes an offer of its own or all one offer
   *  together, starting at `perCopy` (the last answer). Both go to `onPick`; the caller makes the
   *  offers and hands back `isPending` and `error`. */
  newOffers?: { platformName: string; perCopy: boolean; isPending: boolean; error?: string };
  /** The dialog's title; *Add set* unless given. */
  title?: string;
  /** The offer, proposal or post the dialog is opened from (#2337): the copies' open-offer chips
   *  leave out its offers, since being in them is what the screen is about — and so does *Not on any
   *  open offer* (#2338). */
  ownOffers?: OwnOffers;
  onClose: () => void;
  onDone: () => void;
}

/**
 * Full **inventory picker** for composing an offer's sets (ADR-0013). Mirrors the Copies screen and
 * the old lot picker: an area sidebar + year facets on the left, a text-filterable flat list of
 * eligible copies (For sale, delivered, unsold, not already in this offer) on the right, each a
 * checkbox row rendered with `InventoryItemRow`. Selected copies go in either as **one set per
 * copy** (a quantity of singles) or **one set holding all** (a series). A non-blocking collision
 * warning shows when another active offer on this platform already lists a chosen copy.
 *
 * With a title template configured, the footer previews the title the selection will be given and
 * (once the collection has more than one listing language) lets that one add be generated in
 * another language than the platform's (#297). The choice is not stored — only the titles it
 * produced, which stay editable (#209).
 */
export function ComposeSetDialog({
  collectionId,
  offerId,
  platformId,
  platformTitleLanguage,
  areas,
  locations,
  baseCurrency,
  onPick,
  newOffers,
  title = "Add set",
  ownOffers,
  onClose,
  onDone,
}: ComposeSetDialogProps) {
  const { storedAreaId, storedYear, writeStore } = useCollectionFilterStore(collectionId);
  const areaId = storedAreaId;
  const year = storedYear;
  const setAreaId = useCallback(
    (id: string | null) => writeStore({ areaId: id, year: storedYear }),
    [writeStore, storedYear]
  );
  const setYear = useCallback(
    (y: string | null) => writeStore({ areaId: storedAreaId, year: y }),
    [writeStore, storedAreaId]
  );

  const [search, setSearch] = usePersistedSearch(`${collectionId}:offer-copies`);
  // Asked on the server as the Copies list asks it (#2963) — the catalogues a number is searched in
  // (#2529), the one choice every list and picker shares, included. The pool is read up to a bound,
  // and a search run here over that read missed every copy past it.
  const serverSearch = useCopyPickerSearch(search);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();

  const [includeSubAreas] = useSubtreeScope("area");
  const areaIds = useMemo(
    () => resolveAreaFilterIds(areas, areaId, includeSubAreas),
    [areas, areaId, includeSubAreas]
  );

  const [notOnOpenOffer, setNotOnOpenOffer] = useNotOnOpenOffer(collectionId);
  // The stamps' issue format (#2440), the picker's own and not remembered; narrowed on the server.
  const [issueFormatIds, setIssueFormatIds] = useState<string[]>([]);
  const { data, isLoading, isError, refetch } = useComposableCopies(
    collectionId,
    offerId,
    areaIds,
    { areaId, includeSubAreas },
    true,
    newOffers ? platformId : null,
    { notOnOpenOffer, except: ownOffers },
    issueFormatIds,
    serverSearch
  );
  const copies = useMemo(() => data?.items ?? [], [data]);
  const truncated = data?.truncated ?? false;
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);

  const yearFacets = useMemo(() => {
    const counts = new Map<number | null, number>();
    for (const c of copies) counts.set(c.issuedYear, (counts.get(c.issuedYear) ?? 0) + 1);
    return [...counts.entries()]
      .map(([y, count]) => ({ year: y, count }))
      .sort((a, b) => (a.year === null ? 1 : b.year === null ? -1 : a.year - b.year));
  }, [copies]);

  const numberFacets = useMemo(
    () => numberFacetsOfKeys(copies.map((c) => ({ key: c.catalogSortKey }))),
    [copies]
  );

  // One year, No year or a span of them (#2258), or catalogue numbers (#3822), read as the rail and
  // the routes read it. The search
  // is already applied: the server answered it (#2963).
  const visibleCopies = useMemo(
    () => copies.filter((c) => railSelects(year, { year: c.issuedYear, key: c.catalogSortKey })),
    [copies, year]
  );

  // The rows of the ticked copies, kept as they were ticked (#2963): a tick outlives the search that
  // showed it, and the server's next answer no longer carries its row — which *New lot…* and *New
  // lots…* hand over whole (`onPick`).
  const [pickedRows, setPickedRows] = useState<ReadonlyMap<string, ItemListItem>>(new Map());
  function keepRows(rows: readonly ItemListItem[]) {
    if (rows.length === 0) return;
    setPickedRows((prev) => {
      const next = new Map(prev);
      for (const row of rows) next.set(row.id, row);
      return next;
    });
  }

  function toggle(id: string) {
    keepRows(copies.filter((c) => c.id === id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allVisibleIds = visibleCopies.map((c) => c.id);
  const allSelected = allVisibleIds.length > 0 && allVisibleIds.every((id) => selected.has(id));
  function toggleAll(on: boolean) {
    if (on) keepRows(visibleCopies);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of allVisibleIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  const selectedIds = useMemo(() => [...selected], [selected]);

  // A picker submits the whole selection and says how many rows its filters are hiding (#1046).
  // The area rail and the search (#2963) are resolved server-side and the year facet client-side, so
  // what is subtracted is the rows on screen rather than any one of the three.
  const hiddenTicks = countHiddenTicks(selected, new Set(allVisibleIds));
  const hiddenNote = hiddenTicksSuffix(hiddenTicks);

  const { data: collisions = [] } = useOfferCollisions(
    collectionId,
    selectedIds,
    platformId,
    offerId ?? undefined,
    selectedIds.length > 0
  );
  // Making new offers (#2339): the picked copies already in an open offer elsewhere, each with a twin
  // listed nowhere. A twin swapped in may sit outside the rail's area, so its row is kept here to be
  // handed over with the rest.
  const { data: listedEntries = [] } = useListedElsewhere(collectionId, selectedIds, platformId, offerId === null);
  // Only the copies still ticked (#2635): the read keeps its last answer while a new one is asked, so a
  // copy just swapped out or unticked leaves the summary and its row at once rather than a beat later.
  const listedElsewhere = useMemo(
    () => listedEntries.filter((entry) => selected.has(entry.itemId)),
    [listedEntries, selected]
  );
  const listedById = useMemo(() => new Map(listedElsewhere.map((entry) => [entry.itemId, entry])), [listedElsewhere]);
  const [twinRows, setTwinRows] = useState<ReadonlyMap<string, ItemListItem>>(new Map());
  function swapCopies(pairs: { from: string; to: string }[]) {
    const next = new Set(selected);
    const rows = new Map(twinRows);
    for (const { from, to } of pairs) {
      const row = listedElsewhere.find((entry) => entry.itemId === from)?.twinRow;
      if (!row || !next.has(from)) continue;
      next.delete(from);
      next.add(to);
      rows.set(to, row);
    }
    setSelected(next);
    setTwinRows(rows);
  }

  const multi = selectedIds.length > 1;
  // New offers (#2299): an offer each or one for all, starting at the caller's remembered answer.
  const [offerEach, setOfferEach] = useState(newOffers?.perCopy ?? true);
  const busy = isPending || !!newOffers?.isPending;

  // Title language for this add (#297). The collection's languages come from its platforms; when
  // there is only the default one there is nothing to choose and no selector renders. "" means the
  // collection's default language.
  const { titleLanguages } = useTitleLanguages(collectionId);
  const [language, setLanguage] = useState(() => normalizeLanguage(platformTitleLanguage) ?? "");
  // Picking for an offer not made yet (#2291) there is no offer to preview a title against — the next
  // step shows it — so neither the preview nor the language is offered.
  const choosable = !!offerId && titleLanguages.length > 0;
  const languageOverride = choosable ? language || null : undefined;

  // Live preview of the title the selection will get, rendered by the server (only it can resolve
  // translated entity text). Debounced, because it re-runs on every checkbox click.
  const [rawPreview, setPreview] = useState<OfferTitlePreview | null>(null);
  // Bumped after a translation is saved (#299), so the preview re-runs against the new text even
  // though neither the selection nor the language changed.
  const [previewNonce, setPreviewNonce] = useState(0);
  // Dropping the last copy clears the preview a beat before the debounce would.
  const preview = selectedIds.length > 0 ? rawPreview : null;
  const previewKey = `${language}:${selectedIds.join(",")}`;
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (selectedIds.length === 0 || !offerId) {
        setPreview(null);
        return;
      }
      const { previewOfferTitleAction } = await import("@/app/actions/offers");
      const result = await previewOfferTitleAction(collectionId, offerId, selectedIds, languageOverride);
      if (!cancelled) setPreview(result);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `previewKey` stands in for the selection + language; `selectedIds` is a fresh array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerId, previewKey, languageOverride, previewNonce]);

  // The token whose translation the popover is editing (#300), with where its run sits on screen.
  const [fixing, setFixing] = useState<{ field: string; anchor: AnchorRect } | null>(null);
  // Filling a gap changes entity data, not the offer — so the only thing to do afterwards is
  // re-render the title it feeds. The gap leaves the list because the new preview no longer reports
  // it, which is also what keeps the panel honest if a save is rejected.
  const refreshPreview = useCallback(() => setPreviewNonce((n) => n + 1), []);
  const previewLanguage = preview?.language ?? null;
  const fixingGaps = useMemo(
    () => (fixing ? (preview?.gaps ?? []).filter((g) => g.field === fixing.field) : []),
    [fixing, preview]
  );
  // A token whose gaps were all just filled has nothing left to edit, so the popover closes itself
  // as soon as the refreshed preview stops reporting them.
  const openFix = fixing && fixingGaps.length > 0 ? fixing : null;

  function submit(perCopy: boolean) {
    if (selectedIds.length === 0) {
      setError("Pick at least one copy.");
      return;
    }
    setError(undefined);
    if (onPick || !offerId) {
      // The rows on screen, then those of ticks the filters now hide (#2963) and of twins swapped in.
      const rows = new Map(copies.map((c) => [c.id, c]));
      for (const [id, row] of [...pickedRows, ...twinRows]) if (!rows.has(id)) rows.set(id, row);
      onPick?.(
        [...rows.values()].filter((c) => selected.has(c.id)),
        multi ? perCopy : false
      );
      return;
    }
    startTransition(async () => {
      const { addOfferSetAction } = await import("@/app/actions/offers");
      const result = await addOfferSetAction(collectionId, offerId, selectedIds, {
        perCopy: multi ? perCopy : false,
        ...(languageOverride !== undefined ? { language: languageOverride } : {}),
      });
      if (result.status === "success") onDone();
      else setError(result.message);
    });
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    // The translation popovers (#300, #1733) are Escape layers of their own, opened above this one,
    // so Escape closes them first without this dialog stepping aside.
    <DialogShell
      title={title}
      onClose={onClose}
      maxWidth="min(96vw, 100rem)"
      height={PICKER_DIALOG_HEIGHT}
    >
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <ListFilterSidebar
          variant="dialog"
          areas={areas}
          filterAreaId={areaId}
          onNavigateArea={setAreaId}
          yearFacets={yearFacets}
          yearsLoading={isLoading}
          numberFacets={numberFacets}
          numbersLoading={isLoading}
          selectedYear={year}
          onSelectYear={setYear}
          quickAddCollectionId={collectionId}
          goalMarksCollectionId={collectionId}
        />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0, borderLeft: "1px solid var(--color-border)" }}>
          <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)", whiteSpace: "nowrap", flexShrink: 0, cursor: "pointer" }}>
              <input type="checkbox" checked={allSelected} onChange={(e) => toggleAll(e.target.checked)} disabled={visibleCopies.length === 0} />
              All
            </label>
            <TextInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by stamp, issue, catalog number, or location ref…"
              style={{ ...SEARCH_STYLE, flex: 1 }}
              aria-label="Filter copies"
            />
            {/* The catalogues a number is searched in (#2529) — the lists' shared choice. */}
            <CatalogScopeControl />
            <NotOnOpenOfferToggle
              checked={notOnOpenOffer}
              onChange={setNotOnOpenOffer}
              ownOffers={ownOffersNote(ownOffers)}
            />
            <IssueFormatFilter
              collectionId={collectionId}
              selected={issueFormatIds}
              onChange={setIssueFormatIds}
            />
          </div>

          {/* The read is bounded (#2963): say so rather than look like the whole pool. */}
          {!isLoading && truncated && (
            <p style={TRUNCATED_STYLE} role="status">
              Showing the first {copies.length.toLocaleString("en")} copies. Search or pick an area to find
              the rest.
            </p>
          )}
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            {isLoading ? (
              <p style={HINT_STYLE}>Loading copies…</p>
            ) : isError && visibleCopies.length === 0 ? (
              <LoadFailed onRetry={() => void refetch()} style={{ ...HINT_STYLE, color: "var(--color-error)" }}>
                The copies could not be loaded.
              </LoadFailed>
            ) : visibleCopies.length === 0 ? (
              <p style={HINT_STYLE}>
                {copies.length === 0 && issueFormatIds.length === 0 && !serverSearch.search
                  ? notOnOpenOffer
                    ? "No copies available on no open offer. Untick “Not on any open offer” to see the copies listed elsewhere too."
                    : newOffers
                    ? `No copies available. Copies must be For sale and delivered (in hand), unsold, and on no open ${newOffers.platformName} offer.`
                      : `No copies available to add. Copies must be For sale and delivered (in hand), unsold${offerId ? ", and not already in this offer" : ""}.`
                  : "No copies match your filter."}
              </p>
            ) : (
              visibleCopies.map((item, i) => {
                const checked = selected.has(item.id);
                const primaryVendorId = item.areaId ? (primaryVendorByArea.get(item.areaId) ?? null) : null;
                const vendorMap = vendorMapFor(item.areaId, item.issueId);
                // A ticked copy already in an open offer (#2635): its twin and Swap beside the chip
                // that names the offer.
                const listed = checked ? listedById.get(item.id) : undefined;
                return (
                  <div
                    key={item.id}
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
                        onChange={() => toggle(item.id)}
                        aria-label="Select this copy"
                        style={{ cursor: "pointer" }}
                      />
                    </CheckCell>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <InventoryItemRow
                        collectionId={collectionId}
                        item={item}
                        areas={areas}
                        locations={locations}
                        baseCurrency={baseCurrency}
                        primaryVendorId={primaryVendorId}
                        vendorMap={vendorMap}
                        isLast={i === visibleCopies.length - 1}
                        readOnly
                        showCostBasis
                        ownOffers={ownOffers}
                        trailingChips={
                          listed ? <ListedElsewhereTwinChip copy={listed} onSwap={swapCopies} disabled={busy} /> : undefined
                        }
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {listedElsewhere.length > 0 && (
        <div style={{ padding: "0.5rem 1rem", borderTop: "1px solid var(--color-border)" }}>
          <ListedElsewherePickSummary copies={listedElsewhere} onSwap={swapCopies} disabled={busy} />
        </div>
      )}

      {collisions.length > 0 && (
        <div style={{ padding: "0.5rem 1rem", borderTop: "1px solid var(--color-warning-border, var(--color-border))", background: "var(--color-warning-soft)", color: "var(--color-warning)", fontSize: "0.8125rem" }}>
          <Icon name="warning" size="sm" /> This platform already has an active offer sharing a copy — {collisions.map((c) => c.offerLabel).join(", ")}. You can still add it, but keep at most one active listing per copy on a platform.
        </div>
      )}

      {/* Title preview for the current selection (#297/#298) — absent when the platform has no
          title template, since then the sets keep their derived copy labels (#209). */}
      {(preview || choosable) && (
        <div
          style={{
            padding: "0.625rem 1rem",
            borderTop: "1px solid var(--color-border)",
            display: "flex",
            alignItems: "flex-start",
            gap: "1rem",
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.03em", color: "var(--color-text-muted)" }}>
              Title preview
            </span>
            <div style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)", wordBreak: "break-word", marginTop: "0.25rem" }}>
              {preview ? (
                <TitlePreviewText
                  segments={preview.segments}
                  onFixField={
                    previewLanguage
                      ? (field, anchor) => setFixing({ field, anchor })
                      : undefined
                  }
                />
              ) : (
                <span style={{ color: "var(--color-text-muted)", fontWeight: 400, fontSize: "0.8125rem" }}>
                  {selectedIds.length === 0
                    ? "Pick a copy to see the title it will be given."
                    : "This platform has no title template — sets keep their copy label."}
                </span>
              )}
            </div>
            {preview && (
              <TitleFallbackNote
                tokens={preview.fallbackTokens}
                fix={{
                  collectionId,
                  language: previewLanguage,
                  gaps: preview.gaps,
                  onSaved: refreshPreview,
                }}
              />
            )}
            {/* Fill the gaps right here (#299) — each saves on its own, so they survive Cancel. */}
            {preview && (
              <div style={{ marginTop: "0.5rem" }}>
                <TranslationGapsPanel
                  collectionId={collectionId}
                  language={previewLanguage}
                  gaps={preview.gaps}
                  onSaved={refreshPreview}
                  note="Saved straight away — they stay even if you cancel this dialog."
                />
              </div>
            )}
            {preview && multi && (
              <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.375rem 0 0" }}>
                Adding as separate sets titles each one from its own copy.
              </p>
            )}
          </div>
          {choosable && (
            <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", fontSize: "0.75rem", color: "var(--color-text-secondary)", whiteSpace: "nowrap" }}>
              Language
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                style={{
                  padding: "0.25rem 0.4rem",
                  border: "1px solid var(--color-border-strong)",
                  borderRadius: "0.375rem",
                  fontSize: "0.75rem",
                  color: "var(--color-text-primary)",
                  background: "var(--color-bg-elevated)",
                }}
              >
                <option value="">— default language —</option>
                {titleLanguages.map((code) => (
                  <option key={code} value={code}>
                    {languageLabel(code)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {openFix && previewLanguage && (
        <TranslationGapPopover
          collectionId={collectionId}
          language={previewLanguage}
          gaps={fixingGaps}
          anchor={openFix.anchor}
          onSaved={refreshPreview}
          onClose={() => setFixing(null)}
        />
      )}

      <DialogFooter error={error ?? newOffers?.error}>
        <DialogSecondaryButton onClick={onClose} disabled={busy}>
          Cancel
        </DialogSecondaryButton>
        {newOffers ? (
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            {/* Several copies: asked each time, the last answer already chosen (#2299). */}
            {multi && (
              <div role="radiogroup" aria-label="Offers" style={{ display: "flex", gap: "0.875rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", cursor: "pointer" }}>
                  <input type="radio" name="new-offers-packing" checked={offerEach} disabled={busy} onChange={() => setOfferEach(true)} />
                  An offer each
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", cursor: "pointer" }}>
                  <input type="radio" name="new-offers-packing" checked={!offerEach} disabled={busy} onChange={() => setOfferEach(false)} />
                  One offer for all
                </label>
              </div>
            )}
            <DialogPrimaryButton type="button" onClick={() => submit(offerEach)} disabled={busy || selectedIds.length === 0}>
              {busy
                ? "Making…"
                : `${multi && offerEach ? `Make ${selectedIds.length} offers` : "Make one offer"}${hiddenNote}`}
            </DialogPrimaryButton>
          </div>
        ) : (
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {/* Single copy → one plain Add. Several → two ways to add them: as a quantity of
                separate single-copy sets, or as one set sold together (a series). */}
            {multi ? (
              <>
                <DialogSecondaryButton onClick={() => submit(false)} disabled={isPending}>
                  {isPending ? "Adding…" : `Add as one set${hiddenNote}`}
                </DialogSecondaryButton>
                <DialogPrimaryButton type="button" onClick={() => submit(true)} disabled={isPending}>
                  {isPending ? "Adding…" : `Add as ${selectedIds.length} sets${hiddenNote}`}
                </DialogPrimaryButton>
              </>
            ) : (
              <DialogPrimaryButton type="button" onClick={() => submit(false)} disabled={isPending || selectedIds.length === 0}>
                {isPending ? "Adding…" : `Add copy${hiddenNote}`}
              </DialogPrimaryButton>
            )}
          </div>
        )}
      </DialogFooter>
    </DialogShell>,
    document.body
  );
}
