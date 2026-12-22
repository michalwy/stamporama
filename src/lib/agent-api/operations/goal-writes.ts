import "server-only";
import { CollectingGoalNameTakenError, createCollectingGoal, listCollectingGoals, reorderCollectingGoals, updateCollectingGoal } from "../../collecting-goals";
import type { CollectingGoalData, CollectingGoalInput } from "../../collecting-goals";
import { getGoalBoard } from "../../collecting-goal-reads";
import { LadderError } from "../../collecting-goal-certificate-rules";
import { GoalFormatsError } from "../../collecting-goal-format-rules";
import { GoalScopeError } from "../../collecting-goal-scope-rules";
import {
  CertificatePresetNameTakenError,
  createCertificatePreset,
  listCertificatePresets,
  reorderCertificatePresets,
  updateCertificatePreset,
} from "../../certificate-presets";
import {
  ConditionPresetNameTakenError,
  createConditionPreset,
  listConditionPresets,
  reorderConditionPresets,
  updateConditionPreset,
} from "../../condition-presets";
import { PresetTiersError } from "../../condition-preset-rules";
import { CHECKLIST_KINDS } from "../../checklist-kind";
import { invalidRequest } from "../errors";
import {
  formatRowLabel,
  goalFigures,
  isSingle,
  namedFirst,
  parseLadderStep,
  parseScopeLine,
  resolveLineRow,
  splitFormatRow,
  splitTier,
  type AgentGoalFigures,
} from "../goal-writes";
import { optionalBoolean, optionalInteger, optionalString, requiredString, stringList } from "../params";
import { resolveVocabularyValue } from "../vocabulary";
import type {
  CertificateRequirementSetVocabularyEntry,
  CollectingGoalVocabularyEntry,
  CollectionVocabulary,
  ConditionPriorityVocabularyEntry,
} from "../vocabulary";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { readCollectionVocabulary } from "./vocabulary";

// The collecting goals, written (#3177; ADR-0087) — the owner's word of 2026-12-13 (#3123, decision
// 19): the assistant creates and edits collecting goals, their scope lines, condition priority
// presets and certificate requirement sets, pauses and resumes goals and puts all three in order.
//
// ## What stays absent
//
// **Deleting** a goal, a preset or a set — the owner's word covers creating and editing, and the
// pricing strategies before it (#2984) left delete out on the same kind of word. Marking a copy
// *keep this one* and accepting a replacement pair are not goals, lines or presets, and stay the
// collector's (`agent-api.md`, *What is deliberately absent*).
//
// ## Every write is the editor's own
//
// The domain calls are the ones the *Edit goal* dialog and Settings make (`createCollectingGoal`,
// `updateCollectingGoal`, `createConditionPreset`, …), and **every refusal is theirs**, relayed:
// a line's years, a format in two rows, a step with no status, a condition twice in a ranking. What
// this module adds is only the spelling — names for ids, one string per line, row and step — and
// **an edit restating what it does not change**: the domain replaces a goal whole, so whatever was
// not sent is filled in from the goal as it is stored.
//
// ## No preview
//
// A goal writes nothing but itself (ADR-0087): every status it reports is derived, so an edit is
// undone by the edit back, and nothing else — no copy, no offer, no replacement pair — moves. So
// these write at once, as `create_pricing_strategy` does, and **answer with the board's figures
// before and after** — for a goal, its own; for a preset or a set, every goal that names it — so the
// agent sees at once what the change did, which is what a preview would have told it.

// ── Shared ───────────────────────────────────────────────────────────────────

function relayingDomainRefusals<T>(run: () => Promise<T>): Promise<T> {
  return run().catch((error: unknown) => {
    if (
      error instanceof CollectingGoalNameTakenError ||
      error instanceof GoalScopeError ||
      error instanceof GoalFormatsError ||
      error instanceof LadderError ||
      error instanceof PresetTiersError ||
      error instanceof ConditionPresetNameTakenError ||
      error instanceof CertificatePresetNameTakenError
    ) {
      throw invalidRequest(error.message);
    }
    throw error;
  });
}

function nameOf(params: ParsedParams, required: boolean): string | null {
  const name = required ? requiredString(params, "name") : optionalString(params, "name");
  if (name !== null && name.trim() === "") throw invalidRequest('"name" may not be blank.');
  return name === null ? null : name.trim();
}

/** The board's figures by goal — read before and after a write. */
async function figuresByGoal(context: OperationContext): Promise<Map<string, AgentGoalFigures>> {
  const board = await getGoalBoard(context.ownerId, context.collectionId);
  return new Map(board.map((row) => [row.goalId, goalFigures(row)]));
}

