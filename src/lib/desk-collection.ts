// Where signing in lands when there is nowhere to return to (#2765). Pure, so the unit suite pins it;
// reading and writing the remembered collection is `desk-collection-server.ts`.
//
// The desk opens the collection last used at the desk, kept on the account (`User.deskCollectionId`)
// so it holds on another computer and across signing in again. The phone keeps a collection of its
// own (#2574) and the two never touch each other's.

/** The list of collections — where the desk starts when no collection is remembered. */
export const COLLECTIONS_PATH = "/collections";

/**
 * Where *All collections* leads (#3608): the page that lists all of a person's collections when the
 * external provider has one, since this installation may hold only some of them, else the app's own
 * list. `provider` is `null` in an installation that keeps its own accounts.
 */
export function allCollectionsHref(provider: { readonly collectionsUrl: string | null } | null): string {
  return provider?.collectionsUrl ?? COLLECTIONS_PATH;
}

/**
 * The screen the desk starts on: the remembered collection's home when it is still one of the
 * collector's, otherwise the *Collections* list. A collection that was deleted, or that is not in
 * `collections` (someone else's), is the list rather than an error — the collector did not choose
 * the address and is one click from any collection on the list.
 */
export function deskStartPath(
  collections: readonly { id: string; slug: string }[],
  rememberedId: string | null
): string {
  const remembered = rememberedId ? collections.find((c) => c.id === rememberedId) : undefined;
  return remembered ? `/c/${remembered.slug}` : COLLECTIONS_PATH;
}
