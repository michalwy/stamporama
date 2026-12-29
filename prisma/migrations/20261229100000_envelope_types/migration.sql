-- Arranging the addresses on an envelope (#3744): the country in one language or two, the priority mark, and
-- settings of an envelope's own size over the common ones.
--
-- Additive: columns with a default, and one table with its policy; no row is touched. The previous release
-- names its columns in every statement, so it works on this schema: a row it writes gets the defaults, and it
-- never looks at the new table.

ALTER TABLE "envelope_settings"
    ADD COLUMN "countryInTwoLanguages" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "priorityMark" TEXT NOT NULL DEFAULT 'service',
    ADD COLUMN "priorityLeftMm" DECIMAL(4,1) NOT NULL DEFAULT 10,
    ADD COLUMN "priorityTopMm" DECIMAL(4,1) NOT NULL DEFAULT 45;

ALTER TABLE "carrier_service" ADD COLUMN "priority" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "envelope_type_settings" (
    "collectionId" TEXT NOT NULL,
    "widthMm" INTEGER NOT NULL,
    "heightMm" INTEGER NOT NULL,
    "printSender" BOOLEAN,
    "textSize" TEXT,
    "senderTextSize" TEXT,
    "countryInTwoLanguages" BOOLEAN,
    "priorityMark" TEXT,
    "recipientRightMm" DECIMAL(4,1),
    "recipientBottomMm" DECIMAL(4,1),
    "senderLeftMm" DECIMAL(4,1),
    "senderTopMm" DECIMAL(4,1),
    "priorityLeftMm" DECIMAL(4,1),
    "priorityTopMm" DECIMAL(4,1),
    "offsetXMm" DECIMAL(4,1),
    "offsetYMm" DECIMAL(4,1),

    CONSTRAINT "envelope_type_settings_pkey" PRIMARY KEY ("collectionId", "widthMm", "heightMm")
);

ALTER TABLE "envelope_type_settings" ADD CONSTRAINT "envelope_type_settings_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "envelope_type_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "envelope_type_settings"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
