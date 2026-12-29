"use client";

import { useState } from "react";
import { DialogShell, DialogActions } from "@/app/dialog-shell";
import { ReturnStampsBox } from "@/app/c/[collectionSlug]/sales/return-stamps-box";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { formControl } from "@/app/control-style";
import type { SaleDetailLine } from "@/lib/sales/sale-core";
import { formatEntityNo } from "@/lib/quick-jump";
import {
  DEFAULT_CANCEL_OFFER_OUTCOME,
  DEFAULT_CANCEL_REASON,
  cancelOutcomeSummary,
  setAllCancelOutcomes,
  sharedCancelOutcome,
  type CancelOfferOutcome,
} from "@/lib/sale-cancel-rules";

const LABEL: React.CSSProperties = {
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-primary)",
};

const NOTE: React.CSSProperties = {
  margin: 0,
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
};

/** The body is a column of fixed parts around the offer list, which takes what is left of the
 * dialog's fixed height and scrolls on its own (#3062) — the note, the reason and the footer stay
 * put however many offers the sale closed. */
const BODY: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  padding: "1.5rem",
};

const LIST: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
};

const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.75rem",
  padding: "0.375rem 0.75rem",
  fontSize: "0.8125rem",
};

const OUTCOME_CHOICES = [
  ["active", "Back to active"],
  ["withdrawn", "Withdrawn"],
] as const;

/**
 * Two joined buttons, *Back to active* | *Withdrawn*: one offer's choice, or — with `value` null
 * while the offers differ — the all-offers one, then with neither lit (#2515). *Withdrawn* lights
 * red, so the exceptions to the default stand out down a long list (#3062).
 */
