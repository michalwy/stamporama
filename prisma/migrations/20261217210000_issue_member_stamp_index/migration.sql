-- The issues a stamp belongs to, read by the stamp (#3364).
--
-- "issue_member" is keyed ("issueId", "stampId") and indexed ("issueId", "sortOrder"): every index
-- leads with the issue, so "which issues is this stamp in" had none to use and read the whole table.
-- Read once that is nothing. The Copies list's search asks it once per carried-stamp row whenever
-- PostgreSQL answers its issue-name clause row by row — which it has since #3274 added the folded
-- name and the translations to that clause — and with 30,000 members and 10,000 copies that was
-- about 9,000 sequential scans and ten seconds per query, on every query the list sends.
--
-- Additive: one index, nothing dropped or rewritten.

CREATE INDEX "issue_member_stampId_idx" ON "issue_member"("stampId");
