-- #3271: tile reads through the provider's Message Batches API, at half price, for work nobody is
-- waiting on — a blind comparison of a model on the collector's own identified tiles, and a card's
-- waiting tiles suggested "no hurry".
--
--   ai_compare_run   one row per comparison the collector starts; its scores are summed from its reads
--   ai_batch_read    one tile read carried across batch rounds: each round is one turn of the tile
--                    read's tool loop, so the conversation is kept between rounds (pictures by
--                    reference, re-read when the next round is sent, never stored as bytes)
--
-- Checks widened so the new work can be named: `suggest_batch` as a batch and ledger purpose (a
-- no-hurry read; `compare` was allowed already), and `batched` as a tile read's status while it waits
-- in a batch. Additive: two new tables, and every row the old checks accepted the new ones accept.

CREATE TABLE "ai_compare_run" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "tileCount" INTEGER NOT NULL,
    "estimateMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ai_compare_run_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_compare_run_status_check" CHECK ("status" IN ('running', 'done', 'canceled')),
    CONSTRAINT "ai_compare_run_counts_check" CHECK ("tileCount" > 0 AND "estimateMicroUsd" >= 0)
);

CREATE INDEX "ai_compare_run_collectionId_createdAt_idx" ON "ai_compare_run"("collectionId", "createdAt");

ALTER TABLE "ai_compare_run"
    ADD CONSTRAINT "ai_compare_run_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ai_batch_read" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "runId" TEXT,
    "tileId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "turn" INTEGER NOT NULL DEFAULT 0,
    "conversation" JSONB,
    "response" JSONB,
    "batchId" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "suggestedStampIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "readout" TEXT,
    "outcome" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ai_batch_read_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_batch_read_kind_check" CHECK ("kind" IN ('compare', 'suggest_batch')),
    CONSTRAINT "ai_batch_read_status_check"
        CHECK ("status" IN ('waiting', 'sent', 'answered', 'done', 'no_answer', 'failed', 'canceled')),
    CONSTRAINT "ai_batch_read_outcome_check" CHECK ("outcome" IS NULL OR "outcome" IN ('first', 'listed', 'missed')),
    CONSTRAINT "ai_batch_read_run_check" CHECK (("kind" = 'compare') = ("runId" IS NOT NULL)),
    CONSTRAINT "ai_batch_read_counts_check" CHECK (
        "turn" >= 0 AND "inputTokens" >= 0 AND "outputTokens" >= 0 AND "cacheReadTokens" >= 0
        AND "cacheWriteTokens" >= 0 AND "costMicroUsd" >= 0
    )
);

CREATE INDEX "ai_batch_read_status_idx" ON "ai_batch_read"("status");
CREATE INDEX "ai_batch_read_runId_idx" ON "ai_batch_read"("runId");
CREATE INDEX "ai_batch_read_tileId_idx" ON "ai_batch_read"("tileId");

ALTER TABLE "ai_batch_read"
    ADD CONSTRAINT "ai_batch_read_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_batch_read"
    ADD CONSTRAINT "ai_batch_read_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "ai_compare_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_batch_read"
    ADD CONSTRAINT "ai_batch_read_tileId_fkey"
    FOREIGN KEY ("tileId") REFERENCES "scan_tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_batch" DROP CONSTRAINT "ai_batch_purpose_check";
ALTER TABLE "ai_batch" ADD CONSTRAINT "ai_batch_purpose_check"
    CHECK ("purpose" IN ('catalogue', 'compare', 'suggest_batch'));

ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_purpose_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN (
    'check', 'suggest', 'escalate', 'translate', 'message', 'lot', 'catalogue', 'phone', 'certificate', 'compare',
    'suggest_batch'
));

ALTER TABLE "scan_tile_suggestion" DROP CONSTRAINT "scan_tile_suggestion_status_check";
ALTER TABLE "scan_tile_suggestion" ADD CONSTRAINT "scan_tile_suggestion_status_check"
    CHECK ("status" IN ('queued', 'running', 'done', 'nothing', 'failed', 'paused', 'skipped', 'batched'));
