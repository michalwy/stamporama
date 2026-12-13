// A collecting goal's certificate ladder (#3124; ADR-0087 §6) — the pure rules: which step a value
// reaches and whether a copy's certificate status meets it. No Prisma, no I/O.
//
// The ladder is the goal's own statement — *from 200: a guarantee; from 1,000: a photo certificate*
// — and the order of the steps is **the order of their values**. Nothing is read from the order of
// the collection's certificate statuses, which is display order exactly as the conditions' is.

/** One stored row of a ladder: from this value, this certificate status. */
export interface CertStepRow {
  /** In the collection's base currency. */
  minValue: number;
  certificateStatusId: string;
}

/** One step of the ladder: a threshold and the statuses asked for from it — any of them. */
export interface LadderStep {
  minValue: number;
  certificateStatusIds: string[];
}

/** The ladder's steps, lowest threshold first; rows sharing a value are one step. */
export function ladderSteps(rows: readonly CertStepRow[]): LadderStep[] {
  const byValue = new Map<number, string[]>();
  for (const row of rows) {
    const statuses = byValue.get(row.minValue);
    if (!statuses) byValue.set(row.minValue, [row.certificateStatusId]);
    else if (!statuses.includes(row.certificateStatusId)) statuses.push(row.certificateStatusId);
  }
  return [...byValue.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minValue, certificateStatusIds]) => ({ minValue, certificateStatusIds }));
}

/**
 * The step a value reaches: the highest one whose threshold the value is at or above — *from* a
 * value includes it. Null below the lowest threshold, where nothing is required.
 */
export function stepReached(rows: readonly CertStepRow[], value: number): LadderStep | null {
  let reached: LadderStep | null = null;
  for (const step of ladderSteps(rows)) {
    if (value >= step.minValue) reached = step;
  }
  return reached;
}

/** The statuses that meet a step: its own and those of every higher step — a stronger certificate
 *  satisfies the weaker requirements. A status on no step is in none of these lists. */
export function statusesMeeting(rows: readonly CertStepRow[], step: LadderStep): string[] {
  const out: string[] = [];
  for (const other of ladderSteps(rows)) {
    if (other.minValue < step.minValue) continue;
    for (const id of other.certificateStatusIds) if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** What a goal's ladder asks of one copy, and whether the copy answers it. */
export type CertificateRequirement =
  /** Nothing is required: the goal has no ladder, or the value is below its lowest threshold. */
  | { kind: "none" }
  /** The ladder could ask for something, but the stamp has no value in this condition to compare
   *  with a threshold. Stated as itself — never read as a value of zero. */
  | { kind: "not_checked" }
  | {
      kind: "required";
      /** The step the value reaches — what the goal asks for *from* which value. */
      step: LadderStep;
      /** Every status that answers it: the step's own and those of the higher steps. */
      acceptedStatusIds: string[];
      /** Whether the copy's certificate status is one of them. No certificate never is. */
      met: boolean;
    };

/**
 * The requirement for a copy whose stamp is worth `value` in the copy's condition, and whether the
 * copy's certificate status meets it.
 *
 * - A status from the step reached **or a higher one** meets it.
 * - A status that is on no step of the ladder meets nothing, and neither does no certificate.
 * - Below the lowest threshold nothing is required.
 * - No value reads *not checked*.
 */
export function certificateRequirement(
  rows: readonly CertStepRow[],
  value: number | null,
  certificateStatusId: string | null
): CertificateRequirement {
  if (rows.length === 0) return { kind: "none" };
  if (value === null) return { kind: "not_checked" };
  const step = stepReached(rows, value);
  if (!step) return { kind: "none" };
  const acceptedStatusIds = statusesMeeting(rows, step);
  return {
    kind: "required",
    step,
    acceptedStatusIds,
    met: certificateStatusId !== null && acceptedStatusIds.includes(certificateStatusId),
  };
}

// ── What an editor hands in ──────────────────────────────────────────────────

/** A step as the goal editor states it. */
export interface LadderStepInput {
  minValue: number;
  certificateStatusIds: readonly string[];
}

/** Why a ladder handed in cannot be stored. */
export class LadderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LadderError";
  }
}

/** The largest threshold the column holds (`DECIMAL(10,2)`). */
const MAX_THRESHOLD = 99_999_999.99;

/**
 * The rows to store for a ladder handed in as steps: one per (threshold, status), thresholds to
 * two decimals.
 *
 * - A threshold is an amount of zero or more; a step names at least one status.
 * - Two steps on one threshold are one step, and a status named twice on it is stored once.
 * - A status may sit on several steps — *from 200 a guarantee or a photo certificate, from 1,000 a
 *   photo certificate* — since the higher step already answers the lower ones either way.
 */
export function normalizeLadder(steps: readonly LadderStepInput[]): CertStepRow[] {
  const rows: CertStepRow[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    if (!Number.isFinite(step.minValue) || step.minValue < 0 || step.minValue > MAX_THRESHOLD) {
      throw new LadderError("A certificate threshold must be an amount of zero or more.");
    }
    if (step.certificateStatusIds.length === 0) {
      throw new LadderError("A certificate threshold needs at least one certificate status.");
    }
    const minValue = Math.round(step.minValue * 100) / 100;
    for (const certificateStatusId of step.certificateStatusIds) {
      const key = `${minValue}|${certificateStatusId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ minValue, certificateStatusId });
    }
  }
  return rows.sort((a, b) => a.minValue - b.minValue);
}
