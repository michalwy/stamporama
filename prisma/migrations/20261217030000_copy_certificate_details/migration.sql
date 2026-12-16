-- #3270: the details of a copy's certificate beside its status — who signed it, its number, its
-- date and its verdict — typed by hand or accepted from an AI read of the certificate. All optional
-- and additive: existing copies keep NULL in every column.
ALTER TABLE "item"
  ADD COLUMN "certificateExpert" TEXT,
  ADD COLUMN "certificateNumber" TEXT,
  ADD COLUMN "certificateDate" DATE,
  ADD COLUMN "certificateVerdict" TEXT;

-- The verdict is a closed set (owner, 2026-12-15): genuine, genuine with remarks, forgery.
ALTER TABLE "item"
  ADD CONSTRAINT "item_certificateVerdict_check"
  CHECK ("certificateVerdict" IS NULL OR "certificateVerdict" IN ('genuine', 'with_remarks', 'forgery'));
