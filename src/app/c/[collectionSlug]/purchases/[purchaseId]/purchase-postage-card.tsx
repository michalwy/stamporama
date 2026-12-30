"use client";

import { useState } from "react";
import {
  ConfirmDialog,
  DIALOG_MAX_WIDTH,
  DialogActions,
  DialogSecondaryButton,
  DialogShell,
} from "@/app/dialog-shell";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { MarkFieldsInLine, wholeNumber, worthOf, type MarkForm } from "@/app/c/[collectionSlug]/shared/postage-stamp-fields";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import type { CarrierData } from "@/lib/carriers";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { faceValueOf, fromCents, postageStampLabel, toCents } from "@/lib/franking-rules";
import type { PostageStampData } from "@/lib/postage-stamps";
import type { PostageKindChoice, PurchasePostageLineInput } from "@/lib/purchase-postage";
import type { PurchasePostageLineData } from "@/lib/purchases";

// An order's **postage stamps** for franking letters (#3753, ADR-0105): which kind, how many and what was paid
// for them. Each line is a batch in its kind's stock and takes its share of the shipping, and a letter
// franked from it costs that, not the value printed on the stamps.
//
// Drawn only while the order has a line, as the packing supplies are (#1907): adding is the header's
// `⋮ → Add postage stamps`, whose dialog lives here whether or not the card is drawn.

type ActionResult = { status: string; message?: string };

interface PurchasePostageCardProps {
  collectionId: string;
  purchaseId: string;
  currency: string;
  openingBalance: boolean;
  lines: readonly PurchasePostageLineData[];
  /** Every kind the collection has: what a line can name, and what is on hand without a purchase. */
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  baseCurrency: string;
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  isPending: boolean;
  error: string | undefined;
  /** The screen's own runner: clears the error, runs the action, refreshes on success. */
  run: (fn: () => Promise<ActionResult>, onDone?: () => void) => void;
  clearError: () => void;
}

type Dialog =
  | { kind: "none" }
  | { kind: "edit"; line: PurchasePostageLineData }
  | { kind: "delete"; line: PurchasePostageLineData };

const NOTE: React.CSSProperties = { margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)", lineHeight: 1.5 };

// Columns that stand together at the left, whatever the window's width: a count is read with its price (#3764).
const HEAD: React.CSSProperties = {
  padding: "0.5rem 1.25rem",
  fontSize: "0.8125rem",
  fontWeight: 500,
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};
const CELL: React.CSSProperties = {
  padding: "0.5rem 1.25rem",
  fontSize: "0.9375rem",
  color: "var(--color-text-primary)",
  whiteSpace: "nowrap",
};
const NUMBER: React.CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums" };

function lineLabel(line: PurchasePostageLineData): string {
  return line.stamp ? postageStampLabel(line.stamp) : "a deleted stamp";
}

