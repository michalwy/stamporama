"use client";

import { useEffect, useId, useMemo, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConfirmDialog,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  DialogActions,
  DialogDestructiveButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { formControl } from "@/app/control-style";
import { AreaTreeSelect, buildAreaTree } from "@/app/area-tree-select";
import {
  createCollectingGoalAction,
  deleteCollectingGoalAction,
  getGoalScopeCountersAction,
  setCollectingGoalPausedAction,
  updateCollectingGoalAction,
} from "@/app/actions/collecting-goals";
import { createCertificatePresetAction } from "@/app/actions/certificate-presets";
import type { CollectionAreaData } from "@/lib/areas";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import { CHECKLIST_KINDS, CHECKLIST_KIND_LABELS, type ChecklistKind } from "@/lib/checklist-kind";
import type { CollectingGoalData } from "@/lib/collecting-goals";
import {
  draftFingerprint,
  draftInput,
  draftLadder,
  draftScope,
  goalDraft,
  ladderDraft,
  type GoalDraft,
  type GoalDraftFormatRow,
  type GoalDraftLine,
} from "@/lib/collecting-goal-draft";
import { formatRowName, SINGLE_FORMAT_NAME, type FormatId } from "@/lib/collecting-goal-format-rules";
import type { GoalScopeCounters } from "@/lib/collecting-goal-reads";
import type { ConditionPresetData } from "@/lib/condition-presets";
import { AREA_FILTER_PARAM, YEAR_FILTER_PARAM } from "@/lib/list-area-year-filter";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { certificatePresetsKey, useCertificatePresets } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { blankLadderStep, CertificateLadderRows, CertificateLadderTable } from "./certificate-ladder-editor";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";

// **Add goal / Edit goal** (#3170): the goal's whole editor in one dialog, opened from the Goals
// list's `⋮`, its *Add goal* button and the goal page's *Edit* — never from a click on a row, which
// opens the goal's page (the owner, 2026-12-13).
//
// Two columns (#1931): on the left *what you collect* — the name, the kinds of checklist, the scope
// lines and the live count of positions; on the right *to what standard* — the condition priorities
// and the certificate requirements. The height is fixed and the two lists that grow (scope lines,
// requirements) scroll inside their own boxes, so a goal with many lines never grows the window (the
// owner's standing UI preference, 2026-12-12).
//
// Not the 64rem form width: setting scopes in it was cramped (#3257, the owner 2026-12-15) — the area
// path of a line was cut off and its list was a small inner box. The dialog takes the window less its
// margin (capped so a line stays readable on a very wide screen) and the whole window's height, and
// the left column, where the scope lines are, gets three fifths of the width.
//
// The goal is saved whole, as before: the draft lives in state (`collecting-goal-draft.ts`) and
// *unsaved* is the draft's canonical fingerprint against the one the dialog opened with.

/** The dialog's fixed height: the whole window less its margin (#3257). */
const DIALOG_HEIGHT = DIALOG_MAX_HEIGHT;

/** The dialog's width: the window less its margin, at most 100rem (#3257). */
const DIALOG_WIDTH = `min(${DIALOG_MAX_WIDTH.replace(/^calc\((.*)\)$/, "$1")}, 100rem)`;

const INPUT: CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const COLUMN_HEADING: CSSProperties = {
  margin: 0,
  fontSize: "0.75rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/** A list that scrolls inside its own box: the column gives it what height is left. */
const SCROLL_BOX: CSSProperties = {
  flex: "1 1 10rem",
  minHeight: "8rem",
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: "0.5rem",
  padding: "0.5rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-subtle)",
};

const ROW_BOX: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.375rem",
  padding: "0.5rem 0.625rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.375rem",
  background: "var(--color-bg-elevated)",
  flexShrink: 0,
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
  whiteSpace: "nowrap",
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

function blankLine(): GoalDraftLine {
  return { key: newKey("line"), areaId: "", years: "", except: false, kinds: null, formatRows: null };
}

/** What *unsaved* is measured against: the name and the draft's canonical form. */
function fingerprint(name: string, draft: GoalDraft): string {
  return `${name.trim()}\u0000${draftFingerprint(draft)}`;
}

/** The Stamps list narrowed to a line's area and — where it reads as the list's own year filter —
 *  its years. */
function stampsHref(collectionSlug: string, line: GoalDraftLine): string {
  const params = new URLSearchParams({ [AREA_FILTER_PARAM]: line.areaId });
  const years = line.years.trim().replace(/\s*[–—-]\s*/, "-");
  params.set(YEAR_FILTER_PARAM, years === "" ? "all" : years);
  return `/c/${collectionSlug}/stamps?${params.toString()}`;
}

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export interface GoalFormDialogProps {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
  /** The goal edited; null adds one. */
  goal: CollectingGoalData | null;
  /** The collection's other goals — the requirements can be copied from one of them. */
  otherGoals: CollectingGoalData[];
  presets: ConditionPresetData[];
  statuses: CertificateStatusData[];
  onClose: () => void;
  /** After a save, a pause or a resume — the lists re-read. */
  onChanged: () => void;
  /** After a delete. */
  onDeleted: () => void;
}

export function GoalFormDialog({
  collectionId,
  collectionSlug,
  baseCurrency,
  areas,
  goal,
  otherGoals,
  presets,
  statuses,
  onClose,
  onChanged,
  onDeleted,
}: GoalFormDialogProps) {
  const ids = useId();
  const [name, setName] = useState(goal?.name ?? "");
  const [draft, setDraft] = useState<GoalDraft>(() => {
    const initial = goalDraft(goal);
    // A new goal opens on one empty line: the scope is the first thing it needs.
    return goal ? initial : { ...initial, lines: [blankLine()] };
  });
  // The state the dialog opened with, kept as state (never written again) so render may read it.
  const [opened] = useState(() => fingerprint(name, draft));
  const dirty = fingerprint(name, draft) !== opened;

  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [asking, setAsking] = useState<"none" | "discard" | "delete">("none");

  const areaTree = useMemo(() => buildAreaTree(areas), [areas]);

  // The formats a row may hold (#3173): the single and every format that is not a piece — a cover
  // or a piece counts towards no stamp (#2383).
  const { data: collectionFormats } = useCollectionFormats(collectionId);
  const rowFormats = useMemo<{ id: FormatId; name: string }[]>(
    () => [
      { id: null, name: SINGLE_FORMAT_NAME },
      ...(collectionFormats ?? []).filter((f) => f.pieceKind === null).map((f) => ({ id: f.id, name: f.name })),
    ],
    [collectionFormats]
  );
  const formatName = (id: FormatId) =>
    id === null ? SINGLE_FORMAT_NAME : ((collectionFormats ?? []).find((f) => f.id === id)?.name ?? "…");
  const rowName = (row: GoalDraftFormatRow) => formatRowName({ id: row.key, formatIds: row.formatIds }, formatName);

  function setRows(change: (rows: GoalDraftFormatRow[]) => GoalDraftFormatRow[]) {
    setDraft((d) => {
      const rows = change(d.formats ?? []);
      const kept = new Set(rows.map((r) => r.key));
      // A line's own choice keeps the rows the goal still has; with none left it is *as the goal*.
      const lines = d.lines.map((l) => {
        if (l.formatRows === null) return l;
        const left = l.formatRows.filter((k) => kept.has(k));
        return { ...l, formatRows: left.length > 0 ? left : null };
      });
      return { ...d, formats: rows, lines };
    });
  }
  /** Formats in some row of the goal: a format sits in one row at most. */
  const usedFormats = new Set((draft.formats ?? []).flatMap((r) => r.formatIds));

  function setLine(key: string, change: Partial<GoalDraftLine>) {
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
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

  // Certificate requirements (#3171): none, a shared set, or the goal's own ladder.
  const queryClient = useQueryClient();
  const { data: certPresets } = useCertificatePresets(collectionId);
  const pickedSet =
    draft.certSource === "set" ? (certPresets ?? []).find((set) => set.id === draft.certPresetId) : undefined;
  const certChoice =
    draft.certSource === "set" && draft.certPresetId ? `set:${draft.certPresetId}` : draft.certSource === "own" ? "own" : "none";
  /** The name typed for *Save as a set…*; null while that row is closed. */
  const [newSetName, setNewSetName] = useState<string | null>(null);

  function statusName(id: string): string {
    return statuses.find((status) => status.id === id)?.name ?? "—";
  }

  function pickCertificates(value: string) {
    setNewSetName(null);
    if (value.startsWith("set:")) {
      setDraft((d) => ({ ...d, certSource: "set", certPresetId: value.slice(4) }));
      return;
    }
    if (value === "own") {
      // From a set, *Own* starts as a copy of the set's rows, to be changed for this goal alone.
      setDraft((d) => ({
        ...d,
        certSource: "own",
        ladder: pickedSet ? ladderDraft(pickedSet.ladder, newKey("copied")) : d.ladder,
      }));
      return;
    }
    setDraft((d) => ({ ...d, certSource: "none" }));
  }

  /** *Save as a set…*: the own rows become a new set in Settings, and the goal picks it. */
  function saveAsSet() {
    const name = (newSetName ?? "").trim();
    if (!name) return;
    setError(null);
    const ladder = draftLadder(draft);
    if (!ladder.ok) {
      setError(ladder.message);
      return;
    }
    startTransition(async () => {
      const result = await createCertificatePresetAction(collectionId, { name, ladder: ladder.value });
      if (result.status !== "success" || !result.id) {
        setError(result.status === "error" ? result.message : "Failed to save the set. Please try again.");
        return;
      }
      const id = result.id;
      await queryClient.invalidateQueries({ queryKey: certificatePresetsKey(collectionId) });
      setDraft((d) => ({ ...d, certSource: "set", certPresetId: id }));
      setNewSetName(null);
    });
  }

  function close() {
    if (isPending) return;
    if (dirty) setAsking("discard");
    else onClose();
  }

  function save() {
    setError(null);
    const read = draftInput(name, draft);
    if (!read.ok) {
      setError(read.message);
      return;
    }
    startTransition(async () => {
      const result = goal
        ? await updateCollectingGoalAction(collectionId, goal.id, read.value)
        : await createCollectingGoalAction(collectionId, read.value);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      onChanged();
      onClose();
    });
  }

  function togglePause() {
    if (!goal) return;
    setError(null);
    startTransition(async () => {
      const result = await setCollectingGoalPausedAction(collectionId, goal.id, !goal.paused);
      if (result.status === "error") setError(result.message);
      onChanged();
    });
  }

  function remove() {
    if (!goal) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteCollectingGoalAction(collectionId, goal.id);
      if (result.status === "error") {
        setError(result.message);
        setAsking("none");
        return;
      }
      setAsking("none");
      onDeleted();
    });
  }

  return (
    <>
      <DialogShell
        title={goal ? `Edit goal — ${goal.name}` : "Add goal"}
        onClose={close}
        maxWidth={DIALOG_WIDTH}
        height={DIALOG_HEIGHT}
        dismissable={asking === "none"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        >
          <div
            style={{
              flex: 1,
              minHeight: 0,
              padding: "1.25rem 1.5rem",
              display: "grid",
              gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)",
              columnGap: "2rem",
            }}
          >
            {/* ── What you collect ── */}
            <Column>
              <h3 style={COLUMN_HEADING}>What you collect</h3>
              <div>
                <LabelWithError htmlFor={`${ids}-name`}>Name</LabelWithError>
                <TextInput
                  id={`${ids}-name`}
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  placeholder="e.g. Poland 1918–1939"
                  required
                  autoFocus={!goal}
                  style={INPUT}
                />
              </div>
              <div>
                <FieldLabel
                  hint={
                    <>
                      The goal&apos;s positions are the stamps these checklists name. At least one; a
                      scope line may state its own. This is the goal&apos;s own setting: it does not
                      follow the Show specialised checklists switch.
                    </>
                  }
                >
                  Checklists
                </FieldLabel>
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
              </div>
              <div data-testid="goal-formats">
                <FieldLabel
                  hint={
                    <>
                      Any format: a stamp held in any format is held. In these formats: each row is a
                      position of its own for every stamp — a single and a pair are two — filled by any
                      format in the row. A block fills no pair or single row unless it is in one.
                    </>
                  }
                >
                  Formats
                </FieldLabel>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                  <label style={CHECK_LABEL}>
                    <input
                      type="radio"
                      name={`${ids}-formats`}
                      checked={draft.formats === null}
                      onChange={() => setDraft((d) => ({ ...d, formats: null }))}
                    />
                    Any format
                  </label>
                  <label style={CHECK_LABEL}>
                    <input
                      type="radio"
                      name={`${ids}-formats`}
                      checked={draft.formats !== null}
                      onChange={() =>
                        setDraft((d) => ({
                          ...d,
                          formats: d.formats ?? [{ key: newKey("row"), stored: false, formatIds: [null] }],
                        }))
                      }
                    />
                    In these formats
                    <span style={MUTED}>— each row is a position of its own</span>
                  </label>
                </div>
                {draft.formats !== null && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", marginTop: "0.375rem" }}>
                    {draft.formats.map((row, i) => (
                      <div
                        key={row.key}
                        data-testid="goal-format-row"
                        style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.375rem" }}
                      >
                        <span style={{ ...MUTED, width: "1rem", textAlign: "right" }}>{i + 1}</span>
                        {row.formatIds.map((id, j) => (
                          <span key={id ?? "single"} style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                            {j > 0 && <span style={MUTED}>or</span>}
                            <span style={FORMAT_CHIP}>
                              {formatName(id)}
                              {row.formatIds.length > 1 && (
                                <button
                                  type="button"
                                  aria-label={`Take ${formatName(id)} out of this row`}
                                  onClick={() =>
                                    setRows((rows) =>
                                      rows.map((r) =>
                                        r.key === row.key ? { ...r, formatIds: r.formatIds.filter((f) => f !== id) } : r
                                      )
                                    )
                                  }
                                  style={{ ...LINK_BUTTON, color: "var(--color-text-muted)", display: "inline-flex" }}
                                >
                                  <Icon name="close" size="xs" />
                                </button>
                              )}
                            </span>
                          </span>
                        ))}
                        <FormatPicker
                          label="+ or…"
                          ariaLabel={`Add a format to row ${i + 1}`}
                          formats={rowFormats.filter((f) => !usedFormats.has(f.id))}
                          onPick={(id) =>
                            setRows((rows) =>
                              rows.map((r) => (r.key === row.key ? { ...r, formatIds: [...r.formatIds, id] } : r))
                            )
                          }
                        />
                        <span style={{ marginLeft: "auto", display: "inline-flex", gap: "0.25rem" }}>
                          {([
                            ["stepUp", "up", -1],
                            ["stepDown", "down", 1],
                          ] as const).map(([icon, word, by]) => {
                            const to = i + by;
                            const rows = draft.formats ?? [];
                            return (
                              <button
                                key={word}
                                type="button"
                                aria-label={`Move format row ${i + 1} ${word}`}
                                disabled={to < 0 || to >= rows.length}
                                onClick={() =>
                                  setRows((all) => {
                                    const next = [...all];
                                    [next[i], next[to]] = [next[to], next[i]];
                                    return next;
                                  })
                                }
                                style={{
                                  ...LINK_BUTTON,
                                  color: "var(--color-text-muted)",
                                  display: "inline-flex",
                                  opacity: to < 0 || to >= rows.length ? 0.35 : 1,
                                }}
                              >
                                <Icon name={icon} size="sm" />
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            aria-label={`Remove format row ${i + 1}`}
                            onClick={() => setRows((rows) => rows.filter((r) => r.key !== row.key))}
                            style={{ ...LINK_BUTTON, color: "var(--color-text-muted)", display: "inline-flex" }}
                          >
                            <Icon name="delete" size="sm" />
                          </button>
                        </span>
                      </div>
                    ))}
                    {draft.formats.length === 0 && <span style={MUTED}>No format row yet.</span>}
                    <FormatPicker
                      label="+ Add format row"
                      ariaLabel="Add a format row"
                      formats={rowFormats.filter((f) => !usedFormats.has(f.id))}
                      onPick={(id) =>
                        setRows((rows) => [...rows, { key: newKey("row"), stored: false, formatIds: [id] }])
                      }
                    />
                  </div>
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
                <FieldLabel
                  hint={
                    <>
                      A stamp belongs to the goal when it is inside at least one line and inside no
                      except line. A line covers its area with every area under it; years are
                      optional — a year (1928), a decade (1920s) or a span (1918-1939, 1944-, -1918).
                    </>
                  }
                >
                  Scope
                </FieldLabel>
                <div style={SCROLL_BOX} data-testid="goal-scope-lines">
                  {draft.lines.length === 0 && <span style={MUTED}>No scope lines yet.</span>}
                  {draft.lines.map((line) => {
                    const own = lineCounters.get(line.key);
                    return (
                      <div key={line.key} style={ROW_BOX}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          {/* The area tree-select (#3167). No `onlyAssignableSelectable`: a line
                              covers its area and everything under it, so a grouping-only area is a
                              fine choice. */}
                          <div style={{ flex: 1, minWidth: 0 }}>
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
                            style={{ ...INPUT, width: "12rem", flexShrink: 0 }}
                          />
                          <label style={CHECK_LABEL}>
                            <input
                              type="checkbox"
                              checked={line.except}
                              onChange={(e) =>
                                setLine(line.key, {
                                  except: e.target.checked,
                                  ...(e.target.checked ? { kinds: null } : {}),
                                })
                              }
                            />
                            Except
                          </label>
                          <button
                            type="button"
                            aria-label="Remove this line"
                            onClick={() =>
                              setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== line.key) }))
                            }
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
                                      setLine(line.key, {
                                        kinds: toggleKind(line.kinds ?? [], kind, e.target.checked),
                                      })
                                    }
                                  />
                                  {CHECKLIST_KIND_LABELS[kind]}
                                </label>
                              ))}
                              <button
                                type="button"
                                onClick={() => setLine(line.key, { kinds: null })}
                                style={LINK_BUTTON}
                              >
                                As the goal
                              </button>
                            </div>
                          ))}
                        {!line.except &&
                          draft.formats !== null &&
                          draft.formats.length > 1 &&
                          (line.formatRows === null ? (
                            <div>
                              <button
                                type="button"
                                onClick={() =>
                                  setLine(line.key, { formatRows: (draft.formats ?? []).map((r) => r.key) })
                                }
                                style={{ ...LINK_BUTTON, color: "var(--color-text-muted)" }}
                              >
                                Formats: as the goal. Change for this line…
                              </button>
                            </div>
                          ) : (
                            <div
                              data-testid="goal-line-formats"
                              style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}
                            >
                              <span style={MUTED}>Formats for this line:</span>
                              {draft.formats.map((row) => (
                                <label key={row.key} style={{ ...CHECK_LABEL, whiteSpace: "normal" }}>
                                  <input
                                    type="checkbox"
                                    checked={line.formatRows?.includes(row.key) ?? false}
                                    onChange={(e) =>
                                      setLine(line.key, {
                                        formatRows: (draft.formats ?? [])
                                          .map((r) => r.key)
                                          .filter((k) =>
                                            k === row.key ? e.target.checked : (line.formatRows ?? []).includes(k)
                                          ),
                                      })
                                    }
                                  />
                                  {rowName(row)}
                                </label>
                              ))}
                              <button
                                type="button"
                                onClick={() => setLine(line.key, { formatRows: null })}
                                style={LINK_BUTTON}
                              >
                                As the goal
                              </button>
                            </div>
                          ))}
                        {own && (own.uncounted > 0 || (own.noYear ?? 0) > 0) && (
                          <div style={{ ...MUTED, display: "flex", flexDirection: "column", gap: "0.125rem" }}>
                            {own.uncounted > 0 && (
                              <Link
                                href={stampsHref(collectionSlug, line)}
                                target="_blank"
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
                </div>
                <div style={{ marginTop: "0.5rem" }}>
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
                data-testid="goal-positions"
                style={{
                  padding: "0.625rem 0.75rem",
                  borderRadius: "0.5rem",
                  border: "1px solid var(--color-border)",
                  fontSize: "0.875rem",
                  color: "var(--color-text-primary)",
                  opacity: counters.isFetching ? 0.6 : 1,
                  flexShrink: 0,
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
                      {draft.formats === null
                        ? "— the stamps in this scope that a counted checklist names."
                        : `— ${countLabel(counters.data.stamps, "stamp", "stamps")} a counted checklist names, once in each format row it is collected in.`}
                      {counters.data.uncounted > 0
                        ? ` ${countLabel(counters.data.uncounted, "stamp in scope is", "stamps in scope are")} named on no counted checklist.`
                        : ""}
                    </span>
                  </>
                )}
              </div>
            </Column>

            {/* ── To what standard ── */}
            <Column>
              <h3 style={COLUMN_HEADING}>To what standard</h3>
              <div>
                <FieldLabel
                  htmlFor={`${ids}-preset`}
                  hint="Which conditions count and in what order of preference."
                >
                  Condition priorities
                </FieldLabel>
                <select
                  id={`${ids}-preset`}
                  value={draft.presetId ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, presetId: e.target.value || null }))}
                  style={INPUT}
                >
                  <option value="">Collected, no condition preference</option>
                  {presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <p style={{ ...MUTED, margin: "0.25rem 0 0" }}>
                  Sets of priorities live in{" "}
                  <Link
                    href={`/c/${collectionSlug}/settings?tab=condition-priorities`}
                    target="_blank"
                    style={{ color: "var(--color-accent)" }}
                  >
                    Settings → Condition priorities
                  </Link>
                  .
                </p>
              </div>
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
                <FieldLabel
                  htmlFor={`${ids}-cert`}
                  hint={
                    <>
                      From a catalogue value up, a copy needs one of the certificate statuses named. A
                      status asked for from a higher value also satisfies the lower rows. Values are in{" "}
                      {baseCurrency}. A set is shared: changing it in Settings changes every goal that
                      uses it.
                    </>
                  }
                >
                  Certificate requirements
                </FieldLabel>
                <select
                  id={`${ids}-cert`}
                  value={certChoice}
                  onChange={(e) => pickCertificates(e.target.value)}
                  style={INPUT}
                >
                  <option value="none">No certificate asked for</option>
                  {(certPresets ?? []).map((set) => (
                    <option key={set.id} value={`set:${set.id}`}>
                      {set.name}
                    </option>
                  ))}
                  <option value="own">Own for this goal…</option>
                </select>
                <p style={{ ...MUTED, margin: "0.25rem 0 0.5rem" }}>
                  Sets of requirements live in{" "}
                  <Link
                    href={`/c/${collectionSlug}/settings?tab=certificate-requirements`}
                    target="_blank"
                    style={{ color: "var(--color-accent)" }}
                  >
                    Settings → Certificate requirements
                  </Link>
                  .
                </p>
                {draft.certSource === "set" && (
                  <div style={SCROLL_BOX} data-testid="goal-ladder">
                    <CertificateLadderTable
                      ladder={pickedSet?.ladder ?? []}
                      statusName={statusName}
                      baseCurrency={baseCurrency}
                    />
                  </div>
                )}
                {draft.certSource === "own" && (
                  <>
                    <div style={SCROLL_BOX} data-testid="goal-ladder">
                      {draft.ladder.length === 0 && <span style={MUTED}>No certificate is asked for yet.</span>}
                      <CertificateLadderRows
                        steps={draft.ladder}
                        onChange={(ladder) => setDraft((d) => ({ ...d, ladder }))}
                        statuses={statuses}
                        baseCurrency={baseCurrency}
                      />
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "0.5rem 1.25rem",
                        marginTop: "0.5rem",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setDraft((d) => ({ ...d, ladder: [...d.ladder, blankLadderStep()] }))}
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
                          style={{ ...INPUT, width: "auto", maxWidth: "100%" }}
                        >
                          <option value="">Copy requirements from another goal…</option>
                          {copyable.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      )}
                      <span style={{ flex: 1 }} />
                      {newSetName === null ? (
                        <button
                          type="button"
                          onClick={() => setNewSetName("")}
                          disabled={draft.ladder.length === 0}
                          style={{ ...LINK_BUTTON, opacity: draft.ladder.length === 0 ? 0.5 : 1 }}
                        >
                          Save as a set…
                        </button>
                      ) : null}
                    </div>
                    {newSetName !== null && (
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
                        <TextInput
                          aria-label="Name of the new set"
                          value={newSetName}
                          onChange={(e) => setNewSetName(e.currentTarget.value)}
                          placeholder="Name of the new set"
                          autoFocus
                          style={{ ...INPUT, flex: 1 }}
                        />
                        <DialogSecondaryButton onClick={() => setNewSetName(null)} disabled={isPending}>
                          Cancel
                        </DialogSecondaryButton>
                        <DialogSecondaryButton onClick={saveAsSet} disabled={isPending || !newSetName.trim()}>
                          Save set
                        </DialogSecondaryButton>
                      </div>
                    )}
                  </>
                )}
              </div>
            </Column>
          </div>
          <DialogActions
            actionLabel={isPending ? "Saving…" : goal ? "Save" : "Add goal"}
            disabled={isPending}
            error={error}
            onCancel={close}
            leading={
              goal ? (
                <>
                  <DialogDestructiveButton type="button" onClick={() => setAsking("delete")} disabled={isPending}>
                    <Icon name="delete" size="sm" />
                    &nbsp;Delete
                  </DialogDestructiveButton>
                  <DialogSecondaryButton type="button" onClick={togglePause} disabled={isPending}>
                    <Icon name={goal.paused ? "resume" : "pause"} size="sm" />
                    &nbsp;{goal.paused ? "Resume" : "Pause"}
                  </DialogSecondaryButton>
                </>
              ) : undefined
            }
          />
        </form>
      </DialogShell>

      {asking === "discard" && (
        <ConfirmDialog
          title="Discard changes?"
          message={`“${name.trim() || (goal ? goal.name : "New goal")}” has changes that are not saved. Close it and they are lost.`}
          actionLabel="Discard changes"
          zIndexBase={110}
          onClose={() => setAsking("none")}
          onConfirm={() => {
            setAsking("none");
            onClose();
          }}
        />
      )}
      {asking === "delete" && goal && (
        <GoalDeleteDialog
          goalName={goal.name}
          isPending={isPending}
          error={error}
          zIndexBase={110}
          onClose={() => setAsking("none")}
          onConfirm={remove}
        />
      )}
    </>
  );
}

