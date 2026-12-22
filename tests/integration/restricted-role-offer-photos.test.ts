import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// What is made for offers in the background and from templates (#3468): the photos, whose queue is found
// across collections and worked on for one, generating offers from copies, building lots, and the
// specification a link shares, which is found by the link's hash. `offer-photo-generation` and the photos
// themselves are in `restricted-role-photos`.
runsAsTheRestrictedRole("offer photos", [
  "collage-template-duplicate.test.ts",
  "lot-builder.test.ts",
  "lot-builder-presets.test.ts",
  "lot-group-summary.test.ts",
  "offer-generation-progress.test.ts",
  "offer-generator.test.ts",
  "offer-generator-facebook-post.test.ts",
  "offer-photo-checklist-groups.test.ts",
  "offer-photo-config.test.ts",
  "offer-photos-in-parallel.test.ts",
  "offer-reopen-photo-regeneration.test.ts",
  "offer-specification.test.ts",
  "offer-specification-share.test.ts",
  "picker-copies-search.test.ts",
  "series-compose.test.ts",
]);
