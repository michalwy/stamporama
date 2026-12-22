"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LabelWithError } from "@/app/dialog-shell";
import {
  createCertificatePresetAction,
  deleteCertificatePresetAction,
  reorderCertificatePresetsAction,
  updateCertificatePresetAction,
} from "@/app/actions/certificate-presets";
import type { CertificatePresetData } from "@/lib/certificate-presets";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import { ladderDraft, draftLadder, type GoalDraftStep } from "@/lib/collecting-goal-draft";
import { ladderSummary } from "@/lib/collecting-goal-summaries";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";
import {
  certificatePresetsKey,
  collectingGoalsKey,
  useCertificatePresets,
} from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import {
  blankLadderStep,
  CertificateLadderRows,
} from "@/app/c/[collectionSlug]/goals/certificate-ladder-editor";
import {
  AddRowAction,
  DetailForm,
  DetailPlaceholder,
  Fields,
  INPUT_STYLE,
  ListDetail,
  ListPane,
  ListRow,
  ListRows,
  RowTag,
  countLabel,
  useListSelection,
  useReorderable,
} from "./list-detail";

// The collection's certificate requirement sets (#3171) as a list beside the selected set's ladder —
// from which catalogue value a copy needs which certificate. A collecting goal names one set, or keeps
// its own ladder; the set itself says nothing until a goal does.
//
// A set is **pointed at, not copied** (the owner, 2026-12-13, "Tak, zestaw wspólny"): editing one
// changes what every goal that names it reads, at once, and one that a goal names cannot be deleted —
// the same as Condition priorities beside it.

/** A stable empty list while the query is loading: `useReorderable` re-syncs on a new reference. */
const NO_SETS: CertificatePresetData[] = [];

/** The form field the ladder travels in — see `SetFields`. */
const LADDER_FIELD = "ladder";

/** `a`, `a and b`, `a, b and c`. */
function listed(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function CertificateRequirementsPanel({
  collectionId,
  baseCurrency,
}: {
  collectionId: string;
  baseCurrency: string;
}) {
  const queryClient = useQueryClient();
  const { data: sets } = useCertificatePresets(collectionId);
  const { data: statuses } = useCollectionCertificateStatuses(collectionId);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: certificatePresetsKey(collectionId) });
    // A goal's row writes its set's name, and every goal on the set reads its ladder.
    void queryClient.invalidateQueries({ queryKey: collectingGoalsKey(collectionId) });
  }

  const list = useReorderable(
    sets ?? NO_SETS,
    (ids) => reorderCertificatePresetsAction(collectionId, ids),
    refresh
  );
  const sel = useListSelection(list.items);
  const current = sel.adding ? null : sel.current;

  function statusName(id: string): string {
    return (statuses ?? []).find((s) => s.id === id)?.name ?? "—";
  }
  const amount = (v: number) => `${generatedAmount(roundAmount(v))} ${baseCurrency}`;

  /** The ladder on the form, read into what is handed in; a refusal in the editor's own words. */
  function readInput(fd: FormData) {
    const steps = JSON.parse(String(fd.get(LADDER_FIELD) ?? "[]")) as GoalDraftStep[];
    const ladder = draftLadder({ ladder: steps });
    if (!ladder.ok) throw new Error(ladder.message);
    return { name: String(fd.get("name") ?? "").trim(), ladder: ladder.value };
  }

  async function save(fd: FormData) {
    let input: ReturnType<typeof readInput>;
    try {
      input = readInput(fd);
    } catch (err) {
      return { status: "error" as const, message: (err as Error).message };
    }
    return current
      ? updateCertificatePresetAction(collectionId, current.id, input)
      : createCertificatePresetAction(collectionId, input);
  }

  return (
    <>
      <AddRowAction label="Add set" onAdd={() => sel.startAdding()} />
      <ListDetail
        list={
          <ListPane
            caption={countLabel(list.items.length, "set", "sets")}
            hint="Certificate requirements a collecting goal names. Editing a set changes every goal that uses it. Drag a row to change the order they are offered in."
            error={list.error}
            empty={sets !== undefined && list.items.length === 0 && "No certificate requirement sets yet."}
          >
            <ListRows label="Certificate requirements">
              {list.items.map((set) => (
                <ListRow
                  key={set.id}
                  selected={current?.id === set.id}
                  onSelect={() => sel.select(set.id)}
                  drag={list.drag(set.id)}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontWeight: 500 }}>{set.name}</span>
                    <span
                      style={{
                        display: "block",
                        marginTop: "0.125rem",
                        fontSize: "0.8125rem",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {ladderSummary(set.ladder, statusName, amount)}
                    </span>
                  </span>
                  <RowTag>{set.goals.length > 0 ? countLabel(set.goals.length, "goal", "goals") : "No goal"}</RowTag>
                </ListRow>
              ))}
            </ListRows>
          </ListPane>
        }
        detail={
          sel.adding || current ? (
            <DetailForm
              key={current ? current.id : "new"}
              title={current ? current.name : "New certificate requirements"}
              context={
                current && current.goals.length > 0
                  ? `Used by ${listed(current.goals.map((g) => g.name))}`
                  : undefined
              }
              isNew={!current}
              onSave={save}
              onSaved={() => {
                if (!current) sel.expectCreated();
                refresh();
              }}
              onCancelNew={sel.cancelAdding}
              remove={
                current
                  ? {
                      title: "Delete certificate requirements",
                      message: (
                        <>
                          Delete <strong>{current.name}</strong>? No goal uses this set, so nothing else
                          changes. This cannot be undone.
                        </>
                      ),
                      // In use: refused before the click, with the goals that use it — the server
                      // refuses in the same words if one came to name it meanwhile.
                      disabledHint:
                        current.goals.length > 0
                          ? `Used by the ${current.goals.length === 1 ? "goal" : "goals"} ${listed(
                              current.goals.map((g) => g.name)
                            )}. Choose other certificate requirements there first.`
                          : undefined,
                      run: () => deleteCertificatePresetAction(collectionId, current.id),
                      onDone: () => {
                        sel.cleared();
                        refresh();
                      },
                    }
                  : undefined
              }
            >
              <SetFields set={current} statuses={statuses ?? []} baseCurrency={baseCurrency} />
            </DetailForm>
          ) : sets === undefined ? null : (
            <DetailPlaceholder>
              No certificate requirement sets yet. Make one here, or with Save as a set… in a goal&apos;s
              own requirements.
            </DetailPlaceholder>
          )
        }
      />
    </>
  );
}

