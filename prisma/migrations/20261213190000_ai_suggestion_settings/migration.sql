-- AI suggestions for card-scan tiles (#3180; ADR-0089): the collection's settings, holding the
-- collector's own Anthropic API key sealed, and the ledger of what the provider was paid for.
--
-- Additive: two new tables. Nothing existing is backfilled, rewritten or dropped. Without a row in
-- `ai_suggestion_settings` the feature is off and the app behaves exactly as before.

CREATE TABLE "ai_suggestion_settings" (
    "collectionId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "apiKeySealed" TEXT,
    "keyAddedAt" TIMESTAMP(3),
    "keyWorkedAt" TIMESTAMP(3),
    "keyProblem" TEXT,
    "keyProblemAt" TIMESTAMP(3),
    "model" TEXT NOT NULL DEFAULT 'claude-haiku-5-5',
    "runWhen" TEXT NOT NULL DEFAULT 'after_cut',
    "monthlyLimitCents" INTEGER NOT NULL DEFAULT 500,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_suggestion_settings_pkey" PRIMARY KEY ("collectionId"),
    CONSTRAINT "ai_suggestion_settings_run_when_check" CHECK ("runWhen" IN ('after_cut', 'on_demand')),
    CONSTRAINT "ai_suggestion_settings_key_problem_check" CHECK ("keyProblem" IS NULL OR "keyProblem" IN ('refused', 'billing')),
    CONSTRAINT "ai_suggestion_settings_limit_check" CHECK ("monthlyLimitCents" >= 0)
);

ALTER TABLE "ai_suggestion_settings" ADD CONSTRAINT "ai_suggestion_settings_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One row per billed call: a key check, or one tile read with all its turns summed.
CREATE TABLE "ai_usage" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purpose" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL,
    "tileId" TEXT,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN ('check', 'suggest')),
    CONSTRAINT "ai_usage_cost_check" CHECK ("costMicroUsd" >= 0)
);

-- The month's spend is summed over this on every tile, before the call.
CREATE INDEX "ai_usage_collectionId_createdAt_idx" ON "ai_usage"("collectionId", "createdAt");
CREATE INDEX "ai_usage_tileId_idx" ON "ai_usage"("tileId");

ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Money spent stays spent when the tile is discarded or its card scans are deleted.
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_tileId_fkey"
    FOREIGN KEY ("tileId") REFERENCES "scan_tile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
