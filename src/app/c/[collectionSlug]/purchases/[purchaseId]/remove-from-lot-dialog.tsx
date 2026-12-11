"use client";

import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogFooter,
  DialogPrimaryButton,
} from "@/app/dialog-shell";
import type { MoveLotRefusal } from "./move-to-lot-dialog";

/**
 * *Remove from lot…* for the ticked copies (#3010) — the row menu's *Remove from lot*, for many.
 *
 * Copies on a purchase exist only to populate its lots, so removing one **deletes** it; the dialog
 * says so, with the count, and asks once. A partial outcome stays on screen, as *Move to lot…*'s
 * does: the removed copies are gone from the list behind, and the dialog names the ones that were
 * not removed and why, with nothing left to do but close it.
 */
export function RemoveFromLotDialog({
  count,
  isPending,
  error,
  refusals,
  onClose,
  onConfirm,
}: {
  count: number;
  isPending: boolean;
  error?: string;
  /** Set once a removal has landed with refusals; the dialog then reports and only closes. */
  refusals: MoveLotRefusal[] | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const noun = count === 1 ? "copy" : "copies";

  if (refusals) {
    return (
      <DialogShell title="Remove from lot" onClose={onClose} maxWidth="32rem">
        <DialogBody>
          <p style={{ marginTop: 0, fontSize: "0.875rem" }}>
            {refusals.length} {refusals.length === 1 ? "copy was" : "copies were"} not removed:
          </p>
          <ul style={{ margin: 0, paddingLeft: "1.25rem", fontSize: "0.8125rem" }}>
            {refusals.map((r, i) => (
              <li key={i} style={{ marginBottom: "0.25rem" }}>
                <strong>{r.copy}</strong> — {r.reason}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter error={error}>
          <DialogPrimaryButton type="button" onClick={onClose}>
            Close
          </DialogPrimaryButton>
        </DialogFooter>
      </DialogShell>
    );
  }

  return (
    <DialogShell title="Remove from lot" onClose={onClose} maxWidth="32rem">
      <DialogBody>
        <p style={{ margin: 0, fontSize: "0.9375rem", lineHeight: 1.6 }}>
          This removes {count} {noun} from {count === 1 ? "its lot" : "their lots"} and{" "}
          <strong>deletes {count === 1 ? "it" : "them"}</strong>: a copy on a purchase exists only
          to fill its lot. This cannot be undone.
        </p>
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Removing…" : `Delete ${count} ${noun}`}
        variant="destructive"
        onCancel={onClose}
        onAction={onConfirm}
        disabled={isPending || count === 0}
        cancelDisabled={isPending}
        error={error}
      />
    </DialogShell>
  );
}
