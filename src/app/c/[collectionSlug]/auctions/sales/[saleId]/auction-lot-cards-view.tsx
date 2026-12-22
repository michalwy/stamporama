"use client";

import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { CollectionAreaData } from "@/lib/areas";
import type { IssueHeader } from "@/lib/issues";
import type { AuctionLotLineItem } from "@/lib/auction-lines";
import { LotIssueGroupHeader } from "@/app/c/[collectionSlug]/shared/lot-issue-group-header";
import { QuickPriceDialog } from "@/app/c/[collectionSlug]/shared/quick-price-dialog";
import { PriceDetailsDialog } from "@/app/c/[collectionSlug]/shared/price-details-dialog";
import { useCardExpansion } from "@/app/c/[collectionSlug]/shared/use-card-expansion";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useAreaVendorMaps, type AreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import {
  COPY_SORT_KEYS,
  COPY_SORT_LABELS,
  sortSortableCopies,
  type CopySortKey,
} from "@/app/c/[collectionSlug]/shared/copy-sort";
import { useHydrated } from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import { FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import { LIST_BANNER_STYLE } from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { AUCTION_LOT_OUTCOME_LABEL, type AuctionLotOutcome } from "@/lib/auction-rules";
import { SIGNALS } from "../../auction-controls";
import {
  auctionSaleViewNarrowings,
  auctionSaleViewNarrowsLots,
  type AuctionSaleNarrowing,
  type AuctionSaleView,
} from "./sale-view-params";
import { scrollIntoView } from "@/app/c/[collectionSlug]/shared/motion";
import { withAskedForLot } from "@/app/c/[collectionSlug]/shared/lot-arrival";
import { issueLabel } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import { AuctionLotRow } from "../../auction-lot-row";
import { BaseAmount } from "../../auction-base-amount";
import { AuctionLotLineDialog } from "../../auction-lot-line-dialog";
import { AuctionLotCatalogValuesDialog } from "../../auction-lot-catalog-values-dialog";
import { FillCatalogueValuesButton } from "../../fill-catalogue-values-button";
import type { AuctionLotDetailView } from "../../use-auctions-query";
import { AuctionLotLineRow } from "./auction-lot-line-row";
import { useLineGoals } from "@/app/c/[collectionSlug]/goals/goal-line-mark";
import type { IntakeGoalHints } from "@/lib/collecting-goal-reads";
import { InventoryPopupDialog } from "@/app/c/[collectionSlug]/inventory/inventory-popup-dialog";
import { Icon, type IconName } from "@/app/icons";
import { useCollectionTags } from "@/app/c/[collectionSlug]/shared/use-tags";
import { tagFilterTriggerLabel } from "@/lib/tag-filter";
import type { AuctionSaleFinishAsk } from "@/lib/auctions";

// **A parcel's lots, as collapsible cards over what each one holds** (#353).
//
// The same layout the purchase-order intake (#121) and the offer detail (#165) use for their own
// contents: a card per lot, its composition underneath, one toolbar deciding grouping, sorting and
// what to narrow to. A collector moves between those three screens all day, and a parcel is the
// buying-side twin of an offer — the arrangement should not have to be relearned.
//
// The **flat watchlist** deliberately keeps its plain rows. There the question is "what do I bid on
// next", asked across every seller, and forty cards of contents is the wrong shape for it; here the
// question is "what am I actually paying for", asked of one parcel, which is exactly what the cards
// answer. That split is the same one the offers list has with an offer's own screen.


// The toolbar's own state is **not** held here any more (#1353). It was four `localStorage` keys —
// grouping, issue sub-grouping, sort key, sort direction — beside three `useState`s for the *Only*
// filters, so half the toolbar survived a reload and half did not, and none of it was in the
// address. It is now one value owned by the panel, in the URL and remembered per collection:
// `sale-view-params.ts` for the vocabulary, `use-auction-sale-view.ts` for where it is kept.

const STUCK_SHADOW = "0 6px 8px -6px rgba(0, 0, 0, 0.28)";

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

/**
 * How the band names one filter — **in the words of the control that set it**, so the collector can
 * go and find the thing to switch off. The rule and its reasoning are `lot-params.ts`': the pure
 * module decides *which* settings narrow, and the wording stays beside the chips, or the band and
 * the chip could come to say different things about one filter.
 *
 * The three line filters lose their counts here and keep their words: a chip reads `12 no photo`
 * because the number is the reason to press it, while the band is naming what is in force.
 */
function narrowingLabel(
  { key, value }: AuctionSaleNarrowing,
  view: AuctionSaleView,
  tags: readonly { id: string; name: string }[]
): string {
  switch (key) {
    case "signal":
      return SIGNALS.find((s) => s.value === value)?.label ?? value;
    case "outcome":
      return AUCTION_LOT_OUTCOME_LABEL[value as AuctionLotOutcome] ?? value;
    case "unpriced":
      return "Unpriced";
    case "noPhoto":
      return "No photo";
    case "unknownVariant":
      return "Unknown variant";
    case "notDescribed":
      // The flat watchlist's own wording for the same question (#442), so the two screens name it
      // identically.
      return "Not described";
    case "tagIds": {
      // The filter control's own trigger wording, mode included (#1625).
      const ids = new Set(value.split(","));
      const names = tags.filter((t) => ids.has(t.id)).map((t) => t.name);
      return names.length > 0 ? tagFilterTriggerLabel(names, view.tagMode) : "Tags";
    }
    default:
      return value;
  }
}

const MUTED_BOX: React.CSSProperties = {
  padding: "1rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

/** Everything a line row and the quick-price dialog need, resolved once for the whole screen. */
interface LineCtx {
  collectionId: string;
  /** What the collecting goals say about the stamps of the sale's lines (#3130), read once. */
  goalHints: IntakeGoalHints | undefined;
  areas: CollectionAreaData[];
  issueHeaderById: Record<string, IssueHeader>;
  primaryVendorByArea: Map<string, string | null>;
  /** Catalog-entry lookup resolved from area *and* issue, so a per-issue prefix override (#377)
   * reaches the line rows and the issue group headers alike. */
  vendorMapFor: AreaVendorMaps["vendorMapFor"];
  areaNameById: Map<string, string>;
  onSetPrice: (line: AuctionLotLineItem) => void;
  /** Opens the Valuation dialog for the line's stamp (#601). One dialog for the screen, remembering
   * which line opened it — a hook cannot be called per row. */
  onShowValuation: (line: AuctionLotLineItem) => void;
  /** Opens the copies of the line's stamp (#2543), one dialog for the screen like the above. */
  onOpenCopies: (line: AuctionLotLineItem) => void;
  onEditLine: (line: AuctionLotLineItem) => void;
  onDeleteLine: (line: AuctionLotLineItem) => void;
}

interface LineGroup {
  key: string;
  label: string;
  lines: AuctionLotLineItem[];
}

function groupByIssue(lines: AuctionLotLineItem[]): LineGroup[] {
  const order: string[] = [];
  const byKey = new Map<string, LineGroup>();
  for (const line of lines) {
    const key = line.issueId ?? "__none__";
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        label: line.issueId == null ? "No issue" : issueLabel(line.issueName, line.issueYear),
        lines: [],
      };
      byKey.set(key, group);
      order.push(key);
    }
    group.lines.push(line);
  }
  return order.map((k) => byKey.get(k)!);
}

