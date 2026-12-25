import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { chooseDatabaseConnection, type DatabaseConnection } from "./platform/database-connection";
import { databasePoolSize } from "./platform/process-settings";
import { trimWriteArgs, WRITING_OPERATIONS } from "./prisma-text-trim";

/** The owner of the tables, as the settings name them. The app connects as that user only where it has no
 *  role of its own: ask {@link databaseConnection}. */
const ownerUrl =
  process.env.DATABASE_URL ??
  "postgresql://stamporama:stamporama@localhost:5432/stamporama";

/**
 * Every write, with the whitespace around the text it carries removed (#1357).
 *
 * The rule belongs here because here is the one place every write passes. A field applying it on
 * blur (`shared/text-input.tsx`) is what the collector sees, but it cannot answer for a form
 * submitted before the field was blurred, for a CSV catalogue import, for a Colnect list or for the
 * agent API — and "one behaviour for every text field, so no field is left out" is the whole point
 * of the issue. What is walked and what is deliberately not is in `prisma-text-trim.ts`; in short,
 * the write payload only, never `where` or any other read-side argument, and never inside a `Json`
 * column's value.
 */
function withTextTrim(client: PrismaClient) {
  return client.$extends({
    name: "trim-typed-text",
    query: {
      $allModels: {
        $allOperations({ operation, args, query }) {
          if (!WRITING_OPERATIONS.has(operation)) return query(args);
          // `trimWriteArgs` walks a plain value and hands back the same shape with its strings
          // trimmed; the operation's own argument type is what it came in as.
          return query(trimWriteArgs(args) as typeof args);
        },
      },
    },
  });
}

/** The whole client: a `PrismaClient` with the trimming extension on it. Nothing is handed one; it is the
 *  type the others are cut from. */
export type Db = ReturnType<typeof withTextTrim>;

// `allowExitOnIdle` unrefs a pooled connection once it goes back to the pool, so the pool is
// never the reason a process stays alive (#880). This is the same rule every background timer in
// `instrumentation-node.ts` already follows — "the timer never keeps the process alive on its
// own" — and it holds for the same reason: what keeps the server up is its HTTP listener, and
// nothing else should have a vote. A client that is *checked out* for a query is still refed, so
// no in-flight work can be cut short by it.
//
// `pg` defaults `idleTimeoutMillis` to 10 s and keeps the idle socket refed, so a process whose
// last query has returned sits doing nothing for ten seconds and then exits. The integration
// suite is 143 processes, one per file: 135 of them paid that ten seconds. That is a fixed
// ~1,350 seconds of worker time thrown away per run, and removing it took CI's
// `Integration tests` job from **10 min 03 s to 3 min 31 s**. The eight files that were already
// fast were exactly the eight that either never opened the database or happened to call
// `prisma.$disconnect()` in an `after` hook.

/** Prisma's adapter for PostgreSQL, told where to connect when the first query wants to know. A first query
 *  that got no answer leaves it to the next one. */
class AdapterFor implements Pick<PrismaPg, "provider" | "adapterName" | "connect"> {
  readonly provider = "postgres";
  readonly adapterName = "@prisma/adapter-pg";
  constructor(private readonly url: () => Promise<string>) {}

  async connect() {
    return new PrismaPg({ connectionString: await this.url(), allowExitOnIdle: true, max: databasePoolSize() }).connect();
  }
}

/** A client on the database at `url`. The app has one, below; the tests make their rows with another. */
export const clientAt = (url: string | (() => Promise<string>)): Db =>
  withTextTrim(new PrismaClient({ adapter: new AdapterFor(async () => (typeof url === "string" ? url : url())) }));

/** The tables that belong to the installation and to no collection or person. The same ones as in
 *  `INSTALLATION_TABLES` (`tests/fixtures/table-isolation.ts`), where each has its reason. */
type InstallationModel =
  | "account"
  | "backgroundJobRun"
  | "delcampeCategory"
  | "deletedCollectionFiles"
  | "deletedFeedbackFiles"
  | "eventLoopSample"
  | "instanceSettings"
  | "lease"
  | "oAuthClient"
  | "queueDepthSample"
  | "rateLimit"
  | "rateLimitWindow"
  | "session"
  | "spentGrant"
  | "storageCacheEntry"
  | "user"
  | "verification";

/** The client inside `prisma.$transaction(…)`. */
export type InstallationTransaction = Pick<
  Db,
  InstallationModel | "$executeRaw" | "$executeRawUnsafe" | "$queryRaw" | "$queryRawUnsafe"
>;

/** What `prisma` offers: the installation's own tables. Everything else is reached through the handles of
 *  `db-handles.ts`, which say for whom. */
export type InstallationDb = InstallationTransaction &
  Pick<Db, "$connect" | "$disconnect"> & {
    $transaction(statements: Prisma.PrismaPromise<unknown>[]): Promise<unknown[]>;
    $transaction<T>(
      work: (tx: InstallationTransaction) => Promise<T>,
      options?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel }
    ): Promise<T>;
  };

const globalForPrisma = globalThis as unknown as {
  prisma?: InstallationDb;
  databaseConnection?: Promise<DatabaseConnection>;
};

/** Where this process connects, and as whom (#3475). Asked of the server once; for the client below and for
 *  the one connection that is not Prisma's (`platform/wakeups.ts`). */
export function databaseConnection(): Promise<DatabaseConnection> {
  return (globalForPrisma.databaseConnection ??= chooseDatabaseConnection(process.env, ownerUrl).catch((error) => {
    globalForPrisma.databaseConnection = undefined;
    throw error;
  }));
}

// One client, and so one pool, for the whole process (#3459). The build has this module three times, for
// pages, for server actions and for what runs at the start, and each would open a pool of its own; under
// `next dev` every reload would add one.
export const prisma: InstallationDb = (globalForPrisma.prisma ??= clientAt(async () => (await databaseConnection()).url));

/**
 * The client inside a handle's `$transaction(…)`: the same surface minus the calls a transaction has no
 * business making. Prisma ships `Prisma.TransactionClient` for this, but that name is the *plain*
 * client's transaction type and an extended client is not assignable to it — so helpers that take a
 * transaction take this instead.
 */
export type DbTransaction = Omit<
  Db,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;