export function PurchasePostageCard({
  collectionId,
  purchaseId,
  currency,
  openingBalance,
  lines,
  stamps,
  carriers,
  baseCurrency,
  adding,
  onAddingChange,
  isPending,
  error,
  run,
  clearError,
}: PurchasePostageCardProps) {
  const [dialog, setDialog] = useState<Dialog>({ kind: "none" });

  function close() {
    if (isPending) return;
    setDialog({ kind: "none" });
    onAddingChange(false);
    clearError();
  }
  function open(next: Dialog) {
    clearError();
    setDialog(next);
  }
  const shared = {
    stamps,
    carriers,
    currency,
    baseCurrency,
    priceLabel: openingBalance ? "Value" : "Price",
    isPending,
    error,
    onClose: close,
  };

  return (
    <>
      {lines.length > 0 && (
        <section style={{ border: "1px solid var(--color-border)", borderRadius: "0.75rem", background: "var(--color-bg-elevated)" }}>
          <div
            style={{
              padding: "0.75rem 1.25rem",
              display: "flex",
              alignItems: "center",
              gap: "0.625rem",
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>Postage stamps</span>
            <span style={CHIP}>{lines.length}</span>
          </div>
          <div style={{ overflowX: "auto", padding: "0.25rem 0" }}>
            <table style={{ borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th scope="col" style={{ ...HEAD, textAlign: "left", minWidth: "14rem" }}>Stamp</th>
                  <th scope="col" style={{ ...HEAD, ...NUMBER }}>Bought</th>
                  <th scope="col" style={{ ...HEAD, ...NUMBER }}>Left</th>
                  <th scope="col" style={{ ...HEAD, ...NUMBER }}>On letters</th>
                  <th scope="col" style={{ ...HEAD, ...NUMBER }}>Cost of one</th>
                  <th scope="col" style={{ ...HEAD, ...NUMBER }}>{shared.priceLabel} for all</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} style={{ borderTop: "1px solid var(--color-border)" }}>
                    <td style={CELL}>
                      {line.stamp ? (
                        <span style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                          <span style={{ display: "inline-flex", justifyContent: "center", minWidth: "2.75rem" }}>
                            <PostageStampTile stamp={line.stamp} small />
                          </span>
                          <span style={{ fontWeight: 600 }}>{postageStampLabel(line.stamp)}</span>
                          {line.stamp.mark && (
                            <span style={{ color: "var(--color-text-secondary)" }}>
                              {line.stamp.value} {line.stamp.currency}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span style={{ color: "var(--color-text-muted)" }}>Deleted stamp</span>
                      )}
                    </td>
                    <td style={{ ...CELL, ...NUMBER }}>{line.quantity}</td>
                    <td style={{ ...CELL, ...NUMBER }}>{line.stamp ? line.left : "—"}</td>
                    <td style={{ ...CELL, ...NUMBER }}>{line.stamp ? line.onLetters : "—"}</td>
                    <td style={{ ...CELL, ...NUMBER }}>
                      <Tooltip
                        content={
                          openingBalance
                            ? `${line.price} ${currency} ÷ ${line.quantity} = ${line.unitCost}`
                            : `(${line.price} + ${line.shippingShare} shipping share) ${currency} ÷ ${line.quantity} = ${line.unitCost}`
                        }
                      >
                        <span>
                          {Number(line.unitCost).toFixed(2)} {currency}
                        </span>
                      </Tooltip>
                    </td>
                    <td style={{ ...CELL, ...NUMBER, fontWeight: 600 }}>
                      {line.price} {currency}
                    </td>
                    <td style={{ ...CELL, paddingLeft: 0 }}>
                      <RowActionsMenu
                        ariaLabel={`${lineLabel(line)} actions`}
                        actions={[
                          { key: "edit", label: "Edit line", icon: "edit", onSelect: () => open({ kind: "edit", line }) },
                          {
                            key: "delete",
                            label: "Delete line",
                            icon: "delete",
                            danger: true,
                            separatorBefore: true,
                            disabled: line.onLetters > 0,
                            hint: line.onLetters > 0 ? "Not while letters have stamps from it" : undefined,
                            onSelect: () => open({ kind: "delete", line }),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {adding && (
        <PostageLinesDialog
          {...shared}
          onSubmit={(inputs) =>
            run(
              async () => {
                const { addPurchasePostageLinesAction } = await import("@/app/actions/postage-stamps");
                return addPurchasePostageLinesAction(collectionId, purchaseId, inputs);
              },
              () => onAddingChange(false)
            )
          }
        />
      )}
      {dialog.kind === "edit" && (
        <PostageLinesDialog
          {...shared}
          line={dialog.line}
          onSubmit={([input]) =>
            run(
              async () => {
                const { updatePurchasePostageLineAction } = await import("@/app/actions/postage-stamps");
                return updatePurchasePostageLineAction(collectionId, dialog.line.id, input);
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}
      {dialog.kind === "delete" && (
        <ConfirmDialog
          title="Delete postage line"
          message={`This removes ${dialog.line.quantity} × ${lineLabel(dialog.line)} (${dialog.line.price} ${currency}) from the ${openingBalance ? "opening balance" : "order"}${dialog.line.left > 0 ? `, and takes ${dialog.line.left} out of the postage stamps on hand` : ""}.`}
          actionLabel="Delete line"
          pendingLabel="Deleting…"
          variant="destructive"
          isPending={isPending}
          error={error}
          onClose={close}
          onConfirm={() =>
            run(
              async () => {
                const { deletePurchasePostageLineAction } = await import("@/app/actions/postage-stamps");
                return deletePurchasePostageLineAction(collectionId, dialog.line.id);
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}
    </>
  );
}

// ── The dialog ───────────────────────────────────────────────────────────────

/** A row's kind: a stamp's id, or a new one with or without a printed value. */
const NEW_VALUE = "new-value";
const NEW_MARK = "new-mark";

interface Row {
  key: number;
  kind: string;
  value: string;
  valueCurrency: string;
  mark: MarkForm;
  quantity: string;
  /** As typed; "" while it is the worked-out one ({@link workedOutPrice}). */
  price: string;
  /** Just emptied and still being typed in, so the worked-out price does not jump in under the cursor. */
  priceEmptied: boolean;
  alreadyCounted: boolean;
}

/** The kind a row names, as far as it is there already. */
function knownStamp(row: Row, stamps: readonly PostageStampData[]): PostageStampData | undefined {
  if (row.kind === NEW_VALUE) {
    const cents = toCents(normalizeDecimalInput(row.value).trim());
    return stamps.find((s) => s.mark === null && s.currency === row.valueCurrency && toCents(s.value) === cents);
  }
  if (row.kind === NEW_MARK) {
    const mark = row.mark.mark.trim().toLowerCase();
    return stamps.find((s) => s.mark?.toLowerCase() === mark);
  }
  return stamps.find((s) => s.id === row.kind);
}

function kindOf(row: Row): PostageKindChoice | null {
  if (row.kind === NEW_VALUE) {
    const value = normalizeDecimalInput(row.value).trim();
    return toCents(value) > 0 && row.valueCurrency.length === 3 ? { mark: null, value, currency: row.valueCurrency } : null;
  }
  if (row.kind === NEW_MARK) {
    const worth = worthOf(row.mark);
    return row.mark.mark.trim() && worth ? { mark: row.mark.mark, worth, abroad: row.mark.abroad } : null;
  }
  return row.kind ? { stampId: row.kind } : null;
}

interface PriceTerms {
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  /** The purchase's. */
  currency: string;
}

/** What one stamp of the row pays; null while that is not known. */
function oneOf(row: Row, { stamps, carriers }: PriceTerms): { value: string; currency: string } | null {
  if (row.kind === NEW_VALUE) return { value: normalizeDecimalInput(row.value).trim(), currency: row.valueCurrency };
  if (row.kind === NEW_MARK) {
    const worth = worthOf(row.mark);
    if (!worth || !("serviceId" in worth)) return worth;
    const service = carriers.flatMap((c) => c.services).find((s) => s.id === worth.serviceId);
    return service ? { value: service.cost, currency: service.currency } : null;
  }
  return stamps.find((s) => s.id === row.kind) ?? null;
}

/** The price until one is typed: how many × what one pays. "" where that says nothing. */
function workedOutPrice(row: Row, terms: PriceTerms): string {
  const one = oneOf(row, terms);
  return (one && faceValueOf(one, wholeNumber(row.quantity) ?? 0, terms.currency)) ?? "";
}

/** The rows as lines to write; null while one is not complete. An empty row is passed over. */
function linesOf(rows: readonly Row[], terms: PriceTerms): PurchasePostageLineInput[] | null {
  const lines: PurchasePostageLineInput[] = [];
  for (const row of rows) {
    if (rows.length > 1 && !row.quantity.trim() && !row.price.trim()) continue;
    const kind = kindOf(row);
    const quantity = wholeNumber(row.quantity);
    const price = normalizeDecimalInput(row.price).trim() || workedOutPrice(row, terms);
    if (!kind || !quantity || !/^\d+(\.\d+)?$/.test(price)) return null;
    const over = knownStamp(row, terms.stamps)?.withoutPurchase ?? 0;
    lines.push({ ...kind, quantity, price: Number(price), alreadyCounted: row.alreadyCounted && over > 0 });
  }
  return lines.length > 0 ? lines : null;
}

/** The list is showing its options, where Enter picks one. */
function isListOpen(select: HTMLSelectElement): boolean {
  return CSS.supports("selector(:open)") && select.matches(":open");
}

/** Several kinds at once, or the one line that is edited. */
function PostageLinesDialog({
  line,
  stamps,
  carriers,
  currency,
  baseCurrency,
  priceLabel,
  isPending,
  error,
  onClose,
  onSubmit,
}: {
  line?: PurchasePostageLineData;
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  currency: string;
  baseCurrency: string;
  priceLabel: string;
  isPending: boolean;
  error: string | undefined;
  onClose: () => void;
  onSubmit: (lines: PurchasePostageLineInput[]) => void;
}) {
  const stampCurrency = stamps[0]?.currency ?? baseCurrency;
  const emptyRow = (key: number): Row => ({
    key,
    kind: stamps[0]?.id ?? NEW_VALUE,
    value: "",
    valueCurrency: stampCurrency,
    mark: { mark: "", serviceId: "", value: "", currency: stampCurrency, abroad: false },
    quantity: "",
    price: "",
    priceEmptied: false,
    alreadyCounted: false,
  });
  const [rows, setRows] = useState<Row[]>(() => [
    line
      ? { ...emptyRow(0), kind: line.stamp?.id ?? "", quantity: String(line.quantity), price: line.price }
      : emptyRow(0),
  ]);
  const setRow = (key: number, patch: Partial<Row>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const terms: PriceTerms = { stamps, carriers, currency };
  const lines = linesOf(rows, terms);
  const total = lines?.reduce((sum, l) => sum + toCents(l.price), 0) ?? 0;

  return (
    <DialogShell
      title={line ? "Edit postage stamps" : "Add postage stamps"}
      onClose={onClose}
      maxWidth={`min(72rem, ${DIALOG_MAX_WIDTH})`}
      height={line ? undefined : "min(42rem, calc(100vh - 4rem))"}
    >
      {/* A form, so that Enter in any field adds the stamps (#3764). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (lines && !isPending) onSubmit(lines);
        }}
        // A closed list does not submit its form by itself, and the window opens with the cursor on one.
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.target instanceof HTMLSelectElement) || isListOpen(e.target)) return;
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 1.5rem" }}>
          <div
            style={{
              ...ROW_GRID,
              position: "sticky",
              top: 0,
              zIndex: 1,
              padding: "1rem 0 0.5rem",
              background: "var(--color-bg-elevated)",
              borderBottom: "1px solid var(--color-border)",
              fontSize: "0.875rem",
              fontWeight: 500,
              color: "var(--color-text-secondary)",
            }}
          >
            <span>Stamp</span>
            <span>How many</span>
            <span style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
              {priceLabel} for all ({currency})
              <InfoHint>
                How many × what one pays, until you type another. Clear the field to have it worked out again. It stays
                empty for a stamp in another currency.
              </InfoHint>
            </span>
          </div>
          {rows.map((row) => (
            <PostageRow
              key={row.key}
              row={row}
              stamps={stamps}
              carriers={carriers}
              workedOut={workedOutPrice(row, terms)}
              isPending={isPending}
              editing={line !== undefined}
              kindFixed={line !== undefined && line.onLetters > 0}
              onChange={(patch) => setRow(row.key, patch)}
              onRemove={rows.length > 1 ? () => setRows(rows.filter((r) => r.key !== row.key)) : undefined}
            />
          ))}
        </div>
        <div
          style={{
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            gap: "1.5rem",
            padding: "0.875rem 1.5rem",
            borderTop: "1px solid var(--color-border)",
          }}
        >
          {!line && (
            <DialogSecondaryButton
              type="button"
              disabled={isPending}
              style={{ flexShrink: 0 }}
              onClick={() => setRows([...rows, emptyRow(Math.max(...rows.map((r) => r.key)) + 1)])}
            >
              + Another stamp
            </DialogSecondaryButton>
          )}
          <p style={{ ...NOTE, flex: 1 }}>
            {line && line.onLetters > 0
              ? `Letters have ${line.onLetters} of these, so there cannot be fewer, and they cannot become another stamp.`
              : "A letter they are stuck on costs what you paid for them, with their share of the shipping."}
          </p>
          {lines && lines.length > 1 && (
            <span style={{ flexShrink: 0, fontSize: "0.9375rem", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              Together {fromCents(total)} {currency}
            </span>
          )}
        </div>
        <DialogActions
          actionLabel={isPending ? "Saving…" : line ? "Save" : "Add stamps"}
          onCancel={onClose}
          cancelDisabled={isPending}
          disabled={isPending || !lines}
          error={error}
        />
      </form>
    </DialogShell>
  );
}

/** The stamp with all that says which it is, how many, the price, and the way out of the row. */
const ROW_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 6.5rem 10rem 1.75rem",
  columnGap: "1rem",
  alignItems: "center",
};

/** One position, always one line (#3764). */
function PostageRow({
  row,
  stamps,
  carriers,
  workedOut,
  isPending,
  editing,
  kindFixed,
  onChange,
  onRemove,
}: {
  row: Row;
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  /** The price while none is typed. */
  workedOut: string;
  isPending: boolean;
  editing: boolean;
  /** Letters have stamps from this line, so it stays of this kind. */
  kindFixed: boolean;
  onChange: (patch: Partial<Row>) => void;
  onRemove: (() => void) | undefined;
}) {
  const free = knownStamp(row, stamps)?.withoutPurchase ?? 0;
  return (
    <div style={{ ...ROW_GRID, padding: "0.75rem 0", borderBottom: "1px solid var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.625rem", minWidth: 0 }}>
        <select
          aria-label="Stamp"
          value={row.kind}
          onChange={(e) => onChange({ kind: e.target.value, alreadyCounted: false })}
          // A row added later takes the cursor, and so scrolls into view.
          autoFocus
          disabled={isPending || kindFixed}
          style={{
            ...INPUT_STYLE,
            flex: "1 1 0",
            width: 0,
            minWidth: "8rem",
            maxWidth: row.kind === NEW_MARK ? "16rem" : "26rem",
            cursor: "pointer",
          }}
        >
          {row.kind === "" && <option value="">Choose a stamp</option>}
          {stamps.map((s) => (
            <option key={s.id} value={s.id}>
              {s.mark === null ? postageStampLabel(s) : `${s.mark} (${s.value} ${s.currency})`}
            </option>
          ))}
          <option value={NEW_VALUE}>Another printed value…</option>
          <option value={NEW_MARK}>Another without a printed value…</option>
        </select>
        {row.kind === NEW_VALUE && (
          <>
            <NumericInput
              kind="amount"
              aria-label="Printed value"
              placeholder="Printed value"
              value={row.value}
              onChange={(e) => onChange({ value: e.target.value, alreadyCounted: false })}
              disabled={isPending}
              style={{ ...INPUT_STYLE, width: "7.5rem", flexShrink: 0 }}
            />
            <TextInput
              aria-label="Currency"
              placeholder="Currency"
              value={row.valueCurrency}
              onChange={(e) => onChange({ valueCurrency: e.target.value.toUpperCase(), alreadyCounted: false })}
              maxLength={3}
              disabled={isPending}
              style={{ ...INPUT_STYLE, width: "4.5rem", flexShrink: 0 }}
            />
          </>
        )}
        {row.kind === NEW_MARK && (
          <MarkFieldsInLine
            form={row.mark}
            setForm={(mark) => onChange({ mark, alreadyCounted: false })}
            carriers={carriers}
            isPending={isPending}
          />
        )}
        {!editing && free > 0 && (
          <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "0.375rem", flexShrink: 0 }}>
            <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
              <input
                type="checkbox"
                checked={row.alreadyCounted}
                onChange={(e) => onChange({ alreadyCounted: e.target.checked })}
                disabled={isPending}
              />
              Already counted
            </label>
            <InfoHint>
              Tick it if you entered these before, or they are counted twice. You have {free} on hand without a purchase:
              up to that many get this price, and only the rest is added.
            </InfoHint>
          </span>
        )}
      </div>
      <NumericInput
        kind="number"
        inputMode="numeric"
        aria-label="How many"
        value={row.quantity}
        onChange={(e) => onChange({ quantity: e.target.value })}
        disabled={isPending}
        style={INPUT_STYLE}
      />
      <NumericInput
        kind="amount"
        aria-label="Price for all"
        value={row.price || (row.priceEmptied ? "" : workedOut)}
        placeholder={workedOut}
        onChange={(e) => onChange({ price: e.target.value, priceEmptied: e.target.value === "" })}
        onBlur={() => row.priceEmptied && onChange({ priceEmptied: false })}
        disabled={isPending}
        style={INPUT_STYLE}
      />
      {!editing && onRemove && (
        <button
          type="button"
          aria-label="Remove this stamp"
          tabIndex={-1}
          onClick={onRemove}
          disabled={isPending}
          style={{ border: "none", background: "none", padding: "0.5rem 0.25rem", color: "var(--color-text-muted)", cursor: "pointer" }}
        >
          <Icon name="close" size="sm" />
        </button>
      )}
    </div>
  );
}
