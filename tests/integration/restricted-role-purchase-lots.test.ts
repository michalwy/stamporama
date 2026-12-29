import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The lots of a purchase and the copies in them (#3467): adding, attaching, moving, storing and removing
// copies, closing a lot, and the edits of many copies at once.
runsAsTheRestrictedRole("purchase lots", [
  "agent-api-lot-copies.test.ts",
  "bulk-copy-identity.test.ts",
  "intake-copy-facts.test.ts",
  "lot-attach-copies.test.ts",
  "lot-attach-copies-paging.test.ts",
  "lot-close-cost-basis.test.ts",
  "lot-copy-photo-files.test.ts",
  "lot-copy-row-edit.test.ts",
  "lot-copy-writes.test.ts",
  "lot-group-make-photos.test.ts",
  "lot-intake-delivery-state.test.ts",
  "lot-intake-format.test.ts",
  "lot-move-copies.test.ts",
  "lot-remove-copies.test.ts",
  "lot-set-completeness.test.ts",
  "lot-store-copies.test.ts",
  "purchase-move-copies.test.ts",
  "series-from-singles.test.ts",
  "sort-queue.test.ts",
]);
