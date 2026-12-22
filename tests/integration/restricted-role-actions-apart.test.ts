import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Every server action, asked for what is another's (#3461), with the app connected as the role the policies
// bind (#3473). What is tried is in `isolation/lists/actions/`.
runsAsTheRestrictedRole("server actions kept apart", [
  "collection-isolation-actions-buying.test.ts",
  "collection-isolation-actions-catalog.test.ts",
  "collection-isolation-actions-holdings.test.ts",
  "collection-isolation-actions-marketplaces.test.ts",
  "collection-isolation-actions-selling.test.ts",
  "collection-isolation-actions-shell.test.ts",
]);
