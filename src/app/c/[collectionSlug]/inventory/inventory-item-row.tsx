"use client";

import { CatalogPriceMarkText } from "@/app/c/[collectionSlug]/shared/catalog-price-mark-text";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  formatIssuedDate,
  moneyPrimaryText,
  moneySecondaryText,
  type MoneyLike,
} from "@/app/stamp-display";
import type {
  CandidateStamp,
  CarriedStamp,
  ItemIssueRef,
  ItemListItem,
} from "@/lib/holdings/copy-list";
import { copyIssues } from "@/lib/copy-issue-filter";
import { issueGroupLabel } from "@/lib/issue-groups";
import type { CopyValuation } from "@/lib/valuation";
import { pieceValueTitle } from "@/lib/piece-value-words";
import { resolveCostBasis } from "@/lib/cost-basis";
import {
  COST_ESTIMATE_HINT,
  COST_ESTIMATE_STYLE,
  costPendingHint,
} from "@/app/c/[collectionSlug]/shared/cost-estimate-text";
import { deliveryStateLabel, deliveryStateToken, isDelivered } from "@/lib/delivery-state";
import { describeDisposal, disposalReasonLabel, disposalReasonToken } from "@/lib/disposal";
import { formatItemNo } from "@/lib/item-number";
import type { AreaCatalogEntry, CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import {
  STAMP_PRIMARY_CHIP,
  STAMP_SECONDARY_CHIP,
  PRICE_MAIN,
  PRICE_CONVERTED,
} from "@/app/c/[collectionSlug]/shared/chip-styles";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { IssueFormatChip } from "@/app/c/[collectionSlug]/shared/issue-format-chip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { useRecordHref } from "@/app/c/[collectionSlug]/shared/use-record-href";
import { ROW_OPEN_STYLE, RowTitleLink, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import { usePriceDetailsAction } from "@/app/c/[collectionSlug]/shared/use-price-details-action";
import {
  RowQuickActions,
  pickRowActions,
} from "@/app/c/[collectionSlug]/shared/row-quick-actions";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { FaultReductionMark } from "@/app/c/[collectionSlug]/shared/fault-reduction-mark";
import { faultReductionHint } from "@/lib/fault-reduction";
import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { ValueModifierMark } from "@/app/c/[collectionSlug]/shared/value-modifier-mark";
import { valueModifierHint } from "@/lib/value-modifier";
import {
  ColnectChip,
  colnectSearchQueryFor,
} from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { copyPicture } from "@/app/c/[collectionSlug]/shared/colnect-photo-panel";
import { SubtypeChip } from "@/app/c/[collectionSlug]/shared/subtype-chip";
import { TagChips } from "@/app/c/[collectionSlug]/shared/tag-chip";
import { CopyApiReviewChip } from "@/app/c/[collectionSlug]/shared/copy-api-review-chip";
import { FaultChips } from "@/app/c/[collectionSlug]/shared/fault-chip";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { GoalMark } from "@/app/c/[collectionSlug]/goals/goal-mark";
import { buildAreaPath } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { buildLocationPath } from "@/app/c/[collectionSlug]/shared/location-helpers";
import { usePlatforms } from "@/app/c/[collectionSlug]/shared/use-platforms";
import { PhotoThumb } from "./photo-thumb";
import { openOfferChip, openOfferHint, type OwnOffers } from "@/lib/copy-open-offers";
import type { OfferState } from "@/lib/offer-rules";
import { offerStateTint } from "@/app/c/[collectionSlug]/offers/offer-badges";
import { OffersPopupDialog } from "@/app/c/[collectionSlug]/offers/offers-popup-dialog";
import { Icon } from "@/app/icons";

/** The neutral row chip, shared with every other list that draws one (see `chip-styles.ts`). */
const CHIP = ROW_CHIP;

/** A soft-tinted chip so each disposition is visually distinct without being
 * loud: a pale, theme-aware background with colored text and border. */
function dispositionChip(token: string): React.CSSProperties {
  return {
    ...CHIP,
    color: `var(--color-disposition-${token})`,
    borderColor: `var(--color-disposition-${token}-border)`,
    background: `var(--color-disposition-${token}-soft)`,
  };
}

/** Delivery-state chip (#272), tinted from the shared vocabulary the same way a disposition is.
 * `muted` (a value outside the vocabulary) falls back to the plain chip. */
function deliveryChipStyle(state: string): React.CSSProperties {
  const token = deliveryStateToken(state);
  if (token === "muted") return CHIP;
  return {
    ...CHIP,
    color: `var(--color-${token})`,
    borderColor: `var(--color-${token}-border, var(--color-border))`,
    background: `var(--color-${token}-soft, var(--color-bg-page))`,
  };
}

/** Disposal chip (#394/#395), tinted exactly as a delivery-state chip is — the two are sibling
 * axes and a collector reads them in the same glance. */
function disposalChipStyle(reason: string | null): React.CSSProperties {
  const token = reason ? disposalReasonToken(reason) : "error";
  if (token === "muted") return CHIP;
  return {
    ...CHIP,
    color: `var(--color-${token})`,
    borderColor: `var(--color-${token}-border, var(--color-border))`,
    background: `var(--color-${token}-soft, var(--color-bg-page))`,
  };
}

/** Sold chip (#393), tinted like its sibling axes. `success` rather than the disposal chip's error
 * tint: a copy that sold left the collection the way it was meant to — the chip states an outcome,
 * it does not raise an alarm. */
/**
 * The *Several stamps* chip (#748), tinted in the accent the copy's own screen draws it in (#746) —
 * the same flag from the same test (`multiStamp`), so the list and the page cannot disagree about
 * which pieces are carriers. Its hover is the page's sentence, word for word.
 */
const MULTI_STAMP_CHIP: React.CSSProperties = {
  ...CHIP,
  color: "var(--color-accent)",
  borderColor: "var(--color-accent)",
  background: "var(--color-accent-soft)",
};

const MULTI_STAMP_HINT =
  "This piece carries more than one stamp, so it is a copy of none of them: it counts towards no stamp. It is still an ordinary copy for offers, sales, trades and storage.";

const CARRIED_DETAIL: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

/**
 * Every stamp a multi-stamp copy carries, in the collector's order (#748) — the numbers themselves,
 * never a count: a piece that carries a stamp is not hidden behind one.
 *
 * **Every entry equal**, the leading one included, each drawn in the primary chip. ADR-0044 §3 is
 * symmetric, and a row that set the first number in the heavy chip and the rest in the light one
 * would be drawing the asymmetry the rule removes. Each is resolved against **its own** area and
 * issue, because a cover can carry stamps from two countries; the vendor maps are read here, in a
 * component only a carrier renders, so an ordinary row pays nothing for it.
 */
function CarriedStampChips({
  collectionId,
  areas,
  stamps,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  stamps: CarriedStamp[];
}) {
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  return (
    <>
      <Tooltip content={MULTI_STAMP_HINT}>
        <span style={MULTI_STAMP_CHIP}>Several stamps</span>
      </Tooltip>
      {stamps.map((entry, idx) => {
        const vendorMap = vendorMapFor(entry.areaId, entry.issueId);
        const primaryVendorId = entry.areaId ? primaryVendorByArea.get(entry.areaId) : undefined;
        const number =
          entry.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ??
          entry.catalogNumbers[0] ??
          null;
        return (
          // Keyed by position as well: one carrier may hold the same stamp as a single and as a block.
          <span
            key={`${entry.stampId}-${idx}`}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}
          >
            {number ? (
              <CatalogNumberChip
                number={number.number}
                vendor={vendorMap.get(number.catalogVendorId)}
                style={STAMP_PRIMARY_CHIP}
                tooltip={entry.stampName ?? undefined}
              />
            ) : (
              <span style={CARRIED_DETAIL}>{entry.stampName ?? "(stamp)"}</span>
            )}
            <IssueFormatChip collectionId={collectionId} issueFormatId={entry.issueFormatId} />
            {/* The component's own format and how many of it — quiet at their defaults, a single
                once, exactly as the copy's own screen spells them. */}
            {entry.formatAbbreviation && (
              <Tooltip content={entry.formatName ?? "Format"}>
                <span style={CARRIED_DETAIL}>{entry.formatAbbreviation}</span>
              </Tooltip>
            )}
            {entry.quantity > 1 && <span style={CARRIED_DETAIL}>×{entry.quantity}</span>}
          </span>
        );
      })}
    </>
  );
}

/**
 * The stamps a copy **might be** (#1651, ADR-0065) — *123aI or 123bI* — drawn where an ordinary
 * copy's own numbers go, each resolved against its own area and issue (the candidates may lie in
 * several), joined by *or*, and marked *variant to settle* as an umbrella copy is marked *unknown
 * variant*. The set's pointer is not drawn: it is where the copy is filed, not what it is.
 */
function CandidateStampChips({
  collectionId,
  areas,
  stamps,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  stamps: CandidateStamp[];
}) {
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  return (
    <>
      {stamps.map((entry, idx) => {
        const vendorMap = vendorMapFor(entry.areaId, entry.issueId);
        const primaryVendorId = entry.areaId ? primaryVendorByArea.get(entry.areaId) : undefined;
        const number =
          entry.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ??
          entry.catalogNumbers[0] ??
          null;
        return (
          <span key={entry.stampId} style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
            {idx > 0 && <span style={CARRIED_DETAIL}>or</span>}
            {number ? (
              <CatalogNumberChip
                number={number.number}
                vendor={vendorMap.get(number.catalogVendorId)}
                style={STAMP_PRIMARY_CHIP}
                tooltip={entry.stampName ?? undefined}
              />
            ) : (
              <span style={CARRIED_DETAIL}>{entry.stampName ?? "(stamp)"}</span>
            )}
          </span>
        );
      })}
      <Tooltip content="This copy is one of these stamps — which one has still to be settled. It is valued and offered at the cheapest.">
        <span
          style={{ ...CHIP, color: "var(--color-warning)", borderColor: "var(--color-warning-border, var(--color-border))" }}
        >
          variant to settle
        </span>
      </Tooltip>
    </>
  );
}

function soldChipStyle(): React.CSSProperties {
  return {
    ...CHIP,
    color: "var(--color-success)",
    borderColor: "var(--color-success-border)",
    background: "var(--color-success-soft)",
  };
}

/** The open-offer chip (#2337), in the colours the offer's own state chip is drawn in. */
function openOfferChipStyle(state: OfferState): React.CSSProperties {
  const tint = offerStateTint(state);
  return {
    ...CHIP,
    color: tint.color,
    borderColor: tint.border,
    background: tint.background,
    cursor: "pointer",
  };
}

const DISPOSITIONS = [
  { key: "inCollection", label: "In collection", token: "collection" },
  { key: "forSale", label: "For sale", token: "sale" },
  { key: "forTrade", label: "For trade", token: "trade" },
] as const;

const META: React.CSSProperties = {
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

/** Internal copy number (#268). Monospaced with tabular digits, plain as every internal number is
 * (#2096), and muted because it identifies the row rather than describing the stamp. */
const ITEM_NO_CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontVariantNumeric: "tabular-nums",
  fontFamily: "monospace",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

/** Storage location chip (#56): muted breadcrumb of the location path plus an optional
 * in-location ref, truncated so a deep path doesn't blow out the row. */
const LOCATION_CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "18rem",
};

/** Muted breadcrumb chip for the stamp's area path (mirrors the stamps list). */
const AREA_CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  background: "var(--color-bg-page)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.25rem",
  padding: "0.1rem 0.4rem",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "20rem",
  flexShrink: 0,
};

