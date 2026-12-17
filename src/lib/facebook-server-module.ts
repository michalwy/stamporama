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
  failFacebookLotPhoto,
  pruneFacebookLotPhotos,
  refreshFacebookLotPhotosForOffer,
  requeueStalledFacebookLotPhotos,
  runFacebookLotPhoto,
  syncFacebookPostLotPhotos,
} from "./facebook-lot-photos";
import { writeFacebookPost } from "./facebook-posts";
import type { ServerPlatformModule } from "./platform-module-registry";
import { FACEBOOK_PLATFORM_MODULE } from "./platform-modules";
import { readOpenPostProposal, syncPostProposalLots } from "./post-proposal-lots";

// Facebook's server half as the platform module registry lists it (#3311, ADR-0093): the functions
// the offers and sales cores call for an offer that is a lot of a post in a group. Each is the
// function those cores imported by name until then, unchanged — this file only names them the way
// the registry asks for them. Listed in `platform-module-list.ts`; the cores reach it through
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
    syncLotPhotos: syncFacebookPostLotPhotos,
    pruneLotPhotos: pruneFacebookLotPhotos,
    refreshLotPhotosForOffer: refreshFacebookLotPhotosForOffer,
    claimNextLotPhoto: claimNextFacebookLotPhoto,
    runLotPhoto: runFacebookLotPhoto,
    failLotPhoto: failFacebookLotPhoto,
    requeueStalledLotPhotos: requeueStalledFacebookLotPhotos,
  },
};
