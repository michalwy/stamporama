"use client";

import { useMemo, useState, useTransition, type CSSProperties } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StampConditionData } from "@/lib/conditions";
import type { IntakeGoalHints } from "@/lib/collecting-goal-reads";
import {
  goalHint,
  goalHintText,
  incomingThresholdValue,
  type GoalHint,
  type HintForm,
  type HintHeldCopy,
} from "@/lib/collecting-goal-hint-rules";
import { hintFormatNames } from "@/lib/collecting-goal-line-rules";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { formatItemNo } from "@/lib/item-number";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";

// What the collecting goals say about the piece in hand (#3126; ADR-0087 §9), under the *You hold*
// line of the intake steps: one line per goal that has a position for the stamp, signed with the
// goal's name and recomputed as the condition, certificate, format, value and faults are picked.
//
// A hint and never an automation: every action is one the form already has — the *In collection*
// chip, the *Replaces* button, the comparison — pressed for the collector only when he presses the
// hint's own button. Nothing is written by a hint that was only shown; *Keep mine* is the one
// action of its own, and it marks the held copy, not the piece.

export { goalsAskCertificate, type HintForm } from "@/lib/collecting-goal-hint-rules";

/** The react-query key of the hints read; without ids, every hints query of the collection. */
export function goalHintsKey(collectionId: string, stampIds?: readonly string[]) {
  return stampIds
    ? (["goal-hints", collectionId, stampIds.join(",")] as const)
    : (["goal-hints", collectionId] as const);
}

/**
 * The hints for the stamps of a step or a whole run — **one read for all of them**, so a run of
 * fifty rows asks once. Empty (and nothing is drawn) while the collection has no goal.
 */
export function useIntakeGoalHints(collectionId: string, stampIds: readonly string[]) {
  const joined = [...new Set(stampIds)].sort().join(",");
  const ids = useMemo(() => (joined ? joined.split(",") : []), [joined]);
  return useQuery<IntakeGoalHints>({
    queryKey: goalHintsKey(collectionId, ids),
    queryFn: async () => {
      const { getIntakeGoalHintsAction } = await import("@/app/actions/collecting-goals");
      return getIntakeGoalHintsAction(collectionId, ids);
    },
    enabled: ids.length > 0,
    // Never fresh, like the *You hold* line's own read: a step opened after the last piece was
    // identified reads what is held now. The previous answer stays up while a run's stamps change.
    placeholderData: keepPreviousData,
  });
}

const LINK: CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  color: "var(--color-accent)",
  cursor: "pointer",
};

const KIND_COLOR: Record<GoalHint["kind"], string> = {
  missing: "var(--color-disposition-collection)",
  better: "var(--color-disposition-collection)",
  kept: "var(--color-text-secondary)",
  same: "var(--color-text-secondary)",
  worse: "var(--color-text-muted)",
  not_comparable: "var(--color-text-secondary)",
  no_condition: "var(--color-text-secondary)",
  format_not_collected: "var(--color-text-muted)",
};

