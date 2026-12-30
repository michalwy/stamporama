"use client";

import { useState } from "react";
import {
  ConfirmDialog,
  DialogActions,
  DialogBody,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { MarkFields, wholeNumber, worthOf, type MarkForm } from "@/app/c/[collectionSlug]/shared/postage-stamp-fields";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import type { CarrierData } from "@/lib/carriers";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { faceValueOf, postageStampLabel, toCents } from "@/lib/franking-rules";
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
        <PostageLineDialog
          {...shared}
          onSubmit={(input) =>
            run(
              async () => {
                const { addPurchasePostageLinesAction } = await import("@/app/actions/postage-stamps");
                return addPurchasePostageLinesAction(collectionId, purchaseId, [input]);
              },
              () => onAddingChange(false)
            )
          }
        />
      )}
      {dialog.kind === "edit" && (
        <PostageLineDialog
          {...shared}
          line={dialog.line}
          onSubmit={(input) =>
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

/** The form's kind: a stamp's id, or a new one with or without a printed value. */
const NEW_VALUE = "new-value";
const NEW_MARK = "new-mark";

interface LineForm {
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

/** The kind the form names, as far as it is there already. */
function knownStamp(form: LineForm, stamps: readonly PostageStampData[]): PostageStampData | undefined {
  if (form.kind === NEW_VALUE) {
    const cents = toCents(normalizeDecimalInput(form.value).trim());
    return stamps.find((s) => s.mark === null && s.currency === form.valueCurrency && toCents(s.value) === cents);
  }
  if (form.kind === NEW_MARK) {
    const mark = form.mark.mark.trim().toLowerCase();
    return stamps.find((s) => s.mark?.toLowerCase() === mark);
  }
  return stamps.find((s) => s.id === form.kind);
}

function kindOf(form: LineForm): PostageKindChoice | null {
  if (form.kind === NEW_VALUE) {
    const value = normalizeDecimalInput(form.value).trim();
    return toCents(value) > 0 && form.valueCurrency.length === 3 ? { mark: null, value, currency: form.valueCurrency } : null;
  }
  if (form.kind === NEW_MARK) {
    const worth = worthOf(form.mark);
    return form.mark.mark.trim() && worth ? { mark: form.mark.mark, worth, abroad: form.mark.abroad } : null;
  }
  return form.kind ? { stampId: form.kind } : null;
}

interface PriceTerms {
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  /** The purchase's. */
  currency: string;
}

/** What one of them pays; null while that is not known. */
function oneOf(form: LineForm, { stamps, carriers }: PriceTerms): { value: string; currency: string } | null {
  if (form.kind === NEW_VALUE) return { value: normalizeDecimalInput(form.value).trim(), currency: form.valueCurrency };
  if (form.kind === NEW_MARK) {
    const worth = worthOf(form.mark);
    if (!worth || !("serviceId" in worth)) return worth;
    const service = carriers.flatMap((c) => c.services).find((s) => s.id === worth.serviceId);
    return service ? { value: service.cost, currency: service.currency } : null;
  }
  return stamps.find((s) => s.id === form.kind) ?? null;
}

/** The price until one is typed: how many × what one pays. "" where that says nothing. */
function workedOutPrice(form: LineForm, terms: PriceTerms): string {
  const one = oneOf(form, terms);
  return (one && faceValueOf(one, wholeNumber(form.quantity) ?? 0, terms.currency)) ?? "";
}

/** The line to write; null while the form is not complete. */
function lineOf(form: LineForm, terms: PriceTerms): PurchasePostageLineInput | null {
  const kind = kindOf(form);
  const quantity = wholeNumber(form.quantity);
  const price = normalizeDecimalInput(form.price).trim() || workedOutPrice(form, terms);
  if (!kind || !quantity || !/^\d+(\.\d+)?$/.test(price)) return null;
  const over = knownStamp(form, terms.stamps)?.withoutPurchase ?? 0;
  return { ...kind, quantity, price: Number(price), alreadyCounted: form.alreadyCounted && over > 0 };
}

const PAIR: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" };

/** The list is showing its options, where Enter picks one. */
function isListOpen(select: HTMLSelectElement): boolean {
  return CSS.supports("selector(:open)") && select.matches(":open");
}

/** One kind of stamp: several are added one after another (the owner, 2026-12-30, #3766). */
function PostageLineDialog({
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
  onSubmit: (line: PurchasePostageLineInput) => void;
}) {
  const [form, setForm] = useState<LineForm>(() => {
    const stampCurrency = stamps[0]?.currency ?? baseCurrency;
    return {
      kind: line ? (line.stamp?.id ?? "") : (stamps[0]?.id ?? NEW_VALUE),
      value: "",
      valueCurrency: stampCurrency,
      mark: { mark: "", serviceId: "", value: "", currency: stampCurrency, abroad: false },
      quantity: line ? String(line.quantity) : "",
      price: line?.price ?? "",
      priceEmptied: false,
      alreadyCounted: false,
    };
  });
  const set = (patch: Partial<LineForm>) => setForm({ ...form, ...patch });

  const terms: PriceTerms = { stamps, carriers, currency };
  const input = lineOf(form, terms);
  const workedOut = workedOutPrice(form, terms);
  const free = knownStamp(form, stamps)?.withoutPurchase ?? 0;
  const onLetters = line?.onLetters ?? 0;

  return (
    <DialogShell title={line ? "Edit postage stamps" : "Add postage stamps"} onClose={onClose} maxWidth="34rem">
      {/* A form, so that Enter in any field saves (#3764). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (input && !isPending) onSubmit(input);
        }}
        // A closed list does not submit its form by itself, and the window opens with the cursor on one.
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.target instanceof HTMLSelectElement) || isListOpen(e.target)) return;
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <DialogBody>
          <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            <div>
              <LabelWithError htmlFor="postage-line-kind">Stamp</LabelWithError>
              <select
                id="postage-line-kind"
                value={form.kind}
                onChange={(e) => set({ kind: e.target.value, alreadyCounted: false })}
                disabled={isPending || onLetters > 0}
                style={{ ...INPUT_STYLE, cursor: "pointer" }}
              >
                {form.kind === "" && <option value="">Choose a stamp</option>}
                {stamps.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.mark === null ? postageStampLabel(s) : `${s.mark} (${s.value} ${s.currency})`}
                  </option>
                ))}
                <option value={NEW_VALUE}>Another printed value…</option>
                <option value={NEW_MARK}>Another without a printed value…</option>
              </select>
            </div>
            {form.kind === NEW_VALUE && (
              <div style={PAIR}>
                <div>
                  <LabelWithError htmlFor="postage-line-value">Printed value</LabelWithError>
                  <NumericInput
                    kind="amount"
                    id="postage-line-value"
                    value={form.value}
                    onChange={(e) => set({ value: e.target.value, alreadyCounted: false })}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  />
                </div>
                <div>
                  <LabelWithError htmlFor="postage-line-currency">Currency</LabelWithError>
                  <TextInput
                    id="postage-line-currency"
                    value={form.valueCurrency}
                    onChange={(e) => set({ valueCurrency: e.target.value.toUpperCase(), alreadyCounted: false })}
                    maxLength={3}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  />
                </div>
              </div>
            )}
            {form.kind === NEW_MARK && (
              <MarkFields
                form={form.mark}
                setForm={(mark) => set({ mark, alreadyCounted: false })}
                carriers={carriers}
                isPending={isPending}
              />
            )}
            <div style={PAIR}>
              <div>
                <LabelWithError htmlFor="postage-line-quantity">How many</LabelWithError>
                <NumericInput
                  kind="number"
                  inputMode="numeric"
                  id="postage-line-quantity"
                  value={form.quantity}
                  onChange={(e) => set({ quantity: e.target.value })}
                  disabled={isPending}
                  style={INPUT_STYLE}
                />
              </div>
              <div>
                <LabelWithError htmlFor="postage-line-price">
                  {priceLabel} for all ({currency}){" "}
                  <InfoHint>
                    How many × what one pays, until you type another. Clear the field to have it worked out again. It
                    stays empty for a stamp in another currency.
                  </InfoHint>
                </LabelWithError>
                <NumericInput
                  kind="amount"
                  id="postage-line-price"
                  value={form.price || (form.priceEmptied ? "" : workedOut)}
                  placeholder={workedOut}
                  onChange={(e) => set({ price: e.target.value, priceEmptied: e.target.value === "" })}
                  onBlur={() => form.priceEmptied && set({ priceEmptied: false })}
                  disabled={isPending}
                  style={INPUT_STYLE}
                />
              </div>
            </div>
            {!line && free > 0 && (
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
                <input
                  type="checkbox"
                  checked={form.alreadyCounted}
                  onChange={(e) => set({ alreadyCounted: e.target.checked })}
                  disabled={isPending}
                />
                Already counted
                <InfoHint>
                  Tick it if you entered these before, or they are counted twice. You have {free} on hand without a
                  purchase: up to that many get this price, and only the rest is added.
                </InfoHint>
              </label>
            )}
            {onLetters > 0 && (
              <p style={NOTE}>
                Letters have {onLetters} of these, so there cannot be fewer, and they cannot become another stamp.
              </p>
            )}
          </div>
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Saving…" : line ? "Save" : "Add stamps"}
          onCancel={onClose}
          cancelDisabled={isPending}
          disabled={isPending || !input}
          error={error}
        />
      </form>
    </DialogShell>
  );
}
