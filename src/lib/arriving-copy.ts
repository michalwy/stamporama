/**
 * A copy that has just been taken in — what `intakeStamps` and the writes built on it answer with,
 * one entry per copy created, in the order they were created.
 *
 * Pure and on its own, so the intake writes, the scan tiles and the agent API's lot copies name one
 * shape without importing each other's I/O.
 */
export interface ArrivingCopy {
  /** The created `Item`. */
  itemId: string;
  /** Internal copy number (#268) — `#00123` reads better than an id. */
  itemNo: number;
  stampId: string;
  /** Null for a piece (#2383), which has no condition. */
  conditionId: string | null;
  /** Null is *no certificate* (ADR-0006 §2). */
  certificateStatusId: string | null;
  /** Null is the single (ADR-0020). */
  formatId: string | null;
}
