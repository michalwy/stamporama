-- Which background jobs run at this moment, which wait and in what order (#3636; ADR-0101).
--
-- Additive: a new table. The previous release neither reads nor writes it.
--
-- The latest picture only: a row for each process that works, and one for the queues, each written over every
-- ten seconds.
--
-- **It says nothing of what a job is about**: no name of a person or a thing, no address, text or file name, no
-- error, no parameter and no identifier. The check holds every text in it to the form of a job's name, a class
-- or a time, so nothing with a space or an @ can get in. Which fields there are is held by
-- `tests/integration/jobs-now.test.ts`.

-- CreateTable
CREATE TABLE "background_jobs_now" (
    "source" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(6) NOT NULL,
    "endsAt" TIMESTAMPTZ(6),
    "picture" JSONB NOT NULL,

    CONSTRAINT "background_jobs_now_pkey" PRIMARY KEY ("source"),
    CONSTRAINT "background_jobs_now_picture_check" CHECK (
      NOT jsonb_path_exists("picture", '$.** ? (@.type() == "string" && !(@ like_regex "^[A-Za-z0-9._:-]{1,60}$"))')
    )
);
