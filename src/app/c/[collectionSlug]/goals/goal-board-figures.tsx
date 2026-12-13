"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import type { GoalBoardRow } from "@/lib/collecting-goal-reads";
import type { PositionStatus } from "@/lib/collecting-goal-judging-rules";
import { goalListHref } from "@/lib/collecting-goal-mark-rules";
import { GOAL_STATUS_TONE } from "./goal-mark";

// A goal's board figures (#3128), drawn two ways (#3170): as chips at the end of the goal's row on
// the Goals list, and as tiles on the goal's own page. Both are the same four counts of `boardCounts`
// and each is a link to the Stamps list narrowed to that goal and status — the list counts by the
// same reading, so it lists exactly that many stamps.

/** The figures in the order a goal is read: what is done, what is held and could be better, what is
 *  held without its certificate, what is not held. */
export const BOARD_ORDER: readonly PositionStatus[] = ["fine", "below_line", "without_certificate", "missing"];

export const BOARD_LABEL: Record<PositionStatus, string> = {
  fine: "fine",
  below_line: "below the line",
  without_certificate: "without the required certificate",
  missing: "missing",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

/** Where a figure goes: the Stamps list, narrowed to the goal and the status. */
export function boardFigureHref(collectionSlug: string, goalId: string, status: PositionStatus | "any"): string {
  return goalListHref(`/c/${collectionSlug}/stamps`, { goalId, status });
}

/** A goal whose scope no counted checklist reaches has nothing to measure, which is worth saying. */
export function NoPositionsNote() {
  return <span style={MUTED}>No positions yet: no counted checklist names a stamp in this scope.</span>;
}

/**
 * **The chips at a goal row's end** (#3128, #3170). Nothing while the figures load. The links stop
 * the click, so a chip opens the Stamps list rather than the row's own page.
 */
export function GoalBoardFigures({
  collectionSlug,
  goalId,
  row,
}: {
  collectionSlug: string;
  goalId: string;
  row: GoalBoardRow | undefined;
}) {
  if (!row) return null;
  if (row.positions === 0) return <NoPositionsNote />;
  return (
    <span data-testid="goal-board" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.3rem" }}>
      {BOARD_ORDER.map((status) => {
        const tone = GOAL_STATUS_TONE[status];
        return (
          <Link
            key={status}
            href={boardFigureHref(collectionSlug, goalId, status)}
            data-goal-status={status}
            aria-label={`${row.counts[status]} ${BOARD_LABEL[status]} — open these stamps`}
            onClick={(e) => e.stopPropagation()}
            style={{
              display: "inline-flex",
              alignItems: "baseline",
              gap: "0.25rem",
              padding: "0.05rem 0.4rem",
              borderRadius: "0.3rem",
              border: `1px ${status === "missing" ? "dashed" : "solid"} ${tone.border}`,
              background: tone.background,
              color: tone.color,
              fontSize: "0.75rem",
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            <strong style={{ fontVariantNumeric: "tabular-nums" }}>{row.counts[status]}</strong>
            {BOARD_LABEL[status]}
          </Link>
        );
      })}
      <Link
        href={boardFigureHref(collectionSlug, goalId, "any")}
        onClick={(e) => e.stopPropagation()}
        style={{ ...MUTED, marginLeft: "0.25rem", textDecoration: "none", whiteSpace: "nowrap" }}
      >
        of {row.positions} {row.positions === 1 ? "position" : "positions"}
      </Link>
    </span>
  );
}

/** A share of the positions, whole per cent; `<1%` for a figure that is not nothing. */
function share(count: number, positions: number): string {
  if (positions === 0 || count === 0) return "0%";
  const pct = Math.round((count / positions) * 100);
  return pct === 0 ? "<1%" : `${pct}%`;
}

/**
 * **The goal page's Progress** (#3170): the four figures as tiles, each with its share and a link to
 * its stamps, and a bar of the shares under them — *missing* is the bar's empty part.
 */
export function GoalProgressTiles({
  collectionSlug,
  goalId,
  row,
}: {
  collectionSlug: string;
  goalId: string;
  row: GoalBoardRow;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
      <div
        data-testid="goal-progress"
        style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "0.75rem" }}
      >
        {BOARD_ORDER.map((status) => {
          const tone = GOAL_STATUS_TONE[status];
          return (
            <Link
              key={status}
              href={boardFigureHref(collectionSlug, goalId, status)}
              data-goal-status={status}
              aria-label={`${row.counts[status]} ${BOARD_LABEL[status]} — open these stamps`}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.125rem",
                padding: "0.75rem 0.875rem",
                borderRadius: "0.625rem",
                border: `1px ${status === "missing" ? "dashed" : "solid"} ${tone.border}`,
                background: tone.background,
                color: tone.color,
                textDecoration: "none",
                minWidth: 0,
              }}
            >
              <strong style={{ fontSize: "1.625rem", lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>
                {row.counts[status]}
              </strong>
              <span style={{ fontSize: "0.8125rem" }}>{BOARD_LABEL[status]}</span>
              <span style={{ fontSize: "0.75rem", opacity: 0.8 }}>
                {share(row.counts[status], row.positions)} · open these stamps →
              </span>
            </Link>
          );
        })}
      </div>
      <div
        aria-hidden
        style={{
          display: "flex",
          height: "0.5rem",
          borderRadius: "999px",
          overflow: "hidden",
          background: "var(--color-bg-muted)",
        }}
      >
        {BOARD_ORDER.filter((status) => status !== "missing").map((status) => (
          <span
            key={status}
            style={{
              width: `${row.positions === 0 ? 0 : (row.counts[status] / row.positions) * 100}%`,
              background: GOAL_STATUS_TONE[status].color,
            }}
          />
        ))}
      </div>
    </div>
  );
}
