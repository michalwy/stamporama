-- AI catalogue fill (#3265; ADR-0089 §12): proposals for a stamp's empty fields read off its catalogue
-- photo, sent through the provider's Message Batches API. Additive only: two new tables and two new
-- columns on `stamp`; nothing existing is changed, rewritten or dropped.
--
--   stamp.inscriptions      what is printed on the stamp, as printed (a text attribute beside
--                           `denomination`; null for every existing stamp)
--   stamp.aiFilledFields    which fields an accepted AI proposal wrote (empty for every existing stamp)
--   ai_batch                one row per provider batch, polled by the in-process worker
--   ai_catalogue_proposal   one row per stamp read in a batch, accepted field by field or rejected

ALTER TABLE "stamp" ADD COLUMN "inscriptions" TEXT;
ALTER TABLE "stamp" ADD COLUMN "aiFilledFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "ai_batch" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "providerBatchId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "requestCount" INTEGER NOT NULL,
    "succeeded" INTEGER NOT NULL DEFAULT 0,
    "errored" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "collectedAt" TIMESTAMP(3),

    CONSTRAINT "ai_batch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_batch_purpose_check" CHECK ("purpose" IN ('catalogue', 'compare')),
    CONSTRAINT "ai_batch_status_check" CHECK ("status" IN ('in_progress', 'collected', 'failed', 'canceled')),
    CONSTRAINT "ai_batch_counts_check" CHECK ("requestCount" > 0 AND "succeeded" >= 0 AND "errored" >= 0 AND "costMicroUsd" >= 0)
);

CREATE TABLE "ai_catalogue_proposal" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "denomination" TEXT,
    "colorId" TEXT,
    "name" TEXT,
    "inscriptions" TEXT,
    "readout" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "ai_catalogue_proposal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_catalogue_proposal_status_check" CHECK ("status" IN ('pending', 'accepted', 'rejected'))
);

CREATE UNIQUE INDEX "ai_batch_providerBatchId_key" ON "ai_batch"("providerBatchId");
CREATE INDEX "ai_batch_status_idx" ON "ai_batch"("status");
CREATE INDEX "ai_batch_collectionId_createdAt_idx" ON "ai_batch"("collectionId", "createdAt");
CREATE INDEX "ai_catalogue_proposal_collectionId_status_idx" ON "ai_catalogue_proposal"("collectionId", "status");
CREATE INDEX "ai_catalogue_proposal_stampId_idx" ON "ai_catalogue_proposal"("stampId");
CREATE UNIQUE INDEX "ai_catalogue_proposal_batchId_stampId_key" ON "ai_catalogue_proposal"("batchId", "stampId");

ALTER TABLE "ai_batch" ADD CONSTRAINT "ai_batch_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_catalogue_proposal" ADD CONSTRAINT "ai_catalogue_proposal_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_catalogue_proposal" ADD CONSTRAINT "ai_catalogue_proposal_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ai_batch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_catalogue_proposal" ADD CONSTRAINT "ai_catalogue_proposal_stampId_fkey" FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_catalogue_proposal" ADD CONSTRAINT "ai_catalogue_proposal_colorId_fkey" FOREIGN KEY ("colorId") REFERENCES "stamp_color"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A field an accepted AI proposal wrote stops being the AI's once anybody changes it — the form, the
-- assistant, a bulk edit, an import. Kept by the database rather than by each writer, as
-- `searchName` is (#3274): a write that sets `aiFilledFields` itself (accepting a proposal) is left
-- alone; any other write that changes one of the four values takes its mark off.
CREATE FUNCTION "stamp_ai_filled_after_edit"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF cardinality(OLD."aiFilledFields") > 0 AND NEW."aiFilledFields" = OLD."aiFilledFields" THEN
    IF NEW."name" IS DISTINCT FROM OLD."name" THEN
      NEW."aiFilledFields" := array_remove(NEW."aiFilledFields", 'name');
    END IF;
    IF NEW."denomination" IS DISTINCT FROM OLD."denomination" THEN
      NEW."aiFilledFields" := array_remove(NEW."aiFilledFields", 'denomination');
    END IF;
    IF NEW."colorId" IS DISTINCT FROM OLD."colorId" THEN
      NEW."aiFilledFields" := array_remove(NEW."aiFilledFields", 'color');
    END IF;
    IF NEW."inscriptions" IS DISTINCT FROM OLD."inscriptions" THEN
      NEW."aiFilledFields" := array_remove(NEW."aiFilledFields", 'inscriptions');
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "stamp_ai_filled_after_edit" BEFORE UPDATE ON "stamp"
  FOR EACH ROW EXECUTE FUNCTION "stamp_ai_filled_after_edit"();
