-- A mail when a report is answered or done, and what became of it (#3643; ADR-0060).
--
-- Additive: columns that may be empty, and one with a default. No row is touched and no policy changes: the
-- administration already reads and writes these two tables. The previous release names its columns in every
-- statement, so it goes on as before; what it writes to a sender meanwhile is told once this release runs.
--
-- **What is kept about a mail is only what became of it**: no address, nothing of its text, and of the reason
-- that somebody gets none no more than that.

-- Whether the person wants mail about the reports they sent.
ALTER TABLE "user" ADD COLUMN "feedbackMail" BOOLEAN NOT NULL DEFAULT true;

-- When an entry by support was told, or it was settled that it is not.
ALTER TABLE "feedback_comment" ADD COLUMN "toldAt" TIMESTAMP(3);

ALTER TABLE "feedback_report"
    ADD COLUMN "doneToldAt" TIMESTAMP(3),
    ADD COLUMN "newsMail" TEXT,
    ADD COLUMN "newsMailAt" TIMESTAMP(3),
    ADD COLUMN "newsMailReason" TEXT,
    ADD COLUMN "newsMailId" TEXT,
    ADD CONSTRAINT "feedback_report_newsMail_check" CHECK ("newsMail" IN ('due', 'sent', 'not_sent', 'unknown')),
    ADD CONSTRAINT "feedback_report_newsMailAt_check" CHECK (("newsMail" IS NULL) = ("newsMailAt" IS NULL)),
    ADD CONSTRAINT "feedback_report_newsMailReason_check" CHECK (
      ("newsMailReason" IS NOT NULL) = ("newsMail" IS NOT DISTINCT FROM 'not_sent')
      AND "newsMailReason" IN ('no-mails', 'answered', 'limit-day', 'limit-month', 'refused')
    ),
    ADD CONSTRAINT "feedback_report_newsMailId_check" CHECK (
      "newsMailId" IS NULL OR "newsMail" IS NOT DISTINCT FROM 'due'
    );

-- Why the last attempt failed, in the words of "mail_attempt"."reason".
ALTER TABLE "mail_message" ADD COLUMN "lastFailure" TEXT;
