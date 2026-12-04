-- #2765: signing in opens the collection last used at the desk instead of the Collections list.
--
-- One nullable column on the account, set only by a desk screen (the phone keeps its own,
-- `phoneCollectionId`, #2574). Additive: nothing existing is rewritten. Deleting the collection
-- clears it, so the next sign-in lands on the Collections list.

ALTER TABLE "user" ADD COLUMN "deskCollectionId" TEXT;

ALTER TABLE "user" ADD CONSTRAINT "user_deskCollectionId_fkey"
    FOREIGN KEY ("deskCollectionId") REFERENCES "collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
