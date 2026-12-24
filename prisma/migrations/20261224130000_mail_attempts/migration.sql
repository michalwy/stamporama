-- One line for each attempt to hand a mail to the provider (#3628; ADR-0060).
--
-- Additive: a new table, and a column of `mail_message` that may be empty. The previous release writes
-- neither, and a message it queued without a type is read as what it is, the auction reminder.
--
-- **A line does not name the recipient**: no address, name, account, language, subject, text or link, no
-- identifier of the message or of the provider's, not the provider's own words, and no hash of any of them.
-- The checks hold it to that: a type is a word without a space, a dot or an @, and a time has no seconds.
-- Lines are deleted after 30 days (`job-timing-cleanup`).

-- AlterTable
ALTER TABLE "mail_message" ADD COLUMN "type" TEXT;

-- CreateTable
CREATE TABLE "mail_attempt" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "anotherAttempt" BOOLEAN,
    "usedToday" INTEGER,

    CONSTRAINT "mail_attempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mail_attempt_at_check" CHECK ("at" = date_trunc('minute', "at")),
    CONSTRAINT "mail_attempt_type_check"
      CHECK (length("type") <= 60 AND "type" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT "mail_attempt_outcome_check" CHECK (
      ("outcome" = 'sent' AND "reason" IS NULL AND "anotherAttempt" IS NULL)
      OR ("outcome" = 'failed' AND "reason" IS NOT NULL AND "anotherAttempt" IS NOT NULL)
    ),
    CONSTRAINT "mail_attempt_reason_check"
      CHECK ("reason" IN ('limit-day', 'limit-month', 'refused', 'no-answer')),
    CONSTRAINT "mail_attempt_usedToday_check" CHECK ("usedToday" >= 0)
);

-- CreateIndex
CREATE INDEX "mail_attempt_at_idx" ON "mail_attempt"("at");

-- CreateIndex
CREATE INDEX "mail_attempt_collectionId_at_idx" ON "mail_attempt"("collectionId", "at");

-- AddForeignKey
ALTER TABLE "mail_attempt"
  ADD CONSTRAINT "mail_attempt_collectionId_fkey"
    FOREIGN KEY ("collectionId") REFERENCES "collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mail_attempt" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "mail_attempt"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

-- Finding the collections with lines that are due to be deleted. Deleting them is done acting for each.
CREATE POLICY "background_work" ON "mail_attempt" FOR SELECT
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
