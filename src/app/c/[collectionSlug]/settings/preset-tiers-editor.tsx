"use client";

import { useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import type { StampConditionData } from "@/lib/conditions";
import { tagColorTokens } from "@/lib/tag-colors";
import {
  mergeTierUp,
  moveLine,
  moveTier,
  moveToNewTier,
  moveToTier,
  removeCondition,
  type PresetDraft,
} from "@/lib/condition-preset-edits";

// The ranking of a condition priority preset, edited by dragging (#3125): the collection's
// conditions into ordered tiers — a tier may hold several, of equal standing — and the *good
// enough* line between tiers. Every move is a pure function of `condition-preset-edits.ts`; this
// file only draws the draft and says which move a drop means.
//
// **Every drag has a button that does the same**, so the editor works from the keyboard and on a
// touch screen: a condition left out is added with a press, one on the list is taken off with its
// ×, a tier moves and merges with its own buttons, and the line steps up and down.

/** What is being dragged: one condition, or the line. */
type Dragged = { kind: "condition"; id: string } | { kind: "line" } | null;

const SECTION_LABEL: CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
};

const ICON_BUTTON: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "1.75rem",
  height: "1.75rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.375rem",
  background: "var(--color-bg)",
  color: "var(--color-text-secondary)",
  cursor: "pointer",
};

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        style={{ ...ICON_BUTTON, opacity: disabled ? 0.4 : 1, cursor: disabled ? "default" : "pointer" }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function PresetTiersEditor({
  conditions,
  draft,
  onChange,
}: {
  /** The conditions a copy can be in, in the dictionary's order — never a price column only. */
  conditions: readonly StampConditionData[];
  draft: PresetDraft;
  onChange: (next: PresetDraft) => void;
}) {
  const [dragged, setDragged] = useState<Dragged>(null);
  /** The drop target under the pointer, by its key — so it can light up. */
  const [over, setOver] = useState<string | null>(null);

  const byId = new Map(conditions.map((c) => [c.id, c]));
  const listed = new Set(draft.tiers.flat());
  const leftOut = conditions.filter((c) => !listed.has(c.id));

  function endDrag() {
    setDragged(null);
    setOver(null);
  }

  /** The props of a drop target: it takes what `accepts` says and runs `onDrop` with it. */
  function target(key: string, accepts: (d: NonNullable<Dragged>) => boolean, onDrop: (d: NonNullable<Dragged>) => void) {
    return {
      onDragOver: (e: DragEvent) => {
        if (!dragged || !accepts(dragged)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over !== key) setOver(key);
      },
      onDragLeave: () => {
        if (over === key) setOver(null);
      },
      onDrop: (e: DragEvent) => {
        if (!dragged || !accepts(dragged)) return;
        e.preventDefault();
        const d = dragged;
        endDrag();
        onDrop(d);
      },
    };
  }

  function chip(conditionId: string, onList: boolean) {
    const condition = byId.get(conditionId);
    if (!condition) return null;
    const tokens = tagColorTokens(condition.color);
    return (
      <span
        key={conditionId}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", condition.name);
          setDragged({ kind: "condition", id: conditionId });
        }}
        onDragEnd={endDrag}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.375rem",
          padding: "0.2rem 0.5rem",
          borderRadius: "0.375rem",
          border: `1px solid ${tokens.border}`,
          background: tokens.background,
          color: tokens.color,
          fontSize: "0.875rem",
          cursor: "grab",
          opacity: dragged?.kind === "condition" && dragged.id === conditionId ? 0.5 : 1,
        }}
      >
        <span style={{ fontFamily: "monospace", fontWeight: 600 }}>{condition.abbreviation}</span>
        <span>{condition.name}</span>
        {onList ? (
          <button
            type="button"
            aria-label={`Leave ${condition.name} out`}
            onClick={() => onChange(removeCondition(draft, conditionId))}
            style={{ display: "inline-flex", border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0 }}
          >
            <Icon name="close" size="sm" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Add ${condition.name} as the last tier`}
            onClick={() => onChange(moveToNewTier(draft, conditionId, draft.tiers.length, true))}
            style={{ display: "inline-flex", border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0 }}
          >
            <Icon name="add" size="sm" />
          </button>
        )}
      </span>
    );
  }

  /** The gap before tier `index`: a condition dropped here gets a tier of its own, the line moves here. */
  function gap(index: number, aboveLine: boolean) {
    const key = `gap-${index}-${aboveLine ? "a" : "b"}`;
    const lit = over === key;
    return (
      <div
        key={key}
        {...target(
          key,
          () => true,
          (d) =>
            onChange(
              d.kind === "line"
                ? moveLine(draft, index)
                : moveToNewTier(draft, d.id, index, aboveLine)
            )
        )}
        style={{
          height: dragged ? "1.25rem" : "0.375rem",
          borderRadius: "0.25rem",
          border: dragged ? `1px dashed ${lit ? "var(--color-accent)" : "var(--color-border)"}` : "none",
          background: lit ? "var(--color-accent-soft)" : "transparent",
          transition: "height 80ms",
        }}
      />
    );
  }

  const line = (
    <div
      key="line"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "Good enough");
        setDragged({ kind: "line" });
      }}
      onDragEnd={endDrag}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.125rem 0",
        cursor: "grab",
        opacity: dragged?.kind === "line" ? 0.5 : 1,
      }}
    >
      <span aria-hidden style={{ display: "inline-flex", color: "var(--color-accent)" }}>
        <Icon name="dragGrip" size="sm" />
      </span>
      <span style={{ flex: 1, height: 0, borderTop: "2px solid var(--color-accent)" }} />
      <span style={{ fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-accent)", whiteSpace: "nowrap" }}>
        Good enough above this line
      </span>
      <span style={{ flex: 1, height: 0, borderTop: "2px solid var(--color-accent)" }} />
      <IconButton label="Move the line up" onClick={() => onChange(moveLine(draft, draft.line - 1))} disabled={draft.line <= 1}>
        <Icon name="stepUp" size="sm" />
      </IconButton>
      <IconButton
        label="Move the line down"
        onClick={() => onChange(moveLine(draft, draft.line + 1))}
        disabled={draft.line >= draft.tiers.length}
      >
        <Icon name="stepDown" size="sm" />
      </IconButton>
    </div>
  );

  /** One tier, drawn: its number, its conditions and its buttons. */
  function tierRow(tier: string[], i: number) {
    const key = `tier-${i}`;
    const lit = over === key;
    return (
      <div
        key={key}
        {...target(
          key,
          (d) => d.kind === "condition",
          (d) => {
            if (d.kind === "condition") onChange(moveToTier(draft, d.id, i));
          }
        )}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          padding: "0.5rem 0.625rem",
          border: `1px solid ${lit ? "var(--color-accent)" : "var(--color-border)"}`,
          borderRadius: "0.5rem",
          background: lit ? "var(--color-accent-soft)" : "var(--color-bg)",
        }}
      >
        <span
          style={{
            flexShrink: 0,
            minWidth: "1.5rem",
            textAlign: "center",
            fontSize: "0.8125rem",
            fontWeight: 600,
            color: "var(--color-text-muted)",
          }}
        >
          {i + 1}
        </span>
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
          {tier.map((id) => chip(id, true))}
        </span>
        <span style={{ flexShrink: 0, display: "inline-flex", gap: "0.25rem" }}>
          <IconButton
            label="Merge with the tier above: equal standing"
            onClick={() => onChange(mergeTierUp(draft, i))}
            disabled={i === 0}
          >
            <Icon name="merge" size="sm" />
          </IconButton>
          <IconButton label="Move the tier up" onClick={() => onChange(moveTier(draft, i, -1))} disabled={i === 0}>
            <Icon name="stepUp" size="sm" />
          </IconButton>
          <IconButton
            label="Move the tier down"
            onClick={() => onChange(moveTier(draft, i, 1))}
            disabled={i === draft.tiers.length - 1}
          >
            <Icon name="stepDown" size="sm" />
          </IconButton>
        </span>
      </div>
    );
  }

  // The gaps, the tiers and the line in the order they are drawn: a gap before every tier and one
  // after the last, with the line — and the gap below it — where it stands.
  const rows = Array.from({ length: draft.tiers.length + 1 }, (_, i): ReactNode[] => {
    const tier = draft.tiers.at(i);
    return [
      gap(i, true),
      ...(i === draft.line && draft.tiers.length > 0 ? [line, gap(i, false)] : []),
      ...(tier ? [tierRow(tier, i)] : []),
    ];
  }).flat();

  const poolLit = over === "pool";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <div style={SECTION_LABEL}>Tiers, best first</div>
        <p style={{ margin: "0.25rem 0 0.5rem", fontSize: "0.8125rem", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
          Drag a condition onto a tier to give it equal standing with what is there, or between tiers
          for a tier of its own. A copy in a tier above the line is good enough; one below it is held
          while a better one is looked for.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
          {draft.tiers.length === 0 && !dragged ? (
            <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
              No tiers yet. Add the conditions below, the best one first.
            </p>
          ) : null}
          {rows}
        </div>
      </div>
      <div
        {...target(
          "pool",
          (d) => d.kind === "condition" && listed.has(d.id),
          (d) => {
            if (d.kind === "condition") onChange(removeCondition(draft, d.id));
          }
        )}
        style={{
          padding: "0.625rem",
          border: `1px dashed ${poolLit ? "var(--color-accent)" : "var(--color-border)"}`,
          borderRadius: "0.5rem",
          background: poolLit ? "var(--color-accent-soft)" : "transparent",
        }}
      >
        <div style={SECTION_LABEL}>Left out</div>
        <p style={{ margin: "0.25rem 0 0.5rem", fontSize: "0.8125rem", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
          {leftOut.length === 0
            ? "Every condition of the collection is on the list."
            : "Not on the list: a copy in one of these does not count for a goal that uses these priorities."}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
          {leftOut.map((c) => chip(c.id, false))}
        </div>
      </div>
    </div>
  );
}
