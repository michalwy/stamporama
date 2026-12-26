"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  DialogShell,
  DialogBody,
  DialogFooter,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import { useSalesInfinite, useInvalidateSales } from "@/app/c/[collectionSlug]/sales/use-sales-query";
import { useInvalidateOffers } from "@/app/c/[collectionSlug]/offers/use-offers-query";
import { SaleFormDialog } from "@/app/c/[collectionSlug]/sales/sale-form-dialog";
import { saleStatusChipStyle, saleStatusMeta } from "@/app/c/[collectionSlug]/sales/sale-status";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { usePersistedCollectionValue } from "@/app/c/[collectionSlug]/shared/use-persisted-collection-value";
import { UNSENT_SALE_STATUSES } from "@/lib/sale-status";
import { soldCopiesIntoSaleMessage } from "@/lib/sale-rules";
import { useToast } from "@/app/toast-provider";
import { Icon } from "@/app/icons";
import { useInvalidateInventory } from "./use-inventory-query";

/** The sale *Sell…* last added copies to, per collection — the next *Sell…* starts on it (#2345). */
const LAST_SALE_KEY = "copies-sell-last-sale";

const MUTED = "var(--color-text-muted)";

const ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  width: "100%",
  padding: "0.625rem 0.75rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-elevated)",
  cursor: "pointer",
  textAlign: "left",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
};

/** The numbered heading of each of the dialog's two steps (#2965): the price, then the sale. */
const STEP_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  margin: "0 0 0.625rem",
  fontSize: "0.75rem",
  fontWeight: 700,
  color: MUTED,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
};

const STEP_NUMBER_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "1.25rem",
  height: "1.25rem",
  borderRadius: "50%",
  background: "var(--color-accent-soft)",
  color: "var(--color-accent)",
  fontSize: "0.75rem",
};

function StepHeading({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div style={STEP_STYLE}>
      <span style={STEP_NUMBER_STYLE}>{n}</span>
      {children}
    </div>
  );
}

const PRICE_STYLE: React.CSSProperties = {
  width: "7rem",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
  textAlign: "right",
};

function todayIso(): string {
  const now = new Date();
  const tz = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - tz).toISOString().slice(0, 10);
}

/**
 * *Sell…* on Copies (#2021): the ticked copies, which are on no offer — or on one that does not
 * matter here — sold as **one set** with one price, into an open sale or a new one. No offer is made
 * for them.
 *
 * The offer's *Sell* dialog in shape (`sell-offer-flow-dialog.tsx`) — the open sales as rows to press,
 * newest first, and *Create new sale* under them — with the price on top, since there is no offer to
 * take one from: it starts empty and has to be typed before anything can be pressed. The sales are
 * every platform's, because these copies were never listed anywhere; each row says its platform and
 * the currency the price will be in. Only sales **still open** are offered (#1950): a sent parcel has
 * gone. A new sale's platform decides its currency, as it always does.
 *
 * It does not open the sale (#2345): selling is one step in working down the list, so Copies keeps its
 * search, filters and place, and a toast names the sale with *Open sale*. The sale just used heads the
 * next *Sell…*, marked *Last used*, while it is still open — Enter in the price adds to it, so a run
 * of copies to one buyer needs no picking.
 */
