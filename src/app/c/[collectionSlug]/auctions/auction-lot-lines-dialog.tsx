"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { CatalogPriceMarkText } from "@/app/c/[collectionSlug]/shared/catalog-price-mark-text";
import { useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { DialogShell, DialogBody, DialogFooter, DialogSecondaryButton } from "@/app/dialog-shell";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { QuickPriceDialog } from "@/app/c/[collectionSlug]/shared/quick-price-dialog";
import { PriceDetailsDialog } from "@/app/c/[collectionSlug]/shared/price-details-dialog";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { issueLabel, orderedCatalogLabels } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import { AuctionLotLineDialog } from "./auction-lot-line-dialog";
import type { AuctionLotLineItem } from "@/lib/auction-lines";
import type { CollectionAreaData } from "@/lib/areas";
import { useAtRiskLotLines, useAuctionLotComposition, type AuctionLotView } from "./use-auctions-query";
import { AuctionDuplicateWarning } from "./auction-duplicate-warning";
import { AuctionLotCatalogValuesDialog } from "./auction-lot-catalog-values-dialog";
import { FillCatalogueValuesButton } from "./fill-catalogue-values-button";
import { LineHoldingsChip } from "./line-holdings-chip";
import { InventoryPopupDialog } from "@/app/c/[collectionSlug]/inventory/inventory-popup-dialog";
import type { ComposedLine } from "@/lib/auction-duplicates";
import { AiSuggestButton } from "@/app/c/[collectionSlug]/shared/ai-suggest-button";
import { useAiAvailable } from "@/app/c/[collectionSlug]/shared/use-ai-available";
import { AuctionLotReadDialog } from "./auction-lot-read-dialog";


const NOTE: React.CSSProperties = {
  margin: "0.375rem 0 0",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  lineHeight: 1.4,
};

const AMOUNT: React.CSSProperties = {
  fontSize: "0.8125rem",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
  color: "var(--color-text-primary)",
  whiteSpace: "nowrap",
};

/** The line grid: what it is (elastic), condition, format, quantity, unit value, line value, ⋮. */
const GRID = "1fr 4.5rem 4.5rem 3rem 6rem 6rem 2rem";

/** A **quick-add link in the price slot**, never a `⋮` entry — pricing belongs where the price is,
 * and every list opens the same dialog the same way (#228, #341). */
const QUICK_PRICE_LINK: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: "0.75rem",
  color: "var(--color-accent)",
  textDecoration: "underline",
  whiteSpace: "nowrap",
};

/** What the editor is doing: nothing, adding a line, or editing one. */
type Draft =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; line: AuctionLotLineItem };

/**
 * A figure that was **inferred rather than recorded** — the lowest-variant rollup (#238) — in the
 * one vocabulary the app has for it: a muted `~` in front, the value itself muted and italic. Same
 * marks a derived format price uses; only the tooltip tells the two apart.
 */
function Money({
  amount,
  high = null,
  uncertain,
  hint,
  older,
}: {
  amount: string | null;
  /** The top of a range (#1623), printed as *from–to* when it differs from {@link amount}. */
  high?: string | null;
  uncertain: boolean;
  hint?: string;
  /** Read from an older catalogue edition (#3070): `true` for one figure, or how many of a total's
   *  lines are, out of how many. */
  older?: boolean | { count: number; of: number };
}) {
  if (amount === null) return <span style={{ ...AMOUNT, color: "var(--color-text-muted)" }}>—</span>;
  const value = (
    <span
      style={
        uncertain
          ? { ...AMOUNT, color: "var(--color-text-muted)", fontStyle: "italic" }
          : AMOUNT
      }
    >
      {uncertain ? "~" : ""}
      {amount}
      {high !== null && high !== amount ? `–${high}` : ""}
    </span>
  );
  const shown = hint ? <Tooltip content={hint}>{value}</Tooltip> : value;
  if (!older || (typeof older === "object" && older.count === 0)) return shown;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
      {shown}
      {older === true ? <StalePriceIcon /> : <StalePriceIcon count={older.count} of={older.of} unit={["line", "lines"]} />}
    </span>
  );
}