/** A goal's figures, before and after — the before absent on a new goal. */
export interface AgentGoalChange {
  readonly goalId: string;
  readonly goal: string;
  readonly paused?: true;
  readonly before?: AgentGoalFigures;
  readonly now: AgentGoalFigures;
}

const EMPTY_FIGURES: AgentGoalFigures = {
  positions: 0,
  stamps: 0,
  statuses: { fine: 0, below_line: 0, without_certificate: 0, missing: 0 },
};

function goalChanges(
  goals: readonly { id: string; name: string; paused: boolean }[],
  before: ReadonlyMap<string, AgentGoalFigures> | null,
  after: ReadonlyMap<string, AgentGoalFigures>
): AgentGoalChange[] {
  return goals.map((goal) => ({
    goalId: goal.id,
    goal: goal.name,
    ...(goal.paused ? { paused: true as const } : {}),
    ...(before ? { before: before.get(goal.id) ?? EMPTY_FIGURES } : {}),
    now: after.get(goal.id) ?? EMPTY_FIGURES,
  }));
}

/** The certificate ladder sent, its statuses resolved. */
function ladderFrom(entries: readonly string[], vocabulary: CollectionVocabulary): CollectingGoalInput["ladder"] {
  return entries.map((entry) => {
    const step = parseLadderStep(entry);
    return {
      minValue: step.minValue,
      certificateStatusIds: step.statuses.map((status) =>
        resolveVocabularyValue(status, vocabulary.certificateStatuses, {
          vocabulary: "certificate status",
          parameter: "certificate_ladder",
        })
      ),
    };
  });
}

// ── Goals ────────────────────────────────────────────────────────────────────

const CLEARABLE = ["condition_priority", "certificate_requirements", "certificate_ladder", "formats"] as const;

const GOAL_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "condition_priority",
    in: "body",
    type: "string",
    required: false,
    description:
      "The condition priority preset the goal judges conditions by, by its name or id in the vocabulary's `conditionPriorities`. Left out of a new goal, it has no condition preference: any copy fills a position.",
  },
  {
    name: "checklist_kinds",
    in: "body",
    type: "string[]",
    required: false,
    description: "Whose stamps are the goal's positions: `standard`, `specialised` or both. A new goal counts `standard` when left out.",
    values: [...CHECKLIST_KINDS],
  },
  {
    name: "scope",
    in: "body",
    type: "string[]",
    required: false,
    description:
      "The goal's scope lines, replacing all of them, one string each of `name=value` pairs separated by `;`: `area` (required; an area's name or id — a name shared by two areas needs the id), `from` and `to` (years), `except=true` (takes what it names out of the goal), `checklist_kinds` (the line's own, comma-separated) and `formats` (the goal's format rows this line asks for, comma-separated, each by its name or by one of its formats). Example: `area=Poland; from=1944; to=1960`.",
  },
  {
    name: "formats",
    in: "body",
    type: "string[]",
    required: false,
    description:
      "Collect by format: the goal's format rows in order, replacing all of them, each the formats that fill it joined with `or` — `Horizontal pair or Vertical pair`, `(single)`. Each row is a position of its own for every stamp; a format may be in one row only, and no piece format (cover, piece) may be. `clear: [\"formats\"]` goes back to any format.",
  },
  {
    name: "certificate_requirements",
    in: "body",
    type: "string",
    required: false,
    description:
      "A certificate requirement set the goal names, by its name or id in the vocabulary's `certificateRequirementSets` — shared: changing the set changes every goal naming it. Not with `certificate_ladder`.",
  },
  {
    name: "certificate_ladder",
    in: "body",
    type: "string[]",
    required: false,
    description:
      "The goal's own certificate ladder, replacing it and any set it named: one step each, `<from value>: <status>, <status>` — from which catalogue value (base currency) which certificate statuses answer the requirement, such as `1000: Photo certificate, Guarantee`.",
  },
  {
    name: "paused",
    in: "body",
    type: "boolean",
    required: false,
    description: "true pauses the goal — kept, and silent everywhere until resumed; false resumes it.",
  },
];

/** What was sent about a goal, its names resolved — each field null where nothing was sent. */
interface GoalEdit {
  name: string | null;
  presetId: string | null | undefined;
  checklistKinds: readonly string[] | null;
  scope: readonly ReturnType<typeof parseScopeLine>[] | null;
  formats: { formatIds: (string | null)[] }[] | null | undefined;
  certPresetId: string | null | undefined;
  ladder: CollectingGoalInput["ladder"] | undefined;
  paused: boolean | null;
}

