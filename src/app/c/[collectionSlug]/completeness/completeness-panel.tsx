"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import type { CollectionAreaData } from "@/lib/areas";
import {
  getCompletenessReportAction,
  getChecklistMissingStampsAction,
} from "@/app/actions/completeness";
import type { CompletenessReport, IncompleteChecklist } from "@/lib/completeness-screen";
import {
  COMPLETENESS_FORMAT_PARAM,
  COMPLETENESS_LINE_PARAM,
  chosenFormatRowId,
  chosenGoalId,
  chosenLineId,
  completenessPercent,
} from "@/lib/completeness-screen-rules";
import { formatRowName, SINGLE_FORMAT_NAME } from "@/lib/collecting-goal-format-rules";
import { GOAL_PARAM, goalListHref } from "@/lib/collecting-goal-mark-rules";
import { POSITION_STATUS_LABEL, type PositionStatus } from "@/lib/collecting-goal-judging-rules";
import { scopeLineSummary } from "@/lib/collecting-goal-summaries";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/shared/use-display-format";
import { GOAL_STATUS_TONE } from "@/app/c/[collectionSlug]/goals/goal-mark";
import { FILTER_CONTROL_STYLE } from "@/app/c/[collectionSlug]/shared/filter-chip";
import {
  STICKY_TOOLBAR_STYLE,
  TOOLBAR_LABEL_STYLE,
} from "@/app/c/[collectionSlug]/shared/list-toolbar";
import { SpecialisedMark } from "@/app/c/[collectionSlug]/shared/specialised-checklists";
import { SET_COMPLETENESS_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Icon } from "@/app/icons";

interface CompletenessPanelProps {
  collectionId: string;
  collectionSlug: string;
  areas: CollectionAreaData[];
}

const MUTED_TEXT: React.CSSProperties = {
  padding: "2rem",
  color: "var(--color-text-muted)",
  fontSize: "0.9375rem",
};

/** The board's order: the held statuses first, *missing* last. */
const STATUS_ORDER: readonly PositionStatus[] = ["fine", "below_line", "without_certificate", "missing"];

/**
 * The Completeness screen's body — **a collecting goal's completeness** (#3146): the goal and,
 * optionally, one of its lines chosen above; then how many of its positions are held, the board's
 * four figures, and the incomplete checklists the goal counts, closest to complete first. The goal
 * decides which checklists count and which copies fill a position. With no goal the screen says so
 * and points at the Goals screen: an area no goal covers has no completeness.
 */
