"use client";

import { useState, type FormEvent } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  LabelWithError,
} from "@/app/dialog-shell";
import { COMMON_CURRENCIES } from "@/lib/currencies";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import type { BoughtLot } from "@/lib/ai-suggestions/lot-check-view";
import type { PurchaseListItem } from "@/lib/purchases";
import { PURCHASE_STATUSES, PURCHASE_STATUS_META } from "@/lib/purchase-status";
import { OPENING_BALANCE_TITLE_MAX, type PurchaseKind } from "@/lib/purchase-kind";
import { PurchaseContactSelect } from "./purchase-contact-select";
import { PlatformSelect } from "@/app/c/[collectionSlug]/shared/platform-select";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { formControl } from "@/app/control-style";

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const FIELD_GAP: React.CSSProperties = { marginBottom: "1rem" };


/** The header fields this dialog edits, and nothing else (#752). Stated as its own shape rather
 *  than as `PurchaseListItem` because the order's **own screen** opens the same dialog and reads
 *  through `PurchaseDetail` — both carry these seven, and neither should have to pretend to be the
 *  other to hand them over. */
export type PurchaseHeaderFields = Pick<
  PurchaseListItem,
  | "kind"
  | "title"
  | "contactId"
  | "contactName"
  | "platformId"
  | "platformName"
  | "purchasedAt"
  | "currency"
  | "status"
  | "shippingCost"
>;

export interface PurchaseFormDialogProps {
  mode: "add" | "edit";
  /** Which document is being added (#1323). Edit mode reads it off `purchase`, since a document's
   *  type is fixed once it exists. */
  kind?: PurchaseKind;
  collectionId: string;
  /** Default transaction currency for a new purchase (collection base currency). */
  baseCurrency: string;
  /** Today as yyyy-mm-dd, computed by the caller (server/page) to avoid SSR clock use. */
  today: string;
  /** The order being edited (add mode leaves this undefined). Its header fields — supplier,
   * date, currency, status, shipping — are already in the loaded list row, so editing
   * needs no extra fetch. */
  purchase?: PurchaseHeaderFields;
  /** A checked lot being bought (#3817): the purchase starts with it as its one lot. */
  lot?: BoughtLot;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (formData: FormData) => void;
}

/** Add/edit a purchase header (ADR-0009, #120): supplier, date, transaction currency,
 * delivery status, and the shared shipping cost. The order's line items — inventory lots
 * and non-inventory expenses — are NOT captured here; they are managed during lot intake
 * (#121). Editing a purchase therefore never touches its lots or expenses. */
