"use client";

import { useQuery } from "@tanstack/react-query";
import type { CollectingGoalData } from "@/lib/collecting-goals";
import type { ConditionPresetData } from "@/lib/condition-presets";
import type { CertificatePresetData } from "@/lib/certificate-presets";

/**
 * The collection's collecting goals and condition priority presets (#3124, #3125), for the screens
 * that edit them and the ones that only name them — a delete of an area, a condition or a
 * certificate status says which goal lines, tiers or requirement rows go with it.
 *
 * Their own hooks rather than props, for the reason `useCollectionConditions` is one: both lists are
 * small, per-collection and rarely change, and most screens that read them have no other reason to
 * load them. **An empty list is the ordinary state**: nothing here is required.
 */
export function collectingGoalsKey(collectionId: string) {
  return ["collecting-goals", collectionId] as const;
}

export function conditionPresetsKey(collectionId: string) {
  return ["condition-presets", collectionId] as const;
}

/** Certificate requirement sets (#3171) — named by goals the way condition presets are. */
export function certificatePresetsKey(collectionId: string) {
  return ["certificate-presets", collectionId] as const;
}

export function useCollectingGoals(collectionId: string, enabled = true) {
  return useQuery<CollectingGoalData[]>({
    queryKey: collectingGoalsKey(collectionId),
    enabled,
    queryFn: async () => {
      const { getCollectingGoalsAction } = await import("@/app/actions/collecting-goals");
      return getCollectingGoalsAction(collectionId);
    },
    staleTime: 60_000,
  });
}

export function useConditionPresets(collectionId: string) {
  return useQuery<ConditionPresetData[]>({
    queryKey: conditionPresetsKey(collectionId),
    queryFn: async () => {
      const { getConditionPresetsAction } = await import("@/app/actions/condition-presets");
      return getConditionPresetsAction(collectionId);
    },
    staleTime: 60_000,
  });
}

export function useCertificatePresets(collectionId: string) {
  return useQuery<CertificatePresetData[]>({
    queryKey: certificatePresetsKey(collectionId),
    queryFn: async () => {
      const { getCertificatePresetsAction } = await import("@/app/actions/certificate-presets");
      return getCertificatePresetsAction(collectionId);
    },
    staleTime: 60_000,
  });
}
