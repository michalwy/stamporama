import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The vocabularies, tags, faults and catalogues, moved to the handles in #3463.
runsAsTheRestrictedRole("vocabularies", [
  "auction-lot-tags.test.ts",
  "catalog-domain.test.ts",
  "colnect-issue-format.test.ts",
  "entity-translations.test.ts",
  "faults-domain.test.ts",
  "stamp-attributes-domain.test.ts",
  "stamp-attributes-stamps.test.ts",
  "stamp-formats-domain.test.ts",
  "stamp-issue-formats.test.ts",
  "stamp-size-presets.test.ts",
  "subtypes-domain.test.ts",
  "tag-entry.test.ts",
  "tag-filter.test.ts",
  "tags-domain.test.ts",
]);
