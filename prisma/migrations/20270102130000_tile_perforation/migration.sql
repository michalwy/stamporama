-- A scan tile's perforation (#3805): what the app read off the front picture, and the collector's own
-- word where they corrected it.
--
-- Additive: two nullable columns. Every existing row keeps what it had. The open tiles are read by a
-- pass at start (`scan-perforation-backfill.ts`), because reading one means opening its picture, which
-- SQL cannot do. The previous release neither names the columns nor fails on them.

ALTER TABLE "scan_tile" ADD COLUMN "frontPerforation" JSONB;
ALTER TABLE "scan_tile" ADD COLUMN "perforationCorrection" TEXT;
