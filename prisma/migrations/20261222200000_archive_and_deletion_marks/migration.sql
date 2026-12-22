-- Collections and accounts that are closed, and what is deleted of them later (#3485; ADR-0098).
--
--   * A collection may be archived, or its deletion asked for; an account may be deleted. Each is a date,
--     and whoever carries one is closed from that moment: see the view below. While nothing has started to
--     delete it, taking the date away opens it again.
--   * What has begun to be deleted says when, and is not opened any more.
--   * A collection's files are deleted after its rows, and on several storages, any of which may be out of
--     reach. The table remembers whose are still to go. It belongs to the installation: a row is there only
--     once the collection is not.
--
-- **The view is the one place that says what closed means**, for the app and for a statement written by
-- hand. It reads as whoever asks, so the policies hold in it.
--
-- The function is how the app says for whom a transaction acts (ADR-0095). It did that with a statement of
-- its own; this asks in the same round trip whether that collection or person is closed. The setting is made
-- before the question, because the policies answer by it.
--
-- Additive: columns that may be empty, a table, a view and a function. No row changes, and the previous
-- release works on this schema as before; it does not know the dates, so to it nothing is closed.

ALTER TABLE "collection"
    ADD COLUMN "archivedAt" TIMESTAMPTZ(3),
    ADD COLUMN "deletionRequestedAt" TIMESTAMPTZ(3),
    ADD COLUMN "deletionStartedAt" TIMESTAMPTZ(3);

ALTER TABLE "user"
    ADD COLUMN "deletedAt" TIMESTAMPTZ(3),
    ADD COLUMN "deletionStartedAt" TIMESTAMPTZ(3);

CREATE TABLE "deleted_collection_files" (
    "collectionId" TEXT NOT NULL,
    "stagedIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "rowsDeletedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deleted_collection_files_pkey" PRIMARY KEY ("collectionId")
);

CREATE VIEW "closed_collection" WITH (security_invoker = true) AS
SELECT c."id", c."ownerId"
FROM "collection" c
JOIN "user" u ON u."id" = c."ownerId"
WHERE c."archivedAt" IS NOT NULL
   OR c."deletionRequestedAt" IS NOT NULL
   OR c."deletionStartedAt" IS NOT NULL
   OR u."deletedAt" IS NOT NULL
   OR u."deletionStartedAt" IS NOT NULL;

-- Null when the one it is to act for is closed; otherwise the closed collections it must leave alone.
CREATE FUNCTION "act_for"("setting" TEXT, "value" TEXT) RETURNS TEXT[] LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config("setting", "value", true), set_config('jit', 'off', true);
    CASE "setting"
        WHEN 'stamporama.collection_id' THEN
            IF EXISTS (SELECT 1 FROM "closed_collection" c WHERE c."id" = "value") THEN
                RETURN NULL;
            END IF;
            RETURN '{}';
        WHEN 'stamporama.person_id' THEN
            IF EXISTS (
                SELECT 1 FROM "user" u
                WHERE u."id" = "value" AND (u."deletedAt" IS NOT NULL OR u."deletionStartedAt" IS NOT NULL)
            ) THEN
                RETURN NULL;
            END IF;
            RETURN ARRAY(SELECT c."id" FROM "closed_collection" c WHERE c."ownerId" = "value");
        ELSE
            RETURN ARRAY(SELECT c."id" FROM "closed_collection" c);
    END CASE;
END
$$;
