"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DialogBody,
  DialogDestructiveButton,
  DialogFooter,
  DialogShell,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  LabelWithError,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import type { CollectionAreaData } from "@/lib/areas";
import type {
  CopyDispositionFilter,
  LotStateFilter,
} from "@/lib/intake/intake-copies";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import { formatItemNo } from "@/lib/item-number";
import type { LocationData } from "@/lib/locations";
import {
  LocationTreeSelect,
  buildLocationTree,
} from "@/app/location-tree-select";
import { resolveLocationRefChoice } from "@/lib/location-ref";
import { scanBatchName, scanTileNumber } from "@/lib/scan-batch-label";
import {
  SORT_MODE_ORDERS,
  afterSortStore,
  currentSortId,
  describeTilePlace,
  orderSortQueue,
  parseStoredSortMode,
  pendingSortIds,
  placeCurrent,
  reconcileSortSession,
  revisitSkipped,
  skipCurrent,
  sortCardKey,
  stepBack,
  summarizeSortLog,
  takeSortId,
  tilePlace,
  unpileSortId,
  type SortCard,
  type SortLogEntry,
  type SortCatalogueKey,
  type SortModeOrder,
  type SortSession,
  type StoredSortMode,
} from "@/lib/sort-mode";
import {
  LocationRefField,
  useLocationRefUsage,
} from "@/app/c/[collectionSlug]/shared/location-ref-field";
import { locationRefUsageQueryOptions } from "@/app/c/[collectionSlug]/shared/location-ref-usage-query";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import {
  readLastLocation,
  writeLastLocation,
} from "@/app/c/[collectionSlug]/shared/add-copy-defaults";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { CHIP } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { InventoryItemRow } from "@/app/c/[collectionSlug]/inventory/inventory-item-row";
import {
  photoFullUrl,
  photoThumbUrl,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { useLotSelectionRefs } from "./use-lot-copies-query";
import { SortSummaryPanel, sortModeNamespace } from "./sort-summary";
import { SortModeStartDialog } from "./sort-mode-start-dialog";

interface SortQueueResponse {
  items: ItemListItem[];
  cards: SortCard[];
  catalogue: Record<string, SortCatalogueKey>;
}

/** Every Sort mode queue of a collection — what a write on the screen behind invalidates, so an edit
 *  made from Sort mode (#3370) shows on the copy on screen. */
export function sortQueueKeyPrefix(collectionId: string) {
  return ["sort-queue", collectionId] as const;
}

function sortQueueKey(
  collectionId: string,
  purchaseId: string,
  disposition: CopyDispositionFilter | null,
  lotState: LotStateFilter | undefined,
) {
  return [
    ...sortQueueKeyPrefix(collectionId),
    purchaseId,
    disposition ?? "",
    lotState ?? "",
  ] as const;
}

/** The two ways Sort mode discards a copy (#3385, the owner, 2026-12-18). */
export type SortDiscard = "damaged" | "remove";

/** Labels for the filters the round walks, as the toolbar names them. */
const DISPOSITION_LABEL: Record<CopyDispositionFilter, string> = {
  "in-collection": "In collection",
  "for-sale": "For sale",
  "for-trade": "For trade",
};

/**
 * **Sort mode** (#3024): the order's to-sort copies, put away **one at a time**.
 *
 * The filing pass on the sort screen was a hunt: the rows come in the order the copies were
 * identified, not where the stamps lie on the scanned cards, a stamp had to be opened to be told
 * apart from its neighbour, and the ticks had to match exactly what went onto the strip. Here one
 * copy is on screen at a time — large, with the card it lies on and its place on that card — and the
 * copies put onto the strip gather in a **pile** that Store files in one act.
 *
 * The owner's decisions (2026-12-11): the target is chosen once and moves to the next ref after each
 * Store; the disposition is left as it is; a skipped copy comes back at the end of the round; the
 * order is the cards' or the identification's, remembered per order; the pile is kept in this
 * browser until it is stored, and nothing is written before that.
 *
 * The copy on screen can be corrected without leaving (#3370, the owner, 2026-12-17): *Edit copy*
 * (key E) and *Edit stamp* open the purchase screen's own dialogs over this one, and the queue is
 * read again once they save (`sortQueueKeyPrefix`).
 *
 * A copy found damaged on the way to its strip is **discarded** from here (#3385, the owner,
 * 2026-12-18), with one question and two answers: *Mark damaged* writes the delivery status
 * *Damaged* — the delivery axis's own "found broken while sorting" (ADR-0009 §5) — and keeps the
 * copy on its lot with its cost (*Edit copy* sets it back); *Remove from lot* is the purchase
 * screen's own removal, which deletes the copy. Either way it leaves the round.
 *
 * Every opening starts with **where do you start sorting?** (#3387, the owner, 2026-12-18): the
 * location and the ref — the next strip by default — chosen on purpose rather than inherited, so
 * the first pile does not land on the previous strip.
 */
export function SortModeDialog({
  collectionId,
  purchaseId,
  disposition,
  lotState,
  areas,
  locations,
  baseCurrency,
  isPending,
  error,
  onStore,
  onEditCopy,
  onEditStamp,
  onDiscard,
  onClose,
}: {
  collectionId: string;
  purchaseId: string;
  /** The screen's *Kept for* filter: the round walks only these copies. */
  disposition: CopyDispositionFilter | null;
  /** The screen's *Lot state* filter (#1394). */
  lotState: LotStateFilter | undefined;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  isPending: boolean;
  error?: string;
  /** File the pile: location, ref and delivered, the disposition left alone. `onStored` runs only
   *  once the write has landed. */
  onStore: (
    itemIds: string[],
    target: { locationId: string; locationRef: string },
    onStored: () => void,
  ) => void;
  /** Open the purchase screen's *Edit copy* dialog for this copy, over Sort mode (#3370). */
  onEditCopy: (item: ItemListItem) => void;
  /** Open the purchase screen's *Edit stamp* dialog for the copy's stamp (#3370). */
  onEditStamp: (item: ItemListItem) => void;
  /** Discard the copy (#3385): `damaged` writes its delivery status *Damaged* and keeps it,
   *  `remove` is the purchase screen's *Remove from lot*, which deletes it. `onDiscarded` runs only
   *  once the write has landed. */
  onDiscard: (
    item: ItemListItem,
    how: SortDiscard,
    onDiscarded: () => void,
  ) => void;
  onClose: () => void;
}) {
  const params = useParams<{ collectionSlug: string }>();
  const queryClient = useQueryClient();
  const queueKey = sortQueueKey(
    collectionId,
    purchaseId,
    disposition,
    lotState,
  );
  const queue = useQuery<SortQueueResponse>({
    queryKey: queueKey,
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (disposition) sp.set("disposition", disposition);
      if (lotState) sp.set("lotState", lotState);
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/${purchaseId}/sort-queue?${sp.toString()}`,
      );
      if (!res.ok) throw new Error("Failed to read the copies to sort");
      return res.json();
    },
    // Always read afresh: the copies to sort change with every filing on the screen behind.
    staleTime: 0,
  });

  // ── The session, kept in this browser per order ─────────────────────────────────────────────
  const [raw, setRaw] = usePersistedCollectionValue(
    sortModeNamespace(purchaseId),
    collectionId,
  );
  const stored = useMemo(() => parseStoredSortMode(raw), [raw]);
  const { order, session, log } = stored;
  const summary = useMemo(() => summarizeSortLog(log), [log]);
  const save = useCallback(
    (next: Partial<StoredSortMode>) =>
      setRaw(JSON.stringify({ ...stored, ...next })),
    [stored, setRaw],
  );
  const setSession = useCallback(
    (next: SortSession) => save({ session: next }),
    [save],
  );
  const setOrder = useCallback(
    (next: SortModeOrder) => save({ order: next }),
    [save],
  );

  const itemsById = useMemo(
    () => new Map((queue.data?.items ?? []).map((i) => [i.id, i])),
    [queue.data],
  );
  const ordered = useMemo(
    () =>
      orderSortQueue(
        queue.data?.items ?? [],
        order,
        purchaseId,
        queue.data?.catalogue,
      ),
    [queue.data, order, purchaseId],
  );
  /** Copies a Store has filed, or a Discard has marked damaged (#3385), kept out of the round until
   *  the queue is read again — or they would come back on screen, as still to sort, for the moment
   *  between the write and the re-read. */
  const [justStored, setJustStored] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const queueIds = useMemo(
    () => ordered.map((i) => i.id).filter((id) => !justStored.has(id)),
    [ordered, justStored],
  );

  // An id the queue no longer holds — stored, or edited out of the filter on the screen behind —
  // leaves the session as soon as the queue is read.
  useEffect(() => {
    if (!queue.data) return;
    const next = reconcileSortSession(queueIds, session);
    if (next !== session) setSession(next);
  }, [queue.data, queueIds, session, setSession]);

  const currentId = currentSortId(queueIds, session);
  const current = currentId ? (itemsById.get(currentId) ?? null) : null;
  const pending = pendingSortIds(queueIds, session);
  const pile = session.pile
    .map((id) => itemsById.get(id))
    .filter((i): i is ItemListItem => !!i);

  const place = useCallback(
    () => setSession(placeCurrent(queueIds, session)),
    [queueIds, session, setSession],
  );
  const skip = useCallback(
    () => setSession(skipCurrent(queueIds, session)),
    [queueIds, session, setSession],
  );
  const back = useCallback(
    () => setSession(stepBack(session)),
    [session, setSession],
  );
  const take = (id: string) => setSession(takeSortId(queueIds, session, id));

  // ── The target: the Store dialog's own two fields ────────────────────────────────────────────
  // Storing's own remembered location (#3408), shared with *Store copies* and with nothing that
  // identifies: putting copies away must not change where the next identification files them.
  const [locationId, setLocationId] = useState(() =>
    readLastLocation("store", collectionId, locations),
  );
  const [typedRef, setTypedRef] = useState<string | null>(null);
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);
  const usage = useLocationRefUsage(collectionId, locationId);
  const filingRefs = useLotSelectionRefs(
    collectionId,
    { itemIds: session.pile },
    locationId,
  );
  const { trimmed: trimmedRef } = resolveLocationRefChoice(
    typedRef,
    usage.data,
  );

  // Not while the location's refs are still being read: the ref the box offers comes from them, and a
  // Store pressed before they land would file the pile under no ref at all.
  const canStore =
    pile.length > 0 && !!locationId && !usage.isLoading && !isPending;
  function store() {
    if (!canStore) return;
    const ids = pile.map((i) => i.id);
    // The session's log (#3026): what went where, for the summary and the count after sorting.
    const entry: SortLogEntry = {
      at: new Date().toISOString(),
      locationId,
      ref: trimmedRef,
      copies: pile.map((i) => ({
        id: i.id,
        photoId:
          (i.photos.find((p) => p.role === "front") ?? i.photos[0])?.id ?? null,
      })),
    };
    writeLastLocation("store", collectionId, locationId);
    const usageKey = locationRefUsageQueryOptions(
      collectionId,
      locationId,
    ).queryKey;
    onStore(ids, { locationId, locationRef: trimmedRef }, () => {
      setJustStored((prev) => new Set([...prev, ...ids]));
      save({ session: afterSortStore(session, ids), log: [...log, entry] });
      void queryClient.invalidateQueries({ queryKey: queueKey });
      // Once the location's refs are read again, the box takes the next ref — a new strip (the
      // owner, 2026-12-11), still editable.
      void queryClient.invalidateQueries({ queryKey: usageKey }).then(() => {
        const fresh = queryClient.getQueryData<{ suggestion: string | null }>(
          usageKey,
        );
        setTypedRef(fresh?.suggestion ?? null);
      });
    });
  }

  // ── The start question (#3387): asked once per opening, before the first copy is placed ───────
  const [started, setStarted] = useState(false);

  // ── Discard (#3385): one question — mark damaged and keep, or remove from the lot ────────────
  const [discarding, setDiscarding] = useState<ItemListItem | null>(null);
  function confirmDiscard(how: SortDiscard) {
    if (!discarding || isPending) return;
    const id = discarding.id;
    onDiscard(discarding, how, () => {
      setJustStored((prev) => new Set([...prev, id]));
      setDiscarding(null);
      void queryClient.invalidateQueries({ queryKey: queueKey });
    });
  }

  // ── The session summary (#3026): on demand, and on its own once the round is through ──────────
  const [view, setView] = useState<"auto" | "sort" | "summary">("auto");
  const [withThumbnails, setWithThumbnails] = useState(false);
  const roundDone =
    !!queue.data &&
    !currentId &&
    session.pile.length === 0 &&
    session.skipped.length === 0;
  const showSummary =
    view === "summary" || (view === "auto" && roundDone && summary.count > 0);
  // Finish session empties the log and closes Sort mode (#3389): the counting is done.
  const finishSession = () => {
    save({ log: [] });
    setView("sort");
    onClose();
  };

  // ── Keys: Enter places, S skips, Backspace goes back, E edits the copy, D discards it ─────────────────────────
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (showSummary) return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      // A dialog opened over Sort mode (Edit copy, Edit stamp…) keeps every key: Enter on its Save
      // must not also place the copy.
      if (!sortModeOnTop()) return;
      const t = e.target as HTMLElement | null;
      // Typing a ref, or choosing a location, keeps every key it is given.
      if (
        t &&
        (t.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
      )
        return;
      if (t?.closest('[role="listbox"], [role="menu"], [role="tree"]')) return;
      if (e.key === "Enter") {
        e.preventDefault();
        place();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        skip();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        back();
      } else if ((e.key === "e" || e.key === "E") && current) {
        e.preventDefault();
        onEditCopy(current);
      } else if ((e.key === "d" || e.key === "D") && current) {
        e.preventDefault();
        setDiscarding(current);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [place, skip, back, showSummary, current, onEditCopy]);

  const total = queueIds.length;
  const position = Math.min(
    total,
    session.pile.length + session.skipped.length + (current ? 1 : 0),
  );

  return (
    <>
    <DialogShell
      title="Sort mode"
      onClose={onClose}
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      <span hidden data-sort-mode="" />
      {/* What the round walks, its order, and how far it has got. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
          padding: "0.75rem 1.5rem",
          borderBottom: "1px solid var(--color-border)",
          flexShrink: 0,
          fontSize: "0.8125rem",
        }}
      >
        <span
          style={{
            ...CHIP,
            color: "var(--color-warning)",
            borderColor: "var(--color-warning-border)",
          }}
        >
          to sort
        </span>
        {disposition && (
          <span style={CHIP}>{DISPOSITION_LABEL[disposition]}</span>
        )}
        {lotState && (
          <span style={CHIP}>
            {lotState === "open" ? "Open lots" : "Closed lots"}
          </span>
        )}
        <span
          style={{ color: "var(--color-text-muted)", marginLeft: "0.5rem" }}
        >
          Order
        </span>
        <div
          role="group"
          aria-label="Order"
          style={{ display: "inline-flex", gap: "0.25rem" }}
        >
          {SORT_MODE_ORDERS.map((o) => {
            const on = order === o.key;
            return (
              <Tooltip key={o.key} content={o.hint}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setOrder(o.key)}
                  style={{
                    ...CHIP,
                    cursor: "pointer",
                    fontWeight: on ? 600 : 500,
                    color: on
                      ? "var(--color-accent)"
                      : "var(--color-text-secondary)",
                    borderColor: on
                      ? "var(--color-accent)"
                      : "var(--color-border)",
                    background: on
                      ? "var(--color-accent-soft)"
                      : "var(--color-bg-page)",
                  }}
                >
                  {on && <Icon name="check" size="xs" />} {o.label}
                </button>
              </Tooltip>
            );
          })}
        </div>
        <div
          style={{
            flex: 1,
            minWidth: "8rem",
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
          }}
        >
          <div
            aria-hidden
            style={{
              flex: 1,
              height: "0.375rem",
              borderRadius: "999px",
              background: "var(--color-bg-page)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: total
                  ? `${(100 * (session.pile.length + session.skipped.length)) / total}%`
                  : 0,
                height: "100%",
                background: "var(--color-accent)",
              }}
            />
          </div>
          <span
            style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}
          >
            <strong style={{ color: "var(--color-text-primary)" }}>
              {position}
            </strong>{" "}
            of {total} · {session.pile.length} in pile ·{" "}
            {session.skipped.length} skipped
          </span>
        </div>
        {summary.count > 0 && (
          <DialogSecondaryButton
            aria-pressed={showSummary}
            onClick={() => setView(showSummary ? "sort" : "summary")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.375rem",
            }}
          >
            <Icon name="list" size="sm" /> Summary · {summary.count} stored
          </DialogSecondaryButton>
        )}
      </div>

      {showSummary ? (
        <SortSummaryPanel
          collectionId={collectionId}
          summary={summary}
          locations={locations}
        />
      ) : queue.isLoading ? (
        <p style={{ padding: "1.5rem", color: "var(--color-text-muted)" }}>
          Reading the copies to sort…
        </p>
      ) : queue.isError ? (
        <p style={{ padding: "1.5rem", color: "var(--color-error)" }}>
          The copies to sort could not be read.
        </p>
      ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) 20rem 22rem",
          }}
        >
          {/* The copy itself, large. */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              padding: "1rem 1.5rem",
              minHeight: 0,
            }}
          >
            {current ? (
              <>
                <CopyPicture
                  key={current.id}
                  collectionId={collectionId}
                  item={current}
                />
                <SortCopyLine
                  collectionId={collectionId}
                  item={current}
                  areas={areas}
                  locations={locations}
                  baseCurrency={baseCurrency}
                  onEditCopy={() => onEditCopy(current)}
                  onEditStamp={() => onEditStamp(current)}
                  onDiscard={() => setDiscarding(current)}
                />
              </>
            ) : (
              <RoundEnd
                skipped={session.skipped.length}
                pile={pile.length}
                total={total}
                onRevisit={() => setSession(revisitSkipped(session))}
              />
            )}
          </div>

          {/* Where it lies. */}
          <div
            style={{
              borderLeft: "1px solid var(--color-border)",
              padding: "1rem 1.25rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              minHeight: 0,
              overflowY: "auto",
            }}
          >
            {current && (
              <FindItOn
                item={current}
                cards={queue.data?.cards ?? []}
                collectionId={collectionId}
                itemsById={itemsById}
                roundIds={queueIds}
                session={session}
                currentId={currentId}
                onTake={take}
              />
            )}
          </div>

          {/* What it goes onto, and the pile. */}
          <div
            style={{
              borderLeft: "1px solid var(--color-border)",
              padding: "1rem 1.25rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              minHeight: 0,
            }}
          >
            <div
              style={{
                fontSize: "0.75rem",
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--color-text-secondary)",
              }}
            >
              Putting on
            </div>
            <div>
              <LabelWithError htmlFor="sort-mode-location">
                Location
              </LabelWithError>
              {locations.length === 0 ? (
                <p
                  style={{
                    margin: "0.25rem 0 0",
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  No locations defined yet. Add some on the Locations screen
                  first.
                </p>
              ) : (
                <LocationTreeSelect
                  locations={locations}
                  locationTree={locationTree}
                  name="locationId"
                  selectedId={locationId}
                  onSelectedIdChange={(id) => {
                    setLocationId(id);
                    setTypedRef(null);
                  }}
                  onlyAssignableSelectable
                  disabled={isPending}
                  noneOptionLabel="— Choose a location"
                />
              )}
            </div>
            <LocationRefField
              id="sort-mode-ref"
              locationId={locationId}
              typedRef={typedRef}
              onTypedRefChange={setTypedRef}
              disabled={isPending}
              count={pile.length}
              filingRefs={filingRefs.data}
              usage={usage}
              printCardsHref={(printFrom) =>
                `/c/${params.collectionSlug}/locations/ref-cards?locationId=${locationId}${
                  printFrom ? `&start=${encodeURIComponent(printFrom)}` : ""
                }`
              }
            />
            <div
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "var(--color-text-secondary)",
              }}
            >
              Pile — {pile.length} cop{pile.length === 1 ? "y" : "ies"}
            </div>
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "0.375rem",
              }}
            >
              {pile.length === 0 && (
                <p
                  style={{
                    margin: 0,
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  Put the copy onto the strip, then press <em>Placed — next</em>
                  . The copies placed gather here until you store them.
                </p>
              )}
              {pile.map((item) => (
                <PileRow
                  key={item.id}
                  collectionId={collectionId}
                  item={item}
                  onTake={() => take(item.id)}
                  onRemove={() => setSession(unpileSortId(session, item.id))}
                />
              ))}
            </div>
            {error && (
              <p
                style={{
                  margin: 0,
                  fontSize: "0.75rem",
                  color: "var(--color-error)",
                }}
              >
                {error}
              </p>
            )}
            <Tooltip
              style={{ display: "flex" }}
              content={
                !locationId
                  ? "Choose the location first"
                  : pile.length === 0
                    ? "Nothing is in the pile yet"
                    : "Writes the location, the ref and delivered; dispositions stay as they are"
              }
            >
              <DialogPrimaryButton
                type="button"
                disabled={!canStore}
                onClick={store}
                style={{
                  width: "100%",
                  justifyContent: "center",
                  padding: "0.625rem 1rem",
                }}
              >
                {isPending
                  ? "Storing…"
                  : storeLabel(pile.length, locationId ? trimmedRef : "")}
              </DialogPrimaryButton>
            </Tooltip>
          </div>
        </div>
      )}

      {/* The summary's own acts (#3026). */}
      {showSummary && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.875rem 1.5rem",
            borderTop: "1px solid var(--color-border)",
            flexShrink: 0,
          }}
        >
          <DialogSecondaryButton onClick={() => setView("sort")}>
            Back to sorting
          </DialogSecondaryButton>
          <span style={{ flex: 1 }} />
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.375rem",
              fontSize: "0.8125rem",
            }}
          >
            <input
              type="checkbox"
              checked={withThumbnails}
              onChange={(e) => setWithThumbnails(e.target.checked)}
            />
            With thumbnails
          </label>
          <DialogSecondaryButton
            onClick={() =>
              window.open(
                `/c/${params.collectionSlug}/purchases/${purchaseId}/sort-summary${withThumbnails ? "?thumbnails=1" : ""}`,
                "_blank",
                "noopener",
              )
            }
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.375rem",
            }}
          >
            <Icon name="print" size="sm" /> Print
          </DialogSecondaryButton>
          <Tooltip content="Empties this list and closes Sort mode; nothing in the collection changes. The next Store starts a new session.">
            <DialogPrimaryButton
              type="button"
              disabled={summary.count === 0}
              onClick={finishSession}
            >
              Finish session
            </DialogPrimaryButton>
          </Tooltip>
        </div>
      )}

      {/* Back · Skip · Placed — next. */}
      {!showSummary && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.875rem 1.5rem",
            borderTop: "1px solid var(--color-border)",
            flexShrink: 0,
          }}
        >
          <DialogSecondaryButton
            disabled={session.history.length === 0}
            onClick={back}
          >
            <Icon name="previous" size="sm" /> Back <KeyHint>⌫</KeyHint>
          </DialogSecondaryButton>
          <DialogSecondaryButton disabled={!current} onClick={skip}>
            Skip <KeyHint>S</KeyHint>
          </DialogSecondaryButton>
          <span style={{ flex: 1 }} />
          {current && (
            <span
              style={{
                fontSize: "0.8125rem",
                color: "var(--color-text-muted)",
              }}
            >
              Put it on the strip, then
            </span>
          )}
          <DialogPrimaryButton
            type="button"
            data-autofocus
            disabled={!current}
            onClick={place}
          >
            Placed — next <KeyHint>Enter</KeyHint>
          </DialogPrimaryButton>
          <span
            style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}
          >
            {pending.length} to go
          </span>
        </div>
      )}
    </DialogShell>
    {/* After Sort mode in the page, so they stack over it and Sort mode's keys stand down. */}
    {!started && !showSummary && !!queue.data && (!!currentId || pile.length > 0) && (
      <SortModeStartDialog
        collectionId={collectionId}
        locations={locations}
        initialLocationId={locationId}
        onClose={onClose}
        onStart={(target) => {
          setLocationId(target.locationId);
          setTypedRef(target.ref);
          setStarted(true);
        }}
      />
    )}
    {discarding && (
      <DiscardCopyDialog
        item={discarding}
        isPending={isPending}
        error={error}
        onDiscard={confirmDiscard}
        onClose={() => {
          if (!isPending) setDiscarding(null);
        }}
      />
    )}
    </>
  );
}

/** *Discard* (#3385): what to do with a copy found damaged — the owner's two answers, 2026-12-18.
 *  *Mark damaged* is the default (it loses nothing), *Remove from lot* deletes the copy. */
function DiscardCopyDialog({
  item,
  isPending,
  error,
  onDiscard,
  onClose,
}: {
  item: ItemListItem;
  isPending: boolean;
  error?: string;
  onDiscard: (how: SortDiscard) => void;
  onClose: () => void;
}) {
  const no = formatItemNo(item.itemNo);
  return (
    <DialogShell title={`Discard ${no}?`} onClose={onClose} maxWidth="34rem">
      <DialogBody>
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
          {item.stampName ?? "This copy"}
        </p>
        <ul
          style={{
            margin: 0,
            paddingLeft: "1.25rem",
            fontSize: "0.875rem",
            lineHeight: 1.6,
            color: "var(--color-text-primary)",
          }}
        >
          <li>
            <strong>Mark damaged</strong> — the copy is kept on its lot with its cost, marked
            Damaged (delivery status). Edit copy can set it back.
          </li>
          <li>
            <strong>Remove from lot</strong> — the copy is deleted, as the purchase screen&apos;s
            Remove from lot does. This cannot be undone.
          </li>
        </ul>
        <p style={{ margin: "0.75rem 0 0", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          Either way it leaves this round and the next copy comes up.
        </p>
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton disabled={isPending} onClick={onClose}>
          Cancel
        </DialogSecondaryButton>
        <DialogDestructiveButton disabled={isPending} onClick={() => onDiscard("remove")}>
          Remove from lot
        </DialogDestructiveButton>
        <DialogPrimaryButton
          type="button"
          data-autofocus
          disabled={isPending}
          onClick={() => onDiscard("damaged")}
        >
          {isPending ? "Saving…" : "Mark damaged"}
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

/** *Store 4 as S2-8-5* — the count and the ref the pile goes under, as the Store dialog names it. */
function storeLabel(count: number, ref: string): string {
  const what = count > 0 ? `Store ${count}` : "Store";
  return ref ? `${what} as ${ref}` : what;
}

/** Whether Sort mode is the topmost dialog. Dialogs stack in document order (`DialogShell`, one
 *  z-index), so the last one in the page is the one the collector is looking at. */
function sortModeOnTop(): boolean {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  const top = dialogs[dialogs.length - 1];
  return !!top?.querySelector("[data-sort-mode]");
}

function KeyHint({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden
      style={{
        marginLeft: "0.25rem",
        fontSize: "0.625rem",
        border: "1px solid currentColor",
        borderRadius: "0.1875rem",
        padding: "0 0.25rem",
        opacity: 0.7,
      }}
    >
      {children}
    </span>
  );
}

/** The copy's picture, as large as the column allows, with its back a click away and a magnifier
 *  that follows the pointer — the stamp often has to be looked at closely to be told from the one
 *  beside it on the card. */
function CopyPicture({
  collectionId,
  item,
}: {
  collectionId: string;
  item: ItemListItem;
}) {
  const front =
    item.photos.find((p) => p.role === "front") ?? item.photos[0] ?? null;
  const backPhoto = item.photos.find((p) => p.role === "back") ?? null;
  const [side, setSide] = useState<"front" | "back">("front");
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");
  const photo = side === "back" && backPhoto ? backPhoto : front;

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        position: "relative",
        borderRadius: "0.5rem",
        background: "var(--color-bg-page)",
        border: "1px solid var(--color-border)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoFullUrl(collectionId, photo.id)}
          alt={side === "back" ? "Back" : "Front"}
          onClick={() => setZoom((z) => !z)}
          onMouseMove={(e) => {
            if (!zoom) return;
            const r = e.currentTarget.getBoundingClientRect();
            setOrigin(
              `${(100 * (e.clientX - r.left)) / r.width}% ${(100 * (e.clientY - r.top)) / r.height}%`,
            );
          }}
          style={{
            maxWidth: "94%",
            maxHeight: "94%",
            objectFit: "contain",
            cursor: zoom ? "zoom-out" : "zoom-in",
            transform: zoom ? "scale(2.5)" : undefined,
            transformOrigin: origin,
            transition: "transform 120ms ease-out",
          }}
        />
      ) : (
        <span
          style={{ color: "var(--color-text-muted)", fontSize: "0.875rem" }}
        >
          No photo
        </span>
      )}
      <div
        style={{
          position: "absolute",
          top: "0.625rem",
          right: "0.625rem",
          display: "flex",
          gap: "0.375rem",
        }}
      >
        {backPhoto && (
          <>
            <SideButton on={side === "front"} onClick={() => setSide("front")}>
              Front
            </SideButton>
            <SideButton on={side === "back"} onClick={() => setSide("back")}>
              Back
            </SideButton>
          </>
        )}
        {photo && (
          <Tooltip
            content={
              zoom
                ? "Back to the whole stamp"
                : "Magnify — move the pointer over the stamp"
            }
          >
            <SideButton on={zoom} onClick={() => setZoom((z) => !z)}>
              <Icon name={zoom ? "zoomOut" : "zoomIn"} size="sm" /> Zoom
            </SideButton>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function SideButton({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      style={{
        ...CHIP,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        fontWeight: on ? 600 : 500,
        color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
        borderColor: on ? "var(--color-accent)" : "var(--color-border)",
        background: "var(--color-bg-elevated)",
      }}
    >
      {children}
    </button>
  );
}

/** The copy's own row, read-only — the catalogue numbers, the issue and the condition the sort
 *  screen shows, so the stamp on screen reads exactly as its row does — with *Edit copy* and *Edit
 *  stamp* beside it (#3370): what the large picture shows wrong is put right here; and *Discard*
 *  (#3385) for a copy that turns out damaged. The value is centred on the buttons' line (#3385). */
function SortCopyLine({
  collectionId,
  item,
  areas,
  locations,
  baseCurrency,
  onEditCopy,
  onEditStamp,
  onDiscard,
}: {
  collectionId: string;
  item: ItemListItem;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  onEditCopy: () => void;
  onEditStamp: () => void;
  onDiscard: () => void;
}) {
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(
    areas,
    collectionId,
  );
  const primaryVendorId = item.areaId
    ? (primaryVendorByArea.get(item.areaId) ?? null)
    : null;
  return (
    <div
      style={{
        flexShrink: 0,
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        overflow: "hidden",
      }}
    >
      <InventoryItemRow
        collectionId={collectionId}
        item={item}
        areas={areas}
        locations={locations}
        baseCurrency={baseCurrency}
        primaryVendorId={primaryVendorId}
        vendorMap={vendorMapFor(item.areaId, item.issueId)}
        isLast
        readOnly
        hideDeliveryState
        showCostBasis={false}
        valueAlign="center"
        // Beside the value, on the catalogue line: the two ways to put the copy right (#3370).
        valueAside={
          <span
            style={{
              display: "inline-flex",
              gap: "0.5rem",
              alignSelf: "center",
            }}
          >
            <Tooltip content="Condition, certificate, faults, tags, notes, location… — the purchase screen's Edit copy">
              <DialogSecondaryButton onClick={onEditCopy}>
                <Icon name="edit" size="sm" /> Edit copy <KeyHint>E</KeyHint>
              </DialogSecondaryButton>
            </Tooltip>
            <Tooltip content="Name, catalogue numbers, prices — the stamp behind this copy">
              <DialogSecondaryButton onClick={onEditStamp}>
                Edit stamp
              </DialogSecondaryButton>
            </Tooltip>
            <Tooltip content="Found damaged? Mark it Damaged or remove it from the lot — asks first">
              <DialogDestructiveButton onClick={onDiscard}>
                <Icon name="delete" size="sm" /> Discard <KeyHint>D</KeyHint>
              </DialogDestructiveButton>
            </Tooltip>
          </span>
        }
      />
    </div>
  );
}

/** *Find it on*: the card's name and the tile's number, its row and place, and the card's map. */
function FindItOn({
  item,
  cards,
  collectionId,
  itemsById,
  roundIds,
  session,
  currentId,
  onTake,
}: {
  item: ItemListItem;
  cards: SortCard[];
  collectionId: string;
  itemsById: Map<string, ItemListItem>;
  /** The copies this round walks, in order. */
  roundIds: readonly string[];
  session: SortSession;
  currentId: string | null;
  onTake: (id: string) => void;
}) {
  const scan = item.scan;
  if (!scan) {
    return (
      <div style={FIND_BOX}>
        <div style={FIND_LABEL}>Find it</div>
        <div
          style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)" }}
        >
          Not identified from a card scan — look for it by its picture.
        </div>
      </div>
    );
  }
  const card =
    cards.find(
      (c) => c.key === sortCardKey(scan.tilePurchaseId, scan.batchNo),
    ) ?? null;
  const place = card ? tilePlace(card, scan.tileId) : null;
  return (
    <>
      <div style={FIND_BOX}>
        <div style={FIND_LABEL}>Find it on</div>
        <div
          style={{
            fontSize: "1.25rem",
            fontWeight: 700,
            color: "var(--color-text-primary)",
            lineHeight: 1.25,
            overflowWrap: "anywhere",
          }}
        >
          {scanBatchName(scan.batchNo, scan.label)}{" "}
          <span
            style={{
              fontSize: "0.875rem",
              fontWeight: 500,
              color: "var(--color-text-muted)",
            }}
          >
            · tile
          </span>{" "}
          {scanTileNumber(scan.tilePosition)}
        </div>
        {place && (
          <div
            style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}
          >
            {describeTilePlace(place)}
          </div>
        )}
      </div>
      {card && (
        <CardMap
          card={card}
          collectionId={collectionId}
          itemsById={itemsById}
          roundIds={roundIds}
          session={session}
          currentId={currentId}
          onTake={onTake}
        />
      )}
    </>
  );
}

const FIND_BOX: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  padding: "0.625rem 0.75rem",
  background: "var(--color-bg-page)",
  flexShrink: 0,
};
const FIND_LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
};

/** How large the map is drawn, at most. */
const MAP_MAX_WIDTH_PX = 272;
const MAP_MAX_HEIGHT_PX = 420;

type TileLook = "current" | "pile" | "skipped" | "todo" | "stored" | "other";

/**
 * The card, drawn from its tile boxes (#3024): this copy, the pile, what is still to sort, what is
 * already stored, and what this round does not walk. No picture of the card — so it still works
 * once the scan itself has been purged — and the copies' own thumbnails in their boxes, which is
 * what the eye matches against the card on the desk. A copy still to come can be clicked to take it
 * next.
 */
function CardMap({
  card,
  collectionId,
  itemsById,
  roundIds,
  session,
  currentId,
  onTake,
}: {
  card: SortCard;
  collectionId: string;
  itemsById: Map<string, ItemListItem>;
  roundIds: readonly string[];
  session: SortSession;
  currentId: string | null;
  onTake: (id: string) => void;
}) {
  const inRound = new Set(roundIds);
  const boxes = card.tiles.filter((t) => t.box);
  // The card's extent: its sheet, widened to any box that reaches past it (a back's box is in the
  // back sheet's pixels), so no tile is drawn off the card.
  const width = Math.max(
    1,
    card.width,
    ...boxes.map((t) => t.box!.x + t.box!.w),
  );
  const height = Math.max(
    1,
    card.height,
    ...boxes.map((t) => t.box!.y + t.box!.h),
  );
  const scale = Math.min(MAP_MAX_WIDTH_PX / width, MAP_MAX_HEIGHT_PX / height);
  const pile = new Set(session.pile);
  const skipped = new Set(session.skipped);

  // A copy just stored has left the round before the next read says so: it is drawn as stored.
  const lookOf = (
    itemId: string | null,
    status: "stored" | "other",
  ): TileLook => {
    if (itemId && itemsById.has(itemId) && !inRound.has(itemId))
      return "stored";
    if (itemId && inRound.has(itemId)) {
      if (itemId === currentId) return "current";
      if (pile.has(itemId)) return "pile";
      if (skipped.has(itemId)) return "skipped";
      return "todo";
    }
    return status;
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        flexShrink: 0,
      }}
    >
      <div
        style={{
          position: "relative",
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          margin: "0 auto",
          background: "#0b0e13",
          borderRadius: "0.375rem",
          border: "1px solid var(--color-border)",
        }}
      >
        {boxes.map((t) => {
          const look = lookOf(t.itemId, t.status);
          const item = t.itemId ? itemsById.get(t.itemId) : undefined;
          const thumb = item?.photos[0];
          const clickable =
            !!item && inRound.has(item.id) && look !== "current";
          const style: React.CSSProperties = {
            position: "absolute",
            left: Math.round(t.box!.x * scale),
            top: Math.round(t.box!.y * scale),
            width: Math.max(4, Math.round(t.box!.w * scale)),
            height: Math.max(4, Math.round(t.box!.h * scale)),
            borderRadius: "0.1875rem",
            overflow: "hidden",
            padding: 0,
            cursor: clickable ? "pointer" : "default",
            ...TILE_LOOK[look],
          };
          const inner = (
            <>
              {thumb && look !== "stored" && look !== "other" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photoThumbUrl(collectionId, thumb.id)}
                  alt=""
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    opacity: look === "pile" ? 0.45 : 1,
                    display: "block",
                  }}
                />
              )}
              {look === "pile" && (
                <span
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--color-accent)",
                  }}
                >
                  <Icon name="check" size="md" />
                </span>
              )}
              <span
                style={{
                  position: "absolute",
                  right: 2,
                  bottom: 0,
                  fontSize: "0.5625rem",
                  color: "#e2e8f0",
                  textShadow: "0 0 3px #000",
                }}
              >
                {scanTileNumber(t.position)}
              </span>
            </>
          );
          const label = `Tile ${scanTileNumber(t.position)} — ${TILE_LOOK_LABEL[look]}`;
          // The tooltip's own trigger takes the box's place on the card, so the bubble points at the
          // tile; the button fills it.
          const { left, top, width: w, height: h, zIndex, ...look_ } = style;
          return clickable ? (
            <Tooltip
              key={t.id}
              content={`${label} · click to take it next`}
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                zIndex,
              }}
            >
              <button
                type="button"
                aria-label={label}
                onClick={() => onTake(item!.id)}
                style={{
                  ...look_,
                  position: "relative",
                  width: "100%",
                  height: "100%",
                  border: look_.border ?? "none",
                }}
              >
                {inner}
              </button>
            </Tooltip>
          ) : (
            <div key={t.id} aria-label={label} style={style}>
              {inner}
            </div>
          );
        })}
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.375rem 0.75rem",
          fontSize: "0.6875rem",
          color: "var(--color-text-muted)",
        }}
      >
        {(
          ["current", "pile", "todo", "skipped", "stored", "other"] as const
        ).map((look) => (
          <span
            key={look}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.25rem",
            }}
          >
            <span
              style={{
                display: "inline-block",
                width: "0.625rem",
                height: "0.625rem",
                borderRadius: "0.125rem",
                ...TILE_LOOK[look],
              }}
            />
            {TILE_LOOK_LABEL[look]}
          </span>
        ))}
      </div>
    </div>
  );
}

const TILE_LOOK: Record<TileLook, React.CSSProperties> = {
  current: {
    outline: "3px solid var(--color-warning)",
    boxShadow: "0 0 0 5px rgb(245 158 11 / 0.3)",
    zIndex: 2,
    background: "#334155",
    border: "none",
  },
  pile: {
    outline: "2px solid var(--color-accent)",
    background: "#1e293b",
    border: "none",
  },
  skipped: { border: "1px dashed var(--color-warning)", background: "#334155" },
  todo: { border: "1px solid #64748b", background: "#334155" },
  stored: { background: "#475569", opacity: 0.35, border: "none" },
  other: { border: "1px dashed #475569", background: "transparent" },
};

const TILE_LOOK_LABEL: Record<TileLook, string> = {
  current: "this one",
  pile: "in the pile",
  todo: "still to sort",
  skipped: "skipped",
  stored: "stored",
  other: "not in this round",
};

function PileRow({
  collectionId,
  item,
  onTake,
  onRemove,
}: {
  collectionId: string;
  item: ItemListItem;
  onTake: () => void;
  onRemove: () => void;
}) {
  const thumb = item.photos[0];
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.25rem 0.375rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.375rem",
        background: "var(--color-bg-page)",
        flexShrink: 0,
      }}
    >
      <Tooltip content="Take it back off the pile and show it again">
        <button
          type="button"
          onClick={onTake}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            flex: 1,
            minWidth: 0,
            background: "none",
            border: "none",
            padding: 0,
            cursor: "pointer",
            textAlign: "left",
            color: "inherit",
          }}
        >
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoThumbUrl(collectionId, thumb.id)}
              alt=""
              style={{
                width: "2.25rem",
                height: "2.25rem",
                objectFit: "contain",
                borderRadius: "0.1875rem",
                flexShrink: 0,
              }}
            />
          ) : (
            <span style={{ width: "2.25rem", flexShrink: 0 }} />
          )}
          <span
            style={{
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
              fontSize: "0.75rem",
            }}
          >
            <span
              style={{
                fontWeight: 600,
                color: "var(--color-text-primary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {item.stampName ?? "Copy"}
            </span>
            <span style={{ color: "var(--color-text-muted)" }}>
              #{item.itemNo}
              {item.scan
                ? ` · tile ${scanTileNumber(item.scan.tilePosition)}`
                : ""}
            </span>
          </span>
        </button>
      </Tooltip>
      <Tooltip content="Remove from the pile — it comes up again in its turn">
        <button
          type="button"
          aria-label="Remove from the pile"
          onClick={onRemove}
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            color: "var(--color-text-muted)",
            padding: "0.125rem",
            display: "inline-flex",
          }}
        >
          <Icon name="close" size="sm" />
        </button>
      </Tooltip>
    </div>
  );
}

/** When nothing is left to show: go through the skipped, or the round is done. */
function RoundEnd({
  skipped,
  pile,
  total,
  onRevisit,
}: {
  skipped: number;
  pile: number;
  total: number;
  onRevisit: () => void;
}) {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.75rem",
        color: "var(--color-text-secondary)",
        textAlign: "center",
      }}
    >
      {total === 0 ? (
        <p style={{ margin: 0 }}>Nothing here is still to sort.</p>
      ) : skipped > 0 ? (
        <>
          <p style={{ margin: 0 }}>
            {skipped} cop{skipped === 1 ? "y was" : "ies were"} skipped this
            round.
          </p>
          <DialogSecondaryButton onClick={onRevisit}>
            Go through the skipped
          </DialogSecondaryButton>
        </>
      ) : (
        <p style={{ margin: 0 }}>Every copy here is in the pile.</p>
      )}
      {pile > 0 && (
        <p style={{ margin: 0, fontSize: "0.8125rem" }}>
          Store the pile to put it away.
        </p>
      )}
    </div>
  );
}
