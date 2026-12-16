-- "What stamp is this?" on the phone (#3267; ADR-0089 §13): a photo read by the AI with the tile
-- read's tools into a shortlist, kept so the result survives a reload. Additive only: two new tables;
-- nothing existing is changed, rewritten or dropped.

CREATE TABLE "ai_photo_read" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'reading',
    "readout" TEXT,
    "message" TEXT,
    "hint" TEXT,
    "model" TEXT,
    "thumbnail" BYTEA,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ai_photo_read_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_photo_read_status_check" CHECK ("status" IN ('reading', 'done', 'no_answer', 'failed')),
    CONSTRAINT "ai_photo_read_cost_check" CHECK ("costMicroUsd" >= 0)
);

CREATE TABLE "ai_photo_read_candidate" (
    "readId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "likelihood" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "ai_photo_read_candidate_pkey" PRIMARY KEY ("readId", "stampId")
);

CREATE INDEX "ai_photo_read_collectionId_createdAt_idx" ON "ai_photo_read"("collectionId", "createdAt");
CREATE INDEX "ai_photo_read_candidate_stampId_idx" ON "ai_photo_read_candidate"("stampId");

ALTER TABLE "ai_photo_read" ADD CONSTRAINT "ai_photo_read_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_photo_read_candidate" ADD CONSTRAINT "ai_photo_read_candidate_readId_fkey" FOREIGN KEY ("readId") REFERENCES "ai_photo_read"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_photo_read_candidate" ADD CONSTRAINT "ai_photo_read_candidate_stampId_fkey" FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
