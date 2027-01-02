import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Photos, moved to the handles in #3467, with each kind of owner: a copy's, a stamp's, a tile's, an offer's
// and a purchase's. The offers' own photos are here too, though the offers are not moved yet.
runsAsTheRestrictedRole("photos", [
  "offer-closed-photo-cleanup.test.ts",
  "offer-photo-attachments.test.ts",
  "offer-photo-generation.test.ts",
  "photo-covers.test.ts",
  "photo-promotion-copy.test.ts",
  "photo-promotion-held.test.ts",
  "photo-scale.test.ts",
  "photo-source.test.ts",
  "photo-turn.test.ts",
  "picture-jobs.test.ts",
  "browser-uploads.test.ts",
  "stored-files-figure.test.ts",
]);
