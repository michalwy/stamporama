-- Formats as a second axis of a collecting goal (#3173): a goal may collect each stamp in one or
-- more format rows — a single, a pair — each a position of its own, filled by any format in the row.
--
-- Additive: three new tables and two new columns, both defaulting to false. Nothing is backfilled,
-- rewritten or dropped: every existing goal reads *Any format* (`byFormat` false) exactly as before,
-- and every existing scope line reads *as the goal* (`ownFormats` false).

ALTER TABLE "collecting_goal" ADD COLUMN "byFormat" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "collecting_goal_scope" ADD COLUMN "ownFormats" BOOLEAN NOT NULL DEFAULT false;
-- An *except* line removes a stamp whole, so it has no format rows of its own either.
ALTER TABLE "collecting_goal_scope" ADD CONSTRAINT "collecting_goal_scope_except_formats_check"
    CHECK (NOT "isExcept" OR NOT "ownFormats");

-- A format row of a goal: a position of its own for every stamp in the goal's scope.
CREATE TABLE "collecting_goal_format_row" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "collecting_goal_format_row_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "collecting_goal_format_row_goalId_idx" ON "collecting_goal_format_row"("goalId");

ALTER TABLE "collecting_goal_format_row" ADD CONSTRAINT "collecting_goal_format_row_goalId_fkey"
    FOREIGN KEY ("goalId") REFERENCES "collecting_goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A format on a row; `formatId` null is the single (ADR-0020).
CREATE TABLE "collecting_goal_format" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "formatId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "collecting_goal_format_pkey" PRIMARY KEY ("id")
);

-- A format sits in one row of a goal at most — the single too, hence NULLS NOT DISTINCT (ADR-0006),
-- which the schema cannot declare.
CREATE UNIQUE INDEX "collecting_goal_format_goalId_formatId_key"
    ON "collecting_goal_format"("goalId", "formatId")
    NULLS NOT DISTINCT;
CREATE INDEX "collecting_goal_format_rowId_idx" ON "collecting_goal_format"("rowId");
CREATE INDEX "collecting_goal_format_formatId_idx" ON "collecting_goal_format"("formatId");

ALTER TABLE "collecting_goal_format" ADD CONSTRAINT "collecting_goal_format_goalId_fkey"
    FOREIGN KEY ("goalId") REFERENCES "collecting_goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collecting_goal_format" ADD CONSTRAINT "collecting_goal_format_rowId_fkey"
    FOREIGN KEY ("rowId") REFERENCES "collecting_goal_format_row"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- A format a goal collects is refused a delete in the app (`isFormatInUse`); the cascade serves a
-- whole collection's delete.
ALTER TABLE "collecting_goal_format" ADD CONSTRAINT "collecting_goal_format_formatId_fkey"
    FOREIGN KEY ("formatId") REFERENCES "stamp_format"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A scope line's own choice of its goal's rows, read while the line's `ownFormats` is true.
CREATE TABLE "collecting_goal_scope_format_row" (
    "scopeId" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,

    CONSTRAINT "collecting_goal_scope_format_row_pkey" PRIMARY KEY ("scopeId", "rowId")
);

CREATE INDEX "collecting_goal_scope_format_row_rowId_idx" ON "collecting_goal_scope_format_row"("rowId");

ALTER TABLE "collecting_goal_scope_format_row" ADD CONSTRAINT "collecting_goal_scope_format_row_scopeId_fkey"
    FOREIGN KEY ("scopeId") REFERENCES "collecting_goal_scope"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collecting_goal_scope_format_row" ADD CONSTRAINT "collecting_goal_scope_format_row_rowId_fkey"
    FOREIGN KEY ("rowId") REFERENCES "collecting_goal_format_row"("id") ON DELETE CASCADE ON UPDATE CASCADE;
