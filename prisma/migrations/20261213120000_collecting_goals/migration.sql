-- Collecting goals (#3124; ADR-0087): what the collector collects and to what standard.
--
-- Additive: five new tables and one new column with a default. Nothing is backfilled, rewritten or
-- dropped, and until a goal is defined nothing in the app reads any of it.
--
-- * `condition_preset` / `condition_preset_entry` — the collector's own ranking of conditions, in
--   tiers (equal `rank` is one tier), with the *good enough* line.
-- * `collecting_goal` — a named goal: the preset it names, the kinds of checklists it counts, paused.
-- * `collecting_goal_scope` — its scope lines: an area with its sub-areas, optional years, *except*.
-- * `collecting_goal_cert_step` — its certificate ladder: from a value, a certificate status.
-- * `item."keepThisOne"` — the per-copy marker that exempts a copy from every goal's rules.

-- ── Condition priority presets ───────────────────────────────────────────────

CREATE TABLE "condition_preset" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "goodEnoughRank" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "condition_preset_pkey" PRIMARY KEY ("id"),
    -- Null is the default line, after the last tier; a line is never above the first tier.
    CONSTRAINT "condition_preset_good_enough_rank_check"
        CHECK ("goodEnoughRank" IS NULL OR "goodEnoughRank" >= 0)
);

-- The goal editor's picker names them.
CREATE UNIQUE INDEX "condition_preset_collectionId_name_key"
    ON "condition_preset"("collectionId", "name");
CREATE INDEX "condition_preset_collectionId_sortOrder_idx"
    ON "condition_preset"("collectionId", "sortOrder");

ALTER TABLE "condition_preset" ADD CONSTRAINT "condition_preset_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One condition on a preset: at most once per preset (the key). Deleting the condition removes it.
CREATE TABLE "condition_preset_entry" (
    "presetId" TEXT NOT NULL,
    "conditionId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "condition_preset_entry_pkey" PRIMARY KEY ("presetId", "conditionId"),
    CONSTRAINT "condition_preset_entry_rank_check" CHECK ("rank" >= 0)
);

CREATE INDEX "condition_preset_entry_conditionId_idx"
    ON "condition_preset_entry"("conditionId");

ALTER TABLE "condition_preset_entry" ADD CONSTRAINT "condition_preset_entry_presetId_fkey"
    FOREIGN KEY ("presetId") REFERENCES "condition_preset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "condition_preset_entry" ADD CONSTRAINT "condition_preset_entry_conditionId_fkey"
    FOREIGN KEY ("conditionId") REFERENCES "stamp_condition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Collecting goals ─────────────────────────────────────────────────────────

CREATE TABLE "collecting_goal" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "presetId" TEXT,
    "countStandard" BOOLEAN NOT NULL DEFAULT true,
    "countSpecialised" BOOLEAN NOT NULL DEFAULT false,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collecting_goal_pkey" PRIMARY KEY ("id"),
    -- A goal counts at least one kind of checklist.
    CONSTRAINT "collecting_goal_checklist_kinds_check" CHECK ("countStandard" OR "countSpecialised")
);

CREATE UNIQUE INDEX "collecting_goal_collectionId_name_key"
    ON "collecting_goal"("collectionId", "name");
CREATE INDEX "collecting_goal_collectionId_sortOrder_idx"
    ON "collecting_goal"("collectionId", "sortOrder");
CREATE INDEX "collecting_goal_presetId_idx" ON "collecting_goal"("presetId");

ALTER TABLE "collecting_goal" ADD CONSTRAINT "collecting_goal_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- NO ACTION, not RESTRICT: a preset in use cannot be deleted, yet deleting a collection — which
-- cascades to the goals and the presets in one statement — is checked after both are gone.
ALTER TABLE "collecting_goal" ADD CONSTRAINT "collecting_goal_presetId_fkey"
    FOREIGN KEY ("presetId") REFERENCES "condition_preset"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- A scope line: an area with its sub-areas and an optional span of years. Deleting the area
-- removes its lines.
CREATE TABLE "collecting_goal_scope" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "collectionAreaId" TEXT NOT NULL,
    "yearFrom" INTEGER,
    "yearTo" INTEGER,
    "isExcept" BOOLEAN NOT NULL DEFAULT false,
    "countStandard" BOOLEAN,
    "countSpecialised" BOOLEAN,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "collecting_goal_scope_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "collecting_goal_scope_years_check"
        CHECK ("yearFrom" IS NULL OR "yearTo" IS NULL OR "yearFrom" <= "yearTo"),
    -- The line's own checklist kinds: both null (as the goal), or both stated with at least one on.
    CONSTRAINT "collecting_goal_scope_checklist_kinds_check" CHECK (
        ("countStandard" IS NULL AND "countSpecialised" IS NULL)
        OR ("countStandard" IS NOT NULL AND "countSpecialised" IS NOT NULL
            AND ("countStandard" OR "countSpecialised"))
    ),
    -- An *except* line removes a stamp whole, so it has no kinds of its own.
    CONSTRAINT "collecting_goal_scope_except_kinds_check"
        CHECK (NOT "isExcept" OR "countStandard" IS NULL)
);

CREATE INDEX "collecting_goal_scope_goalId_idx" ON "collecting_goal_scope"("goalId");
CREATE INDEX "collecting_goal_scope_collectionAreaId_idx"
    ON "collecting_goal_scope"("collectionAreaId");

ALTER TABLE "collecting_goal_scope" ADD CONSTRAINT "collecting_goal_scope_goalId_fkey"
    FOREIGN KEY ("goalId") REFERENCES "collecting_goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collecting_goal_scope" ADD CONSTRAINT "collecting_goal_scope_collectionAreaId_fkey"
    FOREIGN KEY ("collectionAreaId") REFERENCES "collection_area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A row of the certificate ladder: from a value in the collection's base currency, a certificate
-- status. Rows sharing a value are one step. Deleting the status removes its rows.
CREATE TABLE "collecting_goal_cert_step" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "minValue" DECIMAL(10,2) NOT NULL,
    "certificateStatusId" TEXT NOT NULL,

    CONSTRAINT "collecting_goal_cert_step_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "collecting_goal_cert_step_min_value_check" CHECK ("minValue" >= 0)
);

CREATE UNIQUE INDEX "collecting_goal_cert_step_unique"
    ON "collecting_goal_cert_step"("goalId", "minValue", "certificateStatusId");
CREATE INDEX "collecting_goal_cert_step_certificateStatusId_idx"
    ON "collecting_goal_cert_step"("certificateStatusId");

ALTER TABLE "collecting_goal_cert_step" ADD CONSTRAINT "collecting_goal_cert_step_goalId_fkey"
    FOREIGN KEY ("goalId") REFERENCES "collecting_goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collecting_goal_cert_step" ADD CONSTRAINT "collecting_goal_cert_step_certificateStatusId_fkey"
    FOREIGN KEY ("certificateStatusId") REFERENCES "certificate_status"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── The per-copy marker ──────────────────────────────────────────────────────

-- *Keep this one*: false on every existing copy, which is what no marker means.
ALTER TABLE "item" ADD COLUMN "keepThisOne" BOOLEAN NOT NULL DEFAULT false;
