-- Background work runs in the one process that holds a lease (#3450; ADR-0094 decision 6).
--
-- Additive: one new table and one new column that may be empty. The previous release neither reads
-- the table nor names the column, so it works on this schema as before.

-- One row per lease, by name; `background-work` is the first. The installation's own: no collection.
-- `holder` is the random id of a process, `term` grows by one with each new holding, `endsAt` is by
-- the database's clock, to the microsecond, so a lease given back has ended for whoever asks next.
-- Not UNLOGGED, unlike the rate limits: a crash of the database would empty the table, and a second
-- process would take a lease its holder still counts on.
CREATE TABLE "lease" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "term" INTEGER NOT NULL,
    "endsAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "lease_pkey" PRIMARY KEY ("name")
);

-- Which process a sample is from: every process samples its own event loop. Empty for a sample
-- written before this, when there was one.
ALTER TABLE "event_loop_sample" ADD COLUMN "process" TEXT;
