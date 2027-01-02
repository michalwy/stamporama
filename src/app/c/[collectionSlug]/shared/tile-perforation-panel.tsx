"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { useEscapeLayer } from "@/app/escape-stack";
import { Icon } from "@/app/icons";
import { THUMB_OBJECT_FIT, ThumbPreview } from "@/app/photo-viewer";
import { formatGaugeStep } from "@/lib/scan-measure";
import {
  parsePerforationCorrection,
  PERFORATION_CORRECTION_HINT,
  perforationText,
  perforationWords,
  type PerforationWords,
  type TilePerforation,
} from "@/lib/tile-perforation";
import {
  perforationGroups,
  perforationGroupsText,
  tilesStandingOut,
  type PerforationGroup,
} from "@/lib/tile-perforation-compare";
import { TextInput } from "./text-input";

// The perforation the app read off a tile, where the tile is identified (#3806): one value for the tile
// that is open, one each for several ticked ones, and a warning when those differ. The reading and its
// words are `tile-perforation.ts`; what differs is `tile-perforation-compare.ts`.
//
// Like a gauge measured by hand (#740), it says what was **seen**: nothing here picks a stamp or takes a
// tile out by itself. The collector's correction is kept on the tile and wins over the reading.

const PANEL: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.5rem",
  marginBottom: "0.875rem",
  padding: "0.5rem 0.75rem",
  borderRadius: "0.5rem",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-page)",
};

const LABEL: CSSProperties = { fontSize: "0.75rem", color: "var(--color-text-muted)" };

const LINK: CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  fontSize: "0.8125rem",
  color: "var(--color-action-primary)",
  whiteSpace: "nowrap",
};

function LinkButton({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ ...LINK, cursor: disabled ? "not-allowed" : "pointer" }}
    >
      {children}
    </button>
  );
}

const TONE: Record<PerforationWords["tone"], string> = {
  sure: "var(--color-text-primary)",
  rough: "var(--color-text-secondary)",
  none: "var(--color-text-muted)",
};

/** What the correction field opens on: the gauge just measured by hand, else the value as it stands
 * where that is one the field would take back. */
function correctionStart(perforation: TilePerforation, gauge: number | null): string {
  if (gauge !== null) return formatGaugeStep(gauge);
  const text = perforationText(perforation);
  return text !== null && parsePerforationCorrection(text) !== null ? text : "";
}

/** The field *Correct…* opens. Enter keeps it and Escape leaves the value as it was — the key is the
 * field's while it is open, not the dialog's. */
function CorrectionField({
  initial,
  disabled,
  onSave,
  onCancel,
}: {
  initial: string;
  disabled: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [refused, setRefused] = useState(false);
  useEscapeLayer(onCancel);
  const save = (typed: string) => {
    const value = parsePerforationCorrection(typed);
    if (value === null) setRefused(true);
    else onSave(value);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
        <TextInput
          autoFocus
          aria-label="Perforation"
          value={text}
          disabled={disabled}
          placeholder="11½ x 12"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setText(e.target.value);
            setRefused(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            save(e.currentTarget.value);
          }}
          style={{
            width: "12rem",
            padding: "0.3125rem 0.5rem",
            borderRadius: "0.375rem",
            border: "1px solid var(--color-border-strong)",
            background: "var(--color-bg-elevated)",
            color: "var(--color-text-primary)",
            font: "inherit",
            fontSize: "0.8125rem",
          }}
        />
        <DialogSecondaryButton onClick={() => save(text)} disabled={disabled}>
          Save
        </DialogSecondaryButton>
        <DialogSecondaryButton onClick={onCancel} disabled={disabled}>
          Cancel
        </DialogSecondaryButton>
      </div>
      <span style={{ fontSize: "0.75rem", color: refused ? "var(--color-error)" : "var(--color-text-muted)" }}>
        {PERFORATION_CORRECTION_HINT}
      </span>
    </div>
  );
}

/** One open tile's perforation, above everything it could be. */
export function TilePerforationPanel({
  perforation,
  gauge,
  disabled,
  onMeasure,
  onCorrect,
}: {
  perforation: TilePerforation;
  /** What the viewer's own Perforation tool reads right now (#740), which the correction takes up. */
  gauge: number | null;
  disabled: boolean;
  /** Put the viewer's Perforation tool down; absent where the picture cannot be measured. */
  onMeasure?: () => void;
  /** Keep the collector's own value on the tile, or with null go back to the reading. */
  onCorrect: (text: string | null) => void;
}) {
  const [correcting, setCorrecting] = useState(false);
  const words = perforationWords(perforation);
  return (
    <div style={PANEL}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.25rem 1rem" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <span style={LABEL}>Perforation</span>
          <strong
            style={{
              fontSize: words.tone === "none" ? "0.9375rem" : "1.25rem",
              lineHeight: 1.3,
              color: words.tone === "rough" ? "var(--color-warning)" : TONE[words.tone],
            }}
          >
            {words.value}
          </strong>
        </div>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
          {words.type && (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>{words.type}</span>
          )}
          <span style={LABEL}>{words.detail}</span>
        </div>
        {!correcting && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem 0.875rem" }}>
            {words.tone === "none" && gauge === null && onMeasure && (
              <LinkButton onClick={onMeasure} disabled={disabled}>
                Measure by hand
              </LinkButton>
            )}
            {perforation.kind === "corrected" && (
              <LinkButton onClick={() => onCorrect(null)} disabled={disabled}>
                Back to the scan&rsquo;s reading
              </LinkButton>
            )}
            <LinkButton onClick={() => setCorrecting(true)} disabled={disabled}>
              {gauge === null ? "Correct…" : `Keep the measured ${formatGaugeStep(gauge)}…`}
            </LinkButton>
          </div>
        )}
      </div>
      {correcting && (
        <CorrectionField
          // A gauge measured while the field is open is taken up by it.
          key={gauge === null ? "" : formatGaugeStep(gauge)}
          initial={correctionStart(perforation, gauge)}
          disabled={disabled}
          onSave={(text) => {
            setCorrecting(false);
            onCorrect(text);
          }}
          onCancel={() => setCorrecting(false)}
        />
      )}
    </div>
  );
}

