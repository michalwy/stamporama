// A sentence for the visitor of a shared page (#3343).
//
// The routes behind share links (`/api/s/…`, `/api/t/…`, `/api/p/…`) answer someone with no account.
// When the domain refuses what that visitor asked — the parcel is packed, the line is not on this
// exchange, the offer has closed — it throws a `VisitorError`, and the route hands its message over
// as written. **Anything else is answered with `VISITOR_FALLBACK_MESSAGE`** and logged: a database
// or runtime error's own message can name tables, columns and constraints, and none of that is the
// visitor's business.
//
// Pure, no imports: every module may throw one.

export class VisitorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisitorError";
  }
}

/** What a visitor is told when something unexpected went wrong. */
export const VISITOR_FALLBACK_MESSAGE = "That could not be saved. Try again in a moment.";

/**
 * The message a share-link route may show its visitor: a `VisitorError`'s own, or one of the other
 * domain error classes the caller names as written for the visitor too; null for anything else, which
 * the caller answers with `VISITOR_FALLBACK_MESSAGE` and logs.
 */
export function visitorMessage(
  error: unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any Error subclass's constructor
  also: readonly (abstract new (...args: any[]) => Error)[] = []
): string | null {
  if (error instanceof VisitorError) return error.message;
  for (const kind of also) if (error instanceof kind) return error.message;
  return null;
}
