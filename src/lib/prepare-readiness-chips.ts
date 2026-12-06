// A Prepare row's reasons as **chips** (#2810): a short label each, the full sentence in its hover.
// The owner asked for the row to be read at a glance rather than in sentences (2026-12-06), so the
// row draws these and nothing about *what* stands in the way is decided here — the reasons are the
// ready gate's (#418), the same ones the offer screen's Mark ready is disabled on.

import { isCoverReadinessBlocker, isPhotoReadinessBlocker, type ReadyBlocker } from "./offer-photo-readiness";

export type PrepareChipTone = "warning" | "success" | "muted";

export interface PrepareChip {
  key: string;
  kind: "no-price" | "unlinked" | "covers" | "blocker" | "photos" | "ready";
  label: string;
  /** The full sentence, for the chip's hover. */
  hint: string;
  tone: PrepareChipTone;
  /** How many stamps are unlinked or photos unchecked — what *Link all* and the cover walk act on. */
  count?: number;
}

export function prepareReadinessChips(input: {
  priced: boolean;
  auction: boolean;
  readyBlockers: readonly ReadyBlocker[];
  /** The offer waits for its photos before turning Ready (#1893) — its own chip says so. */
  readyAfterPhotos: boolean;
}): PrepareChip[] {
  const chips: PrepareChip[] = [];
  if (!input.priced) {
    chips.push({
      key: "no-price",
      kind: "no-price",
      label: input.auction ? "No starting price" : "No price",
      hint: input.auction ? "No starting price yet — type one in the field on the right." : "No price yet — type one in the field on the right.",
      tone: "warning",
    });
  }
  const reasons = input.readyBlockers.filter((b) => !isPhotoReadinessBlocker(b));
  const unlinked = reasons.find((b) => b.code === "missing-catalog-id");
  if (unlinked) {
    const count = Math.max(unlinked.stampIds.length, unlinked.subjects.length, 1);
    chips.push({
      key: "unlinked",
      kind: "unlinked",
      label: `${count} unlinked`,
      hint: unlinked.message,
      tone: "warning",
      count,
    });
  }
  const covers = reasons.find(isCoverReadinessBlocker);
  if (covers) {
    chips.push({
      key: "covers",
      kind: "covers",
      label: `Covers ${covers.count}`,
      hint: `${covers.title}. Go through them here — cover what must not show, or mark nothing to cover.`,
      tone: "warning",
      count: covers.count,
    });
  }
  reasons
    .filter((b) => b !== unlinked && !isCoverReadinessBlocker(b))
    .forEach((b, i) =>
      chips.push({
        key: `${b.code}-${i}`,
        kind: "blocker",
        label: b.title,
        hint: b.message,
        tone: "warning",
      })
    );
  if (input.readyBlockers.some(isPhotoReadinessBlocker) && !input.readyAfterPhotos) {
    chips.push({
      key: "photos",
      kind: "photos",
      label: "Photos on Mark ready",
      hint: "The listing photos are missing or out of date. Mark ready generates them first, and the offer turns ready once they are done.",
      tone: "muted",
    });
  }
  if (input.priced && reasons.length === 0 && !input.readyAfterPhotos) {
    chips.push({ key: "ready", kind: "ready", label: "Ready to mark", hint: "Nothing stands in the way — it can be marked ready.", tone: "success" });
  }
  return chips;
}
