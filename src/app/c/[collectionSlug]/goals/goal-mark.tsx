"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import type { GoalMarks, StampGoalMark } from "@/lib/collecting-goal-reads";
import type { PositionStatus } from "@/lib/collecting-goal-judging-rules";
import { POSITION_STATUS_LABEL } from "@/lib/collecting-goal-judging-rules";
import { goalListHref, worstStatus } from "@/lib/collecting-goal-mark-rules";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { formatItemNo } from "@/lib/item-number";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";

/**
 * The row's **goal mark** (#3128): where the stamp stands in the collecting goals that cover it —
 * on the Stamps, Issues and Copies lists, in every issue's stamp tree, and on the stamp's and the
 * copy's own pages.
 *
 * **Beside the want chip, never merged or summed with it.** A want is one stamp looked for; a goal
 * is the whole range collected and the standard it is held to. Goals neither read nor write wants
 * (#3123), so the two chips answer two questions and each keeps its own colour and count.
 *
 * **Absent when no goal has a position for the stamp** — and with no active goal in the collection
 * nothing is even asked, so a collection without goals looks exactly as it did.
 *
 * **One read for the rows on screen.** Every mark asks the shared loader below, which gathers the
 * stamps asked for within a few milliseconds into one `getGoalMarksAction` call. The answers live
 * under the inventory query root, so whatever refreshes the Copies list after a copy changed
 * refreshes the marks; the goals' own `dataUpdatedAt` is part of the key, so an edited goal does too.
 *
 * The chip takes the colour of the status **furthest from fine** among the goals; the hover panel
 * names each goal, the copy that serves it, the tier held, what would be better, and what the
 * goal's certificate ladder asks at this value. On a copy's row `itemId` says which copy is in
 * front of the collector, and the chip is ringed when that copy is the one serving a goal.
 *
 * The click opens the Stamps list narrowed to that goal and status **in a new tab**, as the want
 * chip opens the want list: the mark is drawn inside dialogs and on rows being worked through.
 */

// ── The shared loader ────────────────────────────────────────────────────────

type MarkAnswer = { baseCurrency: string; marks: StampGoalMark[] };

interface PendingBatch {
  waiters: Map<string, { resolve: (answer: MarkAnswer) => void; reject: (error: unknown) => void }[]>;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingBatch>();

/** How long the loader gathers the rows of one render before it asks — long enough for a page of
 *  rows to mount, short enough not to be seen. */
const GATHER_MS = 20;

/** As many stamps as one call takes (`GOAL_MARKS_LIMIT` on the action is the server's own bound). */
const BATCH_SIZE = 500;

async function flush(collectionId: string): Promise<void> {
  const batch = pending.get(collectionId);
  if (!batch) return;
  pending.delete(collectionId);
  const ids = [...batch.waiters.keys()];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const chunk = ids.slice(start, start + BATCH_SIZE);
    try {
      const { getGoalMarksAction } = await import("@/app/actions/collecting-goals");
      const answer: GoalMarks = await getGoalMarksAction(collectionId, chunk);
      for (const id of chunk) {
        for (const waiter of batch.waiters.get(id) ?? []) {
          waiter.resolve({ baseCurrency: answer.baseCurrency, marks: answer.byStamp[id] ?? [] });
        }
      }
    } catch (error) {
      for (const id of chunk) for (const waiter of batch.waiters.get(id) ?? []) waiter.reject(error);
    }
  }
}

/** The goal marks of one stamp, read together with every other stamp asked for at the same time. */
function loadGoalMark(collectionId: string, stampId: string): Promise<MarkAnswer> {
  return new Promise((resolve, reject) => {
    let batch = pending.get(collectionId);
    if (!batch) {
      batch = { waiters: new Map(), timer: setTimeout(() => void flush(collectionId), GATHER_MS) };
      pending.set(collectionId, batch);
    }
    const waiters = batch.waiters.get(stampId);
    if (waiters) waiters.push({ resolve, reject });
    else batch.waiters.set(stampId, [{ resolve, reject }]);
  });
}

