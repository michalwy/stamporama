-- Rate limits are counted in the database (#3449; ADR-0094 §9), so several copies of the app count
-- together and a restart forgets nothing.
--
-- Additive: two new tables, nothing else touched. Neither belongs to a collection; both are the
-- installation's own (ADR-0095 §4).
--
-- **Both are UNLOGGED.** A count is worth nothing after a crash (PostgreSQL then empties the table,
-- and every window starts again, which is what a restart of the app did until now), and leaving the
-- write-ahead log out means a request under a limit does not wait for the disk. That matters most
-- where it is hardest to see: the photos of one shared page are asked for together, by one address,
-- so they queue for the same row, and each would hold it for a flush. Prisma cannot say UNLOGGED
-- in the schema and `prisma migrate diff` does not report it.

-- The app's own fixed windows (`src/lib/rate-limit-store.ts`). `key` is a digest: it holds what is
-- limited and who is knocking, and an address never reaches the table as it arrived. `endsAt` is an
-- instant (with a time zone), because it is compared with the database's own `now()`.
CREATE UNLOGGED TABLE "rate_limit_window" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_limit_window_pkey" PRIMARY KEY ("key")
);

-- What finds the windows that have ended.
CREATE INDEX "rate_limit_window_endsAt_idx" ON "rate_limit_window"("endsAt");

-- The sign-in library's own (Better Auth's `rateLimit` model, `rateLimit.storage: "database"`), in the
-- shape it asks for. Its `key` is stored as a digest too (`src/lib/auth-rate-limit.ts`), and it
-- deletes its old rows itself.
CREATE UNLOGGED TABLE "rate_limit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lastRequest" BIGINT NOT NULL,

    CONSTRAINT "rate_limit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rate_limit_key_key" ON "rate_limit"("key");