/** Muted date/issue line (mirrors the stamps list). */
const META_INLINE: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

/** Catalog valuation (ADR-0007 §7). Uncertain values (unknown variant, valued at the lowest child
 * price) are prefixed `~` and muted; unpriced ones show `—`; a price in a currency with no base
 * rate falls back to its own currency. Takes the valuation rather than the copy, so a duplicate
 * group's shared per-copy figure renders identically to a row's (#372). */
export function CopyValue({
  value: v,
  baseCurrency,
  carrier = false,
  onSetPrice,
}: {
  value: CopyValuation;
  baseCurrency: string;
  /** The copy is a piece (#2359), so its figure is computed by its valuation method rather than one
   *  catalogue price — and an unpriced one points at the prices the method reads, not at one cell. */
  carrier?: boolean;
  /** When provided, the value area becomes an inline catalog-price editor (#121): a
   * "+ price" link when unpriced, and a click-to-edit affordance when priced. */
  onSetPrice?: () => void;
}) {
  // The catalogue gives no price here (#1615): said, never asked for.
  if (v.unpriced && v.mark) {
    return <CatalogPriceMarkText mark={v.mark} rolledUp={v.uncertain} align="end" />;
  }
  if (v.unpriced) {
    if (onSetPrice) {
      return (
        <Tooltip
          content={
            carrier
              ? "No price this piece's valuation method reads is recorded — open its valuation to see which"
              : "Set the catalog value for this condition on the primary catalog"
          }
        >
          <button
            type="button"
            onClick={onSetPrice}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              cursor: "pointer",
              color: "var(--color-accent)",
              fontSize: "0.8125rem",
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {carrier ? "+ prices" : "+ catalog value"}
          </button>
        </Tooltip>
      );
    }
    return (
      <Tooltip
        content={
          carrier
            ? "No price this piece's valuation method reads is recorded."
            : "No catalog price recorded for this condition."
        }
      >
        <span style={{ ...META, fontVariantNumeric: "tabular-nums" }}>—</span>
      </Tooltip>
    );
  }
  // Display the catalog price the same way as the issue list (#244): the base-currency
  // value as the emphasised primary (prefixed `≈` when converted), with the original
  // catalog currency as a muted secondary when it differs. A price in a currency with no
  // base rate falls back to showing just its own currency.
  const money: MoneyLike = {
    amount: v.amount!,
    currency: v.currency!,
    convertedAmount: v.currency === baseCurrency ? null : v.baseAmountDisplay,
    baseCurrency,
  };
  const primaryText = moneyPrimaryText(money);
  const secondaryText = moneySecondaryText(money);
  const noRate = v.currency !== baseCurrency && v.baseAmountDisplay == null;
  const valueTitle = v.piece
    ? pieceValueTitle(v.piece)
    : v.uncertain
      ? "Estimated from the lowest child-variant price — the specific variant isn't identified yet."
      : noRate
        ? `Catalog value (no ${baseCurrency} rate available)`
        : "Catalog value";
  // Lowered for the copy's faults (#1560): the hover names the full figure, in the currency the
  // figure itself is printed in.
  const reduction = v.faultReduction;
  // Adjusted by the copy's value modifier (#2357), before the faults: the hover names the catalogue
  // figure in the catalogue's own currency, the modifier and its note.
  const modifier = v.valueModifier;
  const title = [
    valueTitle,
    modifier ? valueModifierHint(modifier.fullAmount, v.currency, modifier) : null,
    reduction
      ? `full ${faultReductionHint(
          reduction.fullBaseAmountDisplay ?? reduction.fullAmount,
          reduction.fullBaseAmountDisplay ? baseCurrency : v.currency,
          reduction.percent
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(" — ");
  const inner = (
    <span
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        gap: "0.35rem",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {modifier && <ValueModifierMark modifier={modifier} currency={v.currency} />}
      {reduction && <FaultReductionMark percent={reduction.percent} />}
      {v.uncertain && <span style={{ ...PRICE_MAIN, color: "var(--color-text-muted)" }}>~</span>}
      {secondaryText && <span style={PRICE_CONVERTED}>{secondaryText}</span>}
      <span
        style={
          v.uncertain
            ? { ...PRICE_MAIN, color: "var(--color-text-muted)", fontStyle: "italic" }
            : PRICE_MAIN
        }
      >
        {primaryText}
      </span>
    </span>
  );
  const value = onSetPrice ? (
    <Tooltip content={`${title} — click to edit`} align="end">
      <button
        type="button"
        onClick={onSetPrice}
        style={{
          background: "none",
          border: "none",
          padding: 0,
          cursor: "pointer",
          textDecoration: "underline dotted",
          textUnderlineOffset: "0.2em",
        }}
      >
        {inner}
      </button>
    </Tooltip>
  ) : (
    <Tooltip content={title} align="end">
      {inner}
    </Tooltip>
  );
  // Read from an older catalogue edition (#3070): the stamps list's marker, beside the figure and
  // outside its hover so the two tooltips never nest.
  if (!v.olderEdition) return value;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
      {value}
      <StalePriceIcon />
    </span>
  );
}

/** Acquisition cost-basis of a copy (ADR-0009, #123), resolved through the shared
 * `resolveCostBasis` accessor: a frozen base-currency amount, the **estimated** cost while
 * the owning lot is still open (#1696) or a pending marker where there is none, or nothing at all for copies with no cost-basis (added by
 * hand, or dropped from a lot). This is the general-purpose read-only surface; the lot
 * intake screen renders its own editable cost chip. */
function CostBasisChip({ item, baseCurrency }: { item: ItemListItem; baseCurrency: string }) {
  const cb = resolveCostBasis(item);
  if (cb.state === "known") {
    return (
      <Tooltip content="What this copy cost you (base currency), frozen when its purchase lot closed.">
        <span style={{ ...CHIP, fontVariantNumeric: "tabular-nums" }}>
          cost {cb.amount} {baseCurrency}
        </span>
      </Tooltip>
    );
  }
  if (cb.state === "pending") {
    // The estimate its purchase order shows (#1696), marked as one; *pending* only where there is
    // none to show, with the reason.
    if (item.costEstimate != null) {
      return (
        <Tooltip content={COST_ESTIMATE_HINT}>
          <span style={{ ...CHIP, ...COST_ESTIMATE_STYLE }}>
            ~{item.costEstimate} {baseCurrency}
          </span>
        </Tooltip>
      );
    }
    return (
      <Tooltip content={costPendingHint(item.costEstimateGap)}>
        <span style={{ ...CHIP, color: "var(--color-text-muted)", fontStyle: "italic" }}>
          cost pending
        </span>
      </Tooltip>
    );
  }
  return null;
}

interface InventoryItemRowProps {
  /** Owning collection, for building collection-scoped photo URLs (#112). */
  collectionId: string;
  item: ItemListItem;
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  primaryVendorId: string | null;
  vendorMap: Map<string, AreaCatalogEntry>;
  isLast: boolean;
  /** Read-only mode hides the row actions (used by the inventory popup, #110). */
  readOnly?: boolean;
  /** A click on the row opens the copy's own page (#1591). Off unless asked for, because the row is
   *  also drawn inside pickers, where a click on it **chooses** the copy — and a picker that
   *  navigated away mid-pick would lose the pick. Every screen that lists copies to be read turns
   *  it on. */
  opensPage?: boolean;
  /** Replace the default edit/identify/history/delete menu with a custom action set
   * (used by the lot intake view, which offers "Remove from lot", #121). */
  actionsOverride?: RowAction[];
  /** Which of the row's actions are promoted onto it as icons, by key — the Copies list's
   * vocabulary when absent. For a screen whose menu is wider than what it repeats: the offer's sets
   * (#1382) put five entries in the menu and keep the two icons they had. */
  promote?: readonly string[];
  /** Extra chips appended to the last (condition/disposition) line — e.g. the lot
   * delivery state and cost-basis on the intake screen (#121). */
  trailingChips?: ReactNode;
  /** Drawn instead of the stamp's goal mark — the purchase screen's *now → with this copy* chip
   *  (#3391). */
  goalMark?: ReactNode;
  /** A figure drawn just before the catalogue value, at the right of the catalog line — the Lot
   *  builder's per-copy cost (#1746), which is read against that value. */
  valueAside?: ReactNode;
  /** How the value and `valueAside` sit on the catalogue line: on one text baseline (the default,
   *  for a figure beside the value), or centred — for buttons beside it, where the baseline puts
   *  the value at the top of the line (Sort mode, #3385). */
  valueAlign?: "baseline" | "center";
  /** Tint the row background to flag it (e.g. a copy blocking a lot close, #121). */
  highlight?: boolean;
  /** Which tone the tint takes. `error` is the original and stays the default — a copy blocking a
   *  lot close is a fault. `accent` is for a row singled out without anything being wrong with it,
   *  which is what the partner's requested copy is (#658): the collector is comparing pictures down
   *  a column and needs to know which one is the one in question, not to be told off about it.
   *  `warning` is a row worth a second look before going on — a stamp a new offer holds twice
   *  (#1793), which may be meant. */
  highlightTone?: "error" | "accent" | "warning";
  /** When provided, the catalog-value area becomes an inline price editor (#121). */
  onSetCatalogPrice?: () => void;
  /** When provided, the location chip becomes a button (with an "＋ location" affordance when
   * none is set) that opens a location picker — inline filing during lot sorting (#121). */
  onSetLocation?: () => void;
  /** Suppress the built-in disposition chips — the lot view renders its own interactive
   * disposition editor in `trailingChips` instead (#121). */
  hideDispositions?: boolean;
  /** Suppress the built-in delivery-state chip (#272), for the same reason as
   * `hideDispositions`: the lot intake screen renders an editable delivery control of its
   * own in `trailingChips` and would otherwise show the state twice. */
  hideDeliveryState?: boolean;
  /** Show the copy's acquisition cost-basis chip (#123). On by default for the general
   * copy views (Copies list, inventory popup); the lot intake screen leaves it off because
   * it renders its own live/frozen cost chip in `trailingChips`. */
  showCostBasis?: boolean;
  onEdit?: (item: ItemListItem) => void;
  /** When provided, adds an "Edit stamp" menu entry that opens the shared stamp edit
   * dialog for the copy's underlying stamp (name, catalog numbers, prices) (#243). */
  onEditStamp?: (item: ItemListItem) => void;
  onIdentify?: (item: ItemListItem) => void;
  onViewHistory?: (item: ItemListItem) => void;
  onDelete?: (item: ItemListItem) => void;
  /** When provided, adds an "Add to offer" menu entry — shown only for a *for sale*, delivered
   * copy (the copies eligible to list, mirroring the compose picker's eligibility) (#188). */
  onAddToOffer?: (item: ItemListItem) => void;
  /** When provided, adds an "Add to new offer" menu entry beside "Add to offer" (same eligibility),
   * jumping straight into offer creation seeded with this copy, skipping the picker (#277). */
  onAddToNewOffer?: (item: ItemListItem) => void;
  /** Set while quick offer mode is armed (#537): the entry above creates the offer outright rather
   * than opening the create dialog, so it says so. */
  quickOffer?: { platformName: string };
  /** When provided, adds a "Go to purchase" menu entry on a copy that came from a purchase order
   * (#387). Shown **only** when the copy has one: a copy entered by hand was never bought through
   * an order, so there is no precondition to explain — nothing on the row promises otherwise.
   *
   * It hands back the **address** rather than performing the navigation (#557), so the entry — and
   * the icon it is promoted to — is a real link the browser can open in a new tab. The copy row is
   * rendered from eight screens and none of them knows this route; each simply builds it. */
  purchaseHref?: (item: ItemListItem) => string | null;
  /** When provided, adds a "View offers" menu entry opening the read-only popup of every offer
   * referencing this copy (#276). Unconditional — a sold copy's past listings are as much the
   * question as a live one's, and the row carries no offer count to hide it by. */
  onViewOffers?: (item: ItemListItem) => void;
  /** The offer, or the lots, of the screen the row is drawn on (#2337) — an offer's own sets and its
   *  *Add set*, a proposal's or a post's pickers. The open-offer chip never names them: the copy being
   *  in them is what that screen is editing. */
  ownOffers?: OwnOffers;
  /** When provided, adds *Show this issue's copies* (#2308) — one entry per issue the copy carries,
   * also on the row as an icon — narrowing the Copies list to that issue in place of its search. */
  onShowIssueCopies?: (issue: ItemIssueRef) => void;
  /** When provided, adds the disposal entry (#395): *No longer held* on a copy still in hand, and
   * *Mark as held again* on one already disposed of. The two are one prop because they are one
   * axis — the row is always in exactly one of the two states. */
  onDispose?: (item: ItemListItem) => void;
  onRestore?: (item: ItemListItem) => void;
  /** When provided, adds *Replaces…* and *Replaced by…* (#1936) on a held copy of one stamp. */
  onRecordReplacement?: (item: ItemListItem, side: "new" | "old") => void;
  /** The platform the list is currently working through (#506) — the one named by the *Not offered
   * on X* / *Excluded from X* filter. It is what makes a one-click row entry possible at all: a
   * decision is always about one platform, and with none in scope the copy form is where the whole
   * set is edited. Null when no platform is picked, and the entry is then simply absent. */
  exclusionPlatform?: { id: string; name: string } | null;
  /** Set aside this copy from {@link exclusionPlatform}, or bring it back (#506). */
  onSetPlatformExclusion?: (item: ItemListItem, platformId: string, excluded: boolean) => void;
}

export function InventoryItemRow({
  collectionId,
  item,
  areas,
  locations,
  baseCurrency,
  primaryVendorId,
  vendorMap,
  isLast,
  readOnly = false,
  opensPage = false,
  actionsOverride,
  promote,
  trailingChips,
  valueAside,
  valueAlign = "baseline",
  highlight = false,
  highlightTone = "error",
  onSetCatalogPrice,
  onSetLocation,
  hideDispositions = false,
  hideDeliveryState = false,
  goalMark,
  showCostBasis = false,
  onEdit,
  onEditStamp,
  onIdentify,
  onViewHistory,
  onDelete,
  onAddToOffer,
  onAddToNewOffer,
  quickOffer,
  onViewOffers,
  ownOffers,
  onShowIssueCopies,
  purchaseHref,
  onDispose,
  onRestore,
  onRecordReplacement,
  exclusionPlatform,
  onSetPlatformExclusion,
}: InventoryItemRowProps) {
  const [hovered, setHovered] = useState(false);
  // The open offers the copy is in, outside the screen's own (#2337), and the View offers popup its
  // chip opens. The popup is the row's own rather than the screen's `onViewOffers`, because the chip
  // is on every surface that draws a copy, and most of them — the pickers — have no popup of their own.
  const offerChip = openOfferChip(item.openOffers, ownOffers);
  const [offersOpen, setOffersOpen] = useState(false);

  const primaryCN = primaryVendorId
    ? (item.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ?? null)
    : null;
  const secondaryCNs = item.catalogNumbers.filter(
    (cn) => cn.catalogVendorId !== primaryVendorId
  );
  const hasCatalog = item.catalogNumbers.length > 0;

  const areaPath = buildAreaPath(areas, item.areaId);
  // A multi-stamp copy is described by **all** its stamps (#748), so the row names every one of them
  // and drops the facts that belong to one stamp alone — its issue date and its series — rather than
  // quietly reporting the leading stamp's as though they were the piece's.
  const dateStr = item.multiStamp
    ? null
    : formatIssuedDate(item.issuedDay, item.issuedMonth, item.issuedYear);
  const hasIssue = !item.multiStamp && !!(item.issueName || item.issueYear);
  const stampName = item.multiStamp
    ? item.carriedStamps
        .map((entry) => entry.stampName)
        .filter((name): name is string => !!name)
        .join(" · ") || item.stampName
    : item.stampName;

  const dispositions = DISPOSITIONS.filter((d) => item[d.key]);

  const locationPath = buildLocationPath(locations, item.locationId);

  // Only a for-sale, in-hand copy is listable — matches the offer compose picker's eligibility
  // (For sale + delivered + unsold); the sold guard is enforced server-side (#188, ADR-0013 §4).
  // A for-sale copy that has not arrived keeps both entries **visible but disabled**, carrying the
  // reason: dropping them silently left the restriction unguessable (#273). Not-for-sale copies
  // still show nothing — that disposition is set on the row itself, so it explains itself.
  // A disposed copy (#394) fails the same test from the other end — it arrived and then left — so
  // it carries its own reason rather than the delivery one.
  const delivered = isDelivered(item.deliveryState);
  const disposed = item.disposedAt != null;
  const listable = delivered && !disposed;
  const offerHint = disposed
    ? "You no longer hold this copy, so it cannot be listed. Mark it as held again first."
    : delivered
      ? undefined
      : `Only a delivered copy can be listed — this one is ${deliveryStateLabel(
          item.deliveryState
        ).toLowerCase()}.`;

  // Platforms this copy is deliberately never listed on (#506), named from the collection's own
  // platforms (#1955). Read here rather than threaded down: the copy row is rendered from eight
  // screens, and one shared, cached query costs less than one more prop through all of them. An id with no platform behind it is one since deleted, whose
  // exclusion means nothing any more, so it is chipped as nothing.
  const { data: platforms } = usePlatforms(collectionId);
  const excludedNames = item.excludedPlatformIds
    .map((id) => platforms?.find((p) => p.id === id)?.name)
    .filter((name): name is string => !!name);
  const excludedHere =
    !!exclusionPlatform && item.excludedPlatformIds.includes(exclusionPlatform.id);

  const copyHref = useRecordHref("copy", item.id);
  // Where a copy that has gone went — its sale or its trade (#2281).
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const pageHref = opensPage ? copyHref : null;
  const rowOpen = useRowOpen(pageHref);
  // The Valuation window for the stamp behind this copy (#114) — the same entry the stamps and
  // issues rows carry, and the last list of stamps that could not open it. Deliberately **not**
  // gated on the stamp having a catalog price, as those two rows are: the window answers three
  // questions now, and two of them — what the market paid (#457) and what this collector paid
  // (#560) — stand on their own, the second of them always having something to say about a row
  // that *is* a copy.
  // …except on a **piece**, valued by its method from several prices (#2359), which opens a window
  // of its own: the computed value and its stamps. Opening the leading stamp's would price the cover
  // as that stamp, which is the claim the rule removes.
  const prices = usePriceDetailsAction(
    item.value.piece
      ? { kind: "copy", collectionId, itemId: item.id, areas }
      : { kind: "stamp", collectionId, stampId: item.stampId }
  );

  // The rest of this copy's set (#2308): one entry per issue the copy carries — a stamp filed in two
  // issues, or a cover of several stamps, is a copy of each, and choosing one silently would hide
  // the others. The issue is named in the hint only when there is more than one to tell apart.
  const rowIssues = onShowIssueCopies ? copyIssues(item) : [];
  const issueCopiesActions: RowAction[] = rowIssues.map((issue) => ({
    key: `issue-copies:${issue.id}`,
    label: "Show this issue's copies",
    icon: "issues",
    hint: rowIssues.length > 1 ? issueGroupLabel(issue.id, issue.name, issue.year) : undefined,
    onSelect: () => onShowIssueCopies?.(issue),
  }));

  const menuActions: RowAction[] = [
    ...issueCopiesActions,
    ...(item.variantToSettle
      ? [{ key: "identify", label: "Identify variant", icon: "variant", onSelect: () => onIdentify?.(item) } as RowAction]
      : []),
    ...(item.hasHistory
      ? [{ key: "history", label: "View history", icon: "refresh", onSelect: () => onViewHistory?.(item) } as RowAction]
      : []),
    ...(onViewOffers
      // Same "▤" as the stamp/issue lists' read-only "View copies" popup — one icon for
      // "open a read-only list of related records".
      ? [{ key: "offers", label: "View offers", icon: "list", onSelect: () => onViewOffers(item) } as RowAction]
      : []),
    prices.action,
    ...(purchaseHref?.(item) && item.purchase
      ? [{
          key: "purchase",
          label: "Go to purchase",
          icon: "receipt",
          hint: item.purchase.label,
          href: purchaseHref(item)!,
        } as RowAction]
      : []),
    ...(onAddToOffer && item.forSale
      ? [{
          key: "add-to-offer",
          label: "Add to offer",
          icon: "addToOffer",
          disabled: !listable,
          hint: offerHint,
          onSelect: () => onAddToOffer(item),
        } as RowAction]
      : []),
    ...(onAddToNewOffer && item.forSale
      ? [{
          key: "add-to-new-offer",
          label: quickOffer ? `New offer on ${quickOffer.platformName}` : "Add to new offer",
          icon: "newOffer",
          disabled: !listable,
          // The blocked reason still wins: a copy that cannot be listed is why the entry is dead,
          // and the mode is beside the point on it.
          hint: !listable
            ? offerHint
            : quickOffer
              ? "Created straight away as Preparing, with no dialog."
              : offerHint,
          onSelect: () => onAddToNewOffer(item),
        } as RowAction]
      : []),
    // Disposal (#394/#395). Exactly one of the two shows, because a copy is either held or not.
    // A copy that has not arrived keeps the entry **visible but disabled** with the reason, the
    // same rule the offer entries follow (#273): that axis belongs to delivery, and silently
    // dropping the entry leaves the restriction unguessable.
    ...(onDispose && !disposed
      ? [{
          key: "dispose",
          label: "No longer held",
          icon: "disposed",
          disabled: !delivered,
          hint: delivered
            ? undefined
            : `A copy that has not arrived is handled by its delivery state — this one is ${deliveryStateLabel(
                item.deliveryState
              ).toLowerCase()}.`,
          onSelect: () => onDispose(item),
        } as RowAction]
      : []),
    ...(onRestore && disposed
      ? [{
          key: "restore",
          label: "Mark as held again",
          icon: "restore",
          onSelect: () => onRestore(item),
        } as RowAction]
      : []),
    // Replacement pairs (#1936): a new copy replacing an old one, settled later on Replacements.
    // Only on a copy still held, and of one stamp — a pair is between copies of the same stamp, and
    // a carrier of several is a copy of none of them (ADR-0044 §3).
    ...(onRecordReplacement && !disposed && !item.sold && !item.tradedAway && !item.multiStamp
      ? [
          {
            key: "replaces",
            label: "Replaces…",
            icon: "replace",
            hint: "Record the copy this one takes the place of.",
            onSelect: () => onRecordReplacement(item, "new"),
          } as RowAction,
          {
            key: "replaced-by",
            label: "Replaced by…",
            icon: "replace",
            hint: "Record the copy that takes this one's place.",
            onSelect: () => onRecordReplacement(item, "old"),
          } as RowAction,
        ]
      : []),
    // Kept off a platform for good (#506) — the one-click answer to the worklist's own question,
    // so it is only offered while a platform is in scope, and it toggles: the row is either set
    // aside there or it is not.
    ...(onSetPlatformExclusion && exclusionPlatform
      ? [{
          key: "platform-exclusion",
          label: excludedHere
            ? `List on ${exclusionPlatform.name} again`
            : `Never list on ${exclusionPlatform.name}`,
          icon: excludedHere ? "check" : "excluded",
          hint: excludedHere
            ? `This copy is set aside from ${exclusionPlatform.name}; bring it back into that worklist.`
            : `Keep this copy out of the "not offered on ${exclusionPlatform.name}" worklist for good.`,
          onSelect: () =>
            onSetPlatformExclusion(item, exclusionPlatform.id, !excludedHere),
        } as RowAction]
      : []),
    { key: "edit", label: "Edit", icon: "edit", onSelect: () => onEdit?.(item) },
    ...(onEditStamp
      ? [{ key: "edit-stamp", label: "Edit stamp", icon: "stamp", onSelect: () => onEditStamp(item) } as RowAction]
      : []),
    {
      key: "delete",
      label: "Delete",
      icon: "delete",
      danger: true,
      separatorBefore: true,
      onSelect: () => onDelete?.(item),
    },
  ];

  const rowActions = actionsOverride ?? menuActions;

  // A read-only surface still gets **Edit stamp** where the screen offers one (#676). It does not
  // break what read-only means: the copy is still not edited from here — what it opens is the
  // shared editor for the *stamp* behind it, a record this surface never claimed to own. The
  // offer's sets asked for it first, and have since outgrown read-only altogether — a full menu of
  // their own through `actionsOverride` (#1382). The way to the copy's own screen is the row itself
  // (#1591), read-only or not: going to a record's page is navigation, not action.
  const actions = readOnly ? (
    <RowQuickActions
      actions={pickRowActions(menuActions, ["edit-stamp"])}
      visible={hovered}
    />
  ) : (
    <>
      {/* Edit the copy · edit the stamp behind it · put it on an existing offer · start a new
          one from it — what is repeated while working the Copies list, on hover beside the menu
          (#454). Both offer verbs are promoted because they are one decision made per copy
          ("does this join a listing or open one"), and sending the collector into the menu for
          half of it would make the promoted half the accidental default. Fed the same objects
          the menu gets, so an overridden action list promotes whatever it actually offers and a
          screen that drops one simply shows one icon fewer. */}
      <RowQuickActions
        actions={pickRowActions(rowActions, promote ?? [
          // The lot builder's two acts (#760), promoted for the reason the offer verbs are: pinning
          // a copy and rejecting it is one decision made per row, ninety times in a sitting. They
          // sit high in the vocabulary because on the screen that offers them they *are* the row's
          // work; every other screen offers neither and `pickRowActions` skips them in silence.
          "pin",
          "reject",
          "edit",
          "edit-stamp",
          "add-to-offer",
          "add-to-new-offer",
          // Beside the offer verbs (#2308): the step before them, gathering the rest of the set.
          ...issueCopiesActions.map((a) => a.key),
        ])}
        visible={hovered}
      />
      <RowActionsMenu actions={rowActions} ariaLabel="Copy actions" />
      {/* Rendered at the row level so it survives the menu closing, the rule every dialog-opening
          row action follows. */}
      {prices.dialog}
    </>
  );

  const unknownVariantChip = item.unknownVariant && (
    <Tooltip content="Copy is linked to the base stamp; the specific variant is unknown.">
      <span
        style={{ ...CHIP, color: "var(--color-warning)", borderColor: "var(--color-warning-border, var(--color-border))" }}
      >
        unknown variant
      </span>
    </Tooltip>
  );

  return (
    <div style={{ borderBottom: isLast ? undefined : "1px solid var(--color-border)" }}>
      <div
        {...rowOpen}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          ...(rowOpen ? ROW_OPEN_STYLE : {}),
          padding: "0.75rem 1.25rem",
          background: hovered
            ? "var(--color-bg-row-hover)"
            : highlight
              ? `var(--color-${highlightTone}-soft, var(--color-bg-page))`
              : "var(--color-bg-elevated)",
          transition: "background 0.1s ease",
          display: "flex",
          alignItems: "flex-start",
          gap: "0.75rem",
        }}
      >
        {/* First photo as a fixed left column (#112); the rest of the row sits beside it. */}
        <PhotoThumb collectionId={collectionId} photos={item.photos} reserveWhenEmpty size="5.5rem" />

        <div style={{ flex: 1, minWidth: 0 }}>
        {/* Line 1: stamp name + actions (only when the copy's stamp is named) */}
        {stampName && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span
              style={{
                flex: 1,
                fontSize: "0.9375rem",
                fontWeight: 600,
                color: "var(--color-text-primary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <RowTitleLink href={pageHref}>{stampName}</RowTitleLink>
            </span>
            {actions}
          </div>
        )}

        {/* Line 2: area path, date, issue (actions here when there is no name) */}
        {(areaPath || dateStr || hasIssue || !stampName) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              marginTop: stampName ? "0.2rem" : undefined,
            }}
          >
            {areaPath && <span style={AREA_CHIP}>{areaPath}</span>}

            {(dateStr || hasIssue) && (
              <span style={META_INLINE}>
                {/* The link for a copy whose stamp has no name to carry it (#1591). */}
                <RowTitleLink href={stampName ? null : pageHref}>
                  {dateStr}
                  {dateStr && hasIssue && ", "}
                  {hasIssue && (
                    <>
                      {item.issueName ?? "(unnamed issue)"}
                      {item.issueYear ? ` (${item.issueYear})` : ""}
                    </>
                  )}
                </RowTitleLink>
              </span>
            )}

            {!stampName && <span style={{ flex: 1 }} />}
            {!stampName && actions}
          </div>
        )}

        {/* Line 3: catalog numbers + catalog valuation */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.375rem",
            marginTop: "0.6rem",
            flexWrap: "wrap",
          }}
        >
          {item.multiStamp ? (
            <CarriedStampChips
              collectionId={collectionId}
              areas={areas}
              stamps={item.carriedStamps}
            />
          ) : item.candidates.length > 1 ? (
            <CandidateStampChips collectionId={collectionId} areas={areas} stamps={item.candidates} />
          ) : (
            // An ordinary copy's identity — the one stamp it is a copy of, and what is known about
            // that stamp. None of it is drawn for a carrier, whose chips above name every stamp
            // equally and whose leading stamp is no more the piece than the others (#745).
            <>
              {primaryCN && (
                <CatalogNumberChip
                  number={primaryCN.number}
                  vendor={vendorMap.get(primaryCN.catalogVendorId)}
                  style={STAMP_PRIMARY_CHIP}
                />
              )}
              {secondaryCNs.map((cn) => (
                <CatalogNumberChip
                  key={cn.catalogVendorId}
                  number={cn.number}
                  vendor={vendorMap.get(cn.catalogVendorId)}
                  style={STAMP_SECONDARY_CHIP}
                />
              ))}
              <IssueFormatChip
                collectionId={collectionId}
                issueFormatId={item.issueFormatId}
                fallback={item.issueFormat}
              />
              <ColnectChip
                colnectId={item.colnectId}
                searchQuery={colnectSearchQueryFor(primaryCN ?? secondaryCNs[0], vendorMap)}
                picture={{ own: copyPicture(collectionId, item.photos) }}
              />
              <SubtypeChip subtype={item.subtype} />
              {/* Where the stamp stands in the collecting goals, ringed when **this copy** is the
                  one a goal reads (#3128) — or what the copy would change, where a screen says so
                  (#3391). */}
              {goalMark !== undefined ? (
                goalMark
              ) : (
                <GoalMark collectionId={collectionId} stampId={item.stampId} itemId={item.id} formatId={item.formatId} />
              )}
              {!hasCatalog && !item.stampName && (
                <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>(stamp)</span>
              )}
              {unknownVariantChip}
            </>
          )}
          <span
            style={{ marginLeft: "auto", display: "inline-flex", alignItems: valueAlign, gap: "0.75rem" }}
          >
            {valueAside}
            {/* A piece's value is not one catalogue price (#2359), so clicking it opens the piece's
                Valuation window rather than the leading stamp's price editor. */}
            <CopyValue
              value={item.value}
              baseCurrency={baseCurrency}
              carrier={item.value.piece !== null}
              onSetPrice={item.value.piece ? prices.action.onSelect : onSetCatalogPrice}
            />
          </span>
        </div>

        {/* Line 4: condition, certificate, format, faults, location, disposition */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            marginTop: "0.6rem",
            flexWrap: "wrap",
          }}
        >
          <Tooltip content="Internal copy number — assigned automatically, not editable">
            <span style={ITEM_NO_CHIP}>{formatItemNo(item.itemNo)}</span>
          </Tooltip>
          {/* A piece has no condition (#2383), so it draws none. */}
          {item.conditionId && (
            <ConditionChip
              collectionId={collectionId}
              conditionId={item.conditionId}
              label={item.conditionAbbreviation}
              tooltip={item.conditionName}
            />
          )}
          {item.certificateStatusName && (
            <CertificateStatusChip
              collectionId={collectionId}
              certificateStatusId={item.certificateStatusId}
              label={item.certificateStatusName}
            />
          )}
          {/* Only multiples get a chip. A single is the unmarked default, so labelling it would
              put a badge on nearly every row and say nothing. */}
          {item.formatAbbreviation && (
            <Tooltip content={item.formatName ?? "Format"}>
              <span style={CHIP}>{item.formatAbbreviation}</span>
            </Tooltip>
          )}
          {/* What is wrong with the piece (#1557), with the three axes that describe it rather than
              among the labels at the end: a fault qualifies the condition. */}
          <FaultChips faults={item.faults} size="row" />
          {onSetLocation ? (
            <Tooltip
              content={
                locationPath
                  ? `Stored in ${locationPath}${item.locationRef ? ` · ${item.locationRef}` : ""} — click to change`
                  : "Click to file this copy in a location"
              }
            >
              <button
                type="button"
                onClick={onSetLocation}
                style={{ ...LOCATION_CHIP, cursor: "pointer" }}
              >
                <Icon name="location" size="sm" />{" "}
                {locationPath ? (
                  <>
                    {locationPath}
                    {item.locationRef ? ` · ${item.locationRef}` : ""}
                  </>
                ) : (
                  "Set location"
                )}
              </button>
            </Tooltip>
          ) : (
            locationPath && (
              <Tooltip
                content={`Stored in ${locationPath}${item.locationRef ? ` · ${item.locationRef}` : ""}`}
              >
                <span style={LOCATION_CHIP}>
                  <Icon name="location" size="sm" /> {locationPath}
                  {item.locationRef ? ` · ${item.locationRef}` : ""}
                </span>
              </Tooltip>
            )
          )}
          {/* Delivery state (#272). Only a copy that is *not* delivered is chipped: delivered is
              what a copy added by hand starts as and what every sorted copy ends as, so badging
              it would put a label on nearly every row and say nothing — the same reasoning that
              leaves a single format unlabelled above. */}
          {!hideDeliveryState && !delivered && (
            <Tooltip
              content={`Delivery state: ${deliveryStateLabel(
                item.deliveryState
              )}. A copy must be delivered before it can be listed for sale.`}
            >
              <span style={deliveryChipStyle(item.deliveryState)}>
                {deliveryStateLabel(item.deliveryState)}
              </span>
            </Tooltip>
          )}
          {/* Given to a partner (#644) — the third way a copy leaves, beside a sale and a disposal.
              Hidden under the same toggle as a sold one, chipped for the same reason, and tinted
              like it: an exchange is an outcome a collector chose, not an alarm. It names the trade,
              because what a collector does with this row is open that trade. */}
          {item.tradedAway && (
            <Tooltip
              content={`Traded to ${item.tradedAway.partnerName} in trade #${item.tradedAway.tradeNo}, which is closed. It left the collection with no sale and no proceeds — what it cost was carried over into what came back.`}
            >
              <Link
                href={`/c/${collectionSlug}/trades/${item.tradedAway.tradeId}`}
                style={{ ...soldChipStyle(), textDecoration: "none" }}
              >
                <Icon name="trades" size="sm" /> Traded away · #{item.tradedAway.tradeNo} ·{" "}
                {item.tradedAway.partnerName}
              </Link>
            </Tooltip>
          )}
          {/* Sold (#393). A sold copy is hidden until *Include sold* is on (#207), so the chip only
              ever appears in the mixed view it exists for — where a row that has left the
              collection is otherwise indistinguishable from one still in it. Chipped whenever it
              applies, for the same reason the disposal chip below is: it is never the default, and
              it changes how every other chip on the row should be read. */}
          {/* …naming the sale and its day, linking to it (#2281): what a collector asks of a copy
              that has gone is where it went. */}
          {item.sold && (
            <Tooltip content="This copy has been sold and left the collection. It is only listed here because sold copies are being shown.">
              {item.soldIn ? (
                <Link
                  href={`/c/${collectionSlug}/sales/${item.soldIn.saleId}`}
                  style={{ ...soldChipStyle(), textDecoration: "none" }}
                >
                  <Icon name="sell" size="sm" /> Sold · #{item.soldIn.saleNo} · {item.soldIn.soldAt}
                </Link>
              ) : (
                <span style={soldChipStyle()}><Icon name="sell" size="sm" /> Sold</span>
              )}
            </Tooltip>
          )}
          {/* Disposal (#394/#395). Chipped whenever it applies — unlike delivery, where the
              common state is deliberately left unlabelled, "no longer held" is never the default
              and is the one fact that changes how every other chip on this row should be read. */}
          {disposed && (
            <Tooltip content={describeDisposal(item) ?? ""}>
              <span style={disposalChipStyle(item.disposalReason)}>
                <Icon name="disposed" size="sm" /> {item.disposalReason ? disposalReasonLabel(item.disposalReason) : "No longer held"}
                {item.disposedAt ? ` · ${new Date(item.disposedAt).toISOString().slice(0, 10)}` : ""}
              </span>
            </Tooltip>
          )}
          {/* Written through the agent API and not yet confirmed (#2551, #2985) — the copy page's and
              the purchase screen's chip, from the same columns, so a flag on the list is on the
              copy's own screen too. Confirmed from the selection or on the copy's page. */}
          <CopyApiReviewChip mark={item.apiReview} chipStyle={CHIP} />
          {/* Promised in an agreed trade (#639). Chipped whenever it applies, for the disposal
              chip's reason: a copy already committed to a partner is not a copy to list, and that
              changes how *For sale* two chips to the left should be read. Accent rather than muted,
              because it is a live obligation and not a preference — and it names the trade, since
              what a collector does about it is open that trade. */}
          {item.promisedTo && (
            <Tooltip
              content={`Promised to ${item.promisedTo.partnerName} in trade #${item.promisedTo.tradeNo}, which has been agreed. It cannot go live on a marketplace while that stands.`}
            >
              <span
                style={{
                  ...CHIP,
                  color: "var(--color-accent)",
                  borderColor: "var(--color-accent-border)",
                  background: "var(--color-accent-soft)",
                }}
              >
                <Icon name="trades" size="sm" /> Promised · #{item.promisedTo.tradeNo}
              </span>
            </Tooltip>
          )}
          {/* In an open offer (#2337): which, or how many, coloured by the furthest along, so a live
              listing stands out from one being prepared. On every surface that draws a copy — the
              pickers above all, where a copy listed elsewhere is the one not to pick. A click opens
              View offers; it never reaches the row, which in a picker would choose the copy. */}
          {offerChip && (
            <Tooltip content={openOfferHint(offerChip)}>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setOffersOpen(true);
                }}
                style={openOfferChipStyle(offerChip.state)}
              >
                <Icon name="offers" size="sm" /> {offerChip.label}
              </button>
            </Tooltip>
          )}
          {/* Never listed on these platforms (#506). One chip whatever the number of platforms —
              it is a single decision about where this copy is *not* sold, and a chip each would
              grow with a list nobody reads across. Muted, because it says what will not happen. */}
          {excludedNames.length > 0 && (
            <Tooltip
              content={`Deliberately never listed on ${excludedNames.join(
                ", "
              )} — kept out of the "not offered" worklist for ${
                excludedNames.length === 1 ? "that platform" : "those platforms"
              }.`}
            >
              <span style={{ ...CHIP, color: "var(--color-text-muted)", fontStyle: "italic" }}>
                <Icon name="excluded" size="sm" /> not on {excludedNames.join(", ")}
              </span>
            </Tooltip>
          )}
          {!hideDispositions &&
            dispositions.map((d) => (
              <span key={d.key} style={dispositionChip(d.token)}>
                {d.label}
              </span>
            ))}
          {/* The collector's own labels on this copy (#1181) — on the line about the copy rather
              than the one above it, which is about the stamp: *to check* and *for the swap box* are
              things said about the piece in hand. Last of the chips, because they are the one thing
              on the line the app did not put there, and nothing at all when there are none. */}
          <TagChips tags={item.tags} size="row" />
          {showCostBasis && <CostBasisChip item={item} baseCurrency={baseCurrency} />}
          {trailingChips}
        </div>

        {/* Notes, in full, on a line of their own (#116) — replacing the `notes` chip whose whole
            content was a tooltip. A note is written *because* it says something the chips cannot
            (a postmark type, why this copy was kept), so hiding it behind a hover made the one
            field with no fixed vocabulary the only one that had to be hunted for. Rendered only
            when there is a note, so a list of copies without them keeps its current height —
            which is also why this is a line rather than a reserved area. Mirrors the auction lot
            row: muted, `pre-wrap` so a note typed as two lines reads as two, and inside the text
            column so it starts where the rest of the row's words do rather than under the photo. */}
        {item.notes && (
          <p
            style={{
              margin: "0.5rem 0 0",
              fontSize: "0.8125rem",
              color: "var(--color-text-muted)",
              whiteSpace: "pre-wrap",
            }}
          >
            {item.notes}
          </p>
        )}
        </div>
      </div>
      {/* Portaled out of the row, which may sit inside a picker's dialog — whose panel is transformed,
          and would otherwise become the fixed popup's frame — and kept from the row's handlers:
          React events climb through a portal, and a click in the popup must not choose the copy. */}
      {offersOpen &&
        createPortal(
          <div onClick={(event) => event.stopPropagation()}>
            <OffersPopupDialog
              collectionId={collectionId}
              target={{ kind: "item", itemId: item.id, label: stampName ?? formatItemNo(item.itemNo) }}
              onClose={() => setOffersOpen(false)}
            />
          </div>,
          document.body
        )}
    </div>
  );
}
