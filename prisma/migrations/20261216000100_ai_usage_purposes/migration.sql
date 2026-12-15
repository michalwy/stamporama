-- The ledger's purposes for the rest of the "AI suggestions" milestone (#3265–#3271), widened once
-- here so the issues that add no table of their own need no migration just to write their ledger
-- rows (#3272 brought the first new one, `escalate`, in the migration before this one).
--
-- `translate` (collection texts, #3268), `message` (a buyer's message, #3269), `lot` (an auction
-- lot read, #3266), `catalogue` (catalogue gaps, #3265), `phone` (a phone photo, #3267),
-- `certificate` (#3270) and `compare` (a blind model comparison, #3271).
--
-- Additive: a check constraint widened; every row the old check accepted the new one accepts.

ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_purpose_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN (
    'check', 'suggest', 'escalate', 'translate', 'message', 'lot', 'catalogue', 'phone', 'certificate', 'compare'
));
