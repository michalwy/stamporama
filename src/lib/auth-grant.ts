import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { GrantOf } from "./auth-admission";
import { prisma } from "./db";
import { CLOSED_TOO, personDb } from "./db-handles";
import {
  GRANT_COOKIE,
  GRANT_TYPE,
  readGrant,
  type CollectionGrant,
  type GrantRefusal,
} from "./auth-grant-rules";
import { ProviderKeysError, verifySigned } from "./auth-provider-keys";
import { EXTERNAL_PROVIDER_ID, externalAccountKey, type ExternalProvider } from "./auth-source";
import { logError } from "./platform/server-log";

// Checking a grant to create a collection (#3480; ADR-0096 decision 6). It is checked wherever it is
// used: as a ground to be let in, on the page, and again when the form is sent. **Checking reads only**;
// it is used up in the transaction that creates the collection (`shell/granted-collection.ts`).

export type GrantCheck =
  | { readonly ok: true; readonly grant: CollectionGrant }
  | { readonly ok: false; readonly reason: GrantRefusal };

/** The grant this browser carries, or `null`. */
export function carriedGrant(cookies: { get(name: string): { value: string } | undefined }): string | null {
  return cookies.get(GRANT_COOKIE)?.value || null;
}

const carried = new AsyncLocalStorage<string | null>();

/**
 * Serve a request with the grant its browser carries at hand. A sign-in ends inside the sign-in library,
 * which does not hand the request to {@link carriedGrantOf}.
 */
export function withCarriedGrant<T>(grant: string | null, serve: () => Promise<T>): Promise<T> {
  return carried.run(grant, serve);
}

/** The carried grant as a ground to be let in (`auth-admission.ts`), which only asks for somebody who
 *  has no collection here. */
export function carriedGrantOf(provider: ExternalProvider): GrantOf {
  return async ({ subject }) => {
    const token = carried.getStore();
    if (!token) return null;
    const checked = await checkGrant(provider, token, { subject });
    return checked.ok ? "good" : checked.reason;
  };
}

/** Whether this grant is good, now, for the person with this `sub`, and this account if they have one. */
async function checkGrant(
  provider: ExternalProvider,
  token: string,
  { subject, userId }: { readonly subject: string | null; readonly userId?: string }
): Promise<GrantCheck> {
  let grant: CollectionGrant | null;
  try {
    const verified = await verifySigned(provider, token, { type: GRANT_TYPE, audience: provider.clientId });
    if (!verified.ok) return { ok: false, reason: verified.ended ? "ended" : "not-valid" };
    grant = readGrant(verified.claims);
  } catch (error) {
    if (!(error instanceof ProviderKeysError)) throw error;
    logError(`[auth] a grant to create a collection was refused unchecked`, error);
    return { ok: false, reason: "cannot-check" };
  }
  if (!grant) return { ok: false, reason: "not-valid" };
  if (grant.subject !== subject) return { ok: false, reason: "somebody-else" };

  // Addresses are unique per owner: somebody else's collection at the same one is no matter. A closed one
  // keeps its own (#3485).
  const taken =
    userId &&
    (await personDb(userId, CLOSED_TOO).collection.findFirst({ where: { ownerId: userId, slug: grant.slug }, select: { id: true } }));
  // Asked last, because a grant that has just been used also took its address: whoever sees the one has
  // to see the other, and be told that the grant is used.
  if (await prisma.spentGrant.findUnique({ where: { jti: grant.jti }, select: { jti: true } })) {
    return { ok: false, reason: "used" };
  }
  if (taken) return { ok: false, reason: "address-taken" };
  return { ok: true, grant };
}

/** The same for a person who is signed in. */
export async function checkGrantOf(provider: ExternalProvider, token: string, userId: string): Promise<GrantCheck> {
  const accounts = await prisma.account.findMany({
    where: { userId, providerId: EXTERNAL_PROVIDER_ID },
    select: { accountId: true },
  });
  // The key of nobody in particular is what everybody's of this issuer begins with.
  const issuer = externalAccountKey(provider.issuer, "");
  const own = accounts.find(({ accountId }) => accountId.startsWith(issuer));
  return checkGrant(provider, token, { subject: own?.accountId.slice(issuer.length) ?? null, userId });
}
