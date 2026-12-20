"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { issueLabel } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import type { ScanTileData } from "@/lib/scan-sheets";
import type { IssueListItem } from "@/lib/issues";
import { runTileAiPicks } from "@/lib/ai-suggestions/run-placements";
import {
  aiRunGroups,
  aiSetChecklists,
  aiSetCountText,
  type AiGroupTile,
  type AiRunGroup,
  type AiRunGroups,
} from "@/lib/ai-suggestions/run-groups";

/**
 * The card's **sets band** (#3412): the sets the AI's reads already make on a card, one row each,
 * and *Identify as the set…* opening the run on that set's checklist with every tile placed by the
 * AI (#3411). Worked out from the shortlists the tiles carry (`aiRunGroups`) — nothing is asked of
 * the AI — plus one read of the sets' issues and their checklists, for the names and the checklist
 * choice.
 */

/** Where a group of the band opens. */
export type AiGroupTarget =
  | { kind: "checklist"; checklistId: string; issue: IssueListItem }
  | { kind: "picker" }
  | { kind: "one-stamp"; stampId: string; label: string };

/** A card's waiting tiles as the band groups them: each with its read's first row. */
export function aiGroupTilesOf(tiles: readonly ScanTileData[]): AiGroupTile[] {
  return tiles
    .filter((t) => t.state === "unidentified" && t.frontBox != null)
    .map((t) => {
      const first = runTileAiPicks(t.candidates)[0] ?? null;
      return {
        tileId: t.id,
        position: t.position,
        first: first
          ? {
              stampId: first.stampId,
              issueId: first.issueId,
              likelihood: first.likelihood,
              label: first.label,
            }
          : null,
      };
    });
}

const VIOLET = "var(--color-tag-violet)";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The header chip that opens the band: *✦ 4 sets on this card ▾*. */
export function AiSetsChip({
  text,
  open,
  onToggle,
}: {
  text: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        padding: "0.05rem 0.45rem",
        borderRadius: "999px",
        border: "1px solid var(--color-tag-violet-border)",
        background: open ? "var(--color-tag-violet-soft)" : "transparent",
        color: VIOLET,
        font: "inherit",
        fontSize: "0.75rem",
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: "pointer",
      }}
    >
      <Icon name="aiSuggestion" size="sm" />
      {text}
      <Icon name={open ? "collapse" : "expand"} size="xs" />
    </button>
  );
}

