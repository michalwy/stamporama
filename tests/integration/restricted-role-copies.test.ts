import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Copies and the locations they are kept in, moved to the handles in #3466: a copy with its stamps, its
// candidates and its history, the replacements, conditions, locations and the refs in them. `item-location-moves`
// and `packing-takes-off-location` have the trigger that records a move: it writes the entry and reads the
// locations' names as whoever moved the copy, and takes the cause from the transaction. `departed-copy-photos`
// has the hourly pass, which finds the collections as background work. The copies list is in
// `restricted-role-copy-lists`.
runsAsTheRestrictedRole("copies and locations", [
  "agent-api-copy-edits.test.ts",
  "ai-certificate-read.test.ts",
  "conditions-domain.test.ts",
  "copies-collage.test.ts",
  "departed-copy-photos.test.ts",
  "desk-collection.test.ts",
  "duplicate-review.test.ts",
  "held-copy-pictures.test.ts",
  "item-disposal.test.ts",
  "item-internal-number.test.ts",
  "item-location-moves.test.ts",
  "item-platform-exclusion.test.ts",
  "item-replacements.test.ts",
  "item-stamps-editor.test.ts",
  "item-stamps.test.ts",
  "items-domain.test.ts",
  "locations-domain.test.ts",
  "packing-takes-off-location.test.ts",
  "photo-snapshot.test.ts",
  "piece-condition.test.ts",
  "ref-card-template-duplicate.test.ts",
  "ref-schemes.test.ts",
  "refused-delete-photo-files.test.ts",
]);
