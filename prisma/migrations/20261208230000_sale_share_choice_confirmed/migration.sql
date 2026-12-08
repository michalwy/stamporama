-- The buyer's own confirmation of their copy choice (#2910): the buyer marks the choice as final so
-- the seller can pack without waiting for the link's expiry. It closes the choice the way the
-- seller's lock does (`choiceLockedAt` is set with it). Null is not confirmed, which every existing
-- link is. Additive and nullable: nothing to backfill, nothing rewritten.
ALTER TABLE "sale_share_token" ADD COLUMN "choiceConfirmedAt" TIMESTAMP(3);
