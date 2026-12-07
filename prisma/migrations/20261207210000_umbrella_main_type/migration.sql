-- An umbrella stamp can also be the main type (#2873; the owner's decisions of 2026-12-07).
--
-- Fischer prints 768 and its variant 768a: 768 is a fully priced stamp, not a meta-stamp, so a copy
-- filed under it may be the main type rather than an unknown variant. Three additions, all additive:
--
--   stamp.canBeMainType     the option on the umbrella, off for every existing stamp
--   item.asMainType         the copy's choice, false (unsettled) for every existing copy — the owner
--                           decided that turning the option on changes no existing copy
--   stamp_unsettled_price   the umbrella's optional price for a copy still unsettled, on the axes and
--                           with the price-or-mark rule of stamp_catalog_price
--
-- No existing row is rewritten.
ALTER TABLE "stamp" ADD COLUMN "canBeMainType" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "item" ADD COLUMN "asMainType" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "stamp_unsettled_price" (
    "id" TEXT NOT NULL,
    "stampId" TEXT NOT NULL,
    "catalogEditionId" TEXT NOT NULL,
    "conditionId" TEXT NOT NULL,
    "certificateStatusId" TEXT,
    "formatId" TEXT,
    "price" DECIMAL(10,2),
    "mark" TEXT,
    "currency" TEXT NOT NULL,

    CONSTRAINT "stamp_unsettled_price_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stamp_unsettled_price_price_or_mark" CHECK (("price" IS NULL) <> ("mark" IS NULL)),
    CONSTRAINT "stamp_unsettled_price_mark_value"
        CHECK ("mark" IS NULL OR "mark" IN ('nonexistent', 'undeterminable'))
);

CREATE INDEX "stamp_unsettled_price_stampId_idx" ON "stamp_unsettled_price"("stampId");
CREATE INDEX "stamp_unsettled_price_catalogEditionId_idx" ON "stamp_unsettled_price"("catalogEditionId");
CREATE INDEX "stamp_unsettled_price_conditionId_idx" ON "stamp_unsettled_price"("conditionId");
CREATE INDEX "stamp_unsettled_price_certificateStatusId_idx" ON "stamp_unsettled_price"("certificateStatusId");
CREATE INDEX "stamp_unsettled_price_formatId_idx" ON "stamp_unsettled_price"("formatId");

-- One price per cell, as stamp_catalog_price_unique (ADR-0006 §3). Prisma cannot express it.
CREATE UNIQUE INDEX "stamp_unsettled_price_unique"
  ON "stamp_unsettled_price" ("stampId", "catalogEditionId", "conditionId", "certificateStatusId", "formatId")
  NULLS NOT DISTINCT;

ALTER TABLE "stamp_unsettled_price" ADD CONSTRAINT "stamp_unsettled_price_stampId_fkey"
    FOREIGN KEY ("stampId") REFERENCES "stamp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stamp_unsettled_price" ADD CONSTRAINT "stamp_unsettled_price_catalogEditionId_fkey"
    FOREIGN KEY ("catalogEditionId") REFERENCES "catalog_edition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stamp_unsettled_price" ADD CONSTRAINT "stamp_unsettled_price_conditionId_fkey"
    FOREIGN KEY ("conditionId") REFERENCES "stamp_condition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stamp_unsettled_price" ADD CONSTRAINT "stamp_unsettled_price_certificateStatusId_fkey"
    FOREIGN KEY ("certificateStatusId") REFERENCES "certificate_status"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stamp_unsettled_price" ADD CONSTRAINT "stamp_unsettled_price_formatId_fkey"
    FOREIGN KEY ("formatId") REFERENCES "stamp_format"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
