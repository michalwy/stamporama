"use client";

import type { ColnectVerdictHandler } from "../colnect-listing-warnings";
import { forwardRef, useState, useTransition } from "react";
import type { CollectionAreaData } from "@/lib/areas";
import type { PrepareOffer } from "@/lib/offers/prepare";
import { isAuctionListing } from "@/lib/offer-rules";
import { formatEntityNo } from "@/lib/quick-jump";
import { SELECT_STRIP } from "@/app/c/[collectionSlug]/inventory/inventory-copy-list";
import {
  PhotoLightbox,
  THUMB_OBJECT_FIT,
  ThumbPreview,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import { ROW_OPEN_STYLE, RowTitleLink, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import { ConditionChip } from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { ColnectParentItemChip } from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { TranslationGapLinks } from "@/app/c/[collectionSlug]/shared/title-preview";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { languageLabel } from "@/lib/languages";
import { OfferCoverWalk } from "../[offerId]/offer-cover-walk";
import { PrepareCopiesWindow, PrepareItemsWindow } from "./prepare-offer-windows";
import { PreparePriceField, PrepareReadiness, PrepareTitleField } from "./prepare-offer-parts";
import type { MarketReadStatus } from "@/lib/colnect-market-queue";
import type { LinkWalkRow } from "@/lib/link-all-walk";

/** How many pictures a row draws before it says how many more there are — three since #3099, the
 *  fourth's width going to the title and the row's lines, which wrapped. */
const STRIP_PICTURES = 3;
const THUMB = "3.25rem";

/** A link-styled control on the row's meta line — the copies toggle. */
const ROW_LINK: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.125rem",
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
};

/** The offer's state on the meta line, on the Listing screen's Both tab (#2811). */
const STATE_BADGE: React.CSSProperties = {
  fontSize: "0.625rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  padding: "0.0625rem 0.375rem",
  borderRadius: "0.25rem",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-secondary)",
};
const STATE_READY: React.CSSProperties = {
  borderColor: "var(--color-success)",
  color: "var(--color-success)",
};

/**
 * One offer on the Listing screen (#1894, #2811): its pictures, what it is, what still stands
 * between it and Ready, and its price — the compact price table with the offer's own price typed in
 * its last column.
 *
 * Since #1941 the row also carries what used to send the collector into the offer: the **title**,
 * edited in place as on the offer's own screen (and, while it follows its template, the translations
 * it is missing, each enterable from the row as #1733's links are elsewhere); the **conditions** of
 * its copies, with counts; and the **copies themselves** as full copy rows — since #2810 in a window,
 * beside the offer's **Items** card in another, the owner having found a row unfolding under itself
 * hard to read.
 *
 * Photos still to be checked for symbols are not just named but cleared from the row (#1942): *Check
 * covers (N)* opens the offer's own cover walk in place, and the row is read again when it closes.
 *
 * The price is a standing field rather than `InlineText`'s click-to-edit. The title, the reasons and
 * the price are `prepare-offer-parts.tsx`, which a Facebook post's screen draws on its lots too (#2031).
 */
export const PrepareOfferRow = forwardRef<
  HTMLInputElement,
  {
    collectionId: string;
    collectionSlug: string;
    /** The collection's areas, for the opened copies' catalogue numbers (#1941). */
    areas: CollectionAreaData[];
    offer: PrepareOffer;
    selected: boolean;
    onToggle: (offer: PrepareOffer) => void;
    /** Enter or Tab (1), Shift+Tab (-1) in the price field: move to that row's — false at the list's edge. */
    onStep: (step: 1 | -1) => boolean;
    /** A price was saved — the row's new stated figure, or null once cleared. */
    onSaved: (field: "price" | "startingPrice", value: string | null) => void;
    /** Something other than the price changed — the title, a translation behind it, or the covers —
     *  so the row is read again: each is part of the ready gate (#636, #1665). */
    onChanged: () => void;
    /** The row's Colnect market read (#2808): where it stands, and the press that asks for it. */
    market: {
      status: MarketReadStatus;
      assistantPresent: string | null;
      onRead: () => void;
      /** The collector's word on one Colnect listing (#3085). */
      onVerdict?: ColnectVerdictHandler;
    };
    /** Whether the meta line names the offer's state — on the Listing screen's Both tab (#2811). */
    showState?: boolean;
    /** The row's own actions, in a column after the price (#2811): Kit…, Publish…, ⋮ on a Ready row
     *  (List on and Mark ready are the bar's since #3077). */
    actions?: React.ReactNode;
    /** The actions column's width, the same on every row so the price strips line up. */
    actionsWidth?: string;
    /** Drawn under the row, outside its click target — the Assistant's report on this offer. */
    below?: React.ReactNode;
    /** Drawn in place of the ready gate's reasons — the Price review tab's line on a live offer
     *  (#3046), where what stood between it and Ready no longer applies. */
    status?: React.ReactNode;
    /** What the row's ⚡ Link all does in place of opening the Items window to walk (#2820): the
     *  Listing screen walks the stamps itself, so the collector can carry on down the list. */
    onLinkAll?: () => void;
    /** What that walk says of this row (#3780): the button's words, or what stands in its place. */
    linkWalk?: Pick<LinkWalkRow, "busy" | "press">;
    /** Opens *Fill catalogue values* for this offer's copies from its Catalogue `—` (#2840). */
    onFillCatalogue?: () => void;
    /** Opens the **Items** window from the list rather than from the row (#3058): a write in the
     *  window can take the row out of the list (a filter, a tab, a Join), and a window owned by the
     *  row closed with it — mid-edit, with nothing said. */
    onOpenItems?: () => void;
  }
