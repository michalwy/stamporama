-- A manual factor on the catalogue vendor, inherited by its books (#3049; ADR-0029 §2 as amended).
--
-- The same figure as `catalog_name."manualFactor"` (#1828) — catalogue ÷ realised, `10` for "Michel
-- runs ten times high" — set once on the vendor rather than on each of its books. A book with a factor
-- of its own keeps it; a book with none uses its vendor's. NULL is "no factor", which is every existing
-- row, and leaves every book exactly as it was. The CHECK keeps a hand-edited row away from zero, as on
-- the book. Additive only: no index, no data rewrite.

ALTER TABLE "catalog_vendor"
  ADD COLUMN "manualFactor" DECIMAL(6, 2),
  ADD CONSTRAINT "catalog_vendor_manual_factor_positive"
    CHECK ("manualFactor" IS NULL OR "manualFactor" > 0);