export function PurchaseFormDialog({
  mode,
  kind: kindProp,
  collectionId,
  baseCurrency,
  today,
  purchase,
  lot,
  isPending,
  error,
  onClose,
  onSubmit,
}: PurchaseFormDialogProps) {
  // Optional, so the select has an empty choice (#2432).
  const [platformId, setPlatformId] = useState(purchase?.platformId ?? "");

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  const kind: PurchaseKind = purchase?.kind ?? kindProp ?? "purchase";
  if (kind === "opening_balance") {
    return (
      <OpeningBalanceFormDialog
        mode={mode}
        baseCurrency={baseCurrency}
        today={today}
        purchase={purchase}
        isPending={isPending}
        error={error}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );
  }

  const title = mode === "add" ? "Add purchase" : "Edit purchase";
  const actionLabel = isPending
    ? mode === "add" ? "Adding…" : "Saving…"
    : mode === "add" ? "Add purchase" : "Save changes";

  return (
    <DialogShell title={title} onClose={onClose} minHeight="20rem" maxWidth="34rem">
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={handleSubmit}
      >
        <DialogBody>
          <input type="hidden" name="kind" value="purchase" />
          {lot && <BoughtLotFields lot={lot} isPending={isPending} />}
          {/* Supplier + platform */}
          <div style={{ display: "flex", gap: "0.75rem", ...FIELD_GAP }}>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="purchase-supplier">Supplier</LabelWithError>
              <PurchaseContactSelect
                collectionId={collectionId}
                idFieldName="contactId"
                nameFieldName="contactName"
                role="seller"
                initialContactId={purchase?.contactId}
                initialContactName={purchase?.contactName}
                inputId="purchase-supplier"
                placeholder="Search or add a supplier…"
                disabled={isPending}
              />
            </div>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="purchase-platform">Platform</LabelWithError>
              <PlatformSelect
                collectionId={collectionId}
                name="platformId"
                id="purchase-platform"
                value={platformId}
                valueName={purchase?.platformName}
                optional
                disabled={isPending}
                style={INPUT_STYLE}
                onChange={(p) => setPlatformId(p?.id ?? "")}
              />
            </div>
          </div>

          {/* Date + currency + status */}
          <div style={{ display: "flex", gap: "0.75rem", ...FIELD_GAP }}>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="purchase-date">Date</LabelWithError>
              <input
                id="purchase-date"
                name="purchasedAt"
                type="date"
                defaultValue={purchase?.purchasedAt ?? today}
                max={today}
                disabled={isPending}
                required
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="purchase-currency">Currency</LabelWithError>
              <select
                id="purchase-currency"
                name="currency"
                defaultValue={purchase?.currency ?? lot?.currency ?? baseCurrency}
                disabled={isPending}
                style={{ ...INPUT_STYLE, cursor: "pointer" }}
              >
                {COMMON_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="purchase-status">Status</LabelWithError>
              <select
                id="purchase-status"
                name="status"
                defaultValue={purchase?.status ?? "preparing"}
                disabled={isPending}
                style={{ ...INPUT_STYLE, cursor: "pointer" }}
              >
                {PURCHASE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {PURCHASE_STATUS_META[s].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Shipping (a shared cost of the whole order, spread across its lines) */}
          <div>
            <LabelWithError htmlFor="purchase-shipping">Shipping / shared cost</LabelWithError>
            <NumericInput
              kind="amount"
              id="purchase-shipping"
              name="shippingCost"
              placeholder="0.00"
              defaultValue={purchase?.shippingCost ?? ""}
              disabled={isPending}
              style={{ ...INPUT_STYLE, maxWidth: "10rem" }}
            />
          </div>
        </DialogBody>
        <DialogActions
          actionLabel={actionLabel}
          onCancel={onClose}
          disabled={isPending}
          error={error}
        />
      </form>
    </DialogShell>
  );
}

/** What a checked lot brings to its purchase: what was paid for it, and what it was. */
function BoughtLotFields({ lot, isPending }: { lot: BoughtLot; isPending: boolean }) {
  const photos = lot.photoIds.length;
  const noted = lot.stamps.length;
  return (
    <>
      <input type="hidden" name="lotCheckId" value={lot.checkId} />
      <div style={{ display: "flex", gap: "0.75rem", marginBottom: "0.5rem" }}>
        <div style={{ flex: 1 }}>
          <LabelWithError htmlFor="purchase-lot-price">Paid for the lot</LabelWithError>
          <NumericInput
            kind="amount"
            id="purchase-lot-price"
            name="lotPrice"
            placeholder="0.00"
            defaultValue={lot.amount}
            disabled={isPending}
            required
            data-autofocus-select
            style={INPUT_STYLE}
          />
        </div>
        <div style={{ flex: 2 }}>
          <LabelWithError htmlFor="purchase-lot-title">What it is</LabelWithError>
          <TextInput
            id="purchase-lot-title"
            name="lotTitle"
            placeholder="e.g. Stockcard, Danzig"
            disabled={isPending}
            style={INPUT_STYLE}
          />
        </div>
      </div>
      <p style={{ margin: "0 0 1rem", fontSize: "0.75rem", lineHeight: 1.4, color: "var(--color-text-muted)" }}>
        {photos === 1 ? "Its photo goes" : `Its ${photos} photos go`} to the purchase
        {noted > 0 && `, and the ${noted === 1 ? "stamp" : `${noted} stamps`} recognised ${noted === 1 ? "is" : "are"} noted on it`}
        {lot.more > 0 && ` (${lot.more} more would be too many)`}.
      </p>
    </>
  );
}

/**
 * The header of an **opening balance** (#1323): a title, a date and a currency, and nothing else. It
 * brings in stamps that were not bought, so a supplier, a platform, shipping and a delivery status
 * are neither asked for nor shown — its copies are in hand from the start. The title is required
 * (the collector's call, 2026-09-16): it is the only name the document has.
 */
function OpeningBalanceFormDialog({
  mode,
  baseCurrency,
  today,
  purchase,
  isPending,
  error,
  onClose,
  onSubmit,
}: Omit<PurchaseFormDialogProps, "kind" | "collectionId">) {
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  const actionLabel = isPending
    ? mode === "add" ? "Adding…" : "Saving…"
    : mode === "add" ? "Add opening balance" : "Save changes";

  return (
    <DialogShell
      title={mode === "add" ? "Add opening balance" : "Edit opening balance"}
      onClose={onClose}
      minHeight="16rem"
      maxWidth="34rem"
    >
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={handleSubmit}
      >
        <DialogBody>
          <input type="hidden" name="kind" value="opening_balance" />
          <div style={FIELD_GAP}>
            <LabelWithError htmlFor="opening-balance-title">Title</LabelWithError>
            <TextInput
              id="opening-balance-title"
              name="title"
              defaultValue={purchase?.title ?? ""}
              placeholder="e.g. Stockbook Poland 1, Inheritance"
              maxLength={OPENING_BALANCE_TITLE_MAX}
              disabled={isPending}
              required
              data-autofocus
              style={INPUT_STYLE}
            />
          </div>

          <div style={{ display: "flex", gap: "0.75rem" }}>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="opening-balance-date">Date</LabelWithError>
              <input
                id="opening-balance-date"
                name="purchasedAt"
                type="date"
                defaultValue={purchase?.purchasedAt ?? today}
                max={today}
                disabled={isPending}
                required
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ flex: 1 }}>
              <LabelWithError htmlFor="opening-balance-currency">Currency</LabelWithError>
              <select
                id="opening-balance-currency"
                name="currency"
                defaultValue={purchase?.currency ?? baseCurrency}
                disabled={isPending}
                style={{ ...INPUT_STYLE, cursor: "pointer" }}
              >
                {COMMON_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </DialogBody>
        <DialogActions
          actionLabel={actionLabel}
          onCancel={onClose}
          disabled={isPending}
          error={error}
        />
      </form>
    </DialogShell>
  );
}
