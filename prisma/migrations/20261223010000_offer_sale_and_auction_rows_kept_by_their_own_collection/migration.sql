-- The rows of an offer, a sale, a trade's link and a followed auction are kept to one collection by their
-- own column (#3549; ADR-0095, decision 1).
--
-- 20261222131000_collection_of_offer_rows (#3468), 20261222141000_collection_of_sale_rows (#3469),
-- 20261222161000_collection_of_lot_and_trade_link_rows (#3470) and 20261222181000_collection_of_lot_photo_rows
-- (#3472) gave eleven tables their parent's collection in a column of their own, written by a trigger on
-- every insert and on every change of the parent or of the column. Their policies went on through the
-- parent, because a policy may rely on a new column only in a release after the one that brought it.
-- v1.57.0 brought these, so from here on the policy `collection_scope` of each compares the column, for
-- reading and for writing, as those of the first eleven do since
-- 20261222125000_child_rows_kept_by_their_own_collection (#3521).
--
-- What a policy lets through stays the same: the column says what the parent says. A row for a parent of
-- another collection is still refused, because the trigger, which reads as whoever writes, does not find
-- that parent and leaves the column empty, and an empty column is no collection's. The other policies of
-- these tables, `background_work` of the two queues and `credential` of the three links, stay as they are.
--
-- A row whose column is empty would be nobody's under these policies. None should be there. Each table is
-- filled again all the same, only where the column is empty, and then the column is NOT NULL. That holds
-- for what the previous release writes as well: it never names the column, and the trigger fills it before
-- PostgreSQL checks it.
--
-- Each statement of a migration here is a transaction of its own, and an update that is going on writes
-- through the triggers all the while, so nothing can come to be empty between the filling and the NOT
-- NULL. A policy is altered in place, so there is no moment without one. SET NOT NULL reads the table once
-- while nothing else can use it.
--
-- Nothing is dropped, no value that is there is changed, and no role is made or named. The policies stay
-- enabled and not forced: they do not bind the owner of the tables, as which the app connects.

-- Whatever is empty, from the parent.
UPDATE "offer_photo_generation" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId" AND c."collectionId" IS NULL;
UPDATE "offer_specification_share_token" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId" AND c."collectionId" IS NULL;
UPDATE "offer_set" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId" AND c."collectionId" IS NULL;
UPDATE "offer_set_item" c SET "collectionId" = p."collectionId"
  FROM "offer_set" m JOIN "offer" p ON p."id" = m."offerId" WHERE m."id" = c."offerSetId" AND c."collectionId" IS NULL;
UPDATE "facebook_lot_photo" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId" AND c."collectionId" IS NULL;
UPDATE "sale_share_token" c SET "collectionId" = p."collectionId" FROM "sale" p WHERE p."id" = c."saleId" AND c."collectionId" IS NULL;
UPDATE "sale_line" c SET "collectionId" = p."collectionId" FROM "sale" p WHERE p."id" = c."saleId" AND c."collectionId" IS NULL;
UPDATE "sale_line_item" c SET "collectionId" = p."collectionId"
  FROM "sale_line" m JOIN "sale" p ON p."id" = m."saleId" WHERE m."id" = c."saleLineId" AND c."collectionId" IS NULL;
UPDATE "trade_share_token" c SET "collectionId" = p."collectionId" FROM "trade" p WHERE p."id" = c."tradeId" AND c."collectionId" IS NULL;
UPDATE "auction_lot" c SET "collectionId" = p."collectionId" FROM "auction_sale" p WHERE p."id" = c."auctionSaleId" AND c."collectionId" IS NULL;
UPDATE "auction_lot_line" c SET "collectionId" = p."collectionId"
  FROM "auction_lot" m JOIN "auction_sale" p ON p."id" = m."auctionSaleId" WHERE m."id" = c."auctionLotId" AND c."collectionId" IS NULL;

-- From here on every row says whose it is.
ALTER TABLE "offer_photo_generation" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "offer_specification_share_token" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "offer_set" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "offer_set_item" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "facebook_lot_photo" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "sale_share_token" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "sale_line" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "sale_line_item" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "trade_share_token" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "auction_lot" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "auction_lot_line" ALTER COLUMN "collectionId" SET NOT NULL;

-- And the policy asks the row alone.
ALTER POLICY "collection_scope" ON "offer_photo_generation"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "offer_specification_share_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "offer_set"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "offer_set_item"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "facebook_lot_photo"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "sale_share_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "sale_line"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "sale_line_item"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "trade_share_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "auction_lot"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "auction_lot_line"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));
