-- The seller's lock on the buyer's copy choice (#2802): the link keeps working, the buyer still sees
-- what they picked, and no new pick is taken while this is set. Null is unlocked, which every
-- existing link is. Additive and nullable: nothing to backfill, nothing rewritten.
ALTER TABLE "sale_share_token" ADD COLUMN "choiceLockedAt" TIMESTAMP(3);
