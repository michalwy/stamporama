import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detachFacebookLot,
  facebookAuctionRefusal,
  facebookLotTypeRefusal,
  freezeFacebookPostText,
  getFacebookOfferKit,
  readKitLots,
  resolveFacebookOffer,
} from "../../src/lib/facebook-auctions";
import {
  claimNextFacebookLotPhoto,
  failFacebookLotPhoto,
  pruneFacebookLotPhotos,
  refreshFacebookLotPhotosForOffer,
  requeueStalledFacebookLotPhotos,
  runFacebookLotPhoto,
  syncFacebookPostLotPhotos,
} from "../../src/lib/facebook-lot-photos";
import { writeFacebookPost } from "../../src/lib/facebook-posts";
import {
  groupPosts,
  serverPlatformModules,
  type GroupPostHandlers,
} from "../../src/lib/platform-module-registry";
import {
  FACEBOOK_PLATFORM_MODULE,
  MODULE_PLATFORMS,
} from "../../src/lib/platform-modules";
import {
  readOpenPostProposal,
  syncPostProposalLots,
} from "../../src/lib/post-proposal-lots";

// The server-side platform module registry (#3311, ADR-0093): what the offers and sales cores call
// instead of importing a marketplace. The flows that go through it are held by their own suites —
// with a handler taken out, the suites of the post, the lot photos and the proposals fail. What
// those cannot say is that **each handler is the function it replaced**: several take one id and
// answer nothing, so two of them swapped would still type-check. This says it, handler by handler.

/** Every handler of the group, beside the Facebook function the core called by name until #3311. */
const WIRING: { [K in keyof GroupPostHandlers]: unknown } = {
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
};

describe("the server-side platform module registry (#3311)", () => {
  it("lists each module once, under a marker of the pure table", async () => {
    const modules = await serverPlatformModules();
    const markers = modules.map((m) => m.module);
    assert.ok(markers.length > 0, "the list is empty");
    assert.deepEqual(markers, [...new Set(markers)], "a module is listed twice");
    const known = new Set(MODULE_PLATFORMS.map((m) => m.module));
    assert.deepEqual(
      markers.filter((marker) => !known.has(marker)),
      [],
      "these are no markers of platform-modules.ts",
    );
  });

  it("has one module that sells lots of a post in a group: Facebook", async () => {
    const withPosts = (await serverPlatformModules()).filter(
      (m) => m.groupPosts,
    );
    assert.deepEqual(
      withPosts.map((m) => m.module),
      [FACEBOOK_PLATFORM_MODULE],
    );
    assert.equal(await groupPosts(), withPosts[0].groupPosts);
  });

  it("answers every group post handler with the function the core used to import", async () => {
    const handlers = await groupPosts();
    assert.deepEqual(
      Object.keys(handlers).sort(),
      Object.keys(WIRING).sort(),
      "a handler is registered that this test does not know, or one is missing",
    );
    for (const name of Object.keys(WIRING) as (keyof GroupPostHandlers)[]) {
      assert.equal(
        handlers[name],
        WIRING[name],
        `${name} is not the function it stands for`,
      );
    }
  });

  it("hands out the same list on every call, loaded once", async () => {
    assert.equal(await serverPlatformModules(), await serverPlatformModules());
  });
});
