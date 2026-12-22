-- An upload of a card scan records where its parts are (#3455; ADR-0094 §10).
--
-- Additive: one column that may be empty. Empty means the local disk of the process that received the
-- parts, which is where every upload begun before this has them and where the previous release goes on
-- putting them. Otherwise it is the storage backend that holds them, under the prefix of unsaved uploads.
ALTER TABLE "scan_upload" ADD COLUMN "storageBackend" TEXT;
