"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DialogPrimaryButton } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import {
  deleteCollectingGoalAction,
  reorderCollectingGoalsAction,
  setCollectingGoalPausedAction,
} from "@/app/actions/collecting-goals";
import type { CollectionAreaData } from "@/lib/areas";
import type { CollectingGoalData } from "@/lib/collecting-goals";
import type { GoalBoardRow, GoalLineBoardRow } from "@/lib/collecting-goal-reads";
import { goalStandardSummary } from "@/lib/collecting-goal-summaries";
import { formatRowShortName, SINGLE_FORMAT_NAME, type FormatId } from "@/lib/collecting-goal-format-rules";
import { exactCopiesListHref } from "@/app/c/[collectionSlug]/inventory/copies-list-filters";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { ROW_OPEN_STYLE, RowTitleLink, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import {
  DragGrip,
  InsertionLine,
  dragStyle,
  showLineAt,
  useReorderList,
  type DragList,
} from "@/app/c/[collectionSlug]/shared/reorder-list";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";
import {
  collectingGoalsKey,
  conditionPresetsKey,
  useCollectingGoals,
  useConditionPresets,
} from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { GoalBoardFigures } from "./goal-board-figures";
import { GoalDeleteDialog, GoalFormDialog } from "./goal-form-dialog";

// The Goals screen (#3125, reshaped in #3170): the collecting goals as the app's standard list — one
// full-width row per goal, the standard it is held to in a few names, its four board figures at the
// row's end. A click on the row opens the goal's own page; the goal is edited in a dialog, from the
// row's `⋮` or the page's *Edit* (the owner, 2026-12-13). The order is the collector's, dragged.

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/** The small tag beside a goal's name naming its format rows (#3173). */
const FORMAT_TAG: CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 500,
  padding: "0.0625rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

/** The name a goal's condition preset goes by on its row. */
export function presetLabel(presets: readonly { id: string; name: string }[] | undefined, presetId: string | null) {
  if (presetId === null) return "No condition preference";
  return presets?.find((p) => p.id === presetId)?.name ?? "—";
}

/** The refresh after any write to goals: a preset's row counts the goals that name it, and refuses
 *  its delete by them, so both lists are re-read. */
export function useGoalsRefresh(collectionId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: collectingGoalsKey(collectionId) });
    void queryClient.invalidateQueries({ queryKey: conditionPresetsKey(collectionId) });
  };
}

/** The board's figures (#3128), keyed under the goals so every save, pause and delete re-counts them. */
export function useGoalBoard(collectionId: string) {
  return useQuery<GoalBoardRow[]>({
    queryKey: [...collectingGoalsKey(collectionId), "board"],
    queryFn: async () => {
      const { getGoalBoardAction } = await import("@/app/actions/collecting-goals");
      return getGoalBoardAction(collectionId);
    },
  });
}

/** One goal's figures per scope line (#3259), for its page — under the goals' key, so every write
 *  re-counts it. */
export function useGoalLineBoard(collectionId: string, goalId: string) {
  return useQuery<GoalLineBoardRow[] | null>({
    queryKey: [...collectingGoalsKey(collectionId), "board", "lines", goalId],
    queryFn: async () => {
      const { getGoalLineBoardAction } = await import("@/app/actions/collecting-goals");
      return getGoalLineBoardAction(collectionId, goalId);
    },
  });
}

interface GoalsPanelProps {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
}

type Dialog =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "edit"; goalId: string }
  | { kind: "delete"; goal: CollectingGoalData };

