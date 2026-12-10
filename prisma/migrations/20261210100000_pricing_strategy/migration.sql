-- Pricing strategies (#2950, #2951): the decision procedures a collector builds to price offers,
-- each a named document per collection, at most one of them the default. Additive: a new table,
-- nothing backfilled, nothing rewritten — no offer's price changes by this migration, and none ever
-- changes by a strategy until the collector applies one.

CREATE TABLE "pricing_strategy" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pricing_strategy_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pricing_strategy_collectionId_name_key" ON "pricing_strategy"("collectionId", "name");

ALTER TABLE "pricing_strategy" ADD CONSTRAINT "pricing_strategy_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
