import "server-only";
import { findArrivalRow, releaseAddress, type ArrivalRow } from "./auth-admission";
import { verifySigned } from "./auth-provider-keys";
import type { ExternalProvider } from "./auth-source";
import {
  ACCESS_TOKEN_TYPE,
  LONGEST_ACCESS_TOKEN,
  acceptedAudiences,
  readAccessToken,
  type ProviderAccess,
  type TokenSurface,
} from "./auth-token-rules";
import { prisma } from "./db";
import { personDb } from "./db-handles";

// Whom an access token of the external provider stands for here (#3481; ADR-0096 decision 7). It is
// checked with the provider's published keys, without a call per token, and nothing about it is kept.
// What it reaches is read off the database at every call, as for a connected app (ADR-0084).

/** The person behind a token, and what it lets its bearer do. */
export interface TokenPerson {
  readonly userId: string;
  readonly mayWrite: boolean;
  /** Whether it is for every collection of the person, later ones included. */
  readonly all: boolean;
  /** The collections it reaches at this moment, oldest first. None only where the caller lets that in. */
  readonly collections: readonly { readonly id: string; readonly slug: string; readonly name: string }[];
}

/**
 * The person whose token this is, or `null` for one that is not good on this surface — whatever is wrong
 * with it, a person who has no collection here or whose account is deleted included. **It makes no
 * row**: somebody who has none has no collection either, and a token brings no other ground to be let in
 * (ADR-0096 decision 4).
 *
 * **A token that names none of its person's collections here is not good either**, unless the caller says
 * `noneNamed`, for what is the account's own and no collection's (#3670). Then it answers the person with no
 * collections, and still `null` for one who has none here at all.
 *
 * Throws `ProviderKeysError` when the provider's keys cannot be had, which says nothing about the token.
 */
export async function personOfToken(
  provider: ExternalProvider,
  token: string,
  surface: TokenSurface,
  { noneNamed = false }: { readonly noneNamed?: boolean } = {}
): Promise<TokenPerson | null> {
  if (token.length > LONGEST_ACCESS_TOKEN) return null;
  const verified = await verifySigned(provider, token, {
    type: ACCESS_TOKEN_TYPE,
    audience: acceptedAudiences(provider, surface),
  });
  const access = verified.ok ? readAccessToken(verified.claims) : null;
  if (!access) return null;
  const row = await findArrivalRow({ issuer: provider.issuer, subject: access.subject });
  if (!row || row.deleted) return null;

  const all = access.collections === "all";
  const collections = await personDb(row.userId).collection.findMany({
    where: { ownerId: row.userId, ...(access.collections === "all" ? {} : { slug: { in: [...access.collections] } }) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, slug: true, name: true },
  });
  if (collections.length === 0 && !(noneNamed && !all && (await hasCollection(row.userId)))) return null;

  await followProvider(access, row);
  return { userId: row.userId, mayWrite: access.mayWrite, all, collections };
}

/** Whether this person has a collection here that is not closed. */
async function hasCollection(userId: string): Promise<boolean> {
  return (await personDb(userId).collection.findFirst({ where: { ownerId: userId }, select: { id: true } })) !== null;
}

/**
 * Bring the person's address and name up to date, as at a sign-in (decision 3), when the token carries
 * others than the row. An address that cannot be had changes nothing and fails nothing: signing in is
 * where the person is told.
 */
async function followProvider({ email, name }: ProviderAccess, row: ArrivalRow): Promise<void> {
  const data = {
    ...(name && name !== row.name ? { name } : {}),
    ...(email && email !== row.email && (await releaseAddress({ email }, row)) ? { email, emailVerified: true } : {}),
  };
  if (Object.keys(data).length === 0) return;
  // Somebody else may take the address in this moment; the next call tries again.
  await prisma.user.update({ where: { id: row.userId }, data }).catch((error: unknown) => {
    if ((error as { code?: unknown } | null)?.code !== "P2002") throw error;
  });
}
