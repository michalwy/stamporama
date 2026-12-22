// An access token the external provider issued for MCP or the API (#3481; ADR-0096 decision 7), as
// rules that need neither the provider nor the database. `auth-tokens.ts` checks one and finds its
// person.
//
// With an external provider a person connects an app, or makes a token for an agent, there. The token
// says for whom it is, which of their collections it reaches and whether it may write, and it is short:
// the app asks nobody whether it still stands, so its life is how long an end at the provider takes to
// arrive here.

import type { ExternalProvider } from "./auth-source";

/** Its header `typ` (RFC 9068 § 2.1). An ID token or a grant is never one. */
export const ACCESS_TOKEN_TYPE = "at+jwt";
/** The longest one may live, whatever it says about itself. */
export const ACCESS_TOKEN_LIFETIME_SECONDS = 60 * 60;
/** Anything longer is not read at all. */
export const LONGEST_ACCESS_TOKEN = 16 * 1024;
const MOST_COLLECTIONS = 1000;

/** What takes these tokens. Each has its own address, and a token names the one it is for. */
export const TOKEN_SURFACES = { mcp: "/api/mcp", api: "/api/v1" } as const;
export type TokenSurface = keyof typeof TOKEN_SURFACES;

/** What a token for this surface may name as its audience; one of them is enough. */
export function acceptedAudiences(
  provider: Pick<ExternalProvider, "publicUrl" | "apiAudience">,
  surface: TokenSurface
): string[] {
  const own = `${provider.publicUrl}${TOKEN_SURFACES[surface]}`;
  return provider.apiAudience ? [own, provider.apiAudience] : [own];
}

/** What a token says, once its claims hold. */
export interface ProviderAccess {
  /** The person, by the provider's `sub`. */
  readonly subject: string;
  /** Every collection of the person, later ones included, or these addresses. */
  readonly collections: "all" | readonly string[];
  readonly mayWrite: boolean;
  /** Lower-case; `null` when the token brings none that is verified. */
  readonly email: string | null;
  readonly name: string | null;
}

/**
 * Read the claims of a token whose signature, type, issuer, audience and end were checked. `null` for
 * one of another shape, or one that lives longer than it may.
 */
export function readAccessToken(claims: Readonly<Record<string, unknown>>): ProviderAccess | null {
  const { sub, iat, exp, stamporama_access: access } = claims;
  if (typeof sub !== "string" || !sub) return null;
  if (typeof iat !== "number" || typeof exp !== "number") return null;
  if (!(exp > iat && exp - iat <= ACCESS_TOKEN_LIFETIME_SECONDS)) return null;
  if (access !== "read-only" && access !== "read-write") return null;
  const collections = readCollections(claims.stamporama_collections);
  if (!collections) return null;

  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  return {
    subject: sub,
    collections,
    mayWrite: access === "read-write",
    email: claims.email_verified === true ? (text(claims.email)?.toLowerCase() ?? null) : null,
    name: text(claims.name),
  };
}

function readCollections(value: unknown): "all" | readonly string[] | null {
  if (value === "*") return "all";
  if (!Array.isArray(value) || value.length > MOST_COLLECTIONS) return null;
  return value.every((slug): slug is string => typeof slug === "string" && slug !== "") ? value : null;
}
