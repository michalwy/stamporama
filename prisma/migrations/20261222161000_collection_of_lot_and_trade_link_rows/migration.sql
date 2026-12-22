-- Three kinds of row that hang on a trade or a followed auction say which collection they are in (#3470;
-- ADR-0095, decisions 1 and 5).
--
-- The link a trading partner opens because it is found before anybody knows which collection to act for,
-- by the hash of the secret in it. What is read there has to say the collection, and the trade cannot be
-- asked for it, since it is nobody's until a collection has been named. The policy that lets it be found
-- is in 20261222160000_trades_and_auctions_for_one_collection.
--
-- The other two, the lots of an auction sale and the lines of a lot, because looking the collection up
-- through the sale, once for every row, makes the lists slow that go through every lot there is: with
-- 3,300 of them the list of sales took 8 seconds instead of half a second. Their policies still go
-- through the sale. They can turn to this column only in a later release, once no row can have been
-- written without it.
--
-- The column is written by a trigger, on every insert and on every change of the parent or of the column
-- itself, so no write in the app has to remember it, none can set it to anything else, and the rows that
-- the previous release writes on this schema have it too. The trigger reads the parent with the rights of
-- whoever writes: one that is not there, or not the collection's acted for, leaves the column empty and
-- the foreign key and the policy to refuse the row, as before.
--
-- A trade and an auction sale never change their collection, and a lot moves only to another sale of the
-- same one, so nothing has to follow such a change. No foreign key to the collection: the row goes with
-- its parent, which goes with the collection.
--
-- Additive: three nullable columns, three functions, three triggers, and the parent's collection written
-- once into the new column of every existing row. No other column of any row is changed, and nothing is
-- dropped.

CREATE FUNCTION "trade_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "trade" p WHERE p."id" = NEW."tradeId");
  RETURN NEW;
END;
$$;

CREATE FUNCTION "auction_sale_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "auction_sale" p WHERE p."id" = NEW."auctionSaleId");
  RETURN NEW;
END;
$$;

CREATE FUNCTION "auction_lot_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (
    SELECT p."collectionId" FROM "auction_lot" l JOIN "auction_sale" p ON p."id" = l."auctionSaleId"
    WHERE l."id" = NEW."auctionLotId"
  );
  RETURN NEW;
END;
$$;

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger, and what it wrote
-- before is there for the updates below.
ALTER TABLE "trade_share_token" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "trade_share_token_collection" BEFORE INSERT OR UPDATE OF "tradeId", "collectionId" ON "trade_share_token"
  FOR EACH ROW EXECUTE FUNCTION "trade_row_collection"();

ALTER TABLE "auction_lot" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "auction_lot_collection" BEFORE INSERT OR UPDATE OF "auctionSaleId", "collectionId" ON "auction_lot"
  FOR EACH ROW EXECUTE FUNCTION "auction_sale_row_collection"();

ALTER TABLE "auction_lot_line" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "auction_lot_line_collection" BEFORE INSERT OR UPDATE OF "auctionLotId", "collectionId" ON "auction_lot_line"
  FOR EACH ROW EXECUTE FUNCTION "auction_lot_row_collection"();

-- Every existing row, once.
UPDATE "trade_share_token" c SET "collectionId" = p."collectionId" FROM "trade" p WHERE p."id" = c."tradeId";
UPDATE "auction_lot" c SET "collectionId" = p."collectionId" FROM "auction_sale" p WHERE p."id" = c."auctionSaleId";
UPDATE "auction_lot_line" c SET "collectionId" = p."collectionId"
  FROM "auction_lot" l JOIN "auction_sale" p ON p."id" = l."auctionSaleId" WHERE l."id" = c."auctionLotId";
