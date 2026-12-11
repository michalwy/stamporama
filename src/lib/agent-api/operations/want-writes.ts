import "server-only";
import { prisma } from "../../db";
import { COUNTING_CHECKLIST_MEMBER } from "../../issue-format-series";
import {
  closeWant,
  createWant,
  createWantsForIssues,
  listWantsPaginated,
  previewIssuesMissingWants,
  reopenWant,
  updateWant,
} from "../../wants";
import { WANT_PRIORITIES, isWantPriority, wantPriorityFromRank } from "../../want-rules";
import { WANT_DEPTHS, isWantDepth } from "../../want-depth-rules";
import type { WantAcceptanceInput } from "../../wants";
import type { WantPriority } from "../../want-rules";
import type { WantDepth } from "../../want-depth-rules";
import { invalidRequest, notFound } from "../errors";
import { optionalBoolean, optionalString, requiredString, stringList } from "../params";
import { resolveVocabularyValues } from "../vocabulary";
import type { CollectionVocabulary, VocabularyEntry, VocabularyName } from "../vocabulary";
import {
  ANY_VALUE,
  MISSING_WANTS_LISTED,
  MISSING_WANTS_MAX_ISSUES,
  NO_CERTIFICATE,
  SINGLE_FORMAT,
  missingWantsPreview,
  readAcceptanceAxis,
} from "../want-writes";
import type { AgentMissingWantsPreview } from "../want-writes";
import type { AgentWant } from "../want-reads";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { readCollectionVocabulary } from "./vocabulary";
import { loadCatalogLabelling, loadCollectionHeader } from "./reads-shared";
import { loadStampLabels, resolveStampRefMap } from "./stamp-refs";
import { INCLUDE_SPECIALISED_PARAMETER, includeSpecialisedParam } from "./checklist-type-params";
import { projectWants } from "./wants";

// Writing wants (#2981) — the owner opened them on 2026-12-11, lifting the absence #712 recorded.
//
// **Every write here is something the collector already does on the want list, through the very
// function the screen calls**, and undoes there: `createWant` is the add form (one stamp, or a whole
// checklist on the same terms), `updateWant` the edit dialog, `closeWant`/`reopenWant` the row's two
// buttons, and `previewIssuesMissingWants`/`createWantsForIssues` the Issues list's *Add missing to
// want list* over the issues it shows (#2664). No second rule decides what a want accepts, what is
// missing or what is already wanted — the agent and the screen cannot come to disagree.
//
// **What stays out, and why.** Deleting a want is not here: closing is the undoable form and the
// owner asked for no more. An edit never moves a want to another stamp — that is a different want,
// and the agent makes it with `create_want`. Nothing here reaches Colnect: a want reaches the Colnect
// want list only when the collector runs the Assistant extension's sync (`colnect-list-sync.md`).

// ── Shared ───────────────────────────────────────────────────────────────────

/** The three axes, each with the name its parameter has, its vocabulary and its null member. */
const AXES = [
  { parameter: "conditions", vocabulary: "condition", nullMember: null },
  { parameter: "certificates", vocabulary: "certificate status", nullMember: NO_CERTIFICATE },
  { parameter: "formats", vocabulary: "format", nullMember: SINGLE_FORMAT },
] as const satisfies readonly { parameter: string; vocabulary: VocabularyName; nullMember: string | null }[];

function acceptanceParameters(location: "body" | "query"): readonly ParameterSpec[] {
  return [
    {
      name: "conditions",
      in: location,
      type: "string[]",
      required: false,
      description: `The grades the want takes, by name or abbreviation from \`get_collection_vocabulary\` (\`MNH\` works) or id. \`["${ANY_VALUE}"]\` or an empty list means any grade — there is no "at least this grade".`,
    },
    {
      name: "certificates",
      in: location,
      type: "string[]",
      required: false,
      description: `The certificate statuses the want takes, by name or id. \`"${NO_CERTIFICATE}"\` is an uncertificated copy and may sit beside named ones — \`["${NO_CERTIFICATE}", "PZF"]\` is *none, or a PZF one*. \`["${ANY_VALUE}"]\` or an empty list means any.`,
    },
    {
      name: "formats",
      in: location,
      type: "string[]",
      required: false,
      description: `The physical formats the want takes, by name or id. \`"${SINGLE_FORMAT}"\` is a single stamp and may sit beside named formats — \`["${SINGLE_FORMAT}", "Pair"]\`. \`["${ANY_VALUE}"]\` or an empty list means any.`,
    },
  ];
}

