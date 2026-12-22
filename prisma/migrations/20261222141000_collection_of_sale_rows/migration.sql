-- Three kinds of row that hang on a sale say which collection they are in (#3469; ADR-0095, decisions 1,
-- 3 and 5).
--
-- The link the buyer of a sale opens because it is found before anybody knows which collection to act
-- for, by the hash of the secret in it. What is read there has to say the collection, and the sale cannot
-- be asked for it, since it is nobody's until a collection has been named. The policy that lets it be
-- found is in 20261222140000_sales_proposals_and_contacts_for_one_collection.
--
-- The other two, a sale's lines and the copies on them, because looking the collection up through the
-- sale, once for every row, makes the lists slow that ask of every copy whether it is sold. Their policies
-- still go through the sale. They can turn to this column only in a later release, once no row can have
-- been written without it.
--
-- The column is written by a trigger, on every insert and on every change of the parent or of the column
-- itself, so no write in the app has to remember it, none can set it to anything else, and the rows that
-- the previous release writes on this schema have it too. The trigger reads the sale with the rights of
-- whoever writes: one that is not there, or not the collection's acted for, leaves the column empty and
-- the foreign key and the policy to refuse the row, as before.
--
-- A sale never changes its collection, so nothing has to follow such a change. No foreign key to the
-- collection: the row goes with its sale, which goes with the collection.
--
-- Additive: three nullable columns, two functions, three triggers, and the sale's collection written once
-- into the new column of every existing row. No other column of any row is changed, and nothing is
-- dropped.

CREATE FUNCTION "sale_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (SELECT p."collectionId" FROM "sale" p WHERE p."id" = NEW."saleId");
  RETURN NEW;
END;
$$;

CREATE FUNCTION "sale_line_row_collection"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."collectionId" := (
    SELECT p."collectionId" FROM "sale_line" l JOIN "sale" p ON p."id" = l."saleId" WHERE l."id" = NEW."saleLineId"
  );
  RETURN NEW;
END;
$$;

-- Each statement of a migration here is a transaction of its own, so the trigger comes before the rows
-- there are: what the previous release writes from here on is filled by the trigger, and what it wrote
-- before is there for the updates below.
ALTER TABLE "sale_share_token" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "sale_share_token_collection" BEFORE INSERT OR UPDATE OF "saleId", "collectionId" ON "sale_share_token"
  FOR EACH ROW EXECUTE FUNCTION "sale_row_collection"();

ALTER TABLE "sale_line" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "sale_line_collection" BEFORE INSERT OR UPDATE OF "saleId", "collectionId" ON "sale_line"
  FOR EACH ROW EXECUTE FUNCTION "sale_row_collection"();

ALTER TABLE "sale_line_item" ADD COLUMN "collectionId" TEXT;
CREATE TRIGGER "sale_line_item_collection" BEFORE INSERT OR UPDATE OF "saleLineId", "collectionId" ON "sale_line_item"
  FOR EACH ROW EXECUTE FUNCTION "sale_line_row_collection"();

-- Every existing row, once.
UPDATE "sale_share_token" c SET "collectionId" = p."collectionId" FROM "sale" p WHERE p."id" = c."saleId";
UPDATE "sale_line" c SET "collectionId" = p."collectionId" FROM "sale" p WHERE p."id" = c."saleId";
UPDATE "sale_line_item" c SET "collectionId" = p."collectionId"
  FROM "sale_line" l JOIN "sale" p ON p."id" = l."saleId" WHERE l."id" = c."saleLineId";
