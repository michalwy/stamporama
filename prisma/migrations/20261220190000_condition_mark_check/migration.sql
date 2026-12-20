-- The AI checks the collector's condition marks on scan tiles (#3425; ADR-0089 §17).
--
-- The AI never grades a piece. It says what it sees on a tile (a postmark, a piece of cover, a
-- perfin, gum and a hinge on the back), and plain code compares that with what the marked condition
-- says about the piece. So each condition says it here, one expectation per trait, and each tile
-- keeps what was seen on it.
--
-- Additive: new columns with defaults, one new table, two CHECKs widened. Nothing is dropped and no
-- existing row is rewritten (every new column's default is "says nothing").

-- What a condition says about the piece. `any` says nothing about the trait, so it can never
-- contradict what is seen: every condition starts there, and the collector (or Fill from names)
-- sets the ones that matter.
ALTER TABLE "stamp_condition"
    ADD COLUMN "expectPostmark" TEXT NOT NULL DEFAULT 'any',
    ADD COLUMN "expectOnPiece" TEXT NOT NULL DEFAULT 'any',
    ADD COLUMN "expectPerfin" TEXT NOT NULL DEFAULT 'any',
    ADD COLUMN "expectGum" TEXT NOT NULL DEFAULT 'any',
    ADD COLUMN "expectHinge" TEXT NOT NULL DEFAULT 'any',
    ADD COLUMN "expectFromNames" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "stamp_condition" ADD CONSTRAINT "stamp_condition_expectPostmark_check"
    CHECK ("expectPostmark" IN ('any', 'present', 'none'));
ALTER TABLE "stamp_condition" ADD CONSTRAINT "stamp_condition_expectOnPiece_check"
    CHECK ("expectOnPiece" IN ('any', 'no', 'piece', 'cover'));
ALTER TABLE "stamp_condition" ADD CONSTRAINT "stamp_condition_expectPerfin_check"
    CHECK ("expectPerfin" IN ('any', 'present', 'none'));
ALTER TABLE "stamp_condition" ADD CONSTRAINT "stamp_condition_expectGum_check"
    CHECK ("expectGum" IN ('any', 'present', 'none'));
ALTER TABLE "stamp_condition" ADD CONSTRAINT "stamp_condition_expectHinge_check"
    CHECK ("expectHinge" IN ('any', 'present', 'none'));

-- The check's switches. On with the feature, Sonnet before a red frame, the weaker (amber) cases
-- off, and the back sent when it is scanned: the owner's choice C of 2026-12-20.
ALTER TABLE "ai_suggestion_settings"
    ADD COLUMN "checkConditionMarks" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "conditionAskSonnet" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "conditionShowWeaker" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "conditionSendBack" BOOLEAN NOT NULL DEFAULT true;

-- What was seen on a tile, and the queue row the worker claims to see it. One per tile. Each side's
-- read is kept with the picture it was made of, so a side cut again or turned is read again.
CREATE TABLE "scan_tile_condition_read" (
    "tileId" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "blockedReason" TEXT,
    "error" TEXT,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notBefore" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "front" JSONB,
    "frontSecond" JSONB,
    "back" JSONB,
    "backSecond" JSONB,
    "dismissed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "scan_tile_condition_read_pkey" PRIMARY KEY ("tileId"),
    CONSTRAINT "scan_tile_condition_read_status_check"
        CHECK ("status" IN ('queued', 'running', 'done', 'failed', 'paused', 'skipped'))
);

CREATE INDEX "scan_tile_condition_read_status_queuedAt_idx"
    ON "scan_tile_condition_read"("status", "queuedAt");
CREATE INDEX "scan_tile_condition_read_collectionId_status_idx"
    ON "scan_tile_condition_read"("collectionId", "status");

ALTER TABLE "scan_tile_condition_read" ADD CONSTRAINT "scan_tile_condition_read_tileId_fkey"
    FOREIGN KEY ("tileId") REFERENCES "scan_tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scan_tile_condition_read" ADD CONSTRAINT "scan_tile_condition_read_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The ledger: a condition read (and Fill from names) is billed under its own purpose, and a flag the
-- collector resolved is scored on it — the mark changed, or "Mark is right" — for the flag precision.
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_purpose_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN (
    'check', 'suggest', 'escalate', 'translate', 'message', 'lot', 'catalogue', 'phone', 'certificate', 'compare',
    'suggest_batch', 'condition'
));
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_outcome_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_outcome_check"
    CHECK ("outcome" IS NULL OR "outcome" IN ('first', 'listed', 'missed', 'changed', 'kept'));
