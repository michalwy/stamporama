-- A file of changes an assistant uploads, previews and applies (#3108).
--
-- `create_import` makes the import and a one-time link (#3107) the assistant's sandbox uploads a
-- JSONL file to; each line becomes a row here. `preview_import` gives every row a verdict and writes
-- nothing else; `apply_import` writes the rows the preview meant to write and records what it did
-- with each, so a second apply finds nothing left to do. Additive: two new tables, no existing row
-- is touched.
CREATE TABLE "agent_import" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'awaiting_upload',
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "busyUntil" TIMESTAMP(3),
    "uploadedAt" TIMESTAMP(3),
    "previewedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_import_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agent_import_collectionId_idx" ON "agent_import"("collectionId");
CREATE INDEX "agent_import_createdAt_idx" ON "agent_import"("createdAt");

ALTER TABLE "agent_import" ADD CONSTRAINT "agent_import_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "agent_import_row" (
    "importId" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "raw" TEXT NOT NULL,
    "status" TEXT,
    "reason" TEXT,
    "detail" TEXT,
    "payload" TEXT,
    "outcome" TEXT,
    "outcomeReason" TEXT,

    CONSTRAINT "agent_import_row_pkey" PRIMARY KEY ("importId", "line")
);

ALTER TABLE "agent_import_row" ADD CONSTRAINT "agent_import_row_importId_fkey"
    FOREIGN KEY ("importId") REFERENCES "agent_import"("id") ON DELETE CASCADE ON UPDATE CASCADE;
