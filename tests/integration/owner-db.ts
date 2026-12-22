import { clientAt, prisma as app, type Db } from "../../src/lib/db";
import { OWNER_VARIABLE } from "./isolation/owner-variable";

// The client a test makes its rows with and looks at rows through: every table, as the account that owns
// them, whom no policy binds. The app's own `prisma` offers the installation's tables only (#3473), and
// what the app does with the rest goes through its handles.
//
// It is the app's client under another type while the app connects as the owner too. Where the app's code
// connects as the restricted role (`isolation/restricted-run.ts`), it is a client of its own.

export type { Db, DbTransaction } from "../../src/lib/db";

const url = process.env[OWNER_VARIABLE];

export const prisma: Db = url ? clientAt(url) : (app as unknown as Db);
