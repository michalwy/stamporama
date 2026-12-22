"use client";

import { useEffect, useState } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogFormColumns,
  FORM_DIALOG_COLUMNS_WIDTH,
  LabelWithError,
} from "@/app/dialog-shell";
import { COMMON_CURRENCIES, currencyChoices } from "@/lib/currencies";
import { PurchaseContactSelect } from "@/app/c/[collectionSlug]/purchases/purchase-contact-select";
import { PlatformSelect } from "@/app/c/[collectionSlug]/shared/platform-select";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import type { SaleHeaderRaw } from "@/app/actions/sales";
import { getShippingOptionsAction } from "@/app/actions/shipping-options";
import { getCarriersAction } from "@/app/actions/carriers";
import type { CarrierData } from "@/lib/carriers";
import { SentAsSelect, findCarrierService } from "./sent-as-select";
import type { ShippingOptionData } from "@/lib/shipping-options";
import { CUSTOM_SHIPPING_OPTION } from "@/lib/sale-rules";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { formControl } from "@/app/control-style";
import { useFacebookBuyerLookup } from "./use-facebook-buyer-lookup";
import { BuyerCancelledWarning } from "./buyer-cancelled-warning";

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

const HINT: React.CSSProperties = { fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" };

export interface SaleFormDialogInitial {
  platformId: string;
  platformName: string;
  buyerId: string | null;
  buyerName: string | null;
  externalRef: string;
  transactionUrl: string;
  soldAt: string;
  currency: string;
  buyerHandling: string;
  /** The stored buyer-paid total when the sale is total-anchored (#205), else "". Drives which
   * mode the dialog opens in. */
  buyerPaidTotal: string;
  /** The currency the stored total was paid in when it is not the sale's (#2888), else "" or absent. */
  buyerPaidCurrency?: string;
  commission: string;
  /** The platform's shipping option the sale is recorded against (#468), `CUSTOM_SHIPPING_OPTION`
   * for a one-off, or "" for none. */
  shippingOptionId: string;
  /** The one-off's name; ignored for a listed option, whose name is read from the row. */
  shippingOptionName: string;
  /** The carrier service the parcel was actually sent with (#1923), or "" for *as the option*. */
  sentAsServiceId?: string;
  shippingCost: string;
  shippingCurrency: string;
}

export interface SaleFormDialogProps {
  mode: "add" | "edit";
  collectionId: string;
  baseCurrency: string;
  today: string;
  /** Existing header values in edit mode. */
  initial?: SaleFormDialogInitial;
  /** Pre-fills the platform on create — e.g. the quick-sell flow (#225). Its `platformCurrency`
   * (#196) seeds the locked/derived currency so a pre-filled platform doesn't fall back to an
   * editable picker defaulting to the base currency. */
  initialPlatform?: { id: string; name: string; platformCurrency?: string | null };
  /** Blocks platform change (edit mode with sold units already recorded, or a pre-filled platform
   * on create — #225). */
  platformLocked?: boolean;
  /** Name the buyer by their Facebook profile (#1777) — a Facebook offer's *Sell*: the buyer is their
   *  name as the profile shows it and the profile's link, found by the link first and the name second,
   *  or created with both. Replaces the buyer picker. */
  buyerByFacebookProfile?: boolean;
  /** Sum of the sale's line (offer) prices, when known — passed from the detail screen's Edit
   * header so "total paid" can derive buyer handling = total − gross (#205). Absent at creation
   * (no sold units picked yet), where it is treated as 0. */
  grossProceeds?: string;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (raw: SaleHeaderRaw) => void;
}

/** Create or edit a sale header (ADR-0012, #166): platform, buyer, date, currency, the two
 * sale-time shared amounts (buyer handling + commission), and how it is being shipped (#468/#206)
 * — the shipping option the buyer chose and what posting it costs me. The sold units are managed on
 * the sale's detail screen, where shipping stays editable too. Mirrors the purchase header form
 * (#120). */
export function SaleFormDialog({
  mode,
  collectionId,
  baseCurrency,
  today,
  initial,
  initialPlatform,
  platformLocked,
  buyerByFacebookProfile = false,
  grossProceeds,
  isPending,
  error,
  onClose,
  onSubmit,
}: SaleFormDialogProps) {
  const [platformId, setPlatformId] = useState(initial?.platformId ?? initialPlatform?.id ?? "");
  const [platformName, setPlatformName] = useState(initial?.platformName ?? initialPlatform?.name ?? "");
  const [buyerId, setBuyerId] = useState(initial?.buyerId ?? "");
  const [buyerName, setBuyerName] = useState(initial?.buyerName ?? "");
  const [buyerProfileUrl, setBuyerProfileUrl] = useState("");
  const [externalRef, setExternalRef] = useState(initial?.externalRef ?? "");
  const [transactionUrl, setTransactionUrl] = useState(initial?.transactionUrl ?? "");
  const [soldAt, setSoldAt] = useState(initial?.soldAt ?? today);
  // Currency is inherited from the platform and locked (#196). Editing keeps the sale's snapshot;
  // recording a new sale derives it from the platform — a known currency locks the field, an unset
  // one (or a brand-new platform) shows an inline picker whose value becomes the platform's currency.
  // A pre-filled platform (#225) seeds the lock immediately, mirroring OfferFormDialog — otherwise
  // it stays undefined until the picker itself reports a selection.
  const [platformCurrency, setPlatformCurrency] = useState<string | null | undefined>(
    mode === "edit" ? undefined : (initialPlatform?.platformCurrency ?? undefined)
  );
  const [currency, setCurrency] = useState(baseCurrency);
  const lockedCurrency =
    mode === "edit"
      ? (initial?.currency ?? null)
      : typeof platformCurrency === "string" && platformCurrency
        ? platformCurrency
        : null;
  const [buyerHandling, setBuyerHandling] = useState(initial?.buyerHandling ?? "");
  const [commission, setCommission] = useState(initial?.commission ?? "");

  // ── Shipping (#468/#206) ──────────────────────────────────────────────────
  // How the parcel is going, picked from the platform's own shipping options, and what it costs me.
  // The buyer chooses the option *when they order*, so it belongs on the header the sale starts from —
  // and it stays editable on the detail screen, where the real postage cost turns up later.
  // Keyed by the platform they were loaded for, so the options are *derived* against the platform
  // currently picked rather than corrected by a setState in an effect: switching platform shows an
  // empty list on the same render, and switching back shows the loaded one again.
  const [loadedOptions, setLoadedOptions] = useState<{ platformId: string; rows: ShippingOptionData[] }>({
    platformId: "",
    rows: [],
  });
  const [shippingOptionId, setShippingOptionId] = useState(initial?.shippingOptionId ?? "");
  const [shippingOptionName, setShippingOptionName] = useState(initial?.shippingOptionName ?? "");
  // What the parcel was actually sent as (#1923) — blank follows the option's linked service. Any
  // service of the rate list, so the whole list is loaded once with the form.
  const [sentAs, setSentAs] = useState(initial?.sentAsServiceId ?? "");
  const [carriers, setCarriers] = useState<CarrierData[]>([]);
  const [shippingCost, setShippingCost] = useState(initial?.shippingCost ?? "");
  // Blank until an option's service or the platform answers it; resolved against the sale currency on submit,
  // since shipping is usually paid in a currency of its own (#206).
  const [shippingCurrency, setShippingCurrency] = useState(initial?.shippingCurrency ?? "");

  // The options belong to the platform, so the list is re-read whenever the platform changes —
  // and an option picked from the *previous* platform's list is dropped, because it was never an
  // option here. A typed (not-yet-created) platform has no list at all.
  useEffect(() => {
    if (!platformId) return;
    let cancelled = false;
    getShippingOptionsAction(collectionId, platformId)
      .then((rows) => {
        if (!cancelled) setLoadedOptions({ platformId, rows });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [collectionId, platformId]);

  useEffect(() => {
    let cancelled = false;
    getCarriersAction(collectionId)
      .then((rows) => {
        if (!cancelled) setCarriers(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  const optionsLoaded = loadedOptions.platformId === platformId;
  const shippingOptions = optionsLoaded ? loadedOptions.rows : [];
  // An option picked from *another* platform's list was never an option here, so it reads as none
  // until the collector picks again — derived, never written back over their choice, which is what
  // lets switching platform and switching back leave the selection intact.
  //
  // Only once the list has actually arrived, though: saying "no option" while it is still in flight
  // would let a quick Save drop the option an existing sale already carries. Until then the stored
  // pick stands, shown through the placeholder option below.
  const effectiveShippingOptionId =
    !optionsLoaded ||
    shippingOptionId === CUSTOM_SHIPPING_OPTION ||
    shippingOptions.some((m) => m.id === shippingOptionId)
      ? shippingOptionId
      : "";
  /** The stored option, while the platform's list is still loading — so the select shows the name
   * the sale carries rather than an empty box it would then save. */
  const pendingOptionLabel =
    !optionsLoaded && shippingOptionId && shippingOptionId !== CUSTOM_SHIPPING_OPTION
      ? (initial?.shippingOptionName ?? "…")
      : null;

  /** The service the chosen option is linked to — what *Sent as* blank stands for. */
  const optionService = shippingOptions.find((o) => o.id === effectiveShippingOptionId)?.service ?? null;

  /** Picking an option fills in what its carrier service normally costs (#468, #1909) — the figure
   * is a default, not a reading, so it stays editable for the parcel that cost something else. An
   * option linked to no service leaves the postage to be entered. A parcel *sent as* another service
   * (#1923) keeps that service's postage: the postage follows how it went, not what the buyer chose. */
  function pickShippingOption(next: string) {
    setShippingOptionId(next);
    const option = shippingOptions.find((o) => o.id === next);
    if (!option || sentAs) return;
    setShippingCost(option.service?.cost ?? "");
    if (option.service) setShippingCurrency(option.service.currency);
  }

  /** Changing *Sent as* fills in what the service picked costs (#1923) — back to blank, the option's.
   * A blank whose option links to no service leaves the postage as typed. */
  function pickSentAs(next: string) {
    setSentAs(next);
    const service = next ? findCarrierService(carriers, next) : optionService;
    if (!service) return;
    setShippingCost(service.cost);
    setShippingCurrency(service.currency);
  }

  // Who the buyer typed by their Facebook profile is (#1777) — the lookup the save makes, shared with
  // the phone's *Sell* (#2009).
  const { conflict: buyerConflict, who: buyerWho, contactId: buyerContactId } = useFacebookBuyerLookup(
    collectionId,
    buyerByFacebookProfile,
    buyerName,
    buyerProfileUrl
  );

  // Buyer handling can be entered directly, or derived from the total the buyer paid (#205):
  // handling = total − gross (sum of the sale's offer prices). Gross is only known once sold units
  // exist, so it is 0 at creation; the toggle still appears for consistency but total ≡ handling
  // until units are added on the detail screen.
  const grossNum = grossProceeds != null ? Number(grossProceeds) : 0;
  const hasGross = grossProceeds != null && grossNum > 0;
  // Open in the sale's own anchor: total-anchored sales reopen in total mode with the stored total;
  // a handling-anchored sale opens in direct mode; a brand-new sale defaults to total (the primary
  // entry the user asked for).
  const totalAnchored = (initial?.buyerPaidTotal ?? "").trim() !== "";
  const handlingAnchored = (initial?.buyerHandling ?? "").trim() !== "";
  const [handlingMode, setHandlingMode] = useState<"direct" | "total">(
    handlingAnchored && !totalAnchored ? "direct" : "total"
  );
  // Seed the total field: the stored total when total-anchored, otherwise derive it from any stored
  // handling (total = handling + gross) so switching modes doesn't blank it.
  const [totalPaid, setTotalPaid] = useState(() => {
    if (totalAnchored) return (initial?.buyerPaidTotal ?? "").trim();
    const h = initial?.buyerHandling?.trim();
    if (!h) return "";
    const n = Number(h);
    return Number.isNaN(n) ? "" : (n + grossNum).toFixed(2);
  });
  const resolvedCurrency = lockedCurrency ?? currency;
  // The currency the total was paid in (#2888): blank is the sale's own. Another one is converted on
  // the server at the rate of the day, so nothing is derived from it here.
  const [paidCurrency, setPaidCurrency] = useState(initial?.buyerPaidCurrency ?? "");
  const effectivePaidCurrency = paidCurrency || resolvedCurrency;
  const paidInOtherCurrency = effectivePaidCurrency !== resolvedCurrency;
  const totalNum = totalPaid.trim() === "" ? null : Number(totalPaid);
  const derivedHandling =
    paidInOtherCurrency || totalNum == null || Number.isNaN(totalNum) ? null : totalNum - grossNum;
  // Total below gross would make handling negative — the issue's invalid case.
  const totalTooLow = derivedHandling != null && derivedHandling < 0;

  /** Swap entry modes, seeding the target field from the current one so neither jumps to blank. */
  function switchHandlingMode(next: "direct" | "total") {
    if (next === handlingMode) return;
    if (next === "total") {
      const h = buyerHandling.trim() === "" ? null : Number(buyerHandling);
      if (h != null && !Number.isNaN(h)) setTotalPaid((h + grossNum).toFixed(2));
    } else if (derivedHandling != null && !totalTooLow) {
      setBuyerHandling(derivedHandling.toFixed(2));
    }
    setHandlingMode(next);
  }

  const title = mode === "add" ? "Record a sale" : "Edit sale header";
  const actionLabel = isPending
    ? mode === "add"
      ? "Starting…"
      : "Saving…"
    : mode === "add"
      ? "Continue"
      : "Save changes";

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A total below the offer prices would make handling negative — the inline hint already flags
    // it; block the submit so the invalid value never reaches the server.
    if (handlingMode === "total" && totalTooLow) return;
    if (buyerConflict) return;
    onSubmit({
      platformId: platformId || null,
      platformName: platformName || null,
      // A buyer named by their Facebook profile is found or created on the server (#1777).
      buyerId: buyerByFacebookProfile ? null : buyerId || null,
      buyerName: buyerName || null,
      ...(buyerByFacebookProfile ? { buyerFacebookProfileUrl: buyerProfileUrl } : {}),
      externalRef,
      transactionUrl,
      soldAt,
      // Locked to the platform's currency; the setter's value only applies as the first-sale
      // fallback that sets an unset platform's currency (#196).
      currency: resolvedCurrency,
      // The anchor decides which field the server stores (#205); it clears the other.
      handlingMode,
      buyerHandling,
      buyerPaidTotal: totalPaid,
      buyerPaidCurrency: effectivePaidCurrency,
      commission,
      shipping: {
        optionId: effectiveShippingOptionId,
        optionName: shippingOptionName,
        cost: shippingCost,
        // Shipping is entered in its own currency (#206); the sale's is the sensible default when
        // neither a service nor the collector has said otherwise.
        currency: shippingCurrency || resolvedCurrency,
        sentAsServiceId: sentAs,
      },
    });
  }

  return (
    <DialogShell title={title} onClose={onClose} minHeight="22rem" maxWidth={FORM_DIALOG_COLUMNS_WIDTH}>
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={handleSubmit}
      >
        <DialogBody>
          {/* Two columns (#1931): who the sale is with, when, and where it is recorded on the left;
              the money and the parcel on the right. In one column the form ran past a 1080-pixel
              window — a Facebook sale's buyer profile pushed it further. */}
          <DialogFormColumns>
            <div>
              {/* Platform + buyer */}
              <div style={{ display: "flex", gap: "0.75rem", ...FIELD_GAP }}>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-platform">Platform</LabelWithError>
                  <PlatformSelect
                    collectionId={collectionId}
                    id="sale-platform"
                    value={platformId}
                    valueName={initial?.platformName ?? initialPlatform?.name}
                    disabled={isPending || platformLocked}
                    style={INPUT_STYLE}
                    onChange={(platform) => {
                      setPlatformId(platform?.id ?? "");
                      setPlatformName(platform?.name ?? "");
                      // A chosen platform carries its fixed currency; one stating none has it prompted
                      // below (#196). Editing keeps the sale's snapshot, so the platform's currency is
                      // not tracked then.
                      if (mode !== "edit") setPlatformCurrency(platform ? platform.platformCurrency : undefined);
                    }}
                  />
                  {platformLocked && (
                    <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                      Remove the sold units first to change the platform.
                    </p>
                  )}
                </div>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-buyer">Buyer</LabelWithError>
                  {buyerByFacebookProfile ? (
                    <TextInput
                      id="sale-buyer"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="Their name as the profile shows it"
                      disabled={isPending}
                      {...NO_AUTOFILL}
                      style={INPUT_STYLE}
                    />
                  ) : (
                    <PurchaseContactSelect
                      collectionId={collectionId}
                      idFieldName="buyerId"
                      nameFieldName="buyerName"
                      role="buyer"
                      initialContactId={initial?.buyerId ?? undefined}
                      initialContactName={initial?.buyerName ?? undefined}
                      inputId="sale-buyer"
                      placeholder="Search or add a buyer…"
                      disabled={isPending}
                      onSelectionChange={(id, name) => {
                        setBuyerId(id);
                        setBuyerName(name);
                      }}
                    />
                  )}
                  {/* A new sale to a buyer whose sales were cancelled says so (#2500). */}
                  {mode === "add" && (
                    <BuyerCancelledWarning
                      collectionId={collectionId}
                      buyerId={buyerByFacebookProfile ? buyerContactId : buyerId || null}
                    />
                  )}
                </div>
              </div>

              {/* The buyer's Facebook profile (#1777): the identity a repeat buyer is recognised by, since
                  names repeat on Facebook, and kept on the contact. */}
              {buyerByFacebookProfile && (
                <div style={FIELD_GAP}>
                  <LabelWithError htmlFor="sale-buyer-profile">Buyer&apos;s Facebook profile (optional)</LabelWithError>
                  <TextInput
                    id="sale-buyer-profile"
                    type="url"
                    inputMode="url"
                    value={buyerProfileUrl}
                    onChange={(e) => setBuyerProfileUrl(e.target.value)}
                    placeholder="https://www.facebook.com/…"
                    disabled={isPending}
                    {...NO_AUTOFILL}
                    style={INPUT_STYLE}
                  />
                  {buyerConflict ? (
                    <p role="alert" style={{ ...HINT, color: "var(--color-error)" }}>
                      {buyerConflict}
                    </p>
                  ) : (
                    buyerWho && <p style={HINT}>{buyerWho}</p>
                  )}
                </div>
              )}

              {/* Date + currency */}
              <div style={{ display: "flex", gap: "0.75rem", ...FIELD_GAP }}>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-date">Sale date</LabelWithError>
                  <input
                    id="sale-date"
                    type="date"
                    value={soldAt}
                    max={today}
                    onChange={(e) => setSoldAt(e.target.value)}
                    disabled={isPending}
                    required
                    style={INPUT_STYLE}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-currency">Currency</LabelWithError>
                  {lockedCurrency ? (
                    // Inherited from the platform and locked (#196).
                    <div style={{ ...INPUT_STYLE, display: "flex", alignItems: "center", color: "var(--color-text-muted)", cursor: "not-allowed" }}>
                      {lockedCurrency} · from platform
                    </div>
                  ) : (
                    <>
                      <select
                        id="sale-currency"
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        disabled={isPending}
                        style={{ ...INPUT_STYLE, cursor: "pointer" }}
                      >
                        {COMMON_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                        Sets this platform&apos;s currency — all its offers and sales will use it.
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* External transaction / order number */}
              <div style={FIELD_GAP}>
                <LabelWithError htmlFor="sale-external-ref">Order number (optional)</LabelWithError>
                <TextInput
                  id="sale-external-ref"
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  placeholder="Transaction / order no. in the marketplace"
                  disabled={isPending}
                  {...NO_AUTOFILL}
                  style={INPUT_STYLE}
                />
              </div>

              {/* Link to the transaction on the marketplace (#292) — the sale-side counterpart of the
                  offer's listing URL. Also editable in place on the detail screen, in any status. */}
              <div style={FIELD_GAP}>
                <LabelWithError htmlFor="sale-transaction-url">Transaction link (optional)</LabelWithError>
                <TextInput
                  id="sale-transaction-url"
                  type="url"
                  inputMode="url"
                  value={transactionUrl}
                  onChange={(e) => setTransactionUrl(e.target.value)}
                  placeholder="https://…"
                  disabled={isPending}
                  style={INPUT_STYLE}
                />
              </div>
            </div>

            <div>
              {/* Sale-time shared amounts */}
              <div style={{ display: "flex", gap: "0.75rem" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.5rem" }}>
                    <LabelWithError htmlFor={handlingMode === "direct" ? "sale-handling" : "sale-total-paid"}>
                      {handlingMode === "direct" ? "Buyer handling" : "Total paid by buyer"}
                    </LabelWithError>
                    <button
                      type="button"
                      onClick={() => switchHandlingMode(handlingMode === "direct" ? "total" : "direct")}
                      disabled={isPending}
                      style={{
                        border: "none",
                        background: "none",
                        padding: 0,
                        cursor: isPending ? "default" : "pointer",
                        fontSize: "0.6875rem",
                        color: "var(--color-action-primary)",
                        fontWeight: 500,
                      }}
                    >
                      {handlingMode === "direct" ? "Enter total paid" : "Enter handling"}
                    </button>
                  </div>
                  {handlingMode === "direct" ? (
                    <>
                      <NumericInput
                        kind="amount"
                        id="sale-handling"
                        placeholder="0.00"
                        value={buyerHandling}
                        onChange={(e) => setBuyerHandling(e.target.value)}
                        disabled={isPending}
                        style={INPUT_STYLE}
                      />
                      <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                        + paid by buyer
                      </p>
                    </>
                  ) : (
                    <>
                      <div style={{ display: "flex", gap: "0.5rem" }}>
                        <NumericInput
                          kind="amount"
                          id="sale-total-paid"
                          placeholder="0.00"
                          value={totalPaid}
                          onChange={(e) => setTotalPaid(e.target.value)}
                          disabled={isPending}
                          aria-invalid={totalTooLow}
                          style={{
                            ...INPUT_STYLE,
                            flex: 1,
                            minWidth: 0,
                            ...(totalTooLow ? { borderColor: "var(--color-error)" } : {}),
                          }}
                        />
                        <select
                          aria-label="Currency paid in"
                          value={effectivePaidCurrency}
                          onChange={(e) => setPaidCurrency(e.target.value === resolvedCurrency ? "" : e.target.value)}
                          disabled={isPending}
                          style={{ ...INPUT_STYLE, width: "5.5rem", flex: "none", cursor: "pointer" }}
                        >
                          {currencyChoices(resolvedCurrency, baseCurrency, effectivePaidCurrency).map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p
                        style={{
                          fontSize: "0.6875rem",
                          margin: "0.25rem 0 0",
                          color: totalTooLow ? "var(--color-error)" : "var(--color-text-muted)",
                        }}
                      >
                        {totalTooLow
                          ? `Total must be at least ${grossNum.toFixed(2)} ${resolvedCurrency} (the offer prices).`
                          : paidInOtherCurrency
                            ? `Converted to ${resolvedCurrency} at today's rate to derive handling`
                          : hasGross
                            ? `− ${grossNum.toFixed(2)} offers = ${
                                derivedHandling != null ? derivedHandling.toFixed(2) : "0.00"
                              } ${resolvedCurrency} handling`
                            : "No sold units yet — handling equals the total until you add them."}
                      </p>
                    </>
                  )}
                </div>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-commission">Commission</LabelWithError>
                  <NumericInput
                    kind="amount"
                    id="sale-commission"
                    placeholder="0.00"
                    value={commission}
                    onChange={(e) => setCommission(e.target.value)}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  />
                  <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                    − platform fee
                  </p>
                </div>
              </div>

              {/* Shipping (#468/#206/#1909). The option comes from the platform's own list — the buyer
                  picked it when they ordered, so it is known before the parcel exists — and choosing one
                  fills in what its carrier service normally costs. The cost stays editable here and on
                  the detail screen: a service's price is what it usually costs, not what this parcel
                  cost. */}
              <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-shipping-option">Shipping option</LabelWithError>
                  <select
                    id="sale-shipping-option"
                    value={effectiveShippingOptionId}
                    onChange={(e) => pickShippingOption(e.target.value)}
                    disabled={isPending}
                    style={{ ...INPUT_STYLE, cursor: "pointer" }}
                  >
                    <option value="">
                      {optionsLoaded && shippingOptions.length === 0
                        ? "— none defined for this platform —"
                        : "— none —"}
                    </option>
                    {pendingOptionLabel && <option value={shippingOptionId}>{pendingOptionLabel}</option>}
                    {shippingOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} — {o.price} {o.currency}
                      </option>
                    ))}
                    <option value={CUSTOM_SHIPPING_OPTION}>Custom…</option>
                  </select>
                </div>
                {effectiveShippingOptionId === CUSTOM_SHIPPING_OPTION && (
                  <div style={{ flex: 1 }}>
                    <LabelWithError htmlFor="sale-shipping-option-name">Option name</LabelWithError>
                    <TextInput
                      id="sale-shipping-option-name"
                      value={shippingOptionName}
                      onChange={(e) => setShippingOptionName(e.target.value)}
                      placeholder="e.g. Courier, one-off"
                      disabled={isPending}
                      {...NO_AUTOFILL}
                      style={INPUT_STYLE}
                    />
                  </div>
                )}
              </div>

              {/* How the parcel actually went (#1923), when not as the buyer chose: the postage, the
                  usual supplies and the tracking carrier follow it; the option stays what was bought. */}
              <div style={{ marginTop: "1rem" }}>
                <LabelWithError htmlFor="sale-sent-as">Sent as</LabelWithError>
                <SentAsSelect
                  id="sale-sent-as"
                  carriers={carriers}
                  value={sentAs}
                  optionService={
                    optionService && { id: optionService.id, name: optionService.name, carrierName: optionService.carrierName }
                  }
                  disabled={isPending}
                  style={INPUT_STYLE}
                  onChange={pickSentAs}
                />
              </div>

              <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-shipping-cost">Postage</LabelWithError>
                  <NumericInput
                    kind="amount"
                    id="sale-shipping-cost"
                    placeholder="0.00"
                    value={shippingCost}
                    onChange={(e) => setShippingCost(e.target.value)}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  />
                  <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                    − what posting it costs me; packing supplies are added on the sale
                  </p>
                </div>
                <div style={{ flex: 1 }}>
                  <LabelWithError htmlFor="sale-shipping-currency">Shipping currency</LabelWithError>
                  <select
                    id="sale-shipping-currency"
                    value={shippingCurrency || resolvedCurrency}
                    onChange={(e) => setShippingCurrency(e.target.value)}
                    disabled={isPending}
                    style={{ ...INPUT_STYLE, cursor: "pointer" }}
                  >
                    {COMMON_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <p style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)", margin: "0.25rem 0 0" }}>
                    Postage is often paid in your own currency, not the platform&apos;s.
                  </p>
                </div>
              </div>
            </div>
          </DialogFormColumns>
        </DialogBody>
        <DialogActions
          actionLabel={actionLabel}
          onCancel={onClose}
          disabled={isPending || !!buyerConflict}
          error={error}
        />
      </form>
    </DialogShell>
  );
}