function goalEditFrom(params: ParsedParams, vocabulary: CollectionVocabulary, creating: boolean): GoalEdit {
  const clear = new Set(stringList(params, "clear"));
  for (const field of clear) {
    if (!(CLEARABLE as readonly string[]).includes(field)) {
      throw invalidRequest(`"${field}" cannot be cleared here.`, CLEARABLE);
    }
  }
  const sent = (name: string) => params[name] !== undefined && params[name] !== null;
  for (const field of clear) {
    if (sent(field)) throw invalidRequest(`"${field}" is both sent and cleared; do one.`);
  }

  const priority = optionalString(params, "condition_priority");
  const presetId = clear.has("condition_priority")
    ? null
    : priority === null
      ? undefined
      : resolveVocabularyValue(priority, vocabulary.conditionPriorities, {
          vocabulary: "condition priority",
          parameter: "condition_priority",
        });

  const set = optionalString(params, "certificate_requirements");
  const ladderSent = sent("certificate_ladder");
  if (set !== null && ladderSent) {
    throw invalidRequest('Send "certificate_requirements" (a shared set) or "certificate_ladder" (the goal\'s own), not both.');
  }
  const clearsCertificate = clear.has("certificate_requirements") || clear.has("certificate_ladder");
  const certPresetId =
    set !== null
      ? resolveVocabularyValue(set, vocabulary.certificateRequirementSets, {
          vocabulary: "certificate requirement set",
          parameter: "certificate_requirements",
        })
      : ladderSent || clearsCertificate
        ? null
        : undefined;
  const ladder = ladderSent
    ? ladderFrom(stringList(params, "certificate_ladder"), vocabulary)
    : set !== null || clearsCertificate
      ? []
      : undefined;

  const formatNames = new Set(vocabulary.formats.map((row) => row.name.trim().toLocaleLowerCase()));
  const formats = clear.has("formats")
    ? null
    : sent("formats")
      ? stringList(params, "formats").map((entry) => ({
          formatIds: splitFormatRow(entry, (name) => formatNames.has(name.trim().toLocaleLowerCase())).map((name) =>
            isSingle(name) && !formatNames.has(name.trim().toLocaleLowerCase())
              ? null
              : resolveVocabularyValue(name, vocabulary.formats, { vocabulary: "format", parameter: "formats" })
          ),
        }))
      : undefined;
  if (formats !== undefined && formats !== null && formats.length === 0) {
    throw invalidRequest('"formats" names no row; send `clear: ["formats"]` to collect any format.');
  }

  return {
    name: nameOf(params, creating),
    presetId,
    checklistKinds: sent("checklist_kinds") ? stringList(params, "checklist_kinds") : null,
    scope: sent("scope") ? stringList(params, "scope").map((entry, i) => parseScopeLine(entry, i)) : null,
    formats,
    certPresetId,
    ladder,
    paused: optionalBoolean(params, "paused"),
  };
}

/**
 * The goal to hand to the domain: what was sent over what is stored. A line naming format rows is
 * resolved against the rows the goal will have; a stored line's own choice follows its rows by id,
 * and is refused when a row it asks for is no longer the goal's — rather than quietly widening the
 * line to every row.
 */
