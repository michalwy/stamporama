"use client";

import { useEffect } from "react";
import { rememberDeskCollectionAction } from "@/app/actions/desk-collection";

/**
 * Remembers this collection as the one signing in opens next (#2765), once a desk screen of it is in
 * front of the collector. Drawn by `CollectionFrame` on the desk only, so a phone screen never
 * touches it — the phone keeps its own (#2574).
 *
 * In an effect rather than during the server render on purpose: Next renders a layout to prefetch a
 * link to it, and the *Collections* list links to every collection — a write at render would remember
 * whichever link was prefetched last, not the collection opened. Nothing is drawn, and a failed write
 * is let go: signing in then lands where it would have, one click from the collection.
 */
export function DeskCollectionMemory({ collectionSlug }: { collectionSlug: string }) {
  useEffect(() => {
    rememberDeskCollectionAction(collectionSlug).catch(() => {});
  }, [collectionSlug]);
  return null;
}
