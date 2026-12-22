// How far a confirmed offer-generation pass has got (#3394): what the dialog shows while
// `generateOffersAction` runs, where before it only said *Generating…* on the button.
//
// A pass is one transaction (#1287) and the commit runs it in steps: it reads and plans again
// (`checking`), prepares every new offer and the titles of the sets going to existing ones
// (`preparing`), writes them all in one transaction (`writing`), then gives each its texts and
// marketplace categories (`finishing`) and — in a new Facebook post — queues the post's photos
// (`posts`). The three counted steps each go once over every offer the pass touches, so each is a
// third of the bar; `checking` has nothing to count and is drawn without a fraction.
//
// Pure — no database, no `server-only` — so the unit suite holds it.

export type GenerationStep = "checking" | "preparing" | "writing" | "finishing" | "posts";

const STEPS: readonly GenerationStep[] = ["checking", "preparing", "writing", "finishing", "posts"];

/** The dialog's id for a pass: short, and nothing a key could be built from by accident. */
export function isGenerationRunId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);
}

/** The steps that count offers, in order: each one a third of the bar. */
const COUNTED_STEPS: readonly GenerationStep[] = ["preparing", "writing", "finishing"];

/** One report from the commit: the step and how many of its things are done. */
export interface GenerationStepReport {
  step: GenerationStep;
  done: number;
  total: number;
}

/** What the dialog is given to draw. */
export interface GenerationProgressView extends GenerationStepReport {
  /** The whole pass, 0–1; null while there is nothing to count yet (`checking`). */
  fraction: number | null;
  /** About how long is left, in milliseconds; null until there is enough to base it on. */
  msLeft: number | null;
}

/** The whole pass done, 0–1, for a step and its count. */
export function generationFraction({ step, done, total }: GenerationStepReport): number | null {
  if (step === "checking") return null;
  if (step === "posts") return 1;
  const index = COUNTED_STEPS.indexOf(step);
  const within = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  return (index + within) / COUNTED_STEPS.length;
}

/** Until this much of the pass is done, or for this long, the rate says too little to estimate from. */
const ESTIMATE_AFTER_FRACTION = 0.03;
const ESTIMATE_AFTER_MS = 2_000;

/**
 * About how long is left, from the rate so far: the time spent counting over the fraction counted.
 * Null early on, when one slow first offer would promise minutes that never come.
 */
export function estimateMsLeft(fraction: number | null, countingForMs: number): number | null {
  if (fraction === null || fraction >= 1) return null;
  if (fraction < ESTIMATE_AFTER_FRACTION || countingForMs < ESTIMATE_AFTER_MS) return null;
  return (countingForMs * (1 - fraction)) / fraction;
}

/** Whether a step counts offers, which is what the time left is reckoned from. */
export function countsOffers(step: GenerationStep): boolean {
  return step !== "checking";
}

/**
 * What the dialog is given for a stored report. `countingForMs` is how long ago the first counted
 * step began, null before it has. Null for a step this build does not know: a pass that a newer
 * version runs during an update.
 */
export function generationProgressView(
  stored: { step: string; done: number; total: number },
  countingForMs: number | null
): GenerationProgressView | null {
  const step = STEPS.find((known) => known === stored.step);
  if (!step) return null;
  const report = { step, done: stored.done, total: stored.total };
  const fraction = generationFraction(report);
  return { ...report, fraction, msLeft: countingForMs === null ? null : estimateMsLeft(fraction, countingForMs) };
}

const STEP_LABEL: Record<GenerationStep, string> = {
  checking: "Checking the preview again",
  preparing: "Preparing offers",
  writing: "Writing offers",
  finishing: "Adding texts and categories",
  posts: "Queuing the post photos",
};

/** *About 40 s left*, *about 3 min left*; rounded, since the rate moves from step to step. */
export function formatTimeLeft(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 10) return "a few seconds left";
  if (seconds < 60) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} min left`;
}

/** The line beside the bar: *Writing offers · 120 of 259 · about 40 s left*. */
export function generationProgressLine(view: GenerationProgressView | null): string {
  if (!view) return "Starting…";
  const parts = [`${STEP_LABEL[view.step]}${view.step === "checking" ? "…" : ""}`];
  if (view.step !== "checking" && view.total > 0) parts.push(`${view.done} of ${view.total}`);
  if (view.msLeft !== null) parts.push(formatTimeLeft(view.msLeft));
  return parts.join(" · ");
}
