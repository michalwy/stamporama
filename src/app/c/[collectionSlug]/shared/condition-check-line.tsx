"use client";

import { useState, useTransition } from "react";
import { resolveTileMarkFlagAction } from "@/app/actions/scans";
import type { StampConditionData } from "@/lib/conditions";
import { markCheckText, tileMarkCheck, type CheckableCondition } from "@/lib/tile-mark-check";
import type { IdentifiedPiece } from "./tile-zoom-view";

/**
 * **The condition step's red line** (#3426): when the condition chosen in the identification
 * dialog contradicts what the AI saw on the piece, said under the field — the last moment before the
 * condition reaches the copy. It follows the field, so a condition changed here is checked too, and
 * it asks nothing of the AI: the piece's reads are already stored.
 *
 * *Change to* sets the field to a condition of the collector's that fits; *Mark is right* keeps it,
 * remembered on the tile so the same trait is not raised there again.
 */
export function ConditionCheckLine({
  collectionId,
  pieces,
  conditions,
  conditionId,
  onChange,
}: {
  collectionId: string;
  pieces: readonly IdentifiedPiece[] | undefined;
  conditions: readonly StampConditionData[];
  conditionId: string;
  onChange: (conditionId: string) => void;
}) {
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [, startTransition] = useTransition();
  if (!pieces || pieces.length === 0 || !conditionId) return null;
  const map = new Map<string, CheckableCondition>(
    conditions.map((c) => [c.id, { id: c.id, abbreviation: c.abbreviation, name: c.name, expectations: c.expectations }])
  );
  const flagged = pieces.flatMap((piece) => {
    const check = piece.conditionCheck
      ? tileMarkCheck(
          { state: "unidentified", mark: { conditionId }, conditionCheck: piece.conditionCheck },
          map,
          piece.conditionCheck.settings
        )
      : null;
    return check && !kept.has(`${piece.tileId}:${conditionId}`) ? [{ piece, check }] : [];
  });
  if (flagged.length === 0) return null;
  const several = pieces.length > 1;
  return (
    <div
      role="alert"
      data-testid="condition-check-line"
      style={{
        marginTop: "0.375rem",
        border: `1px solid ${flagged.some((f) => f.check.level === "red") ? "var(--color-error)" : "var(--color-warning-border)"}`,
        background: flagged.some((f) => f.check.level === "red") ? "var(--color-error-soft)" : "var(--color-warning-soft)",
        borderRadius: "0.3125rem",
        padding: "0.3rem 0.5rem",
        fontSize: "0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.25rem",
      }}
    >
      {flagged.map(({ piece, check }) => {
        const { sentences } = markCheckText(check);
        const fit = check.fits[0];
        return (
          <div key={piece.tileId}>
            <span aria-hidden>✦ </span>
            {several ? `Tile ${piece.position + 1}: ` : ""}
            {sentences.join(" ")}
            <span style={{ marginLeft: "0.5rem", whiteSpace: "nowrap" }}>
              {fit && (
                <button type="button" style={LINK} onClick={() => onChange(fit.id)}>
                  Change to {fit.abbreviation}
                </button>
              )}
              {fit && " · "}
              <button
                type="button"
                style={LINK}
                onClick={() => {
                  setKept((prev) => new Set(prev).add(`${piece.tileId}:${conditionId}`));
                  startTransition(async () => {
                    await resolveTileMarkFlagAction(collectionId, piece.tileId, {
                      keep: check.flags.map((f) => f.trait),
                      red: check.level === "red",
                    });
                  });
                }}
              >
                Mark is right
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

const LINK: React.CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  font: "inherit",
  color: "var(--color-accent)",
  textDecoration: "underline",
  cursor: "pointer",
};