const ACCEPTANCE_PARAMETERS = acceptanceParameters("body");

function entriesOf(vocabulary: CollectionVocabulary, name: (typeof AXES)[number]["vocabulary"]): readonly VocabularyEntry[] {
  if (name === "condition") return vocabulary.conditions;
  if (name === "certificate status") return vocabulary.certificateStatuses;
  return vocabulary.formats;
}

/** One axis as sent, resolved to ids — `null` for the axis's null member, and an empty set for any. */
function axisIds(
  vocabulary: CollectionVocabulary,
  axis: (typeof AXES)[number],
  values: readonly string[]
): (string | null)[] {
  const input = readAcceptanceAxis(values, axis.nullMember, axis.parameter);
  if (input.any) return [];
  const ids: (string | null)[] = [
    ...resolveVocabularyValues(input.names, entriesOf(vocabulary, axis.vocabulary), {
      vocabulary: axis.vocabulary,
      parameter: axis.parameter,
    }),
  ];
  if (input.withNull) ids.push(null);
  return ids;
}

/**
 * The acceptance set a call states. An axis the call left out is `current`'s — the want as it stands
 * on an edit, *any* on a create — so an edit that names only `conditions` leaves the certificates and
 * formats alone.
 */
function acceptanceFrom(
  vocabulary: CollectionVocabulary,
  params: ParsedParams,
  current: WantAcceptanceInput
): WantAcceptanceInput {
  const read = (axis: (typeof AXES)[number], kept: (string | null)[]) =>
    params[axis.parameter] === undefined ? kept : axisIds(vocabulary, axis, stringList(params, axis.parameter));
  return {
    // A condition is never null — the axis has no null member — so the filter only narrows the type.
    conditionIds: read(AXES[0], current.conditionIds).filter((id): id is string => id !== null),
    certificateStatusIds: read(AXES[1], current.certificateStatusIds),
    formatIds: read(AXES[2], current.formatIds),
  };
}

const ANY_ACCEPTANCE: WantAcceptanceInput = { conditionIds: [], certificateStatusIds: [], formatIds: [] };

const PRIORITY_PARAMETER: ParameterSpec = {
  name: "priority",
  in: "body",
  type: "string",
  required: false,
  values: WANT_PRIORITIES,
  description: "How urgent the want is: `high`, `normal` or `low`.",
};

function priorityFrom(params: ParsedParams, fallback: WantPriority): WantPriority {
  const value = optionalString(params, "priority");
  // The parser has refused anything outside `values` already; this narrows the type.
  return value !== null && isWantPriority(value) ? value : fallback;
}

/** The wants `ids` names, read back in `list_wants`' shape — the same tallies and catalogue range. */
async function readWantsBack(context: OperationContext, ids: readonly string[]): Promise<AgentWant[]> {
  if (ids.length === 0) return [];
  const [page, vocabulary, header, labelling] = await Promise.all([
    listWantsPaginated(context.ownerId, context.collectionId, {
      status: "all",
      wantIds: [...ids],
      offset: 0,
      pageSize: ids.length,
    }),
    readCollectionVocabulary(context),
    loadCollectionHeader(context),
    loadCatalogLabelling(context.collectionId),
  ]);
  return projectWants(page.items, vocabulary, header, labelling);
}

const WANT_ID_PARAMETER: ParameterSpec = {
  name: "wantId",
  in: "path",
  type: "string",
  required: true,
  description: "The want's id, `wantId` on a `list_wants` row.",
};

/** The want named, as it stands, or a refusal when it is not this collection's. */
async function wantInCollection(context: OperationContext, wantId: string) {
  const row = await prisma.want.findFirst({
    where: { id: wantId, collectionId: context.collectionId },
    select: {
      id: true,
      stampId: true,
      priority: true,
      notes: true,
      closedAt: true,
      conditions: { select: { conditionId: true } },
      certificateStatuses: { select: { certificateStatusId: true } },
      formats: { select: { formatId: true } },
    },
  });
  if (!row) {
    throw notFound(
      `No want with id "${wantId}" is in this token's collection. Use \`list_wants\` to find the right id.`
    );
  }
  return row;
}

