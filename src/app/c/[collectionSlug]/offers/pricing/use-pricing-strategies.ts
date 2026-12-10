"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { OfferPricingFacts, PricingStrategyData } from "@/lib/pricing-strategies";
import type { PricingFacts } from "@/lib/pricing-strategy";
import { applyPricingWhatIf, MADE_UP_OFFER_FACTS, NO_WHAT_IF, type PricingWhatIf } from "@/lib/pricing-what-if";

// The pricing strategies screen's reads (#2952). The strategies' key is shared with the Listing
// screen's picker (#2953), so a save here is what that picker shows next.

export const pricingStrategyKeys = {
  list: (collectionId: string) => ["pricing-strategies", collectionId] as const,
  // Under `offers`, so whatever re-reads a collection's offers after a change re-reads these too:
  // the figures a strategy is tested on are the offers' own.
  testOffers: (collectionId: string) => ["offers", collectionId, "pricing-test"] as const,
};

export function usePricingStrategies(collectionId: string) {
  return useQuery({
    queryKey: pricingStrategyKeys.list(collectionId),
    queryFn: async (): Promise<PricingStrategyData[]> => {
      const { listPricingStrategiesAction } = await import("@/app/actions/pricing-strategies");
      return listPricingStrategiesAction(collectionId);
    },
  });
}

/** What the live test's offer dropdown holds for *a made-up offer*: no offer at all, every figure typed. */
export const MADE_UP_OFFER = "made-up";

export interface PricingTest {
  /** The offers to choose from: those found by number first, then the first of the Listing screen. */
  offers: OfferPricingFacts[];
  loading: boolean;
  /** The offer under test; null for the made-up one. */
  offer: OfferPricingFacts | null;
  /** What the dropdown shows: an offer's id, or {@link MADE_UP_OFFER}. */
  picked: string;
  pick: (key: string) => void;
  /** Bring an offer in by its number. Answers what went wrong, or null when it is now under test. */
  find: (offerNo: number) => Promise<string | null>;
  whatIf: PricingWhatIf;
  setWhatIf: (whatIf: PricingWhatIf) => void;
  /** The offer's own figures, before anything was typed over them. */
  ownFacts: PricingFacts;
  /** What the strategy is tried on. */
  facts: PricingFacts;
}

/**
 * The offer a strategy is tried on, and what was typed over it (#2952). Held beside the editor rather
 * than inside the test pane, because the rule list marks the line that decides the same offer.
 *
 * Nothing here writes: the typed figures live on the screen, and choosing another offer drops them.
 */
export function usePricingTest(collectionId: string): PricingTest {
  const listed = useQuery({
    queryKey: pricingStrategyKeys.testOffers(collectionId),
    queryFn: async (): Promise<OfferPricingFacts[]> => {
      const { listTestOfferPricingFactsAction } = await import("@/app/actions/pricing-strategies");
      return listTestOfferPricingFactsAction(collectionId);
    },
  });
  const [found, setFound] = useState<OfferPricingFacts[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [whatIf, setWhatIf] = useState<PricingWhatIf>(NO_WHAT_IF);

  const offers = useMemo(() => {
    const data = listed.data ?? [];
    const listedIds = new Set(data.map((o) => o.offerId));
    return [...found.filter((o) => !listedIds.has(o.offerId)), ...data];
  }, [found, listed.data]);

  // Until an offer is chosen the first one is under test; a chosen offer that is no longer in the
  // list — priced and listed since — falls back to the first as well.
  const offer = choice === MADE_UP_OFFER ? null : (offers.find((o) => o.offerId === choice) ?? offers[0] ?? null);
  const ownFacts = offer?.facts ?? MADE_UP_OFFER_FACTS;
  const facts = useMemo(() => applyPricingWhatIf(ownFacts, whatIf), [ownFacts, whatIf]);

  function pick(key: string) {
    setChoice(key);
    setWhatIf(NO_WHAT_IF);
  }

  async function find(offerNo: number): Promise<string | null> {
    try {
      const { findOfferPricingFactsAction } = await import("@/app/actions/pricing-strategies");
      const hit = await findOfferPricingFactsAction(collectionId, offerNo);
      if (!hit) return `No offer #${offerNo} is being prepared or ready for listing.`;
      setFound((current) => [hit, ...current.filter((o) => o.offerId !== hit.offerId)]);
      pick(hit.offerId);
      return null;
    } catch {
      return "Could not look the offer up. Please try again.";
    }
  }

  return {
    offers,
    loading: listed.isPending,
    offer,
    picked: offer?.offerId ?? MADE_UP_OFFER,
    pick,
    find,
    whatIf,
    setWhatIf,
    ownFacts,
    facts,
  };
}
