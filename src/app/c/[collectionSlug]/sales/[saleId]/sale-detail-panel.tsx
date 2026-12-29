"use client";

import { useEffect, useMemo, useReducer, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ConfirmDialog } from "@/app/dialog-shell";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { InlineText } from "@/app/c/[collectionSlug]/shared/inline-text";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import { PinToSidebarButton } from "@/app/c/[collectionSlug]/shared/pin-to-sidebar-button";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import type { IssueHeader } from "@/lib/issues";
import type { SaleCopyRef, SaleDetail, SaleSuppliesData } from "@/lib/sales/sale-core";
import type { PackingSupplyOnHand } from "@/lib/packing-supplies";
import type { PostageStampData } from "@/lib/postage-stamps";
import type { EnvelopeSettingsData } from "@/lib/envelope-settings";
import { describeUnratedStamps } from "@/lib/postage-stock";
import { describeUncostedSupplies } from "@/lib/supply-stock";
import type { SaleBuyerMessage } from "@/lib/sale-buyer-message";
import {
  describeEstimated,
  describeLeftOut,
  explainWithoutCost,
  type EstimatedProfitFigures,
} from "@/lib/sale-profit";
import { CopiesWithoutCost } from "./copies-without-cost";
import { COST_ESTIMATE_STYLE, ESTIMATE_MARK_STYLE } from "@/app/c/[collectionSlug]/shared/cost-estimate-text";
import { DIRECTION_COLOR } from "@/app/c/[collectionSlug]/shared/figure-direction-color";
import { figureDirection } from "@/lib/summary-figure";
import { COMMON_CURRENCIES, currencyChoices } from "@/lib/currencies";
import { CUSTOM_SHIPPING_OPTION, shipmentGoingBy } from "@/lib/sale-rules";
import type { ShippingOptionData } from "@/lib/shipping-options";
import type { CarrierData } from "@/lib/carriers";
import { getShippingOptionsAction } from "@/app/actions/shipping-options";
import type { SaleShippingRaw } from "@/app/actions/sales";
import { SaleFormDialog } from "../sale-form-dialog";
import { SentAsSelect, findCarrierService } from "../sent-as-select";
import { AddSaleLineDialog } from "../add-sale-line-dialog";
import { AddCopiesDialog } from "./add-copies-dialog";
import { FreeExtrasDialog } from "./free-extras-dialog";
import { useInvalidateSales } from "../use-sales-query";
import { SoldUnitsView } from "./sold-units-view";
import { SaleApiReviewChip } from "../sale-review-chip";
import { useToast } from "@/app/toast-provider";
import { ChooseSetDialog } from "./choose-set-dialog";
import { SaleShareDialog } from "./sale-share-dialog";
import { BuyerMessageDialog } from "./buyer-message-dialog";
import { PaidTotalDialog } from "./paid-total-dialog";
import { ShipmentDialog } from "./shipment-dialog";
import { UnpackedCopiesDialog } from "./unpacked-copies-dialog";
import { PackingModeDialog } from "./packing-mode-dialog";
import { EnvelopeDialog } from "./envelope-dialog";
import { SaleSuppliesCard } from "./sale-supplies-card";
import { FrankingCard } from "./franking-card";
import { SaleAttachmentsCard } from "./sale-attachments-card";
import { SaleNoteCard } from "./sale-note-card";
import { RateBuyerViaAssistant, RatingOutcomeNotice, useAssistantRating } from "./rate-buyer-via-assistant";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import type { SaleAttachmentData } from "@/lib/sale-attachments";
import { MergeSalesDialog } from "./merge-sales-dialog";
import { CancelSaleDialog } from "./cancel-sale-dialog";
import { MoveSaleSetsDialog } from "./move-sale-sets-dialog";
import { RemoveSaleSetsDialog } from "./remove-sale-sets-dialog";
import { saleMoveSourceRefusal } from "@/lib/sale-move-rules";
import { soldUnitsSummary } from "@/lib/sold-units-summary";
import { saleLineHeading } from "@/lib/sale-line-name";
import { BUYER_RATING_LABELS, isBuyerRating } from "@/lib/buyer-rating-rules";
import { formatEntityNo } from "@/lib/quick-jump";
import { ConversationButton } from "@/app/c/[collectionSlug]/shared/conversation-panel";
import { SALE_STATUS_ORDER, SALE_STATUS_META, type SaleStatus } from "../sale-status";
import {
  asksAboutUnpackedCopies,
  asksForShipment,
  canCancelSale,
  isSaleSent,
  isSaleStatus,
} from "@/lib/sale-status";
import {
  restoredSaleStatusChoice,
  saleStatusChoiceReducer,
  shownSaleStatus,
  type SavedSaleStatus,
} from "@/lib/sale-status-choice";
import { Icon } from "@/app/icons";
import { formatInstant } from "@/app/c/[collectionSlug]/auctions/auction-format";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";

const CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
};

const PRIMARY_BTN: React.CSSProperties = {
  cursor: "pointer",
  fontWeight: 600,
  color: "#fff",
  background: "var(--color-action-primary)",
  border: "none",
  borderRadius: "0.375rem",
  padding: "0.375rem 0.875rem",
  fontSize: "0.8125rem",
};

/** The small capitals that name a group in the header's last row: *Status*, *Next*. */
const SECTION_LABEL: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

const SECONDARY_BTN: React.CSSProperties = {
  cursor: "pointer",
  fontWeight: 600,
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  padding: "0.375rem 0.875rem",
  fontSize: "0.8125rem",
};

/**
 * The statuses saved from this tab without the sale page being read again (#2270), by sale. A page
 * the router brings back from its cache — *Back* to the sale — is the reading from before the save,
 * so the panel it mounts draws the saved status over it until a fresh reading catches up.
 */
const savedStatusBySale = new Map<string, SavedSaleStatus>();

function todayIso(): string {
  const now = new Date();
  const tz = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - tz).toISOString().slice(0, 10);
}

/** The word a recorded buyer rating (#2788) is shown as; a value this build does not know is shown
 *  as stored rather than hidden. */
function buyerRatingLabel(rating: string): string {
  return isBuyerRating(rating) ? BUYER_RATING_LABELS[rating] : rating;
}