// ── create_want ──────────────────────────────────────────────────────────────

export async function createWantFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ created: number; skipped: number; wants: AgentWant[] }> {
  const stampRef = optionalString(params, "stamp");
  const checklistId = optionalString(params, "checklist_id");
  if ((stampRef === null) === (checklistId === null)) {
    throw invalidRequest(
      'Send exactly one of "stamp" — one stamp\'s want — or "checklist_id" — a want for every stamp of a checklist, on the same terms.'
    );
  }

  let stampId: string | null = null;
  if (stampRef !== null) {
    stampId = (await resolveStampRefMap(context, [stampRef], "stamp")).get(stampRef.trim())!;
  } else {
    const checklist = await prisma.checklist.findFirst({
      where: { id: checklistId!, collectionId: context.collectionId },
      select: { name: true, _count: { select: { stamps: { where: COUNTING_CHECKLIST_MEMBER } } } },
    });
    if (!checklist) {
      throw notFound(
        `No checklist with id "${checklistId}" is in this token's collection. Use \`list_checklists\` to find the right id.`
      );
    }
    if (checklist._count.stamps === 0) {
      throw invalidRequest(`"${checklist.name}" has no stamps on it yet, so there is nothing to want.`);
    }
  }

  const vocabulary = await readCollectionVocabulary(context);
  const acceptance = acceptanceFrom(vocabulary, params, ANY_ACCEPTANCE);
  const result = await createWant(context.ownerId, context.collectionId, {
    ...acceptance,
    stampId,
    checklistId,
    priority: priorityFrom(params, "normal"),
    notes: optionalString(params, "note"),
  });
  return { created: result.created, skipped: result.skipped, wants: await readWantsBack(context, result.ids) };
}

