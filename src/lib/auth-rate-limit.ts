import "server-only";
import type { Db } from "./db";
import { rateLimitDigest } from "./rate-limit";

// The sign-in library's own rate limit, counted in the database (#3449; ADR-0094 §9).
//
// Better Auth counts in its `rateLimit` table by itself once `rateLimit.storage` says so. What it does
// not do is keep the client's address out of it: its key is the address and the path, in the clear.
// So the client it is given here swaps that key for its digest on the way to the table, in what is
// looked up as in what is written. The library never reads the key back.

/**
 * `args` with every `key` in it replaced by its digest: a column being written (`{ key: "…" }`), and a
 * condition on it, plain or `{ equals: "…" }`, at any depth of `AND` / `OR`.
 */
function digestKeys(args: unknown): unknown {
  if (Array.isArray(args)) return args.map(digestKeys);
  if (typeof args !== "object" || args === null) return args;
  return Object.fromEntries(
    Object.entries(args).map(([name, value]) => {
      if (name !== "key") return [name, digestKeys(value)];
      if (typeof value === "string") return [name, rateLimitDigest(value)];
      if (typeof value === "object" && value !== null && "equals" in value && typeof value.equals === "string") {
        return [name, { ...value, equals: rateLimitDigest(value.equals) }];
      }
      return [name, value];
    })
  );
}

/** `client` for the sign-in library: the same one, with its rate limit's keys stored as digests. */
export function withDigestedRateLimitKeys(client: Db) {
  return client.$extends({
    name: "digest-sign-in-rate-limit-keys",
    query: {
      rateLimit: {
        $allOperations({ args, query }) {
          return query(digestKeys(args) as typeof args);
        },
      },
    },
  });
}
