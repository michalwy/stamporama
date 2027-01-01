"use client";

import { forwardRef, useState, useTransition } from "react";
import Link from "next/link";
import type { PrepareOffer } from "@/lib/offers/prepare";
import { isAuctionListing, pricingReadyFor } from "@/lib/offer-rules";
import { prepareReadinessChips, type PrepareChipTone } from "@/lib/prepare-readiness-chips";
import { Icon } from "@/app/icons";
import { formatEntityNo } from "@/lib/quick-jump";
import { statedPrice, typedAmount } from "@/lib/facebook-post-price-totals";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { InlineText } from "@/app/c/[collectionSlug]/shared/inline-text";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { OfferPriceStrip } from "../[offerId]/offer-price-table";
import { NotMarkedReadyChip, ReadyWhenPhotosDoneChip } from "../offer-badges";
import type { MarketReadStatus } from "@/lib/colnect-market-queue";
import type { LinkWalkRow } from "@/lib/link-all-walk";
import { ColnectPriceCells } from "./prepare-colnect-market";
import type { ColnectVerdictHandler } from "../colnect-listing-warnings";
import { MergeOffersButton, SHARED_CHIP } from "../colnect-merge-dialog";

// The parts of a Prepare row (#1894, #1941, #1942) that a Facebook post's screen draws on each of its
// lots too (#2031): the title edited in place, what still stops the offer from being marked ready, and
// the price — the compact table with the offer's own figure typed in its last column. One component
// each, so the two screens cannot come to price or ready an offer differently.

/** The title on one line, cut short with an ellipsis. */
const TITLE_LINE: React.CSSProperties = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/** The row's price field: small, as an editor inside a list row is (`control-style.ts`). */
const PRICE_INPUT: React.CSSProperties = {
  width: "5.5rem",
  padding: "0.1875rem 0.375rem",
  borderRadius: "0.3125rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  font: "inherit",
  fontSize: "0.875rem",
  fontWeight: 600,
  textAlign: "right",
};

/**
 * The offer's title, edited in place as on the offer's own screen: editing starts from what is shown,
 * the derived label included (#363), an untouched field saves nothing, and blank clears it back to the
 * derived label (#209). `onChanged` follows a save — the title is part of the ready gate (#636).
 * Given `href`, the title is a link there and a pencil beside it edits it (#2324).
 */
export function PrepareTitleField({
  collectionId,
  offer,
  onChanged,
  inputWidth = "28rem",
  href,
}: {
  collectionId: string;
  offer: PrepareOffer;
  onChanged: () => void;
  inputWidth?: string;
  /** Where the title leads — a lot's row links it to its offer. */
  href?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(value: string) {
    setError(null);
    startTransition(async () => {
      const { patchOfferAction } = await import("@/app/actions/offers");
      const result = await patchOfferAction(collectionId, offer.id, "name", value);
      if (result.status === "error") setError(result.message);
      else onChanged();
    });
  }

  return (
    <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "0.125rem" }}>
      <div
        style={{
          minWidth: 0,
          overflow: "hidden",
          fontSize: "0.875rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        <InlineText
          value={offer.name ?? offer.label}
          placeholder="Listing title"
          display={
            href ? (
              <Link href={href} style={{ ...TITLE_LINE, minWidth: 0, color: "var(--color-accent)" }}>
                {offer.name ?? offer.label}
              </Link>
            ) : (
              <span style={TITLE_LINE}>{offer.name ?? offer.label}</span>
            )
          }
          editable
          editControl={!!href}
          editAriaLabel="Edit the title"
          isPending={isPending}
          inputType="text"
          inputStyle={{ width: inputWidth, maxWidth: "100%" }}
          onSave={save}
        />
      </div>
      {error && <span style={{ fontSize: "0.75rem", color: "var(--color-error)" }}>{error}</span>}
    </div>
  );
}

/** A status chip on a row (#2810): the offer list's chip shape, tinted by tone. */
const CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  fontSize: "0.75rem",
  fontWeight: 600,
  padding: "0.0625rem 0.5rem",
  borderRadius: "999px",
  border: "1px solid transparent",
  whiteSpace: "nowrap",
  lineHeight: 1.4,
};

const TONE: Record<PrepareChipTone, React.CSSProperties> = {
  warning: {
    color: "var(--color-warning)",
    background: "var(--color-warning-soft)",
    borderColor: "var(--color-warning-border, var(--color-border))",
  },
  success: {
    color: "var(--color-success)",
    background: "var(--color-success-soft)",
    borderColor: "var(--color-success-border, var(--color-border))",
  },
  muted: {
    color: "var(--color-text-muted)",
    background: "var(--color-bg-page)",
    borderColor: "var(--color-border)",
    fontWeight: 500,
  },
};

