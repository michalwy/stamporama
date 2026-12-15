-- A second read by Sonnet when the chosen model is unsure of a tile (#3272; ADR-0089 §1). One
-- switch per collection, on by default (the owner, 2026-12-15).
--
-- Additive: one new column with a default, and the ledger's purpose check widened by one value
-- (`escalate`, a tile's second read). Nothing existing is rewritten or dropped; every row the old
-- check accepted the new one accepts.

ALTER TABLE "ai_suggestion_settings" ADD COLUMN "escalateWhenUnsure" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_purpose_check";
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_purpose_check" CHECK ("purpose" IN ('check', 'suggest', 'escalate'));
