-- Addressing envelopes (#3722): the size of an envelope on a packing supply, and how a collection's
-- envelopes are printed. The buyer's address is stored nowhere, so nothing here holds one.
--
-- Additive: one table with its policy, two empty columns, no row touched. The previous release names its
-- columns in every statement, so it works on this schema: a supply it adds has no size, which the new code
-- reads as *not an envelope*, and it never looks at the settings.

ALTER TABLE "packing_supply"
    ADD COLUMN "envelopeWidthMm" INTEGER,
    ADD COLUMN "envelopeHeightMm" INTEGER;

ALTER TABLE "packing_supply" ADD CONSTRAINT "packing_supply_envelope_size" CHECK (
    ("envelopeWidthMm" IS NULL AND "envelopeHeightMm" IS NULL)
    OR ("envelopeWidthMm" IS NOT NULL AND "envelopeHeightMm" IS NOT NULL
        AND "envelopeHeightMm" > 0 AND "envelopeWidthMm" >= "envelopeHeightMm")
);

CREATE TABLE "envelope_settings" (
    "collectionId" TEXT NOT NULL,
    "senderAddress" TEXT,
    "senderCountry" TEXT,
    "printSender" BOOLEAN NOT NULL DEFAULT true,
    "textSize" TEXT NOT NULL DEFAULT 'normal',
    "offsetXMm" DECIMAL(4,1) NOT NULL DEFAULT 0,
    "offsetYMm" DECIMAL(4,1) NOT NULL DEFAULT 0,
    "labelSheet" TEXT NOT NULL DEFAULT '8',
    "usedLabels" INTEGER[] DEFAULT ARRAY[]::INTEGER[],

    CONSTRAINT "envelope_settings_pkey" PRIMARY KEY ("collectionId")
);

ALTER TABLE "envelope_settings" ADD CONSTRAINT "envelope_settings_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "envelope_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "envelope_settings"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
