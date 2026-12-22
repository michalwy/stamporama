-- Four kinds of row that hang on an offer say which collection they are in (#3468; ADR-0095, decisions
-- 1, 3 and 5).
--
-- Two of them because they are found before anybody knows which collection to act for: a run of the queue
-- that makes an offer's photos, which the background work looks for across every collection, and the link
-- a specification is shared by, which is found by the hash of the secret in it. What is read there has to
-- say the collection, and the offer cannot be asked for it, since it is nobody's until a collection has
-- been named. The policies that let the two be found are in
-- 20261222130000_offers_and_platforms_for_one_collection.
--
-- The other two because looking the collection up through the offer, once for every row, makes the lists
-- of offers slow: an offer's sets and the copies in them. Their policies still go through the offer. They
-- can turn to this column only in a later release, once no row can have been written without it.
--
-- The column is written by a trigger, on every insert and on every change of the parent or of the column
-- itself, so no write in the app has to remember it, none can set it to anything else, and the rows that
-- the previous release writes on this schema have it too. The trigger reads the offer with the rights of
-- whoever writes: one that is not there, or not the collection's acted for, leaves the column empty and
-- the foreign key and the policy to refuse the row, as before.
--
-- An offer never changes its collection, so nothing has to follow such a change. No foreign key to the
-- collection: the row goes with its offer, which goes with the collection.
--
-- Additive: four nullable columns, two functions, four triggers, and the offer's collection written once
-- into the new column of every existing row. No other column of any row is changed, and nothing is
-- dropped.

CREATE FUNCTION "offer_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "offer" p WHERE p."id" = NEW."offerId");
  RETURN NEW;
END;
$$;

CREATE FUNCTION "offer_set_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (
    SELECT p."collectionId" FROM "offer_set" s JOIN "offer" p ON p."id" = s."offerId" WHERE s."id" = NEW."offerSetId"
  );
  RETURN NEW;
END;
$$;

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger, and what it wrote
-- before is there for the updates below.
ALTER TABLE "offer_photo_generation" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "offer_photo_generation_collection" BEFORE INSERT OR UPDATE OF "offerId", "collectionId" ON "offer_photo_generation"
  FOR EACH ROW EXECUTE FUNCTION "offer_row_collection"();

ALTER TABLE "offer_specification_share_token" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "offer_specification_share_token_collection" BEFORE INSERT OR UPDATE OF "offerId", "collectionId" ON "offer_specification_share_token"
  FOR EACH ROW EXECUTE FUNCTION "offer_row_collection"();

ALTER TABLE "offer_set" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "offer_set_collection" BEFORE INSERT OR UPDATE OF "offerId", "collectionId" ON "offer_set"
  FOR EACH ROW EXECUTE FUNCTION "offer_row_collection"();

ALTER TABLE "offer_set_item" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "offer_set_item_collection" BEFORE INSERT OR UPDATE OF "offerSetId", "collectionId" ON "offer_set_item"
  FOR EACH ROW EXECUTE FUNCTION "offer_set_row_collection"();

-- Every existing row, once.
UPDATE "offer_photo_generation" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId";
UPDATE "offer_specification_share_token" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId";
UPDATE "offer_set" c SET "collectionId" = p."collectionId" FROM "offer" p WHERE p."id" = c."offerId";
UPDATE "offer_set_item" c SET "collectionId" = p."collectionId"
  FROM "offer_set" s JOIN "offer" p ON p."id" = s."offerId" WHERE s."id" = c."offerSetId";