export function GoalsPanel({ collectionId, collectionSlug, baseCurrency, areas }: GoalsPanelProps) {
  const { data: goals, isError, refetch } = useCollectingGoals(collectionId);
  const { data: presets } = useConditionPresets(collectionId);
  const { data: statuses } = useCollectionCertificateStatuses(collectionId);
  const { data: formats } = useCollectionFormats(collectionId);
  const formatName = (id: FormatId) =>
    id === null ? SINGLE_FORMAT_NAME : ((formats ?? []).find((f) => f.id === id)?.name ?? "…");
  const { data: board } = useGoalBoard(collectionId);
  const refresh = useGoalsRefresh(collectionId);
  const [dialog, setDialog] = useState<Dialog>({ kind: "none" });
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Copies in the collection that belong to no goal (#3127): they point at a goal that is missing,
  // or at a copy that belongs in stock. Keyed under the goals, so every write re-counts it.
  const { data: outsideGoals } = useQuery<number | null>({
    queryKey: [...collectingGoalsKey(collectionId), "outside"],
    queryFn: async () => {
      const { countCollectionCopiesOutsideGoalsAction } = await import("@/app/actions/collecting-goals");
      return countCollectionCopiesOutsideGoalsAction(collectionId);
    },
  });

  // The order shown while a drag's write is on its way: the dragged order, until the list re-reads.
  const [moved, setMoved] = useState<{ from: CollectingGoalData[]; ids: string[] } | null>(null);
  const list: CollectingGoalData[] =
    goals === undefined
      ? []
      : moved && moved.from === goals
        ? moved.ids.map((id) => goals.find((g) => g.id === id)!).filter(Boolean)
        : goals;

  function move(from: number, to: number) {
    if (!goals) return;
    const ids = list.map((g) => g.id);
    const [taken] = ids.splice(from, 1);
    ids.splice(to, 0, taken);
    setMoved({ from: goals, ids });
    setError(null);
    startTransition(async () => {
      const result = await reorderCollectingGoalsAction(collectionId, ids);
      if (result.status === "error") setError(result.message);
      refresh();
    });
  }
  const drag = useReorderList(list.length > 1 && !isPending, move, { handleOnly: true });

  function togglePause(goal: CollectingGoalData) {
    setError(null);
    startTransition(async () => {
      const result = await setCollectingGoalPausedAction(collectionId, goal.id, !goal.paused);
      if (result.status === "error") setError(result.message);
      refresh();
    });
  }

  function remove(goal: CollectingGoalData) {
    setError(null);
    startTransition(async () => {
      const result = await deleteCollectingGoalAction(collectionId, goal.id);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setDialog({ kind: "none" });
      refresh();
    });
  }

  const edited = dialog.kind === "edit" ? goals?.find((g) => g.id === dialog.goalId) ?? null : null;

  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "1rem",
          marginBottom: "1rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          Collecting goals
        </h2>
        <DialogPrimaryButton type="button" onClick={() => setDialog({ kind: "add" })}>
          <Icon name="add" size="sm" />
          &nbsp;Add goal
        </DialogPrimaryButton>
      </div>
      {outsideGoals !== null && outsideGoals !== undefined && outsideGoals > 0 && (
        <p
          data-testid="copies-outside-goals"
          style={{ margin: "0 0 1rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}
        >
          <strong style={{ color: "var(--color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
            {outsideGoals}
          </strong>{" "}
          {outsideGoals === 1 ? "copy" : "copies"} in the collection {outsideGoals === 1 ? "belongs" : "belong"} to
          no goal — a goal may be missing, or {outsideGoals === 1 ? "it belongs" : "they belong"} in stock.{" "}
          <Link
            href={exactCopiesListHref(`/c/${collectionSlug}`, { inCollection: "true" })}
            style={{ color: "var(--color-accent)" }}
          >
            Open the copies in the collection
          </Link>
        </p>
      )}
      {error && dialog.kind === "none" && (
        <p role="alert" style={{ color: "var(--color-error)", fontSize: "0.8125rem", margin: "0 0 1rem" }}>
          {error}
        </p>
      )}

      {isError && goals === undefined ? (
        <LoadFailed onRetry={() => void refetch()}>The goals could not be loaded.</LoadFailed>
      ) : goals !== undefined && list.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)", fontSize: "0.9375rem", maxWidth: "42rem" }}>
          No goals yet. A goal says what you collect — say, Poland 1918–1939 — in which conditions, and
          from what value a copy needs a certificate.
        </p>
      ) : (
        <div
          {...(drag?.containerProps ?? {})}
          aria-label="Collecting goals"
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            overflow: "clip",
            background: "var(--color-bg-elevated)",
          }}
        >
          {list.map((goal, i) => (
            <div key={goal.id}>
              {showLineAt(drag, i) && <InsertionLine />}
              <GoalRow
                goal={goal}
                index={i}
                isLast={i === list.length - 1}
                drag={drag}
                collectionSlug={collectionSlug}
                standard={goalStandardSummary(goal, presetLabel(presets, goal.presetId))}
                formatTag={
                  goal.formats === null || goal.formats.length === 0
                    ? null
                    : goal.formats.map((r) => formatRowShortName(r, formatName)).join(" · ")
                }
                board={board?.find((row) => row.goalId === goal.id)}
                onEdit={() => {
                  setError(null);
                  setDialog({ kind: "edit", goalId: goal.id });
                }}
                onTogglePause={() => togglePause(goal)}
                onDelete={() => {
                  setError(null);
                  setDialog({ kind: "delete", goal });
                }}
              />
            </div>
          ))}
          {showLineAt(drag, list.length) && <InsertionLine />}
        </div>
      )}

      {(dialog.kind === "add" || (dialog.kind === "edit" && edited)) && (
        <GoalFormDialog
          key={dialog.kind === "edit" ? dialog.goalId : "new"}
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          baseCurrency={baseCurrency}
          areas={areas}
          goal={edited}
          otherGoals={(goals ?? []).filter((g) => g.id !== edited?.id)}
          presets={presets ?? []}
          statuses={statuses ?? []}
          onClose={() => setDialog({ kind: "none" })}
          onChanged={refresh}
          onDeleted={() => {
            setDialog({ kind: "none" });
            refresh();
          }}
        />
      )}
      {dialog.kind === "delete" && (
        <GoalDeleteDialog
          goalName={dialog.goal.name}
          isPending={isPending}
          error={error}
          onClose={() => setDialog({ kind: "none" })}
          onConfirm={() => remove(dialog.goal)}
        />
      )}
    </>
  );
}