function formatDate(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

/** Show an FX rate with up to 6 decimals, trailing zeros trimmed (the stored rate carries full
 * `DECIMAL(65,30)` precision, which is noise on screen). */
function formatRate(rate: string): string {
  return Number(rate)
    .toFixed(6)
    .replace(/\.?0+$/, "");
}

type Dialog =
  | { kind: "none" }
  | { kind: "editHeader" }
  | { kind: "addLines" }
  | { kind: "addCopies" }
  | { kind: "freeExtras" }
  | { kind: "removeLine"; lineId: string; label: string }
  | { kind: "removeCopy"; itemId: string; label: string }
  | { kind: "chooseSet"; lineId: string }
  | { kind: "share" }
  | { kind: "buyerMessage" }
  | { kind: "paidTotal" }
  | { kind: "shipment"; mode: "sent" | "edit" }
  | { kind: "merge" }
  | { kind: "moveSets"; lineIds: string[] }
  /** The ticked sets to remove (#2315), and those a refusal named as no longer on the sale. */
  | { kind: "removeSets"; lineIds: string[]; goneLineIds?: string[] }
  | { kind: "unpacked"; next: SaleStatus }
  /** *Packing mode* (#3718): the sale packed one copy at a time. */
  | { kind: "packing" }
  /** *Cancel sale* (#2500): the buyer never paid. */
  | { kind: "cancel" };

interface SaleDetailPanelProps {
  collectionId: string;
  sale: SaleDetail;
  /** The collection's carriers (#491) — what the shipment dialog picks from. */
  carriers: CarrierData[];
  /** The collection's packing supplies (#1898) — what a supply line of the parcel can name. */
  packingSupplies: PackingSupplyOnHand[];
  /** How the collection's envelopes are printed (#3722), and the supplies the sale has a unit of. */
  envelopeSettings: EnvelopeSettingsData;
  suppliesOnSale: string[];
  /** The postage stamps letters are franked with (#3746), those that ran out too. */
  postageStamps: PostageStampData[];
  /** The message to the buyer rendered for this sale (#1815), or null when its platform has no
   *  template — and then there is no *Message to buyer* at all. */
  buyerMessage: SaleBuyerMessage | null;
  areas: CollectionAreaData[];
  locations: LocationData[];
  issueHeaderById: Record<string, IssueHeader>;
  /** The sale's own files (#2198), oldest first. */
  attachments: SaleAttachmentData[];
}

export function SaleDetailPanel({
  collectionId,
  sale: pageSale,
  carriers,
  packingSupplies,
  envelopeSettings,
  suppliesOnSale,
  postageStamps,
  buyerMessage,
  areas,
  locations,
  issueHeaderById,
  attachments,
}: SaleDetailPanelProps) {
  const router = useRouter();
  const params = useParams<{ collectionSlug: string }>();
  const { invalidateAll, invalidateSaleStatus } = useInvalidateSales();
  const { toast } = useToast();
  const [isPending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<Dialog>({ kind: "none" });
  // Beside `dialog`, not one of its kinds: Packing mode opens it over its own end and stays open.
  const [envelopeOpen, setEnvelopeOpen] = useState(false);
  const [error, setError] = useState<string | undefined>();
  // The Attachments card's file input, which the header's `⋮ → Add attachments` opens (#2198).
  const attachmentInput = useRef<HTMLInputElement>(null);
  // The note being written or changed (#2379) — the card is drawn while this is on, note or not.
  const [editingNote, setEditingNote] = useState(false);

  // The status as chosen (#2270): drawn the moment it is chosen and saved behind the screen, over
  // the page's own until a reading of the page catches up. `sale` below is the page's sale with that
  // status, so the select, the advance button, the hints and every guard read the chosen one.
  const [statusChoice, dispatchStatus] = useReducer(saleStatusChoiceReducer, pageSale, (page) =>
    restoredSaleStatusChoice(savedStatusBySale.get(page.id), page.status)
  );
  const statusSeq = useRef(statusChoice.latest);
  const lastPageRead = useRef(pageSale);
  useEffect(() => {
    // A reading that no longer carries the status the save was chosen over has caught up with it.
    const saved = savedStatusBySale.get(pageSale.id);
    if (saved && saved.over !== pageSale.status) savedStatusBySale.delete(pageSale.id);
    if (lastPageRead.current === pageSale) return;
    lastPageRead.current = pageSale;
    dispatchStatus({ type: "pageRead", status: pageSale.status });
  }, [pageSale]);
  const shownStatus = shownSaleStatus(statusChoice, pageSale.status);
  const sale = useMemo(
    () => (shownStatus === pageSale.status ? pageSale : { ...pageSale, status: shownStatus }),
    [pageSale, shownStatus]
  );

  const soldDate = formatDate(sale.soldAt);

  // Fulfillment status controls (#191): the inline select saves immediately; the advance button
  // steps one place along the fixed lifecycle (hidden at the terminal `received`).
  const statusIdx = SALE_STATUS_ORDER.indexOf(sale.status as SaleStatus);
  const nextStatus =
    statusIdx >= 0 && statusIdx < SALE_STATUS_ORDER.length - 1
      ? SALE_STATUS_ORDER[statusIdx + 1]
      : null;
  // "All packed" hint (#192): every copy is packed but the sale hasn't reached `packed` yet. A
  // suggestion only — the collector advances the status manually; it never changes on its own.
  const packedIdx = SALE_STATUS_ORDER.indexOf("packed");
  const showPackedHint = sale.allItemsPacked && statusIdx >= 0 && statusIdx < packedIdx;
  // The Sold units heading's figures (#2231), refreshed with the sale on every pack, add, remove and move.
  const soldSummary = soldUnitsSummary(
    sale.lines,
    sale.unpackedItemCount,
    sale.missingItemCount + sale.damagedItemCount
  );

  /**
   * The other direction of the same fact (#973): the sale is being moved to `packed` **or past
   * it** while copies are still unmarked, so ask before it goes.
   *
   * `packed` *or past it*, rather than `packed` alone, because the select can jump a sale straight
   * from `paid` to `sent` — the same situation and the worse one, since the parcel has supposedly
   * gone. Decided by the user on 2026-09-08 against asking only on `packed`.
   *
   * Forward moves only: putting a sale *back* to `packed` from `sent` is a correction, and
   * stopping a correction to ask about packing would be noise.
   *
   * Nothing is asked when every copy is already packed, or when the sale has no copies at all —
   * that is #192's hint territory and it must not gain a dialog.
   */
  function needsPackingCheck(next: SaleStatus): boolean {
    return asksAboutUnpackedCopies(sale.status, next, sale.unpackedItemCount);
  }

  // Moving to `paid` is the moment the money is known, and #205's buyer handling is derived from
  // it — so a sale whose buyer side has no anchor yet is asked for the total right here (#443)
  // instead of sending the collector to the amounts card. A sale that already carries either
  // anchor (a stored total, or a handling entered directly) has answered the question; re-asking
  // would silently overwrite that choice, since the two are mutually exclusive.
  const buyerSideUnanchored = sale.buyerPaidTotal == null && sale.buyerHandling == null;

  // How many units still have nobody's decision on which set left (#697) — what the buyer's link
  // (#699) would be asking about, and what decides whether the header offers one.
  const pendingSetCount = sale.lines.filter((l) => l.setChoicePending).length;
  // The buyer-rating handoff (#2792) lives here rather than in its button, because its outcome is drawn
  // as a notice under the header's last row (#2800), away from the button.
  const rating = useAssistantRating();
  const offerRating = !sale.buyerRating && !!sale.buyerRatingDraft && !!sale.transactionUrl?.trim();

  /** Both controls that move the status come through here (#973): the inline select and the
   *  advance button. A guard added to one and not the other is a guard the button walks past. */
  function applyStatus(next: string) {
    if (next === sale.status) return;
    // The packing question comes first, because it is the only one that can abandon the move
    // altogether. Answering it hands the transition on to the prompts below, so a jump to `sent`
    // still asks for the tracking number afterwards.
    if (isSaleStatus(next) && needsPackingCheck(next)) {
      setError(undefined);
      setDialog({ kind: "unpacked", next });
      return;
    }
    proceedWithStatus(next);
  }

  /** The transition once the packing question (#973) has been answered, or was never asked. */
  function proceedWithStatus(next: string) {
    if (next === "paid" && buyerSideUnanchored) {
      setError(undefined);
      setDialog({ kind: "paidTotal" });
      return;
    }
    // Sending the parcel is the moment the tracking number exists and is in hand (#491) — the same
    // reasoning as the total on `paid` above. Only asked when the sale carries none: one already
    // recorded has answered, and re-asking would invite overwriting it.
    if (asksForShipment(next, sale.trackingCode)) {
      setError(undefined);
      setDialog({ kind: "shipment", mode: "sent" });
      return;
    }
    setStatus(next);
  }

  /** Draw `next` at once (#2270) and hand back the number its save settles under. */
  function chooseStatus(next: string): number {
    dispatchStatus({ type: "chose", status: next, over: pageSale.status });
    statusSeq.current += 1;
    return statusSeq.current;
  }

  /**
   * A status change on its own (#2270): it shows at once and saves behind the screen, without the
   * page being read again — nothing on it but the status changed, and the status is drawn from the
   * choice. The Sales list's rows and the Dashboard, which sort sales by status, are told; lines,
   * copies, shipping, supplies and attachments are not read again. Choosing again does not wait for
   * this save, and a failure puts back what was there and says why.
   */
  function setStatus(next: string) {
    const seq = chooseStatus(next);
    const over = pageSale.status;
    const saleId = pageSale.id;
    void (async () => {
      let result: { status: string; message?: string };
      try {
        const { setSaleStatusAction } = await import("@/app/actions/sales");
        result = await setSaleStatusAction(collectionId, saleId, next);
      } catch {
        result = { status: "error", message: "Failed to update the sale status." };
      }
      const ok = result.status === "success";
      dispatchStatus({ type: "settled", seq, status: next, ok });
      if (ok) {
        savedStatusBySale.set(saleId, { over, status: next });
        invalidateSaleStatus(collectionId);
      } else {
        toast({ message: result.message ?? "Failed to update the sale status.", tone: "error" });
      }
    })();
  }

  /**
   * A status change that asked something first (#2270): it shows the moment the question is
   * answered, and saves with what the answer wrote in one run — the amounts or the parcel, which the
   * page draws from its own reading, so that reading is what refreshes. A refused save puts the
   * status back and the dialog says why.
   */
  function runWithStatus(
    next: string,
    fn: () => Promise<{ status: string; message?: string }>,
    onDone?: () => void
  ) {
    const seq = chooseStatus(next);
    run(async () => {
      const result = await fn();
      dispatchStatus({ type: "settled", seq, status: next, ok: result.status === "success" });
      return result;
    }, onDone);
  }

  // Base-currency equivalents for the sale-currency amounts (#208), at the sale's frozen rate. Only
  // shown when the sale currency differs from base and a rate is known; shipping (already base, #206)
  // and net (a base figure, #206) carry their own base display.
  const saleRate = sale.fxRateToBase == null ? null : Number(sale.fxRateToBase);
  const showBase = sale.currency !== sale.baseCurrency && saleRate != null;
  const toBase = (amt: string | null): string | null =>
    showBase && amt != null && amt !== "" ? (Number(amt) * (saleRate as number)).toFixed(2) : null;

  /** Run a mutation, then refresh the server component and the client caches (the sellable-offers
   * picker is a client query, so a server refresh alone won't reflect line/offer changes). */
  function run(
    fn: () => Promise<{ status: string; message?: string }>,
    onDone?: () => void
  ) {
    setError(undefined);
    startTransition(async () => {
      const result = await fn();
      if (result.status === "success") {
        router.refresh();
        invalidateAll(collectionId);
        onDone?.();
      } else {
        setError(result.message);
      }
    });
  }

  const uncostedStamps = describeUnratedStamps(sale.franking?.cost?.unratedStamps ?? 0);

  // Drawn on the screen, and again at the end of Packing mode (#3718), where more can be added.
  const suppliesCard = (
    <SaleSuppliesCard
      collectionId={collectionId}
      saleId={sale.id}
      supplies={sale.supplies}
      postageBase={sale.shippingRateMissing ? null : sale.shippingBase}
      postageUncosted={uncostedStamps}
      myShippingBase={sale.myShippingBase}
      baseCurrency={sale.baseCurrency}
      dictionary={packingSupplies}
      isPending={isPending}
      error={error}
      run={run}
      clearError={() => setError(undefined)}
    />
  );
  // The stamps for the letter (#3746), in the same two places: they go on once it is weighed and closed.
  const frankingCard = (
    <FrankingCard
      collectionId={collectionId}
      sale={sale}
      stamps={postageStamps}
      isPending={isPending}
      error={error}
      run={run}
      clearError={() => setError(undefined)}
    />
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {/* Header */}
      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          background: "var(--color-bg-elevated)",
          padding: "1.25rem 1.5rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          {/* Ours (#3737), leading the title as on the offer's screen; the marketplace's order number is
              the labelled chip among the facts below. */}
          <EntityNoChip entity="sale" no={sale.saleNo} prefix="s" />
          <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
            {sale.platformName}
          </h2>
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
            {sale.buyerName ? `to ${sale.buyerName}` : "buyer unknown"}
          </span>
          {/* The proposals whose accepted lots came into this sale (#2289). */}
          {sale.proposals.map((p) => (
            <Link
              key={p.proposalId}
              href={`/c/${params.collectionSlug}/offers/proposals/${p.proposalNo}`}
              style={{ fontSize: "0.8125rem", color: "var(--color-accent)" }}
            >
              from proposal #{p.proposalNo}
            </Link>
          ))}
          {/* Kept at the top of the sidebar while it is being worked on (#2504) — a bare pin beside the
              name since #2800, so the buttons on the right are the sale's tools alone. */}
          <PinToSidebarButton
            collectionId={collectionId}
            kind="sale"
            id={sale.id}
            href={`/sales/${sale.id}`}
            label={[`Sale ${formatEntityNo(sale.saleNo)}`, sale.buyerName ?? sale.platformName]
              .filter(Boolean)
              .join(" · ")}
            iconOnly
          />
          {/* **The header's tools** (#2800): the conversation, then three menus by what they are for —
              talking to the buyer, printing, and the sale itself — instead of a button per action. An
              entry the sale's state rules out is disabled with the reason (#273), not hidden, so each
              menu reads the same on every sale. */}
          <span style={{ marginLeft: "auto" }} />
          {/* What was said with the buyer (#2149), in a panel at the side (#2153) — kept on the buyer,
              so a sale with none has no log. */}
          {sale.buyerId && (
            <ConversationButton
              collectionId={collectionId}
              collectionSlug={params.collectionSlug}
              contactId={sale.buyerId}
              saleId={sale.id}
              buttonStyle={SECONDARY_BTN}
            />
          )}
          <RowActionsMenu
            ariaLabel="Buyer"
            trigger={{
              icon: "contacts",
              label: "Buyer",
              style: SECONDARY_BTN,
              hint: "Write to the buyer, or let them choose their copies",
            }}
            actions={[
              // **Message to buyer** (#1815): what to pay, where, and what happens next, from the
              // platform's template — there only where the platform has one (#1692).
              {
                key: "buyer-message",
                label: "Message to buyer",
                icon: "copy",
                disabled: isPending || !buyerMessage,
                hint: buyerMessage ? undefined : `${sale.platformName} has no message template for buyers`,
                onSelect: () => {
                  setError(undefined);
                  setDialog({ kind: "buyerMessage" });
                },
              },
              // **Ask the buyer** (#699): a link that lets them pick which of the interchangeable copies
              // they get. Open while there is something to ask about — or while a link is already out
              // there, since a seller who has sent one needs a way back to it to check or withdraw it
              // even after the last unit has been settled.
              {
                key: "share",
                label: "Ask the buyer…",
                icon: "share",
                disabled: isPending || !(pendingSetCount > 0 || sale.share),
                hint:
                  pendingSetCount > 0 || sale.share
                    ? undefined
                    : "No set on this sale is waiting for the buyer to choose a copy",
                onSelect: () => {
                  setError(undefined);
                  setDialog({ kind: "share" });
                },
              },
            ]}
          />
          {/* The parcel packed at the computer (#3718), with how many copies are left to pack; the same
              button goes on where packing stopped. */}
          {sale.lines.length > 0 && (
            <Tooltip content="Pack the sale one copy at a time, with its picture large">
              <button
                type="button"
                onClick={() => {
                  setError(undefined);
                  setDialog({ kind: "packing" });
                }}
                style={sale.unpackedItemCount > 0 ? PRIMARY_BTN : SECONDARY_BTN}
              >
                Packing mode{sale.unpackedItemCount > 0 ? ` · ${sale.unpackedItemCount}` : ""}
              </button>
            </Tooltip>
          )}
          <RowActionsMenu
            ariaLabel="Print"
            trigger={{
              icon: "print",
              label: "Print",
              style: SECONDARY_BTN,
              hint: "Print-friendly pages for this sale, and its envelope",
            }}
            actions={[
              // A paper checklist of the sold copies, in shelf order (#330).
              {
                key: "packing-list",
                label: "Packing list",
                icon: "print",
                href: `/c/${params.collectionSlug}/sales/${sale.id}/packing-list`,
              },
              // The buyer's order summary (#2512) — the sets and totals, written for the buyer, to save
              // as PDF and send.
              {
                key: "order-summary",
                label: "Order summary",
                icon: "print",
                href: `/c/${params.collectionSlug}/sales/${sale.id}/order-summary`,
              },
              // The buyer's address on the envelope itself, or on a label (#3722).
              {
                key: "envelope",
                label: "Envelope…",
                icon: "print",
                onSelect: () => setEnvelopeOpen(true),
              },
            ]}
          />
          <RowActionsMenu
            ariaLabel="Sale actions"
            actions={[
              {
                key: "edit-header",
                label: "Edit header",
                icon: "edit",
                disabled: isPending,
                onSelect: () => {
                  setError(undefined);
                  setDialog({ kind: "editHeader" });
                },
              },
              // **Merge with…** (#2041): another open sale on this platform and currency becomes one
              // with this one. A sent parcel is merged with nothing.
              {
                key: "merge",
                label: "Merge with…",
                icon: "merge",
                disabled: isPending || isSaleSent(sale.status),
                hint: isSaleSent(sale.status) ? "A sent parcel is not merged with another sale" : undefined,
                onSelect: () => {
                  setError(undefined);
                  setDialog({ kind: "merge" });
                },
              },
              {
                key: "add-attachments",
                label: "Add attachments",
                icon: "attachment",
                separatorBefore: true,
                disabled: isPending,
                onSelect: () => {
                  setError(undefined);
                  attachmentInput.current?.click();
                },
              },
              {
                key: "note",
                label: sale.note ? "Edit note" : "Add note",
                icon: "notes",
                disabled: isPending,
                onSelect: () => {
                  setError(undefined);
                  setEditingNote(true);
                },
              },
              // *Cancel sale* (#2500): kept as Cancelled, unlike the list's *Delete*, which leaves no
              // trace. Only while the parcel has not gone — a sent one is a return.
              ...(canCancelSale(sale.status)
                ? [
                    {
                      key: "cancel",
                      label: "Cancel sale…",
                      icon: "cancel",
                      danger: true,
                      separatorBefore: true,
                      disabled: isPending,
                      onSelect: () => {
                        setError(undefined);
                        setDialog({ kind: "cancel" });
                      },
                    } as RowAction,
                  ]
                : []),
            ]}
          />
        </div>
        <div style={{ display: "flex", gap: "0.375rem", marginTop: "0.6rem", flexWrap: "wrap", alignItems: "center" }}>
          <span style={CHIP}>{soldDate}</span>
          <span style={CHIP}>{sale.currency}</span>
          {/* Recorded through the agent API, not yet confirmed (#1948) — the list row's chip, off
              the same columns. *Confirm*, under *Next* in the status row, is the only thing that
              takes it off: editing anything on this screen leaves it standing. */}
          <SaleApiReviewChip mark={sale.apiReview} chipStyle={CHIP} />
          {/* The buyer marked the copy choice as final (#2910): the parcel can be packed without
              waiting for the link's expiry. Shown until the sale is packed; the time is in the hint
              and in the *Ask the buyer* dialog, where *Open* reopens the choice. */}
          {sale.share?.choiceConfirmedAt &&
            sale.share.choiceLockedAt &&
            (sale.status === "ordered" || sale.status === "paid") && (
              <Tooltip
                content={`The buyer confirmed the copy choice as final on ${formatInstant(
                  sale.share.choiceConfirmedAt
                )}. Ready to pack.`}
              >
                <span
                  style={{
                    ...CHIP,
                    color: "var(--color-success)",
                    borderColor: "var(--color-success-border, var(--color-border))",
                    background: "var(--color-success-soft, var(--color-bg-page))",
                    fontWeight: 600,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                  }}
                >
                  <Icon name="check" size="sm" />
                  Buyer confirmed choice
                </span>
              </Tooltip>
            )}
          {sale.externalRef && (
            <Tooltip content="Order number in the marketplace">
              <span style={CHIP}># {sale.externalRef}</span>
            </Tooltip>
          )}
          {/* The buyer rating given on the marketplace (#2788), recorded by the Assistant after the
              collector submitted it on Colnect's own transaction page. Read-only: it cannot be
              changed there, so it is not edited here either. */}
          {sale.buyerRating && (
            <Tooltip
              content={`Buyer rated on ${sale.platformName}${
                sale.buyerRatedAt ? ` · recorded ${formatDate(sale.buyerRatedAt)}` : ""
              }`}
            >
              <span style={CHIP}>Buyer rated: {buyerRatingLabel(sale.buyerRating)}</span>
            </Tooltip>
          )}
          {/* Transaction link (#292): the order page on the marketplace. Editable whatever the
              fulfillment status is — the order page is most often what you come back to *after* the
              sale completed (#213). When set, the link opens on click and a separate pencil edits
              it, so the click-to-open is never hijacked (#214). */}
          <InlineText
            value={sale.transactionUrl ?? ""}
            placeholder="Add transaction link"
            display={
              sale.transactionUrl ? (
                <Tooltip content="Open the transaction on the marketplace">
                  <a
                    href={sale.transactionUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    style={{ ...CHIP, color: "var(--color-accent)", textDecoration: "none" }}
                  >
                    <Icon name="externalLink" size="sm" /> Transaction
                  </a>
                </Tooltip>
              ) : (
                <span style={{ ...CHIP, color: "var(--color-text-muted)", cursor: "text" }}>
                  Add transaction link
                </span>
              )
            }
            editable
            editControl={!!sale.transactionUrl}
            editAriaLabel="Edit transaction link"
            isPending={isPending}
            inputType="url"
            onSave={(v) =>
              run(async () => {
                const { updateSaleTransactionUrlAction } = await import("@/app/actions/sales");
                return updateSaleTransactionUrlAction(collectionId, sale.id, v);
              })
            }
          />
          {/* The parcel (#491): who carried it and its tracking number. A link only when the carrier
              in force has a tracking address; otherwise the number is shown plain, which is still
              what you read out to a buyer who asks. Both are edited in the same dialog the Sent
              transition raises — the carrier is decided at the same counter as the number, so
              editing one without the other is not a thing anybody wants to do. */}
          {sale.trackingCode ? (
            <>
              {sale.trackingUrl ? (
                <Tooltip
                  content={`Track this parcel${sale.carrierName ? ` with ${sale.carrierName}` : ""}`}
                >
                  <a
                    href={sale.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ ...CHIP, color: "var(--color-accent)", textDecoration: "none" }}
                  >
                    <Icon name="parcel" size="sm" /> {sale.trackingCode}
                  </a>
                </Tooltip>
              ) : (
                <Tooltip
                  content={
                    sale.carrierName
                      ? `${sale.carrierName} has no tracking address recorded — add one in Settings → Carriers`
                      : "No carrier is recorded for this parcel, so there is nothing to link to"
                  }
                >
                  <span style={CHIP}><Icon name="parcel" size="sm" /> {sale.trackingCode}</span>
                </Tooltip>
              )}
              <button
                type="button"
                aria-label="Edit shipment"
                title="Edit carrier and tracking number"
                onClick={() => {
                  setError(undefined);
                  setDialog({ kind: "shipment", mode: "edit" });
                }}
                disabled={isPending}
                style={{
                  border: "none",
                  background: "none",
                  cursor: isPending ? "default" : "pointer",
                  color: "var(--color-text-muted)",
                  fontSize: "0.75rem",
                  padding: "0 0.125rem",
                }}
              >
                <Icon name="edit" size="sm" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setDialog({ kind: "shipment", mode: "edit" });
              }}
              disabled={isPending}
              style={{
                ...CHIP,
                color: "var(--color-text-muted)",
                cursor: isPending ? "default" : "pointer",
              }}
            >
              Add tracking number
            </button>
          )}
          {sale.fxRateToBase && (
            <Tooltip content={`Frozen FX rate to ${sale.baseCurrency}: ${sale.fxRateToBase}`}>
              <span style={CHIP}>
                → {sale.baseCurrency} @ {formatRate(sale.fxRateToBase)}
              </span>
            </Tooltip>
          )}
          <Tooltip content="Net proceeds (base currency)" align="end" style={{ marginLeft: "auto" }}>
            <span style={{ fontSize: "0.9375rem", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              {sale.netProceeds} {sale.baseCurrency}
            </span>
          </Tooltip>
        </div>
        {sale.fxRateToBase == null && sale.currency !== sale.baseCurrency && (
          <p style={{ margin: "0.75rem 0 0", fontSize: "0.75rem", color: "var(--color-warning, var(--color-text-muted))" }}>
            No exchange rate to {sale.baseCurrency} is known for this sale yet, so base-currency
            profit/loss cannot be computed. Add a rate first.
          </p>
        )}

        {/* Fulfillment status (#191): inline select + one-click advance along the lifecycle. */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            marginTop: "0.9rem",
            paddingTop: "0.9rem",
            borderTop: "1px solid var(--color-border)",
            flexWrap: "wrap",
          }}
        >
          <span style={SECTION_LABEL}>Status</span>
          <select
            aria-label="Sale fulfillment status"
            value={sale.status}
            onChange={(e) => applyStatus(e.target.value)}
            disabled={isPending}
            style={{
              padding: "0.375rem 0.625rem",
              border: "1px solid var(--color-border-strong)",
              borderRadius: "0.375rem",
              fontSize: "0.8125rem",
              color: "var(--color-text-primary)",
              background: "var(--color-bg-elevated)",
              cursor: "pointer",
            }}
          >
            {SALE_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {SALE_STATUS_META[s].label}
              </option>
            ))}
          </select>
          {nextStatus && (
            <Tooltip content={`Advance to ${SALE_STATUS_META[nextStatus as SaleStatus].label}`}>
              <button
                type="button"
                onClick={() => applyStatus(nextStatus)}
                disabled={isPending}
                style={SECONDARY_BTN}
              >
                → {SALE_STATUS_META[nextStatus as SaleStatus].label}
              </button>
            </Tooltip>
          )}
          {/* **Next** (#2800): the steps this sale's state calls for, beside the status they follow
              from — not among the facts in the row above. */}
          {(offerRating || sale.apiReview || showPackedHint) && (
            <>
              <span
                aria-hidden
                style={{ width: 1, alignSelf: "stretch", background: "var(--color-border)", margin: "0 0.25rem" }}
              />
              <span style={SECTION_LABEL}>Next</span>
              {/* Rating the buyer (#2792): started here, prepared by the Assistant on the transaction's
                  own Colnect page — filled, never submitted; the collector presses Colnect's button. */}
              {offerRating && (
                <RateBuyerViaAssistant sale={sale} style={SECONDARY_BTN} rating={rating} />
              )}
              {/* Recorded through the agent API, not yet confirmed (#1948): *Confirm* is the only thing
                  that takes the chip above off — editing anything on this screen leaves it standing. */}
              {sale.apiReview && (
                <Tooltip content="You have reviewed what the agent API recorded — remove the To review mark from this sale.">
                  <button
                    type="button"
                    onClick={() =>
                      run(
                        async () => {
                          const { confirmSaleReviewAction } = await import("@/app/actions/sales");
                          return confirmSaleReviewAction(collectionId, sale.id);
                        },
                        () => toast({ message: `Sale s${sale.saleNo} confirmed` })
                      )
                    }
                    disabled={isPending}
                    style={SECONDARY_BTN}
                  >
                    <Icon name="check" size="sm" /> Confirm
                  </button>
                </Tooltip>
              )}
              {showPackedHint && (
                <Tooltip content="Every copy on this sale is packed">
                  <span
                    style={{
                      fontSize: "0.75rem",
                      color: "var(--color-accent)",
                      background: "var(--color-accent-soft, var(--color-bg-page))",
                      border: "1px solid var(--color-accent-border, var(--color-border))",
                      borderRadius: "0.375rem",
                      padding: "0.125rem 0.5rem",
                    }}
                  >
                    All copies packed — advance to Packed?
                  </span>
                </Tooltip>
              )}
            </>
          )}
        </div>
        {/* What the last *Rate buyer on Colnect* came to (#2800), as a bar of its own. */}
        <RatingOutcomeNotice rating={rating} />
      </div>

      {/* Amounts summary — at the top so the proceeds are visible at a glance. Gross + net are
          derived; the three shared amounts are editable in place (click the value, ✎). */}
      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          background: "var(--color-bg-elevated)",
          padding: "1rem 1.25rem",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto auto",
            columnGap: "1.25rem",
            rowGap: "0.125rem",
            alignItems: "center",
            fontSize: "0.8125rem",
          }}
        >
          {/* Gross (read-only) */}
          <div style={ROW_LABEL}>Gross proceeds</div>
          <div style={ORIG_CELL}>
            <span style={{ paddingRight: VALUE_INSET }}>
              {sale.grossProceeds} {sale.currency}
            </span>
          </div>
          <div style={BASE_CELL}>{baseEqText(toBase(sale.grossProceeds), sale.baseCurrency)}</div>

          {sale.buyerPaidTotal != null ? (
            // Total-anchored (#205): the buyer-paid total is the editable anchor and handling is
            // derived (total − gross), shown read-only and recomputed as sold units change.
            <>
              <EditablePaidTotalRow
                amount={sale.buyerPaidTotal}
                currency={sale.buyerPaidCurrency ?? sale.currency}
                saleCurrency={sale.currency}
                baseCurrency={sale.baseCurrency}
                // Paid in the sale's currency: converted at the sale's rate, as every other row.
                // Paid in another (#2888): its own figure in base, frozen for its currency.
                baseEquivalent={sale.buyerHandlingApprox ? sale.buyerPaidBase : toBase(sale.buyerPaidTotal)}
                baseColumnInUse={showBase}
                rateMissing={sale.buyerPaidRateMissing}
                disabled={isPending}
                onSave={(next, currency) =>
                  run(async () => {
                    const { updateSaleBuyerPaidTotalAction } = await import("@/app/actions/sales");
                    return updateSaleBuyerPaidTotalAction(collectionId, sale.id, next, currency);
                  })
                }
              />
              {/* Derived handling (read-only) */}
              <div style={ROW_LABEL}>+ Buyer handling</div>
              {/* The tooltip wrapper *is* the grid cell here: wrapping the cell instead would put a
                  stretched span between the grid and it, and `justifySelf: end` on a non-item does
                  nothing — the amount would drift to the left of the column the others end at. */}
              <Tooltip
                content={
                  sale.buyerHandlingApprox
                    ? `Derived from the total paid in ${sale.buyerPaidCurrency}, converted to ${sale.currency} at the stored exchange rates, minus the offer prices. Net proceeds use the payment as it arrived.`
                    : "Derived from the total paid minus the offer prices"
                }
                align="end"
                style={ORIG_CELL}
              >
                <span style={{ paddingRight: VALUE_INSET }}>
                  {sale.buyerHandling == null
                    ? "—"
                    : `${sale.buyerHandlingApprox ? "≈ " : ""}${sale.buyerHandling} ${sale.currency}`}
                </span>
              </Tooltip>
              <div style={BASE_CELL}>{baseEqText(toBase(sale.buyerHandling), sale.baseCurrency)}</div>
              {sale.totalBelowGross && (
                <p style={{ gridColumn: "1 / -1", margin: "0.125rem 0 0.25rem", fontSize: "0.75rem", color: "var(--color-error)" }}>
                  Total paid is below the offer prices ({sale.grossProceeds} {sale.currency}). Handling
                  is held at 0 — raise the total or remove some sold units.
                </p>
              )}
            </>
          ) : (
            <EditableAmountRow
              label="+ Buyer handling"
              value={sale.buyerHandling}
              currency={sale.currency}
              baseEquivalent={toBase(sale.buyerHandling)}
              baseCurrency={sale.baseCurrency}
              disabled={isPending}
              onSave={(next) =>
                run(async () => {
                  const { updateSaleAmountAction } = await import("@/app/actions/sales");
                  return updateSaleAmountAction(collectionId, sale.id, "buyerHandling", next);
                })
              }
            />
          )}
          <EditableShippingRow
            collectionId={collectionId}
            // With supply lines the typed amount is the postage alone, and the supplies follow it
            // (#1898); a sale without them shows the row it always had.
            label={sale.supplies.lines.length > 0 ? "− Postage" : "− My shipping"}
            platformId={sale.platformId}
            optionId={sale.shippingOptionId}
            optionName={sale.shippingOptionName}
            carriers={carriers}
            sentAsServiceId={sale.sentAsServiceId}
            sentAsLabel={sale.sentAsDiffers && sale.sentAs ? `${sale.sentAs.carrierName}: ${sale.sentAs.serviceName}` : null}
            amount={sale.shippingCost}
            currency={sale.shippingCurrency ?? sale.currency}
            saleCurrency={sale.currency}
            baseCurrency={sale.baseCurrency}
            baseEquivalent={sale.shippingBase}
            baseColumnInUse={showBase}
            rateMissing={sale.shippingRateMissing}
            disabled={isPending}
            onSave={(shipping) =>
              run(async () => {
                const { updateSaleShippingAction } = await import("@/app/actions/sales");
                return updateSaleShippingAction(collectionId, sale.id, shipping);
              })
            }
          />
          {sale.franking?.cost?.differs && (
            <p style={PROFIT_NOTE}>
              The stamps on the letter cost you {sale.franking.cost.base} {sale.baseCurrency}
              {uncostedStamps && ", some of them not counted"}, and the net counts that.
            </p>
          )}
          {sale.supplies.lines.length > 0 && (
            <SuppliesRow supplies={sale.supplies} baseCurrency={sale.baseCurrency} showBase={showBase} />
          )}
          <EditableAmountRow
            label="− Commission"
            value={sale.commission}
            currency={sale.currency}
            baseEquivalent={toBase(sale.commission)}
            baseCurrency={sale.baseCurrency}
            disabled={isPending}
            onSave={(next) =>
              run(async () => {
                const { updateSaleAmountAction } = await import("@/app/actions/sales");
                return updateSaleAmountAction(collectionId, sale.id, "commission", next);
              })
            }
          />

          {/* Net (always base currency). When the sale currency differs from base it belongs in the
              base column; for a single-currency sale it sits in the value column with everything else. */}
          <div style={{ gridColumn: "1 / -1", borderTop: "1px solid var(--color-border)", marginTop: "0.25rem" }} />
          <div style={{ ...ROW_LABEL, fontWeight: 600, color: "var(--color-text-primary)" }}>Net proceeds</div>
          {showBase ? (
            <>
              <div style={ORIG_CELL} />
              <div style={{ ...BASE_CELL, fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
                {sale.netProceeds} {sale.baseCurrency}
              </div>
            </>
          ) : (
            <>
              <div style={{ ...ORIG_CELL, fontSize: "0.875rem", fontWeight: 600 }}>
                <span style={{ paddingRight: VALUE_INSET }}>
                  {sale.netProceeds} {sale.baseCurrency}
                </span>
              </div>
              <div style={BASE_CELL} />
            </>
          )}

          {/* Profit and loss (#168): the net against what the sold copies cost. */}
          {sale.lines.length > 0 && (
            <ProfitRows
              profit={sale.profit}
              copiesWithoutCost={sale.copiesWithoutCost}
              supplies={sale.supplies}
              uncostedStamps={uncostedStamps}
              baseCurrency={sale.baseCurrency}
              showBase={showBase}
            />
          )}
        </div>
      </div>

      {/* The collector's own note (#2379). Drawn while there is one or one is being written; the
          header's ⋮ → Add note starts the first. */}
      <SaleNoteCard
        note={sale.note}
        editing={editingNote}
        setEditing={setEditingNote}
        isPending={isPending}
        run={run}
        save={async (note) => {
          const { updateSaleNoteAction } = await import("@/app/actions/sales");
          return updateSaleNoteAction(collectionId, sale.id, note);
        }}
      />

      {/* The parcel's packing supplies (#1898): with the postage, what my shipping is. */}
      {suppliesCard}
      {frankingCard}

      {/* The sale's own files (#2198): shipment photos, the posting receipt. Drawn once there is
          one; mounted regardless, because the header's *Add attachments* opens its file input. */}
      <SaleAttachmentsCard
        collectionId={collectionId}
        saleId={sale.id}
        attachments={attachments}
        inputRef={attachmentInput}
        isPending={isPending}
        error={error}
        run={run}
        clearError={() => setError(undefined)}
      />

      {/* Sold units, with the whole sale's sets, copies and packed copies (#2231) — read off the
          sale rather than the list below, so the toolbar's filters do not narrow them. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem" }}>
          <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
            Sold units
          </h3>
          {soldSummary && (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>· {soldSummary}</span>
          )}
          {/* Copies found missing at the packing table (#3162), in the error colour: the buyer's
              link shows them too. */}
          {sale.missingItemCount > 0 && (
            <Tooltip content="Marked missing while packing — the buyer's copy-choice link shows them, highlighted">
              <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-error)" }}>
                · {sale.missingItemCount} missing
              </span>
            </Tooltip>
          )}
          {/* And those found damaged there (#3718). */}
          {sale.damagedItemCount > 0 && (
            <Tooltip content="Marked damaged while packing — the buyer's copy-choice link shows them, highlighted">
              <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-error)" }}>
                · {sale.damagedItemCount} damaged
              </span>
            </Tooltip>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          {/* The three ways in, in the order a collector reaches for them (#2959): sets from offers that
              sold, copies sold without an offer, then what goes into the parcel for free. */}
          <Tooltip content="Sets from your offers that this buyer bought — the price starts from the offer's">
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setDialog({ kind: "addLines" });
              }}
              disabled={isPending}
              style={PRIMARY_BTN}
            >
              Add sold offers
            </button>
          </Tooltip>
          {/* Copies that were never listed (#2021): one set with its own price, no offer made. */}
          <Tooltip content="Copies sold without an offer — at a fair, to a friend, from a message — picked from stock as one set at the price you type">
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setDialog({ kind: "addCopies" });
              }}
              disabled={isPending}
              style={SECONDARY_BTN}
            >
              Add unlisted copies
            </button>
          </Tooltip>
          {/* Copies given away on top of the order (#2408), proposed cheapest first. */}
          <Tooltip content="Stamps put into the parcel for nothing, on top of the order — the cheapest are proposed within a count and a budget">
            <button
              type="button"
              onClick={() => {
                setError(undefined);
                setDialog({ kind: "freeExtras" });
              }}
              disabled={isPending}
              style={SECONDARY_BTN}
            >
              Add free extras
            </button>
          </Tooltip>
        </div>
      </div>

      {error && <div style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{error}</div>}

      <SoldUnitsView
        collectionId={collectionId}
        saleId={sale.id}
        currency={sale.currency}
        baseCurrency={sale.baseCurrency}
        lines={sale.lines}
        missingCount={sale.missingItemCount}
        damagedCount={sale.damagedItemCount}
        areas={areas}
        locations={locations}
        issueHeaderById={issueHeaderById}
        onRemove={(lineId, label) => setDialog({ kind: "removeLine", lineId, label })}
        onChooseSet={(lineId) => {
          setError(undefined);
          setDialog({ kind: "chooseSet", lineId });
        }}
        onMove={(lineIds) => {
          // Refused here with the reason, before a dialog that could only fail (#2204): a sale
          // already sent, or every set of it, is not split.
          const refusal = saleMoveSourceRefusal(sale, lineIds.length, sale.lines.length);
          setError(refusal ?? undefined);
          if (!refusal) setDialog({ kind: "moveSets", lineIds });
        }}
        onRemoveTicked={(lineIds) => {
          setError(undefined);
          setDialog({ kind: "removeSets", lineIds });
        }}
        onResetChoice={(lineIds) =>
          // Back to *Set not chosen* (#2776). No confirmation: nothing moves, and choosing again is
          // one click on the chip it brings back.
          run(async () => {
            const { resetSaleLineSetChoicesAction } = await import("@/app/actions/sales");
            return resetSaleLineSetChoicesAction(collectionId, lineIds);
          })
        }
        onRemoveCopy={(itemId, label) => {
          setError(undefined);
          setDialog({ kind: "removeCopy", itemId, label });
        }}
        onEditPrice={(lineId, price) =>
          run(async () => {
            const { updateSaleLinePriceAction } = await import("@/app/actions/sales");
            return updateSaleLinePriceAction(collectionId, lineId, price);
          })
        }
      />

      {/* Dialogs */}
      {dialog.kind === "cancel" && (
        <CancelSaleDialog
          saleNo={sale.saleNo}
          lines={sale.lines}
          closedOfferIds={sale.closedOfferIds}
          stampsStuckOn={sale.franking?.kind === "stock" ? sale.franking.stamps : 0}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onConfirm={(reason, outcomes, returnStamps) =>
            run(
              async () => {
                const { cancelSaleAction } = await import("@/app/actions/sales");
                return cancelSaleAction(collectionId, sale.id, reason, outcomes, { returnStamps });
              },
              () => {
                setDialog({ kind: "none" });
                toast({ message: `Sale s${sale.saleNo} cancelled` });
              }
            )
          }
        />
      )}

      {dialog.kind === "editHeader" && (
        <SaleFormDialog
          mode="edit"
          collectionId={collectionId}
          baseCurrency={sale.baseCurrency}
          today={todayIso()}
          initial={{
            platformId: sale.platformId,
            platformName: sale.platformName,
            buyerId: sale.buyerId,
            buyerName: sale.buyerName,
            externalRef: sale.externalRef ?? "",
            transactionUrl: sale.transactionUrl ?? "",
            soldAt: soldDate,
            currency: sale.currency,
            buyerHandling: sale.buyerPaidTotal != null ? "" : (sale.buyerHandling ?? ""),
            buyerPaidTotal: sale.buyerPaidTotal ?? "",
            buyerPaidCurrency: sale.buyerHandlingApprox ? (sale.buyerPaidCurrency ?? "") : "",
            commission: sale.commission ?? "",
            // A stored option id means a listed option; a name without one is the one-off (#468).
            shippingOptionId:
              sale.shippingOptionId ?? (sale.shippingOptionName ? CUSTOM_SHIPPING_OPTION : ""),
            shippingOptionName: sale.shippingOptionName ?? "",
            sentAsServiceId: sale.sentAsServiceId ?? "",
            shippingCost: sale.shippingCost ?? "",
            shippingCurrency: sale.shippingCurrency ?? sale.currency,
          }}
          platformLocked={sale.lines.length > 0}
          grossProceeds={sale.grossProceeds}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSubmit={(raw) =>
            run(
              async () => {
                const { updateSaleHeaderAction } = await import("@/app/actions/sales");
                return updateSaleHeaderAction(collectionId, sale.id, raw);
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}

      {dialog.kind === "addLines" && (
        <AddSaleLineDialog
          collectionId={collectionId}
          platformId={sale.platformId}
          platformName={sale.platformName}
          currency={sale.currency}
          baseCurrency={sale.baseCurrency}
          areas={areas}
          locations={locations}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSubmit={(lines) =>
            run(
              async () => {
                const { addSaleLinesAction } = await import("@/app/actions/sales");
                // The collector opened this very sale, so a sent one takes the sets too (#1950).
                return addSaleLinesAction(collectionId, sale.id, lines, { toSentSale: true });
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}

      {dialog.kind === "addCopies" && (
        <AddCopiesDialog
          collectionId={collectionId}
          currency={sale.currency}
          baseCurrency={sale.baseCurrency}
          areas={areas}
          locations={locations}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSubmit={(set) =>
            run(
              async () => {
                const { addSaleCopySetAction } = await import("@/app/actions/sales");
                // This very sale was opened, so a sent one takes the copies too — the sold sets' rule (#1950).
                return addSaleCopySetAction(collectionId, sale.id, set, { toSentSale: true });
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}

      {dialog.kind === "freeExtras" && (
        <FreeExtrasDialog
          collectionId={collectionId}
          saleId={sale.id}
          baseCurrency={sale.baseCurrency}
          areas={areas}
          locations={locations}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSubmit={(itemIds) =>
            run(
              async () => {
                const { addSaleFreeExtrasAction } = await import("@/app/actions/sales");
                // This very sale was opened, so a sent one takes them too — the sold sets' rule (#1950).
                return addSaleFreeExtrasAction(collectionId, sale.id, itemIds, { toSentSale: true });
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}

      {dialog.kind === "packing" && (
        <PackingModeDialog
          collectionId={collectionId}
          saleId={sale.id}
          saleNo={sale.saleNo}
          packingListHref={`/c/${params.collectionSlug}/sales/${sale.id}/packing-list`}
          supplies={
            <>
              {suppliesCard}
              {frankingCard}
            </>
          }
          canMarkPacked={statusIdx >= 0 && statusIdx < packedIdx}
          onMarkPacked={(left) => {
            // Asked about as from the header (#973) when copies were left behind.
            if (left > 0) {
              setDialog({ kind: "unpacked", next: "packed" });
              return;
            }
            setDialog({ kind: "none" });
            proceedWithStatus("packed");
          }}
          onEnvelope={() => setEnvelopeOpen(true)}
          onClose={() => setDialog({ kind: "none" })}
        />
      )}

      {/* After Packing mode in the page, so it stacks over it and the mode's keys stand down. */}
      {envelopeOpen && (
        <EnvelopeDialog
          collectionId={collectionId}
          collectionSlug={params.collectionSlug}
          saleId={sale.id}
          saleNo={sale.saleNo}
          platformName={sale.platformName}
          transactionUrl={sale.transactionUrl}
          supplies={packingSupplies}
          settings={envelopeSettings}
          suppliesOnSale={suppliesOnSale}
          sentAs={sale.sentAs}
          onClose={() => setEnvelopeOpen(false)}
        />
      )}

      {/* Some copies are not packed, asked for on the way to `packed` or past it (#973). Two runs
          rather than one, unlike the prompts below: marking the copies and moving the sale are two
          facts about the world, and a refused status change leaves behind copy marks that are true
          anyway — they *were* packed, which is what the collector just said. Handing the move back
          to `proceedWithStatus` is what keeps a jump to `sent` asking for the tracking number
          afterwards, instead of the packing question swallowing it. */}
      {dialog.kind === "unpacked" && (
        <UnpackedCopiesDialog
          unpackedCount={sale.unpackedItemCount}
          targetLabel={SALE_STATUS_META[dialog.next].label}
          isPending={isPending}
          error={error}
          onClose={() => {
            // *Do nothing*: the status stays put and no copy flag changes.
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onAdvanceAnyway={() => {
            const next = dialog.next;
            setDialog({ kind: "none" });
            proceedWithStatus(next);
          }}
          onMarkPacked={() => {
            const next = dialog.next;
            run(
              async () => {
                const { markSaleCopiesPackedAction } = await import("@/app/actions/sales");
                return markSaleCopiesPackedAction(collectionId, sale.id);
              },
              () => {
                setDialog({ kind: "none" });
                proceedWithStatus(next);
              }
            );
          }}
        />
      )}

      {/* Total paid, asked for on the way to `paid` (#443). Saving the amount and the transition
          are one run: a refused amount leaves the status alone, so the two never disagree. */}
      {dialog.kind === "paidTotal" && (
        <PaidTotalDialog
          grossProceeds={sale.grossProceeds}
          currency={sale.currency}
          baseCurrency={sale.baseCurrency}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSkip={() => {
            setDialog({ kind: "none" });
            setStatus("paid");
          }}
          onSubmit={(totalPaid, paidCurrency) =>
            runWithStatus(
              "paid",
              async () => {
                const { updateSaleBuyerPaidTotalAction, setSaleStatusAction } = await import(
                  "@/app/actions/sales"
                );
                const saved = await updateSaleBuyerPaidTotalAction(collectionId, sale.id, totalPaid, paidCurrency);
                if (saved.status !== "success") return saved;
                return setSaleStatusAction(collectionId, sale.id, "paid");
              },
              () => setDialog({ kind: "none" })
            )
          }
        />
      )}

      {/* The parcel, asked for on the way to `sent` (#491) and reopenable to correct. Saving and
          the transition are one run, like the paid prompt above: a refused save leaves the status
          alone, so the sale never says "sent" over a number that was never stored. */}
      {dialog.kind === "shipment" && (
        <ShipmentDialog
          mode={dialog.mode}
          goingBy={shipmentGoingBy({
            sentAsDiffers: sale.sentAsDiffers,
            sentAsServiceName: sale.sentAs?.serviceName ?? null,
            shippingOptionName: sale.shippingOptionName,
          })}
          carriers={carriers}
          carrierId={sale.carrierId}
          trackingCode={sale.trackingCode}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSkip={() => {
            setDialog({ kind: "none" });
            setStatus("sent");
          }}
          onSubmit={(carrierId, trackingCode) => {
            const saveShipment = async () => {
              const { updateSaleShipmentAction } = await import("@/app/actions/sales");
              return updateSaleShipmentAction(collectionId, sale.id, carrierId, trackingCode);
            };
            const close = () => setDialog({ kind: "none" });
            // Correcting the parcel moves no status, so it has none to show ahead of the save.
            if (dialog.mode === "edit") {
              run(saveShipment, close);
              return;
            }
            runWithStatus(
              "sent",
              async () => {
                const saved = await saveShipment();
                if (saved.status !== "success") return saved;
                const { setSaleStatusAction } = await import("@/app/actions/sales");
                return setSaleStatusAction(collectionId, sale.id, "sent");
              },
              close
            );
          }}
        />
      )}

      {dialog.kind === "merge" && (
        <MergeSalesDialog
          collectionId={collectionId}
          saleId={sale.id}
          isPending={isPending}
          error={error}
          onSubmit={(remainingSaleId, otherSaleId, choices) => {
            setError(undefined);
            startTransition(async () => {
              const { mergeSalesAction } = await import("@/app/actions/sales");
              const result = await mergeSalesAction(collectionId, remainingSaleId, otherSaleId, choices);
              if (result.status !== "success") {
                setError(result.message);
                return;
              }
              invalidateAll(collectionId);
              setDialog({ kind: "none" });
              toast({ message: "Sales merged" });
              // This sale may be the one that went: the merged sale is the one to be on.
              if (result.id === sale.id) router.refresh();
              else router.push(`/c/${params.collectionSlug}/sales/${result.id}`);
            });
          }}
          onClose={() => setDialog({ kind: "none" })}
        />
      )}
      {dialog.kind === "moveSets" && (
        <MoveSaleSetsDialog
          collectionId={collectionId}
          saleId={sale.id}
          buyerName={sale.buyerName}
          setNames={sale.lines
            .filter((line) => dialog.lineIds.includes(line.id))
            .map((line) => saleLineHeading(line.name))}
          isPending={isPending}
          error={error}
          onSubmit={(targetSaleId) => {
            setError(undefined);
            startTransition(async () => {
              const { moveSaleLinesAction } = await import("@/app/actions/sales");
              const result = await moveSaleLinesAction(collectionId, sale.id, dialog.lineIds, targetSaleId);
              if (result.status !== "success") {
                setError(result.message);
                return;
              }
              invalidateAll(collectionId);
              setDialog({ kind: "none" });
              const sets = `${result.moved} ${result.moved === 1 ? "set" : "sets"}`;
              toast({
                message: result.created
                  ? `${sets} moved to new sale ${formatEntityNo(result.targetSaleNo)}`
                  : `${sets} moved to sale ${formatEntityNo(result.targetSaleNo)}`,
                href: `/c/${params.collectionSlug}/sales/${result.targetSaleId}`,
                linkLabel: "Open sale",
              });
              router.refresh();
            });
          }}
          onClose={() => setDialog({ kind: "none" })}
        />
      )}
      {dialog.kind === "buyerMessage" && buyerMessage && (
        <BuyerMessageDialog message={buyerMessage} onClose={() => setDialog({ kind: "none" })} />
      )}

      {/* The buyer's own pick of which copy they get (#699). Mint, copy, and withdraw — the trade
          share dialog's shape, minus the figures switch a sale page has no figures for. */}
      {dialog.kind === "share" && (
        <SaleShareDialog
          collectionId={collectionId}
          saleId={sale.id}
          share={sale.share}
          defaultLanguage={sale.shareLanguageDefault}
          defaultExpiryHours={sale.shareExpiryHoursDefault}
          pendingCount={pendingSetCount}
          colnectMessage={sale.colnectMessage}
          buyerName={sale.buyerName}
          invitationTemplates={sale.buyerInvitationTemplates}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onChanged={() => {
            router.refresh();
            invalidateAll(collectionId);
          }}
        />
      )}

      {/* Which of the offer's interchangeable sets actually left (#697). The line, its price and its
          place on the sale all stand — only the copies move — so this is deliberately not a
          confirm-and-destroy dialog like the removal below it. */}
      {dialog.kind === "chooseSet" && (
        <ChooseSetDialog
          collectionId={collectionId}
          lineId={dialog.lineId}
          areas={areas}
          locations={locations}
          baseCurrency={sale.baseCurrency}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onSubmit={(offerSetId) => {
            const lineId = dialog.lineId;
            run(
              async () => {
                const { swapSaleLineSetAction } = await import("@/app/actions/sales");
                return swapSaleLineSetAction(collectionId, lineId, offerSetId);
              },
              () => setDialog({ kind: "none" })
            );
          }}
        />
      )}

      {/* The ticked sets at once (#2315) — each as the single removal below takes it, all or none. */}
      {dialog.kind === "removeSets" && (
        <RemoveSaleSetsDialog
          sets={sale.lines
            .filter((line) => dialog.lineIds.includes(line.id))
            .map((line) => ({ name: saleLineHeading(line.name), copyCount: line.copyCount }))}
          goneNames={sale.lines
            .filter((line) => dialog.goneLineIds?.includes(line.id))
            .map((line) => saleLineHeading(line.name))}
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onConfirm={() => {
            const lineIds = dialog.lineIds;
            setError(undefined);
            startTransition(async () => {
              const { removeSaleLinesAction } = await import("@/app/actions/sales");
              const result = await removeSaleLinesAction(collectionId, sale.id, lineIds);
              if (result.status !== "success") {
                setError(result.message);
                if (result.goneLineIds) setDialog({ kind: "removeSets", lineIds, goneLineIds: result.goneLineIds });
                return;
              }
              invalidateAll(collectionId);
              setDialog({ kind: "none" });
              toast({ message: `${result.removed} sold ${result.removed === 1 ? "set" : "sets"} removed` });
              router.refresh();
            });
          }}
        />
      )}
      {dialog.kind === "removeCopy" && (
        <ConfirmDialog
          title="Take copy off the sale"
          message={`Take “${dialog.label}” off this sale? It becomes available again; the rest of its line stays, and the line goes once its last copy has.`}
          actionLabel="Take off"
          pendingLabel="Taking off…"
          variant="destructive"
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onConfirm={() => {
            const itemId = dialog.itemId;
            run(
              async () => {
                const { removeSaleLineCopyAction } = await import("@/app/actions/sales");
                return removeSaleLineCopyAction(collectionId, itemId);
              },
              () => setDialog({ kind: "none" })
            );
          }}
        />
      )}
      {dialog.kind === "removeLine" && (
        <ConfirmDialog
          title="Remove sold unit"
          message={`Remove “${dialog.label}” from this sale? Its copies become available again, and if this was the last unit of its offer, the offer returns to active.`}
          actionLabel="Remove"
          pendingLabel="Removing…"
          variant="destructive"
          isPending={isPending}
          error={error}
          onClose={() => {
            if (!isPending) {
              setDialog({ kind: "none" });
              setError(undefined);
            }
          }}
          onConfirm={() => {
            const lineId = dialog.lineId;
            run(
              async () => {
                const { removeSaleLineAction } = await import("@/app/actions/sales");
                return removeSaleLineAction(collectionId, lineId);
              },
              () => setDialog({ kind: "none" })
            );
          }}
        />
      )}
    </div>
  );
}

// The Amounts breakdown is a 3-column grid (#208): label · original currency · base currency, so the
// numbers line up in their own right-aligned columns. Row components emit exactly these three cells
// (via a fragment); full-width items use `gridColumn: 1 / -1`.
const VALUE_INSET = "0.375rem";

/** Column 1: the row label. */
const ROW_LABEL: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  minHeight: "1.75rem",
  color: "var(--color-text-secondary)",
};

/** Column 2: the amount in the sale's own (transaction) currency, right-aligned. */
const ORIG_CELL: React.CSSProperties = {
  justifySelf: "end",
  display: "inline-flex",
  alignItems: "center",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  color: "var(--color-text-primary)",
  fontSize: "0.8125rem",
};

/** Column 3: the base-currency equivalent, right-aligned and muted. */
const BASE_CELL: React.CSSProperties = {
  justifySelf: "end",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  color: "var(--color-text-muted)",
  fontSize: "0.6875rem",
  paddingRight: VALUE_INSET,
};

/** The muted "≈ X BASE" text for a base-currency column cell (#208), or null when none applies. */
function baseEqText(value: string | null | undefined, currency: string): string | null {
  return value ? `≈ ${value} ${currency}` : null;
}

const PROFIT_NOTE: React.CSSProperties = {
  gridColumn: "1 / -1",
  margin: "0.125rem 0 0.25rem",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
};

/** The cost and profit rows under the net (#168), in the net's own column. A profit that cannot be
 * computed says why instead of showing a figure; one over only some of the copies says how many it
 * left out, and why. One counting a copy at its open lot's estimate (#1814) reads as an estimate —
 * `~`, italic, on both the cost and the profit — and says how many copies are estimated. One
 * counting a copy with no cost recorded (#1875) is incomplete and a ceiling — `≤` on the profit — and
 * names those copies, each leading to its own page.
 *
 * The profit is coloured by its sign whatever marks it carries (#2227): an estimated or incomplete
 * loss is still a loss, and reads as one at a glance. Only the cost, which has no sign, takes the
 * estimate's muted grey. */
function ProfitRows({
  profit,
  copiesWithoutCost,
  supplies,
  uncostedStamps,
  baseCurrency,
  showBase,
}: {
  profit: EstimatedProfitFigures;
  copiesWithoutCost: readonly SaleCopyRef[];
  /** The parcel's packing supplies (#1898): units without a cost leave *my shipping* low, so the
   * profit is incomplete and a ceiling, as with a copy without cost. */
  supplies: SaleSuppliesData;
  /** Stamps on the letter whose cost is not known (#3753), by the same rule. */
  uncostedStamps: string | null;
  baseCurrency: string;
  showBase: boolean;
}) {
  // The net sits in the base column when the sale is in another currency; its cost and profit
  // follow it there, so the three read down one column.
  function amount(content: React.ReactNode, style: React.CSSProperties = {}) {
    return showBase ? (
      <>
        <div style={ORIG_CELL} />
        <div style={{ ...BASE_CELL, fontSize: "0.8125rem", color: "var(--color-text-primary)", ...style }}>
          {content}
        </div>
      </>
    ) : (
      <>
        <div style={{ ...ORIG_CELL, ...style }}>
          <span style={{ paddingRight: VALUE_INSET }}>{content}</span>
        </div>
        <div style={BASE_CELL} />
      </>
    );
  }
  const reasons = describeLeftOut(profit.leftOut).join(", ");

  if (profit.profit == null) {
    return (
      <>
        <div style={ROW_LABEL}>Profit / loss</div>
        {amount("cannot be computed", { color: "var(--color-text-muted)" })}
        <p style={PROFIT_NOTE}>
          {profit.leftOut.noRate > 0
            ? `No exchange rate to ${baseCurrency} is known for this sale or its shipping, so none of its copies has a figure in ${baseCurrency}.`
            : `None of the ${profit.copyCount} sold ${profit.copyCount === 1 ? "copy" : "copies"} can be counted: ${reasons}.`}
        </p>
      </>
    );
  }

  const leftOut = profit.countedCount < profit.copyCount;
  const withoutCost = copiesWithoutCost.length > 0;
  const uncostedSupplies = supplies.incomplete ? describeUncostedSupplies(supplies) : null;
  const uncosted = uncostedSupplies != null || uncostedStamps != null;
  const incomplete = leftOut || withoutCost || uncosted;
  const estimateNote = describeEstimated(profit.estimatedCount);
  const mark = estimateNote ? "~" : "";
  const ceiling = withoutCost || uncosted ? "≤ " : "";
  const estimateStyle = estimateNote ? COST_ESTIMATE_STYLE : {};
  const qualifiers = [incomplete && "incomplete", estimateNote && "estimated"].filter(Boolean);
  const direction = DIRECTION_COLOR[figureDirection(profit.profit)];
  return (
    <>
      <div style={ROW_LABEL}>
        {leftOut
          ? "− Cost of the counted copies"
          : withoutCost
            ? "− Recorded cost of copies sold"
            : "− Cost of copies sold"}
      </div>
      {amount(`${mark}${profit.cost} ${baseCurrency}`, estimateStyle)}
      <div style={{ ...ROW_LABEL, fontWeight: 600, color: "var(--color-text-primary)" }}>
        {qualifiers.length > 0 ? `Profit / loss (${qualifiers.join(", ")})` : "Profit / loss"}
      </div>
      {amount(
        <>
          {ceiling}
          {mark && <span style={ESTIMATE_MARK_STYLE}>{mark}</span>}
          {signedAmount(profit.profit)} {baseCurrency}
        </>,
        {
          fontSize: "0.875rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
          ...estimateStyle,
          // A zero went neither way and keeps the neutral look: the estimate's grey, or none.
          ...(direction ? { color: direction } : {}),
        },
      )}
      {estimateNote && <p style={PROFIT_NOTE}>{estimateNote}.</p>}
      {withoutCost && (
        <p style={PROFIT_NOTE}>
          <CopiesWithoutCost copies={copiesWithoutCost} align="start" /> —{" "}
          {explainWithoutCost(copiesWithoutCost.length).toLowerCase()}.
        </p>
      )}
      {uncostedSupplies && (
        <p style={PROFIT_NOTE}>
          Packing supplies: {uncostedSupplies} — my shipping leaves their cost out, so the profit is
          overstated by it until a purchase of the supply covers them.
        </p>
      )}
      {uncostedStamps && (
        <p style={PROFIT_NOTE}>
          Postage: {uncostedStamps}. The postage leaves their cost out, so the profit is overstated by it until their
          purchase has a rate.
        </p>
      )}
      {leftOut && (
        <p style={PROFIT_NOTE}>
          Counted over {profit.countedCount} of {profit.copyCount} copies, whose proceeds are{" "}
          {profit.proceeds} {baseCurrency}. Left out: {reasons}.
        </p>
      )}
    </>
  );
}

/** The "− Packing supplies" row under the postage (#1898): what the parcel's supplies cost, in the
 * base currency — they are costed from stock there. Edited on the supplies card, not here. One
 * leaving units out says so, since *my shipping* is then low by their cost. */
function SuppliesRow({
  supplies,
  baseCurrency,
  showBase,
}: {
  supplies: SaleSuppliesData;
  baseCurrency: string;
  showBase: boolean;
}) {
  const uncosted = supplies.incomplete ? describeUncostedSupplies(supplies) : null;
  const figure = (
    <>
      {supplies.costBase} {baseCurrency}
      {uncosted && (
        <Tooltip content={`Incomplete: ${uncosted}`} align="end">
          <span style={{ marginLeft: "0.375rem", color: "var(--color-warning)" }}>+ ?</span>
        </Tooltip>
      )}
    </>
  );
  return (
    <>
      <div style={ROW_LABEL}>− Packing supplies</div>
      {showBase ? (
        <>
          <div style={ORIG_CELL} />
          <div style={BASE_CELL}>{figure}</div>
        </>
      ) : (
        <>
          <div style={ORIG_CELL}>
            <span style={{ paddingRight: VALUE_INSET }}>{figure}</span>
          </div>
          <div style={BASE_CELL} />
        </>
      )}
    </>
  );
}

/** `+` printed on a surplus, a typographic `−` on a loss. */
function signedAmount(amount: string): string {
  const n = Number(amount);
  return n < 0 ? `−${Math.abs(n).toFixed(2)}` : `+${n.toFixed(2)}`;
}

function EditableAmountRow({
  label,
  value,
  currency,
  baseEquivalent,
  baseCurrency,
  disabled,
  onSave,
}: {
  label: string;
  value: string | null;
  currency: string;
  baseEquivalent?: string | null;
  baseCurrency?: string;
  disabled: boolean;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [draft, setDraft] = useState("");
  const cancelRef = useRef(false);

  function open() {
    if (disabled) return;
    setDraft(value ?? "");
    cancelRef.current = false;
    setEditing(true);
  }

  function commit() {
    if (cancelRef.current) {
      cancelRef.current = false;
      setEditing(false);
      return;
    }
    setEditing(false);
    // Skip a no-op write (server stores 2-dp, so compare against the shown value).
    if (draft.trim() === (value ?? "")) return;
    onSave(draft);
  }

  return (
    <>
      <div style={ROW_LABEL}>{label}</div>
      <div style={ORIG_CELL}>
        {editing ? (
          <NumericInput
            kind="amount"
            placeholder="0.00"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                cancelRef.current = true;
                e.currentTarget.blur();
              }
            }}
            style={{ ...INPUT_STYLE, width: "8rem", textAlign: "right", padding: "0.125rem 0.375rem" }}
          />
        ) : (
          <Tooltip content="Click to edit">
            <button
              type="button"
              onClick={open}
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              disabled={disabled}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                border: "none",
                background: hovered && !disabled ? "var(--color-bg-muted)" : "transparent",
                cursor: disabled ? "default" : "pointer",
                padding: `0.125rem ${VALUE_INSET}`,
                borderRadius: "0.25rem",
                fontVariantNumeric: "tabular-nums",
                fontSize: "0.8125rem",
                color: value ? "var(--color-text-primary)" : "var(--color-text-muted)",
              }}
            >
              <span aria-hidden style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", opacity: hovered ? 1 : 0.55 }}>
                <Icon name="edit" size="sm" />
              </span>
              <span>{value ? `${value} ${currency}` : "Set"}</span>
            </button>
          </Tooltip>
        )}
      </div>
      <div style={BASE_CELL}>{baseEqText(baseEquivalent, baseCurrency ?? "")}</div>
    </>
  );
}

/** The "Total paid by buyer" row (#205): the amount and the currency it was paid in (#2888) — an
 * offer priced in EUR is often paid by a transfer in PLN. Edited like the shipping row: amount and
 * currency together, committed with ✓ (Enter) or dropped with ✕ (Escape). The base column shows the
 * payment in the base currency: exact, without "≈", when it was paid in the base. */
function EditablePaidTotalRow({
  amount,
  currency,
  saleCurrency,
  baseCurrency,
  baseEquivalent,
  baseColumnInUse,
  rateMissing,
  disabled,
  onSave,
}: {
  amount: string | null;
  /** The currency the total is in — the sale's own unless it was paid in another. */
  currency: string;
  saleCurrency: string;
  baseCurrency: string;
  baseEquivalent: string | null;
  /** Whether the surrounding grid's base column carries anything at all. */
  baseColumnInUse: boolean;
  rateMissing: boolean;
  disabled: boolean;
  onSave: (amount: string, currency: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [draftAmount, setDraftAmount] = useState("");
  const [draftCcy, setDraftCcy] = useState(currency);
  const currencies = currencyChoices(saleCurrency, baseCurrency, currency);

  function open() {
    if (disabled) return;
    setDraftAmount(amount ?? "");
    setDraftCcy(currency);
    setEditing(true);
  }
  function commit() {
    setEditing(false);
    if (draftAmount.trim() === (amount ?? "") && draftCcy === currency) return;
    onSave(draftAmount, draftCcy);
  }

  return (
    <>
      <div style={ROW_LABEL}>Total paid by buyer</div>
      <div style={ORIG_CELL}>
        {editing ? (
          <span style={{ display: "inline-flex", gap: "0.375rem", alignItems: "center" }}>
            <NumericInput
              kind="amount"
              placeholder="0.00"
              autoFocus
              aria-label="Total paid by buyer"
              value={draftAmount}
              onChange={(e) => setDraftAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commit();
                } else if (e.key === "Escape") {
                  setEditing(false);
                }
              }}
              style={{ ...INPUT_STYLE, width: "7rem", textAlign: "right", padding: "0.125rem 0.375rem" }}
            />
            <select
              aria-label="Currency paid in"
              value={draftCcy}
              onChange={(e) => setDraftCcy(e.target.value)}
              style={{ ...INPUT_STYLE, width: "5.5rem", padding: "0.125rem 0.375rem", cursor: "pointer" }}
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Tooltip content="Save">
              <button type="button" onClick={commit} aria-label="Save total paid" style={SHIP_ICON_BTN}>
                <Icon name="check" size="sm" />
              </button>
            </Tooltip>
            <Tooltip content="Cancel">
              <button type="button" onClick={() => setEditing(false)} aria-label="Cancel" style={SHIP_ICON_BTN}>
                <Icon name="close" size="sm" />
              </button>
            </Tooltip>
          </span>
        ) : (
          <Tooltip content="Click to edit">
            <button
              type="button"
              onClick={open}
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              disabled={disabled}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                border: "none",
                background: hovered && !disabled ? "var(--color-bg-muted)" : "transparent",
                cursor: disabled ? "default" : "pointer",
                padding: `0.125rem ${VALUE_INSET}`,
                borderRadius: "0.25rem",
                fontVariantNumeric: "tabular-nums",
                fontSize: "0.8125rem",
                color: amount ? "var(--color-text-primary)" : "var(--color-text-muted)",
              }}
            >
              <span aria-hidden style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", opacity: hovered ? 1 : 0.55 }}>
                <Icon name="edit" size="sm" />
              </span>
              <span>{amount ? `${amount} ${currency}` : "Set"}</span>
            </button>
          </Tooltip>
        )}
      </div>
      <div style={rateMissing ? { ...BASE_CELL, color: "var(--color-error)" } : BASE_CELL}>
        {rateMissing ? (
          <Tooltip
            content={`No exchange rate from ${currency} to ${baseCurrency} is known yet, so no handling is derived and the sale has no base figure.`}
          >
            <span>no rate</span>
          </Tooltip>
        ) : !baseEquivalent ? null : currency !== baseCurrency ? (
          baseEqText(baseEquivalent, baseCurrency)
        ) : baseColumnInUse ? (
          // Paid in base already, so this is exact, not a conversion — no "≈".
          `${baseEquivalent} ${baseCurrency}`
        ) : null}
      </div>
    </>
  );
}

const SHIP_ICON_BTN: React.CSSProperties = {
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  borderRadius: "0.25rem",
  cursor: "pointer",
  fontSize: "0.75rem",
  lineHeight: 1,
  padding: "0.25rem 0.375rem",
  color: "var(--color-text-secondary)",
};

/** The "− My shipping" row (#206/#468): the **shipping option** the parcel went by, its cost, and
 * the currency that cost was paid in — shipping can be paid in a currency other than the sale's.
 * Read-only it shows the option name beside the amount and — when the currency differs from base —
 * the base-currency equivalent (or a "no rate" flag when unconvertible). Editing commits all of it
 * together via explicit ✓/✕ (a `select` can't share the blur-to-commit trick the single-value rows
 * use).
 *
 * Picking one of the platform's options re-fills the cost with what its carrier service normally
 * costs (#1909), exactly as the header form does — the figure is a default, not a reading. */
function EditableShippingRow({
  collectionId,
  label,
  platformId,
  optionId,
  optionName,
  carriers,
  sentAsServiceId,
  sentAsLabel,
  amount,
  currency,
  saleCurrency,
  baseCurrency,
  baseEquivalent,
  baseColumnInUse,
  rateMissing,
  disabled,
  onSave,
}: {
  collectionId: string;
  label: string;
  platformId: string;
  optionId: string | null;
  optionName: string | null;
  /** The rate list *Sent as* picks from (#1923). */
  carriers: CarrierData[];
  /** The sale's own *Sent as*, or null for *as the option*. */
  sentAsServiceId: string | null;
  /** *Sent as* to show beside the option — only when it is not the option's own service. */
  sentAsLabel: string | null;
  amount: string | null;
  currency: string;
  saleCurrency: string;
  baseCurrency: string;
  baseEquivalent: string | null;
  /** Whether the surrounding grid's base column carries anything at all — see the render below. */
  baseColumnInUse: boolean;
  rateMissing: boolean;
  disabled: boolean;
  onSave: (shipping: SaleShippingRaw) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [draftAmount, setDraftAmount] = useState("");
  const [draftCcy, setDraftCcy] = useState(saleCurrency);
  const [draftOption, setDraftOption] = useState("");
  const [draftOptionName, setDraftOptionName] = useState("");
  const [draftSentAs, setDraftSentAs] = useState("");
  const [options, setOptions] = useState<ShippingOptionData[]>([]);

  /** The stored option as the select's value: a listed option's id, the custom token when only a
   * name was kept, or "" for a sale that says nothing about how it went. */
  const storedOptionValue = optionId ?? (optionName ? CUSTOM_SHIPPING_OPTION : "");

  // The options are loaded when the row is opened, not with the screen: most visits to a sale
  // never touch shipping, and the list is only ever needed inside this editor.
  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    getShippingOptionsAction(collectionId, platformId)
      .then((rows) => {
        if (!cancelled) setOptions(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editing, collectionId, platformId]);

  function open() {
    if (disabled) return;
    setDraftAmount(amount ?? "");
    setDraftCcy(currency || saleCurrency);
    setDraftOption(storedOptionValue);
    setDraftOptionName(optionName ?? "");
    setDraftSentAs(sentAsServiceId ?? "");
    setEditing(true);
  }
  const optionService = options.find((o) => o.id === draftOption)?.service ?? null;
  function pickOption(next: string) {
    setDraftOption(next);
    const option = options.find((o) => o.id === next);
    // A parcel sent as another service (#1923) keeps that service's postage.
    if (!option || draftSentAs) return;
    // An option linked to no carrier service leaves the postage to be entered.
    setDraftAmount(option.service?.cost ?? "");
    if (option.service) setDraftCcy(option.service.currency);
  }
  /** *Sent as* (#1923) fills the postage from the service picked — back to blank, the option's. */
  function pickSentAs(next: string) {
    setDraftSentAs(next);
    const service = next ? findCarrierService(carriers, next) : optionService;
    if (!service) return;
    setDraftAmount(service.cost);
    setDraftCcy(service.currency);
  }
  function commit() {
    setEditing(false);
    // Skip a no-op write (compare against everything the row is showing).
    if (
      draftAmount.trim() === (amount ?? "") &&
      draftCcy === (currency || saleCurrency) &&
      draftOption === storedOptionValue &&
      draftOptionName.trim() === (optionName ?? "") &&
      draftSentAs === (sentAsServiceId ?? "")
    ) {
      return;
    }
    onSave({
      optionId: draftOption,
      optionName: draftOptionName,
      cost: draftAmount,
      currency: draftCcy,
      sentAsServiceId: draftSentAs,
    });
  }

  return (
    <>
      <div style={ROW_LABEL}>{label}</div>
      <div style={ORIG_CELL}>
        {editing ? (
          <span style={{ display: "inline-flex", gap: "0.375rem", alignItems: "center", flexWrap: "wrap" }}>
            {/* The option leads: picking one answers the two fields after it. */}
            <select
              aria-label="Shipping option"
              value={draftOption}
              onChange={(e) => pickOption(e.target.value)}
              style={{ ...INPUT_STYLE, width: "11rem", padding: "0.125rem 0.375rem", cursor: "pointer" }}
            >
              <option value="">— no option —</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} — {o.price} {o.currency}
                </option>
              ))}
              <option value={CUSTOM_SHIPPING_OPTION}>Custom…</option>
            </select>
            {draftOption === CUSTOM_SHIPPING_OPTION && (
              <TextInput
                aria-label="Custom option name"
                placeholder="Option name"
                value={draftOptionName}
                onChange={(e) => setDraftOptionName(e.target.value)}
                style={{ ...INPUT_STYLE, width: "9rem", padding: "0.125rem 0.375rem" }}
              />
            )}
            <SentAsSelect
              carriers={carriers}
              value={draftSentAs}
              optionService={
                optionService && { id: optionService.id, name: optionService.name, carrierName: optionService.carrierName }
              }
              style={{ ...INPUT_STYLE, width: "13rem", padding: "0.125rem 0.375rem" }}
              onChange={pickSentAs}
            />
            <NumericInput
              kind="amount"
              placeholder="0.00"
              autoFocus
              value={draftAmount}
              onChange={(e) => setDraftAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commit();
                } else if (e.key === "Escape") {
                  setEditing(false);
                }
              }}
              style={{ ...INPUT_STYLE, width: "6rem", textAlign: "right", padding: "0.125rem 0.375rem" }}
            />
            <select
              aria-label="Shipping currency"
              value={draftCcy}
              onChange={(e) => setDraftCcy(e.target.value)}
              style={{ ...INPUT_STYLE, width: "5.5rem", padding: "0.125rem 0.375rem", cursor: "pointer" }}
            >
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Tooltip content="Save">
              <button type="button" onClick={commit} aria-label="Save shipping" style={SHIP_ICON_BTN}>
                <Icon name="check" size="sm" />
              </button>
            </Tooltip>
            <Tooltip content="Cancel">
              <button type="button" onClick={() => setEditing(false)} aria-label="Cancel" style={SHIP_ICON_BTN}>
                <Icon name="close" size="sm" />
              </button>
            </Tooltip>
          </span>
        ) : (
          <Tooltip content="Click to edit">
            <button
              type="button"
              onClick={open}
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              disabled={disabled}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                border: "none",
                background: hovered && !disabled ? "var(--color-bg-muted)" : "transparent",
                cursor: disabled ? "default" : "pointer",
                padding: `0.125rem ${VALUE_INSET}`,
                borderRadius: "0.25rem",
                fontVariantNumeric: "tabular-nums",
                fontSize: "0.8125rem",
                color: amount ? "var(--color-text-primary)" : "var(--color-text-muted)",
              }}
            >
              <span aria-hidden style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", opacity: hovered ? 1 : 0.55 }}>
                <Icon name="edit" size="sm" />
              </span>
              {/* The option is the fact the row leads with once there is one — the cost answers
                  "how much", the option answers "how it went", and a sale often has the second
                  before the postage receipt turns up. */}
              {optionName && (
                <span style={{ color: "var(--color-text-secondary)" }}>{optionName}</span>
              )}
              {/* How it actually went (#1923), named only when not as the buyer chose. */}
              {sentAsLabel && (
                <span style={{ color: "var(--color-text-muted)" }}>sent as {sentAsLabel}</span>
              )}
              <span>{amount ? `${amount} ${currency}` : optionName || sentAsLabel ? "" : "Set"}</span>
            </button>
          </Tooltip>
        )}
      </div>
      <div style={rateMissing ? { ...BASE_CELL, color: "var(--color-error)" } : BASE_CELL}>
        {rateMissing ? (
          <Tooltip
            content={`No exchange rate from ${currency} to ${baseCurrency} is known yet, so this cost is not in the base net.`}
          >
            <span>no rate</span>
          </Tooltip>
        ) : !baseEquivalent ? null : currency !== baseCurrency ? (
          baseEqText(baseEquivalent, baseCurrency)
        ) : baseColumnInUse ? (
          // Paid in base already, so this is exact, not a conversion — no "≈". It is repeated here
          // only to keep the base column complete when the other rows are converting into it.
          `${baseEquivalent} ${baseCurrency}`
        ) : null}
      </div>
    </>
  );
}
