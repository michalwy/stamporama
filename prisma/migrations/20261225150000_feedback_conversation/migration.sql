-- A conversation about a feedback report, the fix it got, and when it was closed (#3639; ADR-0095).
--
-- Additive: one table, five empty columns and the policies. No row is touched. The previous release names
-- its columns in every statement, so it reads and writes a report as before: one it closes has no
-- `closedAt`, and so cannot be reopened, and one it opens again keeps values that are read of a closed
-- report alone. It shows the two new statuses, `in_progress` and `waiting`, as they are written.

ALTER TABLE "feedback_report"
    ADD COLUMN "statusBeforeWaiting" TEXT,
    ADD COLUMN "closedAt" TIMESTAMP(3),
    ADD COLUMN "fixCommitSha" TEXT,
    ADD COLUMN "fixCommittedAt" TIMESTAMP(3),
    ADD COLUMN "doneAt" TIMESTAMP(3);

CREATE TABLE "feedback_comment" (
    "id" TEXT NOT NULL,
    "feedbackReportId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "author" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "reopened" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "feedback_comment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "feedback_comment_author_check" CHECK ("author" IN ('reporter', 'support'))
);

CREATE INDEX "feedback_comment_feedbackReportId_createdAt_idx" ON "feedback_comment"("feedbackReportId", "createdAt");

ALTER TABLE "feedback_comment" ADD CONSTRAINT "feedback_comment_feedbackReportId_fkey"
    FOREIGN KEY ("feedbackReportId") REFERENCES "feedback_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Whose they are ──

ALTER TABLE "feedback_comment" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "administration" ON "feedback_comment"
    USING ((SELECT current_setting('stamporama.task', true)) = 'administration')
    WITH CHECK ((SELECT current_setting('stamporama.task', true)) = 'administration');

-- A person reads the conversation about their own reports, and adds to it as themselves.
CREATE POLICY "person_scope" ON "feedback_comment" FOR SELECT
    USING (EXISTS (SELECT 1 FROM "feedback_report" p WHERE p."id" = "feedback_comment"."feedbackReportId"
                   AND p."userId" = (SELECT current_setting('stamporama.person_id', true))));

CREATE POLICY "person_adds" ON "feedback_comment" FOR INSERT
    WITH CHECK ("author" = 'reporter'
                AND EXISTS (SELECT 1 FROM "feedback_report" p WHERE p."id" = "feedback_comment"."feedbackReportId"
                            AND p."userId" = (SELECT current_setting('stamporama.person_id', true))));

-- An answer gives the report back the status that the question interrupted, and a reopening makes it new:
-- in the transaction that adds the comment, so the one is never there without the other.
CREATE POLICY "person_changes" ON "feedback_report" FOR UPDATE
    USING ("userId" = (SELECT current_setting('stamporama.person_id', true)))
    WITH CHECK ("userId" = (SELECT current_setting('stamporama.person_id', true)));
