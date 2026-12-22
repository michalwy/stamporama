-- One account row per person of a provider, and a table for spent grants (#3478; ADR-0096 decisions 3, 6
-- and 10).
--
-- Additive: one unique index and one new table. No row is changed. The previous release works on this
-- schema as before: the only account row it ever writes is a person's own password, under the person's
-- own id, once.

-- Every row there is satisfies the key. Should an installation hold equal rows after all, the migration
-- names them and stops before it has done anything: two rows can hold different passwords, so which one
-- is right is not for a migration to say. The lock lets people sign in and keeps a new row out between
-- this look and the index.
DO $$
DECLARE
    "repeated" INTEGER;
    "named" TEXT;
BEGIN
    LOCK TABLE "account" IN SHARE MODE;

    SELECT count(*), string_agg("line", '; ' ORDER BY "line") INTO "repeated", "named"
    FROM (
        SELECT format('providerId %s, accountId %s: rows %s', "providerId", "accountId",
                      string_agg("id", ', ' ORDER BY "createdAt", "id")) AS "line"
        FROM "account"
        GROUP BY "providerId", "accountId"
        HAVING count(*) > 1
    ) AS "equal";

    IF "repeated" > 0 THEN
        RAISE EXCEPTION USING
            ERRCODE = 'unique_violation',
            MESSAGE = format('The table "account" has more than one row for the same person of the same provider (%s found), so this migration stopped and changed nothing.', "repeated"),
            DETAIL = "named",
            HINT = 'Back up the database, decide which row of each is the right one (they can hold different passwords) and delete the others by hand. Then run "pnpm exec prisma migrate resolve --rolled-back 20261222060000_account_key_and_spent_grants" and update again.';
    END IF;
END $$;

CREATE UNIQUE INDEX "account_providerId_accountId_key" ON "account"("providerId", "accountId");

-- The grants already used to create a collection, by the identifier each one carries. The installation's
-- own table: no collection. Not UNLOGGED: a crash would empty it, and a spent grant would be good again.
CREATE TABLE "spent_grant" (
    "jti" TEXT NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "spent_grant_pkey" PRIMARY KEY ("jti")
);

-- What finds the ones that have ended.
CREATE INDEX "spent_grant_endsAt_idx" ON "spent_grant"("endsAt");
