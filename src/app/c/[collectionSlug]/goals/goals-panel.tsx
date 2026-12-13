"use client";

import { useEffect, useId, useMemo, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { DialogPrimaryButton, DialogSecondaryButton, LabelWithError } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import {
  createCollectingGoalAction,
  deleteCollectingGoalAction,
  getGoalScopeCountersAction,
  reorderCollectingGoalsAction,
  setCollectingGoalPausedAction,
  updateCollectingGoalAction,
} from "@/app/actions/collecting-goals";
import type { CollectionAreaData } from "@/lib/areas";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import { CHECKLIST_KINDS, CHECKLIST_KIND_LABELS, type ChecklistKind } from "@/lib/checklist-kind";
import type { CollectingGoalData } from "@/lib/collecting-goals";
import {
  draftFingerprint,
  draftInput,
  draftScope,
  goalDraft,
  ladderDraft,
  type GoalDraft,
  type GoalDraftLine,
  type GoalDraftStep,
  type KeylessGoalDraft,
} from "@/lib/collecting-goal-draft";
import type { GoalScopeCounters } from "@/lib/collecting-goal-reads";
import {
  checklistKindsLabel,
  goalScopeSummary,
  ladderSummary,
} from "@/lib/collecting-goal-summaries";
import type { ConditionPresetData } from "@/lib/condition-presets";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { AREA_FILTER_PARAM, YEAR_FILTER_PARAM } from "@/lib/list-area-year-filter";
import { buildAreaPath } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { AreaTreeSelect, buildAreaTree } from "@/app/area-tree-select";
import { exactCopiesListHref } from "@/app/c/[collectionSlug]/inventory/copies-list-filters";
import type { GoalBoardRow } from "@/lib/collecting-goal-reads";
import type { PositionStatus } from "@/lib/collecting-goal-judging-rules";
import { goalListHref } from "@/lib/collecting-goal-mark-rules";
import { GOAL_STATUS_TONE } from "./goal-mark";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import {
  collectingGoalsKey,
  conditionPresetsKey,
  useCollectingGoals,
  useConditionPresets,
} from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { LeaveGuardProvider } from "@/app/c/[collectionSlug]/settings/leave-guard";
import {
  DetailForm,
  DetailPlaceholder,
  DetailSections,
  FieldNote,
  Fields,
  INPUT_STYLE,
  ListDetail,
  ListPane,
  ListRow,
  ListRows,
  RowTag,
  countLabel,
  useListSelection,
  useReorderable,
} from "@/app/c/[collectionSlug]/settings/list-detail";

// The Goals screen (#3125; ADR-0087): the collecting goals as a list beside the selected goal's
// editor — the Settings pages' own list-beside-detail, on a screen of the Collection section,
// because a goal is worked on (paused, widened, re-scoped) rather than configured once.
//
// A goal is saved whole — its lines and its ladder are rows with open ends that a form field cannot
// carry — so the editor holds a draft in state and hands it to the pane's form as one hidden field:
// everything the pane saves is a named form control, which is how *unsaved* is measured (#1471).

/** A stable empty list while the query is loading: `useReorderable` re-syncs on a new reference. */
const NO_GOALS: CollectingGoalData[] = [];

/** The form field the draft travels in. */
const DRAFT_FIELD = "goal";

const SECTION_HEADING: CSSProperties = {
  margin: "0 0 0.5rem",
  fontSize: "0.9375rem",
  fontWeight: 600,
  color: "var(--color-text-primary)",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

const ROW_BOX: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  padding: "0.625rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.5rem",
};

const LINK_BUTTON: CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  color: "var(--color-accent)",
  cursor: "pointer",
  fontSize: "0.8125rem",
};

const CHECK_LABEL: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  cursor: "pointer",
};

let rowSeq = 0;
/** A key for a row added in the editor — never stored. */
function newKey(prefix: string): string {
  rowSeq += 1;
  return `${prefix}-new-${rowSeq}`;
}

