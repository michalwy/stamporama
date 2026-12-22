import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Platforms and pricing strategies, moved to the handles in #3468: a platform's settings and figures, what
// it remembers of categories, and the prices a strategy gives, from the screen and from the assistant.
runsAsTheRestrictedRole("platforms", [
  "allegro-offer-listing.test.ts",
  "colnect-parent-item.test.ts",
  "delcampe-learned-categories.test.ts",
  "module-platforms.test.ts",
  "offer-platform-default-price.test.ts",
  "platform-figures.test.ts",
  "platform-module-registry.test.ts",
  "platforms-domain.test.ts",
  "pricing-strategies.test.ts",
]);