/** Deleting a goal says what goes with it, and what to do instead to keep it. */
export function GoalDeleteDialog({
  goalName,
  isPending,
  error,
  zIndexBase,
  onClose,
  onConfirm,
}: {
  goalName: string;
  isPending: boolean;
  error: string | null;
  zIndexBase?: number;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      title="Delete goal"
      message={
        <>
          Delete the goal <strong>{goalName}</strong> with its scope lines and certificate requirements?
          No stamp or copy changes. An album made from this goal keeps every entry and gathers from its
          area again. To keep the goal and only silence it, pause it instead. This cannot be undone.
        </>
      }
      actionLabel="Delete"
      pendingLabel="Deleting…"
      isPending={isPending}
      error={error ?? undefined}
      zIndexBase={zIndexBase}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

/** A format in a row: its name, and a way to take it out while the row keeps another. */
const FORMAT_CHIP: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.125rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "999px",
  fontSize: "0.8125rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
};

/** A link-styled select: a format to add, from those in no row yet. Absent with none left. */
function FormatPicker({
  label,
  ariaLabel,
  formats,
  onPick,
}: {
  label: string;
  ariaLabel: string;
  formats: { id: FormatId; name: string }[];
  onPick: (id: FormatId) => void;
}) {
  if (formats.length === 0) return null;
  return (
    <select
      aria-label={ariaLabel}
      value=""
      onChange={(e) => {
        const picked = formats.find((f) => (f.id ?? "") === e.target.value.slice(1));
        if (picked) onPick(picked.id);
      }}
      style={{
        ...LINK_BUTTON,
        appearance: "none",
        width: "auto",
        maxWidth: "100%",
      }}
    >
      <option value="">{label}</option>
      {formats.map((f) => (
        // Prefixed: the single's id is null, and an empty value is the label's.
        <option key={f.id ?? "single"} value={`=${f.id ?? ""}`}>
          {f.name}
        </option>
      ))}
    </select>
  );
}

/** One column of the dialog: its sections stacked, the growing list taking what height is left. */
function Column({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem", minHeight: 0, minWidth: 0, overflowY: "auto" }}>
      {children}
    </div>
  );
}

/** A field's label with its explanation behind an ⓘ — one line of hint at most (AGENTS.md). */
function FieldLabel({ htmlFor, hint, children }: { htmlFor?: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginBottom: "0.375rem" }}>
      <label
        htmlFor={htmlFor}
        style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-primary)" }}
      >
        {children}
      </label>
      <InfoHint>{hint}</InfoHint>
    </div>
  );
}
