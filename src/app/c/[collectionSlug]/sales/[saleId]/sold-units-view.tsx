"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import type { SaleCopyItem } from "@/lib/sales/sale-core";
import type { IssueHeader } from "@/lib/issues";
import type { SaleCopyRef, SaleDetailLine } from "@/lib/sales/sale-core";
import { saleLineHeading } from "@/lib/sale-line-name";
import { formatItemNo } from "@/lib/item-number";
import { describeEstimated, describeLeftOut, explainWithoutCost, type UnitProfit } from "@/lib/sale-profit";
import { COST_ESTIMATE_STYLE, ESTIMATE_MARK_STYLE } from "@/app/c/[collectionSlug]/shared/cost-estimate-text";
import { DIRECTION_COLOR } from "@/app/c/[collectionSlug]/shared/figure-direction-color";
import { figureDirection } from "@/lib/summary-figure";
import { InventoryItemRow } from "@/app/c/[collectionSlug]/inventory/inventory-item-row";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { useAreaVendorMaps, type AreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { LotIssueGroupHeader } from "@/app/c/[collectionSlug]/shared/lot-issue-group-header";
import { buildLocationPath } from "@/app/c/[collectionSlug]/shared/location-helpers";
import { compareLocationRef } from "@/lib/location-ref";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  sortCopies,
  COPY_SORT_KEYS,
  COPY_SORT_LABELS,
} from "@/app/c/[collectionSlug]/shared/copy-sort";
import {
  useHydrated,
  usePersistentToggle,
  usePersistentString,
} from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import { useSaleLineCopies, useSaleCopies, useInvalidateSales } from "../use-sales-query";
import { Icon } from "@/app/icons";
import { CaretCell, CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { CopiesWithoutCost } from "./copies-without-cost";
import { useCardExpansion } from "@/app/c/[collectionSlug]/shared/use-card-expansion";
import { useSaleLineExpansion } from "./sale-line-expansion";


// The sales packing view adds "Location ref" to the shared copy sort keys — the in-location
// identifier (e.g. `A234`) is how you find a piece on the shelf. It is sales-local so the PO /
// lot views (whose server pagination validates a fixed key set) are unaffected.
const SALE_SORT_KEYS = [...COPY_SORT_KEYS, "ref"] as const;
const SALE_SORT_LABELS: Record<string, string> = { ...COPY_SORT_LABELS, ref: "Location ref" };

/** Sort copies for the packing view. Handles the sales-local "ref" key (by location ref: prefix
 * first, then its number, blanks last); everything else delegates to the shared `sortCopies`. */
function sortSaleCopies(
  items: SaleCopyItem[],
  sortKey: string,
  sortDir: string,
  primaryVendorByArea: Map<string, string | null>
): SaleCopyItem[] {
  // `sortCopies` only reorders the same objects, so the result still holds `SaleCopyItem`s.
  if (sortKey !== "ref")
    return sortCopies(items, sortKey, sortDir, primaryVendorByArea) as SaleCopyItem[];
  const dir = sortDir === "desc" ? -1 : 1;
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => {
      const ra = a.it.locationRef ?? "";
      const rb = b.it.locationRef ?? "";
      // Blanks stay last in both directions, so the direction only flips the labelled refs.
      let cmp: number;
      if (!ra || !rb) cmp = compareLocationRef(ra, rb);
      else cmp = compareLocationRef(ra, rb) * dir;
      if (cmp === 0) cmp = a.i - b.i; // stable tiebreak
      return cmp;
    })
    .map((d) => d.it);
}

// Group / sort prefs, namespaced separately from the lot & purchase views.
const LS_PRIMARY = "stamporama:sale:primaryGroup";
const LS_BY_ISSUE = "stamporama:sale:byIssue";
const LS_SORT_KEY = "stamporama:sale:sortKey";
const LS_SORT_DIR = "stamporama:sale:sortDir";
const LS_PACKED_FILTER = "stamporama:sale:packedFilter";

/** Primary grouping of the sold copies (mutually exclusive): each sold **lot** as its own card,
 * each storage **location** as a section (packing walk-order), or a single flat stream. */
type Primary = "lot" | "location" | "none";

const STUCK_SHADOW = "0 6px 8px -6px rgba(0, 0, 0, 0.28)";

/** The line names a set nobody has chosen (#697). `warning`-tinted rather than `error`: nothing is
 *  wrong with the record — every copy of the offer is the same thing at the same price — there is
 *  simply a decision the collector has not made yet, and the parcel cannot be packed until they do. */
/** The **buyer** chose this set, through the sale's link (#699). `success`-tinted and quiet: it is
 *  not an outstanding decision but a settled one, and what it adds is *who* settled it — the seller
 *  packing the parcel is entitled to know the copy in front of them was asked for rather than
 *  picked. Gone the moment the seller swaps the set themselves, because then it is their pick again. */
/** A free extra (#2408) — given away on top of the order, at no price. */
const FREE_EXTRA_CHIP: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  whiteSpace: "nowrap",
  flexShrink: 0,
  padding: "0.0625rem 0.375rem",
  borderRadius: "0.375rem",
  color: "var(--color-accent)",
  border: "1px solid var(--color-border)",
  background: "var(--color-accent-soft)",
};

const BUYER_CHOSE_CHIP: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  whiteSpace: "nowrap",
  flexShrink: 0,
  padding: "0.0625rem 0.375rem",
  borderRadius: "0.375rem",
  color: "var(--color-success)",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "var(--color-success-border, var(--color-border))",
  background: "var(--color-success-soft, var(--color-bg-page))",
};

const SET_PENDING_CHIP: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  whiteSpace: "nowrap",
  flexShrink: 0,
  padding: "0.0625rem 0.375rem",
  borderRadius: "0.375rem",
  color: "var(--color-warning)",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "var(--color-warning-border, var(--color-border))",
  background: "var(--color-warning-soft, var(--color-bg-page))",
};

const TOOLBAR_CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

const TOOLBAR_LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

/** Packed-status filter for the packing view (#192): show everything, only packed, only the copies
 * still to pack, or only the copies found missing (#3162) or damaged (#3718). */
type PackedFilter = "all" | "packed" | "unpacked" | "missing" | "damaged";

/** Which sold units the packing view lists (#697): all of them, or only the ones whose set nobody
 *  has chosen yet. Two values rather than three — the opposite ("only the settled units") is not a
 *  question anybody asks of a parcel they are packing. */
type SetChoiceFilter = "all" | "pending";

