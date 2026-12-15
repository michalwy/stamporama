-- Perceptual hashes for card scans (#3273): a 64-bit dHash of each scan sheet and of each tile's
-- front crop, so a card uploaded a second time is noticed before it becomes a second batch, and
-- near-identical pieces on one card are drawn with *looks like tile N*.
--
-- Additive: nullable columns, a held-scan link, a flag defaulting to false, and two indexes. Every
-- existing row keeps what it had; the hashes of existing sheets and tiles are filled by a one-off
-- pass at boot (`scan-hash-backfill.ts`), because computing one means reading the picture, which
-- SQL cannot do. Nothing is rewritten or dropped.

ALTER TABLE "scan_sheet" ADD COLUMN "dhash" BIGINT;
CREATE INDEX "scan_sheet_collectionId_dhash_idx" ON "scan_sheet"("collectionId", "dhash");

ALTER TABLE "scan_tile" ADD COLUMN "frontDhash" BIGINT;

ALTER TABLE "scan_upload" ADD COLUMN "duplicateOfSheetId" TEXT;
ALTER TABLE "scan_upload" ADD COLUMN "allowDuplicate" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "scan_upload_duplicateOfSheetId_idx" ON "scan_upload"("duplicateOfSheetId");
ALTER TABLE "scan_upload" ADD CONSTRAINT "scan_upload_duplicateOfSheetId_fkey"
  FOREIGN KEY ("duplicateOfSheetId") REFERENCES "scan_sheet"("id") ON DELETE SET NULL ON UPDATE CASCADE;
