import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Albums, moved to the handles in #3471: what an album gathers and how its sheets are planned, the page
// editor's corrections, chapters, notes and pages without stamps, printed cards and what they differ in,
// the PDF and the cutting list, and what albums are made with, which is templates, ornaments, pictures and
// the hawid stock. An album's goal is run with the collecting goals.
runsAsTheRestrictedRole("albums", [
  "agent-api-albums.test.ts",
  "album-band-break.test.ts",
  "album-chapters.test.ts",
  "album-cutting-list.test.ts",
  "album-footer-placement.test.ts",
  "album-frame-ornaments.test.ts",
  "album-free-pages.test.ts",
  "album-label-gap.test.ts",
  "album-own-values.test.ts",
  "album-page-heading-spacing.test.ts",
  "album-pdf.test.ts",
  "album-plan.test.ts",
  "album-print-modes.test.ts",
  "album-printed-pages.test.ts",
  "album-template-duplicate.test.ts",
  "album-title-in-frame.test.ts",
  "album-translations.test.ts",
  "album-vertical-placement.test.ts",
  "hawid-stock.test.ts",
]);