/** One goal: grip, name and the standard it is held to, the board figures, the `⋮`. The row opens
 *  the goal's page. */
function GoalRow({
  goal,
  index,
  isLast,
  drag,
  collectionSlug,
  standard,
  formatTag,
  board,
  onEdit,
  onTogglePause,
  onDelete,
}: {
  goal: CollectingGoalData;
  index: number;
  isLast: boolean;
  drag: DragList | null;
  collectionSlug: string;
  standard: string[];
  /** The short names of a goal's format rows — *Single · Pair* (#3173); null under *Any format*. */
  formatTag: string | null;
  board: GoalBoardRow | undefined;
  onEdit: () => void;
  onTogglePause: () => void;
  onDelete: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const href = `/c/${collectionSlug}/goals/${goal.id}`;
  const rowOpen = useRowOpen(href);
  return (
    <div
      {...(drag?.itemProps(index) ?? {})}
      {...rowOpen}
      data-testid="goal-row"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        ...ROW_OPEN_STYLE,
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr) auto auto",
        alignItems: "center",
        gap: "1rem",
        padding: "0.75rem 1.25rem 0.75rem 0.75rem",
        borderBottom: isLast ? undefined : "1px solid var(--color-border)",
        background: hovered ? "var(--color-bg-row-hover)" : "var(--color-bg-elevated)",
        transition: "background 0.1s ease",
        ...dragStyle(drag, index),
      }}
    >
      <span style={{ width: "1.25rem", display: "inline-flex", justifyContent: "center" }}>
        {drag && (
          <span {...drag.handleProps(index)} onClick={(e) => e.stopPropagation()}>
            <DragGrip label="Drag to change the order goals are listed in" />
          </span>
        )}
      </span>
      <span style={{ minWidth: 0, opacity: goal.paused ? 0.6 : 1 }}>
        <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <RowTitleLink
            href={href}
            style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-primary)" }}
          >
            {goal.name}
          </RowTitleLink>
          {formatTag && (
            <span data-testid="goal-format-tag" style={FORMAT_TAG}>
              {formatTag}
            </span>
          )}
          {goal.paused && (
            <span
              style={{
                fontSize: "0.6875rem",
                fontWeight: 500,
                padding: "0.0625rem 0.5rem",
                borderRadius: "0.375rem",
                border: "1px solid var(--color-border-strong)",
                color: "var(--color-text-secondary)",
                background: "var(--color-bg-page)",
              }}
            >
              Paused
            </span>
          )}
        </span>
        <span style={{ ...MUTED, display: "block", marginTop: "0.125rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {standard.join(" · ")}
        </span>
      </span>
      <GoalBoardFigures collectionSlug={collectionSlug} goalId={goal.id} row={board} />
      <RowActionsMenu
        ariaLabel="Goal actions"
        actions={[
          { key: "edit", label: "Edit", icon: "edit", onSelect: onEdit },
          {
            key: "pause",
            label: goal.paused ? "Resume" : "Pause",
            icon: goal.paused ? "resume" : "pause",
            hint: goal.paused ? undefined : "Kept, and silent on every other screen",
            onSelect: onTogglePause,
          },
          { key: "delete", label: "Delete", icon: "delete", danger: true, separatorBefore: true, onSelect: onDelete },
        ]}
      />
    </div>
  );
}
