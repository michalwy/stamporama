"use client";

import { useState, useTransition } from "react";
import { DialogBody, DialogFooter, DialogSecondaryButton, DialogShell } from "@/app/dialog-shell";
import { resolveTileMarkFlagAction } from "@/app/actions/scans";
import { useInvalidateScans } from "@/app/c/[collectionSlug]/shared/use-scans-query";
import type { ScanTileData } from "@/lib/scan-sheets";
import { markCheckText, type TileMarkCheck } from "@/lib/tile-mark-check";

/** One row of the list: a tile whose mark the check flags, and the card it is on. */
export interface MarkMistakeRow {
  tile: ScanTileData & { markCheck: TileMarkCheck };
  /** The card's name, said on each row when the list spans several cards. */
  card: string | null;
}

/** The colours a row's edge and a chip take for each level. */
export const MARK_CHECK_TONE = {
  red: { border: "var(--color-error)", soft: "var(--color-error-soft)", ink: "var(--color-error)" },
  amber: { border: "var(--color-warning-border)", soft: "var(--color-warning-soft)", ink: "var(--color-warning)" },
} as const;

/**
 * **Likely mark mistakes** (#3426): every tile of a card — or of every card — whose condition mark
 * contradicts what the AI saw, red first. Each row answers itself: *Change to* a condition of the
 * collector's own that fits what was seen (one button per fitting condition), *Mark is right*
 * (kept on the tile, so the same traits are never raised on it again), or *Show* (the tile's own
 * dialog, to look at the piece). Nothing here asks the AI anything.
 */
export function MarkMistakesDialog({
  collectionId,
  title,
  rows,
  onShow,
  onClose,
}: {
  collectionId: string;
  title: string;
  rows: readonly MarkMistakeRow[];
  onShow: (tileId: string) => void;
  onClose: () => void;
}) {
  const { invalidateScans } = useInvalidateScans();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const sorted = [...rows].sort(
    (a, b) => rank(a.tile.markCheck) - rank(b.tile.markCheck)
  );

  const answer = (
    tile: MarkMistakeRow["tile"],
    how: { changeTo: string } | { keep: string[] }
  ) => {
    setError(null);
    startTransition(async () => {
      const red = tile.markCheck.level === "red";
      const result = await resolveTileMarkFlagAction(collectionId, tile.id, { ...how, red });
      if (result.status === "error") setError(result.message);
      await invalidateScans(collectionId);
    });
  };

  return (
    <DialogShell title={title} onClose={onClose} maxWidth="44rem">
      <DialogBody>
        {sorted.length === 0 ? (
          <p style={{ margin: 0, color: "var(--color-text-muted)" }}>
            No likely mark mistakes left.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {sorted.map(({ tile, card }) => (
              <MistakeRow
                key={tile.id}
                collectionId={collectionId}
                tile={tile}
                card={card}
                busy={pending}
                onChange={(conditionId) => answer(tile, { changeTo: conditionId })}
                onKeep={() => answer(tile, { keep: tile.markCheck.flags.map((f) => f.trait) })}
                onShow={() => onShow(tile.id)}
              />
            ))}
          </div>
        )}
        <p style={{ margin: "0.75rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          “Change to” offers your conditions that fit what is seen. “Mark is right” is kept on the
          tile, and the same trait is not raised on it again.
        </p>
      </DialogBody>
      <DialogFooter error={error}>
        <DialogSecondaryButton onClick={onClose}>Close</DialogSecondaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

function rank(check: TileMarkCheck): number {
  return check.level === "red" ? 0 : 1;
}

function MistakeRow({
  collectionId,
  tile,
  card,
  busy,
  onChange,
  onKeep,
  onShow,
}: {
  collectionId: string;
  tile: MarkMistakeRow["tile"];
  card: string | null;
  busy: boolean;
  onChange: (conditionId: string) => void;
  onKeep: () => void;
  onShow: () => void;
}) {
  const check = tile.markCheck;
  const tone = MARK_CHECK_TONE[check.level];
  const { sentences, notes } = markCheckText(check);
  return (
    <div
      data-testid="mark-mistake-row"
      style={{
        display: "flex",
        gap: "0.75rem",
        alignItems: "flex-start",
        border: "1px solid var(--color-border)",
        borderLeft: `4px solid ${tone.border}`,
        borderRadius: "0.375rem",
        padding: "0.6rem 0.75rem",
        background: tone.soft,
      }}
    >
      {tile.frontPhotoId && (
        // eslint-disable-next-line @next/next/no-img-element -- an authenticated photo route, as every tile picture
        <img
          src={`/api/collections/${collectionId}/photos/${tile.frontPhotoId}/thumb`}
          alt={`Tile ${tile.position + 1}`}
          style={{ height: "4.5rem", width: "auto", borderRadius: "0.125rem", flexShrink: 0 }}
        />
      )}
      {/* Text first, its answers on their own line beneath it (#3431): beside the text, the
          buttons squeezed it to a word per line and ran out of the dialog. */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: "0.8125rem" }}>
            {card ? `${card} · ` : ""}Tile {tile.position + 1} · marked {check.condition.abbreviation}
          </div>
          {sentences.map((s) => (
            <div key={s} style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
              {s}
            </div>
          ))}
          {notes.length > 0 && (
            <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", marginTop: "0.125rem" }}>
              {notes.join(" ")}
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
          {check.fits.slice(0, 3).map((c) => (
            <DialogSecondaryButton key={c.id} disabled={busy} onClick={() => onChange(c.id)}>
              Change to {c.abbreviation}
            </DialogSecondaryButton>
          ))}
          <DialogSecondaryButton disabled={busy} onClick={onKeep}>
            Mark is right
          </DialogSecondaryButton>
          <span style={{ flex: 1 }} />
          <DialogSecondaryButton onClick={onShow}>Show</DialogSecondaryButton>
        </div>
      </div>
    </div>
  );
}
