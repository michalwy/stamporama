import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Everything the app can be asked, by somebody who asks for what is another's (#3461), with the app connected as
// the role the policies bind (#3473). What each suite tries is in `isolation/lists/`.
runsAsTheRestrictedRole("collections kept apart", [
  "collection-isolation-operations-buying.test.ts",
  "collection-isolation-operations-catalog.test.ts",
  "collection-isolation-operations-holdings.test.ts",
  "collection-isolation-operations-selling.test.ts",
  "collection-isolation-pages.test.ts",
  "collection-isolation-routes.test.ts",
]);