/** Narrow a copy set by packed status. */
function filterByPacked(items: SaleCopyItem[], filter: PackedFilter): SaleCopyItem[] {
  if (filter === "all") return items;
  if (filter === "missing") return items.filter((it) => it.missing);
  if (filter === "damaged") return items.filter((it) => it.damaged);
  // A missing (#3162) or damaged (#3718) copy is neither packed nor to pack.
  const want = filter === "packed";
  return items.filter((it) => !it.missing && !it.damaged && it.packed === want);
}

/** Maps + lookups the copy rows need, bundled so they pass through one prop. */
interface CopyCtx {
  collectionId: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  issueHeaderById: Record<string, IssueHeader>;
  primaryVendorByArea: Map<string, string | null>;
  /** Catalog-entry lookup resolved from area *and* issue, so a per-issue prefix override (#377)
   * reaches the copy rows and the issue group headers alike. */
  vendorMapFor: AreaVendorMaps["vendorMapFor"];
  areaNameById: Map<string, string>;
  /** Toggle a single copy's packed flag (#192). */
  onTogglePacked: (itemId: string, packed: boolean) => void;
  /** Mark a single copy missing, or found again (#3162). */
  onToggleMissing: (itemId: string, missing: boolean) => void;
  /** Mark a single copy damaged, or fit to go after all (#3718). */
  onToggleDamaged: (itemId: string, damaged: boolean) => void;
  /** True while a packed toggle is in flight — disables the checkboxes to avoid double-submits. */
  packedPending: boolean;
  /** Active packed-status filter (#192): copies are narrowed to it before grouping/rendering. */
  packedFilter: PackedFilter;
  /** Take one copy off its line (#2420) — offered only on a line on no offer. */
  onRemoveCopy: (itemId: string, label: string) => void;
}

interface CopyGroup {
  key: string;
  label: string;
  items: SaleCopyItem[];
}

/** Group copies by owning issue, preserving first-seen order (mirrors the lot / PO views). */
function groupByIssue(items: SaleCopyItem[]): CopyGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, CopyGroup>();
  for (const it of items) {
    const key = it.issueId ?? "__none__";
    let g = byKey.get(key);
    if (!g) {
      g = { key, label: it.issueId == null ? "No issue" : it.issueName || "Untitled issue", items: [] };
      byKey.set(key, g);
      order.push(key);
    }
    g.items.push(it);
  }
  return order.map((k) => byKey.get(k)!);
}

/** Group copies by storage location (packing walk-order), preserving first-seen order. Unfiled
 * copies fall into a trailing group. */
function groupByLocation(items: SaleCopyItem[], locations: LocationData[]): CopyGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, CopyGroup>();
  for (const it of items) {
    const key = it.locationId ?? "__none__";
    let g = byKey.get(key);
    if (!g) {
      const path = buildLocationPath(locations, it.locationId);
      g = { key, label: path ?? "No location", items: [] };
      byKey.set(key, g);
      order.push(key);
    }
    g.items.push(it);
  }
  return order.map((k) => byKey.get(k)!);
}

/** Toggle a sticky element's "stuck" flag via a zero-height sentinel placed just above it. */
function useStuck(topOffset: number) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setStuck(!entry.isIntersecting),
      { rootMargin: `-${Math.max(0, Math.round(topOffset))}px 0px 0px 0px`, threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [topOffset]);
  return { sentinelRef, stuck };
}

/** Measure an element's rendered height, kept current across resizes. */
function useMeasuredHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setHeight(el.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, height] as const;
}

function CopyRow({ item, ctx, isLast }: { item: SaleCopyItem; ctx: CopyCtx; isLast: boolean }) {
  const areaId = item.areaId;
  const primaryVendorId = areaId ? (ctx.primaryVendorByArea.get(areaId) ?? null) : null;
  const vendorMap = ctx.vendorMapFor(areaId, item.issueId);
  const rowBorder = isLast ? undefined : "1px solid var(--color-border)";
  const packed = item.packed;
  const missing = item.missing;
  // Missing (#3162) or damaged (#3718): the copy is not in the parcel, and its chip says why.
  const leftOut = missing || item.damaged;
  const chip = missing ? "Missing" : item.damaged ? "Damaged" : packed ? "Packed" : "Pack";
  const label = `${formatItemNo(item.itemNo)}${item.stampName ? ` · ${item.stampName}` : ""}`;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "stretch",
        background: leftOut
          ? "var(--color-error-soft)"
          : packed
            ? "var(--color-success-soft, var(--color-bg-page))"
            : undefined,
      }}
    >
      {/* Per-copy packed toggle (#192): the whole full-height column is clickable (not just the
          chip), so it's an easy target while packing. The chip inside is a visual indicator. A copy
          found missing (#3162) or damaged (#3718) says so here instead, and a click takes the mark
          back: to *Pack* again. */}
      <Tooltip
        content={
          missing
            ? "Missing — click when found (back to Pack)"
            : item.damaged
            ? "Damaged — click to pack it after all (back to Pack)"
            : packed
              ? "Packed — click to mark as not packed"
              : "Mark this copy packed"
        }
      >
        <button
          type="button"
          aria-label={leftOut || packed ? chip : "Not packed"}
          aria-pressed={packed}
          disabled={ctx.packedPending}
          onClick={() =>
            missing
              ? ctx.onToggleMissing(item.id, false)
              : item.damaged
                ? ctx.onToggleDamaged(item.id, false)
                : ctx.onTogglePacked(item.id, !packed)
          }
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "0 0.75rem",
            border: "none",
            borderBottom: rowBorder,
            borderRight: "1px solid var(--color-border)",
            background: "transparent",
            cursor: ctx.packedPending ? "default" : "pointer",
            opacity: ctx.packedPending ? 0.6 : 1,
          }}
        >
          <span
            aria-hidden
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              minWidth: "5.5rem",
              justifyContent: "center",
              padding: "0.25rem 0.6rem",
              borderRadius: "999px",
              fontSize: "0.75rem",
              fontWeight: 600,
              whiteSpace: "nowrap",
              border: leftOut
                ? "1px solid var(--color-error)"
                : packed
                  ? "1px solid var(--color-success-border, var(--color-success))"
                  : "1px solid var(--color-border-strong)",
              color: leftOut ? "var(--color-error)" : packed ? "var(--color-success)" : "var(--color-text-muted)",
              background: leftOut
                ? "var(--color-error-soft)"
                : packed
                  ? "var(--color-success-soft, var(--color-bg-page))"
                  : "var(--color-bg-elevated)",
            }}
          >
            {leftOut ? (
              <span aria-hidden style={{ fontSize: "0.8rem", lineHeight: 1, fontWeight: 700 }}>
                {missing ? "?" : "!"}
              </span>
            ) : (
              <span style={{ fontSize: "0.8rem", lineHeight: 1 }}><Icon name="check" size="sm" /></span>
            )}
            {chip}
          </span>
        </button>
      </Tooltip>
      <div style={{ flex: 1, minWidth: 0 }}>
        <InventoryItemRow
          collectionId={ctx.collectionId}
          item={item}
          areas={ctx.areas}
          locations={ctx.locations}
          baseCurrency={ctx.baseCurrency}
          primaryVendorId={primaryVendorId}
          vendorMap={vendorMap}
          isLast={isLast}
          readOnly
          opensPage
          showCostBasis
        />
      </div>
      {/* The copy's own ⋮. *Mark as missing* (#3162) when it cannot be found at the packing table,
          *Mark as damaged* (#3718) when it is not fit to go — the buyer's link then shows it, highlighted —
          and an entry to take either mark back. One copy
          off its line (#2420): a line on no offer — copies picked on the sale, its free extras — is
          only the copies on it, so one can go alone. An offer's set is removed whole, from its
          card's ⋮. */}
      <span
        style={{
          display: "flex",
          alignItems: "center",
          flexShrink: 0,
          padding: "0 0.5rem",
          borderBottom: rowBorder,
        }}
      >
        <RowActionsMenu
          ariaLabel="Sold copy actions"
          actions={[
            missing
              ? {
                  key: "found",
                  label: "Found it — not missing",
                  icon: "check",
                  onSelect: () => ctx.onToggleMissing(item.id, false),
                }
              : {
                  key: "missing",
                  label: "Mark as missing",
                  icon: "warning",
                  onSelect: () => ctx.onToggleMissing(item.id, true),
                },
            item.damaged
              ? {
                  key: "not-damaged",
                  label: "Pack it after all — not damaged",
                  icon: "check",
                  onSelect: () => ctx.onToggleDamaged(item.id, false),
                }
              : {
                  key: "damaged",
                  label: "Mark as damaged",
                  icon: "warning",
                  onSelect: () => ctx.onToggleDamaged(item.id, true),
                },
            ...(item.onNoOffer
              ? [
                  {
                    key: "remove-copy",
                    label: "Take off the sale",
                    icon: "remove" as const,
                    danger: true,
                    onSelect: () => ctx.onRemoveCopy(item.id, label),
                  },
                ]
              : []),
          ]}
        />
      </span>
    </div>
  );
}

