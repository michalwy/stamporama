/**
 * The *to review* marker on copies the agent API adds to a purchase lot or corrects there (#2551),
 * or edits and files anywhere in the collection (#2985) — the pure half. It is #1626's marker on one more record: the same three columns as an auction lot's,
 * accumulated by the same `nextApiReview` and put into words by the same `describeApiReview`, so a
 * copy, a lot and a sale written by the assistant all read alike. Nothing here writes.
 *
 * Set by `lot-copies-api.ts` and `copy-edits-api.ts` in the write's own transaction; cleared only by
 * the collector's *Confirm* (`confirmCopyApiReviews`) — on the copy's own page, from the Copies
 * list's selection, or on the purchase's screen. Editing the copy in the app does not clear it —
 * reviewing is a deliberate act, as on every other marked record.
 */
import {
  describeApiReview,
  readApiReviewMark,
  type ApiReviewMark,
  type StoredApiReview,
} from "./auction-review";

/** What a copy's corrected fields are called in the marker's hint. */
export const COPY_REVIEW_FIELD_LABEL: Record<string, string> = {
  stamp: "stamp",
  condition: "condition",
  format: "format",
  // The copy edits and filing of #2985.
  notes: "notes",
  inCollection: "in collection",
  forSale: "for sale",
  forTrade: "for trade",
  tags: "tags",
  location: "location",
  ref: "ref",
};

/** The fields an API write on a copy can change: a lot copy's correction (#2551) names the first
 *  three, a copy edit or filing (#2985) the rest and `condition`. */
export const COPY_REVIEW_FIELDS = [
  "stamp",
  "condition",
  "format",
  "notes",
  "inCollection",
  "forSale",
  "forTrade",
  "tags",
  "location",
  "ref",
] as const;
export type CopyReviewField = (typeof COPY_REVIEW_FIELDS)[number];

/** The stored columns as a copy's read model carries them: null when there is nothing to review. */
export function readCopyApiReview(row: StoredApiReview): ApiReviewMark | null {
  return readApiReviewMark(row);
}

/** The chip's hint on a copy: what the API did, when it last wrote, and where it is confirmed. */
export function describeCopyApiReview(mark: ApiReviewMark, formatAt: (iso: string) => string): string {
  return `${describeApiReview(mark, COPY_REVIEW_FIELD_LABEL, formatAt)} Confirm it on the copy's page or from the Copies list.`;
}

/** The lot header's count chip hint. */
export function describeLotCopiesToReview(count: number): string {
  return `${count === 1 ? "1 copy of this lot was" : `${count} copies of this lot were`} added or corrected through the agent API and not yet confirmed.`;
}
