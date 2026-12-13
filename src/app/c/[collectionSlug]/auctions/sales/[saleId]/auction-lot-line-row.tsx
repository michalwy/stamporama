"use client";

import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { CatalogPriceMarkText } from "@/app/c/[collectionSlug]/shared/catalog-price-mark-text";
import { useState } from "react";
import { formatIssuedDate } from "@/app/stamp-display";
import type { AuctionLotLineItem } from "@/lib/auction-lines";
import type { AreaCatalogEntry, CollectionAreaData } from "@/lib/areas";
import {
  STAMP_PRIMARY_CHIP,
  STAMP_SECONDARY_CHIP,
  PRICE_MAIN,
  PRICE_CONVERTED,
} from "@/app/c/[collectionSlug]/shared/chip-styles";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { IssueFormatChip } from "@/app/c/[collectionSlug]/shared/issue-format-chip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { ROW_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import {
  ColnectChip,
  colnectSearchQueryFor,
} from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { SubtypeChip } from "@/app/c/[collectionSlug]/shared/subtype-chip";
import { WantChip } from "@/app/c/[collectionSlug]/wants/want-chip";
import { GoalLineMark } from "@/app/c/[collectionSlug]/goals/goal-line-mark";
import type { IntakeGoalHints } from "@/lib/collecting-goal-reads";
import { LineHoldingsChip } from "../../line-holdings-chip";
import { buildAreaPath } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { PhotoThumb } from "@/app/c/[collectionSlug]/inventory/photo-thumb";

// One composition line, in the **same visual language as a copy row** (`InventoryItemRow`): photo
// on the left, then name, area + date + issue, catalog chips beside the value, and the condition
// line at the foot. A collector reading a parcel screen is reading stamps, and they should read the
// same wherever they are.
//
// It is deliberately **not** `InventoryItemRow` itself. A line is a stamp the lot is *described* as
// holding, not a copy that exists: there is no internal copy number, no location, no disposition, no
// delivery state and no cost basis, because nothing has been bought yet. Rendering it through the
// copy row would print `#0` and four empty slots and call that consistency. What a line has and
// a copy does not is **quantity**, which is the last chip on the condition line.

/** The neutral row chip, shared with every other list that draws one (see `chip-styles.ts`). */
const CHIP = ROW_CHIP;

