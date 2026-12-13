-- The collector's hint for a tile's AI read (#3206): their own words sent with Suggest again —
-- *only postage dues*, *1970s* — kept with the read so the dialog can say which hint its rows came
-- from.
--
-- Additive: one nullable column on `scan_tile_suggestion`. Every existing row reads as a read made
-- without a hint. Nothing is rewritten or dropped.

ALTER TABLE "scan_tile_suggestion" ADD COLUMN "hint" TEXT;
