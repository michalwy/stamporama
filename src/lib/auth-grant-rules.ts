// A grant to create one collection (#3480; ADR-0096 decision 6), as rules that need neither the
// provider nor the database. `auth-grant.ts` checks one, `shell/granted-collection.ts` uses it up.
//
// With an external provider no screen here says who may add a collection. The provider does, with a
// token it signs for one person and one collection. It arrives as `/collections/new?grant=…`, waits in
// a cookie while the person signs in, and is good once.

/** The page a grant arrives at, and where its collection is created. */
export const NEW_COLLECTION_PATH = "/collections/new";
/** The query parameter it arrives in. */
export const GRANT_PARAM = "grant";
/** The cookie it waits in. Scripts cannot read it. */
export const GRANT_COOKIE = "stamporama_collection_grant";

/** Its header `typ`, so that nothing else the provider signs passes for one. */
export const GRANT_TYPE = "stamporama-collection-grant+jwt";
/** The longest one may be valid, whatever it says about itself. */
export const GRANT_LIFETIME_SECONDS = 10 * 60;

/** The cookie outlives the grant, so that somebody who took too long is told so. */
const COOKIE_SECONDS = 60 * 60;
/** What browsers keep in one cookie, less its name and attributes. */
const LONGEST_GRANT = 3800;
/** Its identifier is the key of a table (`spent_grant`), and an index entry has a limit. */
const LONGEST_JTI = 255;
const LONGEST_SLUG = 63;
const LONGEST_NAME = 100;

/** Why a grant is refused. The last says nothing about it: the provider's keys could not be had. */
export const GRANT_REFUSAL_REASONS = [
  "not-valid",
  "ended",
  "somebody-else",
  "used",
  "address-taken",
  "cannot-check",
] as const;
export type GrantRefusal = (typeof GRANT_REFUSAL_REASONS)[number];

/** A grant whose signature and claims hold. Whom it is for and whether it was used come after. */
export interface CollectionGrant {
  readonly jti: string;
  /** The person it is for, by the provider's `sub`. */
  readonly subject: string;
  readonly slug: string;
  /** `null` leaves the name to the person. */
  readonly name: string | null;
  readonly endsAt: Date;
}

/**
 * Read the claims of a grant whose signature, type, issuer, audience and end were checked. `null` for
 * one of another shape, or one that is valid for longer than it may be.
 */
export function readGrant(claims: Readonly<Record<string, unknown>>): CollectionGrant | null {
  const { sub, jti, iat, exp, stamporama_collection_slug: slug, stamporama_collection_name: name } = claims;
  if (typeof sub !== "string" || !sub) return null;
  if (typeof jti !== "string" || !/^[\x21-\x7e]+$/.test(jti) || jti.length > LONGEST_JTI) return null;
  if (typeof iat !== "number" || typeof exp !== "number") return null;
  if (!(exp > iat && exp - iat <= GRANT_LIFETIME_SECONDS)) return null;
  if (typeof slug !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > LONGEST_SLUG) return null;
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > LONGEST_NAME)) return null;
  return { jti, subject: sub, slug, name: name?.trim() ?? null, endsAt: new Date(exp * 1000) };
}

/** What the page, the form and the refusal page say. Each names what to do next. */
export const GRANT_REFUSALS: Readonly<Record<GrantRefusal, string>> = {
  "not-valid": "This link to create a collection is not valid. Start again from your account.",
  ended: "This link to create a collection has ended: it works for ten minutes. Start again from your account.",
  "somebody-else":
    "This link to create a collection is for another account. Sign in with that one, or start again from yours.",
  used: "This link to create a collection has been used already. Start again from your account to create another.",
  "address-taken":
    "You already have a collection at this address. Start again from your account and choose another one.",
  "cannot-check": "This link to create a collection cannot be checked at the moment. Try again in a minute.",
};

/** The cookie for a grant that arrived. One that cannot be a grant is kept as one that is not valid. */
export function grantCookie(grant: string, publicUrl: string) {
  return {
    name: GRANT_COOKIE,
    value: grant.length <= LONGEST_GRANT && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(grant) ? grant : "not-valid",
    httpOnly: true,
    // It has to come back with the browser from the provider.
    sameSite: "lax" as const,
    secure: publicUrl.startsWith("https:"),
    path: "/",
    maxAge: COOKIE_SECONDS,
  };
}
