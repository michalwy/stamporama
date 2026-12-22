import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Delcampe, moved to the handles in #3472: listing profiles, the export of offers and the import of what is
// listed and sold there. Its category tree is the installation's own and goes through no handle.
runsAsTheRestrictedRole("Delcampe", [
  "delcampe-export.test.ts",
  "delcampe-import.test.ts",
  "delcampe-listing-profiles.test.ts",
]);
