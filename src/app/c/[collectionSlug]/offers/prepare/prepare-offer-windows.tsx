"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useState } from "react";
import type { CollectionAreaData } from "@/lib/areas";
import type { PrepareOffer } from "@/lib/offers/prepare";
import { formatEntityNo } from "@/lib/quick-jump";
import { DialogShell } from "@/app/dialog-shell";
import { useOfferCopies, useOfferDetail } from "../use-offers-query";
import { OfferPlatformItemsCard } from "../[offerId]/offer-platform-items-card";
import { PrepareOfferCopies } from "./prepare-offer-copies";
import { MergeOffersButton, SHARED_CHIP } from "../colnect-merge-dialog";

// A Prepare row's two windows (#2810). The owner found a row unfolding under itself hard to read and
// chose windows over it (2026-12-06): **Items** — the offer page's own Items card, so a stamp is
// linked, looked up on Colnect's catalogue and market, given an item-ID or edited exactly as there —
// and **Copies**, the copy rows *Show copies* used to unfold. Both are the offer's own reads and
// caches, so closing a window and opening the offer show the same thing.

const BODY: React.CSSProperties = {
  padding: "1rem 1.5rem 1.25rem",
  overflowY: "auto",
  minHeight: 0,
  flex: 1,
};

const SHARED_BANNER: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "0.5rem 0.75rem",
  marginBottom: "0.75rem",
  padding: "0.5rem 0.75rem",
  borderRadius: "0.5rem",
  border: "1px solid var(--color-info-border)",
  fontSize: "0.8125rem",
};

function windowTitle(offer: PrepareOffer, what: string): string {
  return `${formatEntityNo(offer.offerNo)} · ${what} · ${offer.name ?? offer.label}`;
}

/** The offer's Items card in a window; `autoLinkAll` starts its Link all as it opens (the row's ⚡). */
export function PrepareItemsWindow({
  collectionId,
  areas,
  offer,
  autoLinkAll,
  onClose,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  offer: PrepareOffer;
  autoLinkAll: boolean;
  onClose: () => void;
}) {
  const { data: detail, isLoading, isError, refetch } = useOfferDetail(collectionId, offer.id);
  const { data: copies = [] } = useOfferCopies(collectionId, offer.id, true);
  // A row's ⋯ menu takes Escape for itself; while one is open the window must not close on it too.
  const [menuOpen, setMenuOpen] = useState(false);
  // An item-ID or a parent flag entered in here can send this offer to an entry other offers also
  // head for (#3055/#3073); the offer is re-read on every such write, so the chip shows here at once.
  const shared = detail
    ? [...detail.readyBlockers, ...detail.listingBlockers].find((b) => b.code === "colnect-id-shared")
    : undefined;
  return (
    // One size whatever the offer holds (#3076): a window that grew and shrank with every match and
    // every re-read moved the rows under the pointer. The list scrolls inside it instead.
    <DialogShell
      title={windowTitle(offer, "Items")}
      onClose={onClose}
      maxWidth="60rem"
      height="40rem"
      dismissable={!menuOpen}
    >
      <div style={{ ...BODY, display: "flex", flexDirection: "column", overflowY: "hidden" }}>
        {shared && (
          <div style={SHARED_BANNER}>
            <span style={SHARED_CHIP}>{shared.title}</span>
            <span style={{ color: "var(--color-text-secondary)", flex: "1 1 16rem" }}>{shared.message}</span>
            <MergeOffersButton
              collectionId={collectionId}
              offerId={offer.id}
              onMerged={(kept) => {
                // This offer was merged away: nothing left to show in its window.
                if (kept !== offer.id) onClose();
              }}
            />
          </div>
        )}
        {isError && !detail ? (
          <LoadFailed onRetry={() => void refetch()} style={{ fontSize: "0.8125rem" }}>
            The offer&apos;s items could not be loaded.
          </LoadFailed>
        ) : isLoading || !detail ? (
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>Loading the offer&apos;s items…</span>
        ) : detail.platformItems.length === 0 ? (
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
            Nothing to look up: the platform lists by category, or the offer holds no copies.
          </span>
        ) : (
          <OfferPlatformItemsCard
            items={detail.platformItems}
            offerId={offer.id}
            platformModule={detail.platformModule}
            offerState={detail.state}
            collectionId={collectionId}
            copies={copies}
            areas={areas}
            inWindow
            autoLinkAll={autoLinkAll}
            onMenuOpenChange={setMenuOpen}
          />
        )}
      </div>
    </DialogShell>
  );
}

/** The offer's copies, set by set, in a window. */
export function PrepareCopiesWindow({
  collectionId,
  areas,
  offer,
  onClose,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  offer: PrepareOffer;
  onClose: () => void;
}) {
  return (
    <DialogShell title={windowTitle(offer, "Copies")} onClose={onClose} maxWidth="72rem">
      <div style={{ ...BODY, padding: "0.5rem 0 0.75rem" }}>
        <PrepareOfferCopies
          collectionId={collectionId}
          areas={areas}
          baseCurrency={offer.baseCurrency}
          offerId={offer.id}
          itemIds={offer.itemIds}
        />
      </div>
    </DialogShell>
  );
}
