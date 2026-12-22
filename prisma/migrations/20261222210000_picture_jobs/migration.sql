-- Work on pictures that a request asks for and the background work does (#3577): an uploaded photo made
-- into its two sizes, a cut proposed, taken or turned. The row is the queue and what the page asks about.
--
-- Additive: one new table. The previous release neither reads nor writes it.

CREATE TABLE "picture_job" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "input" JSONB NOT NULL,
    "uploadId" TEXT,
    "result" JSONB,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "picture_job_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "picture_job_status_check" CHECK ("status" IN ('queued', 'running', 'done', 'failed'))
);

CREATE UNIQUE INDEX "picture_job_uploadId_key" ON "picture_job"("uploadId");
CREATE INDEX "picture_job_collectionId_createdAt_idx" ON "picture_job"("collectionId", "createdAt");
CREATE INDEX "picture_job_status_idx" ON "picture_job"("status");

ALTER TABLE "picture_job" ADD CONSTRAINT "picture_job_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "picture_job" ADD CONSTRAINT "picture_job_uploadId_fkey"
    FOREIGN KEY ("uploadId") REFERENCES "photo_upload"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "picture_job" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "picture_job"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- The jobs that wait are found in every collection. Doing one is then done acting for its collection.
CREATE POLICY "background_work" ON "picture_job" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');