export function CompletenessPanel({ collectionId, collectionSlug, areas }: CompletenessPanelProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: goals, isError: goalsFailed, isLoading: goalsLoading, refetch: refetchGoals } = useCollectingGoals(collectionId);

  const goalId = chosenGoalId(goals ?? [], searchParams.get(GOAL_PARAM));
  const goal = goals?.find((g) => g.id === goalId) ?? null;
  const lineId = chosenLineId(goal?.lines ?? [], searchParams.get(COMPLETENESS_LINE_PARAM));
  const formatRowId = chosenFormatRowId(goal?.formats ?? null, searchParams.get(COMPLETENESS_FORMAT_PARAM));
  const { data: formats } = useCollectionFormats(collectionId);
  const formatName = (id: string | null) =>
    id === null ? SINGLE_FORMAT_NAME : (formats?.find((f) => f.id === id)?.name ?? "…");
  const areaName = useMemo(() => {
    const names = new Map(areas.map((a) => [a.id, a.name]));
    return (id: string) => names.get(id) ?? "(area)";
  }, [areas]);

  const choose = (nextGoalId: string, nextLineId: string | null, nextFormatRowId: string | null = null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set(GOAL_PARAM, nextGoalId);
    if (nextLineId) params.set(COMPLETENESS_LINE_PARAM, nextLineId);
    else params.delete(COMPLETENESS_LINE_PARAM);
    if (nextFormatRowId) params.set(COMPLETENESS_FORMAT_PARAM, nextFormatRowId);
    else params.delete(COMPLETENESS_FORMAT_PARAM);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const { data: report, isLoading, isError, refetch } = useQuery({
    queryKey: ["completeness", collectionId, goalId, lineId, formatRowId],
    queryFn: () => getCompletenessReportAction(collectionId, { goalId: goalId!, lineId, formatRowId }),
    enabled: goalId !== null,
    placeholderData: keepPreviousData,
  });

  const frame: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    border: "1px solid var(--color-border)",
    borderRadius: "0.75rem",
    overflow: "clip",
    flex: 1,
    minHeight: "24rem",
    background: "var(--color-bg-elevated)",
  };

  if (goalsFailed && !goals) {
    return (
      <div style={frame}>
        <LoadFailed onRetry={() => void refetchGoals()} style={{ ...MUTED_TEXT, color: "var(--color-error)" }}>
          The goals could not be loaded.
        </LoadFailed>
      </div>
    );
  }
  if (goalsLoading || !goals) {
    return (
      <div style={frame}>
        <div style={MUTED_TEXT}>Loading completeness…</div>
      </div>
    );
  }
  if (goals.length === 0 || !goal) {
    return (
      <div style={frame}>
        <div style={MUTED_TEXT}>
          Completeness is counted for your collecting goals, and you have none yet.{" "}
          <Link href={`/c/${collectionSlug}/goals`} style={{ color: "var(--color-accent)" }}>
            Define a goal
          </Link>{" "}
          — what you collect and to what standard — and its completeness shows here.
        </div>
      </div>
    );
  }

  const ownLines = goal.lines.filter((l) => !l.except);

  return (
    <div style={frame}>
      <div
        style={{
          ...STICKY_TOOLBAR_STYLE,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: "1.5rem",
          rowGap: "0.5rem",
          padding: "0.75rem 1.25rem",
          borderBottom: "1px solid var(--color-border)",
          // Opaque: the list scrolls underneath it.
          background: "var(--color-bg-elevated)",
        }}
      >
        <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={TOOLBAR_LABEL_STYLE}>Goal</span>
          <select
            value={goal.id}
            onChange={(e) => choose(e.target.value, null)}
            style={{ ...FILTER_CONTROL_STYLE, maxWidth: "24rem" }}
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.paused ? " (paused)" : ""}
              </option>
            ))}
          </select>
        </label>
        {ownLines.length > 1 && (
          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL_STYLE}>Line</span>
            <select
              value={lineId ?? ""}
              onChange={(e) => choose(goal.id, e.target.value || null, formatRowId)}
              style={{ ...FILTER_CONTROL_STYLE, maxWidth: "28rem" }}
            >
              <option value="">The whole goal</option>
              {ownLines.map((line) => (
                <option key={line.id} value={line.id}>
                  {scopeLineSummary(line, areaName)}
                </option>
              ))}
            </select>
          </label>
        )}
        {(goal.formats?.length ?? 0) > 1 && (
          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={TOOLBAR_LABEL_STYLE}>Format</span>
            <select
              value={formatRowId ?? ""}
              onChange={(e) => choose(goal.id, lineId, e.target.value || null)}
              style={{ ...FILTER_CONTROL_STYLE, maxWidth: "24rem" }}
            >
              <option value="">Every format</option>
              {goal.formats!.map((row) => (
                <option key={row.id} value={row.id}>
                  {formatRowName(row, formatName)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {isError && report === undefined ? (
        <LoadFailed onRetry={() => void refetch()} style={{ ...MUTED_TEXT, color: "var(--color-error)" }}>
          The completeness could not be loaded.
        </LoadFailed>
      ) : isLoading || report === undefined ? (
        <div style={MUTED_TEXT}>Loading completeness…</div>
      ) : report === null ? (
        <div style={MUTED_TEXT}>This goal is no longer in the collection.</div>
      ) : report.summary.positions === 0 ? (
        <div style={MUTED_TEXT}>
          No positions here: no checklist the goal counts names a stamp in this scope.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem", padding: "1.25rem" }}>
          <Summary report={report} collectionSlug={collectionSlug} />
          <IncompleteList
            collectionId={collectionId}
            collectionSlug={collectionSlug}
            checklists={report.incomplete}
            goalId={report.goal.id}
            lineId={report.line?.id ?? null}
            formatRowId={report.formatRowId}
          />
        </div>
      )}
    </div>
  );
}

function Summary({ report, collectionSlug }: { report: CompletenessReport; collectionSlug: string }) {
  const { summary } = report;
  const percent = completenessPercent(summary.held, summary.positions);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem" }}>
        <Figure
          label="Positions held"
          value={`${summary.held} / ${summary.positions}`}
          detail={percent === null ? null : `${percent}%`}
          share={summary.positions > 0 ? summary.held / summary.positions : 0}
        />
        <Figure
          label="Complete checklists"
          value={`${summary.completeChecklists} / ${summary.checklists}`}
          detail={null}
          share={summary.checklists > 0 ? summary.completeChecklists / summary.checklists : 0}
        />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
        {STATUS_ORDER.map((status) => {
          const tone = GOAL_STATUS_TONE[status];
          const style: React.CSSProperties = {
            display: "inline-flex",
            alignItems: "baseline",
            gap: "0.25rem",
            padding: "0.125rem 0.5rem",
            borderRadius: "0.3rem",
            border: `1px ${status === "missing" ? "dashed" : "solid"} ${tone.border}`,
            background: tone.background,
            color: tone.color,
            fontSize: "0.8125rem",
            textDecoration: "none",
            whiteSpace: "nowrap",
          };
          const body = (
            <>
              <strong style={{ fontVariantNumeric: "tabular-nums" }}>{summary.statuses[status]}</strong>
              {POSITION_STATUS_LABEL[status].toLowerCase()}
            </>
          );
          // A figure of the whole goal opens exactly those stamps, as on the board; a line's figure
          // has no list of its own to open.
          return report.line ? (
            <span key={status} style={style}>
              {body}
            </span>
          ) : (
            <Link
              key={status}
              href={goalListHref(`/c/${collectionSlug}/stamps`, {
                goalId: report.goal.id,
                status,
                ...(report.formatRowId ? { row: report.formatRowId } : {}),
              })}
              aria-label={`${summary.statuses[status]} ${POSITION_STATUS_LABEL[status].toLowerCase()} — open these stamps`}
              style={style}
            >
              {body}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Figure({
  label,
  value,
  detail,
  share,
}: {
  label: string;
  value: string;
  detail: string | null;
  share: number;
}) {
  return (
    <div
      style={{
        flex: "0 1 20rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        padding: "0.875rem 1rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        background: "var(--color-bg-page)",
      }}
    >
      <span style={TOOLBAR_LABEL_STYLE}>{label}</span>
      <span style={{ display: "flex", alignItems: "baseline", gap: "0.5rem" }}>
        <span
          style={{
            fontSize: "1.375rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
            color: "var(--color-text-primary)",
          }}
        >
          {value}
        </span>
        {detail && (
          <span style={{ fontSize: "0.9375rem", color: "var(--color-text-secondary)" }}>{detail}</span>
        )}
      </span>
      <span
        aria-hidden
        style={{
          height: "0.375rem",
          borderRadius: "999px",
          background: "var(--color-border)",
          overflow: "hidden",
        }}
      >
        <span
          style={{
            display: "block",
            height: "100%",
            width: `${Math.min(1, Math.max(0, share)) * 100}%`,
            background: "var(--color-accent)",
          }}
        />
      </span>
    </div>
  );
}

function IncompleteList({
  collectionId,
  collectionSlug,
  checklists,
  goalId,
  lineId,
  formatRowId,
}: {
  collectionId: string;
  collectionSlug: string;
  checklists: IncompleteChecklist[];
  goalId: string;
  lineId: string | null;
  formatRowId: string | null;
}) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <h3
        style={{
          margin: 0,
          fontSize: "0.9375rem",
          fontWeight: 600,
          color: "var(--color-text-primary)",
        }}
      >
        Incomplete checklists ({checklists.length})
      </h3>
      {checklists.length === 0 ? (
        <div style={{ color: "var(--color-text-muted)", fontSize: "0.875rem" }}>
          Every checklist here is complete.
        </div>
      ) : (
        <div
          style={{
            border: "1px solid var(--color-border)",
            borderRadius: "0.5rem",
            overflow: "clip",
          }}
        >
          {checklists.map((c, idx) => (
            <IncompleteRow
              key={c.checklistId}
              collectionId={collectionId}
              collectionSlug={collectionSlug}
              checklist={c}
              isLast={idx === checklists.length - 1}
              goalId={goalId}
              lineId={lineId}
              formatRowId={formatRowId}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function IncompleteRow({
  collectionId,
  collectionSlug,
  checklist,
  isLast,
  goalId,
  lineId,
  formatRowId,
}: {
  collectionId: string;
  collectionSlug: string;
  checklist: IncompleteChecklist;
  isLast: boolean;
  goalId: string;
  lineId: string | null;
  formatRowId: string | null;
}) {
  const [open, setOpen] = useState(false);
  const missingCount = checklist.requiredCount - checklist.owned;
  const { data: missing, isLoading, isError, refetch } = useQuery({
    queryKey: ["completeness", collectionId, goalId, lineId, formatRowId, "missing", checklist.checklistId],
    queryFn: () =>
      getChecklistMissingStampsAction(collectionId, checklist.checklistId, { goalId, lineId, formatRowId }),
    enabled: open,
  });
  const title = checklist.issueName ?? (checklist.issueId ? "(unnamed issue)" : checklist.name);

  return (
    <div style={{ borderBottom: isLast ? undefined : "1px solid var(--color-border)" }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1.75rem minmax(0, 1fr) 4rem 6rem 7rem",
          alignItems: "center",
          gap: "0.75rem",
          padding: "0.5rem 0.75rem",
        }}
      >
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? "Hide the missing stamps" : "Show the missing stamps"}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: "1.5rem",
            height: "1.5rem",
            border: "none",
            background: "none",
            color: "var(--color-text-secondary)",
            cursor: "pointer",
            padding: 0,
          }}
        >
          <Icon name={open ? "collapse" : "expand"} />
        </button>
        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            minWidth: 0,
            fontSize: "0.875rem",
          }}
        >
          <Link
            href={
              checklist.issueId
                ? `/c/${collectionSlug}/issues/${checklist.issueId}`
                : `/c/${collectionSlug}/checklists`
            }
            style={{
              color: "var(--color-text-primary)",
              fontWeight: 500,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {title}
          </Link>
          {checklist.issueId && (
            <span
              style={{
                color: "var(--color-text-secondary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {checklist.name}
            </span>
          )}
          <SpecialisedMark kind={checklist.kind} />
        </span>
        <span
          style={{
            fontSize: "0.8125rem",
            color: "var(--color-text-secondary)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {checklist.issueYear ?? "—"}
        </span>
        <span style={{ justifySelf: "start", ...SET_COMPLETENESS_CHIP }}>
          {checklist.owned}/{checklist.requiredCount}
        </span>
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {missingCount} missing
        </span>
      </div>
      {open && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.375rem",
            padding: "0 0.75rem 0.75rem 3.25rem",
          }}
        >
          {isError && !missing ? (
            <LoadFailed onRetry={() => void refetch()} style={{ fontSize: "0.8125rem" }}>
              The missing stamps could not be loaded.
            </LoadFailed>
          ) : isLoading || !missing ? (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>Loading…</span>
          ) : (
            missing.map((label, i) => (
              <span key={`${label}-${i}`} style={SET_COMPLETENESS_CHIP}>
                {label}
              </span>
            ))
          )}
        </div>
      )}
    </div>
  );
}