/** A set of already-sorted copies, rendered flat or — when `byIssue` — as collapsible issue
 * sections. `issueStickyTop` pins the issue headers (null = not sticky, e.g. when nested inside a
 * location section). Owns its own collapse state so sibling scopes collapse independently. */
function IssueOrFlat({
  items,
  byIssue,
  issueStickyTop,
  ctx,
}: {
  items: SaleCopyItem[];
  byIssue: boolean;
  issueStickyTop: number | null;
  ctx: CopyCtx;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  function toggle(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (!byIssue) {
    return <>{items.map((item, i) => <CopyRow key={item.id} item={item} ctx={ctx} isLast={i === items.length - 1} />)}</>;
  }
  return (
    <>
      {groupByIssue(items).map((group) => {
        const isCollapsed = collapsed.has(group.key);
        const header = group.key === "__none__" ? null : ctx.issueHeaderById[group.key];
        const areaId = header?.collectionAreaId ?? group.items[0]?.areaId ?? null;
        const primaryVendorId = areaId ? (ctx.primaryVendorByArea.get(areaId) ?? null) : null;
        const vendorMap = ctx.vendorMapFor(
          areaId,
          group.key === "__none__" ? null : group.key
        );
        const headerNode = (
          <LotIssueGroupHeader
            header={header}
            fallbackLabel={group.label}
            copyCount={group.items.length}
            countLabel="sold"
            areaName={areaId ? (ctx.areaNameById.get(areaId) ?? null) : null}
            primaryVendorId={primaryVendorId}
            vendorMap={vendorMap}
            collapsed={isCollapsed}
            onToggle={() => toggle(group.key)}
          />
        );
        return (
          <div key={group.key} style={{ borderBottom: "1px solid var(--color-border)" }}>
            {issueStickyTop != null ? (
              <div style={{ position: "sticky", top: issueStickyTop, zIndex: 2 }}>{headerNode}</div>
            ) : (
              headerNode
            )}
            {!isCollapsed && (
              <div style={{ borderTop: "1px solid var(--color-border)", marginLeft: "1.25rem", borderLeft: "2px solid var(--color-border)" }}>
                {group.items.map((item, i) => <CopyRow key={item.id} item={item} ctx={ctx} isLast={i === group.items.length - 1} />)}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

const MUTED_BOX: React.CSSProperties = { padding: "1rem", fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/** The copies of one scope (a sold unit, or the whole sale), sorted then rendered flat or by
 * issue. `stickyTop` pins the issue headers. */
function CopiesBody({
  items,
  isLoading,
  retry,
  byIssue,
  sortKey,
  sortDir,
  stickyTop,
  ctx,
}: {
  items: SaleCopyItem[];
  isLoading: boolean;
  /** Asks again, after a read that failed. */
  retry: (() => void) | null;
  byIssue: boolean;
  sortKey: string;
  sortDir: string;
  stickyTop: number;
  ctx: CopyCtx;
}) {
  const sorted = useMemo(
    () => sortSaleCopies(filterByPacked(items, ctx.packedFilter), sortKey, sortDir, ctx.primaryVendorByArea),
    [items, ctx.packedFilter, sortKey, sortDir, ctx.primaryVendorByArea]
  );
  if (isLoading) return <div style={MUTED_BOX}>Loading copies…</div>;
  if (retry && items.length === 0) {
    return (
      <LoadFailed onRetry={retry} style={{ ...MUTED_BOX, color: "var(--color-error)" }}>
        The copies could not be loaded.
      </LoadFailed>
    );
  }
  if (sorted.length === 0) return <div style={MUTED_BOX}>{emptyCopiesLabel(ctx.packedFilter)}</div>;
  return <IssueOrFlat items={sorted} byIssue={byIssue} issueStickyTop={stickyTop} ctx={ctx} />;
}

/** Empty-state copy for a copies list, tailored to the active packed filter (#192). */
function emptyCopiesLabel(filter: PackedFilter): string {
  if (filter === "packed") return "No packed copies.";
  if (filter === "unpacked") return "No copies left to pack.";
  if (filter === "missing") return "No missing copies.";
  if (filter === "damaged") return "No damaged copies.";
  return "No copies.";
}

/** The whole-sale copies grouped by storage location (packing walk-order). Each location is its
 * own card — visually separated like the sold-unit cards — with a sticky header; inside each,
 * copies are optionally sub-grouped by issue. */
function LocationView({
  items,
  isLoading,
  retry,
  byIssue,
  sortKey,
  sortDir,
  ctx,
}: {
  items: SaleCopyItem[];
  isLoading: boolean;
  /** Asks again, after a read that failed. */
  retry: (() => void) | null;
  byIssue: boolean;
  sortKey: string;
  sortDir: string;
  ctx: CopyCtx;
}) {
  const sorted = useMemo(
    () => sortSaleCopies(filterByPacked(items, ctx.packedFilter), sortKey, sortDir, ctx.primaryVendorByArea),
    [items, ctx.packedFilter, sortKey, sortDir, ctx.primaryVendorByArea]
  );
  const groups = useMemo(() => groupByLocation(sorted, ctx.locations), [sorted, ctx.locations]);

  if (isLoading) return <div style={MUTED_BOX}>Loading copies…</div>;
  if (retry && items.length === 0) {
    return (
      <LoadFailed onRetry={retry} style={{ ...MUTED_BOX, color: "var(--color-error)" }}>
        The copies could not be loaded.
      </LoadFailed>
    );
  }
  if (sorted.length === 0) return <div style={MUTED_BOX}>{emptyCopiesLabel(ctx.packedFilter)}</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      {groups.map((group) => (
        <LocationCard key={group.key} group={group} byIssue={byIssue} ctx={ctx} />
      ))}
    </div>
  );
}

/** One location as a separate card (mirrors the sold-unit card): a sticky header (caret · 📍 path
 * · count) with a stuck shadow, expanding to its copies. */
function LocationCard({ group, byIssue, ctx }: { group: CopyGroup; byIssue: boolean; ctx: CopyCtx }) {
  const [collapsed, setCollapsed] = useState(false);
  const { sentinelRef, stuck } = useStuck(0);
  return (
    <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", overflow: "clip", background: "var(--color-bg-elevated)" }}>
      <div ref={sentinelRef} style={{ height: 0 }} />
      <div
        onClick={() => setCollapsed((c) => !c)}
        style={{
          position: "sticky",
          top: 0,
          zIndex: 4,
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "0.625rem 1rem",
          cursor: "pointer",
          background: "var(--color-bg-elevated)",
          borderBottom: collapsed ? undefined : "1px solid var(--color-border)",
          boxShadow: stuck ? STUCK_SHADOW : undefined,
        }}
      >
        <CaretCell
          expanded={!collapsed}
          onToggle={() => setCollapsed((c) => !c)}
          bleed={{ top: "0.625rem", bottom: "0.625rem", left: "1rem", right: "0.25rem" }}
        />
        <span style={{ flex: 1, minWidth: 0, fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          <Icon name="location" size="sm" /> {group.label}
        </span>
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
          {group.items.length} sold
        </span>
      </div>
      {/* Nested issue headers are not sticky — the location header is the one that pins. */}
      {!collapsed && <IssueOrFlat items={group.items} byIssue={byIssue} issueStickyTop={null} ctx={ctx} />}
    </div>
  );
}

interface SoldUnitsViewProps {
  collectionId: string;
  saleId: string;
  currency: string;
  lines: SaleDetailLine[];
  areas: CollectionAreaData[];
  locations: LocationData[];
  issueHeaderById: Record<string, IssueHeader>;
  baseCurrency: string;
  onRemove: (lineId: string, label: string) => void;
  /** Override a sold unit's line sale price in place (#258) — independent of the offer's price. */
  onEditPrice: (lineId: string, price: string) => void;
  /** Say which of the offer's interchangeable sets actually left on this line (#697). */
  onChooseSet: (lineId: string) => void;
  /** *Move to another sale…* (#2204) for these lines — the ticked ones in view, or one card's. */
  onMove: (lineIds: string[]) => void;
  /** *Remove* (#2315) for the ticked sold sets in view. */
  onRemoveTicked: (lineIds: string[]) => void;
  /** *Reset choice* (#2776): put these lines back to *Set not chosen* — one card's, or the ticked
   *  ones in view that sold through an offer. */
  onResetChoice: (lineIds: string[]) => void;
  /** *Take off the sale* (#2420) for one copy of a line on no offer. */
  onRemoveCopy: (itemId: string, label: string) => void;
  /** How many of the sale's copies are marked missing (#3162) — the *Missing* filter is offered
   *  only while some are. */
  missingCount: number;
  /** How many are marked damaged (#3718), for its own filter. */
  damagedCount: number;
}

/** The sold-units list for the packing view (ADR-0012, #166): the same rich, sortable copy
 * layout as a purchase order. The primary grouping is **Lot** (each sold unit a collapsible card,
 * copies loaded lazily), **Location** (a section per storage spot — a packing walk-order), or
 * none (a flat stream). **Issue** sub-groups copies within whichever primary is chosen. Group /
 * sort are order-level controls. */
export function SoldUnitsView({
  collectionId,
  saleId,
  currency,
  lines,
  areas,
  locations,
  issueHeaderById,
  baseCurrency,
  onRemove,
  onEditPrice,
  onChooseSet,
  onMove,
  onRemoveTicked,
  onResetChoice,
  onRemoveCopy,
  missingCount,
  damagedCount,
}: SoldUnitsViewProps) {
  const hydrated = useHydrated();
  const [primaryRaw, setPrimary] = usePersistentString(`${LS_PRIMARY}:${collectionId}`, "lot");
  const primary = (primaryRaw === "location" || primaryRaw === "none" ? primaryRaw : "lot") as Primary;
  const [byIssue, setByIssue] = usePersistentToggle(`${LS_BY_ISSUE}:${collectionId}`, true);
  const [sortKey, setSortKey] = usePersistentString(`${LS_SORT_KEY}:${collectionId}`, "added");
  const [sortDir, setSortDir] = usePersistentString(`${LS_SORT_DIR}:${collectionId}`, "asc");
  const [packedFilterRaw, setPackedFilter] = usePersistentString(`${LS_PACKED_FILTER}:${collectionId}`, "all");
  // *Missing* is offered only while a copy is missing (#3162), and *Damaged* while one is damaged
  // (#3718); either remembered on a sale with none reads as *All*, so the next sale never opens empty.
  const packedFilter = (packedFilterRaw === "packed" ||
  packedFilterRaw === "unpacked" ||
  (packedFilterRaw === "missing" && missingCount > 0) ||
  (packedFilterRaw === "damaged" && damagedCount > 0)
    ? packedFilterRaw
    : "all") as PackedFilter;

  // "Only the units still waiting on which set went" (#697) — the packing screen's own filter, where
  // the sold units actually are. Deliberately **not** persisted the way the group / sort / packed
  // prefs above are: those are how this collector likes to read a packing list, while this is a
  // question asked of *this* sale today, and a remembered one would open the next sale showing
  // fewer units than it holds — which reads as a sale that lost a line, not as a filter.
  const [setFilterRaw, setSetFilter] = useState<SetChoiceFilter>("all");
  const pendingCount = useMemo(() => lines.filter((l) => l.setChoicePending).length, [lines]);
  // Every unit whose set somebody chose — the buyer through the link or the seller through *Choose
  // set* — for the sale-wide *Reset all choices* (#2782). Only a set sold through an offer has a
  // choice to take back.
  const chosenLineIds = useMemo(
    () => lines.filter((l) => !l.setChoicePending && l.offerSetId !== null && l.offerId !== null).map((l) => l.id),
    [lines]
  );
  // Self-clearing: settle the last outstanding line and there is nothing left to select, so the
  // filter stops selecting rather than emptying the screen under the collector who just settled it.
  const setFilter: SetChoiceFilter = pendingCount > 0 ? setFilterRaw : "all";
  const visibleLines = useMemo(
    () => (setFilter === "pending" ? lines.filter((l) => l.setChoicePending) : lines),
    [lines, setFilter]
  );

  // Ticked sold sets (#2204), for *Move to another sale…* and *Remove* (#2315). Only the Lot grouping
  // draws the cards they are ticked on, and a filter never unticks: the bar acts on the ticked cards
  // in view, and a tick on a line that has since left the sale simply stops counting — which is how
  // the selection clears after a move or a removal.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const tickedInView = useMemo(
    () => (primary === "lot" ? visibleLines.filter((l) => ticked.has(l.id)).map((l) => l.id) : []),
    [primary, visibleLines, ticked]
  );
  // The ticked sets a reset can reach (#2776): only a set sold through an offer has another set to
  // be, so a set on no offer or the free extras simply do not count towards it.
  const resettableTicked = useMemo(
    () => visibleLines.filter((l) => tickedInView.includes(l.id) && l.offerSetId !== null && l.offerId !== null).map((l) => l.id),
    [visibleLines, tickedInView]
  );
  function toggleTicked(lineId: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });
  }

  // Sold sets are collapsed by default (#2034, reversing #382's exemption for the packing view): a
  // sale of many sets was a long scroll on every visit. Which are open is remembered per sale, and a
  // set added while the screen is open opens itself — `useCardExpansion`'s rule, which is why this
  // view is mounted even for an empty sale: the first set added is then one that appeared here.
  // The ids are the cards on screen, so *Expand all* is about what the collector can see.
  const expansionStore = useSaleLineExpansion(collectionId, saleId);
  const expansion = useCardExpansion(
    visibleLines.map((l) => l.id),
    null,
    expansionStore
  );

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  // Per-copy packed toggle (#192): flip the flag, then refresh the copy caches and the server
  // component (so the header's "all packed" hint / status stay in sync).
  const router = useRouter();
  const { invalidateAll } = useInvalidateSales();
  const [packedPending, startPacked] = useTransition();
  function onTogglePacked(itemId: string, packed: boolean) {
    startPacked(async () => {
      const { setSaleLineItemPackedAction } = await import("@/app/actions/sales");
      const result = await setSaleLineItemPackedAction(collectionId, itemId, packed);
      if (result.status === "success") {
        invalidateAll(collectionId);
        router.refresh();
      }
    });
  }
  // Missing at the packing table (#3162): the same round trip as the packed toggle.
  function onToggleMissing(itemId: string, missing: boolean) {
    startPacked(async () => {
      const { setSaleLineItemMissingAction } = await import("@/app/actions/sales");
      const result = await setSaleLineItemMissingAction(collectionId, itemId, missing);
      if (result.status === "success") {
        invalidateAll(collectionId);
        router.refresh();
      }
    });
  }
  // Damaged at the packing table (#3718): the same round trip as the packed toggle.
  function onToggleDamaged(itemId: string, damaged: boolean) {
    startPacked(async () => {
      const { setSaleLineItemDamagedAction } = await import("@/app/actions/sales");
      const result = await setSaleLineItemDamagedAction(collectionId, itemId, damaged);
      if (result.status === "success") {
        invalidateAll(collectionId);
        router.refresh();
      }
    });
  }

  const ctx: CopyCtx = {
    collectionId,
    areas,
    locations,
    baseCurrency,
    issueHeaderById,
    primaryVendorByArea,
    vendorMapFor,
    areaNameById,
    onTogglePacked,
    onToggleMissing,
    onToggleDamaged,
    packedPending,
    packedFilter,
    onRemoveCopy,
  };

  // Whole-sale copies for the flat / location views — one lazy query, run only when not by-lot.
  const flat = useSaleCopies(collectionId, saleId, hydrated && primary !== "lot" && lines.length > 0);

  if (lines.length === 0) {
    return (
      <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
        No sold units yet. Add the offers that sold on this platform, or copies on no offer.
      </p>
    );
  }

  return (
    <div>
      {/* Order-level controls */}
      <div style={{ display: "flex", alignItems: "center", gap: "1.25rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL}>Group by</span>
          <ToggleChip label="Lot" on={primary === "lot"} onClick={() => setPrimary(primary === "lot" ? "none" : "lot")} />
          <ToggleChip label="Location" on={primary === "location"} onClick={() => setPrimary(primary === "location" ? "none" : "location")} />
          <span style={{ width: "1px", height: "1rem", background: "var(--color-border)" }} />
          <ToggleChip label="Issue" on={byIssue} onClick={() => setByIssue(!byIssue)} />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL}>Sort copies</span>
          <select
            aria-label="Sort copies by"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value)}
            style={{ ...TOOLBAR_CHIP, cursor: "pointer", appearance: "auto", paddingRight: "1.25rem" }}
          >
            {SALE_SORT_KEYS.map((k) => (
              <option key={k} value={k}>
                {SALE_SORT_LABELS[k]}
              </option>
            ))}
          </select>
          <Tooltip content={sortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}>
            <button
              type="button"
              onClick={() => setSortDir(sortDir === "asc" ? "desc" : "asc")}
              aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}`}
              style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600 }}
            >
              {sortDir === "asc" ? "↑ Asc" : "↓ Desc"}
            </button>
          </Tooltip>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL}>Packed</span>
          <ToggleChip label="All" on={packedFilter === "all"} onClick={() => setPackedFilter("all")} />
          <ToggleChip label="Packed" on={packedFilter === "packed"} onClick={() => setPackedFilter("packed")} />
          <ToggleChip label="To pack" on={packedFilter === "unpacked"} onClick={() => setPackedFilter("unpacked")} />
          {missingCount > 0 && (
            <ToggleChip
              label={`Missing (${missingCount})`}
              on={packedFilter === "missing"}
              onClick={() => setPackedFilter("missing")}
            />
          )}
          {damagedCount > 0 && (
            <ToggleChip
              label={`Damaged (${damagedCount})`}
              on={packedFilter === "damaged"}
              onClick={() => setPackedFilter("damaged")}
            />
          )}
        </div>

        {/* Shown **only while something is actually waiting**, unlike the three groups beside it: on
            almost every sale every set was chosen on the way in, and a permanently drawn control for
            a condition no unit meets is furniture on the one screen that is read while working. It
            selects sold *units*, so it belongs to the Lot grouping — the other two draw a copy
            stream with no unit cards in it to narrow. */}
        {primary === "lot" && pendingCount > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Set</span>
            <ToggleChip label="All" on={setFilter === "all"} onClick={() => setSetFilter("all")} />
            <ToggleChip
              label={`Not chosen (${pendingCount})`}
              on={setFilter === "pending"}
              onClick={() => setSetFilter("pending")}
            />
          </div>
        )}

        {/* The whole sale at once (#2782): ticking every card to reach the bar's *Reset choice* read as
            no such action at all. Shown in every grouping, and only while there is a choice to undo. */}
        {chosenLineIds.length > 0 && (
          <Tooltip content="Put every unit sold through an offer back to Set not chosen — clears your choices and the buyer's; copies, prices and packing stay">
            <button
              type="button"
              onClick={() => onResetChoice(chosenLineIds)}
              style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600 }}
            >
              <Icon name="restore" size="sm" /> Reset all choices ({chosenLineIds.length})
            </button>
          </Tooltip>
        )}

        {primary === "lot" && (
          <button
            type="button"
            onClick={expansion.toggleAll}
            style={{ ...TOOLBAR_CHIP, cursor: "pointer", marginLeft: "auto" }}
          >
            {expansion.allExpanded ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {tickedInView.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.5rem 1rem",
            marginBottom: "0.75rem",
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            background: "var(--color-accent-soft)",
          }}
        >
          <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)" }}>
            {tickedInView.length} sold {tickedInView.length === 1 ? "set" : "sets"} selected
          </span>
          <button type="button" onClick={() => setTicked(new Set())} style={{ ...TOOLBAR_CHIP, cursor: "pointer" }}>
            Clear
          </button>
          <span style={{ flex: 1 }} />
          <Tooltip content="Put these sets, with their prices, on a new sale for the same buyer or on an open sale of theirs">
            <button
              type="button"
              onClick={() => onMove(tickedInView)}
              style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600 }}
            >
              <Icon name="move" size="sm" /> Move to another sale…
            </button>
          </Tooltip>
          {resettableTicked.length > 0 && (
            <Tooltip content="Put these sets back to Set not chosen — clears your choice and the buyer's, so you or the buyer can choose again">
              <button
                type="button"
                onClick={() => onResetChoice(resettableTicked)}
                style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600 }}
              >
                <Icon name="restore" size="sm" /> Reset choice
              </button>
            </Tooltip>
          )}
          <Tooltip content="Take these sets off the sale, each as its own ⋮ → Remove does — their copies become available again">
            <button
              type="button"
              onClick={() => onRemoveTicked(tickedInView)}
              style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600, color: "var(--color-error)" }}
            >
              <Icon name="remove" size="sm" /> Remove
            </button>
          </Tooltip>
        </div>
      )}

      {primary === "lot" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {visibleLines.map((line) => (
            <SoldUnitCard
              key={line.id}
              currency={currency}
              line={line}
              ticked={ticked.has(line.id)}
              onTick={() => toggleTicked(line.id)}
              onMove={() => onMove([line.id])}
              expanded={hydrated && expansion.isExpanded(line.id)}
              byIssue={byIssue}
              sortKey={sortKey}
              sortDir={sortDir}
              ctx={ctx}
              onToggle={() => expansion.toggle(line.id)}
              onRemove={() => onRemove(line.id, line.setLabel)}
              onEditPrice={(price) => onEditPrice(line.id, price)}
              onChooseSet={() => onChooseSet(line.id)}
              onResetChoice={() => onResetChoice([line.id])}
            />
          ))}
        </div>
      ) : primary === "location" ? (
        <LocationView
          items={flat.data ?? []}
          isLoading={!hydrated || flat.isLoading}
          retry={flat.isError ? () => void flat.refetch() : null}
          byIssue={byIssue}
          sortKey={sortKey}
          sortDir={sortDir}
          ctx={ctx}
        />
      ) : (
        <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", overflow: "clip", background: "var(--color-bg-elevated)" }}>
          <CopiesBody
            items={flat.data ?? []}
            isLoading={!hydrated || flat.isLoading}
            retry={flat.isError ? () => void flat.refetch() : null}
            byIssue={byIssue}
            sortKey={sortKey}
            sortDir={sortDir}
            stickyTop={0}
            ctx={ctx}
          />
        </div>
      )}
    </div>
  );
}

function ToggleChip({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      style={{
        ...TOOLBAR_CHIP,
        cursor: "pointer",
        fontWeight: on ? 600 : 500,
        color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
        borderColor: on ? "var(--color-accent)" : "var(--color-border)",
        background: on ? "var(--color-accent-soft)" : "var(--color-bg-page)",
      }}
    >
      {on && <Icon name="check" size="xs" />} {label}
    </button>
  );
}

/** Inline editor for a sold unit's line sale price (#258): the price defaults to the offer's asking
 * price when the line is added, but the actual sale price can differ (e.g. a buyer discount). Click
 * the value to edit; commit on blur / Enter, cancel on Escape. Mirrors the header amount rows. The
 * override is on the sale line only — the offer's own price is untouched. */
function EditableLinePrice({
  value,
  currency,
  onSave,
}: {
  value: string;
  currency: string;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [draft, setDraft] = useState("");
  const cancelRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Select the figure when edit mode opens (#391), so the first keystroke replaces it instead of
  // landing beside it — a line price is short and typically retyped whole. On *entering* edit mode
  // only, the rule `InlineText`'s `selectOnEdit` follows (#329): clicking back into the field to
  // fix one digit still puts the caret where it was clicked.
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  function open() {
    setDraft(value);
    cancelRef.current = false;
    setEditing(true);
  }
  function commit() {
    if (cancelRef.current) {
      cancelRef.current = false;
      setEditing(false);
      return;
    }
    setEditing(false);
    if (draft.trim() === value) return; // skip a no-op write
    onSave(draft);
  }

  if (editing) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
        <NumericInput
          kind="amount"
          ref={inputRef}
          placeholder="0.00"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              cancelRef.current = true;
              e.currentTarget.blur();
            }
          }}
          style={{
            width: "5.5rem",
            textAlign: "right",
            padding: "0.125rem 0.375rem",
            border: "1px solid var(--color-border-strong)",
            borderRadius: "0.375rem",
            fontSize: "0.8125rem",
            color: "var(--color-text-primary)",
            background: "var(--color-bg-elevated)",
            boxSizing: "border-box",
          }}
        />
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{currency}</span>
      </span>
    );
  }
  return (
    <Tooltip content="Click to edit the sale price">
      <button
        type="button"
        onClick={open}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.3rem",
          border: "none",
          background: hovered ? "var(--color-bg-muted)" : "transparent",
          cursor: "pointer",
          padding: "0.05rem 0.3rem",
          borderRadius: "0.25rem",
          fontVariantNumeric: "tabular-nums",
          fontSize: "0.875rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        <span aria-hidden style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", opacity: hovered ? 1 : 0.55 }}>
          <Icon name="edit" size="sm" />
        </span>
        <span>
          {value} {currency}
        </span>
      </button>
    </Tooltip>
  );
}

/** A sold unit's profit (#168) under its net: the figure when every copy on it counts, otherwise a
 * dash that says which copies are missing what. A figure counting a copy at its open lot's estimate
 * (#1814) reads as an estimate — `~`, italic, as an estimated cost does (#1696). One counting a
 * copy with no cost recorded (#1875) is a ceiling rather than an estimate — `≤`, since the cost it
 * leaves out can only lower it — and names those copies beside it, leading to each. Either way it
 * keeps its sign's colour (#2227): the estimate's muted grey would make a gain and a loss look alike. */
function UnitProfitLine({
  profit,
  copiesWithoutCost,
  baseCurrency,
}: {
  profit: UnitProfit;
  copiesWithoutCost: readonly SaleCopyRef[];
  baseCurrency: string;
}) {
  if (profit.profit != null) {
    const n = Number(profit.profit);
    const estimated = profit.estimatedCount > 0;
    const ceiling = copiesWithoutCost.length > 0 ? "≤ " : "";
    const figure = (
      <Tooltip
        content={[
          copiesWithoutCost.length > 0
            ? `Net against the ${estimated ? "~" : ""}${profit.cost} ${baseCurrency} recorded for its copies — ${explainWithoutCost(copiesWithoutCost.length).toLowerCase()}`
            : `Net against the ${estimated ? "~" : ""}${profit.cost} ${baseCurrency} its copies cost`,
          describeEstimated(profit.estimatedCount),
        ]
          .filter(Boolean)
          .join(" — ")}
        align="end"
      >
        <span
          style={{
            fontSize: "0.75rem",
            fontVariantNumeric: "tabular-nums",
            ...(estimated ? COST_ESTIMATE_STYLE : {}),
            color: DIRECTION_COLOR[figureDirection(profit.profit)] ?? "var(--color-text-muted)",
          }}
        >
          profit {ceiling}
          {estimated && <span style={ESTIMATE_MARK_STYLE}>~</span>}
          {n < 0 ? `−${Math.abs(n).toFixed(2)}` : `+${n.toFixed(2)}`} {baseCurrency}
        </span>
      </Tooltip>
    );
    if (copiesWithoutCost.length === 0) return figure;
    return (
      <span style={{ display: "inline-flex", alignItems: "baseline", gap: "0.3rem" }}>
        {figure}
        <span aria-hidden style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>·</span>
        <CopiesWithoutCost copies={copiesWithoutCost} />
      </span>
    );
  }
  return (
    <Tooltip
      content={
        profit.leftOut.noRate > 0
          ? `No profit: no exchange rate to ${baseCurrency} is known for this sale or its shipping`
          : `No profit: of this unit's copies, ${describeLeftOut(profit.leftOut).join(", ")}`
      }
      align="end"
    >
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>profit —</span>
    </Tooltip>
  );
}

function SoldUnitCard({
  currency,
  line,
  ticked,
  onTick,
  onMove,
  expanded,
  byIssue,
  sortKey,
  sortDir,
  ctx,
  onToggle,
  onRemove,
  onEditPrice,
  onChooseSet,
  onResetChoice,
}: {
  currency: string;
  line: SaleDetailLine;
  ticked: boolean;
  onTick: () => void;
  onMove: () => void;
  expanded: boolean;
  byIssue: boolean;
  sortKey: string;
  sortDir: string;
  ctx: CopyCtx;
  onToggle: () => void;
  onRemove: () => void;
  onEditPrice: (price: string) => void;
  onChooseSet: () => void;
  onResetChoice: () => void;
}) {
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const { sentinelRef, stuck } = useStuck(0);
  const [headerRef, headerHeight] = useMeasuredHeight<HTMLDivElement>();

  // Copies load only when the card is expanded (packing view stays cheap for a large sale).
  const { data: copies = [], isLoading, isError, refetch } = useSaleLineCopies(ctx.collectionId, line.id, expanded);

  // *Choose set* (#697) is offered on every line, not only on a pending one: which copy went is the
  // seller's own fulfilment choice, and it stays correctable after the fact — a copy turns out to
  // have a thin and a different one goes in the envelope. Removing and re-adding the line was the
  // only way to say so before, and that path throws away the price and the packing on the way.
  //
  // A set of copies on no offer (#2021) has no other set to be: it is the copies the collector
  // picked, so it offers only *Remove*.
  //
  // *Move to another sale…* (#2204) takes the set, priced and packed as it is, to another sale of the
  // same buyer — the one-set form of the bar's action.
  const remove: RowAction = { key: "remove", label: "Remove", icon: "remove", danger: true, onSelect: onRemove };
  const move: RowAction = { key: "move-sale", label: "Move to another sale…", icon: "move", onSelect: onMove };
  //
  // *Reset choice* (#2776) undoes a choice made by mistake — the buyer's through the link or the
  // seller's through *Choose set* — putting the line back to *Set not chosen*. Not offered while the
  // line is already there, where it would change nothing.
  const reset: RowAction = { key: "reset-choice", label: "Reset choice", icon: "restore", onSelect: onResetChoice };
  const actions: RowAction[] =
    line.offerSetId === null
      ? [move, { ...remove, separatorBefore: true }]
      : [
          { key: "choose-set", label: "Choose set", icon: "move", onSelect: onChooseSet },
          ...(line.setChoicePending || line.offerId === null ? [] : [reset]),
          move,
          { ...remove, separatorBefore: true },
        ];

  return (
    <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", overflow: "clip", background: "var(--color-bg-elevated)" }}>
      <div ref={sentinelRef} style={{ height: 0 }} />
      {/* Sticky card header */}
      <div
        ref={headerRef}
        onClick={onToggle}
        style={{
          position: "sticky",
          top: 0,
          zIndex: 4,
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          padding: "0.75rem 1rem",
          cursor: "pointer",
          background: "var(--color-bg-elevated)",
          borderBottom: expanded ? "1px solid var(--color-border)" : undefined,
          boxShadow: stuck ? STUCK_SHADOW : undefined,
        }}
      >
        {/* The tick (#2204) leads the row in a cell of its own (#1589), which stops its click so
            ticking never also opens the card. The caret's cell reaches only half the gap back
            towards it (#2314): with the row's whole padding as its bleed, it lay over the box and
            a click on the tick expanded or collapsed the card instead. */}
        <CheckCell bleed={{ top: "0.75rem", bottom: "0.75rem", left: "1rem", right: "0.3125rem" }}>
          <input
            type="checkbox"
            aria-label="Select this sold set"
            checked={ticked}
            onChange={onTick}
            style={{ margin: 0, cursor: "pointer" }}
          />
        </CheckCell>
        <CaretCell
          expanded={expanded}
          onToggle={onToggle}
          bleed={{ top: "0.75rem", bottom: "0.75rem", left: "0.3125rem", right: "0.3125rem" }}
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          {/* Named by the offer it sold through, and leading back to it (#2189); a set on no offer,
              or whose offer has gone, keeps its own label. The click is stopped so following the
              link does not first collapse the card. */}
          <div style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {line.offerId && line.name.offerNo !== null ? (
              <Link
                href={`/c/${collectionSlug}/offers/${line.offerId}`}
                onClick={(e) => e.stopPropagation()}
                style={{ color: "var(--color-accent)", textDecoration: "none" }}
              >
                {saleLineHeading(line.name)}
              </Link>
            ) : (
              line.name.title
            )}
          </div>
          {/* The set's catalogue numbers, cut to one line and in full on hover. */}
          {line.name.numbers && (
            <Tooltip content={line.name.numbers} maxWidth="32rem" style={{ display: "flex", minWidth: 0, maxWidth: "100%" }}>
              <div style={{ minWidth: 0, marginTop: "0.125rem", fontSize: "0.75rem", color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {line.name.numbers}
              </div>
            </Tooltip>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginTop: "0.25rem", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
              {line.copyCount} cop{line.copyCount === 1 ? "y" : "ies"}
              {/* Sold without being listed (#2021): the set belongs to this sale alone. A free extra
                  (#2408) is one too, and its chip says the more useful thing. */}
              {line.offerSetId === null && !line.freeExtra && " · on no offer"}
              {/* Sold through an offer listed on another platform (#2343). */}
              {line.fromPlatformName && line.offerNo !== null && ` · from ${line.fromPlatformName} #${line.offerNo}`}
            </span>
            {/* A set an automatic pick took rather than a person chose (#697). Drawn where the set is
                named, and on the sales list from the same column — a flag shown on a list is shown
                on the thing's own screen too.
                It is the **affordance as well as the signal**: a flag that says a decision is
                outstanding and then makes the reader go and find the control for it is two clicks
                where one will do, so pressing it opens the very picker the `⋮` menu opens. The click
                is stopped so the card does not collapse under the dialog. */}
            {line.freeExtra && (
              <Tooltip content="Given away on top of the order: no price, and its cost counts against the sale's profit">
                <span style={FREE_EXTRA_CHIP}>Free extra</span>
              </Tooltip>
            )}
            {line.setChoicePending && (
              <Tooltip content="Nobody has said which of this offer's sets actually left — press to choose">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChooseSet();
                  }}
                  style={{ ...SET_PENDING_CHIP, cursor: "pointer" }}
                >
                  Set not chosen
                </button>
              </Tooltip>
            )}
            {/* Who chose, on a line that was settled through the buyer's link (#699). Not a control:
                the seller's own way to change it is *Choose set*, which is where it already was, and
                pressing it would clear this mark — which is the one thing a reader of this chip is
                not asking for. */}
            {!line.setChoicePending && line.setChosenByBuyerAt && (
              <Tooltip
                content={`The buyer picked this copy themselves on ${new Date(line.setChosenByBuyerAt).toLocaleDateString()} — choosing a different set replaces their pick with yours`}
              >
                <span style={BUYER_CHOSE_CHIP}>Buyer chose</span>
              </Tooltip>
            )}
          </div>
        </div>
        {/* Click stops the card toggle so editing the price doesn't collapse the card (#258). */}
        <div onClick={(e) => e.stopPropagation()} style={{ textAlign: "right", whiteSpace: "nowrap" }}>
          <div style={{ fontSize: "0.875rem", fontWeight: 600, fontVariantNumeric: "tabular-nums", color: "var(--color-text-primary)" }}>
            {/* A free extra's price is 0 by what it is (#2408), so it is not edited. */}
            {line.freeExtra ? (
              <span>
                {line.price} {currency}
              </span>
            ) : (
              <EditableLinePrice value={line.price} currency={currency} onSave={onEditPrice} />
            )}
            {line.priceBase && (
              <span style={{ marginLeft: "0.375rem", fontWeight: 500, fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
                ≈ {line.priceBase} {ctx.baseCurrency}
              </span>
            )}
          </div>
          <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
            net {line.netBase} {ctx.baseCurrency}
          </div>
          <UnitProfitLine
            profit={line.profit}
            copiesWithoutCost={line.copiesWithoutCost}
            baseCurrency={ctx.baseCurrency}
          />
        </div>
        <span onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
          <RowActionsMenu actions={actions} ariaLabel="Sold unit actions" />
        </span>
      </div>

      {expanded && (
        <CopiesBody
          items={copies}
          isLoading={isLoading}
          retry={isError ? () => void refetch() : null}
          byIssue={byIssue}
          sortKey={sortKey}
          sortDir={sortDir}
          stickyTop={headerHeight}
          ctx={ctx}
        />
      )}
    </div>
  );
}
