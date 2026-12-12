-- One-time links to files the agent API hands out (#3107).
--
-- `export_catalogue` answers with an address the assistant's sandbox fetches without a token, so a
-- whole area leaves as a file instead of passing through the model. The key in the address is the
-- credential: only its SHA-256 is stored. A link serves one collection and one operation, works once
-- (`usedAt`) and until `expiresAt`. Additive: a new table, no existing row is touched.
CREATE TABLE "agent_file_link" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "spec" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_file_link_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_file_link_keyHash_key" ON "agent_file_link"("keyHash");
CREATE INDEX "agent_file_link_collectionId_idx" ON "agent_file_link"("collectionId");
CREATE INDEX "agent_file_link_expiresAt_idx" ON "agent_file_link"("expiresAt");

ALTER TABLE "agent_file_link" ADD CONSTRAINT "agent_file_link_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
