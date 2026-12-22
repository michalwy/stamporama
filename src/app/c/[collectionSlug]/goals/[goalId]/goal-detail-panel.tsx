"use client";

import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import {
  deleteCollectingGoalAction,
  getGoalScopeCountersAction,
  setCollectingGoalPausedAction,
} from "@/app/actions/collecting-goals";
import type { CollectionAreaData } from "@/lib/areas";
import { buildAreaPath } from "@/lib/area-path";
import { CHECKLIST_KIND_LABELS } from "@/lib/checklist-kind";
import type { CollectingGoalData } from "@/lib/collecting-goals";
import {
  certificateRequirementsLabel,
  checklistKindsLabel,
  goalStandardSummary,
  scopeLineSummary,
} from "@/lib/collecting-goal-summaries";
import { scopeYearsLabel } from "@/lib/collecting-goal-scope-rules";
import { GOAL_PARAM } from "@/lib/collecting-goal-mark-rules";
import { COMPLETENESS_LINE_PARAM } from "@/lib/completeness-screen-rules";
import {
  formatRowName,
  formatRowShortName,
  SINGLE_FORMAT_NAME,
  type FormatId,
} from "@/lib/collecting-goal-format-rules";
import type { ConditionPresetData } from "@/lib/condition-presets";
import { AREA_FILTER_PARAM, YEAR_FILTER_PARAM } from "@/lib/list-area-year-filter";
import {
  DETAIL_BUTTON,
  DetailCard,
  DetailColumn,
  DetailColumns,
  DetailFullRow,
  DetailLayout,
  EmptyNote,
} from "@/app/c/[collectionSlug]/shared/detail-page";
import { PinToSidebarButton } from "@/app/c/[collectionSlug]/shared/pin-to-sidebar-button";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";
import { useCollectingGoals, useConditionPresets } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { GoalFormatProgress, GoalLineProgress, GoalProgressTiles, NoPositionsNote } from "../goal-board-figures";
import { CertificateLadderTable } from "../certificate-ladder-editor";
import { GoalDeleteDialog, GoalFormDialog } from "../goal-form-dialog";
import { presetLabel, useGoalBoard, useGoalLineBoard, useGoalsRefresh } from "../goals-panel";
import { GoalAlbumsCard } from "./goal-albums-card";

// A collecting goal's own page (#3170): a row of the Goals list opens it. **It reads** (AGENTS.md:
// a detail page is not a second editor): *Edit* opens the list's own dialog, *Pause* / *Resume* and
// *Delete* are the list's own actions. Four things are on it — how far the goal has got (the board's
// four figures, each a way to its stamps), what it covers (every scope line, which the list row
// leaves out), the standard it holds copies to (the condition preset's tiers, the checklists, the
// certificate requirements), and the albums made from it (#3263, `goal-albums-card.tsx`).

const TAG: CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

const TH: CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
  padding: "0 0.5rem 0.375rem",
  borderBottom: "1px solid var(--color-border)",
};

const TD: CSSProperties = {
  padding: "0.5rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  verticalAlign: "top",
};

const SUBHEADING: CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
  margin: "0 0 0.375rem",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

interface GoalDetailPanelProps {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
  goalId: string;
}

