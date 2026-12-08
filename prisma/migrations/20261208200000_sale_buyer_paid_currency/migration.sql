-- The total the buyer paid can be in a currency of its own (#2888; the owner's decision of
-- 2026-12-08): an offer priced in EUR on Colnect is often paid by a transfer in PLN.
--
--   sale.buyerPaidCurrency        the currency of `buyerPaidTotal`; null = the sale's own currency,
--                                 which is how every existing sale reads
--   sale.buyerPaidFxRateToBase    that currency's base rate, frozen when the total is saved, like
--                                 `shippingFxRateToBase` (#206); null when it is the base or no rate
--                                 is known
--
-- Additive: no existing row is rewritten.
ALTER TABLE "sale" ADD COLUMN "buyerPaidCurrency" TEXT;
ALTER TABLE "sale" ADD COLUMN "buyerPaidFxRateToBase" DECIMAL(65,30);