/**
 * A set's name and ladder. The ladder is edited in state and reaches the pane's form as one hidden
 * field, since **everything the pane saves is a named form control** — that is how *unsaved* is
 * measured and how *Revert* restores it (#1471).
 */
function SetFields({
  set,
  statuses,
  baseCurrency,
}: {
  set: CertificatePresetData | null;
  statuses: readonly CertificateStatusData[];
  baseCurrency: string;
}) {
  const [steps, setSteps] = useState<GoalDraftStep[]>(() => (set ? ladderDraft(set.ladder) : [blankLadderStep()]));
  // Keyless, so adding and removing an empty row that saves the same is no change.
  const carried = steps
    .filter((step) => step.minValue.trim() !== "" || step.certificateStatusIds.length > 0)
    .map(({ minValue, certificateStatusIds }) => ({
      minValue: minValue.trim(),
      certificateStatusIds: [...certificateStatusIds].sort(),
    }));

  return (
    <Fields>
      <div>
        <LabelWithError htmlFor="f-cert-set-name">Name</LabelWithError>
        <TextInput
          id="f-cert-set-name"
          name="name"
          defaultValue={set?.name ?? ""}
          placeholder="e.g. Standard certificates"
          required
          autoFocus={!set}
          style={INPUT_STYLE}
        />
      </div>
      <input type="hidden" name={LADDER_FIELD} value={JSON.stringify(carried)} />
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginBottom: "0.375rem" }}>
          <span style={{ fontSize: "0.875rem", fontWeight: 500 }}>Requirements</span>
          <InfoHint>
            From a catalogue value up, a copy needs one of the certificate statuses ticked. A status asked
            for from a higher value also satisfies the lower rows. Values are in {baseCurrency}.
          </InfoHint>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", maxWidth: "40rem" }}>
          <CertificateLadderRows
            steps={steps}
            onChange={setSteps}
            statuses={statuses}
            baseCurrency={baseCurrency}
          />
        </div>
        <button
          type="button"
          onClick={() => setSteps((s) => [...s, blankLadderStep()])}
          style={{
            marginTop: "0.5rem",
            border: "none",
            background: "transparent",
            padding: 0,
            color: "var(--color-accent)",
            cursor: "pointer",
            fontSize: "0.8125rem",
          }}
        >
          + Add requirement
        </button>
      </div>
    </Fields>
  );
}
