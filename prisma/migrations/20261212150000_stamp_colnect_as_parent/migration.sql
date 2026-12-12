-- A variant can be listed on Colnect as its parent item (#3053; the owner's decision of 2026-12-12).
--
-- The catalogue often splits a stamp into variants Colnect does not have. The collector flags such a
-- variant by hand, and while it has no Colnect item-ID of its own it is listed, read and priced under
-- its parent's. Off for every existing stamp, so nothing changes until a stamp is flagged. Additive:
-- no existing row is rewritten.
ALTER TABLE "stamp" ADD COLUMN "colnectAsParent" BOOLEAN NOT NULL DEFAULT false;
