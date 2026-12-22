import "server-only";
import {
  backfillDelcampeCategory,
  getDelcampeOfferListingConfig,
  learnDelcampeCategoryFromReadyOffer,
} from "./delcampe-offer-listing";
import type { ServerPlatformModule } from "./platform-module-registry";
import { DELCAMPE_PLATFORM_MODULE } from "./platform-modules";

// Delcampe's server half as the platform module registry lists it (#3313, ADR-0093): what the
// offers core asks for an offer listed on Delcampe — its category worked out and learned, and the
// listing card of the offer's screen. Each is the function the core imported by name until then,
// unchanged. Delcampe is listed to by an uploaded CSV, so it has no half of the listing kit. Listed
// in `platform-module-list.ts`.

export const DELCAMPE_SERVER_MODULE: ServerPlatformModule = {
  module: DELCAMPE_PLATFORM_MODULE,
  offerListing: {
    // Delcampe's match asks no one outside, so it needs no owner to ask as.
    backfillCategory: (_ownerId, collectionId, offerId) => backfillDelcampeCategory(collectionId, offerId),
    learnCategoryFromReadyOffer: learnDelcampeCategoryFromReadyOffer,
    readConfig: async (ownerId, collectionId, offerId) => ({
      delcampe: await getDelcampeOfferListingConfig(ownerId, collectionId, offerId),
    }),
  },
};