/** The band under the card's header. */
export function AiSetsBand({
  collectionId,
  tiles,
  grouped,
  busy,
  onIdentify,
  onHover,
}: {
  collectionId: string;
  /** The card's tiles — the thumbnails are read off them. */
  tiles: readonly ScanTileData[];
  grouped: AiRunGroups;
  busy: boolean;
  /** Null where nothing can be identified: the band only shows the groups. */
  onIdentify: ((tileIds: string[], target: AiGroupTarget) => void) | null;
  /** The tiles of the row under the pointer, outlined on the grid — null when it leaves. */
  onHover: (tileIds: readonly string[] | null) => void;
}) {
  const issueIds = [
    ...new Set(
      grouped.groups.flatMap((g) => (g.kind === "set" ? [g.issueId] : [])),
    ),
  ].sort();
  const issues = useQuery({
    queryKey: ["checklists", collectionId, "aiSets", issueIds] as const,
    queryFn: async () => {
      const { getAiSetIssuesAction } = await import("@/app/actions/checklists");
      return getAiSetIssuesAction(collectionId, issueIds);
    },
    enabled: issueIds.length > 0,
  });
  const tileById = new Map(tiles.map((t) => [t.id, t]));
  const setCount = grouped.groups.filter((g) => g.kind === "set").length;
  const groupedTiles = grouped.groups.reduce((n, g) => n + g.tileIds.length, 0);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-tag-violet-border)",
        background: "var(--color-bg-elevated)",
      }}
      onMouseLeave={() => onHover(null)}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: "0.5rem",
          flexWrap: "wrap",
          padding: "0.375rem 0.625rem",
          borderBottom: "1px solid var(--color-border)",
          fontSize: "0.8125rem",
        }}
      >
        <strong style={{ color: VIOLET }}>
          <Icon name="aiSuggestion" size="sm" /> Sets on this card
        </strong>
        <span style={{ color: "var(--color-text-muted)" }}>
          from the AI&rsquo;s first suggestion on each tile · you still check
          every tile before anything is created
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ color: "var(--color-text-muted)", fontSize: "0.75rem" }}>
          {setCount} {setCount === 1 ? "set" : "sets"} · {groupedTiles}{" "}
          {groupedTiles === 1 ? "tile" : "tiles"}
          {grouped.alone.length > 0 &&
            ` · ${grouped.alone.length} on ${grouped.alone.length === 1 ? "its" : "their"} own`}
          {grouped.unanswered > 0 &&
            ` · ${grouped.unanswered} without an answer`}
        </span>
      </div>
      {grouped.groups.map((group, i) => (
        <AiGroupRow
          key={
            group.kind === "set"
              ? `set:${group.issueId}`
              : `stamp:${group.stampId}`
          }
          letter={LETTERS[i] ?? "·"}
          collectionId={collectionId}
          group={group}
          tiles={group.tileIds.flatMap((id) => tileById.get(id) ?? [])}
          issue={
            group.kind === "set"
              ? (issues.data?.find((x) => x.issue.id === group.issueId) ?? null)
              : null
          }
          loading={group.kind === "set" && issues.isLoading}
          busy={busy}
          onIdentify={onIdentify}
          onHover={onHover}
        />
      ))}
      {grouped.alone.length > 0 && (
        <div style={ROW_STYLE} onMouseEnter={() => onHover(grouped.alone)}>
          <span
            style={{ ...LETTER_STYLE, background: "var(--color-text-muted)" }}
          >
            ·
          </span>
          <span style={{ flex: "0 0 16rem", minWidth: 0 }}>
            <strong>
              {grouped.alone.length}{" "}
              {grouped.alone.length === 1 ? "tile" : "tiles"} on{" "}
              {grouped.alone.length === 1 ? "its" : "their"} own
            </strong>
            <span
              style={{
                display: "block",
                color: "var(--color-text-muted)",
                fontSize: "0.75rem",
              }}
            >
              the only tile of {grouped.alone.length === 1 ? "its" : "each"}{" "}
              issue — open {grouped.alone.length === 1 ? "it" : "them"} as usual
            </span>
          </span>
          <Thumbs
            collectionId={collectionId}
            tiles={grouped.alone.flatMap((id) => tileById.get(id) ?? [])}
          />
          <span style={{ flex: 1 }} />
          <span
            style={{ color: "var(--color-text-muted)", fontSize: "0.75rem" }}
          >
            no set to make
          </span>
        </div>
      )}
    </div>
  );
}

const ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.625rem",
  padding: "0.375rem 0.625rem",
  borderTop: "1px solid var(--color-border)",
  fontSize: "0.8125rem",
};

