import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Card scans on their way in, moved to the handles in #3467: the parts of a file, the queue of scans to
// prepare, which is found as background work and prepared acting for the scan's collection, the backs, and
// the sweeps, which visit one collection at a time. What is cut from a card is in
// `restricted-role-scan-tiles`; the two take from the same queue, so they are kept in two databases.
runsAsTheRestrictedRole("card scans", [
  "scan-back-removal.test.ts",
  "scan-back-turnover.test.ts",
  "scan-batch-deletion.test.ts",
  "scan-duplicates.test.ts",
  "tile-perforation.test.ts",
  "scan-late-back.test.ts",
  "scan-sheet-ingest.test.ts",
  "scan-sheet-retention.test.ts",
  "scan-upload-chunks.test.ts",
  "scan-upload-parts.test.ts",
  "scan-uploads-in-parallel.test.ts",
  "scanning-profiles.test.ts",
  "scans-in-preparation.test.ts",
]);
