"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEscapeLayer } from "@/app/escape-stack";
import { useAnchoredPlacement } from "@/app/use-anchored-placement";
import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { Icon } from "@/app/icons";
import { canUseValueOnFile, splitValuesOnFile } from "@/lib/intake-catalog-value";
import type { CatalogPriceMark } from "@/lib/catalog-price-mark";

/**
 * *The catalogue values already on file*, under the intake step's Catalog value field (#3115).
 *
 * The collector typing this year's figure off the paper catalogue often has last edition's figure
 * on file, or the figure for another condition, or another catalogue's — and wants to see them, and
 * often simply take one. Two things, both under the field:
 *
 * - **A shortcut for the likeliest figure**: the newest earlier edition of the primary catalogue for
 *   the same condition × certificate (the context's `previousEdition`), with *Use* — not offered
 *   once the current edition already has a value on file for it (#3204; the field passes null).
 * - **All values on file**, a link opening a roomy popover of a **fixed size** that scrolls inside
 *   (the owner's preference for popovers): every recorded price of the stamp, those for the condition
 *   being answered first, each with *Use*.
 *
 * *Use* only types the figure into the field — nothing is written until the step is confirmed, as
 * with anything typed there, and it lands where the field always writes (the primary catalogue's
 * latest edition, at the single). A figure in another currency is shown without *Use*
 * (`canUseValueOnFile`).
 *
 * **The primary catalogue's current edition stands out** (#3198): its rows — the edition the field
 * writes to — are tinted, carry an accent edge and a *current* tag by the year, so among older
 * editions and other catalogues the one that counts is found without reading the years.
 *
 * The popover is an **escape layer** of its own (#1733's reason): it opens over the Set condition
 * dialog, so Escape closes it alone and the dialog needs to know nothing about it.
 *
 * **A row of the run shows the same line** (#3213), under its own value field. A run reads its
 * values in one read for all its rows, which has room for the shortcut and the count but not for
 * every stamp's list — so there `values` is null until the popover is first opened (`onOpen`), the
 * link counts off `count` meanwhile, and the popover says it is reading.
 */

export interface ValueOnFile {
  catalogNameId: string;
  catalogLabel: string;
  editionYear: number;
  conditionAbbreviation: string;
  certificateStatusName: string | null;
  formatAbbreviation: string | null;
  price: string;
  mark: CatalogPriceMark | null;
  currency: string;
  isTarget: boolean;
  sameAxes: boolean;
  olderEdition: boolean;
}

export interface PreviousEditionValue {
  editionYear: number;
  price: string;
  mark: CatalogPriceMark | null;
  currency: string;
}

const LINK_BUTTON: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  fontWeight: 500,
  cursor: "pointer",
};

