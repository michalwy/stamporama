-- A sold copy found missing at the packing table (#3162).
--
-- `missingAt` is when the collector marked the copy missing on the sale: the copy cannot be put in
-- the parcel because nobody can find it. The buyer's copy-choice page shows it. Additive: one
-- nullable column, no existing row is touched.
ALTER TABLE "sale_line_item" ADD COLUMN "missingAt" TIMESTAMP(3);
