-- Packing mode (#3718): the cards a sale is packed onto, which copy lies on which and in what order it
-- was packed, a copy found damaged at the packing table, and the order the sale is walked in.
--
-- Additive: one table with its policy, four empty columns, no row touched. The previous release names its
-- columns in every statement, so it works on this schema: it packs a copy onto no card, which the new code
-- reads as *packed outside Packing mode*, and a copy it packs that was marked damaged is packed, which the
-- new code reads that way round too. No foreign key here refuses a delete the previous release allows.

ALTER TABLE "sale" ADD COLUMN "packingOrder" TEXT;

CREATE TABLE "sale_packing_card" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "cardNo" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "supplyId" TEXT,
    "supplyTaken" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_packing_card_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sale_packing_card_saleId_cardNo_key" ON "sale_packing_card"("saleId", "cardNo");
CREATE INDEX "sale_packing_card_supplyId_idx" ON "sale_packing_card"("supplyId");

ALTER TABLE "sale_packing_card" ADD CONSTRAINT "sale_packing_card_saleId_fkey"
    FOREIGN KEY ("saleId") REFERENCES "sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_packing_card" ADD CONSTRAINT "sale_packing_card_supplyId_fkey"
    FOREIGN KEY ("supplyId") REFERENCES "packing_supply"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "sale_line_item"
    ADD COLUMN "damagedAt" TIMESTAMP(3),
    ADD COLUMN "packingCardId" TEXT,
    ADD COLUMN "packedSeq" INTEGER;

CREATE INDEX "sale_line_item_packingCardId_idx" ON "sale_line_item"("packingCardId");

ALTER TABLE "sale_line_item" ADD CONSTRAINT "sale_line_item_packingCardId_fkey"
    FOREIGN KEY ("packingCardId") REFERENCES "sale_packing_card"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "sale_packing_card" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_packing_card"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_packing_card"."saleId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_packing_card"."saleId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
