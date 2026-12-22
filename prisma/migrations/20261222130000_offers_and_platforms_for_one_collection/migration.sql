-- The database keeps one collection's rows from another: offers and platforms (#3468; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that.
--   * One that does not belongs to its offer, its set, its attachment or its platform, and its rows go
--     where the parent's go. The policies look the parent up by its primary key.
--   * A link belongs to one of its two ends: a copy in a set is the set's, a picture on an offer the
--     offer's. Whether the other end is the same collection's is checked where the link is written, as
--     before.
--   * The queue of photos to make, and the link a buyer opens, are found before anybody knows which
--     collection to act for. Each has a second policy, for reading only, and a column that says the
--     collection: 20261222131000_collection_of_offer_rows.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Offers ──

ALTER TABLE "offer" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "offer_set" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_set"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_set"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_set"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "offer_set_item" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_set_item"
    USING (EXISTS (
        SELECT 1 FROM "offer_set" s JOIN "offer" p ON p."id" = s."offerId"
        WHERE s."id" = "offer_set_item"."offerSetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer_set" s JOIN "offer" p ON p."id" = s."offerId"
        WHERE s."id" = "offer_set_item"."offerSetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "offer_listed_variant" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_listed_variant"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_listed_variant"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_listed_variant"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "offer_posting" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_posting"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_posting"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_posting"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── The photos of an offer ──

ALTER TABLE "offer_photo_generation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_photo_generation"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_generation"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_generation"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- The photos waiting to be made are everybody's, in the order they were asked for: the background work
-- finds the next offer here, and makes them acting for the collection it is in. Reading only.
CREATE POLICY "background_work" ON "offer_photo_generation" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "offer_photo_entry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_photo_entry"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_entry"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_entry"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "offer_photo_attachment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_photo_attachment"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_attachment"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_photo_attachment"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "offer_photo_attachment_tile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_photo_attachment_tile"
    USING (EXISTS (
        SELECT 1 FROM "offer_photo_attachment" a JOIN "offer" p ON p."id" = a."offerId"
        WHERE a."id" = "offer_photo_attachment_tile"."attachmentId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer_photo_attachment" a JOIN "offer" p ON p."id" = a."offerId"
        WHERE a."id" = "offer_photo_attachment_tile"."attachmentId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collage_template" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collage_template"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── A specification shared by a link ──

ALTER TABLE "offer_specification_share_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_specification_share_token"
    USING (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_specification_share_token"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "offer" p
        WHERE p."id" = "offer_specification_share_token"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- Whoever opens the link has said its secret and nothing else: the row whose hash is that secret's is
-- read by it, and says which collection to act for from there. Reading only.
CREATE POLICY "credential" ON "offer_specification_share_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

-- ── How offers are made and priced ──

ALTER TABLE "lot_builder_preset" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "lot_builder_preset"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "offer_generation_progress" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "offer_generation_progress"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "pricing_strategy" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "pricing_strategy"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Platforms ──

ALTER TABLE "platform" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "platform"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "platform_category_lesson" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "platform_category_lesson"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "platform_proposal_message" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "platform_proposal_message"
    USING (EXISTS (
        SELECT 1 FROM "platform" p
        WHERE p."id" = "platform_proposal_message"."platformId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "platform" p
        WHERE p."id" = "platform_proposal_message"."platformId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
