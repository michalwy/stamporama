"use client";

import { useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { StampEditContext } from "@/app/actions/stamps";
import type { CatalogChipLabel } from "@/lib/area-vendor";
import { StampFormDialog } from "./stamp-form-dialog";
import { useInvalidateStampsAndIssues } from "./use-invalidate-stamps-and-issues";
import { useInvalidateInventory } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "./umbrella-prices-question";

/** What a save changed that the step drawing the pick shows: its numbers as chips and its name. */
export interface EditedPickedStamp {
  chips: CatalogChipLabel[];
  name: string | null;
}

/**
 * The shared stamp editor (#54/#243) opened over a picked stamp from a step that knows only its id
 * (#3112) — the Identify *Set condition* step, whose chips are where a wrong number is noticed.
 *
 * Returned as two pieces because they belong in different places: the **button** sits beside the
 * chips, inside the step's own `<form>`, and the **dialog** must be drawn outside it — React's
 * synthetic `submit` bubbles through the React tree, portal or not, so an editor drawn inside the
 * step's form would submit the step as well. The dialog is portalled to the body for the reason the
 * step's comparison is (#1207): the shell's panel is transformed and would crop a fixed overlay.
 *
 * Nothing on the step is touched while the editor is open, so the collector's answers survive it.
 * After a save the stamp is read again and `onSaved` hands the step its new chips and name.
 */
export function useEditPickedStamp({
  collectionId,
  stampId,
  disabled,
  onSaved,
}: {
  collectionId: string;
  stampId: string | null;
  disabled: boolean;
  onSaved: (edited: EditedPickedStamp) => void;
}): { button: ReactNode; dialog: ReactNode } {
  const [context, setContext] = useState<{ stampId: string; data: StampEditContext } | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [opening, startOpening] = useTransition();
  const [isPending, startSaving] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  const { invalidateList: invalidateInventory } = useInvalidateInventory();

  function open() {
    if (!stampId) return;
    setError(undefined);
    startOpening(async () => {
      const { getStampEditContextAction } = await import("@/app/actions/stamps");
      const data = await getStampEditContextAction(collectionId, stampId);
      setContext({ stampId, data });
    });
  }

  function close() {
    if (isPending) return;
    setContext(null);
    setError(undefined);
  }

  const button = stampId ? (
    <button
      type="button"
      onClick={open}
      disabled={disabled || opening}
      title="Edit this stamp's catalogue numbers, name, dates and prices"
      style={{
        padding: 0,
        border: "none",
        background: "none",
        font: "inherit",
        fontSize: "0.8125rem",
        color: "var(--color-accent)",
        cursor: disabled || opening ? "default" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {opening ? "Opening…" : "Edit stamp…"}
    </button>
  ) : null;

  const dialog =
    context && typeof document !== "undefined"
      ? createPortal(
          <StampFormDialog
            mode="edit"
            stampId={context.stampId}
            collectionId={collectionId}
            stamp={context.data.stamp}
            areaVendors={context.data.areaVendors}
            isPending={isPending}
            error={error}
            onClose={close}
            onSubmit={(fd) => {
              const id = context.stampId;
              setError(undefined);
              startSaving(async () => {
                const { updateStampWithCatalogAction, getStampEditContextAction } = await import(
                  "@/app/actions/stamps"
                );
                const r = await askUmbrella((answer) =>
                  updateStampWithCatalogAction(collectionId, id, withUmbrellaAnswer(fd, answer))
                );
                if (r.status === "error") {
                  setError(r.message);
                  return;
                }
                // A cancelled question (#1573) answers `idle`: nothing saved, the editor stays open.
                if (r.status !== "success") return;
                const fresh = await getStampEditContextAction(collectionId, id);
                setContext(null);
                onSaved({ chips: fresh.chips, name: fresh.stamp.name });
                void invalidateStampsAndIssues(collectionId);
                void invalidateInventory(collectionId);
              });
            }}
          />,
          document.body
        )
      : null;

  return { button, dialog };
}