const LETTER_STYLE: React.CSSProperties = {
  flexShrink: 0,
  width: "1.375rem",
  height: "1.375rem",
  borderRadius: "0.25rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  color: "var(--color-text-inverse, #fff)",
  background: VIOLET,
  fontSize: "0.75rem",
  fontWeight: 600,
};

function AiGroupRow({
  letter,
  collectionId,
  group,
  tiles,
  issue,
  loading,
  busy,
  onIdentify,
  onHover,
}: {
  letter: string;
  collectionId: string;
  group: AiRunGroup;
  tiles: readonly ScanTileData[];
  issue: {
    issue: IssueListItem;
    checklists: { id: string; name: string; stampIds: string[] }[];
  } | null;
  loading: boolean;
  busy: boolean;
  onIdentify: ((tileIds: string[], target: AiGroupTarget) => void) | null;
  onHover: (tileIds: readonly string[] | null) => void;
}) {
  /** The checklist the collector switched to, over the one with most of the AI's stamps. */
  const [picked, setPicked] = useState<string | null>(null);
  const choice =
    group.kind === "set" && issue
      ? aiSetChecklists(group.stampIds, issue.checklists)
      : null;
  const checklistId =
    picked && choice?.options.some((o) => o.id === picked)
      ? picked
      : (choice?.chosenId ?? null);
  const chosen = choice?.options.find((o) => o.id === checklistId) ?? null;

  let title: string;
  let detail: React.ReactNode;
  let counts: string;
  let target: AiGroupTarget | null;
  let action: string;
  if (group.kind === "one-stamp") {
    title = `×${group.tileIds.length} one stamp`;
    detail = group.label;
    counts = `${group.tileIds.length} tiles → the same stamp`;
    target = { kind: "one-stamp", stampId: group.stampId, label: group.label };
    action = "Identify as one stamp…";
  } else {
    title = issue
      ? issueLabel(issue.issue.name, issue.issue.year)
      : loading
        ? "Reading the issue…"
        : "An issue";
    action = "Identify as the set…";
    counts = aiSetCountText(group, chosen);
    if (!issue) {
      detail = null;
      target = loading ? null : { kind: "picker" };
    } else if (!choice || choice.chosenId === null) {
      detail = "no checklist holds these stamps — the checklist picker opens";
      target = { kind: "picker" };
    } else {
      detail =
        choice.options.length > 1 ? (
          <>
            checklist{" "}
            <select
              value={checklistId ?? ""}
              onChange={(e) => setPicked(e.target.value)}
              disabled={busy}
              aria-label="Checklist the set opens on"
              style={{ font: "inherit", fontSize: "0.75rem" }}
            >
              {choice.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.picked} of {o.size})
                </option>
              ))}
            </select>
          </>
        ) : (
          <>checklist {chosen?.name}</>
        );
      target = checklistId
        ? { kind: "checklist", checklistId, issue: issue.issue }
        : { kind: "picker" };
    }
  }

  return (
    <div style={ROW_STYLE} onMouseEnter={() => onHover(group.tileIds)}>
      <span style={LETTER_STYLE}>{letter}</span>
      <span style={{ flex: "0 0 16rem", minWidth: 0 }}>
        <strong
          style={{
            display: "block",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {title}
        </strong>
        {detail && (
          <span
            style={{
              display: "block",
              color: "var(--color-text-muted)",
              fontSize: "0.75rem",
            }}
          >
            {detail}
          </span>
        )}
      </span>
      <Thumbs collectionId={collectionId} tiles={tiles} />
      <span style={{ flex: 1 }} />
      <span style={{ flexShrink: 0, fontSize: "0.75rem", textAlign: "right" }}>
        <span style={{ display: "block" }}>{counts}</span>
        <span style={{ display: "block", color: VIOLET }}>
          ✦ {group.mostLikely} most likely
          {group.mostLikely < group.tileIds.length && (
            <span style={{ color: "var(--color-warning)" }}>
              {" "}
              · {group.tileIds.length - group.mostLikely} to check
            </span>
          )}
        </span>
      </span>
      {onIdentify && (
        <Tooltip content="Ticks these tiles and opens the run with each tile on the stamp the AI put first. Nothing is created until you press Identify.">
          <DialogSecondaryButton
            disabled={busy || target === null}
            onClick={() => target && onIdentify(group.tileIds, target)}
            style={{
              flexShrink: 0,
              color: VIOLET,
              borderColor: "var(--color-tag-violet-border)",
            }}
          >
            {action}
          </DialogSecondaryButton>
        </Tooltip>
      )}
    </div>
  );
}

/** The group's tiles, small, in card order. */
function Thumbs({
  collectionId,
  tiles,
}: {
  collectionId: string;
  tiles: readonly ScanTileData[];
}) {
  const shown = tiles.slice(0, 14);
  return (
    <span
      style={{
        display: "inline-flex",
        gap: "0.2rem",
        flexShrink: 1,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {shown.map((t) =>
        t.frontPhotoId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={t.id}
            src={`/api/collections/${collectionId}/photos/${t.frontPhotoId}/thumb`}
            alt={`Tile ${t.position + 1}`}
            style={{
              height: "2.25rem",
              width: "auto",
              borderRadius: "0.125rem",
              border: "1px solid var(--color-border)",
            }}
          />
        ) : null,
      )}
      {tiles.length > shown.length && (
        <span
          style={{
            alignSelf: "center",
            color: "var(--color-text-muted)",
            fontSize: "0.75rem",
          }}
        >
          +{tiles.length - shown.length}
        </span>
      )}
    </span>
  );
}

/** The groups a card's tiles make — re-exported so the card reads one module. */
export function aiGroupsOf(tiles: readonly ScanTileData[]): AiRunGroups {
  return aiRunGroups(aiGroupTilesOf(tiles));
}
