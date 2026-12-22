"use client";

import { useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { useToast } from "@/app/toast-provider";
import { formatItemNo } from "@/lib/item-number";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import type {
  GoalReplaceSuggestion,
  GoalToCollectionSuggestion,
  GoalWorklists,
  WorklistGoal,
} from "@/lib/collecting-goal-worklists";
import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import { useInvalidateInventory } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import { ReplacementCopy } from "./replacement-copy";
import { replacementKeys } from "./record-replacement-dialog";

// What the collecting goals make of the stock already held (#3127): *Suggested* — a better copy
// outside the collection, or a position held only outside it — and *To certify*. Both are derived
// on every read and never stored: a row leaves when the pair is recorded, the copy is moved, or the
// held copy is marked *keep this one*. With no goal defined nothing is drawn, and Replacements is
// as it was.

const CARD: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  background: "var(--color-bg-elevated)",
};
const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };
const ROW: CSSProperties = {
  display: "grid",
  gap: "1rem",
  alignItems: "center",
  padding: "0.75rem 1rem",
  borderTop: "1px solid var(--color-border)",
};
const GOAL_TAG: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.0625rem 0.4375rem",
  borderRadius: "999px",
  border: "1px solid var(--color-border)",
  fontSize: "0.75rem",
  color: "var(--color-text-secondary)",
  whiteSpace: "nowrap",
};

/** The react-query key of the work lists — under the replacements prefix, so every write that
 *  refreshes the screen refreshes them. */
export function goalWorklistsKey(collectionId: string) {
  return [...replacementKeys(collectionId).all, "goal-worklists"] as const;
}

function GoalTags({ goals }: { goals: WorklistGoal[] }) {
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.25rem" }}>
      {goals.map((goal) => (
        <span key={goal.id} style={GOAL_TAG}>
          <Icon name="goals" size="xs" />
          {goal.name}
        </span>
      ))}
    </span>
  );
}

function more(shown: number, total: number) {
  return total > shown ? (
    <p style={{ ...MUTED, margin: 0, padding: "0.5rem 1rem 0.75rem", borderTop: "1px solid var(--color-border)" }}>
      The first {shown} of {total}. The rest follow as these are worked through.
    </p>
  ) : null;
}

