-- An album takes its contents from a collecting goal (#3261).
--
-- Additive: new nullable columns, nothing backfilled. Every existing album keeps `goalId` null and
-- gathers from its area exactly as before; the collector links one to a goal by hand, and neither
-- this migration nor any read does it for him (the owner, 2026-12-15).

ALTER TABLE "album"
    ADD COLUMN "goalId" TEXT,
    -- The album's own span of years inside the goal; either end may be open.
    ADD COLUMN "yearFrom" INTEGER,
    ADD COLUMN "yearTo" INTEGER,
    -- The album's own checklist kinds: both null is *as the goal*.
    ADD COLUMN "countStandard" BOOLEAN,
    ADD COLUMN "countSpecialised" BOOLEAN;

ALTER TABLE "album" ADD CONSTRAINT "album_years_check"
    CHECK ("yearFrom" IS NULL OR "yearTo" IS NULL OR "yearFrom" <= "yearTo");
-- Both null (as the goal), or both stated with at least one on — `collecting_goal_scope`'s rule.
ALTER TABLE "album" ADD CONSTRAINT "album_checklist_kinds_check" CHECK (
    ("countStandard" IS NULL AND "countSpecialised" IS NULL)
    OR ("countStandard" IS NOT NULL AND "countSpecialised" IS NOT NULL
        AND ("countStandard" OR "countSpecialised"))
);

CREATE INDEX "album_goalId_idx" ON "album"("goalId");

-- Deleting a goal unlinks its albums: they keep every entry and gather from their area again.
ALTER TABLE "album" ADD CONSTRAINT "album_goalId_fkey"
    FOREIGN KEY ("goalId") REFERENCES "collecting_goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deleting an area an album is on was a cascade that took the album and the record of its printed
-- cards with it; it is refused now. No row changes: only the rule of the foreign key does.
-- NO ACTION, not RESTRICT: deleting a collection — which cascades to its albums and its areas in
-- one statement — is checked after both are gone.
ALTER TABLE "album" DROP CONSTRAINT "album_collectionAreaId_fkey";
ALTER TABLE "album" ADD CONSTRAINT "album_collectionAreaId_fkey"
    FOREIGN KEY ("collectionAreaId") REFERENCES "collection_area"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
