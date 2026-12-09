import type { LocationRefUsage } from "@/lib/location-ref";

/**
 * The query a filing dialog reads a location's refs with (#565) — the card or strip being packed,
 * the first free one *Next ref* takes, and every ref in use.
 *
 * **Never answered from a previous read** (#2944). The app's default `staleTime` is 30 seconds and
 * this read is what *Next ref* fills the box from, so a Store dialog reopened right after filing
 * strip `S2-1-6` was handed the reading from before that filing and offered `S2-1-6` again — the
 * one ref certain to be wrong, since it was just filled. Invalidating after each write would not
 * close it: the filing dialogs unmount when they close, an invalidated query with no observer is
 * only *marked* stale, and the reopened dialog shows that stale answer while it refetches, long
 * enough for a quick press of *Next ref* to take it. So the entry is dropped the moment no dialog
 * shows it (`gcTime: 0`) and is never fresh (`staleTime: 0`): a dialog always opens on
 * *Reading this location's refs…* and then on the location as it is now, whichever screen, tab or
 * MCP tool did the last filing. The read is one grouped count per location, so asking once per open
 * costs nothing a collector would notice.
 */
export function locationRefUsageQueryOptions(
  collectionId: string,
  locationId: string,
) {
  return {
    queryKey: ["location-ref-usage", collectionId, locationId] as const,
    queryFn: async (): Promise<LocationRefUsage> => {
      const res = await fetch(
        `/api/collections/${collectionId}/locations/${locationId}/ref-usage`,
      );
      if (!res.ok) throw new Error("Failed to fetch location refs");
      return res.json();
    },
    enabled: !!locationId,
    staleTime: 0,
    gcTime: 0,
  };
}
