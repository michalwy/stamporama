-- Background job timing (#3315).
--
-- Additive: two new tables, nothing backfilled and nothing else touched. The job registry writes a
-- row per run of every background job, and a periodic sample of how long the event loop was
-- blocked; both are pruned after 30 days by a job of the registry.

-- CreateTable
CREATE TABLE "background_job_run" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "error" TEXT,

    CONSTRAINT "background_job_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_loop_sample" (
    "id" TEXT NOT NULL,
    "sampledAt" TIMESTAMP(3) NOT NULL,
    "windowMs" INTEGER NOT NULL,
    "maxMs" DOUBLE PRECISION NOT NULL,
    "p99Ms" DOUBLE PRECISION NOT NULL,
    "meanMs" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "event_loop_sample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "background_job_run_job_startedAt_idx" ON "background_job_run"("job", "startedAt");

-- CreateIndex
CREATE INDEX "background_job_run_startedAt_idx" ON "background_job_run"("startedAt");

-- CreateIndex
CREATE INDEX "event_loop_sample_sampledAt_idx" ON "event_loop_sample"("sampledAt");
