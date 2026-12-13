"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LabelWithError } from "@/app/dialog-shell";
import {
  createConditionPresetAction,
  deleteConditionPresetAction,
  reorderConditionPresetsAction,
  updateConditionPresetAction,
} from "@/app/actions/condition-presets";
import type { ConditionPresetData } from "@/lib/condition-presets";
import { presetDraft, tiersForSaving, type PresetDraft } from "@/lib/condition-preset-edits";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import {
  collectingGoalsKey,
  conditionPresetsKey,
  useConditionPresets,
} from "@/app/c/[collectionSlug]/shared/use-collecting-goals";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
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
import { PresetTiersEditor } from "./preset-tiers-editor";

// The collection's condition priority presets (#3125; ADR-0087 §1) as a list beside the selected
// preset's ranking — which conditions are collected, in what order of preference, and from which
// tier down a copy is held only until a better one turns up. A collecting goal names one preset;
// the preset itself says nothing until a goal does.
//
// Unlike an acceptance profile, a preset is **pointed at, not copied**: editing one changes what
// every goal that names it reads, at once, and one that a goal names cannot be deleted. Both are
// said where they matter — in the list's hint and on the Delete button.

/** A stable empty list while the query is loading: `useReorderable` re-syncs on a new reference. */
const NO_PRESETS: ConditionPresetData[] = [];

/** The form field the ranking travels in — see `PresetFields`. */
const RANKING_FIELD = "ranking";

/** `a`, `a and b`, `a, b and c`. */
function listed(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function ConditionPrioritiesPanel({ collectionId }: { collectionId: string }) {
  const queryClient = useQueryClient();
  const { data: presets } = useConditionPresets(collectionId);
  // The conditions a copy can be in: a price column only is never offered (#2374).
  const { data: conditions } = useCollectionConditions(collectionId);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: conditionPresetsKey(collectionId) });
    // A goal's row writes its preset's name.
    void queryClient.invalidateQueries({ queryKey: collectingGoalsKey(collectionId) });
  }

  const list = useReorderable(
    presets ?? NO_PRESETS,
    (ids) => reorderConditionPresetsAction(collectionId, ids),
    refresh
  );
  const sel = useListSelection(list.items);
  const current = sel.adding ? null : sel.current;

  function abbreviation(id: string): string {
    const row = (conditions ?? []).find((c) => c.id === id);
    return row ? row.abbreviation || row.name : "—";
  }

  /** The ranking on the row: `MNH › MH = MNG ┃ U` — tiers best first, the line where it is not last. */
  function rankingSummary(preset: ConditionPresetData): string {
    if (preset.tiers.length === 0) return "No conditions yet";
    const tiers = preset.tiers.map((tier) => tier.map(abbreviation).join(" = "));
    const line = preset.goodEnoughTiers;
    if (line === null || line >= tiers.length) return tiers.join(" › ");
    return `${tiers.slice(0, line).join(" › ")} ┃ ${tiers.slice(line).join(" › ")}`;
  }

  function readInput(fd: FormData) {
    const ranking = JSON.parse(String(fd.get(RANKING_FIELD) ?? "null")) as {
      tiers: string[][];
      goodEnoughTiers: number | null;
    } | null;
    return {
      name: String(fd.get("name") ?? "").trim(),
      tiers: ranking?.tiers ?? [],
      goodEnoughTiers: ranking?.goodEnoughTiers ?? null,
    };
  }

  return (
    <>
      <AddRowAction label="Add priorities" onAdd={() => sel.startAdding()} />
      <ListDetail
        list={
          <ListPane
            caption={countLabel(list.items.length, "set of priorities", "sets of priorities")}
            hint="An order of preference among the conditions, which a collecting goal names. Editing one changes what every goal that names it reads. Drag a row to change the order they are offered in."
            error={list.error}
            empty={presets !== undefined && list.items.length === 0 && "No condition priorities yet."}
          >
            <ListRows label="Condition priorities">
              {list.items.map((preset) => (
                <ListRow
                  key={preset.id}
                  selected={current?.id === preset.id}
                  onSelect={() => sel.select(preset.id)}
                  drag={list.drag(preset.id)}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontWeight: 500 }}>{preset.name}</span>
                    <span
                      style={{
                        display: "block",
                        marginTop: "0.125rem",
                        fontSize: "0.8125rem",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {rankingSummary(preset)}
                    </span>
                  </span>
                  {preset.goals.length > 0 && (
                    <RowTag>{countLabel(preset.goals.length, "goal", "goals")}</RowTag>
                  )}
                </ListRow>
              ))}
            </ListRows>
          </ListPane>
        }
        detail={
          sel.adding || current ? (
            <DetailForm
              key={current ? current.id : "new"}
              title={current ? current.name : "New condition priorities"}
              context={
                current && current.goals.length > 0
                  ? `Used by ${listed(current.goals.map((g) => g.name))}`
                  : undefined
              }
              isNew={!current}
              onSave={(fd) =>
                current
                  ? updateConditionPresetAction(current.id, readInput(fd))
                  : createConditionPresetAction(collectionId, readInput(fd))
              }
              onSaved={() => {
                if (!current) sel.expectCreated();
                refresh();
              }}
              onCancelNew={sel.cancelAdding}
              remove={
                current
                  ? {
                      title: "Delete condition priorities",
                      message: (
                        <>
                          Delete <strong>{current.name}</strong>? No goal uses these priorities, so
                          nothing else changes. This cannot be undone.
                        </>
                      ),
                      // In use: refused before the click, with the goals that use it — the server
                      // refuses in the same words if one came to name it meanwhile.
                      disabledHint:
                        current.goals.length > 0
                          ? `Used by the ${current.goals.length === 1 ? "goal" : "goals"} ${listed(
                              current.goals.map((g) => g.name)
                            )}. Choose other priorities there first.`
                          : undefined,
                      run: () => deleteConditionPresetAction(current.id),
                      onDone: () => {
                        sel.cleared();
                        refresh();
                      },
                    }
                  : undefined
              }
            >
              <PresetFields preset={current} conditions={conditions ?? []} />
            </DetailForm>
          ) : presets === undefined ? null : (
            <DetailPlaceholder>
              No condition priorities yet. A collecting goal without them collects every condition
              alike.
            </DetailPlaceholder>
          )
        }
      />
    </>
  );
}

/**
 * A preset's name and ranking. The ranking is edited in state and reaches the pane's form as one
 * hidden field, since **everything the pane saves is a named form control** — that is how *unsaved*
 * is measured and how *Revert* restores it (#1471).
 */
function PresetFields({
  preset,
  conditions,
}: {
  preset: ConditionPresetData | null;
  conditions: Parameters<typeof PresetTiersEditor>[0]["conditions"];
}) {
  const [draft, setDraft] = useState<PresetDraft>(() =>
    presetDraft(preset ?? { tiers: [], goodEnoughTiers: null })
  );

  return (
    <Fields>
      <div>
        <LabelWithError htmlFor="f-preset-name">Name</LabelWithError>
        <TextInput
          id="f-preset-name"
          name="name"
          defaultValue={preset?.name ?? ""}
          placeholder="e.g. Mint first"
          required
          autoFocus={!preset}
          style={INPUT_STYLE}
        />
      </div>
      <input type="hidden" name={RANKING_FIELD} value={JSON.stringify(tiersForSaving(draft))} />
      <PresetTiersEditor conditions={conditions} draft={draft} onChange={setDraft} />
    </Fields>
  );
}