export function GoalWorklistSections({
  collectionId,
  collectionSlug,
}: {
  collectionId: string;
  collectionSlug: string;
}) {
  const queryClient = useQueryClient();
  const { invalidateList } = useInvalidateInventory();
  const { toast } = useToast();
  const { data: certificateStatuses } = useCollectionCertificateStatuses(collectionId);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();

  const query = useQuery<GoalWorklists>({
    queryKey: goalWorklistsKey(collectionId),
    queryFn: async () => {
      const { getGoalWorklistsAction } = await import("@/app/actions/collecting-goals");
      return getGoalWorklistsAction(collectionId);
    },
  });
  const lists = query.data;
  // No goal that speaks: Replacements stays exactly as it was.
  if (!lists || !lists.hasGoals) return null;

  const label = (n: number) => formatItemNo(n);
  const amount = (value: number) => `${generatedAmount(roundAmount(value))} ${lists.baseCurrency}`;
  const statusName = (id: string) => certificateStatuses?.find((s) => s.id === id)?.name ?? "a certificate";
  const anyOf = (parts: string[]) =>
    parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;

  function refresh() {
    void invalidateList(collectionId);
    void queryClient.invalidateQueries({ queryKey: ["goal-hints", collectionId] });
  }

  function run(
    work: () => Promise<{ status: "idle" | "success" } | { status: "error"; message: string }>,
    done: string
  ) {
    setError(undefined);
    startTransition(async () => {
      const result = await work();
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      refresh();
      toast({ message: done });
    });
  }

  function replace(row: GoalReplaceSuggestion) {
    run(async () => {
      const { acceptGoalReplacementAction } = await import("@/app/actions/collecting-goals");
      return acceptGoalReplacementAction(collectionId, row.newCopy.id, row.oldCopy.id);
    }, `${label(row.newCopy.itemNo)} replaces ${label(row.oldCopy.itemNo)} — settle the pair above`);
  }

  function keepMine(row: GoalReplaceSuggestion) {
    run(async () => {
      const { setItemKeepThisOneAction } = await import("@/app/actions/collecting-goals");
      return setItemKeepThisOneAction(collectionId, row.oldCopy.id, true);
    }, `${label(row.oldCopy.itemNo)} marked keep this one`);
  }

  function toCollection(row: GoalToCollectionSuggestion) {
    run(async () => {
      const { moveCopyToCollectionAction } = await import("@/app/actions/collecting-goals");
      return moveCopyToCollectionAction(collectionId, row.copy.id);
    }, `${label(row.copy.itemNo)} is now in the collection`);
  }

  const suggested = lists.totals.replace + lists.totals.toCollection;

  return (
    <>
      <section style={CARD} data-testid="goal-suggestions">
        <div style={{ display: "flex", alignItems: "center", gap: "1rem", padding: "0.75rem 1rem" }}>
          <span style={{ fontWeight: 600 }}>Suggested {suggested > 0 ? `· ${suggested}` : ""}</span>
          <span style={MUTED}>
            What your goals make of the stock you already hold. Nothing here is stored: a row goes when you act on it.
          </span>
          {error && (
            <span style={{ marginLeft: "auto", fontSize: "0.8125rem", color: "var(--color-error)" }}>{error}</span>
          )}
        </div>
        {suggested === 0 ? (
          <p style={{ ...MUTED, margin: 0, padding: "0 1rem 1rem" }}>
            Nothing to suggest: no copy outside the collection is better than the one in it, and no stamp of a goal
            is held only outside it.
          </p>
        ) : (
          <>
            {lists.replace.map((row) => (
              <div
                key={row.key}
                style={{ ...ROW, gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr) auto" }}
              >
                <div>
                  <div style={{ ...MUTED, marginBottom: "0.375rem" }}>In the collection</div>
                  <ReplacementCopy
                    collectionId={collectionId}
                    collectionSlug={collectionSlug}
                    copy={row.oldCopy}
                    itemNo={row.oldCopy.itemNo}
                  />
                </div>
                <Tooltip content="Would be replaced by">
                  <span style={{ display: "inline-flex", color: "var(--color-text-muted)" }}>
                    <Icon name="replace" />
                  </span>
                </Tooltip>
                <div>
                  <div style={{ ...MUTED, marginBottom: "0.375rem" }}>
                    {row.by === "certificate" ? "Better: has the required certificate" : "Better condition"}
                  </div>
                  <ReplacementCopy
                    collectionId={collectionId}
                    collectionSlug={collectionSlug}
                    copy={row.newCopy}
                    itemNo={row.newCopy.itemNo}
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.375rem" }}>
                  <GoalTags goals={row.goals} />
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Tooltip content="Marks the copy in the collection keep this one: it is not proposed for replacement again.">
                      <DialogSecondaryButton disabled={isPending} onClick={() => keepMine(row)}>
                        Keep mine
                      </DialogSecondaryButton>
                    </Tooltip>
                    <Tooltip content="Records the replacement and marks the better copy In collection. Nothing moves until the pair is done above.">
                      <DialogSecondaryButton disabled={isPending} onClick={() => replace(row)}>
                        Replace {label(row.oldCopy.itemNo)}
                      </DialogSecondaryButton>
                    </Tooltip>
                  </div>
                </div>
              </div>
            ))}
            {lists.toCollection.map((row) => (
              <div key={row.key} style={{ ...ROW, gridTemplateColumns: "minmax(0, 1fr) auto" }}>
                <div>
                  <div style={{ ...MUTED, marginBottom: "0.375rem" }}>Held only outside the collection</div>
                  <ReplacementCopy
                    collectionId={collectionId}
                    collectionSlug={collectionSlug}
                    copy={row.copy}
                    itemNo={row.copy.itemNo}
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.375rem" }}>
                  <GoalTags goals={row.goals} />
                  <Tooltip content="Marks this copy In collection and nothing else. Where it lies is not changed.">
                    <DialogSecondaryButton disabled={isPending} onClick={() => toCollection(row)}>
                      To collection
                    </DialogSecondaryButton>
                  </Tooltip>
                </div>
              </div>
            ))}
            {more(lists.replace.length + lists.toCollection.length, suggested)}
          </>
        )}
      </section>

      <section style={CARD} data-testid="goal-to-certify">
        <div style={{ display: "flex", alignItems: "center", gap: "1rem", padding: "0.75rem 1rem" }}>
          <span style={{ fontWeight: 600 }}>
            To certify {lists.totals.toCertify > 0 ? `· ${lists.totals.toCertify}` : ""}
          </span>
          <span style={MUTED}>
            Copies in the collection whose value calls for a certificate they do not have. A work list for
            expertising, the most valuable first.
          </span>
        </div>
        {lists.totals.toCertify === 0 ? (
          <p style={{ ...MUTED, margin: 0, padding: "0 1rem 1rem" }}>
            Nothing to certify: every copy a goal asks a certificate of has one.
          </p>
        ) : (
          <>
            {lists.toCertify.map((row) => (
              <div key={row.key} style={{ ...ROW, gridTemplateColumns: "minmax(0, 1fr) auto" }}>
                <ReplacementCopy
                  collectionId={collectionId}
                  collectionSlug={collectionSlug}
                  copy={row.copy}
                  itemNo={row.copy.itemNo}
                />
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-end",
                    gap: "0.25rem",
                    fontSize: "0.8125rem",
                    textAlign: "right",
                  }}
                >
                  <GoalTags goals={[row.goal]} />
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.25rem",
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: 600,
                    }}
                  >
                    {amount(row.value)}
                    {row.valueEdition !== null && (
                      <>
                        <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>
                          ({row.valueEdition} edition)
                        </span>
                        <StalePriceIcon year={row.valueEdition} />
                      </>
                    )}
                  </span>
                  <span style={{ color: "var(--color-text-secondary)" }}>
                    requires {anyOf(row.acceptedStatusIds.map(statusName))} from {amount(row.minValue)}
                  </span>
                </div>
              </div>
            ))}
            {more(lists.toCertify.length, lists.totals.toCertify)}
          </>
        )}
        {lists.notChecked > 0 && (
          <p style={{ ...MUTED, margin: 0, padding: "0.5rem 1rem 0.75rem", borderTop: "1px solid var(--color-border)" }}>
            Not checked: {lists.notChecked} {lists.notChecked === 1 ? "copy" : "copies"} in the collection{" "}
            {lists.notChecked === 1 ? "has" : "have"} no catalogue value in {lists.notChecked === 1 ? "its" : "their"}{" "}
            condition, so no threshold could be compared. Price them on the{" "}
            <Link href={`/c/${collectionSlug}/inventory`} style={{ color: "var(--color-accent)" }}>
              Copies list
            </Link>
            .
          </p>
        )}
      </section>
    </>
  );
}
