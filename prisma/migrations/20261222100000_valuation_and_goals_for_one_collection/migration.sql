-- The database keeps one collection's rows from another: valuation and collecting goals
-- (#3465; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that: a price observation, a goal.
--   * One that does not belongs to its parent, and its rows go where the parent's go. The policies
--     look the parent up by its primary key, and through the parent's own collection.
--   * A link between two rows belongs to the one it describes: a step to its goal or its preset, an
--     area's daily value to the day's record, a format row chosen by a line of a goal's scope to the
--     line, and so to the goal. Whether the other end is the same collection's is checked where the
--     link is written, as before.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Valuation ──

ALTER TABLE "valuation_method_role" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "valuation_method_role"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_format_factor" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_format_factor"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "price_observation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "price_observation"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "exchange_rate" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "exchange_rate"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "collection_value_snapshot" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_value_snapshot"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "collection_area_value_snapshot" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collection_area_value_snapshot"
    USING (EXISTS (
        SELECT 1 FROM "collection_value_snapshot" p
        WHERE p."id" = "collection_area_value_snapshot"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collection_value_snapshot" p
        WHERE p."id" = "collection_area_value_snapshot"."snapshotId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Certificates and presets ──

ALTER TABLE "certificate_status" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "certificate_status"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "certificate_status_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "certificate_status_translation"
    USING (EXISTS (
        SELECT 1 FROM "certificate_status" p
        WHERE p."id" = "certificate_status_translation"."certificateStatusId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "certificate_status" p
        WHERE p."id" = "certificate_status_translation"."certificateStatusId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "certificate_preset" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "certificate_preset"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "certificate_preset_step" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "certificate_preset_step"
    USING (EXISTS (
        SELECT 1 FROM "certificate_preset" p
        WHERE p."id" = "certificate_preset_step"."presetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "certificate_preset" p
        WHERE p."id" = "certificate_preset_step"."presetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "condition_preset" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "condition_preset"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "condition_preset_entry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "condition_preset_entry"
    USING (EXISTS (
        SELECT 1 FROM "condition_preset" p
        WHERE p."id" = "condition_preset_entry"."presetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "condition_preset" p
        WHERE p."id" = "condition_preset_entry"."presetId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Collecting goals ──

ALTER TABLE "collecting_goal" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "collecting_goal_scope" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal_scope"
    USING (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_scope"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_scope"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collecting_goal_format_row" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal_format_row"
    USING (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_format_row"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_format_row"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collecting_goal_format" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal_format"
    USING (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_format"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_format"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collecting_goal_cert_step" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal_cert_step"
    USING (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_cert_step"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collecting_goal" p
        WHERE p."id" = "collecting_goal_cert_step"."goalId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "collecting_goal_scope_format_row" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "collecting_goal_scope_format_row"
    USING (EXISTS (
        SELECT 1 FROM "collecting_goal_scope" m JOIN "collecting_goal" p ON p."id" = m."goalId"
        WHERE m."id" = "collecting_goal_scope_format_row"."scopeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "collecting_goal_scope" m JOIN "collecting_goal" p ON p."id" = m."goalId"
        WHERE m."id" = "collecting_goal_scope_format_row"."scopeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