/** **⚡ Link all** beside the unlinked chip: an outlined action, not a status. */
const CHIP_ACTION: React.CSSProperties = {
  ...CHIP,
  color: "var(--color-accent)",
  background: "none",
  borderColor: "var(--color-accent)",
  cursor: "pointer",
  font: "inherit",
  fontSize: "0.75rem",
  fontWeight: 600,
};

/** The button's hover, by what it says: the walk gives it other words on a row it holds (#3780). */
const LINK_ALL_HINT: Record<"Link all" | NonNullable<LinkWalkRow["press"]>, string> = {
  "Link all": "Link these stamps one after another with the Assistant, as Link all on the offer's page does",
  "Link now": "Link this offer next. A search you left open is skipped",
  "Start over": "Open this offer's searches again, from its first unlinked stamp",
  "Try again": "Try to link these stamps again",
};

/**
 * What still stands between the offer and Ready, as **chips** (#2810): a short label each, the full
 * sentence in its hover, so a row is read at a glance — the reasons are fixed in different places, so
 * they stay one each, and a bulk *Mark ready*'s refusals are seen before it is run (#1894). The photo
 * half is a grey note rather than a reason: *Mark ready* generates the photos itself and waits for
 * them (#1893). Unchecked covers are a chip that opens the walk (#1942); unlinked stamps are counted,
 * with **⚡ Link all** beside them where the screen offers it (`onLinkAll`). The pure half is
 * `prepare-readiness-chips.ts`.
 */