function goalInput(
  edit: GoalEdit,
  stored: CollectingGoalData | null,
  vocabulary: CollectionVocabulary
): CollectingGoalInput {
  const formatName = new Map(vocabulary.formats.map((row) => [row.id, row.name]));
  const nameOfFormat = (id: string) => formatName.get(id) ?? id;

  // The rows: sent ones keep the id of a stored row holding the same formats, so a link narrowed to
  // that row stays good.
  const storedRows = stored?.formats ?? null;
  const sameFormats = (a: readonly (string | null)[], b: readonly (string | null)[]) =>
    a.length === b.length && a.every((id) => b.includes(id));
  const formats: CollectingGoalInput["formats"] =
    edit.formats === undefined
      ? storedRows
      : edit.formats === null
        ? null
        : edit.formats.map((row) => {
            const kept = storedRows?.find((s) => sameFormats(s.formatIds, row.formatIds));
            return kept ? { id: kept.id, formatIds: row.formatIds } : { formatIds: row.formatIds };
          });

  const areaOf = (area: string) => resolveVocabularyValue(area, vocabulary.areas, { vocabulary: "area", parameter: "scope" });
  const lines: CollectingGoalInput["lines"] =
    edit.scope !== null
      ? edit.scope.map((line, i) => ({
          areaId: areaOf(line.area),
          yearFrom: line.yearFrom,
          yearTo: line.yearTo,
          except: line.except,
          checklistKinds: line.checklistKinds,
          formatRows:
            line.formats === null
              ? null
              : line.formats.map((reference) => resolveLineRow(reference, formats ?? [], nameOfFormat, i)),
        }))
      : (stored?.lines ?? []).map((line, i) => {
          let formatRows: number[] | null = null;
          if (formats !== null && line.formatRowIds != null) {
            formatRows = line.formatRowIds.map((rowId) => {
              const at = formats.findIndex((row) => row.id === rowId);
              if (at < 0) {
                const area = vocabulary.areas.find((row) => row.id === line.areaId)?.name ?? line.areaId;
                throw invalidRequest(
                  `Scope line ${i + 1} (${area}) asks for a format row the goal no longer has; send "scope" with the rows each line asks for.`,
                  formats.map((row) => formatRowLabel(row.formatIds, nameOfFormat))
                );
              }
              return at;
            });
          }
          return {
            areaId: line.areaId,
            yearFrom: line.yearFrom,
            yearTo: line.yearTo,
            except: line.except,
            checklistKinds: line.checklistKinds,
            formatRows,
          };
        });

  const certPresetId = edit.certPresetId !== undefined ? edit.certPresetId : (stored?.certPresetId ?? null);
  const ladder =
    edit.ladder !== undefined
      ? edit.ladder
      : stored && stored.certPresetId === null
        ? stored.ladder.map((step) => ({ minValue: step.minValue, certificateStatusIds: step.certificateStatusIds }))
        : [];

  return {
    name: edit.name ?? stored?.name ?? "",
    presetId: edit.presetId !== undefined ? edit.presetId : (stored?.presetId ?? null),
    checklistKinds: edit.checklistKinds ?? stored?.checklistKinds ?? ["standard"],
    ...(edit.paused !== null ? { paused: edit.paused } : {}),
    lines,
    certPresetId,
    ladder,
    formats,
  };
}

/** A goal written: as the vocabulary now states it, with its figures before and after. */
export interface AgentGoalWritten {
  readonly goal: CollectingGoalVocabularyEntry;
  readonly before?: AgentGoalFigures;
  readonly now: AgentGoalFigures;
}

async function goalAnswer(
  context: OperationContext,
  goalId: string,
  before: AgentGoalFigures | null
): Promise<AgentGoalWritten> {
  const [vocabulary, after] = await Promise.all([readCollectionVocabulary(context), figuresByGoal(context)]);
  const goal = vocabulary.collectingGoals.find((row) => row.id === goalId);
  if (!goal) throw invalidRequest("The goal was saved but could not be read back. Read the vocabulary to see it.");
  return { goal, ...(before ? { before } : {}), now: after.get(goalId) ?? EMPTY_FIGURES };
}

export async function createGoalFromParams(context: OperationContext, params: ParsedParams): Promise<AgentGoalWritten> {
  const vocabulary = await readCollectionVocabulary(context);
  const edit = goalEditFrom(params, vocabulary, true);
  const input = goalInput(edit, null, vocabulary);
  const goalId = await relayingDomainRefusals(() =>
    createCollectingGoal(context.ownerId, context.collectionId, input)
  );
  return goalAnswer(context, goalId, null);
}

/** The goal a path names, by id or name — paused ones too. */
async function storedGoal(context: OperationContext, value: string): Promise<CollectingGoalData> {
  const goals = await listCollectingGoals(context.ownerId, context.collectionId);
  if (goals.length === 0) throw invalidRequest("The collection has no collecting goals yet; create one with `create_collecting_goal`.");
  const id = resolveVocabularyValue(value, goals, { vocabulary: "collecting goal", parameter: "goal_id" });
  return goals.find((goal) => goal.id === id)!;
}

const GOAL_FIELDS = ["name", "condition_priority", "checklist_kinds", "scope", "formats", "certificate_requirements", "certificate_ladder", "paused", "clear"];