const META: React.CSSProperties = {
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

const META_INLINE: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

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

/**
 * The line's catalogue value, rendered the way a copy's is (#244 vocabulary): the figure that
 * counts as the emphasised primary, the per-unit price as a muted secondary when the line holds
 * more than one, `~` + muted italics when the value is a lowest-variant estimate (#238), and a
 * **+ catalog value** link in the price slot when nothing is priced — never a `⋮` entry, because
 * pricing belongs where the price is (#228, #341).
 */
function LineValue({
  line,
  onSetPrice,
}: {
  line: AuctionLotLineItem;
  onSetPrice?: () => void;
}) {
  // A line whose condition is not settled is valued as a range (#1623).
  const ranged = line.lineValueHigh !== null && line.lineValueHigh !== line.lineValue;
  // The catalogue gives no price here (#1615): said, never asked for.
  if (line.unpriced && line.mark) return <CatalogPriceMarkText mark={line.mark} align="end" />;
  if (line.unpriced) {
    if (onSetPrice) {
      return (
        <Tooltip content="No catalogue price for this stamp at that condition and format — set one without leaving the lot">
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
            + catalog value
          </button>
        </Tooltip>
      );
    }
    return (
      <Tooltip content="No catalogue price recorded for this condition and format.">
        <span style={{ ...META, fontVariantNumeric: "tabular-nums" }}>—</span>
      </Tooltip>
    );
  }
  if (line.unconvertible) {
    return (
      <Tooltip content={`This stamp is priced, but there is no rate into ${line.currency}.`}>
        <span style={{ ...META, fontVariantNumeric: "tabular-nums" }}>n/a</span>
      </Tooltip>
    );
  }

  const inner = (
    <span
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        gap: "0.35rem",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {line.uncertain && <span style={{ ...PRICE_MAIN, color: "var(--color-text-muted)" }}>~</span>}
      {/* Only worth showing when it differs from the line's own figure. */}
      {line.quantity > 1 && (
        <span style={PRICE_CONVERTED}>
          {line.quantity} × {ranged ? `${line.unitValue}–${line.unitValueHigh}` : line.unitValue}
        </span>
      )}
      <span
        style={
          line.uncertain
            ? { ...PRICE_MAIN, color: "var(--color-text-muted)", fontStyle: "italic" }
            : PRICE_MAIN
        }
      >
        {ranged ? `${line.lineValue}–${line.lineValueHigh}` : line.lineValue} {line.currency}
      </span>
    </span>
  );
  const title = [
    line.uncertain
      ? "Estimated from the cheapest variant of this stamp — which one the lot holds is not recorded."
      : `Catalogue value, in the sale's currency`,
    // #1623: from the lowest to the highest value over the conditions the line may be in.
    line.conditionUnsettled
      ? `${ranged ? "From–to over" : "The same at"} ${line.possibleConditionIds.length === 0 ? "every condition" : line.conditionName}${
          line.unpricedConditions > 0
            ? ` (${line.unpricedConditions} condition${line.unpricedConditions === 1 ? "" : "s"} without a catalogue price left out)`
            : ""
        }.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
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
  // Read from an older catalogue edition (#3070), beside the figure and outside its hover.
  if (!line.olderEdition) return value;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
      {value}
      <StalePriceIcon />
    </span>
  );
}

export function AuctionLotLineRow({
  collectionId,
  line,
  goalHints,
  areas,
  primaryVendorId,
  vendorMap,
  isLast,
  readOnly = false,
  onSetPrice,
  onShowValuation,
  onOpenCopies,
  onEdit,
  onDelete,
}: {
  collectionId: string;
  line: AuctionLotLineItem;
  /** What the collecting goals say about the sale's line stamps (#3130) — one read for the page
   *  (`useLineGoals`), looked up by the row. Absent with no goal. */
  goalHints?: IntakeGoalHints;
  areas: CollectionAreaData[];
  primaryVendorId: string | null;
  vendorMap: Map<string, AreaCatalogEntry>;
  isLast: boolean;
  /** Hides the row's **editing** ⋮ entries. Set on a settled lot, whose composition is history
   * (#28), and in the parcel-wide flat view, where the line's own card — and so the edit form —
   * is not on screen. It does **not** suppress the price slot: `onSetPrice` decides that, because
   * quick-adding a catalogue value opens a dialog and works from anywhere. For the same reason it
   * does not suppress *Show valuation* (#601) — that window is read-only. */
  readOnly?: boolean;
  onSetPrice?: () => void;
  /** Opens the Valuation dialog (#114) for the line's stamp — what the market has paid, what the
   * catalogue asks and what this collection paid, while a bid ceiling is being decided (#601). */
  onShowValuation?: () => void;
  /** Opens the copies of the line's stamp — the click on its *held* chip (#2543). */
  onOpenCopies?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  const primaryCN = primaryVendorId
    ? (line.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ?? null)
    : null;
  const secondaryCNs = line.catalogNumbers.filter((cn) => cn.catalogVendorId !== primaryVendorId);
  const hasCatalog = line.catalogNumbers.length > 0;

  const areaPath = buildAreaPath(areas, line.areaId);
  const dateStr = formatIssuedDate(line.issuedDay, line.issuedMonth, line.issuedYear);
  const hasIssue = !!(line.issueName || line.issueYear);

  // *Show valuation* survives `readOnly` on the same argument the price slot does: it opens a
  // read-only window and needs nothing on screen but the stamp (#601).
  const actions: RowAction[] = [
    ...(onShowValuation
      ? [
          {
            key: "valuation",
            label: "Show valuation",
            icon: "prices",
            onSelect: () => onShowValuation(),
          } satisfies RowAction,
        ]
      : []),
    ...(readOnly
      ? []
      : [
          {
            key: "edit",
            label: "Edit line",
            icon: "edit",
            separatorBefore: !!onShowValuation,
            onSelect: () => onEdit?.(),
          } satisfies RowAction,
          {
            key: "delete",
            label: "Remove from lot",
            icon: "remove",
            danger: true,
            separatorBefore: true,
            onSelect: () => onDelete?.(),
          } satisfies RowAction,
        ]),
  ];
  const menu =
    actions.length === 0 ? null : <RowActionsMenu actions={actions} ariaLabel="Line actions" />;

  return (
    <div style={{ borderBottom: isLast ? undefined : "1px solid var(--color-border)" }}>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          padding: "0.75rem 1.25rem",
          background: hovered ? "var(--color-bg-row-hover)" : "var(--color-bg-elevated)",
          transition: "background 0.1s ease",
          display: "flex",
          alignItems: "flex-start",
          gap: "0.75rem",
        }}
      >
        <PhotoThumb collectionId={collectionId} photos={line.photos} reserveWhenEmpty size="5.5rem" />

        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Line 1: stamp name + actions */}
          {line.stampName && (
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
                {line.stampName}
              </span>
              {menu}
            </div>
          )}

          {/* Line 2: area path, issue date, issue */}
          {(areaPath || dateStr || hasIssue || !line.stampName) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                marginTop: line.stampName ? "0.2rem" : undefined,
              }}
            >
              {areaPath && <span style={AREA_CHIP}>{areaPath}</span>}
              {(dateStr || hasIssue) && (
                <span style={META_INLINE}>
                  {dateStr}
                  {dateStr && hasIssue && ", "}
                  {hasIssue && (
                    <>
                      {line.issueName ?? "(unnamed issue)"}
                      {line.issueYear ? ` (${line.issueYear})` : ""}
                    </>
                  )}
                </span>
              )}
              {!line.stampName && <span style={{ flex: 1 }} />}
              {!line.stampName && menu}
            </div>
          )}

          {/* Line 3: catalog numbers + catalogue value */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              marginTop: "0.6rem",
              flexWrap: "wrap",
            }}
          >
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
            <IssueFormatChip collectionId={collectionId} issueFormatId={line.issueFormatId} />
            <ColnectChip
              colnectId={line.colnectId}
              searchQuery={colnectSearchQueryFor(primaryCN ?? secondaryCNs[0], vendorMap)}
            />
            <SubtypeChip subtype={line.subtype} />
            {/* Whether this is on the want list, and whether **this line** would satisfy one (#532).
                The line names a concrete condition, certificate and format, so the chip can answer
                the sharper question rather than only "the stamp is wanted" — which is the one worth
                answering ninety seconds before a lot closes. */}
            <WantChip
              collectionId={collectionId}
              wants={line.wants}
              // Whether the line would satisfy a want needs its condition; while that is not
              // settled (#1623) the chip answers only "the stamp is wanted".
              copy={
                line.conditionId === null
                  ? undefined
                  : {
                      stampId: line.stampId,
                      conditionId: line.conditionId,
                      certificateStatusId: line.certificateStatusId,
                      formatId: line.formatId,
                    }
              }
            />
            {/* What the collecting goals say (#3130), beside the want chip and never merged with
                it: the stamp's own goal mark while the condition is open (#1623); once it is
                settled, whether **this line** would fill a missing position or rank above the
                copy held, and whether what it states meets the goal's certificate requirement. */}
            <GoalLineMark
              collectionId={collectionId}
              hints={goalHints}
              stampId={line.stampId}
              line={{
                conditionId: line.conditionId,
                certificateStatusId: line.certificateStatusId,
                formatId: line.formatId,
              }}
            />
            {/* What you already have of the stamp, held and on the way (#2543) — beside the want,
                the other half of *do I need this*. */}
            <LineHoldingsChip holdings={line.holdings} onOpenCopies={onOpenCopies} />
            {!hasCatalog && !line.stampName && (
              <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>(stamp)</span>
            )}
            {line.unknownVariant && (
              <Tooltip content="The line points at the base stamp: which variant the lot holds is not recorded, so the value is the cheapest of them.">
                <span
                  style={{
                    ...CHIP,
                    color: "var(--color-warning)",
                    borderColor: "var(--color-warning-border, var(--color-border))",
                  }}
                >
                  unknown variant
                </span>
              </Tooltip>
            )}
            <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "baseline" }}>
              {/* A price is entered at one condition, so a line still *MNH or MH* (#1623) has no
                  single cell to fill — it is priced once it is settled, or on the stamp's own page. */}
              <LineValue line={line} onSetPrice={line.conditionId === null ? undefined : onSetPrice} />
            </span>
          </div>

          {/* Line 4: condition, format, quantity — what a copy row carries here, minus everything
              that only exists once the piece is actually owned. */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              marginTop: "0.6rem",
              flexWrap: "wrap",
            }}
          >
            {line.conditionId !== null ? (
              <ConditionChip
                collectionId={collectionId}
                conditionId={line.conditionId}
                label={line.conditionAbbreviation}
                tooltip={line.conditionName}
              />
            ) : (
              // Unknown, or one of several (#1623): said in the warning tone, because the line's value
              // is a range until it is settled and the lot cannot be settled into a purchase before.
              <Tooltip content={`${line.conditionName} — condition to settle. Valued as a range until it is.`}>
                <span
                  style={{
                    ...CHIP,
                    color: "var(--color-warning)",
                    borderColor: "var(--color-warning-border, var(--color-border))",
                  }}
                >
                  {line.conditionAbbreviation}
                </span>
              </Tooltip>
            )}
            {/* No certificate is the unmarked default (ADR-0006 §2) and renders nothing — most
                material carries none, and chipping it would badge nearly every line. */}
            {line.certificateStatusAbbreviation && (
              <CertificateStatusChip
                collectionId={collectionId}
                certificateStatusId={line.certificateStatusId}
                label={line.certificateStatusAbbreviation}
                tooltip={`Certificate: ${line.certificateStatusName}`}
              />
            )}
            {/* A single is the unmarked default and renders nothing (ADR-0020) — there is no such
                dictionary row, and labelling most of a list "single" is noise. */}
            {line.formatAbbreviation && (
              <Tooltip content={line.formatName ?? ""}>
                <span style={CHIP}>{line.formatAbbreviation}</span>
              </Tooltip>
            )}
            {/* Likewise: one of something is the default, so only a real multiple is chipped. */}
            {line.quantity > 1 && (
              <Tooltip content="How many of this stamp, at this condition and format, the lot holds">
                <span style={{ ...CHIP, fontVariantNumeric: "tabular-nums" }}>×{line.quantity}</span>
              </Tooltip>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
