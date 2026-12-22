// The collection signing in opens (#2765): read and remembered on the account. Where the desk goes
// with it is `deskStartPath` (`desk-collection.ts`, pure).

import { prisma } from "./db";
import { personDb } from "./db-handles";

/** The collection the collector last opened at the desk, or null when none is remembered. */
export async function getDeskCollectionId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { deskCollectionId: true },
  });
  return user?.deskCollectionId ?? null;
}

/**
 * Remember the collection a desk screen was opened in, when it is the collector's own. A no-op when
 * it is already the remembered one, so opening the next screen of the same collection writes nothing.
 */
export async function rememberDeskCollection(userId: string, collectionSlug: string): Promise<void> {
  const collection = await personDb(userId).collection.findUnique({
    where: { ownerId_slug: { ownerId: userId, slug: collectionSlug } },
    select: { id: true },
  });
  if (!collection) return;
  await prisma.user.updateMany({
    where: {
      id: userId,
      OR: [{ deskCollectionId: null }, { deskCollectionId: { not: collection.id } }],
    },
    data: { deskCollectionId: collection.id },
  });
}
