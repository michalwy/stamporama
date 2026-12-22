-- The rows of a stamp, an issue and a copy are kept to one collection by their own column (#3521;
-- ADR-0095, decision 1).
--
-- 20261222091000_collection_of_stamp_and_issue_rows (#3464) and 20261222111000_collection_of_copy_rows
-- (#3466) gave eleven tables their parent's collection in a column of their own, written by a trigger on
-- every insert and on every change of the parent or of the column. Their policies went on through the
-- parent, because a policy may rely on a new column only in a release after the one that brought it.
-- v1.56.1 brought these, so from here on the policy `collection_scope` of each compares the column, for
-- reading and for writing, and no longer looks the parent up once for each row.
--
-- What a policy lets through stays the same: the column says what the parent says. A row for a parent of
-- another collection is still refused, because the trigger, which reads as whoever writes, does not find
-- that parent and leaves the column empty, and an empty column is no collection's.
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
UPDATE "stamp_translation" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId" AND c."collectionId" IS NULL;
UPDATE "stamp_collection_area" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId" AND c."collectionId" IS NULL;
UPDATE "stamp_catalog_number" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId" AND c."collectionId" IS NULL;
UPDATE "stamp_catalog_price" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId" AND c."collectionId" IS NULL;
UPDATE "stamp_unsettled_price" c SET "collectionId" = p."collectionId" FROM "stamp" p WHERE p."id" = c."stampId" AND c."collectionId" IS NULL;
UPDATE "issue_translation" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId" AND c."collectionId" IS NULL;
UPDATE "issue_catalog_number" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId" AND c."collectionId" IS NULL;
UPDATE "issue_member" c SET "collectionId" = p."collectionId" FROM "issue" p WHERE p."id" = c."issueId" AND c."collectionId" IS NULL;
UPDATE "item_stamp" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId" AND c."collectionId" IS NULL;
UPDATE "item_platform_exclusion" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId" AND c."collectionId" IS NULL;
UPDATE "item_variant_history" c SET "collectionId" = p."collectionId" FROM "item" p WHERE p."id" = c."itemId" AND c."collectionId" IS NULL;

-- From here on every row says whose it is.
ALTER TABLE "stamp_translation" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "stamp_collection_area" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "stamp_catalog_number" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "stamp_catalog_price" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "stamp_unsettled_price" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "issue_translation" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "issue_catalog_number" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "issue_member" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "item_stamp" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "item_platform_exclusion" ALTER COLUMN "collectionId" SET NOT NULL;
ALTER TABLE "item_variant_history" ALTER COLUMN "collectionId" SET NOT NULL;

-- And the policy asks the row alone.
ALTER POLICY "collection_scope" ON "stamp_translation"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "stamp_collection_area"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "stamp_catalog_number"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "stamp_catalog_price"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "stamp_unsettled_price"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "issue_translation"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "issue_catalog_number"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "issue_member"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "item_stamp"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "item_platform_exclusion"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER POLICY "collection_scope" ON "item_variant_history"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));