export async function updateGoalFromParams(context: OperationContext, params: ParsedParams): Promise<AgentGoalWritten> {
  const stored = await storedGoal(context, requiredString(params, "goal_id"));
  if (GOAL_FIELDS.every((field) => params[field] === undefined || params[field] === null)) {
    throw invalidRequest("Nothing to change: send at least one of the goal's fields.", GOAL_FIELDS);
  }
  const vocabulary = await readCollectionVocabulary(context);
  const edit = goalEditFrom(params, vocabulary, false);
  const input = goalInput(edit, stored, vocabulary);
  const before = (await figuresByGoal(context)).get(stored.id) ?? EMPTY_FIGURES;
  await relayingDomainRefusals(() => updateCollectingGoal(context.ownerId, context.collectionId, stored.id, input));
  return goalAnswer(context, stored.id, before);
}

const NAME_PARAMETER = (what: string, required: boolean): ParameterSpec => ({
  name: "name",
  in: "body",
  type: "string",
  required,
  description: `The ${what}'s name, unique in the collection.`,
});

const CLEAR_GOAL_PARAMETER: ParameterSpec = {
  name: "clear",
  in: "body",
  type: "string[]",
  required: false,
  description:
    "What to take off: `condition_priority` (no condition preference), `certificate_requirements` or `certificate_ladder` (either: no certificate asked for — no set and no ladder of its own), `formats` (any format; the lines' own format choices go with the rows).",
  values: [...CLEARABLE],
};

const GOAL_RESULT = {
  kind: "object" as const,
  description:
    "`goal` — the goal as `get_collection_vocabulary`'s `collectingGoals` now states it — and its figures as the Goals screen counts them: `now` and, on an edit, `before`, each `positions`, `stamps` and `statuses` (`fine`, `below_line`, `without_certificate`, `missing`).",
};

export const createCollectingGoalOperation: Operation = {
  name: "create_collecting_goal",
  method: "POST",
  path: "/goals",
  description:
    "Create a collecting goal — what the collector is building and to what standard: its scope lines (areas and years), which kinds of checklists count, the condition priority preset it judges by, the certificate it asks for by value (a shared set or its own ladder) and, to collect by format, its format rows. It is the Goals screen's *New goal*: the goal speaks at once on every screen, and nothing else is written. Read the vocabulary first for the names.",
  writes: true,
  parameters: [NAME_PARAMETER("goal", true), ...GOAL_PARAMETERS],
  result: GOAL_RESULT,
  handler: async (context, params) => createGoalFromParams(context, params),
};

export const updateCollectingGoalOperation: Operation = {
  name: "update_collecting_goal",
  method: "PATCH",
  path: "/goals/{goal_id}",
  description:
    "Change a collecting goal — only what is sent changes, and a list sent (`scope`, `formats`, `certificate_ladder`, `checklist_kinds`) replaces the goal's whole list; `paused` pauses or resumes it. It is the *Edit goal* dialog's save: every status the goal reports follows at once, and nothing else moves — no copy, offer or replacement pair. No goal is deleted here.",
  writes: true,
  parameters: [
    {
      name: "goal_id",
      in: "path",
      type: "string",
      required: true,
      description: "The goal, by its name or id in the vocabulary's `collectingGoals`.",
    },
    NAME_PARAMETER("goal", false),
    ...GOAL_PARAMETERS,
    CLEAR_GOAL_PARAMETER,
  ],
  result: GOAL_RESULT,
  handler: async (context, params) => updateGoalFromParams(context, params),
};

// ── Orders ───────────────────────────────────────────────────────────────────

/** An order written: the whole list in its new order, by name. */
export interface AgentOrderWritten {
  readonly order: readonly string[];
  readonly changed: boolean;
}

async function writeOrder(
  rows: readonly { id: string; name: string }[],
  sent: readonly string[],
  what: "collecting goal" | "condition priority" | "certificate requirement set",
  parameter: string,
  write: (ids: string[]) => Promise<void>
): Promise<AgentOrderWritten> {
  if (sent.length === 0) throw invalidRequest(`"${parameter}" names at least one entry.`);
  const named = sent.map((value) => resolveVocabularyValue(value, rows, { vocabulary: what, parameter }));
  const current = rows.map((row) => row.id);
  const order = namedFirst(current, named);
  const changed = order.some((id, i) => id !== current[i]);
  if (changed) await write(order);
  const byId = new Map(rows.map((row) => [row.id, row.name]));
  return { order: order.map((id) => byId.get(id)!), changed };
}

const ORDER_RESULT = {
  kind: "object" as const,
  description: "`order` — every entry by name in its new order — and `changed`, false when that was already the order (nothing written).",
};

