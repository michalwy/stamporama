"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConfirmDialog,
  DIALOG_MAX_WIDTH,
  DialogActions,
  DialogDestructiveButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { baseBtn } from "@/app/button-style";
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
import { gapListHref } from "@/lib/collecting-goal-gap-rules";
import type { GoalScopeCounters } from "@/lib/collecting-goal-reads";
import type { ConditionPresetData } from "@/lib/condition-presets";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { certificatePresetsKey, useCertificatePresets } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { blankLadderStep, CertificateLadderRows, CertificateLadderTable } from "./certificate-ladder-editor";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";

// **Add goal / Edit goal** (#3170): the goal's whole editor in one dialog, opened from the Goals
// list's `⋮`, its *Add goal* button and the goal page's *Edit* — never from a click on a row, which
// opens the goal's page (the owner, 2026-12-13).
//
// Two columns (#3617): the goal's single settings on the left — name, checklists, formats, condition
// priorities, certificate requirements — and on the right the scope alone, the one list that may grow
// long. The height is fixed; the scope lines scroll between their headings and *Add line*, and the
// left column scrolls by itself in the rare case it is the taller one.
//
// The dialog keeps the width #3257 gave it, so a line shows its area's whole path, but not the whole
// window's height: a goal has one to a few lines, and a box the height of the window put *Add line* a
// screen away from the line above it (the owner, 2026-12-24). The button stands where the next line
// will appear.
//
// The goal is saved whole, as before: the draft lives in state (`collecting-goal-draft.ts`) and
// *unsaved* is the draft's canonical fingerprint against the one the dialog opened with.

/** The dialog's fixed height (#3617): about ten scope lines, or the window less its margin. */
const DIALOG_HEIGHT = "min(100vh - 4rem, 48rem)";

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

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/** The columns a scope line and the list's headings share: area, years, counts, except, delete. */
const LINE_GRID: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) clamp(7rem, 12vw, 12rem) clamp(7.5rem, 10vw, 10rem) 5rem 1rem",
  columnGap: "0.625rem",
  alignItems: "center",
};

