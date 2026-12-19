-- The variants of a stamp, read by the parent (#3401).
--
-- "stamp"."parentId" is the self-relation from a variant to its umbrella stamp, and no index led
-- with it, so "which stamps are variants of this one" read the whole table. Listing asks it for the
-- stamp tree of every row it shows (#3397); on 30,000 stamps that was a sequential scan per lookup.
--
-- Additive: one index, nothing dropped or rewritten.

CREATE INDEX "stamp_parentId_idx" ON "stamp"("parentId");
