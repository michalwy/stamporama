-- The database keeps one collection's rows from another: trades and followed auctions (#3470; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A trade and an auction sale say which collection they are in, and are compared by that.
--   * Everything else belongs to its trade, its trade's section or line, its auction sale, lot or line,
--     and its rows go where the parent's go. The policies look the parents up by their primary keys.
--   * A link belongs to one of its two ends: a copy given, wanted or kept out of a trade is the trade's, a
--     stamp in a lot the lot's, a Colnect list the section's. Whether the other end is the same
--     collection's is checked where the link is written, as before.
--   * The link a partner opens is found before anybody knows which collection to act for, by the hash of
--     the secret in it. It has a second policy, for reading only, and says its collection in a column of
--     its own: 20261222161000_collection_of_lot_and_trade_link_rows.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Trades ──

ALTER TABLE "trade" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "trade_section" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_section"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_section"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_section"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_colnect_list" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_colnect_list"
    USING (EXISTS (
        SELECT 1 FROM "trade_section" s JOIN "trade" p ON p."id" = s."tradeId"
        WHERE s."id" = "trade_colnect_list"."sectionId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade_section" s JOIN "trade" p ON p."id" = s."tradeId"
        WHERE s."id" = "trade_colnect_list"."sectionId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_line"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_line"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_line"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_line_valuation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_line_valuation"
    USING (EXISTS (
        SELECT 1 FROM "trade_line" l JOIN "trade" p ON p."id" = l."tradeId"
        WHERE l."id" = "trade_line_valuation"."lineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade_line" l JOIN "trade" p ON p."id" = l."tradeId"
        WHERE l."id" = "trade_line_valuation"."lineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_fx_rate" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_fx_rate"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_fx_rate"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_fx_rate"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_feedback" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_feedback"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_feedback"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_feedback"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_copy_block" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_copy_block"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_copy_block"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_copy_block"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "trade_share_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "trade_share_token"
    USING (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_share_token"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "trade" p
        WHERE p."id" = "trade_share_token"."tradeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- Whoever opens the link has said its secret and nothing else: the row whose hash is that secret's is
-- read by it, and says which collection to act for from there. Reading only.
CREATE POLICY "credential" ON "trade_share_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

-- ── Followed auctions ──

ALTER TABLE "auction_sale" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "auction_sale"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "auction_lot" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "auction_lot"
    USING (EXISTS (
        SELECT 1 FROM "auction_sale" p
        WHERE p."id" = "auction_lot"."auctionSaleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "auction_sale" p
        WHERE p."id" = "auction_lot"."auctionSaleId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "auction_lot_line" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "auction_lot_line"
    USING (EXISTS (
        SELECT 1 FROM "auction_lot" l JOIN "auction_sale" p ON p."id" = l."auctionSaleId"
        WHERE l."id" = "auction_lot_line"."auctionLotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "auction_lot" l JOIN "auction_sale" p ON p."id" = l."auctionSaleId"
        WHERE l."id" = "auction_lot_line"."auctionLotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "auction_lot_line_condition" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "auction_lot_line_condition"
    USING (EXISTS (
        SELECT 1 FROM "auction_lot_line" c JOIN "auction_lot" l ON l."id" = c."auctionLotId" JOIN "auction_sale" p ON p."id" = l."auctionSaleId"
        WHERE c."id" = "auction_lot_line_condition"."auctionLotLineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "auction_lot_line" c JOIN "auction_lot" l ON l."id" = c."auctionLotId" JOIN "auction_sale" p ON p."id" = l."auctionSaleId"
        WHERE c."id" = "auction_lot_line_condition"."auctionLotLineId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
