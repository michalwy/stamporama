import "server-only";
import {
  detachFacebookLot,
  facebookAuctionRefusal,
  facebookLotTypeRefusal,
  freezeFacebookPostText,
  getFacebookOfferKit,
  readKitLots,
  resolveFacebookOffer,
} from "./facebook-auctions";
import {
  claimNextFacebookLotPhoto,
  countQueuedFacebookLotPhotos,
  failFacebookLotPhoto,
  pruneFacebookLotPhotos,
  refreshFacebookLotPhotosForOffer,
  requeueStalledFacebookLotPhotos,
  runFacebookLotPhoto,
  syncFacebookPostLotPhotos,
} from "./facebook-lot-photos";
import { readFacebookBuyerMessageTemplate, readFacebookGroupRefreshThresholds } from "./facebook-groups";
import { writeFacebookPost } from "./facebook-posts";
import { resolveFacebookBuyer } from "./facebook-sales";
import type { ServerPlatformModule } from "./platform-module-registry";
import { FACEBOOK_PLATFORM_MODULE } from "./platform-modules";
import { readOpenPostProposal, syncPostProposalLots } from "./post-proposal-lots";

// Facebook's server half as the platform module registry lists it (#3311, ADR-0093): the functions
// the offers and sales cores call for an offer that is a lot of a post in a group, and since #3313
// the groups' refresh thresholds, the template of a sale's buyer message and a buyer named by their
// profile. Each is the function those cores imported by name until then, unchanged — this file only
// names them the way the registry asks for them — but the two reads of the groups' settings, which
// the cores held themselves (`facebook-groups.ts`). Listed in `platform-module-list.ts`; the cores reach it through
// `platform-module-registry.ts`.

export const FACEBOOK_SERVER_MODULE: ServerPlatformModule = {
  module: FACEBOOK_PLATFORM_MODULE,
  groupPosts: {
    resolveOffer: resolveFacebookOffer,
    auctionRefusal: facebookAuctionRefusal,
    lotTypeRefusal: facebookLotTypeRefusal,
    detachLot: detachFacebookLot,
    writePost: writeFacebookPost,
    freezePostText: freezeFacebookPostText,
    readOfferKit: getFacebookOfferKit,
    readKitLots,
    readOpenProposal: readOpenPostProposal,
    syncProposalLots: syncPostProposalLots,
    readRefreshThresholds: readFacebookGroupRefreshThresholds,
    readBuyerMessageTemplate: readFacebookBuyerMessageTemplate,
    resolveBuyer: resolveFacebookBuyer,
    syncLotPhotos: syncFacebookPostLotPhotos,
    pruneLotPhotos: pruneFacebookLotPhotos,
    refreshLotPhotosForOffer: refreshFacebookLotPhotosForOffer,
    claimNextLotPhoto: claimNextFacebookLotPhoto,
    runLotPhoto: runFacebookLotPhoto,
    failLotPhoto: failFacebookLotPhoto,
    requeueStalledLotPhotos: requeueStalledFacebookLotPhotos,
    countQueuedLotPhotos: countQueuedFacebookLotPhotos,
  },
};