function OutcomeToggle({
  value,
  onChange,
  disabled,
  small = false,
  label,
}: {
  value: CancelOfferOutcome | null;
  onChange: (value: CancelOfferOutcome) => void;
  disabled: boolean;
  small?: boolean;
  label: string;
}) {
  const RADIUS = "0.375rem";
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: "inline-flex",
        flex: "none",
        border: "1px solid var(--color-border-strong)",
        borderRadius: RADIUS,
        overflow: "hidden",
      }}
    >
      {OUTCOME_CHOICES.map(([choice, text], i) => {
        const active = value === choice;
        return (
          <button
            key={choice}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(choice)}
            style={{
              padding: small ? "0.125rem 0.5rem" : "0.25rem 0.75rem",
              border: "none",
              borderLeft:
                i > 0 ? "1px solid var(--color-border-strong)" : "none",
              cursor: disabled ? "default" : "pointer",
              whiteSpace: "nowrap",
              fontSize: small ? "0.75rem" : "0.8125rem",
              fontWeight: active ? 600 : 500,
              background: active
                ? choice === "withdrawn"
                  ? "var(--color-error)"
                  : "var(--color-action-primary)"
                : "var(--color-bg-page)",
              color: active ? "#fff" : "var(--color-text-secondary)",
            }}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

interface CancelSaleDialogProps {
  saleNo: number;
  lines: readonly SaleDetailLine[];
  /** The offers the sale closed — the ones asked about, one row each. */
  closedOfferIds: readonly string[];
  /** Postage stamps stuck on its letter from stock (#3746); 0 asks nothing about them. */
  stampsStuckOn: number;
  isPending: boolean;
  error?: string;
  onConfirm: (
    reason: string,
    offerOutcomes: Record<string, CancelOfferOutcome>,
    returnStamps: boolean,
  ) => void;
  onClose: () => void;
}

/**
 * **Cancel sale** (#2500): the buyer never paid. Asks, for each offer the sale closed, whether it goes
 * back to active or is withdrawn — *back to active* preselected, since the listing is usually still
 * up — and for an optional reason, prefilled *Not paid*. The sets on no offer, and on an offer the
 * sale did not close, are only released, so they are counted rather than asked about. With more than
 * one offer, *Set all* sets every offer at once (#2515) — lit only while all rows agree. Since #3062 the
 * dialog is wide and of a fixed height: one line per offer, the list scrolling on its own, and the
 * footer counting what goes back to active and what is withdrawn.
 */
export function CancelSaleDialog({
  saleNo,
  lines,
  closedOfferIds,
  stampsStuckOn,
  isPending,
  error,
  onConfirm,
  onClose,
}: CancelSaleDialogProps) {
  const [reason, setReason] = useState(DEFAULT_CANCEL_REASON);
  const [returnStamps, setReturnStamps] = useState(true);
  const [outcomes, setOutcomes] = useState<Record<string, CancelOfferOutcome>>(
    () =>
      Object.fromEntries(
        closedOfferIds.map((id) => [id, DEFAULT_CANCEL_OFFER_OUTCOME]),
      ),
  );
  // One row per closed offer, named by its first line on the sale.
  const closed = closedOfferIds.flatMap((offerId) => {
    const line = lines.find((l) => l.offerId === offerId);
    return line
      ? [{ offerId, offerNo: line.name.offerNo, title: line.name.title }]
      : [];
  });
  const listedIds = closed.map((c) => c.offerId);
  const shared = sharedCancelOutcome(listedIds, outcomes);
  const closedSet = new Set(closedOfferIds);
  const releasedOnly = lines.filter(
    (l) => !l.offerId || !closedSet.has(l.offerId),
  ).length;

  const summary = cancelOutcomeSummary(listedIds, outcomes);

  return (
    <DialogShell
      title={`Cancel sale s${saleNo}`}
      onClose={onClose}
      maxWidth="55rem"
      height="min(44rem, calc(100vh - 4rem))"
    >
      <div style={BODY}>
        <p style={{ ...NOTE, marginBottom: "0.875rem" }}>
          The sale is kept as Cancelled and counts nowhere. Its copies become
          available again and its packing supplies go back to stock.
        </p>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.625rem",
            marginBottom: "1.25rem",
          }}
        >
          <label htmlFor="cancel-sale-reason" style={LABEL}>
            Reason
          </label>
          <TextInput
            id="cancel-sale-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={isPending}
            style={{
              ...formControl,
              width: "16rem",
              border: "1px solid var(--color-border-strong)",
              borderRadius: "0.375rem",
              padding: "0 0.625rem",
              fontSize: "0.875rem",
              color: "var(--color-text-primary)",
              background: "var(--color-bg-elevated)",
            }}
          />
          <span
            style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}
          >
            optional
          </span>
        </div>
        {stampsStuckOn > 0 && (
          <div style={{ marginBottom: "1.25rem" }}>
            <ReturnStampsBox
              count={stampsStuckOn}
              checked={returnStamps}
              onChange={setReturnStamps}
              disabled={isPending}
            />
          </div>
        )}
        {closed.length > 0 && (
          <>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "1rem",
                marginBottom: "0.5rem",
              }}
            >
              <span style={LABEL}>
                Offers this sale closed
                <span
                  style={{ color: "var(--color-text-muted)", fontWeight: 500 }}
                >
                  {" "}
                  · {closed.length}
                </span>
              </span>
              {closed.length > 1 && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.75rem",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    Set all
                  </span>
                  <OutcomeToggle
                    label="All offers"
                    value={shared}
                    disabled={isPending}
                    onChange={(value) =>
                      setOutcomes((prev) => ({
                        ...prev,
                        ...setAllCancelOutcomes(listedIds, value),
                      }))
                    }
                  />
                </span>
              )}
            </div>
            <div style={LIST}>
              {closed.map(({ offerId, offerNo, title }, i) => {
                const withdrawn = outcomes[offerId] === "withdrawn";
                return (
                  <div
                    key={offerId}
                    style={{
                      ...ROW,
                      borderTop:
                        i > 0 ? "1px solid var(--color-border)" : "none",
                      background: withdrawn
                        ? "var(--color-error-soft)"
                        : undefined,
                    }}
                  >
                    <span
                      style={{
                        flex: "none",
                        minWidth: "3rem",
                        color: "var(--color-text-muted)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {offerNo != null ? formatEntityNo(offerNo) : ""}
                    </span>
                    <Tooltip
                      content={title}
                      align="start"
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <span
                        style={{
                          display: "block",
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          color: withdrawn
                            ? "var(--color-text-secondary)"
                            : "var(--color-text-primary)",
                        }}
                      >
                        {title}
                      </span>
                    </Tooltip>
                    <OutcomeToggle
                      small
                      label={
                        offerNo != null
                          ? `${formatEntityNo(offerNo)} · ${title}`
                          : title
                      }
                      value={outcomes[offerId] ?? DEFAULT_CANCEL_OFFER_OUTCOME}
                      disabled={isPending}
                      onChange={(value) =>
                        setOutcomes((prev) => ({ ...prev, [offerId]: value }))
                      }
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}
        {releasedOnly > 0 && (
          <p
            style={{
              ...NOTE,
              marginTop: "0.625rem",
              fontSize: "0.75rem",
              color: "var(--color-text-muted)",
            }}
          >
            {releasedOnly === 1
              ? "1 other sold set is"
              : `${releasedOnly} other sold sets are`}{" "}
            only released — on no offer, or on an offer that still has sets to
            sell.
          </p>
        )}
      </div>
      <DialogActions
        actionLabel={isPending ? "Cancelling…" : "Cancel sale"}
        cancelLabel="Keep sale"
        variant="destructive"
        disabled={isPending}
        error={error}
        leading={
          summary.label ? (
            <span
              style={{
                fontSize: "0.8125rem",
                color: "var(--color-text-secondary)",
              }}
            >
              {summary.active > 0 && (
                <>
                  <strong style={{ color: "var(--color-text-primary)" }}>
                    {summary.active}
                  </strong>{" "}
                  back to active
                </>
              )}
              {summary.active > 0 && summary.withdrawn > 0 && " · "}
              {summary.withdrawn > 0 && (
                <span style={{ color: "var(--color-error)", fontWeight: 600 }}>
                  {summary.withdrawn} withdrawn
                </span>
              )}
            </span>
          ) : undefined
        }
        onCancel={onClose}
        onAction={() => onConfirm(reason, outcomes, returnStamps)}
      />
    </DialogShell>
  );
}
