-- Price review of live Colnect listings (#3046, the owner 2026-12-12). Additive: new nullable
-- columns, one column with a default, one foreign key that only ever nulls itself, and backfills of
-- the new columns only. No existing value is changed or removed.

-- When an offer's stated figure last changed. Existing offers: the listing date, else the creation
-- date (the owner's rule) — the day the price on the listing was last known to be set.
ALTER TABLE "offer" ADD COLUMN "priceSetAt" TIMESTAMP(3);
ALTER TABLE "offer" ADD COLUMN "priceReviewedAt" TIMESTAMP(3);
ALTER TABLE "offer" ADD COLUMN "pricingStrategyId" TEXT;
UPDATE "offer" SET "priceSetAt" = COALESCE("listingDate"::timestamp, "createdAt");

CREATE INDEX "offer_pricingStrategyId_idx" ON "offer"("pricingStrategyId");
ALTER TABLE "offer" ADD CONSTRAINT "offer_pricingStrategyId_fkey" FOREIGN KEY ("pricingStrategyId") REFERENCES "pricing_strategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- When a strategy's rules last changed. Existing strategies: their last update. No offer points at
-- one yet, so none becomes due by this.
ALTER TABLE "pricing_strategy" ADD COLUMN "definitionChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "pricing_strategy" SET "definitionChangedAt" = "updatedAt";

-- The platform's review period and significance threshold; null on every platform, so review is
-- off until the collector sets a period.
ALTER TABLE "platform" ADD COLUMN "priceReviewDays" INTEGER;
ALTER TABLE "platform" ADD COLUMN "priceReviewThresholdPct" DECIMAL(5,2);
ALTER TABLE "platform" ADD CONSTRAINT "platform_price_review_days_positive" CHECK ("priceReviewDays" IS NULL OR "priceReviewDays" > 0);
ALTER TABLE "platform" ADD CONSTRAINT "platform_price_review_threshold_range" CHECK ("priceReviewThresholdPct" IS NULL OR ("priceReviewThresholdPct" >= 0 AND "priceReviewThresholdPct" <= 100));