/** Under the inventory root (`inventoryKeys.all`), so a changed copy refreshes the marks. */
export function goalMarkKey(collectionId: string, goalsVersion: number, stampId: string) {
  return ["inventory", collectionId, "goal-marks", goalsVersion, stampId] as const;
}

/** The marks of one stamp; `undefined` while loading and with no active goal. */
export function useGoalMarks(collectionId: string, stampId: string | null | undefined) {
  const goals = useCollectingGoals(collectionId);
  const active = (goals.data ?? []).some((goal) => !goal.paused);
  return useQuery<MarkAnswer>({
    queryKey: goalMarkKey(collectionId, goals.dataUpdatedAt, stampId ?? ""),
    queryFn: () => loadGoalMark(collectionId, stampId!),
    enabled: active && !!stampId,
    staleTime: 30_000,
  });
}

// ── The chip ─────────────────────────────────────────────────────────────────

/** The colour each status wears — on the mark, in its panel and on the board's figures. */
export const GOAL_STATUS_TONE: Record<
  PositionStatus,
  { background: string; color: string; border: string }
> = {
  fine: {
    background: "var(--color-success-soft)",
    color: "var(--color-success)",
    border: "var(--color-success-border)",
  },
  below_line: {
    background: "var(--color-tag-amber-soft)",
    color: "var(--color-tag-amber)",
    border: "var(--color-tag-amber-border)",
  },
  without_certificate: {
    background: "var(--color-tag-violet-soft)",
    color: "var(--color-tag-violet)",
    border: "var(--color-tag-violet-border)",
  },
  missing: {
    background: "var(--color-tag-slate-soft)",
    color: "var(--color-tag-slate)",
    border: "var(--color-tag-slate-border)",
  },
};

/** What the chip itself says — short, the panel spells it out. */
const SHORT_LABEL: Record<PositionStatus, string> = {
  fine: "Fine",
  below_line: "Below line",
  without_certificate: "No cert.",
  missing: "Missing",
};

const HEADING: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
};

const LINE: React.CSSProperties = { fontSize: "0.75rem", lineHeight: 1.4 };

export function GoalMark({
  collectionId,
  stampId,
  itemId,
}: {
  collectionId: string;
  /** The row's stamp; a row without one (a piece of several stamps) draws no mark. */
  stampId: string | null | undefined;
  /** The copy in front of the collector, on a copy's row or page. */
  itemId?: string;
}) {
  const { data } = useGoalMarks(collectionId, stampId);
  if (!data || data.marks.length === 0) return null;
  return <Mark collectionId={collectionId} answer={data} itemId={itemId} />;
}

function Mark({
  collectionId,
  answer,
  itemId,
}: {
  collectionId: string;
  answer: MarkAnswer;
  itemId?: string;
}) {
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const { data: conditions } = useCollectionConditions(collectionId);
  const { data: certificateStatuses } = useCollectionCertificateStatuses(collectionId);
  const { marks, baseCurrency } = answer;

  const status = worstStatus(marks.map((m) => m.status)) ?? "missing";
  const tone = GOAL_STATUS_TONE[status];
  const shown = marks.find((m) => m.status === status) ?? marks[0];
  const serves = !!itemId && marks.some((m) => m.servingItemId === itemId);
  const href = goalListHref(`/c/${collectionSlug}/stamps`, { goalId: shown.goalId, status });

  const conditionName = (id: string) => {
    const c = conditions?.find((x) => x.id === id);
    return c ? c.abbreviation || c.name : "…";
  };
  const statusName = (id: string) => {
    const s = certificateStatuses?.find((x) => x.id === id);
    return s ? s.abbreviation || s.name : "…";
  };
  const amount = (value: number) => `${generatedAmount(roundAmount(value))} ${baseCurrency}`;

  const label = [
    marks.length === 1
      ? `Goal “${shown.goalName}”: ${POSITION_STATUS_LABEL[status].toLowerCase()}`
      : `${marks.length} goals, at worst ${POSITION_STATUS_LABEL[status].toLowerCase()}`,
    serves ? "this copy serves the goal" : null,
    "open the goal's stamps",
  ]
    .filter(Boolean)
    .join(" — ");

  return (
    <Tooltip
      content={
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {marks.map((mark) => (
            <GoalLines
              key={mark.goalId}
              mark={mark}
              itemId={itemId}
              conditionName={conditionName}
              statusName={statusName}
              amount={amount}
            />
          ))}
        </div>
      }
      maxWidth="24rem"
      align="start"
      // The chip's own `flexShrink: 0` has to sit on the wrapper the tooltip inserts (`WantChip`).
      style={{ flexShrink: 0 }}
    >
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        data-goal-mark={status}
        // The row around this may act on a click of its own.
        onClick={(e) => e.stopPropagation()}
        style={{
          ...STAMP_SECONDARY_CHIP,
          display: "inline-flex",
          alignItems: "center",
          gap: "0.2rem",
          fontFamily: "inherit",
          fontSize: "0.75rem",
          lineHeight: "inherit",
          fontWeight: 500,
          background: tone.background,
          color: tone.color,
          borderColor: tone.border,
          // A missing position is an outline of what is not there yet.
          borderStyle: status === "missing" ? "dashed" : "solid",
          textDecoration: "none",
          cursor: "pointer",
          // The copy on this row is the one the goal reads: ringed, as a matching want is.
          boxShadow: serves ? `0 0 0 2px ${tone.border}` : undefined,
        }}
      >
        <Icon name="goals" size="xs" />
        {SHORT_LABEL[status]}
        {marks.length > 1 ? ` +${marks.length - 1}` : ""}
      </a>
    </Tooltip>
  );
}

