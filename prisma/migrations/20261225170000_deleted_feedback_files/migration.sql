-- Whose pictures are still to be deleted, of the feedback reports that are gone (#3652; ADR-0098).
--
-- A report is deleted with the account that sent it, or by an administrator. Its pictures lie in the
-- storage, and are deleted after its rows, as a collection's files are (`deleted_collection_files`): a row
-- here remembers them until every storage has confirmed that nothing is left.
--
-- The installation's own table, without a policy, as `deleted_collection_files`: the report that a row names
-- does not exist any more, and the row says nothing of what was in it or who sent it.
--
-- Additive: one table. No row is touched, so a report that lost its account before this stays as it is. The
-- previous release neither reads nor writes the table: an account it deletes leaves its reports, as before.

CREATE TABLE "deleted_feedback_files" (
    "feedbackReportId" TEXT NOT NULL,
    "folders" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "rowsDeletedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deleted_feedback_files_pkey" PRIMARY KEY ("feedbackReportId")
);
