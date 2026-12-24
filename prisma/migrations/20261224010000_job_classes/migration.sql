-- Who waits for a queued job (#3623; ADR-0100): the class of an offer's images, of a Facebook lot photo and of
-- a condition check, as a number, higher first. The AI reads of tiles have had one since they were added.
--
-- Additive: a constant default, so no table is rewritten, and what is queued now, or by the previous release
-- while it still runs, counts as `soon`.

-- AlterTable
ALTER TABLE "offer_photo_generation" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 5;

-- AlterTable
ALTER TABLE "facebook_lot_photo" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 5;

-- AlterTable
ALTER TABLE "scan_tile_condition_read" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 5;
