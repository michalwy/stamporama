import "server-only";
import { collectionDb } from "../db-handles";
import { errorReporter } from "./error-reporter";
import type { UsedFeature, UseSurface } from "./use-events";

/**
 * Counts one use of a feature in a collection, where the installation counts use and the collection has not said
 * no (#3685; ADR-0103). Call it once the work is kept, with what `used` made; null counts nothing.
 *
 * **It returns at once and never throws**: whether a use is counted is no part of the work. The collection's
 * switch is read for each one, so that switching it off holds from that moment, in every process.
 */
export function countUse(collectionId: string, used: UsedFeature | null, surface: UseSurface = "app"): void {
  const use = errorReporter()?.use;
  if (!use || !used) return;
  besideTheWork(
    countedCollection(collectionId).then((counted) => {
      if (counted) use(collectionId, used, surface);
    })
  );
}

const onTheWay = new Set<Promise<void>>();

/** For what a count has to look up first. Nobody waits for it, and what fails is lost: a collection closed meanwhile, say. */
export function besideTheWork(counting: Promise<void>): void {
  const settled: Promise<void> = counting.catch(() => {}).finally(() => onTheWay.delete(settled));
  onTheWay.add(settled);
}

/** Resolves once every count begun so far was made or dropped, those that one of them began included. */
export async function usesCounted(): Promise<void> {
  while (onTheWay.size > 0) await Promise.all(onTheWay);
}

async function countedCollection(collectionId: string): Promise<boolean> {
  const collection = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { countUse: true },
  });
  return collection?.countUse === true;
}

/** Whether this installation counts use at all: without it there is no switch to show. */
export const installationCountsUse = (): boolean => errorReporter()?.use !== undefined;
