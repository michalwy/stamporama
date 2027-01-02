import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// What the AI reads and proposes (#3473): the reads of scan tiles and conditions, photos from the phone, the
// catalogue's empty fields, batches and their queues, texts to translate, and what all of it may cost.
runsAsTheRestrictedRole("AI", [
  "ai-batch-sending.test.ts",
  "ai-batch-tile-reads.test.ts",
  "ai-card-strip-hit-rate.test.ts",
  "ai-catalogue-fill.test.ts",
  "ai-condition-check.test.ts",
  "agent-api-lot-checks.test.ts",
  "ai-lot-check.test.ts",
  "ai-lot-read.test.ts",
  "ai-phone-identify.test.ts",
  "ai-reads-in-parallel.test.ts",
  "ai-suggestion-settings.test.ts",
  "ai-tile-escalation.test.ts",
  "ai-tile-suggestions.test.ts",
  "ai-translate-texts.test.ts",
  "ai-work-queues.test.ts",
]);