export function GoalDetailPanel({ collectionId, collectionSlug, baseCurrency, areas, goalId }: GoalDetailPanelProps) {
  const router = useRouter();
  const { data: goals } = useCollectingGoals(collectionId);
  const { data: presets } = useConditionPresets(collectionId);
  const { data: statuses } = useCollectionCertificateStatuses(collectionId);
  const { data: board } = useGoalBoard(collectionId);
  const { data: lineBoard } = useGoalLineBoard(collectionId, goalId);
  const { data: formats } = useCollectionFormats(collectionId);
  const refresh = useGoalsRefresh(collectionId);
  const [dialog, setDialog] = useState<"none" | "edit" | "delete">("none");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const goal = goals?.find((g) => g.id === goalId);
  if (goals === undefined) return null;
  if (!goal) {
    return (
      <EmptyNote>
        This goal is no longer there. <Link href={`/c/${collectionSlug}/goals`}>Back to the goals</Link>
      </EmptyNote>
    );
  }

  const preset = goal.presetId === null ? null : presets?.find((p) => p.id === goal.presetId) ?? null;
  const row = board?.find((r) => r.goalId === goal.id);
  const statusName = (id: string) => statuses?.find((s) => s.id === id)?.name ?? "—";
  // The goal's format rows by name (#3173): the full one ("Horizontal pair or Vertical pair") where
  // there is room, the short one ("Pair") in the band's tag.
  const formatName = (id: FormatId) =>
    id === null ? SINGLE_FORMAT_NAME : ((formats ?? []).find((f) => f.id === id)?.name ?? "…");
  const rowNames = new Map((goal.formats ?? []).map((r) => [r.id, formatRowName(r, formatName)]));

  function togglePause(current: CollectingGoalData) {
    setError(null);
    startTransition(async () => {
      const result = await setCollectingGoalPausedAction(collectionId, current.id, !current.paused);
      if (result.status === "error") setError(result.message);
      refresh();
    });
  }

  function remove(current: CollectingGoalData) {
    setError(null);
    startTransition(async () => {
      const result = await deleteCollectingGoalAction(collectionId, current.id);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      refresh();
      router.push(`/c/${collectionSlug}/goals`);
    });
  }

  return (
    <DetailLayout>
      <DetailFullRow style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          {goal.name}
        </h2>
        <span style={TAG}>{goalStandardSummary(goal, presetLabel(presets, goal.presetId)).join(" · ")}</span>
        {goal.formats !== null && goal.formats.length > 0 && (
          <span style={TAG} data-testid="goal-format-tag">
            {goal.formats.map((r) => formatRowShortName(r, formatName)).join(" · ")}
          </span>
        )}
        {goal.paused && <span style={TAG}>Paused: kept, and silent on every other screen</span>}
        <span style={{ marginLeft: "auto", display: "flex", gap: "0.375rem", alignItems: "center" }}>
          <PinToSidebarButton
            collectionId={collectionId}
            kind="goal"
            id={goal.id}
            href={`/goals/${goal.id}`}
            label={goal.name}
          />
          <button type="button" style={DETAIL_BUTTON} onClick={() => setDialog("edit")}>
            <Icon name="edit" size="sm" /> Edit
          </button>
          <button type="button" style={DETAIL_BUTTON} onClick={() => togglePause(goal)} disabled={isPending}>
            <Icon name={goal.paused ? "resume" : "pause"} size="sm" /> {goal.paused ? "Resume" : "Pause"}
          </button>
          <RowActionsMenu
            ariaLabel="Goal actions"
            actions={[
              { key: "delete", label: "Delete", icon: "delete", danger: true, onSelect: () => setDialog("delete") },
            ]}
          />
        </span>
      </DetailFullRow>
      {error && dialog === "none" && (
        <DetailFullRow>
          <p role="alert" style={{ margin: 0, color: "var(--color-error)", fontSize: "0.8125rem" }}>
            {error}
          </p>
        </DetailFullRow>
      )}

      <DetailFullRow>
        <DetailCard
          title="Progress"
          count={
            row
              ? `${row.positions} ${row.positions === 1 ? "position" : "positions"}${
                  row.rows.length > 0 ? ` · ${row.stamps} ${row.stamps === 1 ? "stamp" : "stamps"}` : ""
                }`
              : undefined
          }
        >
          {!row ? (
            <span style={MUTED}>Counting…</span>
          ) : row.positions === 0 ? (
            <NoPositionsNote />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
              <GoalProgressTiles collectionSlug={collectionSlug} goalId={goal.id} row={row} />
              <GoalFormatProgress collectionSlug={collectionSlug} goalId={goal.id} row={row} rowNames={rowNames} />
              <GoalLineProgress
                lines={(lineBoard ?? []).flatMap((l) => {
                  const line = goal.lines.find((x) => x.id === l.lineId);
                  if (!line) return [];
                  return [
                    {
                      ...l,
                      name: scopeLineSummary(line, (areaId) => buildAreaPath(areas, areaId) ?? "—"),
                      href: `/c/${collectionSlug}/completeness?${new URLSearchParams({
                        [GOAL_PARAM]: goal.id,
                        [COMPLETENESS_LINE_PARAM]: line.id,
                      }).toString()}`,
                    },
                  ];
                })}
              />
            </div>
          )}
        </DetailCard>
      </DetailFullRow>

      <DetailColumns>
        <DetailColumn>
          <ScopeCard
            collectionId={collectionId}
            collectionSlug={collectionSlug}
            goal={goal}
            areas={areas}
            rowNames={rowNames}
          />
        </DetailColumn>
        <DetailColumn>
          <DetailCard title="Standard">
            <div style={{ display: "flex", flexDirection: "column", gap: "1.125rem" }}>
              {goal.formats !== null && (
                <div data-testid="goal-standard-formats">
                  <p style={SUBHEADING}>Formats</p>
                  <span style={{ display: "flex", flexWrap: "wrap", columnGap: "1.25rem", rowGap: "0.25rem", fontSize: "0.875rem" }}>
                    {goal.formats.map((r, i) => (
                      <span key={r.id}>
                        <span style={{ color: "var(--color-text-muted)" }}>{i + 1} · </span>
                        {rowNames.get(r.id)}
                      </span>
                    ))}
                  </span>
                </div>
              )}
              <div>
                <p style={SUBHEADING}>Condition priorities · {presetLabel(presets, goal.presetId)}</p>
                {preset ? (
                  <PresetTiers collectionId={collectionId} preset={preset} />
                ) : (
                  <span style={MUTED}>Every condition counts alike.</span>
                )}
              </div>
              <div>
                <p style={SUBHEADING}>Checklists</p>
                <span style={{ fontSize: "0.875rem" }}>{checklistKindsLabel(goal.checklistKinds)}</span>
              </div>
              <div>
                <p style={SUBHEADING}>
                  Certificate requirements · {certificateRequirementsLabel(goal)}
                </p>
                <CertificateLadderTable ladder={goal.ladder} statusName={statusName} baseCurrency={baseCurrency} />
              </div>
            </div>
          </DetailCard>
        </DetailColumn>
      </DetailColumns>

      {/* Where the goal is mounted (#3263): the albums made from it, under what it covers. */}
      <DetailFullRow>
        <GoalAlbumsCard
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          goalId={goal.id}
          hasScope={goal.lines.some((line) => !line.except)}
        />
      </DetailFullRow>

      {dialog === "edit" && (
        <GoalFormDialog
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          baseCurrency={baseCurrency}
          areas={areas}
          goal={goal}
          otherGoals={goals.filter((g) => g.id !== goal.id)}
          presets={presets ?? []}
          statuses={statuses ?? []}
          onClose={() => setDialog("none")}
          onChanged={refresh}
          onDeleted={() => {
            setDialog("none");
            refresh();
            router.push(`/c/${collectionSlug}/goals`);
          }}
        />
      )}
      {dialog === "delete" && (
        <GoalDeleteDialog
          goalName={goal.name}
          isPending={isPending}
          error={error}
          onClose={() => setDialog("none")}
          onConfirm={() => remove(goal)}
        />
      )}
    </DetailLayout>
  );
}

