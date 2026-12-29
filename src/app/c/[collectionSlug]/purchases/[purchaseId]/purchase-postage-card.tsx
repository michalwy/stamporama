"use client";

import { useState } from "react";
import {
  ConfirmDialog,
  DialogActions,
  DialogBody,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { MarkFields, wholeNumber, worthOf, type MarkForm } from "@/app/c/[collectionSlug]/shared/postage-stamp-fields";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import type { CarrierData } from "@/lib/carriers";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { fromCents, postageStampLabel, toCents } from "@/lib/franking-rules";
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
          <ul style={{ listStyle: "none", margin: 0, padding: "0.25rem 0" }}>
            {lines.map((line) => (
              <li key={line.id} style={{ display: "flex", alignItems: "center", gap: "0.625rem", padding: "0.375rem 1.25rem" }}>
                {line.stamp ? (
                  <PostageStampTile stamp={line.stamp} small />
                ) : (
                  <span style={{ color: "var(--color-text-muted)" }}>Deleted stamp</span>
                )}
                {line.stamp?.mark && (
                  <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    {line.stamp.value} {line.stamp.currency}
                  </span>
                )}
                <span style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                  × {line.quantity}
                </span>
                {line.stamp && (
                  <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums" }}>
                    {line.left} left{line.onLetters > 0 && `, ${line.onLetters} on letters`}
                  </span>
                )}
                <span style={{ flex: 1 }} />
                <Tooltip
                  content={
                    openingBalance
                      ? `${line.price} ${currency} ÷ ${line.quantity}`
                      : `(${line.price} + ${line.shippingShare} shipping share) ${currency} ÷ ${line.quantity}`
                  }
                >
                  <span style={{ fontSize: "0.8125rem", fontVariantNumeric: "tabular-nums", color: "var(--color-text-muted)" }}>
                    {line.unitCost} {currency} each
                  </span>
                </Tooltip>
                <span
                  style={{ fontSize: "0.875rem", fontVariantNumeric: "tabular-nums", color: "var(--color-text-secondary)", minWidth: "6rem", textAlign: "right" }}
                >
                  {line.price} {currency}
                </span>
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
              </li>
            ))}
          </ul>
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
  price: string;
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

/** The rows as lines to write; null while one is not complete. An empty row is passed over. */
function linesOf(rows: readonly Row[], stamps: readonly PostageStampData[]): PurchasePostageLineInput[] | null {
  const lines: PurchasePostageLineInput[] = [];
  for (const row of rows) {
    if (rows.length > 1 && !row.quantity.trim() && !row.price.trim()) continue;
    const kind = kindOf(row);
    const quantity = wholeNumber(row.quantity);
    const price = normalizeDecimalInput(row.price).trim();
    if (!kind || !quantity || !/^\d+(\.\d+)?$/.test(price)) return null;
    const over = knownStamp(row, stamps)?.withoutPurchase ?? 0;
    lines.push({ ...kind, quantity, price: Number(price), alreadyCounted: row.alreadyCounted && over > 0 });
  }
  return lines.length > 0 ? lines : null;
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
    alreadyCounted: false,
  });
  const [rows, setRows] = useState<Row[]>(() => [
    line
      ? { ...emptyRow(0), kind: line.stamp?.id ?? "", quantity: String(line.quantity), price: line.price }
      : emptyRow(0),
  ]);
  const setRow = (key: number, patch: Partial<Row>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const lines = linesOf(rows, stamps);
  const total = lines?.reduce((sum, l) => sum + toCents(l.price), 0) ?? 0;

  return (
    <DialogShell
      title={line ? "Edit postage stamps" : "Add postage stamps"}
      onClose={onClose}
      maxWidth="42rem"
      height="min(38rem, calc(100vh - 4rem))"
    >
      <DialogBody>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {rows.map((row, i) => (
            <PostageRow
              key={row.key}
              row={row}
              first={i === 0}
              stamps={stamps}
              carriers={carriers}
              priceLabel={`${priceLabel} for all (${currency})`}
              isPending={isPending}
              editing={line !== undefined}
              kindFixed={line !== undefined && line.onLetters > 0}
              onChange={(patch) => setRow(row.key, patch)}
              onRemove={rows.length > 1 ? () => setRows(rows.filter((r) => r.key !== row.key)) : undefined}
            />
          ))}
          {!line && (
            <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
              <DialogSecondaryButton
                type="button"
                disabled={isPending}
                onClick={() => setRows([...rows, emptyRow(Math.max(...rows.map((r) => r.key)) + 1)])}
              >
                + Another stamp
              </DialogSecondaryButton>
              <span style={{ flex: 1 }} />
              {lines && lines.length > 1 && (
                <span style={{ fontSize: "0.875rem", fontVariantNumeric: "tabular-nums" }}>
                  Together {fromCents(total)} {currency}
                </span>
              )}
            </div>
          )}
          <p style={NOTE}>
            {line && line.onLetters > 0
              ? `Letters have ${line.onLetters} of these, so there cannot be fewer, and they cannot become another stamp.`
              : "They go to the postage stamps you have on hand. A letter they are stuck on costs what you paid for them, with their share of the shipping."}
          </p>
        </div>
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Saving…" : line ? "Save" : "Add stamps"}
        onCancel={onClose}
        cancelDisabled={isPending}
        disabled={isPending || !lines}
        error={error}
        onAction={() => lines && onSubmit(lines)}
      />
    </DialogShell>
  );
}

