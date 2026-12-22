-- The database keeps one collection's rows from another: purchases, packing supplies, card scans and
-- photos (#3467; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that.
--   * One that does not belongs to its purchase, its own use of a supply, its tile or its photo, and its
--     rows go where the parent's go. The policies look the parent up by its primary key.
--   * A link belongs to one of its two ends: what a sale took of a batch of supplies is the batch's; a
--     fault, a tag, a stamp a tile may be or is not are the tile's. Whether the other end is the same
--     collection's is checked where the link is written, as before.
--   * A photo has exactly one of five owners (`photo_owner_xor`): a copy, a stamp, a scan tile, an offer
--     or a purchase. It is seen where that owner is, and moving it to another owner needs both. The
--     policies of the owner's own table hold inside it as well, and a cover asks for its photo in the
--     same way.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Purchases ──

ALTER TABLE "purchase" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "purchase"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "purchase_lot" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "purchase_lot"
    USING (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_lot"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_lot"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "purchase_noted_stamp" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "purchase_noted_stamp"
    USING (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_noted_stamp"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_noted_stamp"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "purchase_expense" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "purchase_expense"
    USING (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_expense"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_expense"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Packing supplies ──

ALTER TABLE "packing_supply" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "packing_supply"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "purchase_supply_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "purchase_supply_line"
    USING (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_supply_line"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "purchase" p
        WHERE p."id" = "purchase_supply_line"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "sale_supply_use" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sale_supply_use"
    USING (EXISTS (
        SELECT 1 FROM "purchase_supply_line" b JOIN "purchase" p ON p."id" = b."purchaseId"
        WHERE b."id" = "sale_supply_use"."batchId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "purchase_supply_line" b JOIN "purchase" p ON p."id" = b."purchaseId"
        WHERE b."id" = "sale_supply_use"."batchId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "supply_own_use" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "supply_own_use"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "supply_own_use_take" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "supply_own_use_take"
    USING (EXISTS (
        SELECT 1 FROM "supply_own_use" p
        WHERE p."id" = "supply_own_use_take"."useId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "supply_own_use" p
        WHERE p."id" = "supply_own_use_take"."useId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Card scans ──

ALTER TABLE "scanning_profile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scanning_profile"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "scan_sheet" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_sheet"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "scan_tile" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "scan_tile_fault" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_fault"
    USING (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_fault"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_fault"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "scan_tile_tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_tag"
    USING (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_tag"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_tag"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "scan_tile_candidate" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_candidate"
    USING (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_candidate"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_candidate"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "scan_tile_ruled_out" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_ruled_out"
    USING (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_ruled_out"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "scan_tile" p
        WHERE p."id" = "scan_tile_ruled_out"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "scan_upload" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_upload"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- The scans waiting to be prepared are everybody's, in the order they came: the background work finds the
-- next one here, and prepares it acting for the collection it is in. Reading only.
CREATE POLICY "background_work" ON "scan_upload" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

-- ── Photos ──

ALTER TABLE "photo" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "photo"
    USING (
        ("itemId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("stampId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("tileId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("offerId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("purchaseId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
    )
    WITH CHECK (
        ("itemId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("stampId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("tileId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("offerId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
        OR ("purchaseId" IS NOT NULL AND EXISTS (
            SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
        ))
    );

ALTER TABLE "photo_cover" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "photo_cover"
    USING (EXISTS (SELECT 1 FROM "photo" p WHERE p."id" = "photo_cover"."photo_id"))
    WITH CHECK (EXISTS (SELECT 1 FROM "photo" p WHERE p."id" = "photo_cover"."photo_id"));

ALTER TABLE "photo_upload" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "photo_upload"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));
