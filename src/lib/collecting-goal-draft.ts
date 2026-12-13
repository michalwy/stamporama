import { CHECKLIST_KINDS, type ChecklistKind } from "./checklist-kind";
import type { LadderStep } from "./collecting-goal-certificate-rules";
import type { FormatId, GoalFormatRow } from "./collecting-goal-format-rules";
import { parseScopeYears, scopeYearsText, type GoalScopeLine } from "./collecting-goal-scope-rules";
import { normalizeDecimalInput } from "./decimal-input";

// A goal as its editor holds it (#3125), and the way from what was typed to what is handed in —
// pure, so the screen only draws the draft and the conversions are tested without one.
//
// The draft keeps **text where text is typed** — a line's years in the list filter's syntax, a
// threshold as an amount — and is read into the stored shape on *Save* and whenever the counters
// are asked, with the refusals in the editor's own words.

/** One scope line as typed. */
export interface GoalDraftLine {
  /** Stable for the row while it is edited; never stored. */
  key: string;
  /** Empty until an area is chosen. */
  areaId: string;
  /** The years as typed: blank, `1928`, `1920s`, `1918-1939`, `1944-`, `-1918`. */
  years: string;
  except: boolean;
  /** The line's own checklist choice; null is *as the goal*. */
  kinds: ChecklistKind[] | null;
  /** The line's own choice of the goal's format rows, by the rows' keys (#3173); null is *as the
   *  goal*. */
  formatRows: string[] | null;
}

/** One format row as the editor holds it (#3173): its formats, any of which fills it. */
export interface GoalDraftFormatRow {
  /** Stable while it is edited: the stored row's id, or a new key — sent back so links to the row
   *  (a Goal filter in an address) stay valid. */
  key: string;
  /** Whether the row is stored already: only a stored row's key is sent back as its id. */
  stored: boolean;
  formatIds: FormatId[];
}

/** One certificate requirement as typed: from this value, any of these statuses. */
export interface GoalDraftStep {
  key: string;
  /** The threshold as typed, in the collection's base currency. */
  minValue: string;
  certificateStatusIds: string[];
}

/**
 * Where a goal's certificate requirements come from (#3171): none asked for, a set from Settings
 * (shared — the owner, 2026-12-13), or the goal's own ladder. *None* and an *own* ladder left empty
 * save the same; the choice is kept apart so picking *Own for this goal…* shows its editor.
 */
export type GoalCertSource = "none" | "set" | "own";

export interface GoalDraft {
  /** The condition priority preset; null is *collected, no condition preference*. */
  presetId: string | null;
  kinds: ChecklistKind[];
  /** The goal's format rows (#3173); null is *Any format*. */
  formats: GoalDraftFormatRow[] | null;
  lines: GoalDraftLine[];
  certSource: GoalCertSource;
  /** The set picked; read only when `certSource` is `set`. */
  certPresetId: string | null;
  /** The goal's own ladder; read only when `certSource` is `own`. */
  ladder: GoalDraftStep[];
}

/** The draft without its scope lines' and steps' keys — what the form carries and what is read
 *  into the stored shape. A format row keeps its key: the lines name rows by it. */
export interface KeylessGoalDraft {
  presetId: string | null;
  kinds: ChecklistKind[];
  formats: GoalDraftFormatRow[] | null;
  lines: Omit<GoalDraftLine, "key">[];
  certSource: GoalCertSource;
  certPresetId: string | null;
  ladder: Omit<GoalDraftStep, "key">[];
}

/** What a stored goal hands the editor — `CollectingGoalData`, without asking for all of it. */
export interface DraftedGoal {
  presetId: string | null;
  checklistKinds: readonly ChecklistKind[];
  lines: readonly (GoalScopeLine & { id: string })[];
  certPresetId: string | null;
  ladder: readonly LadderStep[];
  formats?: readonly GoalFormatRow[] | null;
}