export function IntakeGoalHintLines({
  collectionId,
  hints,
  stampId,
  conditions,
  form,
  batch = [],
  canReplace,
  excludeItemId = null,
  inCollection = false,
  replacesItemId = null,
  takenItemIds = [],
  inRun = false,
  onToCollection,
  onReplace,
  onChooseReplace,
  onCompare,
}: {
  collectionId: string;
  /** {@link useIntakeGoalHints}' answer, read once by the step or the run. */
  hints: IntakeGoalHints | undefined;
  stampId: string;
  conditions: StampConditionData[];
  form: HintForm;
  /** The other pieces of this pass on the same stamp already marked *In collection* — not saved
   *  yet, and counted as held so that three copies of a missing stamp do not all read *missing*. */
  batch?: readonly Omit<HintForm, "typed">[];
  /** Whether the form has a *Replaces* button to press for the collector. */
  canReplace: boolean;
  /** A copy being corrected: it is the piece in hand, never a copy held beside it. */
  excludeItemId?: string | null;
  /** The *In collection* chip is already on: *To collection* has nothing left to do. */
  inCollection?: boolean;
  /** The held copy the form already replaces: the proposal is taken, so it is not offered again. */
  replacesItemId?: string | null;
  /** Held copies other pieces of this pass already replace: on their way out, so not compared. */
  takenItemIds?: readonly string[];
  /** On a run row: the buttons stay out of the Tab order (#1223). */
  inRun?: boolean;
  onToCollection: () => void;
  /** Pressed only where `canReplace`: a form with no *Replaces* button passes neither. */
  onReplace?: (itemId: string) => void;
  /** Open the *Replaces* picker: more than one held copy could be replaced. */
  onChooseReplace?: () => void;
  onCompare?: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: certificateStatuses } = useCollectionCertificateStatuses(collectionId);
  const [isKeeping, startKeep] = useTransition();
  const [keepError, setKeepError] = useState<string | null>(null);

  const stamp = hints?.stamps[stampId];
  if (!hints || !stamp) return null;

  const names = {
    condition: (id: string) => {
      const condition = conditions.find((c) => c.id === id);
      return condition ? condition.abbreviation || condition.name : "?";
    },
    certificateStatus: (id: string) => (certificateStatuses ?? []).find((s) => s.id === id)?.name ?? "a certificate",
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${hints.baseCurrency}`,
    itemNo: (itemNo: number) => formatItemNo(itemNo),
    ...hintFormatNames(hints),
  };
  const incoming = {
    conditionId: form.conditionId || null,
    certificateStatusId: form.certificateStatusId || null,
    formatId: form.formatId || null,
    value: incomingThresholdValue(stamp, form),
    hasFaults: form.hasFaults,
  };
  // A piece of the batch with no condition yet says nothing: it is not compared until it has one.
  const batchCopies: HintHeldCopy[] = batch
    .filter((piece) => piece.conditionId)
    .map((piece) => ({
    itemId: null,
    itemNo: null,
    conditionId: piece.conditionId || null,
    certificateStatusId: piece.certificateStatusId || null,
    formatId: piece.formatId || null,
    keepThisOne: false,
    value: piece.conditionId ? (stamp.values[piece.conditionId] ?? null) : null,
    hasFaults: piece.hasFaults,
    replaceable: false,
  }));
  const tabIndex = inRun ? -1 : undefined;

  function keepMine(itemId: string) {
    setKeepError(null);
    startKeep(async () => {
      const { setItemKeepThisOneAction } = await import("@/app/actions/collecting-goals");
      const result = await setItemKeepThisOneAction(collectionId, itemId, true);
      if (result.status === "error") setKeepError(result.message);
      await queryClient.invalidateQueries({ queryKey: goalHintsKey(collectionId) });
    });
  }

  return (
    <div
      data-testid="intake-goal-hints"
      style={{ marginTop: "0.25rem", display: "flex", flexDirection: "column", gap: "0.125rem", fontSize: "0.75rem" }}
    >
      {stamp.goals.map((entry) => {
        const goal = hints.goals.find((g) => g.id === entry.goalId);
        if (!goal) return null;
        const hint = goalHint({
          standard: goal.standard,
          incoming,
          held: [
            ...entry.copies
              .filter((copy) => copy.itemId !== excludeItemId)
              .map((copy) => ({
                ...copy,
                beingReplaced: takenItemIds.includes(copy.itemId),
              // What the *Replaces* picker offers: a saved copy of the very stamp in hand.
              replaceable: canReplace && copy.stampId === stampId,
              })),
            // A piece of this pass has no value on file but its stamp's — the same stamp's.
            ...batchCopies,
          ],
          others: stamp.goals
            .filter((other) => other.goalId !== entry.goalId)
            .flatMap((other) => {
              const g = hints.goals.find((x) => x.id === other.goalId);
              return g ? [{ name: g.name, standard: g.standard }] : [];
            }),
          rows: entry.rows,
        });
        const text = goalHintText(hint, incoming, names);
        const action = hint.action;
        // The proposal already taken on the form: nothing left to press here.
        const replacing = replacesItemId !== null;
        return (
          <div key={entry.goalId} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: "0.5rem" }}>
            <span>
              <span style={{ fontWeight: 600 }}>Goal “{goal.name}”:</span>{" "}
              <span style={{ color: KIND_COLOR[hint.kind], fontWeight: hint.kind === "missing" || hint.kind === "better" ? 600 : 400 }}>
                {text.line}
              </span>
            </span>
            {action?.kind === "to_collection" && !inCollection && (
              <button type="button" tabIndex={tabIndex} onClick={onToCollection} style={LINK}>
                To collection
              </button>
            )}
            {action?.kind === "replace" && replacing && (
              <span style={{ color: "var(--color-text-secondary)" }}>replacement chosen</span>
            )}
            {action?.kind === "replace" && !replacing && (
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={() => (action.choose ? onChooseReplace?.() : onReplace?.(action.itemId))}
                style={LINK}
              >
                {action.choose || !hint.against?.itemNo
                  ? "Replace…"
                  : `Replace ${formatItemNo(hint.against.itemNo)}`}
              </button>
            )}
            {action?.kind === "compare" && onCompare && (
              <button type="button" tabIndex={tabIndex} onClick={onCompare} style={LINK}>
                Compare
              </button>
            )}
            {hint.keepMineItemId && !replacing && (
              <button
                type="button"
                tabIndex={tabIndex}
                disabled={isKeeping}
                onClick={() => keepMine(hint.keepMineItemId as string)}
                style={{ ...LINK, color: "var(--color-text-secondary)" }}
              >
                Keep mine
              </button>
            )}
            {text.certificate && (
              <span style={{ flexBasis: "100%", color: "var(--color-text-secondary)" }}>
                {hint.certificate.kind === "not_checked" ? text.certificate : `The goal ${text.certificate}`}
              </span>
            )}
          </div>
        );
      })}
      {keepError && <span style={{ color: "var(--color-error)" }}>{keepError}</span>}
    </div>
  );
}