const USE_BUTTON: React.CSSProperties = {
  padding: "0.0625rem 0.5rem",
  border: "1px solid color-mix(in srgb, var(--color-accent) 45%, transparent)",
  borderRadius: "0.3125rem",
  background: "color-mix(in srgb, var(--color-accent) 12%, transparent)",
  color: "var(--color-accent)",
  fontSize: "0.75rem",
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const POPOVER_WIDTH_REM = 40;
const POPOVER_HEIGHT_REM = 26;

const TD: React.CSSProperties = {
  padding: "0.375rem 0.625rem",
  borderBottom: "1px solid var(--color-border)",
  whiteSpace: "nowrap",
  verticalAlign: "middle",
};

const SECTION_TD: React.CSSProperties = {
  padding: "0.75rem 1rem 0.25rem",
  fontSize: "0.6875rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
};

const CURRENT_ROW: React.CSSProperties = {
  background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
};

const CURRENT_FIRST_CELL: React.CSSProperties = {
  boxShadow: "inset 3px 0 0 var(--color-accent)",
  fontWeight: 600,
};

const CURRENT_TAG: React.CSSProperties = {
  padding: "0 0.375rem",
  border: "1px solid color-mix(in srgb, var(--color-accent) 45%, transparent)",
  borderRadius: "999px",
  color: "var(--color-accent)",
  fontSize: "0.625rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  lineHeight: 1.5,
};

function shown(v: { price: string; mark: CatalogPriceMark | null; currency: string }): string {
  return v.mark ? v.price : `${v.price} ${v.currency}`;
}

export function IntakeCatalogValuesOnFile({
  values,
  count: knownCount,
  onOpen,
  error = null,
  previous,
  primaryCatalogNameId,
  currentEditionYear,
  currency,
  subject,
  conditionChosen,
  disabled,
  onUse,
}: {
  /** Every value on file for the stamp, newest edition first (the context's `otherPrices`) — or
   * null while a caller that reads the list only once it is opened has not read it yet (#3213). */
  values: ValueOnFile[] | null;
  /** How many values the list will hold, for a caller whose `values` are not read yet. */
  count?: number;
  /** The popover is being opened — where such a caller starts its read. */
  onOpen?: () => void;
  /** That read failed: said in the popover in place of the list. */
  error?: string | null;
  /** The primary catalogue's newest earlier edition on the same axes, or null. */
  previous: PreviousEditionValue | null;
  primaryCatalogNameId: string;
  /** The primary catalogue's current edition — the one the field writes to; its rows are highlighted. */
  currentEditionYear: number;
  /** The field's currency — the primary catalogue's. */
  currency: string;
  /** The chosen condition × certificate as chips, for the first section's heading. */
  subject: React.ReactNode;
  /** No condition yet: nothing can be typed into the field, so nothing is offered for *Use*. */
  conditionChosen: boolean;
  disabled: boolean;
  onUse: (price: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const split = values ? splitValuesOnFile(values, primaryCatalogNameId) : null;
  const same = split?.same ?? [];
  const other = split?.other ?? [];
  // Off the list once it is read; before that, off what the caller's own read counted.
  const count = split ? same.length + other.length : (knownCount ?? 0);
  const canUse = conditionChosen && !disabled;

  if (!previous && count === 0) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "0.5rem",
        marginTop: "0.375rem",
        fontSize: "0.75rem",
        color: "var(--color-text-muted)",
      }}
    >
      {previous && conditionChosen && (
        <>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
            {previous.editionYear} edition <StalePriceIcon /> for {subject}:{" "}
            <b style={{ color: "var(--color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
              {shown(previous)}
            </b>
          </span>
          {canUseValueOnFile(previous, currency) && (
            <button
              type="button"
              tabIndex={-1}
              disabled={!canUse}
              onClick={() => onUse(previous.price)}
              title={`Type ${shown(previous)} into Catalog value`}
              style={USE_BUTTON}
            >
              Use
            </button>
          )}
          {count > 0 && <span aria-hidden>·</span>}
        </>
      )}
      {count > 0 && (
        <button
          ref={triggerRef}
          type="button"
          tabIndex={-1}
          aria-expanded={open}
          onClick={() => {
            if (!open) onOpen?.();
            setOpen((o) => !o);
          }}
          style={LINK_BUTTON}
        >
          All values on file · {count} ▸
        </button>
      )}
      {open && (
        <ValuesOnFilePopover
          anchor={triggerRef}
          same={same}
          other={other}
          status={error ? error : split ? null : "Reading the values on file…"}
          isCurrent={(v) => v.catalogNameId === primaryCatalogNameId && v.editionYear === currentEditionYear}
          currency={currency}
          subject={subject}
          conditionChosen={conditionChosen}
          canUse={canUse}
          onUse={(price) => {
            setOpen(false);
            onUse(price);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function ValuesOnFilePopover({
  anchor,
  same,
  other,
  status,
  isCurrent,
  currency,
  subject,
  conditionChosen,
  canUse,
  onUse,
  onClose,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  same: ValueOnFile[];
  other: ValueOnFile[];
  /** In place of the list while it is not there (#3213): being read, or why it could not be. */
  status: string | null;
  /** The primary catalogue's current edition (#3198): highlighted. */
  isCurrent: (v: ValueOnFile) => boolean;
  currency: string;
  subject: React.ReactNode;
  conditionChosen: boolean;
  canUse: boolean;
  onUse: (price: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { style: placement } = useAnchoredPlacement({
    open: true,
    anchor,
    floatingRef: ref,
    maxHeightRem: POPOVER_HEIGHT_REM,
  });

  useEscapeLayer(onClose);

  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      const t = e.target as Node;
      // The trigger toggles it itself; closing here as well would reopen it on the same click.
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    }
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [anchor, onClose]);

  if (typeof document === "undefined") return null;

  const row = (v: ValueOnFile, i: number) => {
    const current = isCurrent(v);
    return (
      <tr
        key={i}
        data-current-edition={current || undefined}
        style={{
          color: current || v.sameAxes ? "var(--color-text-primary)" : "var(--color-text-secondary)",
          ...(current ? CURRENT_ROW : null),
        }}
      >
        <td style={{ ...TD, paddingLeft: "1rem", whiteSpace: "normal", ...(current ? CURRENT_FIRST_CELL : null) }}>
          {v.catalogLabel}
        </td>
        <td style={TD}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
            <span style={current ? { fontWeight: 600 } : undefined}>{v.editionYear}</span>
            {v.olderEdition && <StalePriceIcon />}
            {current && (
              <span style={CURRENT_TAG} title="The primary catalogue's current edition: Catalog value writes here">
                current
              </span>
            )}
          </span>
        </td>
        <td style={TD}>
          {v.conditionAbbreviation}
          {v.certificateStatusName ? ` · ${v.certificateStatusName}` : ""}
          {v.formatAbbreviation ? ` · ${v.formatAbbreviation}` : ""}
        </td>
        <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{shown(v)}</td>
        <td style={{ ...TD, paddingRight: "1rem", textAlign: "right", width: "1%" }}>
          {canUseValueOnFile(v, currency) ? (
            <button
              type="button"
              disabled={!canUse}
              onClick={() => onUse(v.price)}
              title={`Type ${shown(v)} into Catalog value`}
              style={{ ...USE_BUTTON, ...(canUse ? null : { opacity: 0.5, cursor: "default" }) }}
            >
              Use
            </button>
          ) : (
            <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>other currency</span>
          )}
        </td>
      </tr>
    );
  };

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Catalogue values on file"
      style={{
        ...placement,
        zIndex: 300,
        width: `${POPOVER_WIDTH_REM}rem`,
        // A fixed size, scrolling inside (the owner's preference for popovers): the box does not
        // jump with the number of rows. The placement's own ceiling still wins on a short window.
        height: `${POPOVER_HEIGHT_REM}rem`,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        border: "1px solid var(--color-border-strong)",
        borderRadius: "0.625rem",
        background: "var(--color-bg-elevated)",
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.28)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.5rem",
          padding: "0.625rem 1rem",
          borderBottom: "1px solid var(--color-border)",
        }}
      >
        <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          Catalogue values on file
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ border: "none", background: "none", color: "var(--color-text-muted)", cursor: "pointer", lineHeight: 1 }}
        >
          <Icon name="close" size="sm" />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
        {status && (
          <p style={{ margin: 0, padding: "0.75rem 1rem", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
            {status}
          </p>
        )}
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8125rem" }}>
          <tbody>
            {same.length > 0 && (
              <tr>
                <td colSpan={5} style={SECTION_TD}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                    For {subject} — the condition you picked
                  </span>
                </td>
              </tr>
            )}
            {same.map(row)}
            {other.length > 0 && (
              <tr>
                <td colSpan={5} style={SECTION_TD}>
                  {conditionChosen ? "Other conditions" : "All values"}
                </td>
              </tr>
            )}
            {other.map(row)}
          </tbody>
        </table>
      </div>
      <div
        style={{
          padding: "0.5rem 1rem",
          borderTop: "1px solid var(--color-border)",
          fontSize: "0.75rem",
          color: "var(--color-text-muted)",
        }}
      >
        {conditionChosen
          ? "Use types the figure into Catalog value — nothing is saved until you finish the step."
          : "Pick a condition first to use one of these."}
      </div>
    </div>,
    document.body
  );
}
