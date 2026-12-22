-- The database keeps one collection's rows from another, for the last tables that were left: what the AI
-- reads and proposes, connected apps, one-time links, imports and what people report (#3473; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said for whom it acts, with a setting that ends with the
-- transaction. Not set, or empty, it is nobody's id. From here on every table has a policy, except the
-- installation's own.
--
--   * Nearly every table here says which collection it is in, and is compared by that. A row of an import
--     belongs to its import, and a candidate of a photo read to its read.
--   * An app connected by signing in belongs to the person who connected it and not to a collection: one
--     connection may reach several of theirs. Those tables are compared by the person, for writing too.
--   * Tokens, codes and links are found by the hash of the secret somebody brings, before a person or a
--     collection is known: the policies called credential, for reading only.
--   * The background work finds the reads, batches and runs that wait, in every collection, and does the
--     work itself acting for the collection each row names.
--   * A report about the app belongs to whoever runs the installation. Anybody may send one, which reads
--     nothing, not even the report itself, and only the administration reads and changes them.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── AI ──

ALTER TABLE "ai_suggestion_settings" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_suggestion_settings"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "ai_usage" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_usage"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "scan_tile_suggestion" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_suggestion"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- The tiles waiting for the AI are found in every collection. Reading one is then done acting for its
-- collection.
CREATE POLICY "background_work" ON "scan_tile_suggestion" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "scan_tile_condition_read" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "scan_tile_condition_read"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "scan_tile_condition_read" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "ai_photo_read" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_photo_read"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "ai_photo_read" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "ai_photo_read_candidate" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_photo_read_candidate"
    USING (EXISTS (
        SELECT 1 FROM "ai_photo_read" p
        WHERE p."id" = "ai_photo_read_candidate"."readId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "ai_photo_read" p
        WHERE p."id" = "ai_photo_read_candidate"."readId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "ai_catalogue_fill_run" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_catalogue_fill_run"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "ai_catalogue_fill_run" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "ai_catalogue_proposal" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_catalogue_proposal"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "ai_compare_run" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_compare_run"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "ai_compare_run" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "ai_batch" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_batch"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "ai_batch" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

ALTER TABLE "ai_batch_read" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "ai_batch_read"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "background_work" ON "ai_batch_read" FOR SELECT
    USING (current_setting('stamporama.task', true) = 'background_work');

-- ── The extension, one-time links and imports ──

ALTER TABLE "assistant_token" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "assistant_token"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- Whoever calls with a token has brought nothing else: the row whose hash is that value's is read by it, and
-- says which collection to act for from there.
CREATE POLICY "credential" ON "assistant_token" FOR SELECT
    USING ("tokenHash" = current_setting('stamporama.credential', true));

ALTER TABLE "assistant_registration_code" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "assistant_registration_code"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "credential" ON "assistant_registration_code" FOR SELECT
    USING ("codeHash" = current_setting('stamporama.credential', true));

ALTER TABLE "agent_file_link" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "agent_file_link"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

CREATE POLICY "credential" ON "agent_file_link" FOR SELECT
    USING ("keyHash" = current_setting('stamporama.credential', true));

ALTER TABLE "agent_import" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "agent_import"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "agent_import_row" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "agent_import_row"
    USING (EXISTS (
        SELECT 1 FROM "agent_import" p
        WHERE p."id" = "agent_import_row"."importId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "agent_import" p
        WHERE p."id" = "agent_import_row"."importId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Apps connected by signing in ──

ALTER TABLE "oauth_authorization_code" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "person_scope" ON "oauth_authorization_code"
    USING ("userId" = current_setting('stamporama.person_id', true))
    WITH CHECK ("userId" = current_setting('stamporama.person_id', true));

-- An app brings a code or a token, and the row says whose it is.
CREATE POLICY "credential" ON "oauth_authorization_code" FOR SELECT
    USING ("codeHash" = current_setting('stamporama.credential', true));

ALTER TABLE "oauth_grant" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "person_scope" ON "oauth_grant"
    USING ("userId" = current_setting('stamporama.person_id', true))
    WITH CHECK ("userId" = current_setting('stamporama.person_id', true));

CREATE POLICY "credential" ON "oauth_grant" FOR SELECT
    USING (current_setting('stamporama.credential', true) IN ("accessTokenHash", "refreshTokenHash", "previousRefreshTokenHash"));

ALTER TABLE "oauth_grant_collection" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "person_scope" ON "oauth_grant_collection"
    USING (EXISTS (
        SELECT 1 FROM "oauth_grant" p
        WHERE p."id" = "oauth_grant_collection"."grantId" AND p."userId" = current_setting('stamporama.person_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "oauth_grant" p
        WHERE p."id" = "oauth_grant_collection"."grantId" AND p."userId" = current_setting('stamporama.person_id', true)
    ));

-- ── What people report ──

ALTER TABLE "feedback_report" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "administration" ON "feedback_report"
    USING (current_setting('stamporama.task', true) = 'administration')
    WITH CHECK (current_setting('stamporama.task', true) = 'administration');

CREATE POLICY "feedback" ON "feedback_report" FOR INSERT
    WITH CHECK (current_setting('stamporama.task', true) = 'feedback');

ALTER TABLE "feedback_attachment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "administration" ON "feedback_attachment"
    USING (current_setting('stamporama.task', true) = 'administration')
    WITH CHECK (current_setting('stamporama.task', true) = 'administration');

CREATE POLICY "feedback" ON "feedback_attachment" FOR INSERT
    WITH CHECK (current_setting('stamporama.task', true) = 'feedback');