/** A threshold as its field shows it: `500`, `1250.50`. */
function amountText(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** A stored ladder as editor rows — also what *Copy requirements from another goal* brings in. */
export function ladderDraft(ladder: readonly LadderStep[], keyPrefix = "step"): GoalDraftStep[] {
  return ladder.map((step, i) => ({
    key: `${keyPrefix}-${i}`,
    minValue: amountText(step.minValue),
    certificateStatusIds: [...step.certificateStatusIds],
  }));
}

/** The draft of a stored goal; of a new one, *Standard* alone and nothing else (#3123). */
export function goalDraft(goal: DraftedGoal | null): GoalDraft {
  if (!goal) {
    return {
      presetId: null,
      kinds: ["standard"],
      formats: null,
      lines: [],
      certSource: "none",
      certPresetId: null,
      ladder: [],
    };
  }
  const certSource: GoalCertSource = goal.certPresetId ? "set" : goal.ladder.length > 0 ? "own" : "none";
  const formats = goal.formats
    ? goal.formats.map((row) => ({ key: row.id, stored: true, formatIds: [...row.formatIds] }))
    : null;
  return {
    presetId: goal.presetId,
    kinds: [...goal.checklistKinds],
    formats,
    lines: goal.lines.map((line) => ({
      key: line.id,
      areaId: line.areaId,
      years: scopeYearsText(line.yearFrom, line.yearTo),
      except: line.except,
      kinds: line.checklistKinds ? [...line.checklistKinds] : null,
      formatRows: formats && line.formatRowIds ? [...line.formatRowIds] : null,
    })),
    certSource,
    certPresetId: goal.certPresetId,
    // A goal on a set reads the set's ladder: kept as the starting point should *Own for this goal…*
    // be picked, never saved as the goal's own unless it is.
    ladder: ladderDraft(goal.ladder),
  };
}

/** A line's own format rows as they would be stored: null for *as the goal* — and always under
 *  *Any format* and on an *except* line — else the rows ticked that the goal still has, in its
 *  order. */
function lineRowKeys(draft: Pick<KeylessGoalDraft, "formats">, line: Omit<GoalDraftLine, "key">): string[] | null {
  if (draft.formats === null || line.except || line.formatRows === null) return null;
  return draft.formats.filter((row) => line.formatRows!.includes(row.key)).map((row) => row.key);
}

/** The kinds in their one order, so ticking and unticking reads as no change. */
function ordered(kinds: readonly ChecklistKind[]): ChecklistKind[] {
  return CHECKLIST_KINDS.filter((kind) => kinds.includes(kind));
}

/**
 * The draft as the form carries and compares it — a {@link KeylessGoalDraft} as JSON: no row keys,
 * every set in one order. Two drafts that would save the same thing serialise the same, which is
 * what *unsaved* is measured by.
 */
export function draftFingerprint(draft: KeylessGoalDraft): string {
  // What would be saved: the ladder only when it is the goal's own, the set only when it is picked.
  const source: GoalCertSource =
    draft.certSource === "set" && draft.certPresetId ? "set" : draft.certSource === "own" ? "own" : "none";
  const canonical: KeylessGoalDraft = {
    presetId: draft.presetId,
    kinds: ordered(draft.kinds),
    formats: draft.formats?.map((row) => ({ ...row, formatIds: [...row.formatIds] })) ?? null,
    lines: draft.lines.map((line) => ({
      areaId: line.areaId,
      years: line.years.trim(),
      except: line.except,
      kinds: line.except || !line.kinds ? null : ordered(line.kinds),
      formatRows: lineRowKeys(draft, line),
    })),
    certSource: source === "own" && ownSteps(draft).length === 0 ? "none" : source,
    certPresetId: source === "set" ? draft.certPresetId : null,
    ladder:
      source === "own"
        ? ownSteps(draft).map((step) => ({
            minValue: step.minValue.trim(),
            certificateStatusIds: [...step.certificateStatusIds].sort(),
          }))
        : [],
  };
  return JSON.stringify(canonical);
}

/** The own ladder's rows that say anything — a row left wholly empty is dropped on save too. */
function ownSteps(draft: KeylessGoalDraft): KeylessGoalDraft["ladder"] {
  return draft.ladder.filter((s) => s.minValue.trim() !== "" || s.certificateStatusIds.length > 0);
}

type Read<T> = { ok: true; value: T } | { ok: false; message: string };

/** The scope lines as they are handed in. */
export interface DraftScope {
  checklistKinds: ChecklistKind[];
  lines: {
    areaId: string;
    yearFrom: number | null;
    yearTo: number | null;
    except: boolean;
    checklistKinds: ChecklistKind[] | null;
    /** The line's own format rows, as positions in `formats` (#3173); null is *as the goal*. */
    formatRows: number[] | null;
  }[];
  /** The goal's format rows (#3173): a stored row's id goes back with it; null is *Any format*. */
  formats: { id?: string; formatIds: FormatId[] }[] | null;
}

/**
 * The scope the draft states. With `skipUnfinished`, a line with no area yet is left out rather
 * than refused — the counters are asked while a line is still being filled in.
 */
export function draftScope(draft: KeylessGoalDraft, opts: { skipUnfinished?: boolean } = {}): Read<DraftScope> {
  if (draft.kinds.length === 0) {
    return { ok: false, message: "Choose at least one kind of checklist: standard or specialised." };
  }
  if (draft.formats !== null && draft.formats.length === 0) {
    return { ok: false, message: "Add a format row, or choose Any format." };
  }
  const lines: DraftScope["lines"] = [];
  for (const line of draft.lines) {
    if (!line.areaId) {
      if (opts.skipUnfinished) continue;
      return { ok: false, message: "Choose an area on every scope line." };
    }
    const years = parseScopeYears(line.years);
    if (!years) {
      return {
        ok: false,
        message: `“${line.years.trim()}” is not a year or a span of years. Type a year (1928), a decade (1920s) or a span (1918-1939, 1944-, -1918).`,
      };
    }
    if (!line.except && line.kinds && line.kinds.length === 0) {
      return {
        ok: false,
        message: "A scope line with its own checklist choice needs at least one kind, or set it back to as the goal.",
      };
    }
    const rowKeys = lineRowKeys(draft, line);
    if (rowKeys !== null && rowKeys.length === 0) {
      return {
        ok: false,
        message: "A scope line with its own formats needs at least one of the goal's format rows, or set it back to as the goal.",
      };
    }
    lines.push({
      areaId: line.areaId,
      yearFrom: years.yearFrom,
      yearTo: years.yearTo,
      except: line.except,
      checklistKinds: line.except || !line.kinds ? null : ordered(line.kinds),
      formatRows: rowKeys === null ? null : rowKeys.map((key) => draft.formats!.findIndex((row) => row.key === key)),
    });
  }
  const formats =
    draft.formats === null
      ? null
      : draft.formats.map((row) => ({ ...(row.stored ? { id: row.key } : {}), formatIds: [...row.formatIds] }));
  return { ok: true, value: { checklistKinds: ordered(draft.kinds), lines, formats } };
}

/** The certificate ladder the draft states; a row left wholly empty is dropped. */
export function draftLadder(
  draft: Pick<KeylessGoalDraft, "ladder">
): Read<{ minValue: number; certificateStatusIds: string[] }[]> {
  const steps: { minValue: number; certificateStatusIds: string[] }[] = [];
  for (const step of draft.ladder) {
    const text = step.minValue.trim();
    if (text === "" && step.certificateStatusIds.length === 0) continue;
    const value = text === "" ? Number.NaN : Number(normalizeDecimalInput(text));
    if (!Number.isFinite(value) || value < 0) {
      return { ok: false, message: "A certificate requirement needs the value it applies from." };
    }
    if (step.certificateStatusIds.length === 0) {
      return { ok: false, message: "A certificate requirement needs at least one certificate status." };
    }
    steps.push({ minValue: value, certificateStatusIds: [...step.certificateStatusIds] });
  }
  return { ok: true, value: steps };
}

/** What *Save* hands in — `CollectingGoalInput` — or why it cannot be saved yet. */
export function draftInput(
  name: string,
  draft: KeylessGoalDraft
): Read<{
  name: string;
  presetId: string | null;
  checklistKinds: ChecklistKind[];
  lines: DraftScope["lines"];
  certPresetId: string | null;
  formats: DraftScope["formats"];
  ladder: { minValue: number; certificateStatusIds: string[] }[];
}> {
  const scope = draftScope(draft);
  if (!scope.ok) return scope;
  if (draft.certSource === "set" && !draft.certPresetId) {
    return { ok: false, message: "Choose a certificate requirement set, or another choice." };
  }
  const ladder: ReturnType<typeof draftLadder> =
    draft.certSource === "own" ? draftLadder(draft) : { ok: true, value: [] };
  if (!ladder.ok) return ladder;
  return {
    ok: true,
    value: {
      name: name.trim(),
      presetId: draft.presetId,
      checklistKinds: scope.value.checklistKinds,
      lines: scope.value.lines,
      certPresetId: draft.certSource === "set" ? draft.certPresetId : null,
      formats: scope.value.formats,
      ladder: ladder.value,
    },
  };
}