export const createWantOperation: Operation = {
  name: "create_want",
  method: "POST",
  path: "/wants",
  description:
    "Put a stamp on the want list, or every stamp of a checklist on the same terms — the want form's *whole set*. A want is a stamp plus what the collector would accept of it: the grades, certificate statuses and formats, each left as any unless narrowed. Wanting a better copy of a stamp already held is ordinary, so held stamps are not skipped; for *only what I am missing*, use `add_missing_wants`.",
  writes: true,
  parameters: [
    {
      name: "stamp",
      in: "body",
      type: "string",
      required: false,
      description:
        "The stamp: its id, its short number (`st 123`), or a catalogue number naming only it, such as `Mi 123a`. Leave it out when sending `checklist_id`.",
    },
    {
      name: "checklist_id",
      in: "body",
      type: "string",
      required: false,
      description:
        "A checklist's id, from `list_checklists` or `find_checklist_gaps`, to want every stamp on it. A stamp already carrying an open want is skipped and counted. Leave it out when sending `stamp`.",
    },
    ...ACCEPTANCE_PARAMETERS,
    { ...PRIORITY_PARAMETER, description: "How urgent the want is: `high`, `normal` (the default) or `low`." },
    {
      name: "note",
      in: "body",
      type: "string",
      required: false,
      description: "The collector's own note on the want — *the one gap in the run*, *only with full gum*.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`created` — how many wants were written — `skipped` — stamps of a checklist that already carried an open want, so nothing was written for them — and `wants`, the new wants as `list_wants` states them. A single stamp is never skipped: a second want for it on other terms is a different intent.",
  },
  handler: async (context, params) => createWantFromParams(context, params),
};

// ── update_want ──────────────────────────────────────────────────────────────

export async function updateWantFromParams(context: OperationContext, params: ParsedParams): Promise<AgentWant> {
  const current = await wantInCollection(context, requiredString(params, "wantId"));
  const vocabulary = await readCollectionVocabulary(context);
  const acceptance = acceptanceFrom(vocabulary, params, {
    conditionIds: current.conditions.map((row) => row.conditionId),
    certificateStatusIds: current.certificateStatuses.map((row) => row.certificateStatusId),
    formatIds: current.formats.map((row) => row.formatId),
  });
  const note = optionalString(params, "note");
  const clearNote = optionalBoolean(params, "clear_note") ?? false;
  if (note !== null && clearNote) {
    throw invalidRequest('Send "note" to write the note or "clear_note" to take it off, not both. Nothing was changed.');
  }
  const status = optionalString(params, "status");
  const edits =
    AXES.some((axis) => params[axis.parameter] !== undefined) ||
    params.priority !== undefined ||
    note !== null ||
    clearNote;
  if (!edits && status === null) {
    throw invalidRequest(
      'Nothing to change was sent. Send "status" to close or reopen the want, or "conditions", "certificates", "formats", "priority", "note" or "clear_note" to edit it.'
    );
  }
  if (edits) {
    await updateWant(context.ownerId, current.id, {
      ...acceptance,
      stampId: current.stampId,
      priority: priorityFrom(params, wantPriorityFromRank(current.priority)),
      notes: clearNote ? null : (note ?? current.notes),
    });
  }
  // Closing is idempotent, as the row's button is: a want closed already keeps the moment it was
  // closed. Reopening an open want does nothing.
  if (status === "closed") await closeWant(context.ownerId, current.id);
  else if (status === "open" && current.closedAt !== null) await reopenWant(context.ownerId, current.id);
  return (await readWantsBack(context, [current.id]))[0];
}

export const updateWantOperation: Operation = {
  name: "update_want",
  method: "PATCH",
  path: "/wants/{wantId}",
  description:
    "Change a want: close it — the stamp was found, or the collector gave up on it — or reopen a closed one; change its urgency or note; or change what it accepts — narrow it to mint never hinged, or widen it back to any grade. Only what is sent changes: an acceptance list left out keeps the want's own. Closing keeps the want on the list as closed, with its terms, and nothing is deleted. A want stays on its stamp; for another stamp, create a want there.",
  writes: true,
  parameters: [
    WANT_ID_PARAMETER,
    {
      name: "status",
      in: "body",
      type: "string",
      required: false,
      values: ["open", "closed"],
      description:
        "`closed` to close the want, `open` to reopen a closed one. Sending the status it already has changes nothing, and a want closed twice keeps the moment it was first closed.",
    },
    ...ACCEPTANCE_PARAMETERS,
    PRIORITY_PARAMETER,
    {
      name: "note",
      in: "body",
      type: "string",
      required: false,
      description: "The want's new note, replacing the old one.",
    },
    {
      name: "clear_note",
      in: "body",
      type: "boolean",
      required: false,
      description: "true to take the want's note off.",
    },
  ],
  result: {
    kind: "object",
    description: "The want as `list_wants` now states it: `closedAt` is present on a closed want and absent on an open one.",
  },
  handler: async (context, params) => updateWantFromParams(context, params),
};

// ── preview_missing_wants / add_missing_wants ────────────────────────────────

function missingParameters(location: "body" | "query"): readonly ParameterSpec[] {
  return [
    {
      name: "issue_ids",
      in: location,
      type: "string[]",
      required: true,
      description: `The issues to want the missing stamps of, by id — one, or every issue \`list_issues\` returns for an area and years, at most ${MISSING_WANTS_MAX_ISSUES} at once.`,
    },
    ...acceptanceParameters(location),
    {
      name: "depth",
      in: location,
      type: "string",
      required: false,
      values: WANT_DEPTHS,
      description:
        "`main` (the default) wants one of each main stamp, any variant of it doing; `variants` wants every variant on its own. A run is one or the other — never an umbrella beside its variants.",
    },
    { ...INCLUDE_SPECIALISED_PARAMETER, in: location },
  ];
}

interface MissingRun {
  issueIds: string[];
  acceptance: WantAcceptanceInput;
  depth: WantDepth;
  includeSpecialised: boolean;
}

async function missingRunFrom(context: OperationContext, params: ParsedParams): Promise<MissingRun> {
  const issueIds = [...new Set(stringList(params, "issue_ids").map((id) => id.trim()))];
  if (issueIds.length === 0) {
    throw invalidRequest('"issue_ids" is empty. Name the issues by id, from `list_issues` or `search_collection`.');
  }
  if (issueIds.length > MISSING_WANTS_MAX_ISSUES) {
    throw invalidRequest(
      `"issue_ids" names ${issueIds.length} issues; one run takes at most ${MISSING_WANTS_MAX_ISSUES}. Split it into runs of that size.`
    );
  }
  const found = await prisma.issue.findMany({
    where: { id: { in: issueIds }, collectionId: context.collectionId },
    select: { id: true },
  });
  const known = new Set(found.map((row) => row.id));
  const unknown = issueIds.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    // A refusal, not a shorter run: an issue silently left out would read as *nothing missing there*.
    throw notFound(
      `${unknown.length === 1 ? "This issue is" : `${unknown.length} of these issues are`} not in this token's collection: ${unknown.slice(0, 5).join(", ")}. Nothing was changed. Use \`list_issues\` to find the right ids.`
    );
  }
  const depth = optionalString(params, "depth");
  const vocabulary = await readCollectionVocabulary(context);
  return {
    issueIds,
    acceptance: acceptanceFrom(vocabulary, params, ANY_ACCEPTANCE),
    depth: depth !== null && isWantDepth(depth) ? depth : "main",
    includeSpecialised: includeSpecialisedParam(params),
  };
}

