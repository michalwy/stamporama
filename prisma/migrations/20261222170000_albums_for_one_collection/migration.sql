-- The database keeps one collection's rows from another: albums (#3471; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * An album, an album template, an ornament, a picture and a hawid strip say which collection they are
--     in, and are compared by that.
--   * Everything else belongs to its album, or to one of its album's entries, chapters, pages without
--     stamps or printed cards, and its rows go where the parent's go. The policies look the parents up by
--     their primary keys.
--   * A link belongs to one of its two ends: a checklist in an album is the album's, a stamp's place and
--     box the entry's, a stamp or a picture on a printed card the card's, an area of a chapter the
--     chapter's. Whether the other end is the same collection's is checked where the link is written, as
--     before.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── What albums are made with ──

ALTER TABLE "hawid_strip" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "hawid_strip"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "album_template" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_template"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "album_ornament" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_ornament"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "album_picture" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_picture"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Albums ──

ALTER TABLE "album" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "album_entry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_entry"
    USING (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_entry"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_entry"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_entry_stamp_order" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_entry_stamp_order"
    USING (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_entry_stamp_order"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_entry_stamp_order"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_box_adjustment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_box_adjustment"
    USING (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_box_adjustment"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_box_adjustment"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_row_break" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_row_break"
    USING (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_row_break"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId"
        WHERE e."id" = "album_row_break"."albumEntryId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_chapter" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_chapter"
    USING (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_chapter"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_chapter"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_chapter_area" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_chapter_area"
    USING (EXISTS (
        SELECT 1 FROM "album_chapter" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_chapter_area"."chapterId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_chapter" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_chapter_area"."chapterId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_text_block" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_text_block"
    USING (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_text_block"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_text_block"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_free_page" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_free_page"
    USING (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_free_page"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_free_page"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_free_page_element" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_free_page_element"
    USING (EXISTS (
        SELECT 1 FROM "album_free_page" f JOIN "album" p ON p."id" = f."albumId"
        WHERE f."id" = "album_free_page_element"."freePageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_free_page" f JOIN "album" p ON p."id" = f."albumId"
        WHERE f."id" = "album_free_page_element"."freePageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Printed cards ──

ALTER TABLE "album_printed_page" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_printed_page"
    USING (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_printed_page"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album" p
        WHERE p."id" = "album_printed_page"."albumId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_printed_page_stamp" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_printed_page_stamp"
    USING (EXISTS (
        SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_printed_page_stamp"."albumPrintedPageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_printed_page_stamp"."albumPrintedPageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "album_printed_page_picture" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "album_printed_page_picture"
    USING (EXISTS (
        SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_printed_page_picture"."albumPrintedPageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId"
        WHERE c."id" = "album_printed_page_picture"."albumPrintedPageId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
