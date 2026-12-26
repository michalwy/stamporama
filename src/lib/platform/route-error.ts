import { NextResponse } from "next/server";
import { calledFrom } from "./error-text";
import { isNotFound } from "./not-found";
import { logError } from "./server-log";

/** What a person is told of a fault. What it was is in the log. */
export const ROUTE_ERROR_MESSAGE = "Something went wrong on the server. Please try again.";

interface RouteErrorAnswer {
  /** The sentence for a fault, where the route has a better one. */
  readonly message?: string;
  readonly headers?: HeadersInit;
}

/**
 * The answer to an error a route of `src/app/api` caught and does not know (#3686). What is not there for this
 * caller is `404`, in the same words whatever the reason. **Everything else is a fault**: it goes into the log,
 * and from there into a report where the installation asks for them, and is answered `500`.
 *
 * A route handles its own refusals first (`if (error instanceof …BlockedError)`) and leaves the rest to this.
 * Lint refuses a `catch` that answers 404 whatever was thrown.
 */
export function routeError(error: unknown, { message = ROUTE_ERROR_MESSAGE, headers }: RouteErrorAnswer = {}): NextResponse {
  if (isNotFound(error)) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  // The place names the route's own file, which an error from deep in the database client need not.
  const from = calledFrom(routeError);
  logError(`[api] a request failed${from && `, answered at ${from}`}`, error);
  return NextResponse.json({ error: message }, { status: 500, headers });
}
