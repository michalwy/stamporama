-- The rating the collector gave the buyer on the marketplace (#2788): `positive`, `neutral` or
-- `negative`, and when the Assistant saw it given. Nullable and additive: every existing sale reads as
-- "not rated yet", and nothing is rewritten.

ALTER TABLE "sale" ADD COLUMN "buyerRating" TEXT;
ALTER TABLE "sale" ADD COLUMN "buyerRatedAt" TIMESTAMP(3);
