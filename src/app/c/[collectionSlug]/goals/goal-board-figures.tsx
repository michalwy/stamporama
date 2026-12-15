"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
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

/** Where a figure goes: the Stamps list, narrowed to the goal and the status — and to one format
 *  row of a goal collecting by format, for a row's own figure (#3173). */
export function boardFigureHref(
  collectionSlug: string,
  goalId: string,
  status: PositionStatus | "any",
  row?: string
): string {
  return goalListHref(`/c/${collectionSlug}/stamps`, { goalId, status, ...(row ? { row } : {}) });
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

/** The figures' short labels, where a row of *By format* has less room than the tiles. */
const SHORT_LABEL: Record<PositionStatus, string> = {
  fine: "fine",
  below_line: "below",
  without_certificate: "no cert.",
  missing: "missing",
};

/** One row of a breakdown under the tiles: a format row or a scope line. */
interface BreakdownItem {
  key: string;
  /** What the row is, as a heading; a link when it opens a screen of its own. */
  name: ReactNode;
  /** The row's name in words, for the figures' labels. */
  label: string;
  positions: number;
  counts: GoalBoardRow["counts"];
  /** Where each figure goes; absent when the figures have no list of their own. */
  figureHref?: (status: PositionStatus) => string;
}

/**
 * **By format** on the goal page (#3173): each format row of a goal collecting by format, with its
 * own positions, a bar of its shares and its four figures — each a link to the Stamps list narrowed
 * to the goal, the status and the row. Nothing under *Any format*, and nothing for a single format
 * row, whose figures are the tiles' own (#3257, the owner 2026-12-15).
 */
export function GoalFormatProgress({
  collectionSlug,
  goalId,
  row,
  rowNames,
}: {
  collectionSlug: string;
  goalId: string;
  row: GoalBoardRow;
  /** Each row's name, by its id: its formats joined with "or". */
  rowNames: ReadonlyMap<string, string>;
}) {
  if (row.rows.length <= 1) return null;
  return (
    <ProgressBreakdown
      title="By format"
      testId="goal-format-progress"
      rowTestId="goal-format-row-progress"
      items={row.rows.map((r) => {
        const name = rowNames.get(r.rowId) ?? "…";
        return {
          key: r.rowId,
          name,
          label: rowNames.get(r.rowId) ?? "this format",
          positions: r.positions,
          counts: r.counts,
          figureHref: (status) => boardFigureHref(collectionSlug, goalId, status, r.rowId),
        };
      })}
    />
  );
}

/**
 * **By scope line** on the goal page (#3259, the owner 2026-12-15): each of the goal's own lines
 * (not an *except* line) with its positions, a bar of its shares and its four figures — the
 * Completeness screen's figures for that line. The line's name opens that screen; the figures are
 * not links, a line having no list of its own (as on the Completeness screen). Nothing for a goal of
 * one line, whose figures are the tiles' own.
 */
export function GoalLineProgress({
  lines,
}: {
  /** Each own line in the goal's order: its id, its name, the Completeness screen of the line, its figures. */
  lines: { lineId: string; name: string; href: string; positions: number; counts: GoalBoardRow["counts"] }[];
}) {
  if (lines.length <= 1) return null;
  return (
    <ProgressBreakdown
      title="By scope line"
      testId="goal-line-progress"
      rowTestId="goal-line-row-progress"
      items={lines.map((l) => ({
        key: l.lineId,
        name: (
          <Link href={l.href} style={{ color: "inherit", textDecoration: "none" }} title="Open its completeness">
            {l.name}
          </Link>
        ),
        label: l.name,
        positions: l.positions,
        counts: l.counts,
      }))}
    />
  );
}

/** The rows of a breakdown: name and positions, a bar of the shares, the four figures as chips. */
function ProgressBreakdown({
  title,
  testId,
  rowTestId,
  items,
}: {
  title: string;
  testId: string;
  rowTestId: string;
  items: BreakdownItem[];
}) {
  return (
    <div data-testid={testId} style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <p
        style={{
          fontSize: "0.6875rem",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          color: "var(--color-text-muted)",
          margin: 0,
        }}
      >
        {title}
      </p>
      {items.map((r) => (
        <div
          key={r.key}
          data-testid={rowTestId}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(10rem, 24rem) minmax(4rem, 1fr) auto",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <strong style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
              {r.name}
            </strong>
            <span style={MUTED}>
              {r.positions} {r.positions === 1 ? "position" : "positions"}
            </span>
          </span>
          <span
            aria-hidden
            style={{
              display: "flex",
              height: "0.375rem",
              borderRadius: "999px",
              overflow: "hidden",
              background: "var(--color-bg-muted)",
            }}
          >
            {BOARD_ORDER.filter((status) => status !== "missing").map((status) => (
              <span
                key={status}
                style={{
                  width: `${r.positions === 0 ? 0 : (r.counts[status] / r.positions) * 100}%`,
                  background: GOAL_STATUS_TONE[status].color,
                }}
              />
            ))}
          </span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
            {BOARD_ORDER.map((status) => {
              const tone = GOAL_STATUS_TONE[status];
              const style: CSSProperties = {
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
              };
              const body = (
                <>
                  <strong style={{ fontVariantNumeric: "tabular-nums" }}>{r.counts[status]}</strong>
                  {SHORT_LABEL[status]}
                </>
              );
              return r.figureHref ? (
                <Link
                  key={status}
                  href={r.figureHref(status)}
                  data-goal-status={status}
                  aria-label={`${r.counts[status]} ${BOARD_LABEL[status]} in ${r.label} — open these stamps`}
                  style={style}
                >
                  {body}
                </Link>
              ) : (
                <span
                  key={status}
                  data-goal-status={status}
                  aria-label={`${r.counts[status]} ${BOARD_LABEL[status]} in ${r.label}`}
                  style={style}
                >
                  {body}
                </span>
              );
            })}
          </span>
        </div>
      ))}
    </div>
  );
}
