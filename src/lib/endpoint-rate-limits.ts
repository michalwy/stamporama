// The allowances of the credential endpoints that are reachable without a session (#2745), here
// rather than in their route files because a route file may export only what Next.js expects of
// one, and the tests read the same figures. Each is counted per client address (`rate-limit.ts`,
// `clientAddress`) **before** the request is read, so a refused caller costs one statement
// (`rate-limit-store.ts`). `/api/mcp` and `/api/v1` count a good credential's calls for its person
// instead (`credential-rate-limit.ts`).

/**
 * `POST /api/assistant/register`, per address per ten minutes. The extension registers once per
 * instance, and a person retrying a mistyped or expired code does it a handful of times; a script
 * guessing codes needs thousands. The OAuth registration endpoint's own figure (`oauth-http.ts`),
 * for the same reason.
 */
export const ASSISTANT_REGISTER_LIMIT = { limit: 20, windowMs: 10 * 60 * 1000 } as const;

/**
 * `POST /api/mcp`, per minute, in two counts of the same size (#3524):
 *
 * - **per person**, for calls with a valid credential. The calls of many people can arrive from one
 *   address, a connected app's servers or a proxy, and one person's must not use up another's. It is
 *   the person and not the token, so that making another token adds nothing. An agent working through
 *   a collection makes a few calls a second at its busiest; this is well above that and well below
 *   what a script hammering the endpoint would need.
 * - **per address**, for calls without one. An address that has used this up is refused before its
 *   credential is looked at, a good one included: checked first, a right guess would go through
 *   however many wrong ones came before it.
 */
export const MCP_LIMIT = { limit: 600, windowMs: 60_000 } as const;

/**
 * `/api/v1`, per person per minute (#3528), its document included. Who calls it is an agent or a script
 * with a token; the browser extension has routes of its own. An agent makes a few calls a second, and a
 * whole collection is read in pages: 50,000 stamps are 500 calls of 100. A script calling one after
 * another over the internet, at some 50 ms a call, makes 1,200 a minute. What reaches this figure is a
 * script beside the server that never pauses, or one making many calls at once.
 */
export const API_LIMIT = { limit: 3000, windowMs: 60_000 } as const;

/** `/api/v1` without a valid credential, per address per minute: as {@link MCP_LIMIT}, and for its reason. */
export const API_ADDRESS_LIMIT = { limit: 600, windowMs: 60_000 } as const;

/**
 * `/api/files/<key>`, per address per minute (#3107), counted before the key is looked at. A
 * program follows one link per file it was told about — a handful a minute when an agent is at
 * work — and a key is 256 random bits, so this is not what makes one unguessable; it is what keeps
 * a script walking the route from costing a database lookup per try.
 */
export const AGENT_FILE_LINK_LIMIT = { limit: 60, windowMs: 60_000 } as const;
