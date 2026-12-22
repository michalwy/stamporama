import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, type Db, type DbTransaction } from "./db";

/** The same client with every table, which is this module's to use: each of its transactions says for whom. */
const client = prisma as unknown as Db;

/**
 * Who a query acts for, said to the database itself (#3462; ADR-0095).
 *
 * The tables that hold a collection's data have row-level security: a session that has not said whom
 * it acts for reads none of their rows and writes none. Code says it by asking for one of
 *
 * - {@link collectionDb}: acts for one collection, and the only one that writes a collection's rows;
 * - {@link personDb}: reads one person's own collections, before one of them is chosen, and keeps the
 *   apps they have connected;
 * - {@link credentialDb}: reads the row that belongs to a secret somebody presented;
 * - {@link instanceTaskDb}: reaches across collections for one of three named tasks.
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

// An empty setting is what is left on a connection after a transaction ends: it stands for nobody.
const NEEDS_A_VALUE = (setting: Setting) => `A database handle needs a value for ${setting}.`;

/** Say for whom the rest of the transaction acts. The planner's compiler is off: it cost more than it saved
 *  (#3521). */
async function act(tx: DbTransaction, setting: Setting, value: string): Promise<void> {
  if (!value) throw new Error(NEEDS_A_VALUE(setting));
  await tx.$executeRaw`SELECT set_config(${setting}, ${value}, true), set_config('jit', 'off', true)`;
}

/**
 * An object shaped like a transaction, whose every operation runs in a transaction that sets
 * `setting` first. A proxy and not a client extension, because an extension's `query` cannot be told
 * to run on the connection the setting was made on.
 */
function handleFor<Handle>(setting: Setting, value: string): Handle {
  if (!value) throw new Error(NEEDS_A_VALUE(setting));

  const run = (work: (tx: DbTransaction) => Promise<unknown>, options?: HandleTransactionOptions) =>
    client.$transaction(
      async (tx) => {
        await act(tx, setting, value);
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
          if (operation === "fields") return (client as unknown as Delegates)[name]!.fields;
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

/** The policies called `person_scope`. The apps a person has connected are the person's and not a
 *  collection's, so these are written here too; the app's own registration is the installation's. */
export type PersonTransaction = Reads<"collection"> &
  Pick<DbTransaction, "oAuthAuthorizationCode" | "oAuthClient" | "oAuthGrant" | "oAuthGrantCollection">;

export type PersonDb = PersonTransaction & Transactional<PersonTransaction>;

/** Reads what is one person's own before a collection is chosen: the rows of their collections, and
 *  nothing inside them. And the connections they have given to apps, which it also writes. */
export function personDb(userId: string): PersonDb {
  return handleFor<PersonDb>("stamporama.person_id", userId);
}

/** The policies called `credential`. */
export type CredentialDb = WayThrough<
  | "agentFileLink"
  | "allegroCodeFlow"
  | "assistantRegistrationCode"
  | "assistantToken"
  | "facebookPostPreviewToken"
  | "oAuthAuthorizationCode"
  | "oAuthGrant"
  | "offerSpecificationShareToken"
  | "proposalShareToken"
  | "saleShareToken"
  | "shareLink"
  | "tradeShareToken"
>;

/** Reads the one row whose stored hash is `hash`. Knowing the secret is the permission; the row says
 *  which collection, or which person, to act for from there. */
export function credentialDb(hash: string): CredentialDb {
  return handleFor<CredentialDb>("stamporama.credential", hash);
}

/** Each task's policies carry its name. */
interface InstanceTasks {
  /** Finding the next piece of queued work, and which collections a sweep has to visit. Claiming the
   *  work and doing it is then done acting for its collection. */
  background_work: WayThrough<
    | "aiBatch"
    | "aiBatchRead"
    | "aiCatalogueFillRun"
    | "aiCompareRun"
    | "aiPhotoRead"
    | "allegroCodeFlow"
    | "allegroConnection"
    | "allegroDeviceFlow"
    | "collection"
    | "facebookLotPhoto"
    | "mailMessage"
    | "offerPhotoGeneration"
    | "scanTileConditionRead"
    | "scanTileSuggestion"
    | "scanUpload"
  >;
  /** The administrator's lists, and what people report to whoever runs the installation: a report belongs to
   *  no collection, so it is written here too. */
  administration: AdministrationTransaction & Transactional<AdministrationTransaction>;
  /** Sending a report, which anybody may do. It reads none, not even the one it sends. */
  feedback: Transactional<FeedbackSending>;
}

type AdministrationTransaction = Reads<"collection"> & Pick<DbTransaction, "feedbackAttachment" | "feedbackReport">;

/** `createMany` and not `create`, which reads back what it has written. */
type FeedbackSending = {
  [Model in "feedbackAttachment" | "feedbackReport"]: Pick<Db[Model], "createMany">;
};

export type InstanceTask = keyof InstanceTasks;

/**
 * One transaction that acts for several collections, one after another, so that what it does to them goes
 * together or not at all: an account deleted with its collections. It acts for none until `actFor` is called.
 */
export function inTurnFor<T>(
  work: (tx: DbTransaction, actFor: (collectionId: string) => Promise<void>) => Promise<T>,
  options?: HandleTransactionOptions
): Promise<T> {
  return client.$transaction(
    (tx) =>
      work(tx, async (collectionId) => {
        await act(tx, "stamporama.collection_id", collectionId);
      }),
    { ...LIMITS, ...options }
  );
}

/** Reaches across collections for one named task, and only what that task's policies show. */
export function instanceTaskDb<Task extends InstanceTask>(task: Task): InstanceTasks[Task] {
  return handleFor<InstanceTasks[Task]>("stamporama.task", task);
}