export const orderCollectingGoalsOperation: Operation = {
  name: "order_collecting_goals",
  method: "POST",
  path: "/goals/order",
  description:
    "Put the collecting goals in order — the Goals screen's drag, which the board and every goal list read. The goals sent come first, in the order sent; any goal not sent follows them, keeping its order.",
  writes: true,
  parameters: [
    { name: "goals", in: "body", type: "string[]", required: true, description: "Goals in the order they should read, by name or id." },
  ],
  result: ORDER_RESULT,
  handler: async (context, params) =>
    writeOrder(
      await listCollectingGoals(context.ownerId, context.collectionId),
      stringList(params, "goals"),
      "collecting goal",
      "goals",
      (ids) => reorderCollectingGoals(context.ownerId, context.collectionId, ids)
    ),
};

// ── Condition priority presets ───────────────────────────────────────────────

/** A preset or a set written: as the vocabulary now states it, and every goal naming it. */
export interface AgentConditionPriorityWritten {
  readonly conditionPriority: ConditionPriorityVocabularyEntry;
  readonly goals: readonly AgentGoalChange[];
}

function tiersFrom(entries: readonly string[], vocabulary: CollectionVocabulary): string[][] {
  if (entries.length === 0) throw invalidRequest('"tiers" names at least one tier, such as `MNH` or `MNH, MH`.');
  return entries.map((entry, i) =>
    splitTier(entry, i).map((condition) => {
      const id = resolveVocabularyValue(condition, vocabulary.conditions, { vocabulary: "condition", parameter: "tiers" });
      if (vocabulary.conditions.find((row) => row.id === id)?.priceOnly) {
        throw invalidRequest(`“${condition}” is a price column only, and a ranking takes the conditions a copy can be in.`);
      }
      return id;
    })
  );
}

const TIER_PARAMETERS = (required: boolean): ParameterSpec[] => [
  {
    name: "tiers",
    in: "body",
    type: "string[]",
    required,
    description:
      "The ranking, best first, replacing the whole of it: one tier each, the conditions of equal standing by name, abbreviation or id, comma-separated — `[\"MNH\", \"MH, MLH\", \"Used\"]`. A condition in no tier is one the preset says nothing about.",
  },
  {
    name: "good_enough_tiers",
    in: "body",
    type: "integer",
    required: false,
    description:
      "How many tiers, from the best, are good enough; a copy in a lower tier is held and reads *below the line*. Left out of a new preset, every tier is good enough; left out of an edit, the line stays where it was.",
  },
];

async function conditionPriorityAnswer(
  context: OperationContext,
  presetId: string,
  before: ReadonlyMap<string, AgentGoalFigures> | null
): Promise<AgentConditionPriorityWritten> {
  const [vocabulary, after] = await Promise.all([readCollectionVocabulary(context), figuresByGoal(context)]);
  const entry = vocabulary.conditionPriorities.find((row) => row.id === presetId);
  if (!entry) throw invalidRequest("The preset was saved but could not be read back. Read the vocabulary to see it.");
  const goals = (await listCollectingGoals(context.ownerId, context.collectionId)).filter((goal) => goal.presetId === presetId);
  return { conditionPriority: entry, goals: goalChanges(goals, before, after) };
}

export async function createConditionPriorityFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentConditionPriorityWritten> {
  const vocabulary = await readCollectionVocabulary(context);
  const name = nameOf(params, true)!;
  const tiers = tiersFrom(stringList(params, "tiers"), vocabulary);
  const presetId = await relayingDomainRefusals(() =>
    createConditionPreset(context.ownerId, context.collectionId, {
      name,
      tiers,
      goodEnoughTiers: optionalInteger(params, "good_enough_tiers"),
    })
  );
  return conditionPriorityAnswer(context, presetId, null);
}

export async function updateConditionPriorityFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentConditionPriorityWritten> {
  const presets = await listConditionPresets(context.ownerId, context.collectionId);
  if (presets.length === 0) throw invalidRequest("The collection has no condition priority presets yet; create one with `create_condition_priority`.");
  const id = resolveVocabularyValue(requiredString(params, "priority_id"), presets, {
    vocabulary: "condition priority",
    parameter: "priority_id",
  });
  const stored = presets.find((preset) => preset.id === id)!;
  const name = nameOf(params, false);
  const tiersSent = params.tiers !== undefined && params.tiers !== null;
  const line = optionalInteger(params, "good_enough_tiers");
  if (name === null && !tiersSent && line === null) {
    throw invalidRequest('Nothing to change: send "name", "tiers" or "good_enough_tiers".');
  }
  const vocabulary = await readCollectionVocabulary(context);
  const tiers = tiersSent ? tiersFrom(stringList(params, "tiers"), vocabulary) : stored.tiers;
  // The line stays where it was unless moved — kept only while the ranking still reaches it.
  const goodEnoughTiers =
    line !== null ? line : stored.goodEnoughTiers !== null && stored.goodEnoughTiers < tiers.length ? stored.goodEnoughTiers : null;
  const before = await figuresByGoal(context);
  await relayingDomainRefusals(() =>
    updateConditionPreset(context.ownerId, context.collectionId, stored.id, { name: name ?? stored.name, tiers, goodEnoughTiers })
  );
  return conditionPriorityAnswer(context, stored.id, before);
}

