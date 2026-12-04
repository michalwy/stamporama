"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { rememberDeskCollection } from "@/lib/desk-collection-server";

/**
 * A desk screen of this collection was opened (#2765): the next sign-in opens it. Signed out, there
 * is nothing to remember and nothing to say — the screen itself sends the collector to sign in.
 */
export async function rememberDeskCollectionAction(collectionSlug: string): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return;
  await rememberDeskCollection(session.user.id, collectionSlug);
}
