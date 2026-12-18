"use client";

import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import type { IntakeGoalHints } from "@/lib/collecting-goal-reads";
import type { PositionStatus } from "@/lib/collecting-goal-judging-rules";
import { GOAL_STATUS_CHIP } from "@/lib/collecting-goal-mark-rules";
import {
  GOAL_STATUS_SHORT_LABEL,
  goalChangeAside,
  goalChangeReadings,
  goalChangeText,
  shownGoalChange,
  type ChangeCopy,
  type GoalChangeReading,
} from "@/lib/collecting-goal-change-rules";
import { hintFormatNames } from "@/lib/collecting-goal-line-rules";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { formatItemNo } from "@/lib/item-number";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { GoalMark } from "./goal-mark";

/**
 * **How this copy would change its goals** (#3391): the purchase screen's copy rows. Where the goal
 * stands **now** and where it would stand **with this copy** — *Below line → Fine* — or one chip
 * with a grey *no change* / *better copy* when the status stays. The reading is
 * `goalChangeReadings` (`collecting-goal-change-rules.ts`) over the intake hint's read; nothing is
 * judged here.
 *
 * - *Now* never counts this copy, so ticking *In collection* does not flip the chip.
 * - A copy kept for sale or trade wears the same reading, **dimmed**: what it would do if kept.
 * - With several goals the chip shows the one this copy improves most (*+N* for the others); the
 *   panel lists each.
 * - A copy that is several stamps, or undecided between variant trees, keeps the row's goal mark as
 *   before (`GoalMark`): there is no one position to read for it.
 *
 * Information only: it writes nothing and offers no action. Absent when no goal covers the stamp,
 * and with no active goal nothing is asked.
 */

/** One read for the whole purchase, shared by its rows (the query key dedupes them). Under the
 *  inventory root, like the goal marks, so whatever refreshes the purchase's copies refreshes this;
 *  the goals' own `dataUpdatedAt` is in the key, so an edited goal does too. */
export function usePurchaseCopyGoals(collectionId: string, purchaseId: string | null) {
  const goals = useCollectingGoals(collectionId);
  const active = (goals.data ?? []).some((goal) => !goal.paused);
  return useQuery<IntakeGoalHints>({
    queryKey: ["inventory", collectionId, "goal-lines", "purchase", purchaseId ?? "", goals.dataUpdatedAt] as const,
    queryFn: async () => {
      const { getPurchaseCopyGoalsAction } = await import("@/app/actions/collecting-goals");
      return getPurchaseCopyGoalsAction(collectionId, purchaseId!);
    },
    enabled: active && !!purchaseId,
    staleTime: 30_000,
  });
}

const HEADING: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
};

const LINE: React.CSSProperties = { fontSize: "0.75rem", lineHeight: 1.4 };

const CHIP: React.CSSProperties = {
  ...STAMP_SECONDARY_CHIP,
  display: "inline-flex",
  alignItems: "center",
  gap: "0.2rem",
  fontFamily: "inherit",
  fontSize: "0.75rem",
  lineHeight: "inherit",
  fontWeight: 500,
};

function StatusChip({ status, glow }: { status: PositionStatus; glow?: boolean }) {
  const tone = GOAL_STATUS_CHIP[status];
  return (
    <span
      data-goal-status={status}
      style={{
        ...CHIP,
        background: tone.background,
        color: tone.color,
        borderColor: tone.border,
        // A missing position is an outline of what is not there yet.
        borderStyle: status === "missing" ? "dashed" : "solid",
        // The goal gets better with this copy.
        boxShadow: glow ? `0 0 0 2px ${tone.border}` : undefined,
      }}
    >
      <Icon name="goals" size="xs" />
      {GOAL_STATUS_SHORT_LABEL[status]}
    </span>
  );
}

export interface GoalChangeMarkCopy extends ChangeCopy {
  stampId: string;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  /** A copy of several stamps (#745) or undecided between variant trees (#1651). */
  noPosition: boolean;
}

export function GoalChangeMark({
  collectionId,
  purchaseId,
  copy,
}: {
  collectionId: string;
  purchaseId: string | null;
  copy: GoalChangeMarkCopy;
}) {
  const { data: hints } = usePurchaseCopyGoals(collectionId, purchaseId);
  if (copy.noPosition || !purchaseId) {
    return (
      <GoalMark collectionId={collectionId} stampId={copy.stampId} itemId={copy.itemId} formatId={copy.formatId} />
    );
  }
  const readings = goalChangeReadings(hints, copy.stampId, copy);
  const shown = shownGoalChange(readings);
  if (!hints || !shown) return null;
  return <ChangeMark collectionId={collectionId} hints={hints} copy={copy} readings={readings} shown={shown} />;
}

