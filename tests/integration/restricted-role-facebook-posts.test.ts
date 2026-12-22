import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Facebook's posts, moved to the handles in #3472: making one, its lots and their order, its text, titles
// and photos, its preview link as a buyer opens it, and taking it back, withdrawing and deleting it.
runsAsTheRestrictedRole("Facebook posts", [
  "facebook-post-add-lots.test.ts",
  "facebook-post-back-to-preparing.test.ts",
  "facebook-post-back-to-ready.test.ts",
  "facebook-post-by-hand.test.ts",
  "facebook-post-catalogue-fill.test.ts",
  "facebook-post-delete.test.ts",
  "facebook-post-freeze.test.ts",
  "facebook-post-lot-titles.test.ts",
  "facebook-post-photo-settings.test.ts",
  "facebook-post-prepare.test.ts",
  "facebook-post-preview.test.ts",
  "facebook-post-regenerate.test.ts",
  "facebook-post-reorder.test.ts",
  "facebook-post-screen.test.ts",
  "facebook-post-translations.test.ts",
  "facebook-post-withdraw.test.ts",
  "facebook-posts-list-figures.test.ts",
  "facebook-posts-list.test.ts",
]);
