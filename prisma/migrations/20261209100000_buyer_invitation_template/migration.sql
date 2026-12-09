-- The collector's own wording of the copy-choice invitation (#2926), one per buyer language. A
-- language with no row keeps the built-in text of #2919, so every collection reads exactly as before
-- this migration. Additive: a new table, nothing backfilled, nothing rewritten.

CREATE TABLE "buyer_invitation_template" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "buyer_invitation_template_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "buyer_invitation_template_collectionId_language_key" ON "buyer_invitation_template"("collectionId", "language");

ALTER TABLE "buyer_invitation_template" ADD CONSTRAINT "buyer_invitation_template_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
