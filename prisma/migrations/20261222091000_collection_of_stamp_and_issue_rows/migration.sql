-- The rows of a stamp and of an issue say which collection they are in (#3464; ADR-0095, decision 1).
--
-- The policies of 20261222090000_areas_issues_stamps_and_prices_for_one_collection look a child row's
-- collection up through its parent. Measured on a collection of 20,000 stamps, that makes lists slow
-- where PostgreSQL reads many rows of a child table: it looks the parent up once for each row, or reads
-- the whole of `stamp` first. These eight tables are the ones where it showed: catalogue numbers and
-- prices, the unsettled price, the translations of a stamp and of an issue, the areas of a stamp, an
-- issue's stamps and an issue's numbers.
--
-- So each gets the collection of its parent in a column of its own. **The policies do not use it yet**:
-- they go on through the parent, and turn to the column in a later release, when no older version
-- writes any more.
--
-- The column is written by a trigger, on every insert and on every change of the parent or of the
-- column itself, so no write in the app has to remember it, none can set it to anything else, and the
-- rows that the previous release writes on this schema have it too. The trigger reads the parent with
-- the rights of whoever writes: a parent that is not there, or not the collection's acted for, leaves
-- the column empty and the foreign key and the policy to refuse the row, as before.
--
-- A stamp and an issue never change their collection, so nothing has to follow such a change. No
-- foreign key to the collection: the row goes with its parent, which goes with the collection. No
-- index: no statement measured would use one.
--
-- Additive: eight nullable columns, two functions, eight triggers, and the parent's collection written
-- once into the new column of every existing row. No other column of any row is changed, and nothing is
-- dropped.

CREATE FUNCTION "stamp_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "stamp" p WHERE p."id" = NEW."stampId");
  RETURN NEW;
END;
$$;

CREATE FUNCTION "issue_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "issue" p WHERE p."id" = NEW."issueId");
  RETURN NEW;
END;
$$;

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger, and what it wrote
-- before is there for the updates below.
ALTER TABLE "stamp_translation" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "stamp_translation_collection" BEFORE INSERT OR UPDATE OF "stampId", "collectionId" ON "stamp_translation"
  FOR EACH ROW EXECUTE FUNCTION "stamp_row_collection"();

ALTER TABLE "stamp_collection_area" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "stamp_collection_area_collection" BEFORE INSERT OR UPDATE OF "stampId", "collectionId" ON "stamp_collection_area"
  FOR EACH ROW EXECUTE FUNCTION "stamp_row_collection"();

ALTER TABLE "stamp_catalog_number" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "stamp_catalog_number_collection" BEFORE INSERT OR UPDATE OF "stampId", "collectionId" ON "stamp_catalog_number"
  FOR EACH ROW EXECUTE FUNCTION "stamp_row_collection"();

ALTER TABLE "stamp_catalog_price" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "stamp_catalog_price_collection" BEFORE INSERT OR UPDATE OF "stampId", "collectionId" ON "stamp_catalog_price"
  FOR EACH ROW EXECUTE FUNCTION "stamp_row_collection"();

ALTER TABLE "stamp_unsettled_price" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "stamp_unsettled_price_collection" BEFORE INSERT OR UPDATE OF "stampId", "collectionId" ON "stamp_unsettled_price"
  FOR EACH ROW EXECUTE FUNCTION "stamp_row_collection"();

ALTER TABLE "issue_translation" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "issue_translation_collection" BEFORE INSERT OR UPDATE OF "issueId", "collectionId" ON "issue_translation"
  FOR EACH ROW EXECUTE FUNCTION "issue_row_collection"();

ALTER TABLE "issue_catalog_number" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "issue_catalog_number_collection" BEFORE INSERT OR UPDATE OF "issueId", "collectionId" ON "issue_catalog_number"
  FOR EACH ROW EXECUTE FUNCTION "issue_row_collection"();

ALTER TABLE "issue_member" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "issue_member_collection" BEFORE INSERT OR UPDATE OF "issueId", "collectionId" ON "issue_member"
  FOR EACH ROW EXECUTE FUNCTION "issue_row_collection"();

-- Every existing row, once.
UPDATE "stamp_translation" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId";
UPDATE "stamp_collection_area" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId";
UPDATE "stamp_catalog_number" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId";
UPDATE "stamp_catalog_price" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId";
UPDATE "stamp_unsettled_price" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId";
UPDATE "issue_translation" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId";
UPDATE "issue_catalog_number" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId";
UPDATE "issue_member" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId";
