"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import type { CollectionAreaData } from "@/lib/areas";
import { GOAL_PARAM } from "@/lib/collecting-goal-mark-rules";
import {
  areaGoalMarks,
  speakingGoals,
  type AreaGoalMarks,
  type GoalFacetMark,
} from "@/lib/collecting-goal-facet-rules";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { usePersistedFlag } from "@/app/c/[collectionSlug]/shared/use-persisted-flag";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";

/**
 * The goal marks of the side facets (#3169): which areas and years the collecting goals cover, and
 * the *Only areas and years in goals* switch that narrows what the two facets show.
 *
 * The goals that speak are the one chosen in the Goal filter (on a screen that has it), else every
 * active goal (`speakingGoals`). The area marks are read here from the goals and the tree; the year
 * marks come with the year facets themselves (`goalCount`), counted by the list's own read.
 *
 * The switch is a per-browser preference, like the subtree scope beside it (#385): a way of reading
 * the rail rather than a filter of the list, so it narrows **what the facets show** and never the
 * rows — the Goal filter is what narrows the list.
 */
const GOALS_ONLY_KEY = "stamporama:facets-goals-only";

export interface GoalFacets {
  /** The area marks, both readings; null while no goal speaks. */
  marks: AreaGoalMarks | null;
  /** The switch as stored, and whether it is in force — only while a goal speaks. */
  goalsOnly: boolean;
  setGoalsOnly: (next: boolean) => void;
}

export function useGoalFacets(
  collectionId: string | undefined,
  areas: CollectionAreaData[],
  /** Read the Goal filter's goal from the address — the screens that carry the Goal filter. */
  followGoalFilter: boolean
): GoalFacets {
  const { data: goals } = useCollectingGoals(collectionId ?? "", !!collectionId);
  const searchParams = useSearchParams();
  const chosen = followGoalFilter ? searchParams.get(GOAL_PARAM) : null;
  const [stored, setGoalsOnly] = usePersistedFlag(GOALS_ONLY_KEY, false);

  const marks = useMemo(() => {
    if (!collectionId) return null;
    const speaking = speakingGoals(goals, chosen);
    if (speaking.length === 0) return null;
    return areaGoalMarks(areas, speaking);
  }, [collectionId, goals, chosen, areas]);

  return { marks, goalsOnly: stored && marks !== null, setGoalsOnly };
}

/** The ◎ beside a row's count: solid for wholly in a goal, faint for partly. */
export function GoalFacetMarkIcon({ mark, hint }: { mark: GoalFacetMark; hint: string }) {
  return (
    <Tooltip
      content={<span style={{ whiteSpace: "pre-line" }}>{hint}</span>}
      placement="right"
    >
      <span
        aria-label={mark === "full" ? "In a goal" : "Partly in a goal"}
        style={{
          display: "inline-flex",
          alignItems: "center",
          color: "var(--color-accent)",
          opacity: mark === "full" ? 1 : 0.4,
        }}
      >
        <Icon name="goals" size="sm" />
      </span>
    </Tooltip>
  );
}

/** The switch under the Goal filter (or alone, on a screen without one). */
export function GoalsOnlyToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.35rem",
        fontSize: "0.8125rem",
        cursor: "pointer",
        color: checked ? "var(--color-accent)" : "var(--color-text-secondary)",
        fontWeight: checked ? 600 : 400,
      }}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span style={{ display: "inline-flex", color: "var(--color-accent)" }}>
        <Icon name="goals" size="sm" />
      </span>
      Only areas and years in goals
    </label>
  );
}
