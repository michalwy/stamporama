import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, type Db, type DbTransaction } from "./db";
import { NotFoundError } from "./platform/not-found";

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
 * The app connects as a role the policies bind, or, in an installation without one, as the owner of the
 * tables, whom they do not (#3475). There the types below are what keeps a way through to what its
 * policies show, and the integration tests run these handles as both.
 *
 * **Nobody acts for what is closed** (#3485; ADR-0098): an archived collection, one whose deletion was
 * asked for, or a deleted account with its collections. The first statement asks the database, so it
 * holds from the moment the mark is there, whoever has set it. Acting for one ends with a
 * {@link ClosedError}, and the background work and a person's lists are read without them.
 * {@link CLOSED_TOO} is for the few that must see them all the same.
 *
 * What to know when moving code to a handle: `docs/agents/platform-prisma.md`, *Acting for one
 * collection*.
 */

/**
 * The second argument of a handle that acts for what is closed as well, and leaves nothing out. Each
 * file that uses it is listed with its reason in `tests/unit/closed-too.test.ts`: it is for deleting,
 * restoring and bookkeeping, never for showing a collection or working on it.
 */
export const CLOSED_TOO = Symbol("closed too");
type ClosedToo = typeof CLOSED_TOO;

/** Acting for a closed collection, or a deleted person. It says what is said of one that is not there. */
export class ClosedError extends NotFoundError {
  constructor() {
    super("Collection not found or access denied.");
    this.name = "ClosedError";
  }
}

/** What `work` answers, or null when what it acts for is closed. For where a request comes in: there it is
 *  answered as one for a collection that does not exist. */
export async function unlessClosed<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ClosedError) return null;
    throw error;
  }
}

/** `work` for each of `rows` in turn, going past one whose collection was closed after they were read. For a
 *  pass over many collections, which one that is closed meanwhile must not end for the rest (#3716). */
export async function forEachNotClosed<T>(rows: readonly T[], work: (row: T) => Promise<void>): Promise<void> {
  for (const row of rows) await unlessClosed(() => work(row));
}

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

/** What this handle leaves alone when it reads across collections, or null when it asks nothing: the row of
 *  a secret says only whom to act for, and the administration sees everything. */
const asksWhatIsClosed = (setting: Setting, value: string) =>
  setting === "stamporama.collection_id" ||
  setting === "stamporama.person_id" ||
  (setting === "stamporama.task" && value === "background_work");

/** Say for whom the rest of the transaction acts. The planner's compiler is off: it cost more than it saved
 *  (#3521). Answers the closed collections to leave out of what is read across several. */
async function act(tx: DbTransaction, setting: Setting, value: string, closed?: ClosedToo): Promise<readonly string[]> {
  if (!value) throw new Error(NEEDS_A_VALUE(setting));
  if (closed === CLOSED_TOO || !asksWhatIsClosed(setting, value)) {
    await tx.$executeRaw`SELECT set_config(${setting}, ${value}, true), set_config('jit', 'off', true)`;
    return [];
  }
  const [{ leftOut }] = await tx.$queryRaw<{ leftOut: string[] | null }[]>`SELECT "act_for"(${setting}, ${value}) AS "leftOut"`;
  if (!leftOut) throw new ClosedError();
  return leftOut;
}

const READING: ReadonlySet<string> = new Set<ReadOperation>([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "aggregate",
  "groupBy",
]);

function without(closed: readonly string[], model: string) {
  const notThese = { notIn: [...closed] };
  return model === "collection" ? { id: notThese } : { collectionId: notThese };
}

/** `tx`, whose reads of `models` leave the closed collections out. */
function leavingOut(tx: DbTransaction, closed: readonly string[], models: (name: string) => boolean): DbTransaction {
  if (closed.length === 0) return tx;
  const reading = (name: string) =>
    new Proxy((tx as unknown as Delegates)[name]!, {
      get(delegate, operation) {
        const run = Reflect.get(delegate, operation) as AnyFunction;
        if (typeof operation !== "string" || !READING.has(operation)) return run;
        return (args: { where?: { AND?: object | object[] } } = {}) => {
          const also = args.where?.AND ?? [];
          return run({ ...args, where: { ...args.where, AND: [...(Array.isArray(also) ? also : [also]), without(closed, name)] } });
        };
      },
    });
  return new Proxy(tx, {
    get: (_target, property) =>
      typeof property === "string" && models(property) ? reading(property) : Reflect.get(tx, property),
  });
}

/** What of a handle's reads is of several collections. A person's connections to apps say which they reach,
 *  and `oauth-server.ts` reads them with that in mind. */
const acrossCollections = (setting: Setting) => (name: string) =>
  setting === "stamporama.person_id" ? name === "collection" : !name.startsWith("$");

/**
 * An object shaped like a transaction, whose every operation runs in a transaction that sets
 * `setting` first. A proxy and not a client extension, because an extension's `query` cannot be told
 * to run on the connection the setting was made on.
 */