/** One goal's say in the panel: its name and status, the copy serving it, the tier held, what would
 *  be better, and what the certificate ladder asks at this value. */
function GoalLines({
  mark,
  itemId,
  conditionName,
  statusName,
  amount,
}: {
  mark: StampGoalMark;
  itemId?: string;
  conditionName: (id: string) => string;
  statusName: (id: string) => string;
  amount: (value: number) => string;
}) {
  const tone = GOAL_STATUS_TONE[mark.status];
  const { certificate } = mark;
  const servedBy =
    mark.servingItemNo === null
      ? null
      : itemId && mark.servingItemId === itemId
        ? "this copy"
        : formatItemNo(mark.servingItemNo);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
      <span style={HEADING}>Goal</span>
      <span style={{ ...LINE, display: "flex", gap: "0.375rem", alignItems: "baseline", flexWrap: "wrap" }}>
        <strong>{mark.goalName}</strong>
        <span
          style={{
            fontSize: "0.6875rem",
            fontWeight: 600,
            padding: "0 0.3rem",
            borderRadius: "0.25rem",
            border: `1px ${mark.status === "missing" ? "dashed" : "solid"} ${tone.border}`,
            background: tone.background,
            color: tone.color,
            whiteSpace: "nowrap",
          }}
        >
          {POSITION_STATUS_LABEL[mark.status]}
        </span>
      </span>
      {servedBy && (
        <span style={LINE}>
          Served by {servedBy}
          {mark.conditionId ? `, ${conditionName(mark.conditionId)}` : ""}
          {mark.tier !== null && mark.presetName
            ? ` — tier ${mark.tier + 1} of “${mark.presetName}”`
            : ""}
          {mark.kept ? " — marked Keep this one" : ""}
        </span>
      )}
      {itemId && servedBy && mark.servingItemId !== itemId && (
        <span style={{ ...LINE, color: "var(--color-text-muted)" }}>
          This copy is not the one the goal reads.
        </span>
      )}
      {mark.betterConditionIds.length > 0 && (
        <span style={LINE}>
          {mark.status === "missing" ? "Looking for: " : "Better would be: "}
          {mark.betterConditionIds.map(conditionName).join(", ")}
        </span>
      )}
      {certificate.kind === "required" && (
        <span style={LINE}>
          Certificate: from {amount(certificate.step.minValue)} the goal asks for{" "}
          {certificate.acceptedStatusIds.map(statusName).join(" or ")}
          {mark.value !== null ? `; this one is at ${amount(mark.value)}` : ""} —{" "}
          {certificate.met ? "met" : "not met"}.
        </span>
      )}
      {certificate.kind === "not_checked" && (
        <span style={LINE}>
          Certificate: not checked — the stamp has no catalogue value in this condition.
        </span>
      )}
    </div>
  );
}
