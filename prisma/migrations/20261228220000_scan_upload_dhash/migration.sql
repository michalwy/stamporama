-- Several scans of one collection prepared at once (#3724): what a front that is being prepared looks like,
-- so that another being prepared beside it is compared with it as with a scan that is a card already.
--
-- Additive: one empty column, no row touched. The previous release names its columns in every statement, so it
-- works on this schema; it leaves the column empty, and a scan it prepares is compared once it is a card.

ALTER TABLE "scan_upload" ADD COLUMN "dhash" BIGINT;