>(function PrepareOfferRow(
  { collectionId, collectionSlug, areas, offer, selected, onToggle, onStep, onSaved, onChanged, market, showState, actions, actionsWidth = "11rem", below, status, onLinkAll, linkWalk, onFillCatalogue, onOpenItems },
  ref
) {
  const auction = isAuctionListing(offer.listingType);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [copiesOpen, setCopiesOpen] = useState(false);
  // The Items window (#2810), and whether it opened to walk the unlinked stamps at once.
  const [itemsOpen, setItemsOpen] = useState<null | { linkAll: boolean }>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [, startTitle] = useTransition();
  const [checkingCovers, setCheckingCovers] = useState(false);

  // A translation entered from the row (#1733): the title still follows its template — that is the
  // only time a gap is reported — so it is regenerated over the new name, which is what a
  // composition change would have done with it.
  function translationSaved() {
    setTitleError(null);
    startTitle(async () => {
      const { regenerateOfferTextAction } = await import("@/app/actions/offers");
      const result = await regenerateOfferTextAction(collectionId, offer.id, "name");
      if (result.status === "error") setTitleError(result.message);
      onChanged();
    });
  }
  const { language: titleLanguage, gaps: titleGaps } = offer.titleTranslations;

  const shown = offer.pictures.slice(0, STRIP_PICTURES);
  const more = offer.pictures.length - shown.length;

  // A click nothing on the row wanted opens the offer (#1591) — the field, the figures, the pictures
  // and the box each keep their own.
  const href = `/c/${collectionSlug}/offers/${offer.id}`;
  const rowOpen = useRowOpen(href);
  const [hovered, setHovered] = useState(false);

  return (
    <div style={{ borderTop: "1px solid var(--color-border)" }}>
      <div
        {...rowOpen}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          display: "flex",
          alignItems: "stretch",
          ...ROW_OPEN_STYLE,
          ...(selected
            ? { background: "var(--color-accent-soft)" }
            : hovered
              ? { background: "var(--color-bg-row-hover)" }
              : {}),
        }}
      >
        <CheckCell style={SELECT_STRIP}>
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(offer)}
            aria-label={`Select offer ${offer.name ?? offer.label}`}
            style={{ cursor: "pointer" }}
          />
        </CheckCell>

        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: "1rem",
            padding: "0.625rem 1.25rem 0.625rem 0",
          }}
        >
          {/* The stamps the price is set for — the generated images once there are any (#1894). */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0, width: `calc(${STRIP_PICTURES} * ${THUMB} + 4.5rem)` }}>
            {shown.map((picture, index) => (
              <ThumbPreview
                key={picture.photoId}
                src={`/api/collections/${collectionId}/photos/${picture.photoId}/full`}
                thumbSrc={`/api/collections/${collectionId}/photos/${picture.photoId}/thumb`}
                label={picture.label}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setLightbox(index)}
                  aria-label={`View ${picture.label}`}
                  style={{
                    width: THUMB,
                    height: THUMB,
                    padding: 0,
                    borderRadius: "0.375rem",
                    overflow: "hidden",
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-page)",
                    cursor: "pointer",
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/collections/${collectionId}/photos/${picture.photoId}/thumb`}
                    alt={picture.label}
                    style={{ width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT, display: "block" }}
                  />
                </button>
              </ThumbPreview>
            ))}
            {more > 0 && (
              <Tooltip content={`${more} more — open them all`}>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setLightbox(STRIP_PICTURES)}
                  style={{
                    padding: "0.125rem 0.375rem",
                    border: "none",
                    background: "none",
                    color: "var(--color-text-secondary)",
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  +{more}
                </button>
              </Tooltip>
            )}
            {offer.pictures.length === 0 && (
              <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>No photos</span>
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", minWidth: 0 }}>
              {/* The number is the row's real link (#1591) now that the title is a field (#1941). */}
              <RowTitleLink
                href={href}
                style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", flexShrink: 0 }}
              >
                {formatEntityNo(offer.offerNo)}
              </RowTitleLink>
              <PrepareTitleField collectionId={collectionId} offer={offer} onChanged={onChanged} />
            </div>
            {titleError && <span style={{ fontSize: "0.75rem", color: "var(--color-error)" }}>{titleError}</span>}
            {/* The names the title prints in the default language, each translatable from here
                (#1733) — the offer screen's flag, over the title alone. */}
            {titleLanguage && titleGaps.length > 0 && (
              <span style={{ fontSize: "0.75rem", color: "var(--color-warning)" }}>
                No {languageLabel(titleLanguage)} translation — the title prints the default text for{" "}
                <TranslationGapLinks
                  collectionId={collectionId}
                  language={titleLanguage}
                  gaps={titleGaps}
                  onSaved={translationSaved}
                />
              </span>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem 0.5rem", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              {showState && (
                  <span style={offer.state === "ready" ? { ...STATE_BADGE, ...STATE_READY } : STATE_BADGE}>
                    {offer.state === "ready" ? "Ready" : "Preparing"}
                  </span>
              )}
              <span>
                {[
                  offer.facebookGroupName ? `${offer.platformName} · ${offer.facebookGroupName}` : offer.platformName,
                  auction ? "Auction" : null,
                  `${offer.setCount} ${offer.setCount === 1 ? "set" : "sets"}`,
                  `${offer.itemCount} ${offer.itemCount === 1 ? "copy" : "copies"}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {/* The conditions the copies are in, with counts (#1941), coloured as condition chips are
                  everywhere. */}
              {offer.conditions.map((c) => (
                <ConditionChip
                  key={c.id}
                  collectionId={collectionId}
                  conditionId={c.id}
                  label={`${c.abbreviation} ×${c.count}`}
                  tooltip={`${c.count} ${c.count === 1 ? "copy" : "copies"} in ${c.name}`}
                />
              ))}
              {/* The offer's Items and its copies, each in a window (#2810). */}
              {offer.platformItemCount > 0 && (
                <button type="button" onClick={() => (onOpenItems ? onOpenItems() : setItemsOpen({ linkAll: false }))} style={ROW_LINK}>
                  Items ({offer.platformItemCount})…
                </button>
              )}
              {offer.itemCount > 0 && (
                <button type="button" onClick={() => setCopiesOpen(true)} style={ROW_LINK}>
                  Copies ({offer.itemCount})…
                </button>
              )}
              {/* Stamps listed on Colnect under their parent item (#3053). */}
              <ColnectParentItemChip parents={offer.colnectParentItems} />
            </div>
            {status ?? (
              <PrepareReadiness
                offer={offer}
                onCheckCovers={() => setCheckingCovers(true)}
                onLinkAll={market.assistantPresent ? (onLinkAll ?? (() => setItemsOpen({ linkAll: true }))) : undefined}
                linkWalk={linkWalk}
                collectionId={collectionId}
              />
            )}
          </div>

          <PreparePriceField
            ref={ref}
            collectionId={collectionId}
            offer={offer}
            onStep={onStep}
            onSaved={onSaved}
            onFillCatalogue={onFillCatalogue}
            market={market}
          />
          {actions && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-end",
                gap: "0.375rem",
                flexShrink: 0,
                width: actionsWidth,
              }}
            >
              {actions}
            </div>
          )}
        </div>
      </div>
      {below}

      {/* Outside the clickable row, as the walk and the lightbox are. */}
      {copiesOpen && (
        <PrepareCopiesWindow
          collectionId={collectionId}
          areas={areas}
          offer={offer}
          onClose={() => setCopiesOpen(false)}
        />
      )}
      {itemsOpen && (
        <PrepareItemsWindow
          collectionId={collectionId}
          areas={areas}
          offer={offer}
          autoLinkAll={itemsOpen.linkAll}
          onClose={() => setItemsOpen(null)}
        />
      )}

      {/* Outside the clickable row, as the lightbox is: a click inside the walk is not a click on the
          row. */}
      {checkingCovers && (
        <OfferCoverWalk
          collectionId={collectionId}
          offerId={offer.id}
          mode="unchecked"
          onClose={() => setCheckingCovers(false)}
          onChanged={onChanged}
        />
      )}

      {lightbox !== null && (
        <PhotoLightbox
          collectionId={collectionId}
          photos={offer.pictures.map((picture, i) => ({
            id: picture.photoId,
            role: null,
            title: picture.label,
            sortOrder: i,
          }))}
          index={lightbox}
          onIndex={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
});
