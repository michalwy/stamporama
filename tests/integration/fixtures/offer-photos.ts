import assert from "node:assert/strict";
import { collectionDb } from "../../../src/lib/db-handles";
import { takeNextFacebookLotPhoto, facebookLotPhotoJobs } from "../../../src/lib/facebook-lot-photos";
import {
  putOfferPhotoRunBack,
  runOfferPhotoGeneration,
  takeNextOfferPhotoRun,
  type OfferPhotoRun,
} from "../../../src/lib/offer-photo-generation";
import type { OfferPhotoJob } from "../../../src/lib/offer-photo-worker";

// What is drawn for one offer, taken and put back by hand (#3534), without the worker and its claim: a
// file that is about something else draws what it needs, and leaves the jobs of other files alone. How
// several processes share the queue is `offer-photos-in-parallel.test.ts`'s.

/** Take an offer's queued photos as a process does, or null when they cannot be started. */
export const takeOfferPhotos = (collectionId: string, offerId: string): Promise<OfferPhotoRun | null> =>
  collectionDb(collectionId).$transaction((tx) => takeNextOfferPhotoRun(tx, collectionId, { offerId }));

/** The same for its Facebook lot photo. */
export const takeLotPhoto = (collectionId: string, offerId: string): Promise<OfferPhotoRun | null> =>
  collectionDb(collectionId).$transaction((tx) => takeNextFacebookLotPhoto(tx, collectionId, { offerId }));

/** Put an offer's photos back in the queue, as when the process that made them is gone. */
export const putOfferPhotosBack = (collectionId: string, offerId: string): Promise<boolean> =>
  collectionDb(collectionId).$transaction((tx) => putOfferPhotoRunBack(tx, offerId));

/** The same for its Facebook lot photo. */
export const putLotPhotoBack = (collectionId: string, offerId: string): Promise<boolean> =>
  collectionDb(collectionId).$transaction((tx) => facebookLotPhotoJobs.putBack(tx, offerId));

/** What the worker would draw next for one offer. */
export async function takeNextFor(collectionId: string, offerId: string): Promise<OfferPhotoJob | null> {
  const offer = await takeOfferPhotos(collectionId, offerId);
  if (offer) return { kind: "offer", ...offer };
  const lot = await takeLotPhoto(collectionId, offerId);
  return lot && { kind: "lot", ...lot };
}

/** Make the photos an offer has queued. */
export async function makeOfferPhotos(collectionId: string, offerId: string): Promise<void> {
  const run = await takeOfferPhotos(collectionId, offerId);
  assert.ok(run, `the photos of offer ${offerId} are queued`);
  assert.equal(await runOfferPhotoGeneration(run), "done");
}
