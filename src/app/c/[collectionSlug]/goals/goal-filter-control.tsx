"use client";

import { useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  appendGoalFilterParams,
  asGoalFilterStatus,
  GOAL_FILTER_STATUSES,
  GOAL_FILTER_STATUS_LABEL,
  GOAL_PARAM,
  GOAL_STATUS_PARAM,
  readGoalFilter,
  type GoalFilter,
} from "@/lib/collecting-goal-mark-rules";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";

/**
 * The **Goal filter** of the Copies, Stamps and Issues screens (#3128): a collecting
 * goal and, beside it, a status — every position, or only those reading *missing*, *below the line*,
 * *without the required certificate* or *fine*.
 *
 * It lives **in the address** (`goal`, `goalStatus`), beside the rail's area and year, and like
 * them it is not part of a saved filter preset (#2535). Unlike them it is **not remembered** from
 * one list to the next: a goal is asked about on purpose — from a figure of the board, from a goal
 * mark, or here — and a list that kept narrowing to a goal chosen yesterday would hide rows with
 * nothing on the toolbar to say why.
 *
 * The narrowing itself is the server's, inside each list's own read (`collecting-goal-filter.ts`),
 * so the rows, the counts and the facets agree with the board's figures by construction.
 */
export function useGoalFilter(collectionId: string): {
  /** The filter in force, or undefined for none — and for a goal the collection no longer has. */
  goal: GoalFilter | undefined;
  setGoal: (goal: GoalFilter | undefined) => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: goals } = useCollectingGoals(collectionId);

  const goalId = searchParams.get(GOAL_PARAM);
  const status = asGoalFilterStatus(searchParams.get(GOAL_STATUS_PARAM));
  // A goal deleted since the link was made narrows nothing — once the goals are known.
  const known = !goals || goals.some((g) => g.id === goalId);
  // One object per goal and status, so the lists' query keys do not change on every render.
  const goal = useMemo(
    () => (known ? readGoalFilter(goalId, status) : undefined),
    [goalId, status, known]
  );

  const setGoal = (next: GoalFilter | undefined) => {
    const params = new URLSearchParams(searchParams.toString());
    appendGoalFilterParams(params, next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return { goal, setGoal };
}

const SELECT: React.CSSProperties = {
  width: "100%",
  padding: "0.3rem 0.4rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.3rem",
  fontSize: "0.8125rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
};

const LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
};

/**
 * The control itself, at the head of the rail's area panel. **Absent while the collection has no
 * goal**, so a collection without goals keeps the rail it had. A paused goal is offered too — it
 * says nothing on the rows, but its positions can still be looked at.
 */
export function GoalFilterControl({
  collectionId,
  footer,
}: {
  collectionId: string;
  /** Drawn under the selects, inside the same block — the facets' *Only areas and years in goals*
   *  switch (#3169). */
  footer?: React.ReactNode;
}) {
  const { data: goals } = useCollectingGoals(collectionId);
  const { goal, setGoal } = useGoalFilter(collectionId);
  if (!goals || goals.length === 0) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.3rem",
        padding: "0.4rem 0.75rem",
        borderBottom: "1px solid var(--color-border)",
      }}
    >
      <label htmlFor="goal-filter" style={LABEL}>
        Goal
      </label>
      <select
        id="goal-filter"
        value={goal?.goalId ?? ""}
        onChange={(e) =>
          setGoal(e.target.value ? { goalId: e.target.value, status: goal?.status ?? "any" } : undefined)
        }
        style={SELECT}
      >
        <option value="">Every stamp (no goal)</option>
        {goals.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
            {g.paused ? " (paused)" : ""}
          </option>
        ))}
      </select>
      {goal && (
        <select
          aria-label="Status in the goal"
          value={goal.status}
          onChange={(e) => setGoal({ goalId: goal.goalId, status: asGoalFilterStatus(e.target.value) })}
          style={SELECT}
        >
          {GOAL_FILTER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {GOAL_FILTER_STATUS_LABEL[status]}
            </option>
          ))}
        </select>
      )}
      {footer}
    </div>
  );
}
