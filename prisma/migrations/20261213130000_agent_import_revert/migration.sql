-- Undoing a whole file import (#3111).
--
-- `revert_import` puts back what an applied import wrote, row by row, from what each row recorded of
-- its target before the write, and records what it did with each row beside what the apply did — so
-- a second revert finds nothing left to do. `revertedAt` is when a revert finished. Additive: three
-- nullable columns, no existing row is touched.
ALTER TABLE "agent_import" ADD COLUMN "revertedAt" TIMESTAMP(3);

ALTER TABLE "agent_import_row" ADD COLUMN "revertOutcome" TEXT;
ALTER TABLE "agent_import_row" ADD COLUMN "revertReason" TEXT;
