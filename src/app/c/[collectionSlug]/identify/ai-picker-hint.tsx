"use client";

import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { issueLabel } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import type { IssueListItem } from "@/lib/issues";
import { aiSetChecklists, aiTickedHint, aiTickedIsSet } from "@/lib/ai-suggestions/run-groups";
import type { IdentifiedPiece } from "../shared/tile-zoom-view";

const VIOLET = "var(--color-tag-violet)";

/**
 * The line on top of the checklist picker (#3413) when the tiles ticked by hand carry AI reads: the
 * issue most of them point at, and a button that opens the run on its checklist holding most of the
 * suggested stamps, each tile placed by the AI (#3411). Picking a checklist below works as always.
 * Nothing is asked of the AI. Null when fewer than two of the tiles agree on an issue.
 */
export function AiPickerHint({
  collectionId,
  pieces,
  onOpen,
  inDialog = false,
}: {
  collectionId: string;
  /** The ticked tiles, in the order ticked. */
  pieces: readonly IdentifiedPiece[];
  onOpen: (checklistId: string, issue: IssueListItem) => void;
  /** Drawn in the ticked tiles' dialog (#3420) rather than the checklist picker: only for a **set**
   * — the agreeing reads on two or more different stamps — since tiles the AI put on one stamp are
   * what that dialog identifies already, and it says so in the dialog's words. */
  inDialog?: boolean;
}) {
  const read0 = aiTickedHint(
    pieces.map((p) => {
      const first = p.ai?.[0] ?? null;
      return {
        tileId: p.tileId,
        position: p.position,
        first: first
          ? {
              stampId: first.stampId,
              issueId: first.issueId,
              likelihood: first.likelihood,
              label: first.label,
            }
          : null,
      };
    })
  );
  const hint = inDialog && read0 && !aiTickedIsSet(read0) ? null : read0;
  const issueId = hint?.issueId ?? null;
  const read = useQuery({
    queryKey: ["checklists", collectionId, "aiSets", issueId ? [issueId] : []] as const,
    queryFn: async () => {
      const { getAiSetIssuesAction } = await import("@/app/actions/checklists");
      return getAiSetIssuesAction(collectionId, issueId ? [issueId] : []);
    },
    enabled: issueId !== null,
  });
  if (!hint) return null;
  const found = read.data?.[0] ?? null;
  const choice = found ? aiSetChecklists(hint.stampIds, found.checklists) : null;
  const chosen = choice?.options.find((o) => o.id === choice.chosenId) ?? null;
  const shownOthers = hint.others.slice(0, 3);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        margin: "0 0 0.5rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-tag-violet-border)",
        background: "var(--color-tag-violet-soft)",
        fontSize: "0.8125rem",
        color: "var(--color-text-secondary)",
      }}
    >
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ color: VIOLET, fontWeight: 600 }}>
          <Icon name="aiSuggestion" size="sm" /> {hint.agree} of {hint.total} ticked tiles
        </span>{" "}
        look like{" "}
        <strong>
          {found ? issueLabel(found.issue.name, found.issue.year) : read.isLoading ? "…" : "one issue"}
        </strong>
        {inDialog && (
          <>
            {" "}
            — {hint.stampIds.length} different stamps, a set rather than one stamp
          </>
        )}
        {shownOthers.length > 0 && (
          <>
            {" "}
            — the rest:{" "}
            {shownOthers
              .map((o) => `tile ${o.position + 1} ${o.label ? `like ${o.label}` : "has no AI answer"}`)
              .join("; ")}
            {hint.others.length > shownOthers.length && `; ${hint.others.length - shownOthers.length} more`}
          </>
        )}
        {found && !chosen && <> — none of its checklists holds those stamps; pick one below.</>}
      </span>
      {found && chosen && (
        <DialogSecondaryButton
          onClick={() => onOpen(chosen.id, found.issue)}
          style={{ flexShrink: 0, color: VIOLET, borderColor: "var(--color-tag-violet-border)" }}
        >
          {inDialog ? `Identify as the set… (${chosen.name})` : `Its stamps, as the AI read them (${chosen.name})`}
        </DialogSecondaryButton>
      )}
    </div>
  );
}
