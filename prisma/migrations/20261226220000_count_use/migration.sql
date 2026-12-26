-- A switch in each collection for the counting of how features are used (#3685; ADR-0103).
--
-- Additive: one column with a default, no row is touched and no policy changes. The previous release names its
-- columns in every statement, so it goes on as before.
--
-- On at the start, in the collections that exist too: it matters only where the installation counts use at all,
-- which nobody's does until its administrator says so.
ALTER TABLE "collection" ADD COLUMN "countUse" BOOLEAN NOT NULL DEFAULT true;
