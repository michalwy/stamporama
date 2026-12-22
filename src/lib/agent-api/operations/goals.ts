import "server-only";
import { collectionDb } from "../../db-handles";
import { listCollectingGoals } from "../../collecting-goals";
import { goalLineReadings, goalLineText, hintFormatNames } from "../../collecting-goal-line-rules";
import type { GoalLine } from "../../collecting-goal-line-rules";
import { GOAL_FILTER_STATUSES, asGoalFilterStatus } from "../../collecting-goal-mark-rules";
import { getGoalMarks, getGoalPositionMarks, getIntakeGoalHints } from "../../collecting-goal-reads";
import { getGoalToCertifyList } from "../../collecting-goal-worklists";
import { generatedAmount, roundAmount } from "../../decimal-input";
import { formatItemNo } from "../../item-number";
import { listItemsPaginated } from "../../holdings/copy-list";
import { countStamps, listStampsPaginated } from "../../shell/stamp-reads";
import type { StampListFilterOpts } from "../../stamps";
import { holding } from "../collection-reads";
import { invalidRequest, notFound } from "../errors";
import {
  NO_CERTIFICATE,
  SINGLE_FORMAT,
  copyGoal,
  goalMatch,
  goalMatchGoal,
  goalPosition,
  goalRowName,
  goalToCertify,
  markSpeaksForCopy,
  resolveGoalRow,
  stampGoal,
} from "../goal-reads";
import type { GoalFormatRow } from "../../collecting-goal-format-rules";
import type {
  AgentCopyGoal,
  AgentGoalMatch,
  AgentGoalPosition,
  AgentGoalToCertify,
  AgentStampGoal,
  GoalNames,
} from "../goal-reads";
import { listResponse, parseListWindow } from "../list";
import type { ListResponse } from "../list";
import { optionalString, requiredString, stringList } from "../params";
import { resolveOptionalVocabularyValue, resolveVocabularyValue } from "../vocabulary";
import type { CollectionVocabulary } from "../vocabulary";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import {
  candidateLabelsFor,
  collectionPath,
  loadCatalogLabelling,
  loadCollectionHeader,
  loadLocationPaths,
} from "./reads-shared";
import { stampIdsFromRefs } from "./stamp-refs";
import { readCollectionVocabulary } from "./vocabulary";

// The collecting goals, read (#3132; ADR-0087) — *what am I missing*, *what would be an upgrade*,
// *is this lot worth it*, answered from the goals.
//
// ## What each of the issue's bullets became
//
// | #3132's bullet | here |
// | --- | --- |
// | the vocabulary lists presets and goals | two keys on `get_collection_vocabulary` (`vocabulary.ts`) |
// | a stamp's and a copy's reads state the goal status | `goals` on `get_stamp`, `get_copy` and every `list_holdings` row — `loadGoalSayings` below |
// | a goal's positions by status, paged | `list_goal_positions` |
// | the *To certify* list | `list_goal_to_certify` |
// | a match read: stamps offered at one grade | `match_goals` |
//
// ## Nothing here writes, and nothing here decides
//
// All three operations declare `writes: false`. Creating and editing goals, presets and sets is
// `goal-writes.ts`' (#3177, the owner's word of 2026-12-13); marking a copy *keep this one* and
// recording a replacement pair stay the collector's, on the screens.
//
// **Every figure and every verdict is a domain read's**, called and never restated — a second rule
// here would let the assistant and the screen disagree about what a goal is missing:
//
// - a status on a row is the desk's goal mark (`getGoalMarks`, #3128);
// - a goal's positions are the Stamps list under its Goal filter (`listStampsPaginated` with
//   `goal`, #3128), so the page an agent reads is the list the board's figure opens, in its order,
//   and each position's copies are `getGoalPositionMarks`;
// - *To certify* is the Replacements work list (`getGoalToCertifyList`, #3127), uncut;
// - a match is the intake hint's rule fed a stated line (`goalLineReadings`, #3130).

