-- More decimal places for the manual catalogue factor, so a typed percent reads back as typed (#3773;
-- ADR-0029 §2 as amended).
--
-- The collector now types and reads what a stamp sells for as a percent of its catalogue price. The
-- columns keep their meaning, the divisor *catalogue ÷ realised*, and with it every value there is: 15
-- stays 15, shown as 6.67%. Two places were enough for a divisor typed by hand, not for the divisor of a
-- typed percent: 15% is 6.6666666667, and 6.67 would read back as 14.99%.
--
-- Widening only: no value changes and both CHECKs stay. The previous release reads these columns as a
-- number and rounds what it writes to two places itself, so it works on this schema.
ALTER TABLE "catalog_vendor" ALTER COLUMN "manualFactor" TYPE DECIMAL(16, 10);
ALTER TABLE "catalog_name" ALTER COLUMN "manualFactor" TYPE DECIMAL(16, 10);
