-- Three kinds of row that hang on a copy say which collection they are in (#3466; ADR-0095, decision 1).
--
-- The policies of 20261222110000_copies_and_locations_for_one_collection look such a row's collection up
-- through its copy. Measured on 10,000 copies, that makes the Copies list slow where PostgreSQL reads
-- many of them: every page counts the earlier variants of each copy it orders, a search reads the stamps
-- on every copy, and the lists of what is kept off a platform read every such mark. The stamps a copy
-- may be are few and stay with their copy.
--
-- So each of the three gets the collection of its copy in a column of its own, as the rows of a stamp and
-- of an issue did in 20261222091000_collection_of_stamp_and_issue_rows. **The policies do not use it
-- yet**: they go on through the copy, and turn to the column in a later release, when no older version
-- writes any more.
--
-- The column is written by a trigger, on every insert and on every change of the copy or of the column
-- itself, so no write in the app has to remember it, none can set it to anything else, and the rows that
-- the previous release writes on this schema have it too. The trigger reads the copy with the rights of
-- whoever writes: one that is not there, or not the collection's acted for, leaves the column empty and
-- the foreign key and the policy to refuse the row, as before.
--
-- A copy never changes its collection, so nothing has to follow such a change. No foreign key to the
-- collection: the row goes with its copy, which goes with the collection. No index: no statement
-- measured would use one.
--
-- Additive: three nullable columns, a function, three triggers, and the copy's collection written once
-- into the new column of every existing row. No other column of any row is changed, and nothing is
-- dropped.

CREATE FUNCTION "item_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "item" p WHERE p."id" = NEW."itemId");
  RETURN NEW;
END;
$$;

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger, and what it wrote
-- before is there for the updates below.
ALTER TABLE "item_stamp" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "item_stamp_collection" BEFORE INSERT OR UPDATE OF "itemId", "collectionId" ON "item_stamp"
  FOR EACH ROW EXECUTE FUNCTION "item_row_collection"();

ALTER TABLE "item_platform_exclusion" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "item_platform_exclusion_collection" BEFORE INSERT OR UPDATE OF "itemId", "collectionId" ON "item_platform_exclusion"
  FOR EACH ROW EXECUTE FUNCTION "item_row_collection"();

ALTER TABLE "item_variant_history" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "item_variant_history_collection" BEFORE INSERT OR UPDATE OF "itemId", "collectionId" ON "item_variant_history"
  FOR EACH ROW EXECUTE FUNCTION "item_row_collection"();

-- Every existing row, once.
UPDATE "item_stamp" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId";
UPDATE "item_platform_exclusion" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId";
UPDATE "item_variant_history" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId";