const LINE_HEADINGS: CSSProperties = {
  ...LINE_GRID,
  position: "sticky",
  top: 0,
  zIndex: 1,
  padding: "0 0.625rem 0.375rem",
  borderBottom: "1px solid var(--color-border)",
  background: "var(--color-bg-elevated)",
  fontSize: "0.6875rem",
  fontWeight: 600,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

/** One scope line: a row of the list, with what is said about it underneath. */
const LINE_ROW: CSSProperties = {
  padding: "0.4375rem 0.625rem",
  borderBottom: "1px solid var(--color-border)",
  display: "flex",
  flexDirection: "column",
  gap: "0.375rem",
};

/** *Counts* on a line: quiet until it is open or the line differs from the goal. */
const COUNTS_BUTTON: CSSProperties = {
  ...formControl,
  width: "100%",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.375rem",
  padding: "0 0.5rem",
  border: "1px solid transparent",
  borderRadius: "0.375rem",
  background: "transparent",
  fontSize: "0.8125rem",
  textAlign: "left",
  cursor: "pointer",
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

/** A ref for something just opened in a list that scrolls: brought into view once, as it mounts. */
function showWhole(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

/** What *unsaved* is measured against: the name and the draft's canonical form. */
function fingerprint(name: string, draft: GoalDraft): string {
  return `${name.trim()}\u0000${draftFingerprint(draft)}`;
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

  /** The lines whose own checklists and formats are open under them. */
  const [openCounts, setOpenCounts] = useState<ReadonlySet<string>>(new Set());
  function showCounts(key: string, open: boolean) {
    setOpenCounts((keys) => {
      const next = new Set(keys);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  // A row just added takes the focus, so the next thing typed or clicked is that row's own field.
  const linesRef = useRef<HTMLDivElement>(null);
  const ladderRef = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<{ list: "line" | "step"; key: string } | null>(null);
  useEffect(() => {
    if (!added) return;
    const list = added.list === "line" ? linesRef.current : ladderRef.current;
    const fields = list?.querySelectorAll<HTMLElement>(
      added.list === "line" ? 'button[aria-haspopup="listbox"]' : 'input[aria-label="From value"]'
    );
    const field = fields?.[fields.length - 1];
    field?.focus({ preventScroll: true });
    // The end of the list, not only the field: the row stands whole above the button that added it.
    list?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [added]);

  function addLine() {
    const line = blankLine();
    setDraft((d) => ({ ...d, lines: [...d.lines, line] }));
    setAdded({ list: "line", key: line.key });
  }
  function addStep() {
    const step = blankLadderStep();
    setDraft((d) => ({ ...d, ladder: [...d.ladder, step] }));
    setAdded({ list: "step", key: step.key });
  }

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

  /** A line may choose among the goal's format rows only where there are two or more. */
  const choosesFormats = draft.formats !== null && draft.formats.length > 1;
  /** What a line counts where it differs from the goal; null while it counts as the goal does. */
  function ownCounts(line: GoalDraftLine): string | null {
    const parts: string[] = [];
    if (line.kinds !== null) {
      parts.push(line.kinds.map((kind) => CHECKLIST_KIND_LABELS[kind]).join(", ") || "No checklist");
    }
    if (choosesFormats && line.formatRows !== null) {
      const rows = (draft.formats ?? []).filter((row) => line.formatRows?.includes(row.key));
      parts.push(rows.map(rowName).join(", ") || "No format");
    }
    return parts.length > 0 ? parts.join(" · ") : null;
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

  /** The Stamps list of the stamps on no counted checklist (#3619): of one line, or of the whole
   *  scope. It carries the scope as it stands here, so a goal not saved yet opens them too. */
  function gapHref(lineKey: string | null): string | null {
    if (!scope.ok) return null;
    const line = lineKey === null ? null : draft.lines.filter((l) => l.areaId).findIndex((l) => l.key === lineKey);
    if (line === -1) return null;
    return gapListHref(`/c/${collectionSlug}/stamps`, {
      checklistKinds: scope.value.checklistKinds,
      lines: scope.value.lines,
      line,
    });
  }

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
              display: "grid",
              gridTemplateColumns: "clamp(20rem, 26vw, 26rem) minmax(0, 1fr)",
            }}
          >
            {/* ── The goal's settings ── */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "1.125rem",
                minWidth: 0,
                minHeight: 0,
                overflowY: "auto",
                padding: "1.25rem 1.5rem",
                borderRight: "1px solid var(--color-border)",
              }}
            >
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
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem 1.25rem" }}>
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
              <div>
                <FieldLabel
                  htmlFor={`${ids}-preset`}
                  hint="Which conditions count and in what order of preference."
                  settingsHref={`/c/${collectionSlug}/settings?tab=condition-priorities`}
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
              </div>
              <div>
                <FieldLabel
                  htmlFor={`${ids}-cert`}
                  settingsHref={`/c/${collectionSlug}/settings?tab=certificate-requirements`}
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
                {draft.certSource === "set" && (
                  <div style={{ marginTop: "0.625rem" }} data-testid="goal-ladder">
                    <CertificateLadderTable
                      ladder={pickedSet?.ladder ?? []}
                      statusName={statusName}
                      baseCurrency={baseCurrency}
                    />
                  </div>
                )}
                {draft.certSource === "own" && (
                  <>
                    <div
                      ref={ladderRef}
                      data-testid="goal-ladder"
                      style={{ display: "flex", flexDirection: "column", gap: "0.5rem", margin: "0.625rem 0 0.5rem" }}
                    >
                      {draft.ladder.length === 0 && <span style={MUTED}>No certificate is asked for yet.</span>}
                      <CertificateLadderRows
                        steps={draft.ladder}
                        onChange={(ladder) => setDraft((d) => ({ ...d, ladder }))}
                        statuses={statuses}
                        baseCurrency={baseCurrency}
                      />
                    </div>
                    <AddRowButton onClick={addStep}>Add requirement</AddRowButton>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "0.5rem 1.25rem",
                        marginTop: "0.5rem",
                      }}
                    >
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
            </div>

            {/* ── Scope ── */}
            <div style={{ display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, padding: "1.25rem 1.5rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginBottom: "0.625rem" }}>
                <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
                  Scope
                </h3>
                <InfoHint>
                  A stamp belongs to the goal when it is inside at least one line and inside no except
                  line. A line covers its area with every area under it; years are optional — a year
                  (1928), a decade (1920s) or a span (1918-1939, 1944-, -1918). The positions are the
                  stamps in this scope that a counted checklist names, once in each format row they are
                  collected in.
                </InfoHint>
                <div
                  aria-live="polite"
                  data-testid="goal-positions"
                  style={{
                    ...MUTED,
                    marginLeft: "auto",
                    textAlign: "right",
                    opacity: counters.isFetching ? 0.6 : 1,
                  }}
                >
                  {!scope.ok ? (
                    scope.message
                  ) : !counters.data ? (
                    "Counting…"
                  ) : (
                    <>
                      <strong style={{ fontSize: "0.9375rem", color: "var(--color-text-primary)" }}>
                        {countLabel(counters.data.positions, "position", "positions")}
                      </strong>
                      {counters.data.stamps !== counters.data.positions &&
                        ` · ${countLabel(counters.data.stamps, "stamp", "stamps")}`}
                      {counters.data.uncounted > 0 && (
                        <>
                          {" · "}
                          <Link href={gapHref(null) ?? ""} target="_blank" style={{ color: "var(--color-accent)" }}>
                            {countLabel(counters.data.uncounted, "stamp", "stamps")} on no counted checklist
                          </Link>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
              {/* The headings scroll with the list and stick to its top, so a scrollbar narrows both alike. */}
              <div
                ref={linesRef}
                data-testid="goal-scope-lines"
                style={{ flex: "0 1 auto", minHeight: 0, overflowY: "auto" }}
              >
                <div style={LINE_HEADINGS} aria-hidden="true">
                  <span>Area</span>
                  <span>Years</span>
                  <span>Counts</span>
                </div>
                {draft.lines.length === 0 && (
                  <div style={{ ...MUTED, padding: "0.625rem" }}>No scope lines yet.</div>
                )}
                {draft.lines.map((line) => {
                  const own = lineCounters.get(line.key);
                  const counts = ownCounts(line);
                  const open = !line.except && openCounts.has(line.key);
                  const lineGapHref = gapHref(line.key);
                  return (
                    <div key={line.key} style={LINE_ROW}>
                      <div style={LINE_GRID}>
                        {/* The area tree-select (#3167). No `onlyAssignableSelectable`: a line
                            covers its area and everything under it, so a grouping-only area is a
                            fine choice. */}
                        <AreaTreeSelect
                          areas={areas}
                          areaTree={areaTree}
                          name={`goal-line-${line.key}-area`}
                          selectedId={line.areaId}
                          onSelectedIdChange={(areaId) => setLine(line.key, { areaId })}
                          noneOptionLabel={areas.length === 0 ? "— No areas yet —" : "Choose an area…"}
                        />
                        <TextInput
                          aria-label="Years"
                          value={line.years}
                          onChange={(e) => setLine(line.key, { years: e.currentTarget.value })}
                          placeholder="All years"
                          style={INPUT}
                        />
                        {line.except ? (
                          <span style={{ ...MUTED, padding: "0 0.5rem" }}>—</span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`This line counts: ${counts ?? "as the goal"}`}
                            aria-expanded={open}
                            onClick={() => showCounts(line.key, !open)}
                            className="hover:!border-[var(--color-border-hover)]"
                            style={{
                              ...COUNTS_BUTTON,
                              ...(open ? { borderColor: "var(--color-border-strong)" } : {}),
                              color: counts ? "var(--color-text-primary)" : "var(--color-text-muted)",
                            }}
                          >
                            <span className="truncate">{counts ?? "As the goal"}</span>
                            <Icon name="caret" size="xs" />
                          </button>
                        )}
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
                      {open && (
                        <div
                          ref={showWhole}
                          style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.375rem 1rem" }}
                        >
                          <span style={MUTED}>Checklists for this line:</span>
                          {CHECKLIST_KINDS.map((kind) => (
                            <label key={kind} style={CHECK_LABEL}>
                              <input
                                type="checkbox"
                                checked={(line.kinds ?? draft.kinds).includes(kind)}
                                onChange={(e) =>
                                  setLine(line.key, {
                                    kinds: toggleKind(line.kinds ?? draft.kinds, kind, e.target.checked),
                                  })
                                }
                              />
                              {CHECKLIST_KIND_LABELS[kind]}
                            </label>
                          ))}
                          {choosesFormats && (
                            <span
                              data-testid="goal-line-formats"
                              style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: "0.375rem 1rem" }}
                            >
                              <span style={MUTED}>Formats for this line:</span>
                              {(draft.formats ?? []).map((row, _, rows) => {
                                const picked = line.formatRows ?? rows.map((r) => r.key);
                                return (
                                  <label key={row.key} style={{ ...CHECK_LABEL, whiteSpace: "normal" }}>
                                    <input
                                      type="checkbox"
                                      checked={picked.includes(row.key)}
                                      onChange={(e) =>
                                        setLine(line.key, {
                                          formatRows: rows
                                            .map((r) => r.key)
                                            .filter((k) => (k === row.key ? e.target.checked : picked.includes(k))),
                                        })
                                      }
                                    />
                                    {rowName(row)}
                                  </label>
                                );
                              })}
                            </span>
                          )}
                          {counts !== null && (
                            <button
                              type="button"
                              onClick={() => {
                                setLine(line.key, { kinds: null, ...(choosesFormats ? { formatRows: null } : {}) });
                                showCounts(line.key, false);
                              }}
                              style={LINK_BUTTON}
                            >
                              As the goal
                            </button>
                          )}
                        </div>
                      )}
                      {own && (own.uncounted > 0 || (own.noYear ?? 0) > 0) && (
                        <div style={{ ...MUTED, display: "flex", flexDirection: "column", gap: "0.125rem" }}>
                          {own.uncounted > 0 && lineGapHref && (
                            <Link
                              href={lineGapHref}
                              target="_blank"
                              style={{ color: "var(--color-accent)" }}
                            >
                              {countLabel(own.uncounted, "stamp here is", "stamps here are")} named on no
                              counted checklist — show them in the Stamps list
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
              <div style={{ marginTop: "0.5rem", flexShrink: 0 }}>
                <AddRowButton onClick={addLine}>Add line</AddRowButton>
              </div>
            </div>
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

/** Adds a row to the list above it, standing where the row will appear (#3617). */
function AddRowButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-[var(--color-accent-soft)] transition hover:bg-[var(--color-accent-border)]"
      style={{
        ...baseBtn,
        width: "100%",
        justifyContent: "flex-start",
        gap: "0.375rem",
        padding: "0.375rem 0.625rem",
        border: "1px dashed var(--color-accent)",
        fontWeight: 600,
        color: "var(--color-accent)",
      }}
    >
      <Icon name="add" size="sm" />
      {children}
    </button>
  );
}

/** A field's label with its explanation behind an ⓘ — one line of hint at most (AGENTS.md). */
function FieldLabel({
  htmlFor,
  hint,
  settingsHref,
  children,
}: {
  htmlFor?: string;
  hint: ReactNode;
  /** Where in Settings the choices of this field are kept; opened in a new tab. */
  settingsHref?: string;
  children: ReactNode;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginBottom: "0.375rem" }}>
      <label
        htmlFor={htmlFor}
        style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-primary)" }}
      >
        {children}
      </label>
      <InfoHint>{hint}</InfoHint>
      {settingsHref && (
        <Link
          href={settingsHref}
          target="_blank"
          style={{ marginLeft: "auto", fontSize: "0.8125rem", color: "var(--color-accent)" }}
        >
          Edit in Settings
        </Link>
      )}
    </div>
  );
}
