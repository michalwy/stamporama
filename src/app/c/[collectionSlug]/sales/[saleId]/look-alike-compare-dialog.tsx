"use client";

import { useState } from "react";
import { DIALOG_MAX_HEIGHT, DIALOG_MAX_WIDTH, DialogFooter, DialogPrimaryButton, DialogShell } from "@/app/dialog-shell";
import {
  COPY_PICTURE_WHOLE,
  CopyPicture,
  type CopyPictureView,
} from "@/app/c/[collectionSlug]/shared/copy-picture";
import { formatItemNo } from "@/lib/item-number";
import type { PackingModeCopy } from "@/lib/sales/packing-mode-read";

/**
 * **The copy to pack beside one to leave** (#3734): the same stamp twice on one ref is told apart by its
 * postmark or its perforation, so both pictures turn and magnify together, on the same place.
 */
export function LookAlikeCompareDialog({
  collectionId,
  copy,
  other,
  onClose,
}: {
  collectionId: string;
  copy: PackingModeCopy;
  other: PackingModeCopy["lookAlikes"][number];
  onClose: () => void;
}) {
  const [view, setView] = useState<CopyPictureView>(COPY_PICTURE_WHOLE);
  const side = (heading: string, color: string, photos: PackingModeCopy["photos"]) => (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0, minHeight: 0 }}>
      <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color }}>{heading}</h3>
      <CopyPicture collectionId={collectionId} photos={photos} view={view} onView={setView} />
    </section>
  );
  return (
    <DialogShell
      title={`Which one to pack · ${copy.catalog}`}
      onClose={onClose}
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
          gridTemplateRows: "minmax(0, 1fr)",
          gap: "1.5rem",
          padding: "1.25rem 1.5rem",
        }}
      >
        {side(`Pack ${formatItemNo(copy.itemNo)}`, "var(--color-accent)", copy.photos)}
        {side(`Leave ${formatItemNo(other.itemNo)}`, "var(--color-text-secondary)", other.photos)}
      </div>
      <DialogFooter>
        <DialogPrimaryButton type="button" data-autofocus onClick={onClose}>
          Close
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}