export function PrepareReadiness({
  offer,
  onCheckCovers,
  onLinkAll,
  linkWalk,
  collectionId,
}: {
  offer: PrepareOffer;
  onCheckCovers: () => void;
  /** Link the unlinked stamps one after another, as the offer page's Link all does. */
  onLinkAll?: () => void;
  /** Where the Listing screen's walk has this offer (#3780): what stands in the button's place while
   *  a press would do nothing, or the button's other words. */
  linkWalk?: Pick<LinkWalkRow, "busy" | "press">;
  /** For *Merge…* beside *Same Colnect ID · N offers* (#3073); without it the chip stands alone. */
  collectionId?: string;
}) {
  const chips = prepareReadinessChips({
    priced: pricingReadyFor(offer.listingType, "ready", offer.price, offer.startingPrice),
    auction: isAuctionListing(offer.listingType),
    readyBlockers: offer.readyBlockers,
    readyAfterPhotos: offer.readyAfterPhotos,
    ready: offer.state === "ready",
  });

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem 0.375rem", fontSize: "0.75rem" }}>
      {offer.readyAfterPhotos && <ReadyWhenPhotosDoneChip />}
      {!offer.readyAfterPhotos && offer.readyAfterPhotosRefusal && (
        <NotMarkedReadyChip reason={offer.readyAfterPhotosRefusal} />
      )}
      {chips.map((chip) => (
        <span key={chip.key} style={{ display: "inline-flex", gap: "0.375rem", alignItems: "center" }}>
          <Tooltip content={chip.hint}>
            {chip.kind === "covers" ? (
              <button type="button" onClick={onCheckCovers} style={{ ...CHIP, ...TONE[chip.tone], cursor: "pointer", font: "inherit", fontSize: "0.75rem", fontWeight: 600 }}>
                {chip.label}
              </button>
            ) : (
              <span style={chip.kind === "shared" ? SHARED_CHIP : { ...CHIP, ...TONE[chip.tone] }}>
                {chip.kind === "ready" && <Icon name="check" size="xs" />}
                {chip.label}
              </span>
            )}
          </Tooltip>
          {chip.kind === "shared" && collectionId && (
            <MergeOffersButton collectionId={collectionId} offerId={offer.id} />
          )}
          {chip.kind === "unlinked" && onLinkAll && linkWalk?.busy && (
            <span style={{ ...CHIP, ...TONE.muted }}>
              <Icon name="assistant" size="xs" /> {linkWalk.busy}
            </span>
          )}
          {chip.kind === "unlinked" && onLinkAll && !linkWalk?.busy && (
            <Tooltip content={LINK_ALL_HINT[linkWalk?.press ?? "Link all"]}>
              <button type="button" onClick={onLinkAll} style={CHIP_ACTION}>
                <Icon name="assistant" size="xs" /> {linkWalk?.press ?? "Link all"}
              </button>
            </Tooltip>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * The offer's price: the compact price table, the offer's own figure typed in its last column.
 *
 * A standing field rather than `InlineText`'s click-to-edit, because pricing a batch is typing one
 * figure after another down the list: **Enter** or **Tab** leaves the field, which saves it, and puts
 * the caret in the next row's, **Shift+Tab** in the previous row's (`onStep`, #2489). Tab from the
 * list's last price, or Shift+Tab from its first, goes on to the page's next control as anywhere else.
 * A figure is saved when the field is left, by any of these or a click elsewhere, and only when it
 * changed; a figure clicked in the table becomes the price.
 */
export const PreparePriceField = forwardRef<
  HTMLInputElement,
  {
    collectionId: string;
    offer: PrepareOffer;
    /** Enter or Tab (1), Shift+Tab (-1) in the price field: put the caret in that row's price field.
     *  False when the list has none that way, so the key does what it does anywhere else. */
    onStep: (step: 1 | -1) => boolean;
    /** A price was saved — the row's new stated figure, or null once cleared. */
    onSaved: (field: "price" | "startingPrice", value: string | null) => void;
    /** The field's text as it is typed, or put back by **Esc** — for a post's totals (#2218), which
     *  count a price before it is saved. */
    onDraft?: (text: string) => void;
    /** Makes a Catalogue drawn `—` the link to the window its missing values are typed in (#2220). */
    onFillCatalogue?: () => void;
    /** The Colnect column of the price strip (#2808, #2859), on an offer on Colnect, where the screen
     *  reads markets. */
    market?: {
      status: MarketReadStatus;
      assistantPresent: string | null;
      onRead: () => void;
      /** The collector's word on one Colnect listing (#3085); an error message, or null once kept. */
      onVerdict?: ColnectVerdictHandler;
    };
  }
>(function PreparePriceField({ collectionId, offer, onStep, onSaved, onDraft, onFillCatalogue, market }, ref) {
  const auction = isAuctionListing(offer.listingType);
  const field = auction ? "startingPrice" : "price";
  const saved = statedPrice(offer);
  // The field's text, following the saved figure until it is typed in (adjusted during render).
  const [draft, setDraftText] = useState(saved);
  function setDraft(text: string) {
    setDraftText(text);
    onDraft?.(text);
  }
  const [syncedFrom, setSyncedFrom] = useState(saved);
  if (syncedFrom !== saved) {
    setSyncedFrom(saved);
    setDraftText(saved);
  }
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(raw: string) {
    const value = raw.trim();
    if (value === saved) return;
    setError(null);
    startTransition(async () => {
      const { patchOfferAction } = await import("@/app/actions/offers");
      const result = await patchOfferAction(collectionId, offer.id, field, value);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      onSaved(field, value === "" ? null : Number(value).toFixed(2));
    });
  }

  // The figure the margin under the field is worked out from: what is being typed, once it is one.
  const ownAmount = typedAmount(draft);

  /** A figure clicked — in the price table or the market line — becomes the price. */
  function apply(amount: string) {
    setDraft(amount);
    save(amount);
  }

  return (
    <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.125rem" }}>
      <OfferPriceStrip
        offer={{ ...offer, priceBase: null }}
        ownAmount={ownAmount}
        target={auction ? "starting price" : "price"}
        ownLabel={auction ? "Starting price" : "Your price"}
        disabled={isPending}
        onApply={apply}
        onFillCatalogue={onFillCatalogue}
        colnect={
          market && offer.colnectMarket ? (
            <ColnectPriceCells
              market={offer.colnectMarket}
              marketUrl={offer.colnectMarketUrl}
              status={market.status}
              assistantPresent={market.assistantPresent}
              disabled={isPending}
              onRead={market.onRead}
              onApply={apply}
              onVerdict={market.onVerdict ?? null}
            />
          ) : undefined
        }
        priceEditor={
          <NumericInput
            ref={ref}
            kind="amount"
            value={draft}
            placeholder="—"
            aria-label={`${auction ? "Starting price" : "Price"} of offer ${formatEntityNo(offer.offerNo)}`}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => save(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                // The last price: leaving the field is what saves it.
                if (!onStep(1)) e.currentTarget.blur();
              } else if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
                // Moving to the next price blurs this one, which saves it — as Enter does (#2489).
                if (onStep(e.shiftKey ? -1 : 1)) e.preventDefault();
              } else if (e.key === "Escape") {
                setDraft(saved);
                setError(null);
              }
            }}
            style={{
              ...PRICE_INPUT,
              border: `1px solid ${error ? "var(--color-error)" : "var(--color-border-strong)"}`,
            }}
          />
        }
      />
      {error && <span style={{ fontSize: "0.75rem", color: "var(--color-error)" }}>{error}</span>}
    </div>
  );
});