export async function previewMissingWantsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentMissingWantsPreview> {
  const run = await missingRunFrom(context, params);
  const gap = await previewIssuesMissingWants(
    context.ownerId,
    context.collectionId,
    run.issueIds,
    run.acceptance,
    run.depth,
    run.includeSpecialised
  );
  const listed = gap.toCreateStampIds.slice(0, MISSING_WANTS_LISTED + 1);
  const labels = await loadStampLabels(context, listed);
  return missingWantsPreview(
    {
      issues: gap.issueCount,
      issuesWithoutChecklist: gap.issuesWithoutChecklist,
      issuesWithGaps: gap.issuesWithGaps,
      missing: gap.missingStampIds.length,
      toCreate: gap.toCreateStampIds.length,
    },
    listed.map((stampId) => {
      const label = labels.get(stampId);
      return {
        stampId,
        stampNo: label?.stampNo ?? 0,
        ...(label?.name ? { stamp: label.name } : {}),
        catalogNumbers: label?.catalogNumbers ?? [],
      };
    })
  );
}

export const previewMissingWantsOperation: Operation = {
  name: "preview_missing_wants",
  method: "GET",
  path: "/wants/missing",
  description:
    "What `add_missing_wants` would write, without writing it: the stamps the issues' checklists are missing on the stated terms and at the stated depth, and which of them no open want on those terms already covers. A copy counts as held through the variant tree, exactly as the issue page's completeness card counts it.",
  writes: false,
  parameters: missingParameters("query"),
  result: {
    kind: "object",
    description: `\`issues\` read, \`issuesWithoutChecklist\` — issues no checklist the run reads covers, so they add nothing — \`issuesWithGaps\`, \`missing\` — distinct stamps missing — and \`toCreate\`, those with no open want on these terms, which is what \`add_missing_wants\` would write. \`stamps\` names the first ${MISSING_WANTS_LISTED} of them; \`stampsTruncated\` says when there are more.`,
  },
  handler: async (context, params) => previewMissingWantsFromParams(context, params),
};

export async function addMissingWantsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ created: number; missing: number; alreadyWanted: number }> {
  const run = await missingRunFrom(context, params);
  const result = await createWantsForIssues(
    context.ownerId,
    context.collectionId,
    run.issueIds,
    run.acceptance,
    priorityFrom(params, "normal"),
    run.depth,
    run.includeSpecialised
  );
  return { created: result.created, missing: result.missing, alreadyWanted: result.missing - result.created };
}

export const addMissingWantsOperation: Operation = {
  name: "add_missing_wants",
  method: "POST",
  path: "/wants/missing",
  description:
    "Want everything the issues' checklists are still missing, on one set of terms, at one urgency and depth — the app's *Add missing to want list*. A stamp already carrying an open want on these terms is skipped, so running it twice writes nothing the second time, and no existing want is changed or closed. Check the run first with `preview_missing_wants`.",
  writes: true,
  parameters: [
    ...missingParameters("body"),
    { ...PRIORITY_PARAMETER, description: "The urgency every want of the run gets: `high`, `normal` (the default) or `low`." },
  ],
  result: {
    kind: "object",
    description:
      "`created` — the wants written — `missing` — distinct stamps missing over the run — and `alreadyWanted`, the missing stamps an open want on these terms already covered. Read the new wants with `list_wants`.",
  },
  handler: async (context, params) => addMissingWantsFromParams(context, params),
};
