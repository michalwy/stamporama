import "server-only";
import { CLOCK_DIFFERENCE_SECONDS } from "../auth-provider-keys";
import { checkGrantOf } from "../auth-grant";
import type { GrantRefusal } from "../auth-grant-rules";
import type { ExternalProvider } from "../auth-source";
import { prisma } from "../db";
import { Prisma } from "../../generated/prisma/client";
import { createCollection, type CreateCollectionResult } from "./collection-setup";

// Creating a collection with the external provider's grant (#3480; ADR-0096 decision 6), the only way
// one is created while accounts come from outside. The grant says for whom and at which address, and
// may say its name. The rest is the person's choice, and the app creates the collection as it always does.

/** How long after its end a used grant is remembered. Longer than the difference between two clocks
 *  that may still take it for good, so that no copy of the app forgets it too early. */
const REMEMBERED_AFTER_END_MS = (CLOCK_DIFFERENCE_SECONDS + 600) * 1000;

export type GrantedCollection =
  | { readonly ok: true; readonly collection: CreateCollectionResult }
  | { readonly ok: false; readonly reason: GrantRefusal };

/**
 * Create the collection this grant is for, and use the grant up, both or neither. The grant is checked
 * again here, whatever the page has shown.
 */
export async function createGrantedCollection(
  provider: ExternalProvider,
  userId: string,
  token: string,
  form: { readonly name: string; readonly baseCurrency: string; readonly seedDemo: boolean }
): Promise<GrantedCollection> {
  const checked = await checkGrantOf(provider, token, userId);
  if (!checked.ok) return checked;
  const { jti, slug, name, endsAt } = checked.grant;

  await prisma.spentGrant.deleteMany({ where: { endsAt: { lt: new Date(Date.now() - REMEMBERED_AFTER_END_MS) } } });
  try {
    const collection = await createCollection(userId, name ?? form.name, form.baseCurrency, {
      seedDemo: form.seedDemo,
      slug,
      // First, so that the same grant sent twice at once waits here for the other to finish.
      before: (tx) => tx.spentGrant.create({ data: { jti, endsAt } }),
    });
    return { ok: true, collection };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    // Something took the grant or the address after the check. Nothing of this attempt is left, and
    // the check now says which it was.
    const again = await checkGrantOf(provider, token, userId);
    if (again.ok) throw error;
    return again;
  }
}
