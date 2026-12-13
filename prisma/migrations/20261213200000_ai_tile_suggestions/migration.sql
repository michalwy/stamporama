-- The AI shortlist for card-scan tiles (#3181; ADR-0089): where a shortlist row came from, the
-- per-tile read the worker queues and the dialog shows, and the stamps the collector ruled out.
--
-- Additive: three new columns with defaults on `scan_tile_candidate` (every existing row reads as
-- the collector's own, `manual`, as it was), one nullable column on `ai_usage`, and two new tables.
-- Nothing is rewritten or dropped.

ALTER TABLE "scan_tile_candidate"
    ADD COLUMN "source" TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN "rank" INTEGER,
    ADD COLUMN "likelihood" TEXT,
    ADD COLUMN "reason" TEXT;

ALTER TABLE "scan_tile_candidate"
    ADD CONSTRAINT "scan_tile_candidate_source_check" CHECK ("source" IN ('manual', 'ai')),
    ADD CONSTRAINT "scan_tile_candidate_likelihood_check"
        CHECK ("likelihood" IS NULL OR "likelihood" IN ('most_likely', 'possible', 'less_likely'));

CREATE TABLE "scan_tile_suggestion" (
    "tileId" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "blockedReason" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'cut',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notBefore" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "readout" TEXT,
    "error" TEXT,
    "suggestedStampIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "scan_tile_suggestion_pkey" PRIMARY KEY ("tileId"),
    CONSTRAINT "scan_tile_suggestion_status_check"
        CHECK ("status" IN ('queued', 'running', 'done', 'nothing', 'failed', 'paused', 'skipped')),
    CONSTRAINT "scan_tile_suggestion_trigger_check" CHECK ("trigger" IN ('cut', 'asked', 'card'))
);

-- The worker's claim: the highest priority, then the oldest, among the queued.
CREATE INDEX "scan_tile_suggestion_status_priority_queuedAt_idx"
    ON "scan_tile_suggestion"("status", "priority", "queuedAt");
CREATE INDEX "scan_tile_suggestion_collectionId_status_idx"
    ON "scan_tile_suggestion"("collectionId", "status");

ALTER TABLE "scan_tile_suggestion" ADD CONSTRAINT "scan_tile_suggestion_tileId_fkey"
    FOREIGN KEY ("tileId") REFERENCES "scan_tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scan_tile_suggestion" ADD CONSTRAINT "scan_tile_suggestion_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "scan_tile_ruled_out" (
    "tileId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scan_tile_ruled_out_pkey" PRIMARY KEY ("tileId", "stampId")
);

CREATE INDEX "scan_tile_ruled_out_stampId_idx" ON "scan_tile_ruled_out"("stampId");

ALTER TABLE "scan_tile_ruled_out" ADD CONSTRAINT "scan_tile_ruled_out_tileId_fkey"
    FOREIGN KEY ("tileId") REFERENCES "scan_tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scan_tile_ruled_out" ADD CONSTRAINT "scan_tile_ruled_out_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- How the collector's identification compared with a tile read (#3182), on the ledger row of that
-- read so the hit rate outlives the tile when card scans are deleted.
ALTER TABLE "ai_usage" ADD COLUMN "outcome" TEXT;
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_outcome_check"
    CHECK ("outcome" IS NULL OR "outcome" IN ('first', 'listed', 'missed'));
