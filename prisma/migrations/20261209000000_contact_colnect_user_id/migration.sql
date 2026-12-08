-- The buyer's numeric Colnect user id (#2918), read off the "send message" link on the transaction
-- page the Assistant imports a sale from. Colnect's private-message and profile addresses need it;
-- a contact is filed under the login, which they do not take. Null is not known, which every
-- existing contact is until its transaction page is opened again. Additive and nullable: nothing to
-- backfill, nothing rewritten.
ALTER TABLE "contact" ADD COLUMN "colnectUserId" TEXT;
