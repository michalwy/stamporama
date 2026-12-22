import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, type Db, type DbTransaction } from "./db";

/**
 * Who a query acts for, said to the database itself (#3462; ADR-0095).
 *
 * The tables that hold a collection's data have row-level security: a session that has not said whom
 * it acts for reads none of their rows and writes none. Code says it by asking for one of
 *
 * - {@link collectionDb}: acts for one collection, and the only one that writes a collection's rows;
 * - {@link personDb}: reads one person's own collections, before one of them is chosen;
 * - {@link credentialDb}: reads the row that belongs to a secret somebody presented;
 * - {@link instanceTaskDb}: reads across collections for one of two named tasks.
 *
 * A handle sets its setting as the first statement of a transaction, so it ends with the transaction
 * and cannot reach whoever gets the pooled connection next. One operation made straight on a handle
 * is a short transaction of its own; `handle.$transaction(async (tx) => …)` runs several in one.
 * The same statement turns PostgreSQL's compiling of queries off (`jit`, #3521): it starts at a cost
 * that is only expected, a policy adds to that, and in a list's search it took longer than the search.
 *
 * **The caller always names whom it acts for.** It is never taken from an ambient context: Prisma
 * joins the `findUnique` calls of one moment into one statement, whoever made them.
 *
 * Until the app connects with a role of its own (#3475) it connects as the owner of the tables, whom
 * the policies do not bind. The types below are therefore what keeps a way through to what its
 * policies show, and the integration tests run these handles as a role that is bound.
 *
 * What to know when moving code to a handle: `docs/agents/platform-prisma.md`, *Acting for one
 * collection*.
 */

export interface HandleTransactionOptions {
  /** How long to wait for a connection, in milliseconds. */
  maxWait?: number;
  /** How long the transaction may take, in milliseconds. */
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

/**
 * The limits of a handle's transaction. A transaction has to have some, and Prisma's own (2 s for a
 * connection, 5 s for the work) would make a slow list fail that as a plain query was only slow. So
 * these are far beyond anything a query takes; a caller that wants a tighter one gives its own.
 */
const LIMITS = { maxWait: 120_000, timeout: 600_000 } as const;

/** The settings the policies read. The names are part of the migrations that create the policies. */
type Setting =
  | "stamporama.collection_id"
  | "stamporama.person_id"
  | "stamporama.credential"
  | "stamporama.task";

type AnyFunction = (...args: unknown[]) => Promise<unknown>;
type Delegates = Record<string, Record<string, AnyFunction>>;

/**
 * An object shaped like a transaction, whose every operation runs in a transaction that sets
 * `setting` first. A proxy and not a client extension, because an extension's `query` cannot be told
 * to run on the connection the setting was made on.
 */
function handleFor<Handle>(setting: Setting, value: string): Handle {
  // An empty setting is what is left on a connection after a transaction ends: it stands for nobody.
  if (!value) throw new Error(`A database handle needs a value for ${setting}.`);

  const run = (work: (tx: DbTransaction) => Promise<unknown>, options?: HandleTransactionOptions) =>
    prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config(${setting}, ${value}, true), set_config('jit', 'off', true)`;
        return work(tx);
      },
      { ...LIMITS, ...options }
    );

  const model = (name: string) =>
    new Proxy(
      {},
      {
        get(_target, operation) {
          if (typeof operation !== "string") return undefined;
          // The model's columns by name, for comparing one with another in a `where`. Nothing is read.
          if (operation === "fields") return (prisma as unknown as Delegates)[name]!.fields;
          return (...args: unknown[]) => run((tx) => (tx as unknown as Delegates)[name]![operation]!(...args));
        },
      }
    );
  const models = new Map<string, object>();

  return new Proxy(
    {},
    {
      get(_target, property) {
        // `then`: a handle is not a promise, and an `async` function may return one.
        if (typeof property !== "string" || property === "then") return undefined;
        if (property === "$transaction") {
          return (work: unknown, options?: HandleTransactionOptions) => {
            if (typeof work !== "function") {
              throw new Error("A handle's transaction takes a function, not a list of queries.");
            }
            return run(work as (tx: DbTransaction) => Promise<unknown>, options);
          };
        }
        if (property.startsWith("$")) {
          return (...args: unknown[]) =>
            run((tx) => (tx as unknown as Record<string, AnyFunction>)[property]!(...args));
        }
        let found = models.get(property);
        if (!found) models.set(property, (found = model(property)));
        return found;
      },
    }
  ) as Handle;
}

/** What a handle adds to the operations it offers: several of them in one transaction. */
interface Transactional<Transaction> {
  $transaction<T>(work: (tx: Transaction) => Promise<T>, options?: HandleTransactionOptions): Promise<T>;
}

/** A client that acts for one collection. Code written for a {@link DbTransaction} takes it as it is. */
export type CollectionDb = DbTransaction & Transactional<DbTransaction>;

/**
 * Acts for one collection: reads and writes its rows and no other's. **It asks nothing about who is
 * asking**: that the collection is the caller's is checked by the caller, as everywhere.
 */
export function collectionDb(collectionId: string): CollectionDb {
  return handleFor<CollectionDb>("stamporama.collection_id", collectionId);
}

type ReadOperation =
  | "findMany"
  | "findFirst"
  | "findFirstOrThrow"
  | "findUnique"
  | "findUniqueOrThrow"
  | "count"
  | "aggregate"
  | "groupBy";

/** Reading `Model` and nothing else. What it says is what the way's policies show: a table joins it in
 *  the change that gives the table such a policy. */
type Reads<Model extends keyof Db> = {
  [M in Model]: Pick<Db[M], ReadOperation & keyof Db[M]>;
} & Pick<Db, "$queryRaw">;

type WayThrough<Model extends keyof Db> = Reads<Model> & Transactional<Reads<Model>>;

/** The policies called `person_scope`. */
export type PersonDb = WayThrough<"collection">;

/** Reads what is one person's own before a collection is chosen: the rows of their collections, and
 *  nothing inside them. */
export function personDb(userId: string): PersonDb {
  return handleFor<PersonDb>("stamporama.person_id", userId);
}

/** The policies called `credential`. The other links and the tokens still wait. */
export type CredentialDb = WayThrough<
  | "allegroCodeFlow"
  | "facebookPostPreviewToken"
  | "offerSpecificationShareToken"
  | "proposalShareToken"
  | "saleShareToken"
  | "shareLink"
  | "tradeShareToken"
>;

/** Reads the one row whose stored hash is `hash`. Knowing the secret is the permission; the row says
 *  which collection to act for from there. */
export function credentialDb(hash: string): CredentialDb {
  return handleFor<CredentialDb>("stamporama.credential", hash);
}

/** Each task's policies carry its name. */
interface InstanceTasks {
  /** Finding the next piece of queued work, and which collections a sweep has to visit. Claiming the
   *  work and doing it is then done acting for its collection. */
  background_work: WayThrough<
    | "allegroCodeFlow"
    | "allegroConnection"
    | "allegroDeviceFlow"
    | "collection"
    | "facebookLotPhoto"
    | "mailMessage"
    | "offerPhotoGeneration"
    | "scanUpload"
  >;
  /** The administrator's lists. */
  administration: WayThrough<"collection">;
}

export type InstanceTask = keyof InstanceTasks;

/** Reads across collections for one named task, and only what that task's policies show. */
export function instanceTaskDb<Task extends InstanceTask>(task: Task): InstanceTasks[Task] {
  return handleFor<InstanceTasks[Task]>("stamporama.task", task);
}