function ChangeMark({
  collectionId,
  hints,
  copy,
  readings,
  shown,
}: {
  collectionId: string;
  hints: IntakeGoalHints;
  copy: GoalChangeMarkCopy;
  readings: GoalChangeReading[];
  shown: GoalChangeReading;
}) {
  const { data: conditions } = useCollectionConditions(collectionId);
  const { data: certificateStatuses } = useCollectionCertificateStatuses(collectionId);
  const names = {
    condition: (id: string) => {
      const c = conditions?.find((x) => x.id === id);
      return c ? c.abbreviation || c.name : "…";
    },
    certificateStatus: (id: string) => certificateStatuses?.find((x) => x.id === id)?.name ?? "a certificate",
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${hints.baseCurrency}`,
    itemNo: (itemNo: number) => formatItemNo(itemNo),
    ...hintFormatNames(hints),
  };
  // Kept for sale or trade: what it would do if kept, said quietly.
  const dimmed = !copy.inCollection && (copy.forSale || copy.forTrade);
  const texts = readings.map((reading) => ({ reading, text: goalChangeText(reading, copy, names) }));
  const aside = goalChangeAside(shown);
  const others = readings.length > 1 ? ` +${readings.length - 1}` : "";

  const sayStatus = (status: PositionStatus | null) => (status ? GOAL_STATUS_SHORT_LABEL[status] : "?");
  const label = [
    readings.length === 1 ? `Goal “${shown.goalName}”` : `${readings.length} goals`,
    shown.kind === "not_collected"
      ? "not this goal's format"
      : shown.kind === "improves" || shown.kind === "no_condition"
        ? `now ${sayStatus(shown.now)}, with this copy ${sayStatus(shown.after)}`
        : `${sayStatus(shown.now)}, ${aside}`,
    dimmed ? "if kept in the collection" : null,
  ]
    .filter(Boolean)
    .join(" — ");

  return (
    <Tooltip
      content={
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {texts.map(({ reading, text }) => (
            <div key={reading.goalId} style={{ display: "flex", flexDirection: "column", gap: "0.125rem" }}>
              <span style={HEADING}>{reading.goalName}</span>
              {text.now && (
                <span style={LINE}>
                  <strong>Now{reading.now ? `: ${GOAL_STATUS_SHORT_LABEL[reading.now]}` : ""}</strong> — {text.now}.
                </span>
              )}
              <span style={LINE}>
                <strong>
                  With this copy{reading.after && reading.kind === "improves" ? `: ${GOAL_STATUS_SHORT_LABEL[reading.after]}` : ""}
                </strong>{" "}
                — {text.after}.
              </span>
              {text.certificate && <span style={LINE}>Certificate: {text.certificate}.</span>}
              {reading.value !== null && copy.conditionId !== null && (
                <span style={{ ...LINE, color: "var(--color-text-muted)" }}>
                  Catalogue value in {names.condition(copy.conditionId)}: {names.amount(reading.value)}.
                </span>
              )}
            </div>
          ))}
          {dimmed && (
            <span style={{ ...LINE, color: "var(--color-text-muted)" }}>
              This copy is kept for {copy.forSale ? "sale" : "trade"}: this is what it would do if you kept it
              in the collection.
            </span>
          )}
        </div>
      }
      maxWidth="26rem"
      align="start"
      // The chip's own `flexShrink: 0` has to sit on the wrapper the tooltip inserts.
      style={{ flexShrink: 0 }}
    >
      <span
        role="img"
        aria-label={label}
        data-goal-change={shown.kind}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.3rem",
          opacity: dimmed ? 0.55 : undefined,
          cursor: "default",
        }}
      >
        {shown.kind === "not_collected" ? (
          <span style={{ ...CHIP, color: "var(--color-text-muted)" }}>
            <Icon name="goals" size="xs" />
            Not this goal&apos;s format
          </span>
        ) : shown.kind === "improves" || shown.kind === "no_condition" ? (
          <>
            {shown.now && <StatusChip status={shown.now} />}
            <span aria-hidden style={{ fontWeight: 700, fontSize: "0.8125rem" }}>
              →
            </span>
            {shown.after ? (
              <StatusChip status={shown.after} glow />
            ) : (
              <span style={{ ...CHIP, borderStyle: "dashed", color: "var(--color-text-muted)" }}>?</span>
            )}
          </>
        ) : (
          <>
            {shown.now && <StatusChip status={shown.now} />}
            {aside && <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{aside}</span>}
          </>
        )}
        {others && <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{others}</span>}
      </span>
    </Tooltip>
  );
}