const PRESET_RESULT = (key: string, vocabularyKey: string) => ({
  kind: "object" as const,
  description: `\`${key}\` as \`get_collection_vocabulary\`'s \`${vocabularyKey}\` now states it, and \`goals\` — every goal naming it, with its figures \`now\` and, on an edit, \`before\` (\`positions\`, \`stamps\`, \`statuses\`).`,
});

export const createConditionPriorityOperation: Operation = {
  name: "create_condition_priority",
  method: "POST",
  path: "/condition-priorities",
  description:
    "Create a condition priority preset — the collector's ranking of conditions, best first, and the line below which a copy is held but *below the line* — which goals name to judge their copies by. It is Settings' *Condition priorities*.",
  writes: true,
  parameters: [NAME_PARAMETER("preset", true), ...TIER_PARAMETERS(true)],
  result: PRESET_RESULT("conditionPriority", "conditionPriorities"),
  handler: async (context, params) => createConditionPriorityFromParams(context, params),
};

export const updateConditionPriorityOperation: Operation = {
  name: "update_condition_priority",
  method: "PATCH",
  path: "/condition-priorities/{priority_id}",
  description:
    "Change a condition priority preset — rename it, replace its tiers, or move its line. **Every goal naming it reads the new ranking at once**; the answer gives each one's figures before and after. No preset is deleted here.",
  writes: true,
  parameters: [
    {
      name: "priority_id",
      in: "path",
      type: "string",
      required: true,
      description: "The preset, by its name or id in the vocabulary's `conditionPriorities`.",
    },
    NAME_PARAMETER("preset", false),
    ...TIER_PARAMETERS(false),
  ],
  result: PRESET_RESULT("conditionPriority", "conditionPriorities"),
  handler: async (context, params) => updateConditionPriorityFromParams(context, params),
};

export const orderConditionPrioritiesOperation: Operation = {
  name: "order_condition_priorities",
  method: "POST",
  path: "/condition-priorities/order",
  description:
    "Put the condition priority presets in order — Settings' drag, the order the goal editor offers them in. Those sent come first, in the order sent; the rest follow, keeping their order.",
  writes: true,
  parameters: [
    { name: "priorities", in: "body", type: "string[]", required: true, description: "Presets in the order they should read, by name or id." },
  ],
  result: ORDER_RESULT,
  handler: async (context, params) =>
    writeOrder(
      await listConditionPresets(context.ownerId, context.collectionId),
      stringList(params, "priorities"),
      "condition priority",
      "priorities",
      (ids) => reorderConditionPresets(context.ownerId, context.collectionId, ids)
    ),
};

// ── Certificate requirement sets ─────────────────────────────────────────────

export interface AgentCertificateRequirementsWritten {
  readonly certificateRequirements: CertificateRequirementSetVocabularyEntry;
  readonly goals: readonly AgentGoalChange[];
}

async function certificateSetAnswer(
  context: OperationContext,
  setId: string,
  before: ReadonlyMap<string, AgentGoalFigures> | null
): Promise<AgentCertificateRequirementsWritten> {
  const [vocabulary, after] = await Promise.all([readCollectionVocabulary(context), figuresByGoal(context)]);
  const entry = vocabulary.certificateRequirementSets.find((row) => row.id === setId);
  if (!entry) throw invalidRequest("The set was saved but could not be read back. Read the vocabulary to see it.");
  const goals = (await listCollectingGoals(context.ownerId, context.collectionId)).filter((goal) => goal.certPresetId === setId);
  return { certificateRequirements: entry, goals: goalChanges(goals, before, after) };
}

const LADDER_PARAMETER = (required: boolean): ParameterSpec => ({
  name: "certificate_ladder",
  in: "body",
  type: "string[]",
  required,
  description:
    "The set's ladder, replacing the whole of it: one step each, `<from value>: <status>, <status>` — from which catalogue value (base currency) which certificate statuses answer the requirement, such as `1000: Photo certificate, Guarantee`.",
});

