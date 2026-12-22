-- What one process kept in its memory and another could not see (#3451; ADR-0094 §9): how far a pass
-- of generating offers has got, what an AI read is doing, and Allegro connections being made.
--
-- Additive: three new tables and one new column that may be empty. The previous release reads and
-- writes none of them, and keeps its own in memory as before.
--
-- Every time below is compared with the database's own `now()`, so each is an instant with a zone.

-- A confirmed pass of the offer generator while it runs, under the id its dialog made for it. The row
-- goes when the pass ends; one left by a process that died says nothing after ten minutes and goes
-- with the collection's next pass.
CREATE TABLE "offer_generation_progress" (
    "collectionId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "done" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "countingSince" TIMESTAMPTZ(3),
    "reportedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "offer_generation_progress_pkey" PRIMARY KEY ("collectionId", "runId")
);

ALTER TABLE "offer_generation_progress" ADD CONSTRAINT "offer_generation_progress_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What a tile's AI read is doing, one short line on the read's own queue row, so whoever may write it
-- is whoever has claimed the read. Empty except while the read runs.
ALTER TABLE "scan_tile_suggestion" ADD COLUMN "progress" TEXT;

-- An Allegro connection being made with a code, one per collection. The device code is sealed with
-- `STAMPORAMA_SECRET_KEY`, as the tokens in `allegro_connection` are.
CREATE TABLE "allegro_device_flow" (
    "collectionId" TEXT NOT NULL,
    "deviceCodeSealed" TEXT NOT NULL,
    "intervalMs" INTEGER NOT NULL,
    "nextPollAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "allegro_device_flow_pkey" PRIMARY KEY ("collectionId")
);

ALTER TABLE "allegro_device_flow" ADD CONSTRAINT "allegro_device_flow_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A sign-in on Allegro under way, found by the hash of its `state`: the `state` itself is only in the
-- address the browser was sent to. `sessionId` is the sign-in session that started it (#2745); no
-- foreign key, since what matters is only whether the same session comes back.
CREATE TABLE "allegro_code_flow" (
    "stateHash" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "allegro_code_flow_pkey" PRIMARY KEY ("stateHash")
);

CREATE INDEX "allegro_code_flow_collectionId_idx" ON "allegro_code_flow"("collectionId");

ALTER TABLE "allegro_code_flow" ADD CONSTRAINT "allegro_code_flow_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
