// "It is not there" as a type of its own (#3686). A route that caught an error has to tell a record nobody may
// see from a fault of ours: the first is answered 404, the second is logged and answered 500
// (`route-error.ts`). Lint refuses a plain `Error` that says "not found".
//
// Pure: every module may throw one.

const notFound = Symbol.for("stamporama.not-found");

/**
 * What was asked for is not there **for this caller**: it does not exist, it belongs to another collection, or
 * the collection is not theirs. Say the same words for all three, so that nobody learns which it was.
 */
export class NotFoundError extends Error {
  // Not `instanceof`: Next.js bundles this module more than once.
  readonly [notFound] = true;

  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFoundError";
  }
}

export const isNotFound = (error: unknown): boolean => typeof error === "object" && error !== null && notFound in error;