interface AuctionLotLinesDialogProps {
  collectionId: string;
  lot: AuctionLotView;
  areas: CollectionAreaData[];
  onClose: () => void;
  /** Called after any change, so the list behind refreshes its catalogue-value column. */
  onChanged: () => void;
}

/**
 * **What a lot contains, and what it is worth** (#353).
 *
 * A line is a `stamp × condition × format × quantity`. Structured, because free text makes the
 * catalogue value uncomputable and leaves a lost lot — the price datapoint the whole exercise
 * produces — attributed to nothing.
 *
 * Nothing about *pricing* is decided here. Pointing a line at an unknown-variant umbrella is how
 * "variant unspecified" is said, and it rolls up from the cheapest child exactly as the issue list
 * does (#238); a format prices the multiple through ADR-0020, and a multiple with neither an
 * explicit price nor a factor is **unpriced** rather than quietly valued at the single's figure.
 * Every one of those comes from the same valuation the Copies list uses.
 *
 * This is also the lot's detail surface: the totals footer carries the catalogue value against what
 * the lot actually costs all-in, which is the question the composition exists to answer.
 */
export function AuctionLotLinesDialog({
  collectionId,
  lot,
  areas,
  onClose,
  onChanged,
}: AuctionLotLinesDialogProps) {
  const [draft, setDraft] = useState<Draft>({ kind: "none" });
  const [error, setError] = useState<string | undefined>();
  const [isPending, startTransition] = useTransition();
  /** The line whose missing catalogue value is being filled in. */
  const [pricing, setPricing] = useState<(AuctionLotLineItem & { conditionId: string }) | null>(null);
  const [priceError, setPriceError] = useState<string | undefined>();
  /** Which line's stamp the Valuation dialog is open on (#601) — one dialog for the whole list,
   * since a hook cannot be called per row. */
  const [valuationStampId, setValuationStampId] = useState<string | null>(null);
  /** The line whose stamp's copies are open, from its *held* chip (#2543). */
  const [copiesOf, setCopiesOf] = useState<{ stampId: string; label: string } | null>(null);
  /** *Fill catalogue values* (#2094) is open over the lot's unpriced lines. */
  const [filling, setFilling] = useState(false);
  /** *Read lot* (#3266) is open: the AI proposes the lines from a description and photos. */
  const [readingLot, setReadingLot] = useState(false);
  const aiAvailable = useAiAvailable(collectionId);

  const { data, isLoading, isError, refetch } = useAuctionLotComposition(collectionId, lot.id);
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  // Memoized rather than defaulted inline: the duplicate check below derives from it, and a fresh
  // `[]` every render would re-run that on every keystroke elsewhere in the dialog.
  const lines = useMemo(() => data?.lines ?? [], [data?.lines]);
  // A settled lot's figures live on the purchase now (#28), so its composition is history.
  const editable = !lot.settled;
  // Am I already winning any of this elsewhere? (#369) Not asked for a settled lot: the question is
  // about what is still to be bought, and this one has been.
  const { data: atRisk } = useAtRiskLotLines(collectionId, editable);
  const composedLines: ComposedLine[] = useMemo(
    () =>
      lines.map((line) => ({
        stampId: line.stampId,
        conditionId: line.conditionId,
        formatId: line.formatId,
        certificateStatusId: line.certificateStatusId,
      })),
    [lines]
  );

  async function reload() {
    await refetch();
    onChanged();
  }

  function run(action: () => Promise<{ status: "success" } | { status: "error"; message: string }>) {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result.status === "error") setError(result.message);
      else {
        setDraft({ kind: "none" });
        await reload();
      }
    });
  }

  return (
    <DialogShell
      title="Lot contents"
      onClose={onClose}
      maxWidth="52rem"
      // The line dialogs stacked above this one register as their own Escape layers (#361), so
      // nothing has to be suppressed here.
    >
      <DialogBody>
        <p style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          What{" "}
          <strong>
            {lot.title ?? lot.derivedTitle ?? (lot.lotNo ? `Lot ${lot.lotNo}` : "this lot")}
          </strong>{" "}
          holds.
          Values are catalogue prices at each line&apos;s condition and format, converted into{" "}
          {lot.currency} — the currency the bid and your ceiling are in.
        </p>

        {isLoading && (
          <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>Loading contents…</p>
        )}

        {isError && lines.length === 0 && (
          <LoadFailed onRetry={() => void refetch()}>What the lot contains could not be loaded.</LoadFailed>
        )}

        {!isLoading && !isError && lines.length === 0 && draft.kind === "none" && (
          <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)", margin: 0 }}>
            Nothing described yet. Adding what the lot contains is what makes its catalogue value
            computable — and what turns a lot you lose into a usable price record.
          </p>
        )}

        <AuctionDuplicateWarning lines={composedLines} atRisk={atRisk} excludeLotId={lot.id} />

        {lines.length > 0 && (
          <div style={{ border: "1px solid var(--color-border)", borderRadius: "0.5rem", overflow: "clip" }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: GRID,
                gap: "0.5rem",
                alignItems: "center",
                padding: "0.5rem 0.75rem",
                background: "var(--color-bg-page)",
                borderBottom: "1px solid var(--color-border)",
                fontSize: "0.6875rem",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--color-text-muted)",
              }}
            >
              <span>Stamp</span>
              <span>Condition</span>
              <span>Format</span>
              <span style={{ textAlign: "right" }}>Qty</span>
              <span style={{ textAlign: "right" }}>Each</span>
              <span style={{ textAlign: "right" }}>Value</span>
              <span />
            </div>

            {lines.map((line, idx) => {
              const vendorMap = vendorMapFor(line.areaId, line.issueId);
              const primaryVendorId = line.areaId
                ? (primaryVendorByArea.get(line.areaId) ?? null)
                : null;
              const labels = orderedCatalogLabels(line.catalogNumbers, vendorMap, primaryVendorId);
              const actions: RowAction[] = [
                // Read-only and ungated, so it is offered on a settled lot too (#601): what the
                // market paid for this stamp is the question a ceiling is decided against, and it
                // does not stop being answerable once the parcel is bought.
                {
                  key: "valuation",
                  label: "Show valuation",
                  icon: "prices",
                  onSelect: () => setValuationStampId(line.stampId),
                },
                {
                  key: "edit",
                  separatorBefore: true,
                  label: "Edit line",
                  icon: "edit",
                  disabled: !editable,
                  hint: editable ? undefined : "Settled into a purchase — edit the purchase instead",
                  onSelect: () => setDraft({ kind: "edit", line }),
                },
                {
                  key: "delete",
                  label: "Remove",
                  icon: "remove",
                  danger: true,
                  separatorBefore: true,
                  disabled: !editable,
                  hint: editable ? undefined : "Settled into a purchase — edit the purchase instead",
                  onSelect: () =>
                    run(async () => {
                      const { deleteAuctionLotLineAction } = await import("@/app/actions/auctions");
                      return deleteAuctionLotLineAction(collectionId, line.id);
                    }),
                },
              ];

              return (
                <div
                  key={line.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: GRID,
                    gap: "0.5rem",
                    alignItems: "center",
                    padding: "0.5rem 0.75rem",
                    borderBottom: idx === lines.length - 1 ? undefined : "1px solid var(--color-border)",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.3rem" }}>
                      {labels.map((label) => (
                        <CatalogNumberChip
                          key={label}
                          label={label}
                          style={STAMP_SECONDARY_CHIP}
                        />
                      ))}
                      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-primary)" }}>
                        {line.stampName || (labels.length === 0 ? "(unnamed stamp)" : "")}
                      </span>
                      {/* What you already have of the stamp (#2543), as the sale screen's line says. */}
                      <LineHoldingsChip
                        holdings={line.holdings}
                        onOpenCopies={() =>
                          setCopiesOf({
                            stampId: line.stampId,
                            label: [labels[0], line.stampName].filter(Boolean).join(" ") || "Stamp",
                          })
                        }
                      />
                      {line.unknownVariant && (
                        <Tooltip content="A base stamp with variants: which one this is has not been recorded, so the value is the cheapest of them.">
                          <span
                            style={{
                              fontSize: "0.75rem",
                              color: "var(--color-text-muted)",
                              cursor: "help",
                            }}
                          >
                            — variant unspecified
                          </span>
                        </Tooltip>
                      )}
                    </div>
                    <div style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
                      {[
                        line.issueName || line.issueYear
                          ? issueLabel(line.issueName, line.issueYear)
                          : null,
                        line.areaId ? (areaNameById.get(line.areaId) ?? null) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>

                  <Tooltip
                    content={
                      line.conditionId === null
                        ? `${line.conditionName} — condition to settle. Valued as a range until it is.`
                        : line.conditionName
                    }
                  >
                    <span
                      style={{
                        fontSize: "0.8125rem",
                        // Unknown or one of several (#1623): in the warning tone, like the lot's marker.
                        color:
                          line.conditionId === null
                            ? "var(--color-warning)"
                            : "var(--color-text-secondary)",
                      }}
                    >
                      {line.conditionAbbreviation}
                    </span>
                  </Tooltip>
                  {/* A single is the unmarked default and renders nothing (ADR-0020) — there is no
                      such dictionary row, and labelling most of the list "single" is noise. */}
                  <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
                    {line.formatAbbreviation ? (
                      <Tooltip content={line.formatName ?? ""}>
                        <span>{line.formatAbbreviation}</span>
                      </Tooltip>
                    ) : (
                      <span style={{ color: "var(--color-text-muted)" }}>—</span>
                    )}
                  </span>
                  <span style={{ ...AMOUNT, textAlign: "right", fontWeight: 500 }}>
                    ×{line.quantity}
                  </span>

                  <div style={{ textAlign: "right" }}>
                    {line.unpriced && line.mark ? (
                      <CatalogPriceMarkText mark={line.mark} align="end" />
                    ) : line.unpriced && line.conditionId === null ? (
                      // A price is entered at one condition; a line still *MNH or MH* (#1623) has
                      // no single cell to fill until it is settled.
                      <span style={{ ...AMOUNT, color: "var(--color-text-muted)" }}>—</span>
                    ) : line.unpriced && line.conditionId !== null ? (
                      // The trigger lives in the price slot, as on every other list (#228, #341).
                      <button
                        type="button"
                        style={QUICK_PRICE_LINK}
                        onClick={() => {
                          setPriceError(undefined);
                          if (line.conditionId !== null) setPricing({ ...line, conditionId: line.conditionId });
                        }}
                      >
                        + catalog value
                      </button>
                    ) : line.unconvertible ? (
                      <Tooltip content={`Priced, but there is no rate into ${line.currency}.`}>
                        <span style={{ ...AMOUNT, color: "var(--color-text-muted)" }}>n/a</span>
                      </Tooltip>
                    ) : (
                      <Money
                        amount={line.unitValue}
                        high={line.unitValueHigh}
                        uncertain={line.uncertain}
                        hint={
                          line.uncertain
                            ? "Cheapest of this stamp's variants — inferred, not recorded"
                            : undefined
                        }
                        older={line.olderEdition}
                      />
                    )}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <Money amount={line.lineValue} high={line.lineValueHigh} uncertain={line.uncertain} />
                  </div>
                  <RowActionsMenu actions={actions} ariaLabel="Line actions" />
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginTop: "0.75rem" }}>
          {editable && (
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setDraft({ kind: "add" });
              }}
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
          )}
          {/* Beside the lines it fills, and ungated like their `+ catalog value` slots: a
              catalogue value is a fact about the stamp, not about the lot being editable. */}
          <FillCatalogueValuesButton lines={lines} onClick={() => setFilling(true)} />
          {/* Only with a key saved and suggestions on (#3266), and only where lines may be written. */}
          {editable && aiAvailable && !lot.notStamps && (
            <AiSuggestButton
              label="Read lot"
              tooltip="Propose this lot's lines from its description and photos"
              onClick={() => {
                setError(undefined);
                setReadingLot(true);
              }}
            />
          )}
        </div>

        {data && lines.length > 0 && <CompositionTotals data={data} />}
      </DialogBody>

      <DialogFooter>
        <DialogSecondaryButton onClick={onClose}>Close</DialogSecondaryButton>
      </DialogFooter>

      {readingLot && (
        <AuctionLotReadDialog
          collectionId={collectionId}
          lotId={lot.id}
          lotName={lot.title ?? lot.derivedTitle ?? (lot.lotNo ? `Lot ${lot.lotNo}` : "this lot")}
          onClose={() => setReadingLot(false)}
          onSaved={() => {
            setReadingLot(false);
            void reload();
          }}
        />
      )}

      {/* Entering a line is two modals of its own — the stamp browser, then condition and the
          rest — stacked above this one. */}
      {draft.kind !== "none" && (
        <AuctionLotLineDialog
          key={draft.kind === "edit" ? draft.line.id : "add"}
          collectionId={collectionId}
          areas={areas}
          line={draft.kind === "edit" ? draft.line : undefined}
          vendorMapFor={vendorMapFor}
          primaryVendorByArea={primaryVendorByArea}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (isPending) return;
            setDraft({ kind: "none" });
            setError(undefined);
          }}
          onSubmit={(raw) =>
            run(async () => {
              const actions = await import("@/app/actions/auctions");
              return draft.kind === "edit"
                ? actions.updateAuctionLotLineAction(collectionId, draft.line.id, raw)
                : actions.createAuctionLotLineAction(collectionId, lot.id, raw);
            })
          }
        />
      )}

      {/* Quick-add of a missing catalogue value, through the shared dialog over a
          `QuickPriceSubject` — a lot line is a stamp × condition, which satisfies that shape.
          **Portaled to <body>**: this dialog's own panel is transform-centered, which makes it the
          containing block for `position: fixed` descendants, so a nested dialog rendered in place
          would be clipped to it. The stamp picker escapes the same way. */}
      {pricing &&
        typeof document !== "undefined" &&
        createPortal(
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
          isPending={isPending}
          error={priceError}
          onClose={() => {
            if (!isPending) setPricing(null);
          }}
          onVariantsSaved={() => {
            setPricing(null);
            setPriceError(undefined);
            void reload();
          }}
          onSubmit={(entries) => {
            const line = pricing;
            setPriceError(undefined);
            startTransition(async () => {
              const { quickSetCatalogPricesAction } = await import("@/app/actions/stamps");
              // The single's row, whatever format the line is for: a multiple's value derives from
              // it by that format's factor, and only the stamp's Prices tab writes a format row
              // (#343).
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
                await reload();
              }
            });
          }}
        />,
          document.body
        )}

      {filling && (
        <AuctionLotCatalogValuesDialog
          collectionId={collectionId}
          lines={lines}
          areaNameById={areaNameById}
          primaryVendorByArea={primaryVendorByArea}
          vendorMapFor={vendorMapFor}
          onClose={() => setFilling(false)}
          onSaved={() => void reload()}
        />
      )}

      {/* The Valuation dialog (#114) for a line's stamp — what the market has paid, the catalogue
          and what this collection paid, read while a ceiling is being decided (#601). Portaled for
          the same reason the two dialogs above are: this panel is transform-centred, so it would
          otherwise be the containing block for the nested dialog's `position: fixed`. */}
      {valuationStampId &&
        typeof document !== "undefined" &&
        createPortal(
          <PriceDetailsDialog
            target={{ kind: "stamp", collectionId, stampId: valuationStampId }}
            onClose={() => setValuationStampId(null)}
          />,
          document.body
        )}

      {/* The copies of a line's stamp (#2543), portaled for the reason the Valuation dialog is. */}
      {copiesOf &&
        typeof document !== "undefined" &&
        createPortal(
          <InventoryPopupDialog
            collectionId={collectionId}
            areas={areas}
            baseCurrency={lot.baseCurrency}
            target={{ kind: "stamp", stampId: copiesOf.stampId, label: copiesOf.label }}
            onClose={() => setCopiesOf(null)}
          />,
          document.body
        )}
    </DialogShell>
  );
}