/** A value that follows `value` once it has stood still for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

interface GoalsPanelProps {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
}

export function GoalsPanel(props: GoalsPanelProps) {
  // The pane edits in place, so leaving a half-typed goal asks first — the Settings pages' guard.
  return (
    <LeaveGuardProvider>
      <Goals {...props} />
    </LeaveGuardProvider>
  );
}

function Goals({ collectionId, collectionSlug, baseCurrency, areas }: GoalsPanelProps) {
  const queryClient = useQueryClient();
  const { data: goals } = useCollectingGoals(collectionId);
  const { data: presets } = useConditionPresets(collectionId);
  const { data: statuses } = useCollectionCertificateStatuses(collectionId);
  const [isPausing, startPause] = useTransition();
  const [pauseError, setPauseError] = useState<string | null>(null);
  // Keyed under the goals, so every save, pause and delete re-counts it.
  const { data: outsideGoals } = useQuery<number | null>({
    queryKey: [...collectingGoalsKey(collectionId), "outside"],
    queryFn: async () => {
      const { countCollectionCopiesOutsideGoalsAction } = await import("@/app/actions/collecting-goals");
      return countCollectionCopiesOutsideGoalsAction(collectionId);
    },
  });

  // The board (#3128): each goal's four figures. Keyed under the goals too.
  const { data: board } = useQuery<GoalBoardRow[]>({
    queryKey: [...collectingGoalsKey(collectionId), "board"],
    queryFn: async () => {
      const { getGoalBoardAction } = await import("@/app/actions/collecting-goals");
      return getGoalBoardAction(collectionId);
    },
  });
  const boardOf = (goalId: string) => board?.find((row) => row.goalId === goalId);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: collectingGoalsKey(collectionId) });
    // A preset's row counts the goals that name it, and refuses its delete by them.
    void queryClient.invalidateQueries({ queryKey: conditionPresetsKey(collectionId) });
  }

  const list = useReorderable(
    goals ?? NO_GOALS,
    (ids) => reorderCollectingGoalsAction(collectionId, ids),
    refresh
  );
  const sel = useListSelection(list.items);
  const current = sel.adding ? null : sel.current;

  const areaName = (areaId: string) => buildAreaPath(areas, areaId) ?? "—";
  const statusName = (statusId: string) =>
    (statuses ?? []).find((s) => s.id === statusId)?.name ?? "—";
  const amount = (value: number) => `${generatedAmount(roundAmount(value))} ${baseCurrency}`;
  const presetName = (presetId: string | null) =>
    presetId === null
      ? "No condition preference"
      : ((presets ?? []).find((p) => p.id === presetId)?.name ?? "—");

  function togglePause(goal: CollectingGoalData) {
    setPauseError(null);
    startPause(async () => {
      const result = await setCollectingGoalPausedAction(goal.id, !goal.paused);
      if (result.status === "error") setPauseError(result.message);
      refresh();
    });
  }

  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "1rem",
          marginBottom: "1.5rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          Collecting goals
        </h2>
        <DialogPrimaryButton type="button" onClick={() => sel.startAdding()}>
          <Icon name="add" size="sm" />
          &nbsp;Add goal
        </DialogPrimaryButton>
      </div>
      {/* Copies in the collection that belong to no goal (#3127): they point at a goal that is
          missing, or at a copy that belongs in stock. A count and a way to the copies — nothing
          is changed by it. */}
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
      <ListDetail
        wide
        list={
          <ListPane
            caption={countLabel(list.items.length, "goal", "goals")}
            hint="What you collect and to what standard: a range of the catalogue, the condition priorities its copies are ranked by, and the certificates asked for by value. A paused goal is kept and says nothing. Drag a row to change the order goals are listed in."
            error={list.error ?? pauseError}
            empty={goals !== undefined && list.items.length === 0 && "No goals yet."}
          >
            <ListRows label="Collecting goals">
              {list.items.map((goal) => (
                <ListRow
                  key={goal.id}
                  selected={current?.id === goal.id}
                  onSelect={() => sel.select(goal.id)}
                  drag={list.drag(goal.id)}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontWeight: 500 }}>{goal.name}</span>
                    <span style={{ ...MUTED, display: "block", marginTop: "0.125rem" }}>
                      {presetName(goal.presetId)} · {checklistKindsLabel(goal.checklistKinds)}
                    </span>
                    <span style={{ ...MUTED, display: "block" }}>{goalScopeSummary(goal, areaName)}</span>
                    <span style={{ ...MUTED, display: "block" }}>
                      {ladderSummary(goal.ladder, statusName, amount)}
                    </span>
                    <GoalBoardFigures
                      collectionSlug={collectionSlug}
                      goalId={goal.id}
                      row={boardOf(goal.id)}
                    />
                  </span>
                  {goal.paused && <RowTag>Paused</RowTag>}
                </ListRow>
              ))}
            </ListRows>
          </ListPane>
        }
        detail={
          sel.adding || current ? (
            <DetailForm
              key={current ? current.id : "new"}
              title={current ? current.name : "New goal"}
              context={current?.paused ? "Paused: kept, and silent on every other screen" : undefined}
              isNew={!current}
              headerAction={
                current ? (
                  <DialogSecondaryButton
                    type="button"
                    onClick={() => togglePause(current)}
                    disabled={isPausing}
                  >
                    <Icon name={current.paused ? "resume" : "pause"} size="sm" />
                    &nbsp;{current.paused ? "Resume" : "Pause"}
                  </DialogSecondaryButton>
                ) : undefined
              }
              onSave={async (fd) => {
                const draft = JSON.parse(String(fd.get(DRAFT_FIELD) ?? "null")) as KeylessGoalDraft | null;
                const read = draftInput(String(fd.get("name") ?? ""), draft ?? goalDraft(null));
                if (!read.ok) return { status: "error", message: read.message };
                return current
                  ? updateCollectingGoalAction(current.id, read.value)
                  : createCollectingGoalAction(collectionId, read.value);
              }}
              onSaved={() => {
                if (!current) sel.expectCreated();
                refresh();
              }}
              onCancelNew={sel.cancelAdding}
              remove={
                current
                  ? {
                      title: "Delete goal",
                      message: (
                        <>
                          Delete the goal <strong>{current.name}</strong> with its scope lines and
                          certificate requirements? No stamp or copy changes. To keep the goal and
                          only silence it, pause it instead. This cannot be undone.
                        </>
                      ),
                      run: () => deleteCollectingGoalAction(current.id),
                      onDone: () => {
                        sel.cleared();
                        refresh();
                      },
                    }
                  : undefined
              }
            >
              <GoalFields
                collectionId={collectionId}
                collectionSlug={collectionSlug}
                baseCurrency={baseCurrency}
                goal={current}
                otherGoals={list.items.filter((g) => g.id !== current?.id)}
                areas={areas}
                presets={presets ?? []}
                statuses={statuses ?? []}
              />
            </DetailForm>
          ) : goals === undefined ? null : (
            <DetailPlaceholder>
              No goals yet. A goal says what you collect — say, Poland 1918–1939 — in which
              conditions, and from what value a copy needs a certificate.
            </DetailPlaceholder>
          )
        }
      />
    </>
  );
}

