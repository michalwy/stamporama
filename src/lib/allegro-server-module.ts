import "server-only";
import { readAllegroListingSection } from "./allegro-listing-task";
import {
  backfillAllegroCategory,
  getAllegroOfferListingConfig,
  learnAllegroCategoryFromReadyOffer,
} from "./allegro-offer-listing";
import { readUnrecordedAllegroSales } from "./allegro-worklist";
import type { ServerPlatformModule } from "./platform-module-registry";
import { ALLEGRO_PLATFORM_MODULE } from "./platform-modules";

// Allegro's server half as the platform module registry lists it (#3313, ADR-0093): what the offers
// core asks for an offer listed through Allegro's sale form — its category worked out and learned,
// the listing card of the offer's screen, and Allegro's half of the listing kit — and which offers
// have sold there with no sale recorded yet, from the orders the sync keeps. Each is the function
// the core imported by name until then, unchanged, but the last, which the core held itself.
// Listed in `platform-module-list.ts`.

export const ALLEGRO_SERVER_MODULE: ServerPlatformModule = {
  module: ALLEGRO_PLATFORM_MODULE,
  offerListing: {
    backfillCategory: backfillAllegroCategory,
    learnCategoryFromReadyOffer: learnAllegroCategoryFromReadyOffer,
    readConfig: async (ownerId, collectionId, offerId) => ({
      allegro: await getAllegroOfferListingConfig(ownerId, collectionId, offerId),
    }),
    readKitSection: readAllegroListingSection,
  },
  syncedOrders: {
    readUnrecordedSales: readUnrecordedAllegroSales,
  },
};
