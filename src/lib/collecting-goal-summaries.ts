import { CHECKLIST_KINDS, type ChecklistKind } from "./checklist-kind";
import type { LadderStep } from "./collecting-goal-certificate-rules";
import { scopeYearsLabel, type GoalScopeLine } from "./collecting-goal-scope-rules";

// A goal and a preset in words (#3125) — the Goals list's rows, and what a delete elsewhere says
// goes with it. Pure: the screens hand in the names.

/** A goal as these sentences read it — `CollectingGoalData`, without asking for all of it. */
export interface SummarisedGoal {
  name: string;
  checklistKinds: readonly ChecklistKind[];
  lines: readonly GoalScopeLine[];
  ladder: readonly LadderStep[];
}

/** A preset as these sentences read it. */
export interface SummarisedPreset {
  name: string;
  tiers: readonly (readonly string[])[];
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `a`, `a and b`, `a, b and c`. */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The kinds a goal or a line counts: *Standard*, *Specialised*, *Standard and specialised*. */
export function checklistKindsLabel(kinds: readonly ChecklistKind[]): string {
  const chosen = CHECKLIST_KINDS.filter((kind) => kinds.includes(kind));
  if (chosen.length === 0) return "No checklists";
  const words = chosen.map((kind) => (kind === "standard" ? "standard" : "specialised"));
  const text = words.join(" and ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One line in words: *Poland 1918–1939*, *except Poland 1944*, *Germany, all years (specialised)*. */
export function scopeLineSummary(
  line: GoalScopeLine,
  areaName: (areaId: string) => string
): string {
  const everyYear = line.yearFrom === null && line.yearTo === null;
  const years = scopeYearsLabel(line.yearFrom, line.yearTo);
  const base = everyYear ? `${areaName(line.areaId)}, all years` : `${areaName(line.areaId)} ${years.charAt(0).toLowerCase()}${years.slice(1)}`;
  if (line.except) return `except ${base}`;
  return line.checklistKinds ? `${base} (${checklistKindsLabel(line.checklistKinds).toLowerCase()})` : base;
}

/** The scope on one line: its lines in order, the *except* ones last. Empty: *No scope yet*. */
export function goalScopeSummary(
  goal: Pick<SummarisedGoal, "lines">,
  areaName: (areaId: string) => string
): string {
  if (goal.lines.length === 0) return "No scope yet";
  const lines = [...goal.lines.filter((l) => !l.except), ...goal.lines.filter((l) => l.except)];
  return lines.map((line) => scopeLineSummary(line, areaName)).join("; ");
}

/** The ladder on one line: *from 500 PLN: Guarantee or Photo certificate; from 2,000 PLN: Photo
 *  certificate* — or *No certificate requirements*. */
export function ladderSummary(
  ladder: readonly LadderStep[],
  statusName: (statusId: string) => string,
  amount: (value: number) => string
): string {
  if (ladder.length === 0) return "No certificate requirements";
  return ladder
    .map((step) => `from ${amount(step.minValue)}: ${step.certificateStatusIds.map(statusName).join(" or ")}`)
    .join("; ");
}

/** Where a goal's certificate requirements come from, in a few words: the set it names (#3171), its
 *  own rows, or none. */
export function certificateRequirementsLabel(
  goal: Pick<SummarisedGoal, "ladder"> & { certPresetName?: string | null }
): string {
  if (goal.certPresetName) return goal.certPresetName;
  return goal.ladder.length > 0 ? "Own certificate requirements" : "No certificate asked for";
}

/**
 * A goal's row under its name (#3170) — the standard it is held to, in names only: the condition
 * priorities, the certificate requirements (the set's name, #3171) and the kinds of checklist. Never the scope or the ladder
 * rows: those grow with the goal, and a row stays one short line (the owner, 2026-12-13).
 */
export function goalStandardSummary(
  goal: Pick<SummarisedGoal, "checklistKinds" | "ladder"> & { certPresetName?: string | null },
  presetName: string
): string[] {
  return [presetName, certificateRequirementsLabel(goal), checklistKindsLabel(goal.checklistKinds)];
}

// ── What goes with a delete ──────────────────────────────────────────────────
//
// The scope lines, the tier entries and the ladder rows go with the area, the condition and the
// certificate status they name (`ON DELETE CASCADE`). Each note says so before the delete, in the
// dialog that asks; null when nothing goes.

/** Deleting an area: the goals whose scope lines name it, each with how many. */
export function areaDeleteNote(goals: readonly SummarisedGoal[], areaId: string): string | null {
  const hits = goals
    .map((goal) => ({ name: goal.name, count: goal.lines.filter((l) => l.areaId === areaId).length }))
    .filter((hit) => hit.count > 0);
  if (hits.length === 0) return null;
  const parts = hits.map((hit) => `${plural(hit.count, "scope line", "scope lines")} of the goal “${hit.name}”`);
  const total = hits.reduce((sum, hit) => sum + hit.count, 0);
  return `${listed(parts)} ${total === 1 ? "names" : "name"} this area and ${total === 1 ? "is" : "are"} deleted with it.`;
}

/** Deleting a condition: the presets that rank it, each with the tier it stands in. */
export function conditionDeleteNote(
  presets: readonly SummarisedPreset[],
  conditionId: string
): string | null {
  const hits = presets.flatMap((preset) => {
    const tier = preset.tiers.findIndex((t) => t.includes(conditionId));
    return tier < 0 ? [] : [`“${preset.name}” (tier ${tier + 1})`];
  });
  if (hits.length === 0) return null;
  return `It is ranked in the condition priorities ${listed(hits)} and is removed from ${hits.length === 1 ? "that tier" : "those tiers"}.`;
}

/** Deleting a certificate status: the goals whose certificate requirements ask for it. */
export function certificateStatusDeleteNote(
  goals: readonly SummarisedGoal[],
  statusId: string,
  amount: (value: number) => string
): string | null {
  const hits = goals.flatMap((goal) => {
    const steps = goal.ladder.filter((step) => step.certificateStatusIds.includes(statusId));
    if (steps.length === 0) return [];
    return [`“${goal.name}” (from ${listed(steps.map((step) => amount(step.minValue)))})`];
  });
  if (hits.length === 0) return null;
  return `The certificate requirements of the ${hits.length === 1 ? "goal" : "goals"} ${listed(hits)} ask for it; those rows are deleted with it.`;
}
