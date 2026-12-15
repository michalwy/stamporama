"use client";

import { useEffect, useSyncExternalStore } from "react";
import { aiActionsAvailableAction } from "@/app/actions/ai-suggestions";

// Whether this collection's AI actions are offered (#3268): a key saved and suggestions switched on.
// Asked once per collection and page load, then shared by every field that offers *Suggest*, so a
// panel of twenty gaps asks the server once. Settings forgets the answer when it changes the switch
// or the key (`forgetAiAvailable`).

const known = new Map<string, boolean>();
const asking = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function tell(): void {
  for (const listener of listeners) listener();
}

/** Forget what was known, so the next field asks again — after Settings changed the switch or key. */
export function forgetAiAvailable(): void {
  known.clear();
  tell();
}

export function useAiAvailable(collectionId: string | null | undefined): boolean {
  const available = useSyncExternalStore(
    subscribe,
    () => (collectionId ? known.get(collectionId) === true : false),
    () => false
  );
  useEffect(() => {
    if (!collectionId || known.has(collectionId) || asking.has(collectionId)) return;
    asking.add(collectionId);
    aiActionsAvailableAction(collectionId)
      .then((value) => known.set(collectionId, value))
      .catch(() => known.set(collectionId, false))
      .finally(() => {
        asking.delete(collectionId);
        tell();
      });
  }, [collectionId]);
  return available;
}
