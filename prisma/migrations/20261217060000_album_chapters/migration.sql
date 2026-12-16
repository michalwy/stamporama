-- An album's chapters by area (#3262).
--
-- Additive: two new tables and one nullable column, nothing backfilled. An album with no chapter
-- rows is one chapter of its own area and plans exactly as it did before — which is every album
-- that exists when this runs.

-- CreateTable
CREATE TABLE "album_chapter" (
    "id" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    -- Whether the chapter opens with its title page. Off is *No title page*: the page is kept.
    "titlePage" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "album_chapter_pkey" PRIMARY KEY ("id")
);

-- The areas a chapter is of: one row, or several for a merged chapter.
-- CreateTable
CREATE TABLE "album_chapter_area" (
    "chapterId" TEXT NOT NULL,
    "collectionAreaId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "album_chapter_area_pkey" PRIMARY KEY ("chapterId","collectionAreaId")
);

-- A page without stamps can be anchored to a chapter: the chapter's title page.
-- AlterTable
ALTER TABLE "album_free_page" ADD COLUMN "chapterId" TEXT;

-- CreateIndex
CREATE INDEX "album_chapter_albumId_sortOrder_idx" ON "album_chapter"("albumId", "sortOrder");

-- CreateIndex
CREATE INDEX "album_chapter_area_collectionAreaId_idx" ON "album_chapter_area"("collectionAreaId");

-- CreateIndex
CREATE INDEX "album_free_page_chapterId_idx" ON "album_free_page"("chapterId");

-- AddForeignKey
ALTER TABLE "album_chapter" ADD CONSTRAINT "album_chapter_albumId_fkey"
    FOREIGN KEY ("albumId") REFERENCES "album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "album_chapter_area" ADD CONSTRAINT "album_chapter_area_chapterId_fkey"
    FOREIGN KEY ("chapterId") REFERENCES "album_chapter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Deleting an area a chapter names is refused by the app; the cascade is for a whole collection
-- going at once.
-- AddForeignKey
ALTER TABLE "album_chapter_area" ADD CONSTRAINT "album_chapter_area_collectionAreaId_fkey"
    FOREIGN KEY ("collectionAreaId") REFERENCES "collection_area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "album_free_page" ADD CONSTRAINT "album_free_page_chapterId_fkey"
    FOREIGN KEY ("chapterId") REFERENCES "album_chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