/** Value a line sorts by: its own contribution to the lot, in the sale's currency. */
function lineAmount(line: AuctionLotLineItem): number | null {
  return line.lineValue === null ? null : Number(line.lineValue);
}

function useStuck() {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), {
      threshold: 0,
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { sentinelRef, stuck };
}

function LineRows({
  lines,
  readOnly,
  canPrice,
  ctx,
}: {
  lines: AuctionLotLineItem[];
  readOnly: boolean;
  /** Whether the price slot offers the quick-add link. Off only for a settled lot. */
  canPrice: boolean;
  ctx: LineCtx;
}) {
  return (
    <>
      {lines.map((line, i) => {
        const primaryVendorId = line.areaId
          ? (ctx.primaryVendorByArea.get(line.areaId) ?? null)
          : null;
        const vendorMap = ctx.vendorMapFor(line.areaId, line.issueId);
        return (
          <AuctionLotLineRow
            key={line.id}
            collectionId={ctx.collectionId}
            line={line}
            goalHints={ctx.goalHints}
            areas={ctx.areas}
            primaryVendorId={primaryVendorId}
            vendorMap={vendorMap}
            isLast={i === lines.length - 1}
            readOnly={readOnly}
            onSetPrice={canPrice ? () => ctx.onSetPrice(line) : undefined}
            onShowValuation={() => ctx.onShowValuation(line)}
            onOpenCopies={() => ctx.onOpenCopies(line)}
            onEdit={() => ctx.onEditLine(line)}
            onDelete={() => ctx.onDeleteLine(line)}
          />
        );
      })}
    </>
  );
}

