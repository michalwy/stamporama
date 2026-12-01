// The allowances of two credential endpoints that are reachable without a session (#2745), here
// rather than in their route files because a route file may export only what Next.js expects of
// one, and the tests read the same figures. Both are counted per client address (`rate-limit.ts`,
// `clientAddress`) **before** the request is read, so a refused caller costs a map lookup.

/**
 * `POST /api/assistant/register`, per address per ten minutes. The extension registers once per
 * instance, and a person retrying a mistyped or expired code does it a handful of times; a script
 * guessing codes needs thousands. The OAuth registration endpoint's own figure (`oauth-http.ts`),
 * for the same reason.
 */
export const ASSISTANT_REGISTER_LIMIT = { limit: 20, windowMs: 10 * 60 * 1000 } as const;

/**
 * `POST /api/mcp`, per address per minute, counted before the credential is looked at — so a
 * caller trying tokens is slowed exactly as much as one using a good one. An agent working through
 * a collection makes a few calls a second at its busiest; this is well above that and well below
 * what a script hammering the endpoint would need. Every call from a connected app's own servers
 * shares their address, which is why the figure is generous rather than tight.
 */
export const MCP_LIMIT = { limit: 600, windowMs: 60_000 } as const;
