import "server-only";
import { loadColnectConditionMap } from "./colnect";
import { colnectMessageTarget } from "./colnect-buyer-message-rules";
import { colnectGradeFor } from "./colnect-conditions";
import { colnectMarketUrl, colnectSaleCode, colnectSearchUrl, colnectStampUrl } from "./colnect-link";
import {
  buildOfferColnectMarket,
  getOfferColnectMarket,
  loadConditionNamesByGrade,
  needsConditionNames,
} from "./colnect-market";
import { colnectEntryPeers, POSTED_STATES } from "./colnect-offer-collisions";
import { loadColnectParentItems } from "./colnect/parent-items";
import type { ServerPlatformModule } from "./platform-module-registry";
import { COLNECT_PLATFORM_MODULE } from "./platform-modules";

// Colnect's server half as the platform module registry lists it (#3313, ADR-0093): what the offers
// and sales cores ask of the marketplace that is a catalogue with a market on it — its grades, where
// a stamp is there and what a copy is listed under, what others ask for an item, and where the
// Assistant writes to a buyer. Each is the function the cores imported by name until then,
// unchanged: this file only names them the way the registry asks for them. The pure ones are
// listed like the rest, so that the cores import no file of Colnect's. Listed in
// `platform-module-list.ts`.

export const COLNECT_SERVER_MODULE: ServerPlatformModule = {
  module: COLNECT_PLATFORM_MODULE,
  catalogueMarket: {
    loadConditionMap: loadColnectConditionMap,
    gradeFor: colnectGradeFor,
    itemUrl: colnectStampUrl,
    searchUrl: colnectSearchUrl,
    marketUrl: colnectMarketUrl,
    saleCode: colnectSaleCode,
    loadParentItems: loadColnectParentItems,
    entryPeers: colnectEntryPeers,
    postedStates: POSTED_STATES,
    readOfferMarket: getOfferColnectMarket,
    needsConditionNames,
    loadConditionNamesByGrade,
    buildOfferMarket: buildOfferColnectMarket,
    messageTarget: colnectMessageTarget,
  },
};
