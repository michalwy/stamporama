-- A default expiry for the buyer's copy-choice link, per sales platform (#2893; the owner's
-- decision of 2026-12-08): how many hours a new link on a sale on this platform runs. The seller's
-- dialog prefills its *Expires* field from it; nothing is seeded or rewritten.
--
--   platform.buyerLinkExpiryHours   whole hours, positive when set; null = no default (a new link
--                                   starts with no expiry, which is how every platform reads today)
--
-- Additive: no existing row is rewritten.
ALTER TABLE "platform" ADD COLUMN "buyerLinkExpiryHours" INTEGER;
ALTER TABLE "platform" ADD CONSTRAINT "platform_buyer_link_expiry_positive"
  CHECK ("buyerLinkExpiryHours" IS NULL OR "buyerLinkExpiryHours" > 0);
