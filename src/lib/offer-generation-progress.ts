// Where a running offer-generation pass keeps its progress (#3394), for the dialog to read while
// `generateOffersAction` runs.
//
// Held in the app process, as a tile's AI read keeps its line (`ai-suggestions/progress.ts`): it
// lives only as long as the pass, a restart loses nothing worth keeping, and the server action and
// the route the dialog polls share one process — so a `globalThis` map is the whole of it. A pass is
// keyed by its owner, its collection and an id the dialog makes for it, so one collector never reads
// another's.
//
// Pure — no database, no `server-only` — so the unit suite holds it.

import {
  estimateMsLeft,
  generationFraction,
  type GenerationProgressView,
  type GenerationStepReport,
} from "./offer-generation-progress-rules";

interface Entry extends GenerationStepReport {
  /** When the first counted step began: the time left is estimated from the rate since then. */
  countingSince: number | null;
  at: number;
}

const globalForProgress = globalThis as unknown as { offerGenerationProgress?: Map<string, Entry> };

function progressMap(): Map<string, Entry> {
  if (!globalForProgress.offerGenerationProgress) globalForProgress.offerGenerationProgress = new Map();
  return globalForProgress.offerGenerationProgress;
}

/** An entry is dropped once nothing has reported for this long: one left by a pass that ended without
 *  clearing it says nothing true any more. */
const STALE_AFTER_MS = 10 * 60_000;

/** The dialog's id for a pass: short, and nothing a key could be built from by accident. */
export function isGenerationRunId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);
}

export function generationProgressKey(ownerId: string, collectionId: string, runId: string): string {
  return `${ownerId}\u0000${collectionId}\u0000${runId}`;
}

export function reportGenerationProgress(key: string, report: GenerationStepReport, now = Date.now()): void {
  const map = progressMap();
  const previous = map.get(key);
  const counting = report.step !== "checking";
  map.set(key, {
    ...report,
    countingSince: previous?.countingSince ?? (counting ? now : null),
    at: now,
  });
}

export function clearGenerationProgress(key: string): void {
  progressMap().delete(key);
}

/** How far the pass has got, or null when there is none under that key (or it is stale). */
export function readGenerationProgress(key: string, now = Date.now()): GenerationProgressView | null {
  const map = progressMap();
  const entry = map.get(key);
  if (!entry) return null;
  if (now - entry.at > STALE_AFTER_MS) {
    map.delete(key);
    return null;
  }
  const fraction = generationFraction(entry);
  return {
    step: entry.step,
    done: entry.done,
    total: entry.total,
    fraction,
    msLeft: entry.countingSince === null ? null : estimateMsLeft(fraction, now - entry.countingSince),
  };
}
