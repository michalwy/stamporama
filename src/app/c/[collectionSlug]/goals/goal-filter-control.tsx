"use client";

import { useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  appendGoalFilterParams,
  asGoalFilterStatus,
  GOAL_ALBUM_PARAM,
  GOAL_FILTER_STATUSES,
  GOAL_FILTER_STATUS_LABEL,
  GOAL_FORMAT_PARAM,
  GOAL_PARAM,
  GOAL_STATUS_PARAM,
  readGoalFilter,
  type GoalFilter,
} from "@/lib/collecting-goal-mark-rules";
import { formatRowName, SINGLE_FORMAT_NAME } from "@/lib/collecting-goal-format-rules";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";

/**
 * The **Goal filter** of the Copies, Stamps and Issues screens (#3128): a collecting
 * goal and, beside it, a status — every position, or only those reading *missing*, *below the line*,
 * *without the required certificate* or *fine*.
 *
 * A goal collecting by format in two or more rows (#3173) adds a third choice: one format row, or
 * every row — a stamp kept in any row reading the status.
 *
 * Opened from the goal page's Albums card (#3263) the list is narrowed further, to the positions
 * **no album made from the goal names**; that choice is shown only while it is in force, with the
 * way out of it beside it.
 *
 * It lives **in the address** (`goal`, `goalStatus`, `goalFormat`, `goalAlbum`), beside the rail's area and year, and like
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
  const rowParam = searchParams.get(GOAL_FORMAT_PARAM);
  const album = searchParams.get(GOAL_ALBUM_PARAM);
  // A goal deleted since the link was made narrows nothing — once the goals are known.
  const found = goals?.find((g) => g.id === goalId);
  const known = !goals || !!found;
  // A row the goal no longer has is dropped rather than narrowing to nothing.
  const row = rowParam && (!found || (found.formats ?? []).some((r) => r.id === rowParam)) ? rowParam : null;
  // One object per goal, status and row, so the lists' query keys do not change on every render.
  const goal = useMemo(
    () => (known ? readGoalFilter(goalId, status, row, album) : undefined),
    [goalId, status, row, album, known]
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
  const { data: formats } = useCollectionFormats(collectionId);
  const { goal, setGoal } = useGoalFilter(collectionId);
  if (!goals || goals.length === 0) return null;
  const rows = goals.find((g) => g.id === goal?.goalId)?.formats ?? [];
  const formatName = (id: string | null) =>
    id === null ? SINGLE_FORMAT_NAME : (formats?.find((f) => f.id === id)?.name ?? "…");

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
          onChange={(e) =>
            setGoal({ ...goal, status: asGoalFilterStatus(e.target.value) })
          }
          style={SELECT}
        >
          {GOAL_FILTER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {GOAL_FILTER_STATUS_LABEL[status]}
            </option>
          ))}
        </select>
      )}
      {goal && rows.length > 1 && (
        <select
          aria-label="Format in the goal"
          value={goal.row ?? ""}
          onChange={(e) =>
            setGoal({
              goalId: goal.goalId,
              status: goal.status,
              ...(e.target.value ? { row: e.target.value } : {}),
              ...(goal.noAlbum ? { noAlbum: true as const } : {}),
            })
          }
          style={SELECT}
        >
          <option value="">Every format</option>
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              {formatRowName(r, formatName)}
            </option>
          ))}
        </select>
      )}
      {goal?.noAlbum && (
        // In force only when the list was opened from the goal page's Albums card (#3263); the
        // other choice is the way out, after which the select is gone.
        <select
          aria-label="Albums of the goal"
          value="none"
          onChange={(e) => {
            if (e.target.value === "any") {
              setGoal({ goalId: goal.goalId, status: goal.status, ...(goal.row ? { row: goal.row } : {}) });
            }
          }}
          style={SELECT}
        >
          <option value="none">In no album of the goal</option>
          <option value="any">In an album or not</option>
        </select>
      )}
      {footer}
    </div>
  );
}