// ── Shared ───────────────────────────────────────────────────────────────────

/** The names a goal's ids are read through, straight from the dictionaries — the very `name`
 *  columns `get_collection_vocabulary` publishes, so a name read here can be sent anywhere. */
export async function loadGoalNames(collectionId: string): Promise<GoalNames> {
  const select = { id: true, name: true } as const;
  const [conditions, certificateStatuses, formats] = await Promise.all([
    collectionDb(collectionId).stampCondition.findMany({ where: { collectionId }, select }),
    collectionDb(collectionId).certificateStatus.findMany({ where: { collectionId }, select }),
    collectionDb(collectionId).stampFormat.findMany({ where: { collectionId }, select }),
  ]);
  const byId = (rows: readonly { id: string; name: string }[]) => new Map(rows.map((row) => [row.id, row.name]));
  return {
    conditions: byId(conditions),
    certificateStatuses: byId(certificateStatuses),
    formats: byId(formats),
  };
}

/** The same names out of a vocabulary already read. */
export function goalNamesOf(vocabulary: CollectionVocabulary): GoalNames {
  const byId = (rows: readonly { id: string; name: string }[]) => new Map(rows.map((row) => [row.id, row.name]));
  return {
    conditions: byId(vocabulary.conditions),
    certificateStatuses: byId(vocabulary.certificateStatuses),
    formats: byId(vocabulary.formats),
  };
}

/** What the active goals say of a page of stamps, told for a stamp or for one of its copies — a
 *  copy hears only the format row its own format is in (#3173). */
export interface GoalSayings {
  forStamp(stampId: string): AgentStampGoal[];
  forCopy(copy: { readonly id: string; readonly stampId: string; readonly formatId: string | null }): AgentCopyGoal[];
}

const NO_SAYINGS: GoalSayings = { forStamp: () => [], forCopy: () => [] };

/**
 * **The goal status of the stamps on a row or a page** — batched: one `getGoalMarks` whether it is
 * one stamp or a hundred. With no active goal it is one query and nothing else: the dictionaries
 * are read only when a goal covers something, so a collection without goals pays nothing for the
 * `goals` key it never carries.
 */
export async function loadGoalSayings(
  context: OperationContext,
  stampIds: readonly string[],
  names?: GoalNames
): Promise<GoalSayings> {
  const asked = [...new Set(stampIds)];
  if (asked.length === 0) return NO_SAYINGS;
  const marks = await getGoalMarks(context.ownerId, context.collectionId, asked);
  if (Object.keys(marks.byStamp).length === 0) return NO_SAYINGS;
  const resolved = names ?? (await loadGoalNames(context.collectionId));
  return {
    forStamp: (stampId) => (marks.byStamp[stampId] ?? []).map((mark) => stampGoal(stampId, mark, resolved)),
    forCopy: (copy) =>
      (marks.byStamp[copy.stampId] ?? [])
        .filter((mark) => markSpeaksForCopy(mark, copy.formatId))
        .map((mark) => copyGoal(copy, mark, resolved)),
  };
}

/**
 * The goal a name-or-id input names — paused ones too: a paused goal's own lists still answer, as
 * its figures on the Goals screen do.
 *
 * **Null in a collection with no goals at all**, which the callers answer with an empty list rather
 * than a refusal (#3132, *Done when*): there is nothing a name could have been mistyped against,
 * and *no goals, so nothing is missing from one* is the true answer. Where goals exist, a value
 * that names none of them is `resolveVocabularyValue`'s refusal, with the names that would work.
 */
export async function resolveGoal(
  context: OperationContext,
  value: string
): Promise<{ id: string; name: string; paused: boolean; formats: GoalFormatRow[] | null } | null> {
  const goals = await listCollectingGoals(context.ownerId, context.collectionId);
  if (goals.length === 0) return null;
  const id = resolveVocabularyValue(value, goals, { vocabulary: "collecting goal", parameter: "goal" });
  const goal = goals.find((entry) => entry.id === id)!;
  return { id: goal.id, name: goal.name, paused: goal.paused, formats: goal.formats };
}

