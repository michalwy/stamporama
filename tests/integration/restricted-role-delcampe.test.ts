import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Delcampe, moved to the handles in #3472: listing profiles, the export of offers and the import of what is
// listed and sold there, and its category tree, which is the installation's own.
runsAsTheRestrictedRole("Delcampe", [
  "delcampe-category-pass.test.ts",
  "delcampe-export.test.ts",
  "delcampe-import.test.ts",
  "delcampe-listing-profiles.test.ts",
]);