/** Every scope line, and what the scope leaves out of the goal because no counted checklist names it. */
function ScopeCard({
  collectionId,
  collectionSlug,
  goal,
  areas,
  rowNames,
}: {
  collectionId: string;
  collectionSlug: string;
  goal: CollectingGoalData;
  areas: CollectionAreaData[];
  /** The goal's format rows by name (#3173); empty under *Any format*, which has no Formats column. */
  rowNames: ReadonlyMap<string, string>;
}) {
  const byFormat = goal.formats !== null;
  const scope = { checklistKinds: goal.checklistKinds, lines: goal.lines };
  const counters = useQuery({
    queryKey: ["goal-scope-counters", collectionId, "goal", goal.id, JSON.stringify(scope)],
    queryFn: async () => {
      const result = await getGoalScopeCountersAction(collectionId, scope);
      return result.status === "ok" ? result.counters : null;
    },
    enabled: goal.lines.length > 0,
    staleTime: 30_000,
  });
  // Included lines first, the *except* ones after them, as the goal reads.
  const lines = [...goal.lines.filter((l) => !l.except), ...goal.lines.filter((l) => l.except)];
  const uncounted = counters.data?.uncounted ?? 0;
  // The Stamps list of the goal's first area, as the dialog's per-line link does — a goal's whole
  // scope has no single list filter.
  const first = lines.find((l) => !l.except);
  const uncountedHref = first
    ? `/c/${collectionSlug}/stamps?${new URLSearchParams({
        [AREA_FILTER_PARAM]: first.areaId,
        [YEAR_FILTER_PARAM]: "all",
      }).toString()}`
    : null;

  return (
    <DetailCard title="Scope" count={`${goal.lines.length} ${goal.lines.length === 1 ? "line" : "lines"}`}>
      {lines.length === 0 ? (
        <EmptyNote>No scope yet: edit the goal to say what it covers.</EmptyNote>
      ) : (
        <>
          <table data-testid="goal-scope" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={TH}>Area</th>
                <th style={TH}>Years</th>
                <th style={TH}>Checklists</th>
                {byFormat && <th style={TH}>Formats</th>}
                <th style={TH} aria-label="Except" />
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td style={TD}>{buildAreaPath(areas, line.areaId) ?? "—"}</td>
                  <td style={{ ...TD, whiteSpace: "nowrap", color: line.yearFrom === null && line.yearTo === null ? "var(--color-text-muted)" : undefined }}>
                    {capitalised(scopeYearsLabel(line.yearFrom, line.yearTo))}
                  </td>
                  <td style={{ ...TD, color: "var(--color-text-muted)" }}>
                    {line.except
                      ? "—"
                      : line.checklistKinds
                        ? line.checklistKinds.map((k) => CHECKLIST_KIND_LABELS[k]).join(", ")
                        : "as the goal"}
                  </td>
                  {byFormat && (
                    <td style={{ ...TD, color: line.except || !line.formatRowIds ? "var(--color-text-muted)" : undefined }}>
                      {line.except
                        ? "—"
                        : !line.formatRowIds
                          ? "as the goal"
                          : line.formatRowIds.map((id) => rowNames.get(id) ?? "…").join(", ")}
                    </td>
                  )}
                  <td style={{ ...TD, textAlign: "right" }}>
                    {line.except && (
                      <span
                        style={{
                          fontSize: "0.75rem",
                          padding: "0.0625rem 0.4rem",
                          borderRadius: "0.3rem",
                          border: "1px solid var(--color-error-border)",
                          color: "var(--color-error)",
                        }}
                      >
                        Except
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {uncounted > 0 && (
            <p style={{ ...MUTED, margin: "0.75rem 0 0" }}>
              {uncounted} {uncounted === 1 ? "stamp in scope is" : "stamps in scope are"} named on no counted
              checklist and so {uncounted === 1 ? "is" : "are"} not a position.
              {uncountedHref && (
                <>
                  {" "}
                  <Link href={uncountedHref} style={{ color: "var(--color-accent)" }}>
                    Open the Stamps list
                  </Link>
                </>
              )}
            </p>
          )}
        </>
      )}
    </DetailCard>
  );
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A preset's tiers, best first, with its *good enough* line where it stands. */
function PresetTiers({ collectionId, preset }: { collectionId: string; preset: ConditionPresetData }) {
  const { data: conditions } = useCollectionConditions(collectionId);
  const conditionName = (id: string) => {
    const c = conditions?.find((x) => x.id === id);
    return c ? c.name : "…";
  };
  const line = preset.goodEnoughTiers;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
      {preset.tiers.map((tier, i) => (
        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
          {i > 0 && line === i && (
            <span
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "var(--color-tag-amber)",
                borderLeft: "2px solid var(--color-tag-amber)",
                paddingLeft: "0.375rem",
              }}
            >
              good enough
            </span>
          )}
          {i > 0 && <span style={{ color: "var(--color-text-placeholder)" }}>›</span>}
          <span
            style={{
              fontSize: "0.8125rem",
              padding: "0.125rem 0.5rem",
              border: "1px solid var(--color-border-strong)",
              borderRadius: "0.375rem",
              background: "var(--color-bg-subtle)",
            }}
          >
            {tier.map(conditionName).join(" = ")}
          </span>
        </span>
      ))}
    </div>
  );
}
