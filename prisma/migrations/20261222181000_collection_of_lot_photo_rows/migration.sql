-- The photo of a Facebook lot says which collection it is in (#3472; ADR-0095, decisions 1, 3 and 5).
--
-- It is found before anybody knows which collection to act for: the background work looks for the next one
-- to make across every collection. What is read there has to say the collection, and the offer cannot be
-- asked for it, since it is nobody's until a collection has been named. The policy that lets it be found
-- is in 20261222180000_marketplaces_for_one_collection; the policy of one collection still goes through
-- the offer, and can turn to this column only in a later release, once no row can have been written
-- without it.
--
-- The column is written by the trigger that offers' own rows have (20261222131000), on every insert and
-- on every change of the offer or of the column itself, so the rows that the previous release writes on
-- this schema have it too. No foreign key to the collection: the row goes with its offer.
--
-- Additive: one nullable column, one trigger, and the offer's collection written once into the new column
-- of every existing row. No other column of any row is changed, and nothing is dropped.

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger.
ALTER TABLE "facebook_lot_photo" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "facebook_lot_photo_collection" BEFORE INSERT OR UPDATE OF "offerId", "collectionId" ON "facebook_lot_photo"
  FOR EACH ROW EXECUTE FUNCTION "offer_row_collection"();

-- Every existing row, once.
UPDATE "facebook_lot_photo" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId";