// ── list_goal_positions ──────────────────────────────────────────────────────

export interface AgentGoalPositionsResponse extends ListResponse<AgentGoalPosition> {
  /** The goal the whole answer speaks for. Absent only in a collection with no goals, whose answer
   *  is an empty list. */
  readonly goalId?: string;
  readonly goal?: string;
  /** The goal is paused: it is kept and silent everywhere else, and still answers here. */
  readonly paused?: true;
  /** The format row read, by name, on a goal that collects by format (#3173). */
  readonly format?: string;
  /** The currency every threshold and value on a row is in. */
  readonly baseCurrency: string;
}

export async function readGoalPositions(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentGoalPositionsResponse> {
  const goal = await resolveGoal(context, requiredString(params, "goal"));
  const status = asGoalFilterStatus(requiredString(params, "status"));
  const window = parseListWindow(params);
  if (!goal) {
    const { baseCurrency } = await loadCollectionHeader(context);
    return { baseCurrency, ...listResponse([], 0, window) };
  }

  const names = await loadGoalNames(context.collectionId);
  const row = resolveGoalRow(goal, optionalString(params, "format"), names.formats);

  // The Stamps list under its Goal filter (#3128): the list the board's figure opens, in its order —
  // in the format row asked (#3173).
  const filter: StampListFilterOpts = {
    goal: { goalId: goal.id, status, ...(row ? { row: row.id } : {}) },
  };
  const [page, total, labelling, header] = await Promise.all([
    listStampsPaginated(context.ownerId, context.collectionId, {
      ...filter,
      offset: window.offset,
      pageSize: window.limit,
    }),
    countStamps(context.ownerId, context.collectionId, filter),
    loadCatalogLabelling(context.collectionId),
    loadCollectionHeader(context),
  ]);
  const read = await getGoalPositionMarks(
    context.ownerId,
    context.collectionId, goal.id,
    page.items.map((stamp) => stamp.id)
  );

  return {
    goalId: goal.id,
    goal: goal.name,
    ...(goal.paused ? { paused: true as const } : {}),
    ...(row ? { format: goalRowName(row, names.formats) } : {}),
    baseCurrency: header.baseCurrency,
    ...listResponse(
      page.items.map((stamp) => {
        const position = read.marks.get(stamp.id)?.find((m) => m.reading.rowId === (row?.id ?? null));
        const issue = stamp.issues[0];
        return goalPosition(
          {
            stampId: stamp.id,
            stampNo: stamp.stampNo,
            name: stamp.name,
            issuedYear: stamp.issuedYear,
            issueName: issue?.issueName ?? null,
            issueYear: issue?.issueYear ?? null,
            // A stamp the filter kept and the read no longer finds a position for changed between
            // the two queries; it is stated as the filter read it rather than dropped from a page.
            status: position?.mark.status ?? (status === "any" ? "missing" : status),
            copies: position?.reading.copies ?? [],
            servingItemId: position?.mark.serving?.itemId ?? null,
            betterConditionIds: position?.mark.betterConditionIds ?? [],
            certificate: position?.mark.certificate ?? { kind: "none" },
            value: position?.mark.value ?? null,
            valueEdition: position?.mark.serving?.valueEdition ?? null,
          },
          {
            catalogNumbers: labelling.labelFor(stamp.areaId, issue?.issueId ?? null, stamp.catalogNumbers),
            area: stamp.areaId ? (labelling.areaName.get(stamp.areaId) ?? null) : null,
            path: collectionPath(header, `/stamps/${stamp.id}`),
            names,
          }
        );
      }),
      total,
      window
    ),
  };
}

export const listGoalPositionsOperation: Operation = {
  name: "list_goal_positions",
  method: "GET",
  path: "/goals/positions",
  description:
    "The positions of one collecting goal that read a given status — what the goal is still missing, what it holds below its good-enough line, what it holds without the certificate its value asks for, or what is fine. A position is a stamp one of the goal's counted checklists names; a goal is what the collector is building (areas, years, a condition priority preset, a certificate ladder — `collectingGoals` in `get_collection_vocabulary`). This is the operation for `what am I missing` and `what could I upgrade`.",
  writes: false,
  parameters: [
    {
      name: "goal",
      in: "query",
      type: "string",
      required: true,
      description:
        "The goal to read — its name or id from `collectingGoals` in `get_collection_vocabulary`. A paused goal answers too.",
    },
    {
      name: "status",
      in: "query",
      type: "string",
      required: true,
      description:
        "Which positions to list. `missing`: nothing that counts is held in the collection. `below_line`: held, in a condition under the preset's good-enough line. `without_certificate`: held, and the stamp's value in that condition calls for a certificate the copy lacks. `fine`: held and asking for nothing — or marked keep this one. `any`: every position, each with its own status.",
      values: GOAL_FILTER_STATUSES,
    },
    {
      name: "format",
      in: "query",
      type: "string",
      required: false,
      description:
        "For a goal that collects by format (`formats` on the goal in `get_collection_vocabulary`): which format row to read — its name there, or any format in it (`(single)` is the single). Each row is a position of its own for every stamp, read from the copies in its formats only. Required when the goal has two or more rows; refused on a goal that collects any format.",
    },
  ],
  result: {
    kind: "list",
    description:
      "One row per position, in the Stamps list's order (by date of issue, then by the leading catalogue's number); `total` is how many positions read the status asked — the figure the goal's board shows, or that row's share of it on a goal that collects by format. The answer names its goal (`goalId`, `goal`; `paused: true` on a paused one; `format`, the row read, on a goal that collects by format) and the `baseCurrency` its values are in; a collection with no goals at all answers an empty list and names none. Each row is the stamp — `stampId`, `stampNo`, its name, `catalogNumbers`, `area`, `issue` — with its `status` and `held`: every copy held **in the collection** for the position, oldest first, each with `copyId`, `itemNo`, `condition`, `certificate` (absent with none), `format` (absent on a single), `serves: true` on the copy the status is read from, `keepThisOne: true` on a copy the collector marked so, `offList: true` on a copy whose condition the goal's preset does not list (held, and not counted by this goal), and its own `stampId` when it is a variant filed under the position's stamp. `held` is empty on a missing position; a copy that is for sale only, or still on its way, is not held in the collection and is not here — `list_holdings` with `stamp_id` shows those. `lookingFor` names the conditions the goal is looking for, best first: on a missing position those on or above the good-enough line, on a held one those in a higher tier than the copy held; absent when nothing is looked for. `certificate` is what the ladder asks of the serving copy: `state` (`met`, `unmet`, or `not_checked` when the stamp has no catalogue price in that condition, so no threshold could be compared), the `accepted` certificate statuses, the `fromValue` threshold reached and the `value` compared with it; absent where nothing is asked. When the primary catalogue's latest edition has no figure for the stamp in that condition, `value` is read from the newest older edition that has one, and `valueEdition` names that edition's year (absent on the latest edition).",
  },
  handler: async (context, params) => readGoalPositions(context, params),
};

// ── list_goal_to_certify ─────────────────────────────────────────────────────

export interface AgentGoalToCertifyResponse extends ListResponse<AgentGoalToCertify> {
  readonly baseCurrency: string;
  /** Copies in the collection no threshold could be checked against — their stamp has no catalogue
   *  price in their condition. Over every goal, whatever `goal` narrowed the rows to. */
  readonly notChecked: number;
}

export async function readGoalToCertify(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentGoalToCertifyResponse> {
  const goalRef = optionalString(params, "goal");
  const window = parseListWindow(params);
  const [list, header] = await Promise.all([
    getGoalToCertifyList(context.ownerId, context.collectionId),
    loadCollectionHeader(context),
  ]);
  // Resolved only when sent, and after the read: a collection with no goals answers an empty list
  // to the plain call rather than a refusal.
  const goal = goalRef === null ? null : await resolveGoal(context, goalRef);
  const entries = goal ? list.entries.filter((entry) => entry.goal.id === goal.id) : list.entries;
  const shown = entries.slice(window.offset, window.offset + window.limit);
  if (shown.length === 0) {
    return { baseCurrency: header.baseCurrency, notChecked: list.notChecked, ...listResponse([], entries.length, window) };
  }

  const copyIds = [...new Set(shown.map((entry) => entry.itemId))];
  const [page, labelling, locations, names] = await Promise.all([
    listItemsPaginated(context.ownerId, context.collectionId, { ids: copyIds, pageSize: copyIds.length }),
    loadCatalogLabelling(context.collectionId),
    loadLocationPaths(context.collectionId),
    loadGoalNames(context.collectionId),
  ]);
  const copies = new Map(page.items.map((copy) => [copy.id, copy]));

  return {
    baseCurrency: header.baseCurrency,
    notChecked: list.notChecked,
    ...listResponse(
      shown.flatMap((entry) => {
        const copy = copies.get(entry.itemId);
        // A copy that left between the two reads is no longer to certify.
        if (!copy) return [];
        return [
          goalToCertify(
            entry,
            // The copy as `list_holdings` states it — one copy, one spelling.
            holding(copy, {
              catalogNumbers: labelling.labelFor(copy.areaId, copy.issueId, copy.catalogNumbers),
              candidateLabels: candidateLabelsFor(labelling, copy),
              location: locations.pathFor(copy.locationId),
            }),
            names.certificateStatuses
          ),
        ];
      }),
      entries.length,
      window
    ),
  };
}

export const listGoalToCertifyOperation: Operation = {
  name: "list_goal_to_certify",
  method: "GET",
  path: "/goals/to-certify",
  description:
    "The collector's *To certify* list: copies held in the collection whose stamp is worth enough, in the copy's condition, that a collecting goal asks for a certificate the copy does not have — what is worth sending for expertising, the most valuable first. A row is one copy in one goal, and names the goal. A copy marked keep this one is never listed.",
  writes: false,
  parameters: [
    {
      name: "goal",
      in: "query",
      type: "string",
      required: false,
      description:
        "Restrict to one goal — its name or id from `collectingGoals` in `get_collection_vocabulary`. Left out, every active goal's rows are listed.",
    },
  ],
  result: {
    kind: "list",
    description:
      "Rows by `value`, highest first. Each names its goal (`goalId`, `goal`) and the copy as `list_holdings` states one — `copyId`, `itemNo`, `stampId`, the stamp's name and `catalogNumbers`, `condition`, `format`, `location` and `locationRef` — with `certificate` when the copy carries one that does not answer the step. `value` is the stamp's catalogue value in the copy's condition, without a certificate, in `baseCurrency` — read from the newest older edition of the primary catalogue when its latest edition has no figure there, and then `valueEdition` names that edition's year; `fromValue` is the goal's threshold it reached and `accepted` the certificate statuses that would answer it. `notChecked` counts the copies no threshold could be checked against because their stamp has no catalogue price in their condition — over every goal, and never listed as rows: it is not known whether they need a certificate. A collection with no goals, or with no ladder on any goal, answers an empty list.",
  },
  handler: async (context, params) => readGoalToCertify(context, params),
};

// ── match_goals ──────────────────────────────────────────────────────────────

/** One grade for a batch of stamps. */
const MATCH_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "stamp_ids",
    in: "query",
    type: "string[]",
    required: true,
    description:
      "The stamps to ask about — what a counterparty or a lot offers, resolved to this collection's own stamp ids with `search_collection`. Ask about one grade at a time: send the stamps offered used in one call and the mint ones in another. A stamp may also be named by its short number, `st 123`.",
  },
  {
    name: "condition",
    in: "query",
    type: "string",
    required: true,
    description:
      "The grade the material is in. Required: a goal ranks conditions, so *would this be better* is unanswerable about material whose grade is unstated. Takes a name or abbreviation from `get_collection_vocabulary` (`MNH` works) or an id — one a copy can take, never a `priceOnly` price column.",
  },
  {
    name: "certificate",
    in: "query",
    type: "string",
    required: false,
    description:
      "The certificate the material carries, by name or id from `certificateStatuses`. Leave it out for material with none.",
  },
  {
    name: "format",
    in: "query",
    type: "string",
    required: false,
    description:
      "The physical format: a pair, a block, a strip. Leave it out for a single. Copies are compared within one format only.",
  },
];

