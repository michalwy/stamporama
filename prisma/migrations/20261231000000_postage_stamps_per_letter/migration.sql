-- How many postage stamps may go on one letter before another has to be bought (#3770).
--
-- Additive: one column with a default. The previous release names its columns in every statement and never
-- looks at this one, so it works on this schema; a collection it creates starts at 5 like the others.
ALTER TABLE "collection" ADD COLUMN "postageStampsPerLetter" INTEGER NOT NULL DEFAULT 5;
