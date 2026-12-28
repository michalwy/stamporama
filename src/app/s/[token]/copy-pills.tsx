"use client";

import type { SaleSharePieceView } from "@/lib/sale-share-choice";
import type { SaleShareLabels } from "@/lib/sale-share-labels";

// The two per-copy pills of the buyer page, in a file of their own so that the copy columns
// (`copy-pieces`) and the viewer (`choice-viewer`) can both use them without importing each other
// (#3298).

/** *Variant not determined* (#3120): a dashed pill, quieter than a warning — it is a fact about the
 *  copy, not a fault. */
export function UnknownVariant({ labels }: { labels: SaleShareLabels }) {
  return <span className="ss-unk">? {labels.unknownVariant}</span>;
}

/** *Not found* (#3162) or *Damaged* (#3718): the copy is on the order and is not put in the parcel.
 *  Solid, in the error colours — louder than *Variant not determined*, because it is about what the
 *  buyer will receive. Nothing for a copy that is neither. */
export function LeftOutPill({
  piece,
  labels,
}: {
  piece: Pick<SaleSharePieceView, "missing" | "damaged">;
  labels: SaleShareLabels;
}) {
  if (!piece.missing && !piece.damaged) return null;
  return <span className="ss-miss">✕ {piece.missing ? labels.missingPill : labels.damagedPill}</span>;
}
