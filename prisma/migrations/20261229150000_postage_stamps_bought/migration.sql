-- Postage stamps bought on a purchase, and what those on a letter cost (#3753, ADR-0105).
--
-- `purchase_postage_line` is what was bought: a kind of postage stamp, how many and for how much.
-- `postage_stamp_batch` is what the stock holds of it, or of stamps added without a purchase.
-- `sale_franking_take` is which batch the stamps on a letter came from.
--
-- Additive: three tables with their policies; no row is written or touched. `postage_stamp.onHand` stays the
-- count. **What the batches do not account for is stamps without a purchase, older than any batch**: all that
-- is on hand when this runs, and whatever the previous release adds, takes back or leaves behind while it
-- still runs. So it needs to know none of these tables. A count it lowers below the batches is settled by the
-- next write. No key refuses a delete it allows: a deleted kind leaves the purchase its line, with the
-- quantity and the price, and a deleted purchase leaves the letters their stamps, at face value.

CREATE TABLE "purchase_postage_line" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "stampId" TEXT,
    "quantity" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_postage_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_postage_line_quantity" CHECK ("quantity" > 0),
    CONSTRAINT "purchase_postage_line_price" CHECK ("price" >= 0)
);

CREATE INDEX "purchase_postage_line_purchaseId_idx" ON "purchase_postage_line"("purchaseId");
CREATE INDEX "purchase_postage_line_stampId_idx" ON "purchase_postage_line"("stampId");

ALTER TABLE "purchase_postage_line" ADD CONSTRAINT "purchase_postage_line_purchaseId_fkey"
    FOREIGN KEY ("purchaseId") REFERENCES "purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_postage_line" ADD CONSTRAINT "purchase_postage_line_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "postage_stamp"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "postage_stamp_batch" (
    "id" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "lineId" TEXT,
    "addedOn" DATE,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "postage_stamp_batch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "postage_stamp_batch_quantity" CHECK ("quantity" >= 0),
    -- A bought batch is as old as its purchase; one without a purchase says its own day.
    CONSTRAINT "postage_stamp_batch_day" CHECK (("lineId" IS NULL) = ("addedOn" IS NOT NULL))
);

CREATE INDEX "postage_stamp_batch_stampId_idx" ON "postage_stamp_batch"("stampId");
CREATE UNIQUE INDEX "postage_stamp_batch_lineId_key" ON "postage_stamp_batch"("lineId");

ALTER TABLE "postage_stamp_batch" ADD CONSTRAINT "postage_stamp_batch_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "postage_stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "postage_stamp_batch" ADD CONSTRAINT "postage_stamp_batch_lineId_fkey"
    FOREIGN KEY ("lineId") REFERENCES "purchase_postage_line"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sale_franking_take" (
    "saleId" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "sale_franking_take_pkey" PRIMARY KEY ("saleId", "stampId", "batchId"),
    CONSTRAINT "sale_franking_take_quantity" CHECK ("quantity" > 0)
);

CREATE INDEX "sale_franking_take_batchId_idx" ON "sale_franking_take"("batchId");

ALTER TABLE "sale_franking_take" ADD CONSTRAINT "sale_franking_take_saleId_stampId_fkey"
    FOREIGN KEY ("saleId", "stampId") REFERENCES "sale_franking_line"("saleId", "stampId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_franking_take" ADD CONSTRAINT "sale_franking_take_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "postage_stamp_batch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "purchase_postage_line" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "purchase_postage_line"
    USING (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_postage_line"."purchaseId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_postage_line"."purchaseId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));

ALTER TABLE "postage_stamp_batch" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "postage_stamp_batch"
    USING (EXISTS (SELECT 1 FROM "postage_stamp" p WHERE p."id" = "postage_stamp_batch"."stampId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "postage_stamp" p WHERE p."id" = "postage_stamp_batch"."stampId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));

ALTER TABLE "sale_franking_take" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "collection_scope" ON "sale_franking_take"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking_take"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_franking_take"."saleId" AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
