-- How long a tile's AI read took, and in how many requests (#3191): what Settings shows as the
-- typical read, and what says where the time of a read goes.
--
-- Additive: two nullable columns on `ai_usage`. Every existing row reads as a read made before they
-- were kept. Nothing is rewritten or dropped.

ALTER TABLE "ai_usage"
    ADD COLUMN "turns" INTEGER,
    ADD COLUMN "durationMs" INTEGER;
