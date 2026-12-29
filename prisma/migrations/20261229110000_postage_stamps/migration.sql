-- Postage stamps for franking letters (#3746): which the collector has and how many, what is stuck on a
-- sale's letter, and which carrier services take stamps.
--
-- Additive: two columns with a default or nullable, and three tables with their policies; no row is
-- touched. The previous release names its columns in every statement, so it works on this schema: a service
-- it writes takes no stamps, and it never looks at the new tables. It deletes a carrier service or a sale as
-- it did, because the keys onto those two set null and cascade.

-- Whether a letter sent by the service is franked with stamps, and where it goes. Null: it takes none.
ALTER TABLE "carrier_service" ADD COLUMN "stampLetter" TEXT;
ALTER TABLE "carrier_service" ADD CONSTRAINT "carrier_service_stamp_letter"
    CHECK ("stampLetter" IS NULL OR "stampLetter" IN ('domestic', 'abroad'));

-- A stamp that lasts fewer weeks than this is running low (#3747).
ALTER TABLE "collection" ADD COLUMN "postageStampWarnWeeks" INTEGER NOT NULL DEFAULT 4;

CREATE TABLE "postage_stamp" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "mark" TEXT,
    "value" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "serviceId" TEXT,
    "abroad" BOOLEAN NOT NULL DEFAULT false,
    "onHand" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "postage_stamp_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "postage_stamp_value" CHECK ("value" > 0),
    CONSTRAINT "postage_stamp_on_hand" CHECK ("onHand" >= 0),
    -- Only a stamp without a printed value follows a rate, or has to be allowed on letters abroad.
    CONSTRAINT "postage_stamp_printed" CHECK ("mark" IS NOT NULL OR ("serviceId" IS NULL AND NOT "abroad"))
);

CREATE INDEX "postage_stamp_collectionId_idx" ON "postage_stamp"("collectionId");
CREATE INDEX "postage_stamp_serviceId_idx" ON "postage_stamp"("serviceId");
-- One row per printed value and per mark; partial, so only this migration says them.
CREATE UNIQUE INDEX "postage_stamp_printed_key" ON "postage_stamp"("collectionId", "currency", "value") WHERE "mark" IS NULL;
CREATE UNIQUE INDEX "postage_stamp_mark_key" ON "postage_stamp"("collectionId", lower("mark")) WHERE "mark" IS NOT NULL;

ALTER TABLE "postage_stamp" ADD CONSTRAINT "postage_stamp_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "postage_stamp" ADD CONSTRAINT "postage_stamp_serviceId_fkey"
    FOREIGN KEY ("serviceId") REFERENCES "carrier_service"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "sale_franking" (
    "saleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "due" DECIMAL(10,2),
    "currency" TEXT,
    "previousCost" DECIMAL(10,2),
    "previousCurrency" TEXT,
    "previousFxRateToBase" DECIMAL(65,30),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_franking_pkey" PRIMARY KEY ("saleId"),
    CONSTRAINT "sale_franking_kind" CHECK ("kind" IN ('stock', 'past', 'unknown'))
);

ALTER TABLE "sale_franking" ADD CONSTRAINT "sale_franking_saleId_fkey"
    FOREIGN KEY ("saleId") REFERENCES "sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sale_franking_line" (
    "saleId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "sale_franking_line_pkey" PRIMARY KEY ("saleId", "stampId"),
    CONSTRAINT "sale_franking_line_quantity" CHECK ("quantity" > 0)
);

CREATE INDEX "sale_franking_line_stampId_idx" ON "sale_franking_line"("stampId");

ALTER TABLE "sale_franking_line" ADD CONSTRAINT "sale_franking_line_saleId_fkey"
    FOREIGN KEY ("saleId") REFERENCES "sale_franking"("saleId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_franking_line" ADD CONSTRAINT "sale_franking_line_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "postage_stamp"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "postage_stamp" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "postage_stamp"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

ALTER TABLE "sale_franking" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "sale_franking"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));

ALTER TABLE "sale_franking_line" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "sale_franking_line"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking_line"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking_line"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