function PostageRow({
  row,
  first,
  stamps,
  carriers,
  priceLabel,
  isPending,
  editing,
  kindFixed,
  onChange,
  onRemove,
}: {
  row: Row;
  first: boolean;
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  priceLabel: string;
  isPending: boolean;
  editing: boolean;
  /** Letters have stamps from this line, so it stays of this kind. */
  kindFixed: boolean;
  onChange: (patch: Partial<Row>) => void;
  onRemove: (() => void) | undefined;
}) {
  const id = `postage-line-${row.key}`;
  const known = knownStamp(row, stamps);
  const free = known?.withoutPurchase ?? 0;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
        paddingBottom: "1rem",
        borderBottom: "1px solid var(--color-border)",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-end", gap: "0.75rem" }}>
        <div style={{ flex: 2, minWidth: 0 }}>
          <LabelWithError htmlFor={`${id}-kind`}>Stamp</LabelWithError>
          <select
            id={`${id}-kind`}
            value={row.kind}
            onChange={(e) => onChange({ kind: e.target.value, alreadyCounted: false })}
            autoFocus={first}
            disabled={isPending || kindFixed}
            style={{ ...INPUT_STYLE, cursor: "pointer" }}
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
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <LabelWithError htmlFor={`${id}-quantity`}>How many</LabelWithError>
          <NumericInput
            kind="number"
            inputMode="numeric"
            id={`${id}-quantity`}
            value={row.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
            disabled={isPending}
            style={INPUT_STYLE}
          />
        </div>
        <div style={{ flex: 1.25, minWidth: 0 }}>
          <LabelWithError htmlFor={`${id}-price`}>{priceLabel}</LabelWithError>
          <NumericInput
            kind="amount"
            id={`${id}-price`}
            value={row.price}
            onChange={(e) => onChange({ price: e.target.value })}
            disabled={isPending}
            style={INPUT_STYLE}
          />
        </div>
        {!editing && (
          <button
            type="button"
            aria-label="Remove this stamp"
            tabIndex={-1}
            onClick={onRemove}
            disabled={isPending || !onRemove}
            style={{
              border: "none",
              background: "none",
              padding: "0.5rem 0.25rem",
              color: "var(--color-text-muted)",
              cursor: onRemove ? "pointer" : "default",
              visibility: onRemove ? undefined : "hidden",
            }}
          >
            <Icon name="close" size="sm" />
          </button>
        )}
      </div>
      {row.kind === NEW_VALUE && (
        <div style={{ display: "flex", gap: "0.75rem", maxWidth: "18rem" }}>
          <div style={{ flex: 2 }}>
            <LabelWithError htmlFor={`${id}-value`}>Printed value</LabelWithError>
            <NumericInput
              kind="amount"
              id={`${id}-value`}
              value={row.value}
              onChange={(e) => onChange({ value: e.target.value, alreadyCounted: false })}
              disabled={isPending}
              style={INPUT_STYLE}
            />
          </div>
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor={`${id}-currency`}>Currency</LabelWithError>
            <TextInput
              id={`${id}-currency`}
              value={row.valueCurrency}
              onChange={(e) => onChange({ valueCurrency: e.target.value.toUpperCase(), alreadyCounted: false })}
              maxLength={3}
              disabled={isPending}
              style={INPUT_STYLE}
            />
          </div>
        </div>
      )}
      {row.kind === NEW_MARK && (
        <MarkFields
          form={row.mark}
          setForm={(mark) => onChange({ mark, alreadyCounted: false })}
          carriers={carriers}
          isPending={isPending}
        />
      )}
      {!editing && free > 0 && (
        <label style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", fontSize: "0.875rem" }}>
          <input
            type="checkbox"
            checked={row.alreadyCounted}
            onChange={(e) => onChange({ alreadyCounted: e.target.checked })}
            disabled={isPending}
          />
          <span>
            These are already counted{" "}
            <span style={{ color: "var(--color-text-muted)" }}>
              ({free} on hand without a purchase; up to that many get this price, and the count stays as it is)
            </span>
          </span>
        </label>
      )}
    </div>
  );
}
