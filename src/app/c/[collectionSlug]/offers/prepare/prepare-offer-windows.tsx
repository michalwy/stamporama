"use client";

import type { CollectionAreaData } from "@/lib/areas";
import type { PrepareOffer } from "@/lib/offers";
import { formatEntityNo } from "@/lib/quick-jump";
import { DialogShell } from "@/app/dialog-shell";
import { useOfferCopies, useOfferDetail } from "../use-offers-query";
import { OfferPlatformItemsCard } from "../[offerId]/offer-platform-items-card";
import { PrepareOfferCopies } from "./prepare-offer-copies";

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
  const { data: detail, isLoading } = useOfferDetail(collectionId, offer.id);
  const { data: copies = [] } = useOfferCopies(collectionId, offer.id, true);
  return (
    <DialogShell title={windowTitle(offer, "Items")} onClose={onClose} maxWidth="60rem">
      <div style={BODY}>
        {isLoading || !detail ? (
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
