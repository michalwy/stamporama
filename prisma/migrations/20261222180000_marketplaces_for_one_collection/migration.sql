-- The database keeps one collection's rows from another: the marketplaces, Allegro, Colnect, Delcampe and
-- Facebook (#3472; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * Nearly every table here says which collection it is in, and is compared by that.
--   * What a Colnect list was last exported as, the rows of that export and what has been decided or done
--     about them belong to the list's mapping; Facebook's defaults belong to their platform, and the photo
--     of a lot to its offer. The policies look the parents up by their primary keys.
--   * An offer or a photo that such a row names is not asked about: that it is the same collection's is
--     checked where the link is written, as before.
--
-- Two more ways in, both for reading only. The background work finds the accounts to read, the
-- connections nobody finished and the lot photos waiting to be made, in every collection, and does the
-- work itself acting for the collection each row names. And two rows are found by a secret somebody
-- brings, before a collection is known: a post's preview link, and an Allegro sign-in on its way back.
--
-- Delcampe's category tree is the same for everybody and has no policy.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Allegro ──

ALTER TABLE "allegro_connection" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_connection"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- The accounts to read in the background are every collection's. Reading an account, and renewing its
-- tokens, is then done acting for its collection.
CREATE POLICY "background_work" ON "allegro_connection" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "allegro_code_flow" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_code_flow"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- Whoever comes back from Allegro has brought the sign-in's `state` and nothing else: the row whose hash
-- is that value's is read by it, and says which collection to act for from there.
CREATE POLICY "credential" ON "allegro_code_flow" FOR SELECT
    USING ("stateHash" = current_setting('stamporama.credential', true));

-- Sign-ins nobody finished are found in every collection, and deleted acting for each.
CREATE POLICY "background_work" ON "allegro_code_flow" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "allegro_device_flow" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_device_flow"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "allegro_device_flow" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "allegro_sync_state" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_sync_state"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "allegro_order" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_order"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "allegro_order_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_order_line"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "allegro_listing" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_listing"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "allegro_listing_profile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_listing_profile"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "allegro_category_parameter_memory" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "allegro_category_parameter_memory"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Colnect ──

ALTER TABLE "colnect_catalog_mapping" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_catalog_mapping"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "colnect_condition_mapping" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_condition_mapping"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "colnect_list_mapping" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_list_mapping"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "colnect_list_decision" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_list_decision"
    USING (EXISTS (
        SELECT 1 FROM "colnect_list_mapping" p
        WHERE p."id" = "colnect_list_decision"."mappingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "colnect_list_mapping" p
        WHERE p."id" = "colnect_list_decision"."mappingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "colnect_list_snapshot" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_list_snapshot"
    USING (EXISTS (
        SELECT 1 FROM "colnect_list_mapping" p
        WHERE p."id" = "colnect_list_snapshot"."mappingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "colnect_list_mapping" p
        WHERE p."id" = "colnect_list_snapshot"."mappingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "colnect_list_snapshot_row" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_list_snapshot_row"
    USING (EXISTS (
        SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId"
        WHERE s."id" = "colnect_list_snapshot_row"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId"
        WHERE s."id" = "colnect_list_snapshot_row"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "colnect_list_done_mark" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "colnect_list_done_mark"
    USING (EXISTS (
        SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId"
        WHERE s."id" = "colnect_list_done_mark"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId"
        WHERE s."id" = "colnect_list_done_mark"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Delcampe ──

ALTER TABLE "delcampe_import_state" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "delcampe_import_state"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "delcampe_listing" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "delcampe_listing"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "delcampe_listing_profile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "delcampe_listing_profile"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Facebook ──

ALTER TABLE "facebook_defaults" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "facebook_defaults"
    USING (EXISTS (
        SELECT 1 FROM "platform" p
        WHERE p."id" = "facebook_defaults"."platformId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "platform" p
        WHERE p."id" = "facebook_defaults"."platformId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "facebook_group" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "facebook_group"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "facebook_post" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "facebook_post"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "facebook_post_preview_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "facebook_post_preview_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- Whoever opens the preview has said its link's secret and nothing else: the row whose hash is that
-- secret's is read by it, and says which collection to act for from there.
CREATE POLICY "credential" ON "facebook_post_preview_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

ALTER TABLE "facebook_lot_photo" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "facebook_lot_photo"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "facebook_lot_photo"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "facebook_lot_photo"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- The lot photos waiting to be made are everybody's, in the order they were asked for: the background
-- work finds the next one here, and makes it acting for the collection it is in.
CREATE POLICY "background_work" ON "facebook_lot_photo" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');
