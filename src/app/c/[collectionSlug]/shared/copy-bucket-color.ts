import type { DeliveryState } from "@/lib/delivery-state";

/**
 * A copy bucket's colour as **bare text** — what the intake step's *you hold* line and the held
 * copies beside it tint their clauses with (#562).
 *
 * The four buckets (`COPY_BUCKETS`) are tinted **apart from each other**, and deliberately not
 * straight off `DELIVERY_STATE_META`. A delivery *chip* can wear `success` beside `accent` because
 * it also carries a soft background and a border, which is most of what separates them; as bare
 * text only the hue is left, and this app's green (`#15803d`) and teal (`#0f766e`) are near enough
 * to read as one colour. So the states keep their meanings and these are hues that survive being
 * text: neutral for what is filed, amber for what has landed and still needs sorting, blue for what
 * is moving, teal for what has only been paid for.
 *
 * Held is the plain one on purpose: having the stamp is the expected case, and colour is spent on
 * the buckets that are news. Colour is **per bucket, never per line** — `1 held · 1 in transit` is
 * two facts of which only the second is news.
 */
export const COPY_BUCKET_COLOR: Record<DeliveryState, string> = {
  delivered: "var(--color-text-secondary)",
  to_sort: "var(--color-warning)",
  in_transit: "var(--color-info)",
  ordered: "var(--color-accent)",
  // Never counted into a bucket — an unavailable copy is not one you have.
  not_delivered: "var(--color-text-muted)",
  damaged: "var(--color-text-muted)",
};
