-- A location's own stockbook numbers (#2940): strips per page and an optional card limit typed on the
-- location itself, for a one-off stockbook that needs no saved scheme. Additive: two nullable
-- columns; every existing location keeps NULL (the counter, or the saved scheme it already uses).
-- Nothing backfilled, nothing rewritten. A location carries either a saved scheme or its own numbers,
-- never both.

ALTER TABLE "location" ADD COLUMN "refStripsPerPage" INTEGER;
ALTER TABLE "location" ADD COLUMN "refCardCount" INTEGER;

ALTER TABLE "location" ADD CONSTRAINT "location_refStripsPerPage_check"
  CHECK ("refStripsPerPage" IS NULL OR "refStripsPerPage" >= 1);
ALTER TABLE "location" ADD CONSTRAINT "location_refCardCount_check"
  CHECK ("refCardCount" IS NULL OR ("refCardCount" >= 1 AND "refStripsPerPage" IS NOT NULL));
ALTER TABLE "location" ADD CONSTRAINT "location_ref_numbering_one_check"
  CHECK ("refSchemeId" IS NULL OR "refStripsPerPage" IS NULL);
