-- Stockbook ref numbering schemes (#2928): a collection-level dictionary of `PREFIX-PAGE-STRIP`
-- schemes, and the scheme + prefix a location numbers its refs with. Additive: a new table and two
-- nullable columns; every existing location keeps NULL, which is the running counter it has today.
-- Nothing backfilled, nothing rewritten.

CREATE TABLE "ref_scheme" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stripsPerPage" INTEGER NOT NULL,
    "cardCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ref_scheme_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ref_scheme_stripsPerPage_check" CHECK ("stripsPerPage" >= 1),
    CONSTRAINT "ref_scheme_cardCount_check" CHECK ("cardCount" IS NULL OR "cardCount" >= 1)
);

CREATE UNIQUE INDEX "ref_scheme_collectionId_name_key" ON "ref_scheme"("collectionId", "name");
CREATE INDEX "ref_scheme_collectionId_idx" ON "ref_scheme"("collectionId");

ALTER TABLE "ref_scheme" ADD CONSTRAINT "ref_scheme_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "location" ADD COLUMN "refSchemeId" TEXT;
ALTER TABLE "location" ADD COLUMN "refPrefix" TEXT;

CREATE INDEX "location_refSchemeId_idx" ON "location"("refSchemeId");

ALTER TABLE "location" ADD CONSTRAINT "location_refSchemeId_fkey" FOREIGN KEY ("refSchemeId") REFERENCES "ref_scheme"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
