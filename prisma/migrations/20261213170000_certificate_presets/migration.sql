-- Certificate requirement sets (#3171): a certificate ladder defined once and named by goals.
--
-- Additive: two new tables and one new nullable column. Nothing is backfilled, rewritten or dropped:
-- every existing goal keeps its own `collecting_goal_cert_step` rows and reads them as before.

CREATE TABLE "certificate_preset" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_preset_pkey" PRIMARY KEY ("id")
);

-- The goal editor's picker names them.
CREATE UNIQUE INDEX "certificate_preset_collectionId_name_key"
    ON "certificate_preset"("collectionId", "name");
CREATE INDEX "certificate_preset_collectionId_sortOrder_idx"
    ON "certificate_preset"("collectionId", "sortOrder");

ALTER TABLE "certificate_preset" ADD CONSTRAINT "certificate_preset_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A row of a set's ladder, the shape of `collecting_goal_cert_step`.
CREATE TABLE "certificate_preset_step" (
    "id" TEXT NOT NULL,
    "presetId" TEXT NOT NULL,
    "minValue" DECIMAL(10,2) NOT NULL,
    "certificateStatusId" TEXT NOT NULL,

    CONSTRAINT "certificate_preset_step_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "certificate_preset_step_min_value_check" CHECK ("minValue" >= 0)
);

CREATE UNIQUE INDEX "certificate_preset_step_unique"
    ON "certificate_preset_step"("presetId", "minValue", "certificateStatusId");
CREATE INDEX "certificate_preset_step_certificateStatusId_idx"
    ON "certificate_preset_step"("certificateStatusId");

ALTER TABLE "certificate_preset_step" ADD CONSTRAINT "certificate_preset_step_presetId_fkey"
    FOREIGN KEY ("presetId") REFERENCES "certificate_preset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "certificate_preset_step" ADD CONSTRAINT "certificate_preset_step_certificateStatusId_fkey"
    FOREIGN KEY ("certificateStatusId") REFERENCES "certificate_status"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The goal names a set, or none (its own rows, possibly none). NO ACTION: a set in use is not deleted.
ALTER TABLE "collecting_goal" ADD COLUMN "certPresetId" TEXT;
CREATE INDEX "collecting_goal_certPresetId_idx" ON "collecting_goal"("certPresetId");
ALTER TABLE "collecting_goal" ADD CONSTRAINT "collecting_goal_certPresetId_fkey"
    FOREIGN KEY ("certPresetId") REFERENCES "certificate_preset"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
