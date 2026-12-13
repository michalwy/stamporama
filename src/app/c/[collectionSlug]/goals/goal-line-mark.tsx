"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/icons";
import type { IntakeGoalHints } from "@/lib/collecting-goal-reads";
import {
  goalLineAnswer,
  goalLineChipText,
  goalLineText,
  hintFormatNames,
  loudestLineReading,
  type GoalLine,
  type GoalLineReading,
  type GoalLineStated,
  type GoalLineVerdict,
} from "@/lib/collecting-goal-line-rules";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { formatItemNo } from "@/lib/item-number";
import { STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useCollectingGoals } from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { GoalMark } from "./goal-mark";

/**
 * The **goal mark of a line that is not a copy yet** (#3130): a line of an auction lot, a line of
 * the receive side of a trade.
 *
 * - **While the line's condition is not settled** (#1623) it is the stamp's own goal mark
 *   (`GoalMark`, #3128): *missing* / *below line* / *fine* — all that can be said of a stamp.
 * - **Once the condition is known** the chip answers for **this line**: whether it would fill a
 *   missing position, rank above the copy held, sit at the same tier or below it, and whether the
 *   goal's certificate requirement at this value is met by what the line states. The verdict is
 *   the intake hint's own rule (`goalHint`, #3126) over the same batched read — see
 *   `collecting-goal-line-rules.ts`; nothing is judged here.
 *
 * Information beside the line: it moves no ceiling, recommendation, balance or figure, and offers
 * no action. Absent when no goal covers the stamp, and with no active goal nothing is asked.
 */

/** Which page's lines are read: every line of an auction sale, or a trade's receive lines. */
export type GoalLineSource = { kind: "auction-sale"; id: string } | { kind: "trade-receive"; id: string };

/**
 * **One read for the page's lines**, keyed by stamp. `version` is whatever changes when the page's
 * lines do — the stamps of the lines on screen, or the page read's own update time — so a line
 * added or re-pointed asks again; the server reads the sale's or the trade's own lines, not a list
 * the browser sends. An empty version (no line yet) asks nothing.
 *
 * Under the inventory root, like the goal marks, so whatever refreshes the Copies list after a
 * copy changed refreshes this; the goals' own `dataUpdatedAt` is in the key, so an edited goal does.
 */
export function useLineGoals(collectionId: string, source: GoalLineSource, version: string | number) {
  const goals = useCollectingGoals(collectionId);
  const active = (goals.data ?? []).some((goal) => !goal.paused);
  return useQuery<IntakeGoalHints>({
    queryKey: ["inventory", collectionId, "goal-lines", source.kind, source.id, goals.dataUpdatedAt, version] as const,
    queryFn: async () => {
      const actions = await import("@/app/actions/collecting-goals");
      return source.kind === "auction-sale"
        ? actions.getAuctionSaleLineGoalsAction(collectionId, source.id)
        : actions.getTradeReceiveLineGoalsAction(collectionId, source.id);
    },
    enabled: active && version !== "" && version !== 0,
    staleTime: 30_000,
    // The marks stay up while a changed set of lines is read again.
    placeholderData: keepPreviousData,
  });
}

/** What each verdict wears: worth acting on in the collection's own colour, the rest quiet. */
const VERDICT_COLOR: Record<GoalLineVerdict, string> = {
  fills: "var(--color-disposition-collection)",
  better: "var(--color-disposition-collection)",
  not_compared: "var(--color-text-secondary)",
  same: "var(--color-text-secondary)",
  kept: "var(--color-text-secondary)",
  worse: "var(--color-text-muted)",
  not_collected: "var(--color-text-muted)",
};

const HEADING: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
};

const LINE: React.CSSProperties = { fontSize: "0.75rem", lineHeight: 1.4 };

export function GoalLineMark({
  collectionId,
  hints,
  stampId,
  line,
}: {
  collectionId: string;
  /** {@link useLineGoals}' answer, read once by the page. */
  hints: IntakeGoalHints | undefined;
  stampId: string;
  /** What the line states. A null condition is a line not settled yet (#1623). */
  line: GoalLineStated;
}) {
  const answer = goalLineAnswer(hints, stampId, line);
  // Not settled: nothing can be said of the line, so the stamp's own mark stands in.
  if (answer.by === "stamp") return <GoalMark collectionId={collectionId} stampId={stampId} />;
  if (!hints || answer.readings.length === 0) return null;
  return (
    <LineMark
      collectionId={collectionId}
      baseCurrency={hints.baseCurrency}
      formatNames={hintFormatNames(hints)}
      readings={answer.readings}
      line={answer.line}
    />
  );
}

function LineMark({
  collectionId,
  baseCurrency,
  formatNames,
  readings,
  line,
}: {
  collectionId: string;
  baseCurrency: string;
  formatNames: ReturnType<typeof hintFormatNames>;
  readings: GoalLineReading[];
  line: GoalLine;
}) {
  const { data: conditions } = useCollectionConditions(collectionId);
  const { data: certificateStatuses } = useCollectionCertificateStatuses(collectionId);
  const shown = loudestLineReading(readings) ?? readings[0];
  const color = VERDICT_COLOR[shown.verdict];

  const names = {
    condition: (id: string) => {
      const c = conditions?.find((x) => x.id === id);
      return c ? c.abbreviation || c.name : "…";
    },
    certificateStatus: (id: string) => certificateStatuses?.find((x) => x.id === id)?.name ?? "a certificate",
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${baseCurrency}`,
    itemNo: (itemNo: number) => formatItemNo(itemNo),
    ...formatNames,
  };
  const texts = readings.map((reading) => ({ reading, text: goalLineText(reading, line, names) }));
  const shownText = texts.find((t) => t.reading === shown)?.text;
  const label = [
    readings.length === 1 ? `Goal “${shown.goalName}”` : `${readings.length} goals`,
    shownText?.line,
    shownText?.certificate,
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
              <span style={LINE}>This line: {text.line}.</span>
              {text.certificate && <span style={LINE}>Certificate: {text.certificate}.</span>}
              {reading.value !== null && (
                <span style={{ ...LINE, color: "var(--color-text-muted)" }}>
                  Catalogue value in {names.condition(line.conditionId)}: {names.amount(reading.value)}.
                </span>
              )}
            </div>
          ))}
        </div>
      }
      maxWidth="24rem"
      align="start"
      // The chip's own `flexShrink: 0` has to sit on the wrapper the tooltip inserts.
      style={{ flexShrink: 0 }}
    >
      <span
        role="img"
        aria-label={label}
        data-goal-line={shown.verdict}
        data-goal-line-certificate={shown.certificate}
        style={{
          ...STAMP_SECONDARY_CHIP,
          display: "inline-flex",
          alignItems: "center",
          gap: "0.2rem",
          fontFamily: "inherit",
          fontSize: "0.75rem",
          lineHeight: "inherit",
          fontWeight: 500,
          color,
          borderColor: color,
          cursor: "default",
        }}
      >
        <Icon name="goals" size="xs" />
        {goalLineChipText(shown)}
        {readings.length > 1 ? ` +${readings.length - 1}` : ""}
      </span>
    </Tooltip>
  );
}
