-- "Worth buying?" (#3815; ADR-0089 §18): the photos of a lot somebody offers, the stamps the AI read
-- off them, and the price asked.
--
-- Additive: four tables with their policies, one more kind of owner on a photo, one settings column with
-- a default, one more ledger purpose. No row is touched. The previous release names its columns in every
-- statement and writes no photo of a lot check, so it works on this schema; what it deletes (a condition,
-- a purchase, a stamp) sets null or cascades here.

ALTER TABLE "ai_suggestion_settings" ADD COLUMN "lotPhotoModel" TEXT NOT NULL DEFAULT 'claude-opus-5-6';

ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_purpose_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN (
    'check', 'suggest', 'escalate', 'translate', 'message', 'lot', 'catalogue', 'phone', 'certificate', 'compare',
    'suggest_batch', 'condition', 'lot_photo'
));

-- ── A lot somebody offers ──

CREATE TABLE "lot_check" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "amount" DECIMAL(12,2),
    "currency" TEXT NOT NULL,
    "conditionId" TEXT,
    "purchaseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lot_check_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lot_check_amount" CHECK ("amount" IS NULL OR "amount" >= 0)
);

CREATE INDEX "lot_check_collectionId_createdAt_idx" ON "lot_check"("collectionId", "createdAt");
CREATE INDEX "lot_check_conditionId_idx" ON "lot_check"("conditionId");
CREATE INDEX "lot_check_purchaseId_idx" ON "lot_check"("purchaseId");

ALTER TABLE "lot_check" ADD CONSTRAINT "lot_check_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check" ADD CONSTRAINT "lot_check_conditionId_fkey"
    FOREIGN KEY ("conditionId") REFERENCES "stamp_condition"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "lot_check" ADD CONSTRAINT "lot_check_purchaseId_fkey"
    FOREIGN KEY ("purchaseId") REFERENCES "purchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Its photos. A sixth owner on `photo`; the picture moves to the purchase when the lot is bought, so
--    the check's own row points at it and does not own it. ──

ALTER TABLE "photo" ADD COLUMN "lotCheckId" TEXT;
ALTER TABLE "photo" DROP CONSTRAINT "photo_owner_xor";
ALTER TABLE "photo" ADD CONSTRAINT "photo_owner_xor"
    CHECK (num_nonnulls("itemId", "stampId", "offerId", "tileId", "purchaseId", "lotCheckId") = 1);
CREATE INDEX "photo_lotCheckId_idx" ON "photo"("lotCheckId");
-- The cascade drops the rows with the check; the bytes are deleted by the code that deletes it.
ALTER TABLE "photo" ADD CONSTRAINT "photo_lotCheckId_fkey"
    FOREIGN KEY ("lotCheckId") REFERENCES "lot_check"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "lot_check_photo" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "photoId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'reading',
    "message" TEXT,
    "model" TEXT,
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "lot_check_photo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lot_check_photo_status" CHECK ("status" IN ('reading', 'done', 'no_answer', 'failed'))
);

CREATE UNIQUE INDEX "lot_check_photo_photoId_key" ON "lot_check_photo"("photoId");
CREATE INDEX "lot_check_photo_checkId_position_idx" ON "lot_check_photo"("checkId", "position");
CREATE INDEX "lot_check_photo_collectionId_idx" ON "lot_check_photo"("collectionId");
CREATE INDEX "lot_check_photo_status_idx" ON "lot_check_photo"("status");

ALTER TABLE "lot_check_photo" ADD CONSTRAINT "lot_check_photo_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check_photo" ADD CONSTRAINT "lot_check_photo_checkId_fkey"
    FOREIGN KEY ("checkId") REFERENCES "lot_check"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check_photo" ADD CONSTRAINT "lot_check_photo_photoId_fkey"
    FOREIGN KEY ("photoId") REFERENCES "photo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── The stamps on a photo: what the picture says, and the catalogue's stamp it is taken for. ──

CREATE TABLE "lot_check_stamp" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "checkPhotoId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "area" TEXT,
    "value" TEXT,
    "year" INTEGER,
    "overprint" TEXT,
    "design" TEXT,
    "colour" TEXT,
    "catalogNumber" TEXT,
    "postmark" TEXT NOT NULL DEFAULT 'unclear',
    "sure" BOOLEAN NOT NULL DEFAULT false,
    "doubt" TEXT,
    "stampId" TEXT,
    "chosenByHand" BOOLEAN NOT NULL DEFAULT false,
    "countedApart" BOOLEAN NOT NULL DEFAULT false,
    "leftOut" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "lot_check_stamp_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lot_check_stamp_postmark" CHECK ("postmark" IN ('seen', 'none', 'unclear'))
);

CREATE INDEX "lot_check_stamp_checkPhotoId_position_idx" ON "lot_check_stamp"("checkPhotoId", "position");
CREATE INDEX "lot_check_stamp_collectionId_idx" ON "lot_check_stamp"("collectionId");
CREATE INDEX "lot_check_stamp_stampId_idx" ON "lot_check_stamp"("stampId");

ALTER TABLE "lot_check_stamp" ADD CONSTRAINT "lot_check_stamp_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check_stamp" ADD CONSTRAINT "lot_check_stamp_checkPhotoId_fkey"
    FOREIGN KEY ("checkPhotoId") REFERENCES "lot_check_photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check_stamp" ADD CONSTRAINT "lot_check_stamp_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The other stamps it may be: what the photo cannot tell from the one it is taken for, or what it could
-- be while it is taken for none.
CREATE TABLE "lot_check_candidate" (
    "entryId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "lot_check_candidate_pkey" PRIMARY KEY ("entryId", "stampId")
);

CREATE INDEX "lot_check_candidate_stampId_idx" ON "lot_check_candidate"("stampId");

ALTER TABLE "lot_check_candidate" ADD CONSTRAINT "lot_check_candidate_entryId_fkey"
    FOREIGN KEY ("entryId") REFERENCES "lot_check_stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lot_check_candidate" ADD CONSTRAINT "lot_check_candidate_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "lot_check" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "lot_check"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

ALTER TABLE "lot_check_photo" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "lot_check_photo"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
-- The worker finds the photos that wait to be read, whichever collection they are of.
CREATE POLICY "background_work" ON "lot_check_photo" FOR SELECT
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');

ALTER TABLE "lot_check_stamp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "lot_check_stamp"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

ALTER TABLE "lot_check_candidate" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "lot_check_candidate"
    USING (EXISTS (SELECT 1 FROM "lot_check_stamp" p WHERE p."id" = "lot_check_candidate"."entryId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "lot_check_stamp" p WHERE p."id" = "lot_check_candidate"."entryId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));

-- A photo is its owner's, and a lot check is one more.
ALTER POLICY "collection_scope" ON "photo"
    USING (("itemId" IS NOT NULL AND EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("stampId" IS NOT NULL AND EXISTS (SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("tileId" IS NOT NULL AND EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("offerId" IS NOT NULL AND EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("purchaseId" IS NOT NULL AND EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("lotCheckId" IS NOT NULL AND EXISTS (SELECT 1 FROM "lot_check" p WHERE p."id" = "photo"."lotCheckId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true)))))
    WITH CHECK (("itemId" IS NOT NULL AND EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("stampId" IS NOT NULL AND EXISTS (SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("tileId" IS NOT NULL AND EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("offerId" IS NOT NULL AND EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("purchaseId" IS NOT NULL AND EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("lotCheckId" IS NOT NULL AND EXISTS (SELECT 1 FROM "lot_check" p WHERE p."id" = "photo"."lotCheckId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true)))));
