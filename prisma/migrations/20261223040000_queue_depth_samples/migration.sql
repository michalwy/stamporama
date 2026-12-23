-- How long each background queue is, every few minutes (#3509).
--
-- Additive: one new table, nothing backfilled and nothing else touched. The installation's own, so it has
-- no policy: it says how much waits in a queue, never whose it is. Pruned after 30 days, with the job
-- timings, by `job-timing-cleanup`.

-- CreateTable
CREATE TABLE "queue_depth_sample" (
    "id" TEXT NOT NULL,
    "queue" TEXT NOT NULL,
    "sampledAt" TIMESTAMP(3) NOT NULL,
    "waiting" INTEGER NOT NULL,
    "oldestWaitingSeconds" INTEGER NOT NULL,
    "inHand" INTEGER NOT NULL,

    CONSTRAINT "queue_depth_sample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "queue_depth_sample_queue_sampledAt_idx" ON "queue_depth_sample"("queue", "sampledAt");

-- CreateIndex
CREATE INDEX "queue_depth_sample_sampledAt_idx" ON "queue_depth_sample"("sampledAt");