function handleFor<Handle>(setting: Setting, value: string, closed?: ClosedToo): Handle {
  if (!value) throw new Error(NEEDS_A_VALUE(setting));

  const run = (work: (tx: DbTransaction) => Promise<unknown>, options?: HandleTransactionOptions) =>
    client.$transaction(
      async (tx) => {
        const leftOut = await act(tx, setting, value, closed);
        return work(leavingOut(tx, leftOut, acrossCollections(setting)));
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
 * asking**: that the collection is the caller's is checked by the caller, as everywhere. For a closed one
 * every operation ends with a {@link ClosedError}.
 */
export function collectionDb(collectionId: string, closed?: ClosedToo): CollectionDb {
  return handleFor<CollectionDb>("stamporama.collection_id", collectionId, closed);
}

/** Whether a collection may be acted for, before anything is read of it: false once it is closed. */
export async function isOpen(collectionId: string): Promise<boolean> {
  return (await unlessClosed(() => collectionDb(collectionId).$transaction(async () => true))) ?? false;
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
};

/** A statement written by hand. What reads across collections offers it only with {@link CLOSED_TOO}: nothing
 *  leaves the closed ones out of it but itself, with the view `closed_collection`. */
type ByHand = Pick<Db, "$queryRaw">;

type WayThrough<Model extends keyof Db> = Reads<Model> & ByHand & Transactional<Reads<Model> & ByHand>;

/** The policies called `person_scope`. The apps a person has connected are the person's and not a
 *  collection's, so these are written here too; the app's own registration, the account and its sessions
 *  are the installation's. The reports a person has sent about the app are read here (#3638), and what
 *  they write in the conversation about one is added here, with what that does to the report (#3639);
 *  sending is the task `feedback`. */
export type PersonTransaction = Reads<"collection" | "feedbackAttachment" | "feedbackComment" | "feedbackReport"> & {
  feedbackComment: Pick<Db["feedbackComment"], "createMany">;
  feedbackReport: Pick<Db["feedbackReport"], "updateMany">;
} & Pick<
    DbTransaction,
    "oAuthAuthorizationCode" | "oAuthClient" | "oAuthGrant" | "oAuthGrantCollection" | "session" | "user"
  >;

export type PersonDb = PersonTransaction & Transactional<PersonTransaction>;

/** Reads what is one person's own before a collection is chosen: the rows of their collections, and
 *  nothing inside them. The reports they have sent about the app, whose conversations it adds to. And the connections they have given to
 *  apps, which it also writes. Their closed
 *  collections are not among them, and a deleted person has nothing: a {@link ClosedError}. */
export function personDb(
  userId: string,
  closed: ClosedToo
): PersonTransaction & ByHand & Transactional<PersonTransaction & ByHand>;
export function personDb(userId: string): PersonDb;
export function personDb(userId: string, closed?: ClosedToo): PersonDb {
  return handleFor<PersonDb>("stamporama.person_id", userId, closed);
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
   *  work and doing it is then done acting for its collection. What waits in a closed one is not found. */
  background_work: BackgroundWork & Transactional<BackgroundWork>;
  /** The administrator's lists, and what people report to whoever runs the installation: a report belongs to
   *  no collection, so it is written here too. */
  administration: AdministrationTransaction & Transactional<AdministrationTransaction>;
  /** Sending a report, which anybody may do. It reads none, not even the one it sends. */
  feedback: Transactional<FeedbackSending>;
}

type BackgroundWork = Reads<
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
  | "lotCheckPhoto"
  | "mailAttempt"
  | "mailMessage"
  | "offerPhotoGeneration"
  | "pictureJob"
  | "scanTileConditionRead"
  | "scanTileSuggestion"
  | "scanUpload"
>;

type AdministrationTransaction = Reads<"collection"> & Pick<
    DbTransaction,
    "deletedFeedbackFiles" | "feedbackAttachment" | "feedbackComment" | "feedbackReport"
  >;

/** `createMany` and not `create`, which reads back what it has written. */
type FeedbackSending = {
  [Model in "feedbackAttachment" | "feedbackReport"]: Pick<Db[Model], "createMany">;
};

export type InstanceTask = keyof InstanceTasks;

/**
 * One transaction that acts for several collections, one after another, so that what it does to them goes
 * together or not at all: an account deleted with its collections, closed ones too. It acts for none until
 * `actFor` is called, and for the administration once `administer` is: the reports an account sent about the
 * app go with it too, and belong to no collection (#3652). A mail about such reports is queued for a collection
 * together with what is written on them (#3643).
 */
export function inTurnFor<T>(
  work: (tx: DbTransaction, actFor: (collectionId: string) => Promise<void>, administer: () => Promise<void>) => Promise<T>,
  options?: HandleTransactionOptions
): Promise<T> {
  return client.$transaction(
    (tx) =>
      work(
        tx,
        async (collectionId) => {
          await act(tx, "stamporama.collection_id", collectionId, CLOSED_TOO);
        },
        async () => {
          await act(tx, "stamporama.task", "administration");
        }
      ),
    { ...LIMITS, ...options }
  );
}

/** Reaches across collections for one named task, and only what that task's policies show. */
export function instanceTaskDb(
  task: "background_work",
  closed: ClosedToo
): BackgroundWork & ByHand & Transactional<BackgroundWork & ByHand>;
export function instanceTaskDb<Task extends InstanceTask>(task: Task): InstanceTasks[Task];
export function instanceTaskDb(task: InstanceTask, closed?: ClosedToo): unknown {
  return handleFor("stamporama.task", task, closed);
}
