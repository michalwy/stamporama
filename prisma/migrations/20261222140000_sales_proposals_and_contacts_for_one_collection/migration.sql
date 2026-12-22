-- The database keeps one collection's rows from another: sales, proposals and contacts (#3469; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that.
--   * One that does not belongs to its sale, its line, its carrier's service or its link, and its rows go
--     where the parent's go. The policies look the parent up by its primary key.
--   * A link belongs to one of its two ends: a copy sold is the sale line's, a packing supply used on a
--     parcel the sale's, one a carrier's service needs the service's. Whether the other end is the same
--     collection's is checked where the link is written, as before.
--   * The links a buyer opens are found before anybody knows which collection to act for, by the hash of
--     the secret in them. Each has a second policy, for reading only. The link of a sale says its
--     collection in a column of its own: 20261222141000_collection_of_sale_rows.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Contacts ──

ALTER TABLE "contact" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "contact"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "contact_facebook_profile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "contact_facebook_profile"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── What was said with a contact ──

ALTER TABLE "conversation_entry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "conversation_entry"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "conversation_attachment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "conversation_attachment"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "buyer_invitation_template" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "buyer_invitation_template"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Carriers and shipping options ──

ALTER TABLE "carrier" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "carrier"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "carrier_service" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "carrier_service"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "carrier_service_supply" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "carrier_service_supply"
    USING (EXISTS (
        SELECT 1 FROM "carrier_service" p
        WHERE p."id" = "carrier_service_supply"."serviceId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "carrier_service" p
        WHERE p."id" = "carrier_service_supply"."serviceId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "shipping_option" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "shipping_option"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Sales ──

ALTER TABLE "sale" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "sale_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_line"
    USING (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_line_item" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_line_item"
    USING (EXISTS (
        SELECT 1 FROM "sale_line" l JOIN "sale" p ON p."id" = l."saleId"
        WHERE l."id" = "sale_line_item"."saleLineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale_line" l JOIN "sale" p ON p."id" = l."saleId"
        WHERE l."id" = "sale_line_item"."saleLineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_cancelled_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_cancelled_line"
    USING (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_cancelled_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_cancelled_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_supply_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_supply_line"
    USING (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_supply_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_supply_line"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_status_event" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_status_event"
    USING (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_status_event"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_status_event"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_attachment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_attachment"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "sale_share_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_share_token"
    USING (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_share_token"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "sale" p
        WHERE p."id" = "sale_share_token"."saleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- Whoever opens the link has said its secret and nothing else: the row whose hash is that secret's is
-- read by it, and says which collection to act for from there. Reading only.
CREATE POLICY "credential" ON "sale_share_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

-- ── Proposals ──

ALTER TABLE "proposal" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "proposal"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "proposal_share_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "proposal_share_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- Whoever opens the link has said its secret and nothing else: the row whose hash is that secret's is
-- read by it, and says which collection to act for from there. Reading only.
CREATE POLICY "credential" ON "proposal_share_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

-- ── Every link handed out, and its visits ──

ALTER TABLE "share_link" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "share_link"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- A link that was replaced or withdrawn has no row of its own left, and a visit to it is recorded still:
-- the row here keeps its hash, is read by it, and says which collection the visit is in. Reading only.
CREATE POLICY "credential" ON "share_link" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

ALTER TABLE "share_link_visit" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "share_link_visit"
    USING (EXISTS (
        SELECT 1 FROM "share_link" p
        WHERE p."id" = "share_link_visit"."shareLinkId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "share_link" p
        WHERE p."id" = "share_link_visit"."shareLinkId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