/** Tiles taken for one stamp that have different perforations. Nothing when they do not. */
export function PerforationWarning({
  groups,
  nameOf,
}: {
  groups: readonly PerforationGroup[];
  /** The number a tile's row shows: `#2`. */
  nameOf: (tileId: string) => string;
}) {
  if (groups.length < 2) return null;
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        gap: "0.625rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-warning-border)",
        background: "var(--color-warning-soft)",
        fontSize: "0.8125rem",
        color: "var(--color-text-primary)",
      }}
    >
      <span style={{ color: "var(--color-warning)" }}>
        <Icon name="warning" size="md" />
      </span>
      <span style={{ minWidth: 0 }}>
        <strong style={{ display: "block" }}>These tiles have different perforations</strong>
        {perforationGroupsText(groups, nameOf)} They may be different variants of the stamp.
      </span>
    </div>
  );
}

/** Several ticked tiles: each one's perforation on its own row, under the warning when they differ. */
export function TilesPerforationPanel({
  tiles,
  disabled,
  onCorrect,
  onTakeOut,
}: {
  /** In the order they were ticked, which is the number each row shows. A tile with no front has
   * nothing read off it and is left out of the rows, its number with it. */
  tiles: readonly {
    id: string;
    front: { src: string; thumbSrc: string } | null;
    perforation: TilePerforation | null;
  }[];
  disabled: boolean;
  onCorrect: (tileId: string, text: string | null) => void;
  /** Untick one: it stays on the card, out of this identification. */
  onTakeOut: (tileId: string) => void;
}) {
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const rows = tiles.flatMap((t, i) => (t.perforation ? [{ ...t, perforation: t.perforation, number: i + 1 }] : []));
  if (rows.length === 0) return null;
  // Scans with no reading at all: the one reason, once, and not a list of it.
  if (rows.every((t) => t.perforation.kind === "unmeasured")) {
    const words = perforationWords(rows[0].perforation);
    return (
      <p style={{ ...LABEL, margin: "0 0 0.875rem" }}>
        Perforation: {words.value.toLowerCase()}, {words.detail}.
      </p>
    );
  }
  const groups = perforationGroups(rows);
  const standingOut = tilesStandingOut(groups);
  const numberOf = new Map(rows.map((t) => [t.id, `#${t.number}`]));
  return (
    <div style={PANEL}>
      <PerforationWarning groups={groups} nameOf={(id) => numberOf.get(id) ?? "?"} />
      <span style={LABEL}>Perforation</span>
      {/* A long run scrolls inside, so what the tiles could be stays in sight below. */}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", maxHeight: "16rem", overflowY: "auto" }}>
        {rows.map((t) => {
          const words = perforationWords(t.perforation);
          const out = standingOut.has(t.id);
          return (
            <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: "0.25rem", flexShrink: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.625rem", fontSize: "0.8125rem" }}>
                <strong style={{ width: "1.75rem", flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                  #{t.number}
                </strong>
                {t.front && (
                  <ThumbPreview
                    src={t.front.src}
                    thumbSrc={t.front.thumbSrc}
                    label={`#${t.number}`}
                    style={{ display: "block", flexShrink: 0 }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={t.front.thumbSrc}
                      alt={`#${t.number}`}
                      draggable={false}
                      style={{ display: "block", width: "2rem", height: "2rem", objectFit: THUMB_OBJECT_FIT }}
                    />
                  </ThumbPreview>
                )}
                <strong
                  style={{
                    minWidth: "6.5rem",
                    fontWeight: words.tone === "sure" ? 600 : 400,
                    color: out ? "var(--color-warning)" : TONE[words.tone],
                  }}
                >
                  {words.value}
                </strong>
                <span style={{ ...LABEL, flex: 1, minWidth: 0 }}>
                  {words.type ?? (words.tone === "sure" && t.perforation.kind === "gauge" ? "" : words.detail)}
                </span>
                {correctingId !== t.id && (
                  <>
                    {out && (
                      <LinkButton onClick={() => onTakeOut(t.id)} disabled={disabled}>
                        Take out of this run
                      </LinkButton>
                    )}
                    {t.perforation.kind === "corrected" && (
                      <LinkButton onClick={() => onCorrect(t.id, null)} disabled={disabled}>
                        Back to the reading
                      </LinkButton>
                    )}
                    <LinkButton onClick={() => setCorrectingId(t.id)} disabled={disabled}>
                      Correct…
                    </LinkButton>
                  </>
                )}
              </div>
              {correctingId === t.id && (
                <CorrectionField
                  initial={correctionStart(t.perforation, null)}
                  disabled={disabled}
                  onSave={(text) => {
                    setCorrectingId(null);
                    onCorrect(t.id, text);
                  }}
                  onCancel={() => setCorrectingId(null)}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
