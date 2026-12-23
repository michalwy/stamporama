-- A file the browser sends to storage by itself (#3579): what the storage calls the upload, while it goes on.
-- Null on every row there is now.
ALTER TABLE "photo_upload" ADD COLUMN "upload_ref" TEXT,
ADD COLUMN "part_bytes" INTEGER;
ALTER TABLE "scan_upload" ADD COLUMN "upload_ref" TEXT;