/** The lot's own totals: what it is described as holding, what that is worth, and what it costs. */
function CompositionTotals({
  data,
}: {
  data: {
    currency: string;
    lineCount: number;
    quantity: number;
    catalogValue: string | null;
    catalogValueHigh: string | null;
    unpricedLines: number;
    markedLines: number;
    unconvertibleLines: number;
    unsettledLines: number;
    uncertain: boolean;
    olderEditionLines: number;
    allIn: string | null;
    headroom: string | null;
    headroomHigh: string | null;
  };
}) {
  const headroom = data.headroom === null ? null : Number(data.headroom);
  return (
    <div
      style={{
        marginTop: "1rem",
        padding: "0.75rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        background: "var(--color-bg-page)",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "1.5rem", flexWrap: "wrap" }}>
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          {data.lineCount} line{data.lineCount === 1 ? "" : "s"} · {data.quantity} stamp
          {data.quantity === 1 ? "" : "s"}
        </span>
        <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          Catalogue
        </span>
        <Money
          amount={data.catalogValue}
          high={data.catalogValueHigh}
          uncertain={data.uncertain}
          older={{
            count: data.olderEditionLines,
            of: data.lineCount - data.unpricedLines - data.markedLines - data.unconvertibleLines,
          }}
        />
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>All-in</span>
        <Money amount={data.allIn} uncertain={false} />
        <Tooltip content="Catalogue value less what the lot costs at the price it stands at — the seller's premium included, shipping added once on the sale.">
          <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", cursor: "help" }}>
            Headroom
          </span>
        </Tooltip>
        <span
          style={{
            ...AMOUNT,
            color:
              headroom === null
                ? "var(--color-text-muted)"
                : headroom < 0
                  ? "var(--color-error)"
                  : "var(--color-success)",
          }}
        >
          {data.headroom ?? "—"}
          {data.headroomHigh !== null && data.headroomHigh !== data.headroom ? `–${data.headroomHigh}` : ""}{" "}
          {data.currency}
        </span>
      </div>
      {data.unsettledLines > 0 && (
        <p style={NOTE}>
          {`${data.unsettledLines} line${data.unsettledLines === 1 ? "'s" : "s'"} condition is unknown or one of several, so the value is a range — from its lowest condition to its highest. Comparisons and bids use the low end.`}
        </p>
      )}
      {(data.unpricedLines > 0 || data.markedLines > 0 || data.unconvertibleLines > 0) && (
        <p style={NOTE}>
          {data.unpricedLines > 0 &&
            `${data.unpricedLines} line${data.unpricedLines === 1 ? " has" : "s have"} no catalogue price at that condition and format — the total leaves them out. `}
          {data.markedLines > 0 &&
            `${data.markedLines} line${data.markedLines === 1 ? " is" : "s are"} left out because the catalogue gives no price there (— or ?). `}
          {data.unconvertibleLines > 0 &&
            `${data.unconvertibleLines} line${data.unconvertibleLines === 1 ? " is" : "s are"} priced in a currency with no rate into ${data.currency}.`}
        </p>
      )}
    </div>
  );
}