export async function createCertificateRequirementsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentCertificateRequirementsWritten> {
  const vocabulary = await readCollectionVocabulary(context);
  const name = nameOf(params, true)!;
  const ladder = ladderFrom(stringList(params, "certificate_ladder"), vocabulary);
  const setId = await relayingDomainRefusals(() =>
    createCertificatePreset(context.ownerId, context.collectionId, { name, ladder })
  );
  return certificateSetAnswer(context, setId, null);
}

export async function updateCertificateRequirementsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentCertificateRequirementsWritten> {
  const sets = await listCertificatePresets(context.ownerId, context.collectionId);
  if (sets.length === 0) {
    throw invalidRequest("The collection has no certificate requirement sets yet; create one with `create_certificate_requirements`.");
  }
  const id = resolveVocabularyValue(requiredString(params, "set_id"), sets, {
    vocabulary: "certificate requirement set",
    parameter: "set_id",
  });
  const stored = sets.find((set) => set.id === id)!;
  const name = nameOf(params, false);
  const ladderSent = params.certificate_ladder !== undefined && params.certificate_ladder !== null;
  if (name === null && !ladderSent) throw invalidRequest('Nothing to change: send "name" or "certificate_ladder".');
  const vocabulary = await readCollectionVocabulary(context);
  const ladder = ladderSent
    ? ladderFrom(stringList(params, "certificate_ladder"), vocabulary)
    : stored.ladder.map((step) => ({ minValue: step.minValue, certificateStatusIds: step.certificateStatusIds }));
  const before = await figuresByGoal(context);
  await relayingDomainRefusals(() =>
    updateCertificatePreset(context.ownerId, context.collectionId, stored.id, { name: name ?? stored.name, ladder })
  );
  return certificateSetAnswer(context, stored.id, before);
}

export const createCertificateRequirementsOperation: Operation = {
  name: "create_certificate_requirements",
  method: "POST",
  path: "/certificate-requirements",
  description:
    "Create a certificate requirement set — a certificate ladder kept once under a name, which goals name instead of keeping their own (`update_collecting_goal` with `certificate_requirements`). It is Settings' *Certificate requirements*.",
  writes: true,
  parameters: [NAME_PARAMETER("set", true), LADDER_PARAMETER(true)],
  result: PRESET_RESULT("certificateRequirements", "certificateRequirementSets"),
  handler: async (context, params) => createCertificateRequirementsFromParams(context, params),
};

export const updateCertificateRequirementsOperation: Operation = {
  name: "update_certificate_requirements",
  method: "PATCH",
  path: "/certificate-requirements/{set_id}",
  description:
    "Change a certificate requirement set — rename it or replace its ladder. **The set is shared: every goal naming it asks for the new ladder at once**; the answer gives each one's figures before and after. No set is deleted here.",
  writes: true,
  parameters: [
    {
      name: "set_id",
      in: "path",
      type: "string",
      required: true,
      description: "The set, by its name or id in the vocabulary's `certificateRequirementSets`.",
    },
    NAME_PARAMETER("set", false),
    LADDER_PARAMETER(false),
  ],
  result: PRESET_RESULT("certificateRequirements", "certificateRequirementSets"),
  handler: async (context, params) => updateCertificateRequirementsFromParams(context, params),
};

export const orderCertificateRequirementsOperation: Operation = {
  name: "order_certificate_requirements",
  method: "POST",
  path: "/certificate-requirements/order",
  description:
    "Put the certificate requirement sets in order — Settings' drag, the order the goal editor offers them in. Those sent come first, in the order sent; the rest follow, keeping their order.",
  writes: true,
  parameters: [
    { name: "sets", in: "body", type: "string[]", required: true, description: "Sets in the order they should read, by name or id." },
  ],
  result: ORDER_RESULT,
  handler: async (context, params) =>
    writeOrder(
      await listCertificatePresets(context.ownerId, context.collectionId),
      stringList(params, "sets"),
      "certificate requirement set",
      "sets",
      (ids) => reorderCertificatePresets(context.ownerId, context.collectionId, ids)
    ),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const goalWritesOperations: readonly Operation[] = [
  createCollectingGoalOperation,
  updateCollectingGoalOperation,
  orderCollectingGoalsOperation,
  createConditionPriorityOperation,
  updateConditionPriorityOperation,
  orderConditionPrioritiesOperation,
  createCertificateRequirementsOperation,
  updateCertificateRequirementsOperation,
  orderCertificateRequirementsOperation,
];
