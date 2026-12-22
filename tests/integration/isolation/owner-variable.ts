/** Where the owner of the tables connects, when the app's code connects as the restricted role. On its own
 *  here because reading it must not open the app's client (`database.ts`). */
export const OWNER_VARIABLE = "STAMPORAMA_TEST_OWNER_DATABASE_URL";
