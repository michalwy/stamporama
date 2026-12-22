-- The database keeps one collection's rows from another: copies and the locations they are kept in
-- (#3466; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that: a copy, a location, a move.
--   * One that does not belongs to its copy, or to its condition, and its rows go where the parent's go.
--     The policies look the parent up by its primary key.
--   * A link between a copy and something else belongs to the copy: a stamp on it, a stamp it may be, a
--     platform it is kept off. Whether the other end is the same collection's is checked where the link
--     is written, as before.
--
-- `item_record_location_move` (20261031120000_item_location_moves) writes a move with the collection of
-- the copy that moved and reads the names of the two locations. It runs as whoever moved the copy, so
-- the policies hold it as they hold the statement that set it off, and it needs no change: whoever may
-- move the copy acts for its collection, and so may write the move and read the location.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Conditions ──

ALTER TABLE "stamp_condition" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_condition"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_condition_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_condition_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_condition" p
        WHERE p."id" = "stamp_condition_translation"."stampConditionId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_condition" p
        WHERE p."id" = "stamp_condition_translation"."stampConditionId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Copies ──

ALTER TABLE "item" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "item_stamp" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_stamp"
    USING (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_stamp"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_stamp"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_candidate" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_candidate"
    USING (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_candidate"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_candidate"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_platform_exclusion" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_platform_exclusion"
    USING (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_platform_exclusion"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_platform_exclusion"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_variant_history" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_variant_history"
    USING (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_variant_history"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "item" p
        WHERE p."id" = "item_variant_history"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_location_move" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_location_move"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "item_replacement" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_replacement"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "duplicate_keep_all" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "duplicate_keep_all"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Locations ──

ALTER TABLE "location" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "location"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "ref_card_template" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ref_card_template"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "ref_scheme" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ref_scheme"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));
