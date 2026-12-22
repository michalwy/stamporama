-- The database keeps one collection's rows from another, first tables (#3462; ADR-0095).
--
-- Row-level security on five tables. A row is read or written only in a transaction that has said whom
-- it acts for, with a setting that ends with the transaction:
--
--   stamporama.collection_id   the collection it acts for        policy collection_scope, read and write
--   stamporama.person_id       the person whose own rows it reads   policy person_scope, read only
--   stamporama.task            a named task that reads across collections, read only: the policies
--                              background_work and administration, each called what its task is
--
-- With none of them set a comparison below is not true, so no row is read and none is written. An empty
-- setting, which is what a finished transaction leaves on its connection, is nobody's id.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── The collection itself ──

ALTER TABLE "collection" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection"
    USING ("id" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("id" = current_setting('stamporama.collection_id', true));

-- A person's list of collections, and finding the one an address names.
CREATE POLICY "person_scope" ON "collection" FOR SELECT
    USING ("ownerId" = current_setting('stamporama.person_id', true));

-- Which collections a sweep has to visit.
CREATE POLICY "background_work" ON "collection" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

-- The administrator's lists.
CREATE POLICY "administration" ON "collection" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'administration');

-- ── What the screens keep for a collection ──

ALTER TABLE "collection_overview_area" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_overview_area"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "list_preset" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "list_preset"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "sidebar_pin" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "sidebar_pin"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── The mail queue ──

ALTER TABLE "mail_message" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "mail_message"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- Finding the next message to send. Claiming and sending it is done acting for its collection.
CREATE POLICY "background_work" ON "mail_message" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');
