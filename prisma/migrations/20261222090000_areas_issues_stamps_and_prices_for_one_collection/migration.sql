-- The database keeps one collection's rows from another: areas, issues, stamps and catalogue prices
-- (#3464; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that: an area, an issue, a stamp.
--   * One that does not belongs to its parent, and its rows go where the parent's go. The policies
--     look the parent up by its primary key, and through the parent's own collection.
--   * A link between two rows belongs to the one it describes: a member to its issue, an area on a
--     stamp to the stamp, a catalogue or a vendor on an area to the area. Whether the other end is the
--     same collection's is checked where the link is written, as before.
--
-- The triggers on these tables run with the rights of whoever writes. The one that numbers a stamp
-- counts on in the row of the stamp's own collection, which is the collection acted for, so it needs
-- nothing more than the stamp itself does.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Areas ──

ALTER TABLE "collection_area" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_area"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "collection_area_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_area_translation"
    USING (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_translation"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_translation"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collection_area_catalog" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_area_catalog"
    USING (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_catalog"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_catalog"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collection_area_vendor" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_area_vendor"
    USING (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_vendor"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collection_area" p
        WHERE p."id" = "collection_area_vendor"."collectionAreaId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Issues ──

ALTER TABLE "issue" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "issue_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue_translation"
    USING (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_translation"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_translation"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "issue_catalog_prefix" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue_catalog_prefix"
    USING (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_catalog_prefix"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_catalog_prefix"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "issue_catalog_number" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue_catalog_number"
    USING (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_catalog_number"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_catalog_number"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "issue_member" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue_member"
    USING (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_member"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "issue" p
        WHERE p."id" = "issue_member"."issueId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Stamps, their numbers and their prices ──

ALTER TABLE "stamp" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_translation"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_translation"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_collection_area" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_collection_area"
    USING (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_collection_area"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_collection_area"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_catalog_number" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_catalog_number"
    USING (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_catalog_number"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_catalog_number"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_catalog_price" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_catalog_price"
    USING (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_catalog_price"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_catalog_price"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_unsettled_price" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_unsettled_price"
    USING (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_unsettled_price"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp" p
        WHERE p."id" = "stamp_unsettled_price"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
