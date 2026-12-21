import { createHmac } from "node:crypto";

// The rules of the app's own rate limits (#640): what a count means, how a limit's key is stored, and
// whose address a request is counted under. The counting itself is `rate-limit-store.ts`, in the
// database (#3449).
//
// The limits exist for the surfaces that are reachable **without a session**: the shared pages, the
// photo routes beside them, and the endpoints that take a credential. Everything else in the app is
// behind sign-in, where the account is the limit; a bearer token in a URL is not, and a link that has
// escaped is a link that can be walked.
//
// A fixed window is coarse — a burst on the boundary can get through twice the allowance — and that
// is fine: what this stops is a script guessing token after token, not a precise quota.
//
// **Pure**: no database and no request context, so the unit suite can hold it. Nothing here is for a
// client bundle.

export interface RateLimitResult {
  ok: boolean;
  /** Seconds until the window resets — what a `Retry-After` header wants. */
  retryAfter: number;
}

/**
 * What a window's count means for the hit that was just counted in it: `count` includes that hit, and
 * `remainingMs` is how long the window still lasts.
 */
export function rateLimitVerdict(count: number, limit: number, remainingMs: number): RateLimitResult {
  if (count <= limit) return { ok: true, retryAfter: 0 };
  return { ok: false, retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)) };
}

/**
 * The form a limit's key is stored in. A key names the client's address, and an address is not
 * something to keep a list of: what reaches the database is this digest, never the address.
 *
 * Keyed with the installation's own secret where there is one, because there are few enough IPv4
 * addresses to try them all against a plain digest. Every copy of the app has the same secret, so
 * they count together; changing it starts every window again and does nothing else.
 */
export function rateLimitDigest(key: string, secret: string = process.env.BETTER_AUTH_SECRET ?? ""): string {
  return createHmac("sha256", `rate-limit:${secret}`).update(key, "utf8").digest("hex");
}

/** The environment setting naming the header the instance's trusted reverse proxy sets (#2747). */
export const CLIENT_IP_HEADER_SETTING = "STAMPORAMA_CLIENT_IP_HEADER";

/** Read when no header is configured: the one every common reverse proxy appends to. */
const DEFAULT_CLIENT_IP_HEADER = "x-forwarded-for";

/** A header name as HTTP allows one (an RFC 9110 token), lower-cased; anything else is ignored. */
function headerName(value: string | undefined): string | null {
  const name = value?.trim().toLowerCase();
  return name && /^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) ? name : null;
}

/**
 * The header `STAMPORAMA_CLIENT_IP_HEADER` names, or `null` when it is unset (or not a header name).
 * Read on every call rather than once, so a test can switch it; it is one `process.env` lookup.
 */
export function configuredClientIpHeader(env: Record<string, string | undefined> = process.env): string | null {
  return headerName(env[CLIENT_IP_HEADER_SETTING]);
}

/**
 * The caller's address as best this deployment can tell, for use as part of a limiter key (#2747).
 *
 * It comes from **one header, chosen per instance**: the one named by `STAMPORAMA_CLIENT_IP_HEADER`,
 * which should be a header the instance's trusted reverse proxy sets itself — overwriting whatever the
 * client sent — or `x-forwarded-for` when nothing is configured. Of that header the **last** entry is
 * taken: a proxy that appends to a list writes the address it saw at the end, and everything before it
 * is whatever the client chose to send, so a client cannot pick its own bucket by prefixing the list.
 * A header set to one address is the same either way. No other header is consulted.
 *
 * A header that is absent yields `"unknown"`, and everything without an address then shares one
 * bucket — coarse, but a shared bucket is a limit and no bucket is not.
 *
 * Never used to identify or authorise anybody: this decides how fast someone may knock and nothing
 * else (and the share-link visit history records it as it arrived).
 */
export function clientAddress(headers: Headers, header: string | null = configuredClientIpHeader()): string {
  const value = headers.get(header ?? DEFAULT_CLIENT_IP_HEADER);
  const entries = (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return entries.at(-1) ?? "unknown";
}
