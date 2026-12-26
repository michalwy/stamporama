import "server-only";
import type { DbTransaction } from "./db";
import { personDb, unlessClosed } from "./db-handles";
import { currentRequest } from "./platform/request-scope";
import { NotFoundError } from "./platform/not-found";

// **Whose a collection is** (#3564): the one place that answers it. Every function that takes a
// collection's id from outside still asks, and a page made of forty such functions asks forty times;
// within one request the database is asked once for the same person and collection.

/** What is known of a collection that is the person's. Only what never changes may be here, since the
 *  answer is kept for the rest of the request: a base currency is chosen when a collection is created. */
export interface OwnedCollection {
  readonly baseCurrency: string;
}

const answers = new WeakMap<object, Map<string, Promise<OwnedCollection | null>>>();

async function ask(
  db: Pick<DbTransaction, "collection"> | ReturnType<typeof personDb>,
  ownerId: string,
  collectionId: string
): Promise<OwnedCollection | null> {
  const row = await db.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, baseCurrency: true },
  });
  return row && row.ownerId === ownerId ? { baseCurrency: row.baseCurrency } : null;
}

/**
 * The collection if it is this person's, and null if it is somebody else's or nobody's, or closed (#3485).
 *
 * `tx`: ask inside this transaction, always anew. A check that has to hold for what the transaction then
 * writes passes it; so does one inside a transaction in general, which would otherwise wait for a second
 * connection.
 */
export async function ownedCollection(
  ownerId: string,
  collectionId: string,
  tx?: DbTransaction
): Promise<OwnedCollection | null> {
  if (tx) return ask(tx, ownerId, collectionId);
  // A person's own handle leaves their closed collections out, and is refused to somebody whose account is deleted.
  const askAnew = () => unlessClosed(() => ask(personDb(ownerId), ownerId, collectionId));
  const request = await currentRequest();
  if (!request) return askAnew();

  let known = answers.get(request);
  if (!known) answers.set(request, (known = new Map()));
  const key = JSON.stringify([ownerId, collectionId]);
  let answer = known.get(key);
  if (!answer) {
    // Only a yes is kept: a collection may be created later in the request, and a failed read says nothing.
    const forget = () => known.delete(key);
    answer = askAnew();
    known.set(key, answer);
    answer.then((owned) => owned ?? forget(), forget);
  }
  return answer;
}

/** {@link ownedCollection}, for a function that goes no further without it. */
export async function assertCollectionOwner(
  ownerId: string,
  collectionId: string,
  tx?: DbTransaction
): Promise<OwnedCollection> {
  const owned = await ownedCollection(ownerId, collectionId, tx);
  if (!owned) throw new NotFoundError("Collection not found or access denied.");
  return owned;
}
