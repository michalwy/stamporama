-- AI work a press starts waits in the database for the process that does the work, instead of running in
-- the one that answered the press (#3452; ADR-0094 §8).
--
-- Additive: one new table, new columns that may be empty or have a default, one `CHECK` widened and one
-- column that may now be empty. The previous release writes none of the new values: a batch it sends has
-- the provider's id from the start, and it looks only at batches that are `in_progress`.

-- A catalogue fill being prepared (#3265), which was a map in the memory of one process. `stampIds` are
-- the stamps still to be sent: a batch takes its own out as it is recorded.
CREATE TABLE "ai_catalogue_fill_run" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'preparing',
    "stampIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "total" INTEGER NOT NULL,
    "done" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ai_catalogue_fill_run_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_catalogue_fill_run_status_check" CHECK ("status" IN ('preparing', 'sent', 'failed', 'canceled')),
    CONSTRAINT "ai_catalogue_fill_run_counts_check" CHECK ("total" > 0 AND "done" >= 0)
);

CREATE INDEX "ai_catalogue_fill_run_collectionId_createdAt_idx" ON "ai_catalogue_fill_run"("collectionId", "createdAt");
CREATE INDEX "ai_catalogue_fill_run_status_idx" ON "ai_catalogue_fill_run"("status");
-- A collection has one run being prepared at a time, whichever process each press reached.
CREATE UNIQUE INDEX "ai_catalogue_fill_run_one_preparing_key" ON "ai_catalogue_fill_run"("collectionId") WHERE "status" = 'preparing';

ALTER TABLE "ai_catalogue_fill_run" ADD CONSTRAINT "ai_catalogue_fill_run_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A batch is recorded before it is sent (`sending`), and has the provider's id once the provider has
-- answered. `requestIds` are the ids of its requests, by which one whose answer was lost is recognised.
ALTER TABLE "ai_batch" ALTER COLUMN "providerBatchId" DROP NOT NULL;
ALTER TABLE "ai_batch" ADD COLUMN "requestIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ai_batch" ADD COLUMN "runId" TEXT;
ALTER TABLE "ai_batch" DROP CONSTRAINT "ai_batch_status_check";
ALTER TABLE "ai_batch" ADD CONSTRAINT "ai_batch_status_check"
    CHECK ("status" IN ('sending', 'in_progress', 'collected', 'failed', 'canceled'));
ALTER TABLE "ai_batch" ADD CONSTRAINT "ai_batch_provider_id_check"
    CHECK ("providerBatchId" IS NOT NULL OR "status" IN ('sending', 'failed'));

CREATE INDEX "ai_batch_runId_idx" ON "ai_batch"("runId");

ALTER TABLE "ai_batch" ADD CONSTRAINT "ai_batch_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "ai_catalogue_fill_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A read whose round could not go out is left alone until then.
ALTER TABLE "ai_batch_read" ADD COLUMN "notBefore" TIMESTAMP(3);

-- A photo taken on the phone waits with its picture, which is staged like an unsaved upload.
-- `startedAt` is when a process began to read it, empty while it waits.
ALTER TABLE "ai_photo_read" ADD COLUMN "uploadId" TEXT;
ALTER TABLE "ai_photo_read" ADD COLUMN "startedAt" TIMESTAMP(3);
ALTER TABLE "ai_photo_read" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "ai_photo_read_uploadId_key" ON "ai_photo_read"("uploadId");

ALTER TABLE "ai_photo_read" ADD CONSTRAINT "ai_photo_read_uploadId_fkey"
    FOREIGN KEY ("uploadId") REFERENCES "photo_upload"("id") ON DELETE SET NULL ON UPDATE CASCADE;