/** Lines flat, or as collapsible issue sub-sections — the offer view's `IssueOrFlat`, over lines. */
function IssueOrFlat({
  lines,
  byIssue,
  readOnly,
  canPrice,
  ctx,
}: {
  lines: AuctionLotLineItem[];
  byIssue: boolean;
  readOnly: boolean;
  canPrice: boolean;
  ctx: LineCtx;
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
  if (!byIssue) return <LineRows lines={lines} readOnly={readOnly} canPrice={canPrice} ctx={ctx} />;
  return (
    <>
      {groupByIssue(lines).map((group) => {
        const isCollapsed = collapsed.has(group.key);
        const header = group.key === "__none__" ? null : ctx.issueHeaderById[group.key];
        const areaId = header?.collectionAreaId ?? group.lines[0]?.areaId ?? null;
        const primaryVendorId = areaId ? (ctx.primaryVendorByArea.get(areaId) ?? null) : null;
        const vendorMap = ctx.vendorMapFor(
          areaId,
          group.key === "__none__" ? null : group.key
        );
        return (
          <div key={group.key} style={{ borderBottom: "1px solid var(--color-border)" }}>
            <LotIssueGroupHeader
              header={header}
              fallbackLabel={group.label}
              copyCount={group.lines.length}
              countLabel="in lot"
              areaName={areaId ? (ctx.areaNameById.get(areaId) ?? null) : null}
              primaryVendorId={primaryVendorId}
              vendorMap={vendorMap}
              collapsed={isCollapsed}
              onToggle={() => toggle(group.key)}
            />
            {!isCollapsed && (
              <div
                style={{
                  borderTop: "1px solid var(--color-border)",
                  marginLeft: "1.25rem",
                  borderLeft: "2px solid var(--color-border)",
                }}
              >
                <LineRows lines={group.lines} readOnly={readOnly} canPrice={canPrice} ctx={ctx} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

/** The lot's own composition footing — what it holds, what that is worth, and the gaps. */
function LotCompositionFooter({ lot }: { lot: AuctionLotDetailView }) {
  const gaps: string[] = [];
  if (lot.unpricedLineCount > 0) {
    gaps.push(
      `${lot.unpricedLineCount} line${lot.unpricedLineCount === 1 ? "" : "s"} with no catalogue price`
    );
  }
  if (lot.unconvertibleLineCount > 0) {
    gaps.push(`${lot.unconvertibleLineCount} priced in a currency with no rate into ${lot.currency}`);
  }
  const quantity = lot.lines.reduce((n, l) => n + l.quantity, 0);
  const headroom = lot.headroom === null ? null : Number(lot.headroom);
  return (
    <div
      style={{
        padding: "0.625rem 1.25rem",
        borderTop: "1px solid var(--color-border)",
        background: "var(--color-bg-page)",
        display: "flex",
        alignItems: "baseline",
        gap: "1rem",
        flexWrap: "wrap",
        fontSize: "0.75rem",
        color: "var(--color-text-muted)",
      }}
    >
      <span>
        {lot.lines.length} line{lot.lines.length === 1 ? "" : "s"} · {quantity} stamp
        {quantity === 1 ? "" : "s"}
      </span>
      {gaps.length > 0 && <span style={{ color: "var(--color-warning)" }}>{gaps.join(", ")}</span>}
      <span style={{ marginLeft: "auto" }}>Catalogue</span>
      <Tooltip
        content={
          lot.catalogUncertain
            ? "Part of this is the cheapest of an unidentified variant — inferred, not recorded."
            : "Catalogue value of what this lot is described as holding."
        }
      >
        <span
          style={{
            fontSize: "0.875rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
            color: lot.catalogUncertain ? "var(--color-text-muted)" : "var(--color-text-primary)",
            fontStyle: lot.catalogUncertain ? "italic" : undefined,
          }}
        >
          {lot.catalogValue === null ? "—" : `${lot.catalogUncertain ? "~" : ""}${lot.catalogValue}`}{" "}
          {lot.currency}
        </span>
      </Tooltip>
      {/* Some of it read from an older catalogue edition (#3070). */}
      {lot.catalogValue !== null && lot.catalogOlderEditionLines > 0 && (
        <StalePriceIcon count={lot.catalogOlderEditionLines} of={lot.catalogPricedLines} unit={["line", "lines"]} />
      )}
      {/* #498 — inline here rather than stacked: the footing is one line of small print, and a
          second line under one figure in it would break the row it shares with the gaps. */}
      <BaseAmount amount={lot.catalogValue} rate={lot.baseRate} baseCurrency={lot.baseCurrency} />
      <Tooltip content="Catalogue value less what this lot costs at the current bid, the seller's premium included. Shipping belongs to the parcel and is added once, above.">
        <span style={{ cursor: "help" }}>Headroom</span>
      </Tooltip>
      <span
        style={{
          fontSize: "0.875rem",
          fontWeight: 600,
          fontVariantNumeric: "tabular-nums",
          color:
            headroom === null
              ? "var(--color-text-muted)"
              : headroom < 0
                ? "var(--color-error)"
                : "var(--color-success)",
        }}
      >
        {lot.headroom ?? "—"} {lot.currency}
      </span>
      <BaseAmount amount={lot.headroom} rate={lot.baseRate} baseCurrency={lot.baseCurrency} />
    </div>
  );
}

interface LotCardProps {
  lot: AuctionLotDetailView;
  lines: AuctionLotLineItem[];
  /** This is the lot the collector arrived here to see (#374) — scrolled into view and flashed
   * **once** (#850). It is provenance, not state: how you got here is true for a second and
   * irrelevant afterwards, so nothing is kept and there is nothing to dismiss. */
  arrived: boolean;
  expanded: boolean;
  byIssue: boolean;
  collectionSlug: string;
  now: Date;
  isPending: boolean;
  ctx: LineCtx;
  onToggle: () => void;
  onStartAdd: () => void;
  /** Open *Fill catalogue values* (#2094) over this lot's unpriced lines. */
  onFillValues: () => void;
  onEditLot: (lot: AuctionLotDetailView) => void;
  onDeleteLot: (lot: AuctionLotDetailView) => void;
  onSetBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetMyBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetMaxBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetBidAndCeiling: (lot: AuctionLotDetailView, myBid: string, maxBid: string) => void;
  onMarkChecked: (lot: AuctionLotDetailView) => void;
  /** Refresh after the row recorded an outcome (#354) — with the sale to ask *settle, close or not
   * now?* about when that close left no lot open (#1954). */
  onChanged: (askToFinish?: AuctionSaleFinishAsk | null) => void;
}

/** One lot as a card: the watchlist row itself as the sticky header, its composition underneath. */
function LotCard({
  lot,
  lines,
  arrived,
  expanded,
  byIssue,
  collectionSlug,
  now,
  isPending,
  ctx,
  onToggle,
  onStartAdd,
  onFillValues,
  onEditLot,
  onDeleteLot,
  onSetBid,
  onSetMyBid,
  onSetMaxBid,
  onSetBidAndCeiling,
  onMarkChecked,
  onChanged,
}: LotCardProps) {
  const { sentinelRef, stuck } = useStuck();
  // A settled lot's figures and contents live on the purchase now (#28).
  const editable = !lot.settled;

  // Bring the lot the collector came here for into view, once. `block: "center"` rather than the
  // default: the card's own header is sticky, so a card scrolled to the top edge would sit under
  // the toolbar it just scrolled past. Through `shared/motion.ts`, which decides gliding or
  // instant from `prefers-reduced-motion` — under that preference the flash holds still instead of
  // fading (#877), and a page smooth-scrolling itself would have been the one piece of motion left
  // (#1022).
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (arrived) scrollIntoView(cardRef.current, { block: "center" });
  }, [arrived]);

  return (
    <div
      ref={cardRef}
      // The arrival, said once and then gone (#850): #158's tint plus a ring that fades out with
      // it. Both are painted outside the box model or onto the card's own surface, so nothing
      // below this card moves either as the flash appears or as it passes — which is the whole
      // point. What replaced a persistent ring and a labelled strip with a ✕: the strip asked the
      // collector to acknowledge how they had got here, which is the interaction budget of
      // something that needs a decision, and the ring implied the state was worth dismissing
      // permanently. It is not state, it is provenance.
      className={arrived ? "arrival-flash" : undefined}
      style={{
        border: "1px solid var(--color-border)",
        borderRadius: "0.75rem",
        overflow: "clip",
        background: "var(--color-bg-elevated)",
      }}
    >
      <div ref={sentinelRef} style={{ height: 0 }} />
      {/* The header **is** the watchlist row — the same figures, the same inline bid editing, the
          same ⋮ — so a bid is refreshed from the parcel screen exactly as it is from the list. */}
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 4,
          boxShadow: stuck ? STUCK_SHADOW : undefined,
          background: "var(--color-bg-elevated)",
        }}
      >
        <AuctionLotRow
          lot={lot}
          collectionSlug={collectionSlug}
          collectionId={ctx.collectionId}
          now={now}
          showSale={false}
          // The parcel has one seller and one platform, both named in the header above.
          showParties={false}
          // The parcel's own screen reads every figure in the base currency too (#498): a card is
          // opened because this is the lot being decided, and that is where "what does that come to
          // in my money" is actually asked of each number rather than of the row as a whole.
          baseAmounts="full"
          isLast
          isPending={isPending}
          expanded={expanded}
          onToggleExpanded={onToggle}
          onEdit={() => onEditLot(lot)}
          onDelete={() => onDeleteLot(lot)}
          onSetBid={(_, value) => onSetBid(lot, value)}
          onSetMyBid={(_, value) => onSetMyBid(lot, value)}
          onSetMaxBid={(_, value) => onSetMaxBid(lot, value)}
          onSetBidAndCeiling={(_, myBid, maxBid) => onSetBidAndCeiling(lot, myBid, maxBid)}
          onMarkChecked={() => onMarkChecked(lot)}
          // On this screen the composition is right below the row, so the row's ⋮ entry and its
          // catalogue cell **open** the card rather than an editor dialog — and only open it, since
          // "show me the contents" collapsing them would be the opposite of what was asked.
          onEditComposition={() => {
            if (!expanded) onToggle();
          }}
          onOutcomeRecorded={onChanged}
        />
      </div>

      {expanded && (
        <div style={{ borderTop: "1px solid var(--color-border)" }}>
          {lot.notStamps ? (
            <div style={MUTED_BOX}>
              Not stamps{lot.notStampsDescription ? ` — ${lot.notStampsDescription}` : ""}. Nothing
              here has a catalogue value; won, it settles into the purchase as an expense.
            </div>
          ) : lines.length === 0 ? (
            <div style={MUTED_BOX}>
              Nothing described yet. Saying what this lot holds is what makes its catalogue value
              computable — and what turns a lot you lose into a usable price record.
            </div>
          ) : (
            <IssueOrFlat
              lines={lines}
              byIssue={byIssue}
              readOnly={!editable}
              canPrice={editable}
              ctx={ctx}
            />
          )}

          {/* A lot marked not stamps (#1624) takes no lines — a line is a stamp. */}
          {editable && !lot.notStamps && (
            <div
              style={{
                padding: "0.625rem 1.25rem",
                borderTop: "1px solid var(--color-border)",
                display: "flex",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              <button
                type="button"
                onClick={onStartAdd}
                style={{
                  padding: "0.375rem 0.75rem",
                  border: "1px dashed var(--color-border-strong)",
                  borderRadius: "0.375rem",
                  background: "none",
                  cursor: "pointer",
                  fontSize: "0.8125rem",
                  fontWeight: 500,
                  color: "var(--color-text-secondary)",
                }}
              >
                + Add line
              </button>
              {/* Over the lot's own lines, in its own order — not the card's filtered and sorted
                  view of them: the values asked for are the lot's, whatever the toolbar shows. */}
              <FillCatalogueValuesButton lines={lot.lines} onClick={onFillValues} />
            </div>
          )}

          {lines.length > 0 && <LotCompositionFooter lot={lot} />}
        </div>
      )}
    </div>
  );
}

interface AuctionLotCardsViewProps {
  collectionId: string;
  collectionSlug: string;
  /** The sale on screen — what the goals' read for its lines is keyed by (#3130). */
  saleId: string;
  /** The parcel's lots, already narrowed by the status chips above — **not** by *not described*,
   * which is this toolbar's own filter and is applied here so its chip can still count what it
   * would hide. */
  lots: AuctionLotDetailView[];
  /** Every lot in the parcel, for the band's *Showing N of M* and for the lot asked for's place. */
  parcelLots: AuctionLotDetailView[];
  /** The lot a `?lot=` link asked for, for as long as the collector stays on the screen — shown
   * whatever the filters say (#1356). Null when the sale was opened on its own, or the link named a
   * lot this sale does not hold (#1015). */
  askedForLotId: string | null;
  /** The whole toolbar's state, owned by the panel so it can live in the address (#1353). */
  view: AuctionSaleView;
  onSetView: (patch: Partial<AuctionSaleView>) => void;
  onClearFilters: () => void;
  areas: CollectionAreaData[];
  issueHeaderById: Record<string, IssueHeader>;
  now: Date;
  isPending: boolean;
  /** The lot the collector arrived to see — `?lot=` in the URL when the screen opened (#374),
   * latched by the panel and released once the flash has run (#850). Null when the sale was
   * opened on its own, and null again a couple of seconds after an arrival. */
  arrivedLotId: string | null;
  /** Refresh the sale after a composition change, or after a lot's outcome — carrying the sale to
   * ask about when that close left no lot open (#1954). */
  onChanged: (askToFinish?: AuctionSaleFinishAsk | null) => void;
  onEditLot: (lot: AuctionLotDetailView) => void;
  onDeleteLot: (lot: AuctionLotDetailView) => void;
  onSetBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetMyBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetMaxBid: (lot: AuctionLotDetailView, value: string) => void;
  onSetBidAndCeiling: (lot: AuctionLotDetailView, myBid: string, maxBid: string) => void;
  onMarkChecked: (lot: AuctionLotDetailView) => void;
}

/**
 * The parcel's lots and their contents, in the purchase-order / offer-detail layout.
 *
 * **Group by Lot** gives a card per lot — the default, because a parcel is a set of lots and each
 * one is bid on separately. Turning it off flattens the whole parcel into one list of stamps, which
 * is how "did I already bid on this stamp somewhere in here" gets answered. **Issue** sub-groups
 * inside whichever of the two is showing, exactly as it does on the other two screens.
 */
export function AuctionLotCardsView({
  collectionId,
  collectionSlug,
  saleId,
  lots,
  parcelLots,
  askedForLotId,
  view,
  onSetView,
  onClearFilters,
  areas,
  issueHeaderById,
  now,
  isPending,
  arrivedLotId,
  onChanged,
  onEditLot,
  onDeleteLot,
  onSetBid,
  onSetMyBid,
  onSetMaxBid,
  onSetBidAndCeiling,
  onMarkChecked,
}: AuctionLotCardsViewProps) {
  const hydrated = useHydrated();
  const { group: primary, byIssue, sortKey, sortDir } = view;

  // Lots are collapsed by default (#382): a sale is read as "what is in this parcel", and a
  // lot's own composition is a second question. The two exceptions the hook covers are the lot
  // this screen was navigated to (#374's `?lot=`) and a lot added while it is open.
  const {
    unpriced: onlyUnpriced,
    noPhoto: onlyNoPhoto,
    unknownVariant: onlyUnknownVariant,
    notDescribed: onlyNotDescribed,
  } = view;
  // *Not described* is the one filter here that hides a whole **lot** (#1353) — a lot with nothing
  // recorded in its composition (#353), which is the worklist of what is left to describe. A lot
  // marked *not stamps* (#1624) has nothing to describe and is never on it.
  const isNotDescribed = (lot: AuctionLotDetailView) => lot.lines.length === 0 && !lot.notStamps;
  const filteredLots = onlyNotDescribed ? lots.filter(isNotDescribed) : lots;
  // **The lot a link asked for is on screen whatever the filters say** (#1356), in its own place in
  // the parcel, and everything else stays narrowed. `exception` is that lot only where the filters
  // would have hidden it — the band names it, and the band's figure stays the filters' own.
  const { lots: shownLots, exception } = withAskedForLot(parcelLots, filteredLots, askedForLotId);

  const expansion = useCardExpansion(
    shownLots.map((l) => l.id),
    arrivedLotId
  );
  const lineFilterActive = onlyUnpriced || onlyNoPhoto || onlyUnknownVariant;
  const matches = (line: AuctionLotLineItem) =>
    (!onlyUnpriced || (line.unpriced && !line.mark)) &&
    (!onlyNoPhoto || line.photos.length === 0) &&
    (!onlyUnknownVariant || line.unknownVariant);

  // The three counts are taken over the lots on screen and **not** over each other, so a chip
  // always says how many it would show rather than how many survive the filters already on — the
  // flat watchlist's facets read the same way. The lot asked for is among them (#1356): a line
  // filter narrows every card on screen, that one's included.
  const allLines = useMemo(() => shownLots.flatMap((lot) => lot.lines), [shownLots]);
  // Missing, not marked (#1615): a line the catalogue gives no price for has nothing to enter.
  const unpricedCount = allLines.filter((l) => l.unpriced && !l.mark).length;
  const noPhotoCount = allLines.filter((l) => l.photos.length === 0).length;
  const unknownVariantCount = allLines.filter((l) => l.unknownVariant).length;
  // Counted before *not described* is applied, for the same reason as the three above, and over
  // the filters' own lots — it is a count of lots, like the band's.
  const notDescribedCount = lots.filter(isNotDescribed).length;

  // What is narrowing the parcel right now, decided by the pure rule in `sale-view-params.ts` so
  // that a control added to this toolbar cannot slip past the band without somebody having said
  // whether it hides anything.
  const narrowings = auctionSaleViewNarrowings(view);
  const narrowed = narrowings.length > 0;

  // Which lot is having a line added or edited. One at a time across the whole screen: two open
  // forms would be two stamp pickers competing for the same "last search" state, and the collector
  // is describing one lot at a time anyway.
  const [draft, setDraft] = useState<{ lotId: string; value: "add" | { line: AuctionLotLineItem } } | null>(
    null
  );
  const [formError, setFormError] = useState<string | undefined>();
  const [pricing, setPricing] = useState<(AuctionLotLineItem & { conditionId: string }) | null>(null);
  const [priceError, setPriceError] = useState<string | undefined>();
  /** Which line's stamp the Valuation dialog is open on (#601). */
  const [valuationStampId, setValuationStampId] = useState<string | null>(null);
  /** Which line's stamp the copies dialog is open on (#2543). */
  const [copiesOf, setCopiesOf] = useState<{ stampId: string; label: string; baseCurrency: string } | null>(
    null
  );
  /** The lot *Fill catalogue values* (#2094) is open on. */
  const [fillingLot, setFillingLot] = useState<AuctionLotDetailView | null>(null);
  const [linePending, startLineTransition] = useTransition();
  // The issue headers the lines are grouped under are the page's own read, so a line of a stamp from
  // an issue not yet in the sale needs the page read again (#2426).
  const router = useRouter();

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  // The band names a tag filter by its tags' names (#1625).
  const { data: tagDictionary } = useCollectionTags(collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  function runLine(
    action: () => Promise<{ status: "success" } | { status: "error"; message: string } | { status: "success"; id: string }>
  ) {
    setFormError(undefined);
    startLineTransition(async () => {
      const result = await action();
      if (result.status === "error") setFormError(result.message);
      else {
        setDraft(null);
        onChanged();
        router.refresh();
      }
    });
  }

  // What the collecting goals say about the lines (#3130): one read for the whole sale, asked
  // again when the set of stamps on its lines changes. Nothing is asked with no active goal.
  const lineStampSignature = useMemo(
    () => [...new Set(parcelLots.flatMap((lot) => lot.lines.map((line) => line.stampId)))].sort().join(","),
    [parcelLots]
  );
  const lineGoals = useLineGoals(collectionId, { kind: "auction-sale", id: saleId }, lineStampSignature);

  const ctx: LineCtx = {
    collectionId,
    goalHints: lineGoals.data,
    areas,
    issueHeaderById,
    primaryVendorByArea,
    vendorMapFor,
    areaNameById,
    onSetPrice: (line) => {
      setPriceError(undefined);
      // A price is entered at one condition, so a line still *MNH or MH* (#1623) is not offered it.
      if (line.conditionId !== null) setPricing({ ...line, conditionId: line.conditionId });
    },
    onShowValuation: (line) => setValuationStampId(line.stampId),
    onOpenCopies: (line) =>
      setCopiesOf({
        stampId: line.stampId,
        label: [line.catalogLabel, line.stampName].filter(Boolean).join(" ") || "Stamp",
        baseCurrency: lots.find((lot) => lot.id === line.auctionLotId)?.baseCurrency ?? line.currency,
      }),
    onEditLine: (line) => {
      setFormError(undefined);
      setDraft({ lotId: line.auctionLotId, value: { line } });
    },
    onDeleteLine: (line) =>
      runLine(async () => {
        const { deleteAuctionLotLineAction } = await import("@/app/actions/auctions");
        return deleteAuctionLotLineAction(collectionId, line.id);
      }),
  };

  function sortLines(lines: AuctionLotLineItem[]): AuctionLotLineItem[] {
    return sortSortableCopies(lines, sortKey, sortDir, primaryVendorByArea, lineAmount);
  }

  const flatLines = useMemo(
    () => sortLines(allLines.filter(matches)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allLines, sortKey, sortDir, primaryVendorByArea, onlyUnpriced, onlyNoPhoto, onlyUnknownVariant]
  );

  return (
    <div>
      {/* Controls — the offer detail's toolbar, over lines instead of copies. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "1.25rem",
          marginBottom: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL}>Group by</span>
          <ToggleChip
            label="Lot"
            on={primary === "lot"}
            onClick={() => onSetView({ group: primary === "lot" ? "none" : "lot" })}
          />
          <span style={{ width: "1px", height: "1rem", background: "var(--color-border)" }} />
          <ToggleChip label="Issue" on={byIssue} onClick={() => onSetView({ byIssue: !byIssue })} />
        </div>

        {(unpricedCount > 0 ||
          noPhotoCount > 0 ||
          unknownVariantCount > 0 ||
          onlyNotDescribed ||
          (primary === "lot" && notDescribedCount > 0) ||
          lineFilterActive) && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL}>Only</span>
            {(unpricedCount > 0 || onlyUnpriced) && (
              <CountFilterChip
                token="error"
                icon="warning"
                    label={`${unpricedCount} unpriced`}
                active={onlyUnpriced}
                onClick={() => onSetView({ unpriced: !onlyUnpriced })}
              />
            )}
            {(noPhotoCount > 0 || onlyNoPhoto) && (
              <CountFilterChip
                token="accent"
                label={`${noPhotoCount} no photo`}
                active={onlyNoPhoto}
                onClick={() => onSetView({ noPhoto: !onlyNoPhoto })}
              />
            )}
            {(unknownVariantCount > 0 || onlyUnknownVariant) && (
              <CountFilterChip
                token="warning"
                label={`~ ${unknownVariantCount} unknown variant`}
                active={onlyUnknownVariant}
                onClick={() => onSetView({ unknownVariant: !onlyUnknownVariant })}
              />
            )}
            {/* **A lot, where its three neighbours are a line** (#1353) — the lots with nothing
                recorded in their composition at all (#353), which is the list of what is still to
                be described. A lot described only in part is not one of them.

                Offered **only while the lots are on screen**, which is why it is guarded on the
                grouping and its neighbours are not: with *Group by → Lot* off the parcel is one
                flat list of stamps, and a lot holding none contributes nothing to it — the filter
                could only ever empty the screen. Switching the grouping off clears it outright
                rather than leaving it latched, in `sale-view-params.ts`. */}
            {primary === "lot" && (notDescribedCount > 0 || onlyNotDescribed) && (
              <CountFilterChip
                token="warning"
                icon="warning"
                label={`${notDescribedCount} not described`}
                active={onlyNotDescribed}
                onClick={() => onSetView({ notDescribed: !onlyNotDescribed })}
              />
            )}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL}>Sort lines</span>
          <select
            aria-label="Sort lines by"
            value={sortKey}
            onChange={(e) => onSetView({ sortKey: e.target.value as CopySortKey })}
            style={{ ...TOOLBAR_CHIP, cursor: "pointer", appearance: "auto", paddingRight: "1.25rem" }}
          >
            {COPY_SORT_KEYS.map((k) => (
              <option key={k} value={k}>
                {COPY_SORT_LABELS[k]}
              </option>
            ))}
          </select>
          <Tooltip
            content={
              sortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"
            }
          >
            <button
              type="button"
              onClick={() => onSetView({ sortDir: sortDir === "asc" ? "desc" : "asc" })}
              aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}`}
              style={{ ...TOOLBAR_CHIP, cursor: "pointer", fontWeight: 600 }}
            >
              {sortDir === "asc" ? "↑ Asc" : "↓ Desc"}
            </button>
          </Tooltip>
        </div>

        {primary === "lot" && shownLots.length > 0 && (
          <button
            type="button"
            onClick={expansion.toggleAll}
            style={{ ...TOOLBAR_CHIP, cursor: "pointer", marginLeft: "auto" }}
          >
            {expansion.allExpanded ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {/* **A narrowed parcel says so, and clears in one press** (#1353) — the flat watchlist's band
          (#1018), one level down and for the same reason: now that the toolbar comes back as it was
          left, a filter the collector has forgotten setting would otherwise read as lots that have
          disappeared. Absent when nothing is narrowing, rather than permanently drawn saying "no
          filters"; it arrives as a whole row below the controls, so it reflows nothing under the
          pointer, and the clear lives in it because it only matters while it is up. */}
      {narrowed && (
        <div style={{ ...LIST_BANNER_STYLE, marginBottom: "0.75rem" }}>
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-primary)" }}>
            {/* Counted only where a filter actually takes lots off the screen. With the three line
                filters alone every lot is still there, and *Showing 12 of 12 lots* would be a true
                figure about the one unit they did not touch. */}
            {auctionSaleViewNarrowsLots(view) ? (
              <>
                Showing <strong>{filteredLots.length}</strong> of {parcelLots.length} lot
                {parcelLots.length === 1 ? "" : "s"} —{" "}
              </>
            ) : (
              <>This view is narrowed — </>
            )}
            {narrowings.map((n) => narrowingLabel(n, view, tagDictionary ?? [])).join(" · ")}
            {/* The lot a link asked for, named beside the figure rather than counted into it
                (#1356): counted in, clearing the filters would move the figure in a direction the
                collector does not expect. */}
            {exception && (
              <>
                {" "}
                — plus the lot you opened, which the filters would hide
              </>
            )}
          </span>
          <button
            type="button"
            onClick={onClearFilters}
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

      {primary === "lot" ? (
        shownLots.length === 0 ? (
          <div
            style={{
              border: "1px solid var(--color-border)",
              borderRadius: "0.75rem",
              background: "var(--color-bg-elevated)",
              padding: "2rem",
              color: "var(--color-text-muted)",
              fontSize: "0.9375rem",
            }}
          >
            No lots in this parcel match that filter.
          </div>
        ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {shownLots.map((lot) => (
            <LotCard
              key={lot.id}
              lot={lot}
              lines={sortLines(lot.lines.filter(matches))}
              // Only once the preferences have been read: the scroll happens on the effect this
              // flag fires, and running it against a not-yet-laid-out list would land nowhere.
              arrived={hydrated && lot.id === arrivedLotId}
              // Held closed until the view preferences have been read, so the deep-linked lot
              // does not flash open before the list around it has settled.
              expanded={hydrated && expansion.isExpanded(lot.id)}
              byIssue={byIssue}
              collectionSlug={collectionSlug}
              now={now}
              isPending={isPending || linePending}
              ctx={ctx}
              onToggle={() => expansion.toggle(lot.id)}
              onStartAdd={() => {
                setFormError(undefined);
                setDraft({ lotId: lot.id, value: "add" });
              }}
              onFillValues={() => setFillingLot(lot)}
              onEditLot={onEditLot}
              onDeleteLot={onDeleteLot}
              onSetBid={onSetBid}
              onSetMyBid={onSetMyBid}
              onSetMaxBid={onSetMaxBid}
              onSetBidAndCeiling={onSetBidAndCeiling}
              onMarkChecked={onMarkChecked}
              onChanged={onChanged}
            />
          ))}
        </div>
        )
      ) : (
        <div
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            overflow: "clip",
            background: "var(--color-bg-elevated)",
          }}
        >
          {flatLines.length === 0 ? (
            <div style={MUTED_BOX}>
              {lineFilterActive
                ? "No lines match the filter."
                : "Nothing described in this parcel yet. Group by lot to start."}
            </div>
          ) : (
            /* Parcel-wide: the ⋮ is off because the edit form lives in a lot's card, which is not
               on screen here — but a missing catalogue value can still be filled in, since that is
               a dialog and this is exactly the view one sweeps the gaps from. */
            <IssueOrFlat lines={flatLines} byIssue={byIssue} readOnly canPrice ctx={ctx} />
          )}
        </div>
      )}

      {/* Entering a line is two modals: the stamp browser, then this. Rendered once for the whole
          screen — the collector describes one lot at a time, and two open pickers would compete for
          the same remembered search. */}
      {draft && (
        <AuctionLotLineDialog
          key={draft.value === "add" ? `add:${draft.lotId}` : draft.value.line.id}
          collectionId={collectionId}
          areas={areas}
          line={draft.value === "add" ? undefined : draft.value.line}
          vendorMapFor={vendorMapFor}
          primaryVendorByArea={primaryVendorByArea}
          isPending={linePending}
          error={formError}
          onClose={() => {
            if (linePending) return;
            setDraft(null);
            setFormError(undefined);
          }}
          onSubmit={(raw) => {
            const target = draft;
            runLine(async () => {
              const actions = await import("@/app/actions/auctions");
              return target.value !== "add"
                ? actions.updateAuctionLotLineAction(collectionId, target.value.line.id, raw)
                : actions.createAuctionLotLineAction(collectionId, target.lotId, raw);
            });
          }}
        />
      )}

      {/* Quick-add of a missing catalogue value, through the shared dialog over a
          `QuickPriceSubject` — a lot line is a stamp × condition, which satisfies that shape. */}
      {pricing && (
        <QuickPriceDialog
          subject={{
            stampId: pricing.stampId,
            stampName: pricing.stampName,
            issueName: pricing.issueName,
            issueYear: pricing.issueYear,
            conditionId: pricing.conditionId,
            conditionAbbreviation: pricing.conditionAbbreviation,
            // The certificate the line names — price matching is strict, so a value entered here
            // has to be recorded at the same level the line is described at.
            certificateStatusId: pricing.certificateStatusId,
            certificateStatusName: pricing.certificateStatusName,
            formatId: pricing.formatId,
            formatAbbreviation: pricing.formatAbbreviation,
            catalogNumbers: pricing.catalogNumbers,
            photos: pricing.photos,
          }}
          collectionId={collectionId}
          areaName={pricing.areaId ? (areaNameById.get(pricing.areaId) ?? null) : null}
          primaryVendorId={pricing.areaId ? (primaryVendorByArea.get(pricing.areaId) ?? null) : null}
          vendorMap={vendorMapFor(pricing.areaId, pricing.issueId)}
          isPending={linePending}
          error={priceError}
          onClose={() => {
            if (!linePending) setPricing(null);
          }}
          onVariantsSaved={() => {
            setPricing(null);
            setPriceError(undefined);
            onChanged();
          }}
          onSubmit={(entries) => {
            const line = pricing;
            setPriceError(undefined);
            startLineTransition(async () => {
              const { quickSetCatalogPricesAction } = await import("@/app/actions/stamps");
              // The single's row, whatever format the line is for — see the lines dialog's own
              // note; a format row is the stamp editor's business (#343).
              const result = await quickSetCatalogPricesAction(
                collectionId,
                line.stampId,
                line.conditionId,
                line.certificateStatusId,
                entries
              );
              if (result.status === "error") setPriceError(result.message);
              else {
                setPricing(null);
                onChanged();
              }
            });
          }}
        />
      )}

      {fillingLot && (
        <AuctionLotCatalogValuesDialog
          collectionId={collectionId}
          lines={fillingLot.lines}
          areaNameById={areaNameById}
          primaryVendorByArea={primaryVendorByArea}
          vendorMapFor={vendorMapFor}
          onClose={() => setFillingLot(null)}
          onSaved={() => onChanged()}
        />
      )}

      {/* What the market has paid for this stamp, what the catalogue asks and what this collection
          paid — the read-only window every other list reaches (#114), opened here while a ceiling
          is being decided (#601). */}
      {valuationStampId && (
        <PriceDetailsDialog
          target={{ kind: "stamp", collectionId, stampId: valuationStampId }}
          onClose={() => setValuationStampId(null)}
        />
      )}

      {/* The copies of a line's stamp, from its *held* chip (#2543) — the read-only copies window the
          copy-count badge opens (#721). */}
      {copiesOf && (
        <InventoryPopupDialog
          collectionId={collectionId}
          areas={areas}
          baseCurrency={copiesOf.baseCurrency}
          target={{ kind: "stamp", stampId: copiesOf.stampId, label: copiesOf.label }}
          onClose={() => setCopiesOf(null)}
        />
      )}
    </div>
  );
}

/** A count filter chip, tinted by semantic token — the offer view's, so the two read alike. */
function CountFilterChip({
  token,
  label,
  icon,
  active,
  onClick,
}: {
  token: string;
  label: string;
  /** Marker for the chip, drawn ahead of the label (#459) — the old label text carried a glyph. */
  icon?: IconName;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        ...TOOLBAR_CHIP,
        color: `var(--color-${token})`,
        borderColor: `var(--color-${token}-border, var(--color-border))`,
        background: `var(--color-${token}-soft, var(--color-bg-page))`,
        cursor: "pointer",
        fontWeight: active ? 700 : 500,
        boxShadow: active ? `0 0 0 1px var(--color-${token})` : undefined,
      }}
    >
      {icon && <Icon name={icon} size="xs" />} {label}
    </button>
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
