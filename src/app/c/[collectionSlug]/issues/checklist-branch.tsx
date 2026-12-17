"use client";

import { useState } from "react";
import type { IssueChecklistTotals } from "@/lib/issues";
import type { TagColorTokens } from "@/lib/tag-colors";
import type { ChecklistHeadline } from "@/app/actions/checklists";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { CELL_GLYPH, cellBleedStyle } from "@/app/c/[collectionSlug]/shared/cell-target";
import {
  SET_COMPLETENESS_CHIP,
  SET_COMPLETENESS_CHIP_COMPLETE,
} from "@/app/c/[collectionSlug]/shared/chip-styles";
import { SpecialisedMark } from "@/app/c/[collectionSlug]/shared/specialised-checklists";
import { CatalogValueChip } from "./catalog-value-chip";

// One checklist of an expanded issue as a branch of the Issues list's tree (#1520): a heading that
// names it in its colour (#1519) with its stamp count, how complete it is and what it is worth by the
// catalogue (#2660), and under it — once opened — the stamps it lists. The stamps on none of the
// issue's checklists get a branch of the same shape, without the actions or a value: there is no
// checklist for them to act on or to price.
//
// The stamp picker draws an issue's checklists with the same branch (#1585). What sits at the end of
// the heading is the caller's: the list's `⋮` (`ChecklistBranchMenu`, in `checklist-branch-menu`), or
// the picker's own checklist presses — the picker is for choosing, so the list's menu is not brought
// over.

const HEADING: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  padding: "0.45rem 1rem 0.45rem 0.5rem",
  fontSize: "0.8125rem",
  borderBottom: "1px solid var(--color-border)",
};

const COUNT_TEXT: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

const OFF_CHECKLIST_TOKENS: TagColorTokens = {
  color: "var(--color-text-muted)",
  border: "var(--color-border)",
  background: "var(--color-bg-page)",
};

export function ChecklistBranch({
  checklist,
  stampCount,
  tokens,
  headline,
  open,
  onToggle,
  actions,
  children,
}: {
  /** The checklist, or null for the branch of stamps on none. */
  checklist: IssueChecklistTotals | null;
  /** Its stamp count as the issue's checklists state it — or, for the stamps on none, theirs. */
  stampCount: number;
  tokens: TagColorTokens | undefined;
  /** How complete it is, once read; absent for the stamps on none, which are no set. */
  headline: ChecklistHeadline | undefined;
  open: boolean;
  onToggle: () => void;
  /** What the heading ends on — the list's `⋮`, or the picker's checklist presses. */
  actions?: React.ReactNode;
  /** The branch's stamps, drawn only while it is open. */
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const tint = tokens ?? OFF_CHECKLIST_TOKENS;
  const name = checklist?.name ?? "Not on a checklist";
  const complete = !!headline && stampCount > 0 && headline.owned === stampCount;

  return (
    <>
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          ...HEADING,
          // The checklist's colour as the band the branch's heading sits on — what its stamp rows'
          // chips and the flat mode's filter chip wear, so the three read as one checklist.
          background: hovered ? "var(--color-bg-row-hover)" : tint.background,
          boxShadow: `inset 3px 0 0 ${tint.color}`,
          transition: "background 0.1s ease",
        }}
      >
        {/* The caret and the name are one toggle, run to the heading's full height and left edge
            (#1589); hovering it anywhere lights the caret. */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
          className="cell-target"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            flex: 1,
            minWidth: 0,
            alignSelf: "stretch",
            background: "none",
            border: "none",
            padding: 0,
            ...cellBleedStyle({ top: "0.45rem", bottom: "0.45rem", left: "0.5rem" }),
            cursor: "pointer",
            textAlign: "left",
            color: "inherit",
            fontSize: "inherit",
          }}
        >
          <span className="cell-target-glyph" style={{ ...CELL_GLYPH, color: "var(--color-text-muted)" }}>
            <Icon name={open ? "collapse" : "expand"} size="sm" />
          </span>
          <span
            style={{
              fontWeight: 600,
              color: checklist ? tint.color : "var(--color-text-secondary)",
              fontStyle: checklist ? undefined : "italic",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {name}
          </span>
          {checklist && <SpecialisedMark kind={checklist.kind} />}
          <span style={COUNT_TEXT}>
            {stampCount} stamp{stampCount !== 1 ? "s" : ""}
          </span>
        </button>

        {/* The issue page's own completeness figure for this checklist (#1278): the any × any cell. */}
        {checklist && headline && stampCount > 0 && (
          <Tooltip
            content={`${headline.owned} of ${stampCount} stamps held, in any disposition and condition · ${
              headline.completeSets
            } complete ${headline.completeSets === 1 ? "set" : "sets"}.`}
          >
            <span style={complete ? SET_COMPLETENESS_CHIP_COMPLETE : SET_COMPLETENESS_CHIP}>
              {complete && <Icon name="check" size="sm" style={{ marginRight: "0.2rem" }} />}
              {headline.owned}/{stampCount}
              {headline.completeSets > 0 && ` ×${headline.completeSets}`}
            </span>
          </Tooltip>
        )}

        {/* What the checklist is worth by the catalogue (#2660), after its progress at the heading's
            right end, where a stamp row carries its price: the checklist's own total, as the issue
            page states it — the branch's stamps, not what the list's search leaves showing. None for
            a checklist with nothing priced, and none for the stamps on no checklist. */}
        {checklist?.priceTotal && (
          <CatalogValueChip
            total={checklist.priceTotal}
            summary={`Total of "${checklist.name}" (main catalog)`}
          />
        )}

        {actions}
      </div>
      {open && children}
    </>
  );
}