export async function readGoalMatches(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentGoalMatch>> {
  const vocabulary = await readCollectionVocabulary(context);
  const stampIds = [...new Set(await stampIdsFromRefs(context, stringList(params, "stamp_ids"), "stamp_ids"))];
  if (stampIds.length === 0) {
    throw invalidRequest(
      '"stamp_ids" is empty. Resolve the stamps offered with `search_collection` and send their ids.'
    );
  }

  const conditionRef = requiredString(params, "condition");
  const conditionId = resolveVocabularyValue(conditionRef, vocabulary.conditions, {
    vocabulary: "condition",
    parameter: "condition",
  });
  if (vocabulary.conditions.find((entry) => entry.id === conditionId)?.priceOnly) {
    throw invalidRequest(
      `"${conditionRef}" is a price column only — a cover's price, not a copy's condition — so no material can be in it.`,
      vocabulary.conditions.filter((entry) => !entry.priceOnly).map((entry) => entry.name)
    );
  }
  const certificateStatusId = resolveOptionalVocabularyValue(
    optionalString(params, "certificate"),
    vocabulary.certificateStatuses,
    { vocabulary: "certificate status", parameter: "certificate" }
  );
  const formatId = resolveOptionalVocabularyValue(optionalString(params, "format"), vocabulary.formats, {
    vocabulary: "format",
    parameter: "format",
  });
  const line: GoalLine = { conditionId, certificateStatusId, formatId };

  const window = parseListWindow(params);
  // Paged over the stamps asked about: the caller chose the set.
  const asked = stampIds.slice(window.offset, window.offset + window.limit);

  const [stamps, hints, labelling] = await Promise.all([
    collectionDb(context.collectionId).stamp.findMany({
      where: { id: { in: asked }, collectionId: context.collectionId },
      select: {
        id: true,
        name: true,
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: {
          select: { issueId: true, issue: { select: { name: true, year: true } } },
          orderBy: { issueId: "asc" },
          take: 1,
        },
      },
    }),
    // What the intake hint reads (#3126), for the whole page at once.
    getIntakeGoalHints(context.ownerId, context.collectionId, asked),
    loadCatalogLabelling(context.collectionId),
  ]);

  const found = new Map(stamps.map((stamp) => [stamp.id, stamp]));
  const unknown = asked.filter((id) => !found.has(id));
  if (unknown.length > 0) {
    // Refused rather than left out: a row missing from the answer would read as *in no goal*, which
    // an agent cannot tell from a right answer.
    throw notFound(
      `${unknown.length === 1 ? "This stamp is" : `${unknown.length} of these stamps are`} not in this token's collection: ${unknown.slice(0, 5).join(", ")}. Resolve them with \`search_collection\` first.`
    );
  }

  const names = goalNamesOf(vocabulary);
  const nameOf = (dictionary: ReadonlyMap<string, string>) => (id: string) => dictionary.get(id) ?? id;
  const hintNames = {
    condition: nameOf(names.conditions),
    certificateStatus: nameOf(names.certificateStatuses),
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${hints.baseCurrency}`,
    itemNo: (itemNo: number) => formatItemNo(itemNo),
    ...hintFormatNames(hints),
  };
  const condition = nameOf(names.conditions)(conditionId);
  const certificate =
    certificateStatusId === null ? NO_CERTIFICATE : nameOf(names.certificateStatuses)(certificateStatusId);
  const format = formatId === null ? SINGLE_FORMAT : nameOf(names.formats)(formatId);

  return listResponse(
    asked.map((stampId) => {
      const stamp = found.get(stampId)!;
      const link = stamp.stampAreaLinks.find((l) => l.isPrimary) ?? stamp.stampAreaLinks[0];
      const membership = stamp.issueMemberships[0] ?? null;
      return goalMatch(
        {
          stampId,
          stampName: stamp.name,
          issueName: membership?.issue.name ?? null,
          issueYear: membership?.issue.year ?? null,
          // The hint's own rule, fed the stated line (#3130): one reading per goal covering the
          // stamp, none when no active goal does.
          goals: goalLineReadings(hints, stampId, line).map((reading) =>
            goalMatchGoal(reading, goalLineText(reading, line, hintNames), names.certificateStatuses)
          ),
        },
        {
          catalogNumbers: labelling.labelFor(
            link?.collectionAreaId ?? null,
            membership?.issueId ?? null,
            stamp.catalogNumbers
          ),
          condition,
          certificate,
          format,
        }
      );
    }),
    stampIds.length,
    window
  );
}

export const matchGoalsOperation: Operation = {
  name: "match_goals",
  method: "GET",
  path: "/goals/matches",
  description:
    "Given stamps a counterparty or a lot offers and the grade they are in, say what each would do for the collector's collecting goals — fill a missing position, be better than the copy held, be the same tier, be lower — and whether the certificate stated answers what the goal asks for at the stamp's value. It is the hint the app shows when a copy is taken in, asked before anything is bought.",
  writes: false,
  parameters: MATCH_PARAMETERS,
  result: {
    kind: "list",
    description:
      "One row per stamp asked about, in the order they were sent, echoing the `condition`, `certificate` and `format` asked at. `goals` has one entry per active goal covering the stamp and is **empty rather than absent** when none does — *in no goal* is an answer, not a dropped row. Each entry names its goal (`goalId`, `goal`) and states `outcome`: `fills` — nothing that counts is held in the collection, so the material would fill a missing position; `better` — it would rank above the best copy held; `same` — the same tier as the copy held; `lower` — the copy held ranks above it; `kept` — it would rank above the copy held, but the collector marked that copy keep this one, so the goal looks for nothing; `not_compared` — `reason` says why: `condition_not_on_list` (the goal's preset does not list the condition asked at), `held_condition_not_on_list`, `other_format` (only copies of another format are held; formats are never compared across) or `held_copy_not_settled` (the held copy is still one of several candidate stamps). `by` says what decided `better` or `lower`: `certificate` or `tier` — the certificate requirement is compared first, so a finer copy lacking the certificate its value asks for ranks below a held copy of which none is asked. `heldCopyId` and `heldItemNo` name the held copy the answer speaks about. `certificate` is the goal's requirement at the stamp's catalogue value in the condition asked at: `state` `met` or `unmet` against the certificate stated, with the `accepted` statuses, the `fromValue` threshold and the `value` compared — or `not_checked` when the stamp has no price in that condition; absent where nothing is asked. `says` is the same answer in the app's own words. A stamp id that is not in this collection is refused rather than answered.",
  },
  handler: async (context, params) => readGoalMatches(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const goalsOperations: readonly Operation[] = [
  listGoalPositionsOperation,
  listGoalToCertifyOperation,
  matchGoalsOperation,
];