export function SellCopiesDialog({
  collectionId,
  collectionSlug,
  baseCurrency,
  itemIds,
  onSold,
  onClose,
}: {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  /** The copies to sell — the ticked copies in view that are in stock (`isInStockForSale`). */
  itemIds: string[];
  /** The copies are on the sale — the list's ticks on them have nothing left to do. The list stays
   *  where it is (#2345). */
  onSold: () => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [lastSaleId, rememberSale] = usePersistedCollectionValue(LAST_SALE_KEY, collectionId);
  const [step, setStep] = useState<"pick" | "newSaleHeader">("pick");
  const [price, setPrice] = useState("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();
  const { invalidateAll: invalidateSales } = useInvalidateSales();
  const { invalidateAll: invalidateOffers } = useInvalidateOffers();
  const { invalidateList } = useInvalidateInventory();

  const {
    data: salesPages,
    isLoading: loadingSales,
    isError,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useSalesInfinite(collectionId, { statuses: [...UNSENT_SALE_STATUSES] });
  const openSales = useMemo(() => salesPages?.pages.flatMap((p) => p.items) ?? [], [salesPages]);
  // Only while it is still open — one since sent, or deleted, is simply not among them.
  const lastSale = openSales.find((s) => s.id === lastSaleId);
  const otherSales = lastSale ? openSales.filter((s) => s !== lastSale) : openSales;

  const priced = price.trim() !== "";
  const count = itemIds.length;

  async function addTo(saleId: string, setPrice: string, newSale: boolean): Promise<string | null> {
    const { addSaleCopySetAction } = await import("@/app/actions/sales");
    const result = await addSaleCopySetAction(collectionId, saleId, { itemIds, price: setPrice });
    invalidateSales(collectionId);
    if (result.status !== "success") return result.message;
    onSold();
    // A copy also held by an offer flags that offer, and the copies leave the list's stock.
    invalidateOffers(collectionId);
    invalidateList(collectionId);
    rememberSale(saleId);
    toast({
      message: soldCopiesIntoSaleMessage({
        count,
        saleNo: result.saleNo,
        buyerName: result.buyerName,
        platformName: result.platformName,
        newSale,
      }),
      href: `/c/${collectionSlug}/sales/${saleId}`,
      linkLabel: "Open sale",
    });
    onClose();
    return null;
  }

  function sellToExisting(saleId: string, setPrice: string = price) {
    setError(undefined);
    startTransition(async () => {
      const failed = await addTo(saleId, setPrice, false);
      if (failed) setError(failed);
    });
  }

  if (typeof document === "undefined") return null;

  if (step === "newSaleHeader") {
    return createPortal(
      <SaleFormDialog
        mode="add"
        collectionId={collectionId}
        baseCurrency={baseCurrency}
        today={todayIso()}
        isPending={isPending}
        error={error}
        onClose={() => {
          if (!isPending) {
            setStep("pick");
            setError(undefined);
          }
        }}
        onSubmit={(raw) => {
          setError(undefined);
          startTransition(async () => {
            const { createSaleAction } = await import("@/app/actions/sales");
            const created = await createSaleAction(collectionId, raw);
            if (created.status !== "success") {
              setError(created.message);
              return;
            }
            const failed = await addTo(created.id, price, true);
            if (!failed) return;
            // The sale exists even though the copies were refused in the meantime — the dialog has
            // no form left that could fix it, so say so with a link to the sale, where they can be
            // added again from *Add unlisted copies*.
            toast({
              message: `The sale was started, but the copies could not be added: ${failed}`,
              tone: "error",
              href: `/c/${collectionSlug}/sales/${created.id}`,
              linkLabel: "Open sale",
            });
            onClose();
          });
        }}
      />,
      document.body
    );
  }

  return createPortal(
    <DialogShell
      title={count === 1 ? "Sell this copy" : `Sell ${count} copies`}
      onClose={onClose}
      minHeight="18rem"
      maxWidth="34rem"
    >
      <DialogBody>
        <p style={{ margin: "0 0 1.125rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
          {count === 1 ? "A copy" : "Copies"} sold without an offer become <strong>one set at one price</strong>{" "}
          on a sale.
        </p>

        {/* Two numbered steps (#2965): the price first, then the sale it goes to. */}
        <StepHeading n={1}>Price for the set</StepHeading>
        <label style={{ display: "flex", alignItems: "center", gap: "0.625rem" }}>
          <NumericInput
            kind="amount"
            autoFocus
            value={price}
            placeholder="0.00"
            disabled={isPending}
            onChange={(e) => setPrice(e.target.value)}
            onKeyDown={(e) => {
              // The amount is settled by now (`NumericInput`), so the field holds what is sent.
              const typed = e.currentTarget.value;
              if (e.key !== "Enter" || !lastSale || isPending || typed.trim() === "") return;
              e.preventDefault();
              sellToExisting(lastSale.id, typed);
            }}
            style={PRICE_STYLE}
            aria-label="Price for the set"
          />
          <span style={{ fontSize: "0.8125rem", color: MUTED }}>in the currency of the sale you pick below</span>
        </label>

        <div style={{ borderTop: "1px solid var(--color-border)", margin: "1.125rem 0" }} />

        <StepHeading n={2}>
          Add to which sale?
          {!priced && (
            <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>· Type a price first</span>
          )}
        </StepHeading>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {loadingSales ? (
            <p style={{ fontSize: "0.8125rem", color: MUTED, margin: 0 }}>Loading sales…</p>
          ) : isError && openSales.length === 0 ? (
            <LoadFailed onRetry={() => void refetch()} style={{ fontSize: "0.8125rem" }}>
              The sales could not be loaded.
            </LoadFailed>
          ) : openSales.length === 0 ? (
            <p style={{ fontSize: "0.8125rem", color: MUTED, margin: 0 }}>No open sale.</p>
          ) : (
            [...(lastSale ? [lastSale] : []), ...otherSales].map((s) => {
              const status = saleStatusMeta(s.status);
              const isLast = s === lastSale;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={isPending || !priced}
                  onClick={() => sellToExisting(s.id)}
                  style={{
                    ...ROW_STYLE,
                    ...(isLast ? { borderColor: "var(--color-accent)" } : {}),
                    opacity: isPending || !priced ? 0.6 : 1,
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{s.buyerName ?? "Unknown buyer"}</span>
                    {s.externalRef && <span style={{ color: MUTED }}> · {s.externalRef}</span>}
                    <span style={{ display: "block", fontSize: "0.75rem", color: MUTED }}>
                      {s.platformName} · {s.currency} · {new Date(s.soldAt).toLocaleDateString()}
                    </span>
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: "0.625rem", flexShrink: 0 }}>
                    {isLast && (
                      <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--color-accent)" }}>
                        Last used
                      </span>
                    )}
                    <span style={saleStatusChipStyle(status.token)}>{status.label}</span>
                    {/* What pressing the row adds, in that sale's currency (#2965). */}
                    {priced && (
                      <span style={{ fontSize: "0.8125rem", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                        {price.trim()} {s.currency}
                      </span>
                    )}
                    <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)" }}>Add →</span>
                  </span>
                </button>
              );
            })
          )}
          {hasNextPage && (
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              style={{ ...ROW_STYLE, justifyContent: "center", color: "var(--color-text-secondary)" }}
            >
              {isFetchingNextPage ? "Loading…" : "Show more sales"}
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={isPending || !priced}
          onClick={() => {
            setError(undefined);
            setStep("newSaleHeader");
          }}
          style={{
            ...ROW_STYLE,
            marginTop: "0.5rem",
            justifyContent: "center",
            fontWeight: 600,
            color: "var(--color-accent)",
            // Dashed, so it does not read as one more sale (#2965).
            border: "1px dashed var(--color-border-strong)",
            background: "transparent",
            opacity: isPending || !priced ? 0.6 : 1,
          }}
        >
          <Icon name="add" size="sm" /> New sale for {count === 1 ? "this copy" : "these copies"}
        </button>
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton onClick={onClose} disabled={isPending}>
          Cancel
        </DialogSecondaryButton>
      </DialogFooter>
    </DialogShell>,
    document.body
  );
}