// ── The board ────────────────────────────────────────────────────────────────

/** The board's figures in the order a goal is read: what is done, what is held and could be better,
 *  what is held without its certificate, what is not held. */
const BOARD_ORDER: readonly PositionStatus[] = ["fine", "below_line", "without_certificate", "missing"];

const BOARD_LABEL: Record<PositionStatus, string> = {
  fine: "fine",
  below_line: "below the line",
  without_certificate: "without the required certificate",
  missing: "missing",
};

/**
 * **A goal's four figures** (#3128) — how many of its positions read *fine*, *below the line*,
 * *without the required certificate* and *missing* — each a link to the Stamps list narrowed to
 * that goal and status, which is counted by the same reading and so lists exactly that many stamps.
 *
 * Nothing while the figures load, and a plain sentence for a goal with no position at all: a goal
 * whose scope no counted checklist reaches has nothing to measure, which is worth saying.
 */
function GoalBoardFigures({
  collectionSlug,
  goalId,
  row,
}: {
  collectionSlug: string;
  goalId: string;
  row: GoalBoardRow | undefined;
}) {
  if (!row) return null;
  if (row.positions === 0) {
    return (
      <span style={{ ...MUTED, display: "block", marginTop: "0.25rem" }}>
        No positions yet: no counted checklist names a stamp in this scope.
      </span>
    );
  }
  return (
    <span
      data-testid="goal-board"
      style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.375rem" }}
    >
      {BOARD_ORDER.map((status) => {
        const tone = GOAL_STATUS_TONE[status];
        return (
          <Link
            key={status}
            href={goalListHref(`/c/${collectionSlug}/stamps`, { goalId, status })}
            data-goal-status={status}
            aria-label={`${row.counts[status]} ${BOARD_LABEL[status]} — open these stamps`}
            // The row around this selects the goal on a click of its own.
            onClick={(e) => e.stopPropagation()}
            style={{
              display: "inline-flex",
              alignItems: "baseline",
              gap: "0.25rem",
              padding: "0.05rem 0.4rem",
              borderRadius: "0.3rem",
              border: `1px ${status === "missing" ? "dashed" : "solid"} ${tone.border}`,
              background: tone.background,
              color: tone.color,
              fontSize: "0.75rem",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            <strong style={{ fontVariantNumeric: "tabular-nums" }}>{row.counts[status]}</strong>
            {BOARD_LABEL[status]}
          </Link>
        );
      })}
      <Link
        href={goalListHref(`/c/${collectionSlug}/stamps`, { goalId, status: "any" })}
        onClick={(e) => e.stopPropagation()}
        style={{ ...MUTED, alignSelf: "center", textDecoration: "none" }}
      >
        of {row.positions} {row.positions === 1 ? "position" : "positions"}
      </Link>
    </span>
  );
}

// ── The editor ───────────────────────────────────────────────────────────────

function GoalFields({
  collectionId,
  collectionSlug,
  baseCurrency,
  goal,
  otherGoals,
  areas,
  presets,
  statuses,
}: {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  goal: CollectingGoalData | null;
  otherGoals: CollectingGoalData[];
  areas: CollectionAreaData[];
  presets: ConditionPresetData[];
  statuses: CertificateStatusData[];
}) {
  const [draft, setDraft] = useState<GoalDraft>(() => {
    const initial = goalDraft(goal);
    // A new goal opens on one empty line: the scope is the first thing it needs.
    return goal ? initial : { ...initial, lines: [blankLine()] };
  });
  const ids = useId();

  const areaTree = useMemo(() => buildAreaTree(areas), [areas]);

  function setLine(key: string, change: Partial<GoalDraftLine>) {
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  }
  function setStep(key: string, change: Partial<GoalDraftStep>) {
    setDraft((d) => ({ ...d, ladder: d.ladder.map((s) => (s.key === key ? { ...s, ...change } : s)) }));
  }
  function toggleKind(kinds: ChecklistKind[], kind: ChecklistKind, on: boolean): ChecklistKind[] {
    return CHECKLIST_KINDS.filter((k) => (k === kind ? on : kinds.includes(k)));
  }

  // The counters are asked about the scope as it stands in the editor, once typing pauses.
  const scope = draftScope(draft, { skipUnfinished: true });
  const scopeKey = useDebounced(scope.ok ? JSON.stringify(scope.value) : null, 400);
  const counters = useQuery({
    queryKey: ["goal-scope-counters", collectionId, scopeKey],
    queryFn: async () => {
      const result = await getGoalScopeCountersAction(
        collectionId,
        JSON.parse(scopeKey ?? "null") as NonNullable<Parameters<typeof getGoalScopeCountersAction>[1]>
      );
      return result.status === "ok" ? result.counters : null;
    },
    enabled: scopeKey !== null,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  /** Each finished line's counters, by the line's key — the unfinished ones were not asked about. */
  const lineCounters = useMemo(() => {
    const map = new Map<string, GoalScopeCounters["lines"][number]>();
    const finished = draft.lines.filter((l) => l.areaId);
    if (!counters.data || counters.data.lines.length !== finished.length) return map;
    finished.forEach((line, i) => map.set(line.key, counters.data!.lines[i]));
    return map;
  }, [counters.data, draft.lines]);

  const copyable = otherGoals.filter((g) => g.ladder.length > 0);

  return (
    <>
      <input type="hidden" name={DRAFT_FIELD} value={draftFingerprint(draft)} />
      <DetailSections>
        <section>
          <Fields>
            <div>
              <LabelWithError htmlFor={`${ids}-name`}>Name</LabelWithError>
              <TextInput
                id={`${ids}-name`}
                name="name"
                defaultValue={goal?.name ?? ""}
                placeholder="e.g. Poland 1918–1939"
                required
                autoFocus={!goal}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <LabelWithError htmlFor={`${ids}-preset`}>Condition priorities</LabelWithError>
              <select
                id={`${ids}-preset`}
                value={draft.presetId ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, presetId: e.target.value || null }))}
                style={INPUT_STYLE}
              >
                <option value="">Collected, no condition preference</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <FieldNote>
                Which conditions count and in what order of preference. Sets of priorities are
                defined in{" "}
                <Link href={`/c/${collectionSlug}/settings?tab=condition-priorities`} style={{ color: "var(--color-accent)" }}>
                  Settings → Condition priorities
                </Link>
                .
              </FieldNote>
            </div>
            <div>
              <LabelWithError>Checklists</LabelWithError>
              <div style={{ display: "flex", gap: "1.25rem" }}>
                {CHECKLIST_KINDS.map((kind) => (
                  <label key={kind} style={CHECK_LABEL}>
                    <input
                      type="checkbox"
                      checked={draft.kinds.includes(kind)}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, kinds: toggleKind(d.kinds, kind, e.target.checked) }))
                      }
                    />
                    {CHECKLIST_KIND_LABELS[kind]}
                  </label>
                ))}
              </div>
              <FieldNote>
                The goal&apos;s positions are the stamps these checklists name. At least one; a
                scope line may state its own. This is the goal&apos;s own setting: it does not
                follow the Show specialised checklists switch.
              </FieldNote>
            </div>
          </Fields>

          <h3 style={{ ...SECTION_HEADING, marginTop: "1.5rem" }}>Certificate requirements</h3>
          <p style={{ ...MUTED, margin: "0 0 0.5rem", lineHeight: 1.5 }}>
            From a catalogue value up, a copy needs one of the certificate statuses ticked. A status
            asked for from a higher value also satisfies the lower rows. Values are in {baseCurrency}.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {draft.ladder.map((step) => (
              <div key={step.key} style={ROW_BOX}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.875rem" }}>From</span>
                  <NumericInput
                    kind="amount"
                    aria-label="From value"
                    value={step.minValue}
                    onChange={(e) => setStep(step.key, { minValue: e.currentTarget.value })}
                    placeholder="0.00"
                    style={{ ...INPUT_STYLE, width: "8rem" }}
                  />
                  <span style={{ fontSize: "0.875rem" }}>{baseCurrency}</span>
                  <span style={{ flex: 1 }} />
                  <button
                    type="button"
                    aria-label="Remove this requirement"
                    onClick={() => setDraft((d) => ({ ...d, ladder: d.ladder.filter((s) => s.key !== step.key) }))}
                    style={{ ...LINK_BUTTON, color: "var(--color-text-muted)", display: "inline-flex" }}
                  >
                    <Icon name="delete" size="sm" />
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem 1rem" }}>
                  {statuses.length === 0 && (
                    <span style={MUTED}>The collection has no certificate statuses yet.</span>
                  )}
                  {statuses.map((status) => (
                    <label key={status.id} style={CHECK_LABEL}>
                      <input
                        type="checkbox"
                        checked={step.certificateStatusIds.includes(status.id)}
                        onChange={(e) =>
                          setStep(step.key, {
                            certificateStatusIds: e.target.checked
                              ? [...step.certificateStatusIds, status.id]
                              : step.certificateStatusIds.filter((id) => id !== status.id),
                          })
                        }
                      />
                      {status.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            {draft.ladder.length === 0 && <span style={MUTED}>No certificate is asked for.</span>}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem 1.25rem" }}>
              <button
                type="button"
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    ladder: [...d.ladder, { key: newKey("step"), minValue: "", certificateStatusIds: [] }],
                  }))
                }
                style={LINK_BUTTON}
              >
                + Add requirement
              </button>
              {copyable.length > 0 && (
                <select
                  aria-label="Copy requirements from another goal"
                  value=""
                  onChange={(e) => {
                    const from = copyable.find((g) => g.id === e.target.value);
                    if (from) setDraft((d) => ({ ...d, ladder: ladderDraft(from.ladder, newKey("copied")) }));
                  }}
                  style={{ ...INPUT_STYLE, width: "auto", maxWidth: "100%" }}
                >
                  <option value="">Copy requirements from another goal…</option>
                  {copyable.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </section>

        <section>
          <h3 style={SECTION_HEADING}>Scope</h3>
          <p style={{ ...MUTED, margin: "0 0 0.5rem", lineHeight: 1.5 }}>
            A stamp belongs to the goal when it is inside at least one line and inside no except
            line. A line covers its area with every area under it; years are optional — a year
            (1928), a decade (1920s) or a span (1918-1939, 1944-, -1918).
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {draft.lines.map((line) => {
              const own = lineCounters.get(line.key);
              return (
                <div key={line.key} style={ROW_BOX}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    {/* The area tree-select (#3167). No `onlyAssignableSelectable`: a line covers its
                        area and everything under it, so a grouping-only area is a fine choice. */}
                    <div style={{ flex: "1 1 12rem", minWidth: 0 }}>
                      <AreaTreeSelect
                        areas={areas}
                        areaTree={areaTree}
                        name={`goal-line-${line.key}-area`}
                        selectedId={line.areaId}
                        onSelectedIdChange={(areaId) => setLine(line.key, { areaId })}
                        noneOptionLabel={areas.length === 0 ? "— No areas yet —" : "Choose an area…"}
                      />
                    </div>
                    <TextInput
                      aria-label="Years"
                      value={line.years}
                      onChange={(e) => setLine(line.key, { years: e.currentTarget.value })}
                      placeholder="All years"
                      style={{ ...INPUT_STYLE, width: "8.5rem" }}
                    />
                    <label style={CHECK_LABEL}>
                      <input
                        type="checkbox"
                        checked={line.except}
                        onChange={(e) =>
                          setLine(line.key, { except: e.target.checked, ...(e.target.checked ? { kinds: null } : {}) })
                        }
                      />
                      Except
                    </label>
                    <button
                      type="button"
                      aria-label="Remove this line"
                      onClick={() => setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== line.key) }))}
                      style={{ ...LINK_BUTTON, color: "var(--color-text-muted)", display: "inline-flex" }}
                    >
                      <Icon name="delete" size="sm" />
                    </button>
                  </div>
                  {!line.except &&
                    (line.kinds === null ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => setLine(line.key, { kinds: [...draft.kinds] })}
                          style={{ ...LINK_BUTTON, color: "var(--color-text-muted)" }}
                        >
                          Checklists: as the goal. Change for this line…
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                        <span style={MUTED}>This line counts:</span>
                        {CHECKLIST_KINDS.map((kind) => (
                          <label key={kind} style={CHECK_LABEL}>
                            <input
                              type="checkbox"
                              checked={line.kinds?.includes(kind) ?? false}
                              onChange={(e) =>
                                setLine(line.key, { kinds: toggleKind(line.kinds ?? [], kind, e.target.checked) })
                              }
                            />
                            {CHECKLIST_KIND_LABELS[kind]}
                          </label>
                        ))}
                        <button type="button" onClick={() => setLine(line.key, { kinds: null })} style={LINK_BUTTON}>
                          As the goal
                        </button>
                      </div>
                    ))}
                  {own && (own.uncounted > 0 || (own.noYear ?? 0) > 0) && (
                    <div style={{ ...MUTED, display: "flex", flexDirection: "column", gap: "0.125rem" }}>
                      {own.uncounted > 0 && (
                        <Link
                          href={stampsHref(collectionSlug, line)}
                          style={{ color: "var(--color-accent)" }}
                        >
                          {countLabel(own.uncounted, "stamp here is", "stamps here are")} named on no
                          counted checklist — open the Stamps list
                        </Link>
                      )}
                      {(own.noYear ?? 0) > 0 && (
                        <span>
                          {countLabel(own.noYear ?? 0, "stamp of this area has", "stamps of this area have")}{" "}
                          no year and so {own.noYear === 1 ? "falls" : "fall"} outside this line
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <div>
              <button
                type="button"
                onClick={() => setDraft((d) => ({ ...d, lines: [...d.lines, blankLine()] }))}
                style={LINK_BUTTON}
              >
                + Add line
              </button>
            </div>
          </div>

          <div
            aria-live="polite"
            style={{
              marginTop: "0.75rem",
              padding: "0.625rem 0.75rem",
              borderRadius: "0.5rem",
              background: "var(--color-bg)",
              border: "1px solid var(--color-border)",
              fontSize: "0.875rem",
              color: "var(--color-text-primary)",
              opacity: counters.isFetching ? 0.6 : 1,
            }}
          >
            {!scope.ok ? (
              <span style={MUTED}>{scope.message}</span>
            ) : !counters.data ? (
              <span style={MUTED}>Counting…</span>
            ) : (
              <>
                <strong>{countLabel(counters.data.positions, "position", "positions")}</strong>
                <span style={MUTED}>
                  {" "}
                  — the stamps in this scope that a counted checklist names.
                  {counters.data.uncounted > 0
                    ? ` ${countLabel(counters.data.uncounted, "stamp in scope is", "stamps in scope are")} named on no counted checklist and so ${counters.data.uncounted === 1 ? "is" : "are"} no part of the goal.`
                    : ""}
                </span>
              </>
            )}
          </div>
        </section>
      </DetailSections>
    </>
  );
}

function blankLine(): GoalDraftLine {
  return { key: newKey("line"), areaId: "", years: "", except: false, kinds: null };
}

/** The Stamps list narrowed to a line's area and — where it reads as the list's own year filter —
 *  its years. */
function stampsHref(collectionSlug: string, line: GoalDraftLine): string {
  const params = new URLSearchParams({ [AREA_FILTER_PARAM]: line.areaId });
  const years = line.years.trim().replace(/\s*[–—-]\s*/, "-");
  params.set(YEAR_FILTER_PARAM, years === "" ? "all" : years);
  return `/c/${collectionSlug}/stamps?${params.toString()}`;
}
