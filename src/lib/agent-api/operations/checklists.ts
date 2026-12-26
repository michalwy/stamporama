import "server-only";
import type { DbTransaction } from "../../db";
import { collectionDb } from "../../db-handles";
import {
  addStampsToIssueChecklist,
  addStampsToSpanningChecklist,
  CHECKLIST_ORDER,
  CHECKLIST_STAMP_ORDER,
  createChecklist,
  deleteChecklist,
  followIssueOrder,
  getChecklistUsage,
  renameChecklist,
  reorderChecklists,
  reorderChecklistStamps,
  setChecklistStamps,
} from "../../checklists";
import { getIssueChecklistGaps } from "../../checklist-gaps";
import { placeAmongThemselves } from "../../checklist-order";
import { translationsByLanguage } from "../../translations";
import {
  agentChecklist,
  checklistElsewhere,
  checklistGap,
  checklistInUse,
  compareChecklistOrder,
  issueOf,
  resolveChecklistRefs,
  stampsNotOnIssue,
  unfoundChecklist,
  unfoundStamp,
  type AgentChecklist,
  type AgentChecklistElsewhere,
  type AgentChecklistGaps,
  type AgentChecklistIssue,
  type AgentUnfoundChecklist,
  type AgentChecklistStamp,
  type AgentNamedStamp,
  type AgentUnfoundStamp,
} from "../checklist-reads";
import { invalidRequest, isApiError, notFound } from "../errors";
import { listResponse, parseListWindow, type ListResponse } from "../list";
import { optionalBoolean, optionalString, parseParameters, requiredString, stringList } from "../params";
import { checkBatchSize, countStatuses, parseLineFields, refused, type BatchRefusal } from "../batch";
import { readChecklistState, runChecklistUpdates, type ChecklistUpdateOutcome, type ChecklistUpdatesResult } from "../../checklist-updates";
import { checklistRefusalSentence, type ChecklistState, type ChecklistUpdate } from "../../checklist-update-rules";
import type { ChecklistKind } from "../../checklist-kind";
import type { TranslationValueMap } from "../../translations";
import { resolveCatalogStrings } from "./catalog";
import { CLEAR_NAMES_PARAMETER, NAMES_PARAMETER, translationWrites } from "./catalog-edits";
import {
  collectionPath,
  loadCatalogLabelling,
  loadCollectionHeader,
  type CollectionHeader,
} from "./reads-shared";
import { loadStampLabels, resolveShortStampRefs, resolveStampRefs, resolveStampRefsEach, stampNoOf } from "./stamp-refs";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import {
  CHECKLIST_TYPE_MEANING,
  checklistTypeParam,
  checklistTypeParameter,
  includeSpecialisedParam,
  INCLUDE_SPECIALISED_PARAMETER,
} from "./checklist-type-params";

// Checklists through the agent API (#1512): list and read them, create one on an issue or spanning
// several (#1416), rename it and set its translations, add stamps, remove stamps, set their order
// (#764), put an issue's checklist back to following the issue's order (#2208), set the order of an
// issue's checklists or of the spanning ones among themselves (#2679), and delete one nothing prints.
//
// **Every write is the app's own**, and the screens' rules hold unchanged: `createChecklist`,
// `renameChecklist`, `setChecklistStamps`, `reorderChecklistStamps`, `followIssueOrder`,
// `reorderChecklists` and `deleteChecklist` are the editors' writes; an add goes through `addStampsToSpanningChecklist` or, on an issue's own checklist,
// `addStampsToIssueChecklist`, which admits only that issue's stamps as its editor does. A checklist
// printed on an album card changes as it would from the screen: the card reports the difference
// (#778) at read time, and nothing is reprinted.
//
// **This lifts #1438's catalogue boundary for checklists only, and for exactly these operations.**
// `reorderChecklists` (the order of an issue's checklists) stayed out until #2679 lifted it; every
// other catalogue delete, move and reorder still does — `tests/unit/agent-api-operation-boundary.test.ts`.
//
// **Removing and ordering are idempotent** and name the entries they could not place, rather than
// refusing a batch over one stamp — or, ordering the checklists themselves, over one checklist. Adding is not: a stamp the call cannot name, or one an issue's
// checklist may not hold, refuses the whole call, because an add is a statement about what the set
// contains.
//
// **Every checklist answered carries its `type`** (#1617): standard or specialised. `create_checklist`
// and `update_checklist` set it; `list_checklists` lists the standard ones unless `include_specialised`
// is sent, or narrows to one type with `type` — asking for `specialised` is itself the request for
// them. A checklist named by id is read, changed and deleted whatever its type.

const CHECKLIST_ID_PARAMETER: ParameterSpec = {
  name: "checklist_id",
  in: "path",
  type: "string",
  required: true,
  description: "The checklist's id, from `list_checklists` or `get_issue`.",
};

// ── Reading ────────────────────────────────────────────────────────────────

interface LoadedChecklist {
  readonly id: string;
  readonly name: string;
  readonly issueId: string | null;
  readonly issue: { readonly id: string; readonly name: string | null; readonly year: number | null } | null;
}

async function loadChecklist(context: OperationContext, checklistId: string): Promise<LoadedChecklist> {
  const row = await collectionDb(context.collectionId).checklist.findFirst({
    where: { id: checklistId, collectionId: context.collectionId },
    select: { id: true, name: true, issueId: true, issue: { select: { id: true, name: true, year: true } } },
  });
  if (!row) {
    throw notFound(
      `No checklist with id "${checklistId}" is in this token's collection. Use \`list_checklists\` to find the right id.`
    );
  }
  return row;
}

function checklistPath(header: CollectionHeader, issueId: string | null): string {
  return collectionPath(header, issueId ? `/issues/${issueId}` : "/checklists");
}

/** The checklists named, stated in full and in the order given. */
async function describeChecklists(context: OperationContext, ids: readonly string[]): Promise<AgentChecklist[]> {
  if (ids.length === 0) return [];
  const [header, rows, entries] = await Promise.all([
    loadCollectionHeader(context),
    collectionDb(context.collectionId).checklist.findMany({
      where: { id: { in: [...ids] }, collectionId: context.collectionId },
      select: {
        id: true,
        name: true,
        kind: true,
        ownOrder: true,
        issueId: true,
        issue: { select: { id: true, name: true, year: true } },
        translations: { select: { language: true, name: true } },
        _count: { select: { stamps: true } },
      },
    }),
    collectionDb(context.collectionId).albumEntry.findMany({
      where: { checklistId: { in: [...ids] } },
      select: { checklistId: true, album: { select: { name: true } } },
      orderBy: { album: { name: "asc" } },
    }),
  ]);

  // The issues a checklist spanning issues reaches: every issue one of its stamps is filed under,
  // `listSpanningChecklists`' reading, ordered as the Issues list reads.
  const spanning = rows.filter((row) => row.issueId === null).map((row) => row.id);
  const covered = new Map<string, Map<string, { id: string; name: string | null; year: number | null; issueNo: number }>>();
  if (spanning.length > 0) {
    const onThem = await collectionDb(context.collectionId).checklistStamp.findMany({
      where: { checklistId: { in: spanning } },
      select: {
        checklistId: true,
        stamp: {
          select: {
            issueMemberships: {
              where: { issue: { collectionId: context.collectionId } },
              select: { issue: { select: { id: true, name: true, year: true, issueNo: true } } },
            },
          },
        },
      },
    });
    for (const row of onThem) {
      const issues = covered.get(row.checklistId) ?? new Map();
      for (const { issue } of row.stamp.issueMemberships) issues.set(issue.id, issue);
      covered.set(row.checklistId, issues);
    }
  }

  const albums = new Map<string, string[]>();
  for (const entry of entries) albums.set(entry.checklistId, [...(albums.get(entry.checklistId) ?? []), entry.album.name]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const coversIssues = [...(covered.get(id)?.values() ?? [])].sort(
      (a, b) =>
        (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER) || a.issueNo - b.issueNo
    );
    return [
      agentChecklist(
        {
          id: row.id,
          name: row.name,
          kind: row.kind,
          nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
          issue: row.issue,
          coversIssues,
          ownOrder: row.ownOrder,
          stampCount: row._count.stamps,
          albums: albums.get(id) ?? [],
        },
        checklistPath(header, row.issueId)
      ),
    ];
  });
}

async function describeChecklist(context: OperationContext, checklistId: string): Promise<AgentChecklist> {
  const [described] = await describeChecklists(context, [checklistId]);
  return described;
}

export async function listChecklistsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentChecklist>> {
  const window = parseListWindow(params);
  const issueId = optionalString(params, "issue_id");
  const spanning = optionalBoolean(params, "spanning");
  const name = optionalString(params, "name");
  const type = checklistTypeParam(params);
  const includeSpecialised = includeSpecialisedParam(params);
  if (issueId !== null && spanning === true) {
    throw invalidRequest('"issue_id" asks for one issue\'s own checklists and "spanning": true for those spanning issues. Send one or the other.');
  }
  if (issueId !== null) {
    const issue = await collectionDb(context.collectionId).issue.findFirst({ where: { id: issueId, collectionId: context.collectionId }, select: { id: true } });
    if (!issue) {
      throw notFound(`No issue with id "${issueId}" is in this token's collection. Use \`search_collection\` to find the right id.`);
    }
  }
  const keys = await collectionDb(context.collectionId).checklist.findMany({
    where: {
      collectionId: context.collectionId,
      ...(issueId !== null ? { issueId } : spanning === true ? { issueId: null } : spanning === false ? { issueId: { not: null } } : {}),
      ...(name !== null ? { name: { contains: name, mode: "insensitive" as const } } : {}),
      // A type asked for is that type; otherwise the specialised ones only when included (#1617).
      ...(type !== null ? { kind: type } : includeSpecialised ? {} : { kind: "standard" }),
    },
    select: { id: true, sortOrder: true, createdAt: true, issue: { select: { id: true, year: true, issueNo: true } } },
  });
  keys.sort(compareChecklistOrder);
  const page = keys.slice(window.offset, window.offset + window.limit).map((key) => key.id);
  return listResponse(await describeChecklists(context, page), keys.length, window);
}

export const listChecklistsOperation: Operation = {
  name: "list_checklists",
  method: "GET",
  path: "/checklists",
  description:
    "The collection's checklists — each a named set of stamps that counts as one complete unit — with the issue each belongs to, or, for one spanning issues, every issue its stamps come from. The ones spanning issues come first, then each issue's own in the order the Issues list reads. Only standard checklists are listed unless `include_specialised` is sent or `type` asks for specialised ones. A row is the whole checklist but its stamps; `list_checklist_stamps` reads those in order, and `find_checklist_gaps` what is missing. An issue's own checklist states `followsIssueOrder`: true while its stamps read in the issue's stamp order and follow it when the issue is reordered, false once it has an order of its own.",
  writes: false,
  parameters: [
    {
      name: "issue_id",
      in: "query",
      type: "string",
      required: false,
      description: "Only this issue's own checklists, by the issue's id from `search_collection` or `get_stamp`.",
    },
    {
      name: "spanning",
      in: "query",
      type: "boolean",
      required: false,
      description: "true for only the checklists spanning issues, false for only those belonging to one issue.",
    },
    { name: "name", in: "query", type: "string", required: false, description: "Only checklists whose name contains this text, ignoring case." },
    checklistTypeParameter(
      "query",
      `Only checklists of this type: ${CHECKLIST_TYPE_MEANING}. Asking for \`specialised\` lists them without \`include_specialised\`.`
    ),
    INCLUDE_SPECIALISED_PARAMETER,
  ],
  result: {
    kind: "list",
    description:
      "Checklists: `checklistId`, `name`, `type` (`standard` or `specialised`), `translatedNames` by language, `spansIssues`, its own `issue` or the `coversIssues` a spanning one reaches, `stampCount`, and the `albums` printing it — a checklist an album prints cannot be deleted here.",
  },
  handler: async (context, params) => listChecklistsFromParams(context, params),
};

export async function listChecklistStampsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<ListResponse<AgentChecklistStamp> & { checklist: AgentChecklist }> {
  const window = parseListWindow(params);
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const [total, rows] = await Promise.all([
    collectionDb(context.collectionId).checklistStamp.count({ where: { checklistId: checklist.id } }),
    collectionDb(context.collectionId).checklistStamp.findMany({
      where: { checklistId: checklist.id },
      orderBy: [...CHECKLIST_STAMP_ORDER],
      skip: window.offset,
      take: window.limit,
      select: { stampId: true },
    }),
  ]);
  const labels = await loadStampLabels(context, rows.map((row) => row.stampId));
  const items = rows.map((row, i) => {
    const label = labels.get(row.stampId);
    const stamp: AgentChecklistStamp = {
      position: window.offset + i + 1,
      stampId: row.stampId,
      stampNo: stampNoOf(labels, row.stampId),
      catalogNumbers: label?.catalogNumbers ?? [],
      ...(label?.name ? { name: label.name } : {}),
    };
    return stamp;
  });
  return { checklist: await describeChecklist(context, checklist.id), ...listResponse(items, total, window) };
}

export const listChecklistStampsOperation: Operation = {
  name: "list_checklist_stamps",
  method: "GET",
  path: "/checklists/{checklist_id}/stamps",
  description:
    "A checklist's stamps in the order the set reads — the collector's own order, which an album page prints as a row. Read this before changing a checklist's stamps or their order.",
  writes: false,
  parameters: [
    CHECKLIST_ID_PARAMETER,
  ],
  result: {
    kind: "list",
    description:
      "`checklist`, the checklist as `list_checklists` states it, and its stamps: `position` (1 is first), `stampId`, `stampNo` (its short number), `catalogNumbers` and `name`.",
  },
  handler: async (context, params) => listChecklistStampsFromParams(context, params),
};

// ── Creating and renaming ──────────────────────────────────────────────────

/** Other checklists beside it with the same name. Advisory, as in the collector's form: two with
 *  one name are indistinguishable wherever they are listed, and the collector may have a reason. */
async function namesakes(context: OperationContext, checklist: { id: string; name: string; issueId: string | null }) {
  const siblings = await collectionDb(context.collectionId).checklist.findMany({
    where: { collectionId: context.collectionId, issueId: checklist.issueId, id: { not: checklist.id } },
    select: { id: true, name: true },
  });
  const folded = checklist.name.trim().toLowerCase();
  return siblings.filter((sibling) => sibling.name.trim().toLowerCase() === folded).map((sibling) => sibling.id);
}

type WithNamesakes = AgentChecklist & { sameNameAs?: string[] };

async function withNamesakes(context: OperationContext, checklistId: string): Promise<WithNamesakes> {
  const checklist = await loadChecklist(context, checklistId);
  const [described, same] = await Promise.all([describeChecklist(context, checklistId), namesakes(context, checklist)]);
  return same.length > 0 ? { ...described, sameNameAs: same } : described;
}

export async function createChecklistFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<WithNamesakes> {
  const issueId = optionalString(params, "issue_id");
  if (issueId !== null) {
    const issue = await collectionDb(context.collectionId).issue.findFirst({ where: { id: issueId, collectionId: context.collectionId }, select: { id: true } });
    if (!issue) {
      throw notFound(`No issue with id "${issueId}" is in this token's collection. Use \`search_collection\` to find the right id.`);
    }
  }
  const translations = await translationWrites(context, params);
  const checklistId = await createChecklist(context.ownerId, context.collectionId, {
    issueId,
    name: requiredString(params, "name"),
    translations,
    kind: checklistTypeParam(params) ?? undefined,
  });
  return withNamesakes(context, checklistId);
}

const SAME_NAME_RESULT =
  "`sameNameAs` lists the ids of other checklists beside it — the issue's, or the other spanning ones — already called the same; the name is kept, as the collector's form keeps it, and says so only.";

export const createChecklistOperation: Operation = {
  name: "create_checklist",
  method: "POST",
  path: "/checklists",
  description:
    "Create an empty checklist — a named set of stamps counted as one complete unit — on one issue, or, without `issue_id`, one spanning issues (a thematic set, all Grosik 1928–1932). An issue's own checklist can hold only that issue's stamps; a spanning one any stamp. Give it the right `type`: a checklist of one stamp's variants — every colour, every perforation of it — is `specialised`; a set collected in everyday work is `standard`, the default. Then put stamps on it with `add_checklist_stamps`.",
  writes: true,
  parameters: [
    { name: "name", in: "body", type: "string", required: true, description: "The checklist's name in the collection's own language — `Basic set`, `Imperforate`." },
    NAMES_PARAMETER,
    {
      name: "issue_id",
      in: "body",
      type: "string",
      required: false,
      description: "The issue it belongs to, by id from `search_collection` or `get_stamp`. Leave it out for a checklist spanning issues.",
    },
    checklistTypeParameter("body", `Its type, \`standard\` when left out: ${CHECKLIST_TYPE_MEANING}.`),
  ],
  result: { kind: "object", description: `The checklist as \`list_checklists\` states it. ${SAME_NAME_RESULT}` },
  handler: async (context, params) => createChecklistFromParams(context, params),
};

export async function updateChecklistFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<WithNamesakes> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const name = optionalString(params, "name");
  const type = checklistTypeParam(params);
  const translations = await translationWrites(context, params);
  if (name === null && !translations && type === null) {
    throw invalidRequest('Nothing to change: send "name", "names", "clear_names" or "type".');
  }
  // `renameChecklist` writes the name whatever it is handed, so an unchanged one is restated.
  await renameChecklist(
    context.ownerId,
    context.collectionId,
    checklist.id,
    name ?? checklist.name,
    translations,
    type ?? undefined
  );
  return withNamesakes(context, checklist.id);
}

export const updateChecklistOperation: Operation = {
  name: "update_checklist",
  method: "PATCH",
  path: "/checklists/{checklist_id}",
  description:
    "Rename a checklist, set its names in other languages or change its `type` — only what is sent changes. A checklist made `specialised` drops out of every list, choice and count that does not include specialised ones, the app's included; nothing built on it — an album entry — changes. A checklist still called what its issue is called prints the issue's translations until it has its own; renaming it ends that. Its stamps are changed with `add_checklist_stamps`, `remove_checklist_stamps` and `set_checklist_order`.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
    { name: "name", in: "body", type: "string", required: false, description: "The new name in the collection's own language." },
    NAMES_PARAMETER,
    CLEAR_NAMES_PARAMETER,
    checklistTypeParameter("body", `Its new type: ${CHECKLIST_TYPE_MEANING}.`),
  ],
  result: { kind: "object", description: `The checklist as \`list_checklists\` now states it. ${SAME_NAME_RESULT}` },
  handler: async (context, params) => updateChecklistFromParams(context, params),
};

// ── Its stamps ─────────────────────────────────────────────────────────────

async function checklistStampIds(collectionId: string, checklistId: string): Promise<string[]> {
  const rows = await collectionDb(collectionId).checklistStamp.findMany({
    where: { checklistId },
    orderBy: [...CHECKLIST_STAMP_ORDER],
    select: { stampId: true },
  });
  return rows.map((row) => row.stampId);
}

async function namedStamps(context: OperationContext, stampIds: readonly string[]): Promise<AgentNamedStamp[]> {
  const labels = await loadStampLabels(context, stampIds);
  return stampIds.map((stampId) => ({
    stampId,
    stampNo: stampNoOf(labels, stampId),
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
  }));
}

const STAMPS_PARAMETER_TAIL =
  "each a stamp id, a stamp's short number (`st 123`), or a catalogue number naming only one stamp, such as `Mi 123a` — `resolve_catalog_numbers` shows what a number reaches.";

export async function addChecklistStampsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ checklist: AgentChecklist; added: AgentNamedStamp[]; alreadyOn: AgentNamedStamp[] }> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const stampIds = await resolveStampRefs(context, stringList(params, "stamps"), "stamps");
  if (checklist.issueId !== null) {
    const members = new Set(
      (
        await collectionDb(context.collectionId).issueMember.findMany({
          where: { issueId: checklist.issueId, stampId: { in: stampIds } },
          select: { stampId: true },
        })
      ).map((member) => member.stampId)
    );
    const outside = stampIds.filter((id) => !members.has(id));
    if (outside.length > 0) {
      throw stampsNotOnIssue(checklist.name, checklist.issue?.name ?? null, await namedStamps(context, outside));
    }
  }
  const before = new Set(await checklistStampIds(context.collectionId, checklist.id));
  if (checklist.issueId === null) {
    await addStampsToSpanningChecklist(context.ownerId, context.collectionId, checklist.id, stampIds);
  } else {
    await addStampsToIssueChecklist(context.ownerId, context.collectionId, checklist.id, stampIds);
  }
  const named = await namedStamps(context, stampIds);
  return {
    checklist: await describeChecklist(context, checklist.id),
    added: named.filter((stamp) => !before.has(stamp.stampId)),
    alreadyOn: named.filter((stamp) => before.has(stamp.stampId)),
  };
}

export const addChecklistStampsOperation: Operation = {
  name: "add_checklist_stamps",
  method: "POST",
  path: "/checklists/{checklist_id}/stamps",
  description:
    "Put stamps on a checklist. They join at the end of its order, in the order sent — or, on an issue's own checklist that follows the issue's stamp order (`followsIssueOrder`), each at its place in that order; one already on it stays where it is. An issue's own checklist holds only stamps filed under that issue, and any other is refused — use a checklist spanning issues for a set across several. A stamp that names nothing, or more than one stamp, refuses the whole call.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
    { name: "stamps", in: "body", type: "string[]", required: true, description: `The stamps to add, ${STAMPS_PARAMETER_TAIL}` },
  ],
  result: {
    kind: "object",
    description: "`checklist` as `list_checklists` now states it, `added` — the stamps put on it — and `alreadyOn`, those it already held.",
  },
  handler: async (context, params) => addChecklistStampsFromParams(context, params),
};

/**
 * The stamps `refs` name, leniently: an entry that names no single stamp is reported rather than
 * refusing the call, which is what makes a remove or an order idempotent over a stale list. A short
 * number (`st 123`) is read as one before anything else, as everywhere a stamp is named (#1574, #3676).
 */
async function resolveLeniently(
  context: OperationContext,
  refs: readonly string[],
  parameter: string
): Promise<{ stampIds: string[]; notFound: AgentUnfoundStamp[] }> {
  const wanted = [...new Set(refs.map((ref) => ref.trim()).filter((ref) => ref !== ""))];
  if (wanted.length === 0) {
    throw invalidRequest(`"${parameter}" must name at least one stamp — ${STAMPS_PARAMETER_TAIL}`);
  }
  const byShort = await resolveShortStampRefs(context, wanted);
  const rest = wanted.filter((ref) => !byShort.has(ref));
  const byId = new Set(
    (
      await collectionDb(context.collectionId).stamp.findMany({
        where: { id: { in: rest }, collectionId: context.collectionId },
        select: { id: true },
      })
    ).map((stamp) => stamp.id)
  );
  const numbers = rest.filter((ref) => !byId.has(ref));
  const resolutions = new Map(
    (await resolveCatalogStrings(context, numbers)).map((resolution, i) => [numbers[i], resolution])
  );
  const stampIds: string[] = [];
  const unfound: AgentUnfoundStamp[] = [];
  for (const ref of wanted) {
    const short = byShort.get(ref);
    if (short) {
      if ("stampId" in short) stampIds.push(short.stampId);
      else unfound.push({ input: ref, reason: short.reason });
      continue;
    }
    if (byId.has(ref)) {
      stampIds.push(ref);
      continue;
    }
    const resolution = resolutions.get(ref)!;
    if (resolution.verdict === "resolved") stampIds.push(resolution.stamps[0].stampId);
    else unfound.push(unfoundStamp(resolution));
  }
  return { stampIds: [...new Set(stampIds)], notFound: unfound };
}

export async function removeChecklistStampsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  checklist: AgentChecklist;
  removed: AgentNamedStamp[];
  notOnChecklist: AgentNamedStamp[];
  notFound: AgentUnfoundStamp[];
}> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const { stampIds, notFound: unfound } = await resolveLeniently(context, stringList(params, "stamps"), "stamps");
  const current = await checklistStampIds(context.collectionId, checklist.id);
  const on = new Set(current);
  const removing = new Set(stampIds.filter((id) => on.has(id)));
  if (removing.size > 0) {
    // The editor's own write: the set as it should be, the survivors keeping their order.
    await setChecklistStamps(context.ownerId, context.collectionId, checklist.id, current.filter((id) => !removing.has(id)));
  }
  const named = await namedStamps(context, stampIds);
  return {
    checklist: await describeChecklist(context, checklist.id),
    removed: named.filter((stamp) => removing.has(stamp.stampId)),
    notOnChecklist: named.filter((stamp) => !on.has(stamp.stampId)),
    notFound: unfound,
  };
}

export const removeChecklistStampsOperation: Operation = {
  name: "remove_checklist_stamps",
  method: "POST",
  path: "/checklists/{checklist_id}/stamps/remove",
  description:
    "Take stamps off a checklist. The stamps stay in the catalogue and in their issue; only the set stops counting them. The rest keep their order. Idempotent: a stamp not on the checklist, or an entry naming no single stamp, is reported and the others are still removed.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
    { name: "stamps", in: "body", type: "string[]", required: true, description: `The stamps to take off, ${STAMPS_PARAMETER_TAIL}` },
  ],
  result: {
    kind: "object",
    description:
      "`checklist` as `list_checklists` now states it, `removed`, `notOnChecklist` — stamps named that it did not hold — and `notFound`, each entry that named no single stamp with the reason.",
  },
  handler: async (context, params) => removeChecklistStampsFromParams(context, params),
};

export async function setChecklistOrderFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  checklist: AgentChecklist;
  placed: number;
  keptAfter: number;
  notOnChecklist: AgentNamedStamp[];
  notFound: AgentUnfoundStamp[];
}> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const { stampIds, notFound: unfound } = await resolveLeniently(context, stringList(params, "stamps"), "stamps");
  const current = await checklistStampIds(context.collectionId, checklist.id);
  const on = new Set(current);
  const placing = stampIds.filter((id) => on.has(id));
  if (placing.length > 0) await reorderChecklistStamps(context.ownerId, context.collectionId, checklist.id, placing);
  return {
    checklist: await describeChecklist(context, checklist.id),
    placed: placing.length,
    keptAfter: current.length - placing.length,
    notOnChecklist: await namedStamps(context, stampIds.filter((id) => !on.has(id))),
    notFound: unfound,
  };
}

export const setChecklistOrderOperation: Operation = {
  name: "set_checklist_order",
  method: "POST",
  path: "/checklists/{checklist_id}/order",
  description:
    "Set the order a checklist's stamps read in — the collector's manual order, which an album page prints as a row. The stamps sent come first, in the order sent; any stamp on it that was not sent follows them, keeping its relative order. Send every stamp to set the whole order. On an issue's own checklist this gives it an order of its own, as dragging its stamps does on the screen: it stops following the issue's stamp order (`followsIssueOrder` turns false) until `follow_issue_order` puts it back. Idempotent: a stamp not on the checklist, or an entry naming no single stamp, is reported and the rest are still placed. Nothing is added or removed.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
    { name: "stamps", in: "body", type: "string[]", required: true, description: `The stamps in the order they should read, ${STAMPS_PARAMETER_TAIL}` },
  ],
  result: {
    kind: "object",
    description:
      "`checklist` as `list_checklists` now states it, `placed` — how many stamps now lead the order as sent — `keptAfter`, how many were not sent and follow them, `notOnChecklist` and `notFound`. `list_checklist_stamps` reads the order back.",
  },
  handler: async (context, params) => setChecklistOrderFromParams(context, params),
};

export async function followIssueOrderFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ checklist: AgentChecklist }> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  if (checklist.issueId === null) {
    throw invalidRequest(
      `"${checklist.name}" spans issues and has no issue whose order it could follow; its order is always its own. Use \`set_checklist_order\` to change it.`
    );
  }
  await followIssueOrder(context.ownerId, context.collectionId, checklist.id);
  return { checklist: await describeChecklist(context, checklist.id) };
}

export const followIssueOrderOperation: Operation = {
  name: "follow_issue_order",
  method: "POST",
  path: "/checklists/{checklist_id}/order/follow-issue",
  description:
    "Put an issue's own checklist back to following the issue's stamp order — *Follow the issue's order* on the screen. Its stamps read at once as the issue's tree reads top to bottom, a stamp then its variants under it, and follow it whenever the issue is reordered; a stamp joining it takes its place in that order. Undoes the order of its own that `set_checklist_order` gave it. Idempotent: a checklist already following its issue is answered as it is. A checklist spanning issues has no issue to follow and is refused.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
  ],
  result: {
    kind: "object",
    description: "`checklist` as `list_checklists` now states it, `followsIssueOrder` true. `list_checklist_stamps` reads the order back.",
  },
  handler: async (context, params) => followIssueOrderFromParams(context, params),
};

// ── The order of the checklists themselves (#2679) ─────────────────────────

export async function orderChecklistsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{
  issue?: AgentChecklistIssue;
  spansIssues: boolean;
  changed: boolean;
  placed: number;
  checklists: AgentChecklist[];
  elsewhere: AgentChecklistElsewhere[];
  notFound: AgentUnfoundChecklist[];
}> {
  const issueId = optionalString(params, "issue_id");
  const spanning = optionalBoolean(params, "spanning") === true;
  if (issueId !== null && spanning) {
    throw invalidRequest('"issue_id" orders one issue\'s own checklists and "spanning": true the checklists spanning issues. Send one or the other.');
  }
  if (issueId === null && !spanning) {
    throw invalidRequest('Say whose checklists to order: "issue_id" for one issue\'s own, or "spanning": true for the checklists spanning issues.');
  }
  const issue =
    issueId === null
      ? null
      : await collectionDb(context.collectionId).issue.findFirst({
          where: { id: issueId, collectionId: context.collectionId },
          select: { id: true, name: true, year: true },
        });
  if (issueId !== null && !issue) {
    throw notFound(`No issue with id "${issueId}" is in this token's collection. Use \`search_collection\` to find the right id.`);
  }
  const refs = stringList(params, "checklists").filter((ref) => ref.trim() !== "");
  if (refs.length === 0) {
    throw invalidRequest('"checklists" must name at least one checklist, by id from `list_checklists` or by name.');
  }

  // Every one of them, the specialised included: their places are what the order is about (#1617).
  const scope = await collectionDb(context.collectionId).checklist.findMany({
    where: { collectionId: context.collectionId, issueId: issue?.id ?? null },
    orderBy: [...CHECKLIST_ORDER],
    select: { id: true, name: true },
  });
  const { placing, ambiguous, unmatched } = resolveChecklistRefs(refs, scope);
  const others =
    unmatched.length === 0
      ? []
      : await collectionDb(context.collectionId).checklist.findMany({
          where: { id: { in: unmatched }, collectionId: context.collectionId },
          select: { id: true, name: true, issue: { select: { id: true, name: true, year: true } } },
        });
  const otherById = new Map(others.map((row) => [row.id, row]));
  const scopeLabel = issue ? `the checklists of "${issue.name ?? issue.id}"` : "the checklists spanning issues";

  const current = scope.map((row) => row.id);
  const ordered = placeAmongThemselves(current, placing);
  const changed = ordered.some((id, i) => id !== current[i]);
  // The screen's own write, and only when it changes something: the same order sent again writes nothing.
  if (changed) await reorderChecklists(context.ownerId, context.collectionId, issue?.id ?? null, placing);

  const after = await collectionDb(context.collectionId).checklist.findMany({
    where: { collectionId: context.collectionId, issueId: issue?.id ?? null },
    orderBy: [...CHECKLIST_ORDER],
    select: { id: true },
  });
  return {
    ...(issue ? { issue: issueOf(issue) } : {}),
    spansIssues: issue === null,
    changed,
    placed: placing.length,
    checklists: await describeChecklists(context, after.map((row) => row.id)),
    elsewhere: unmatched.flatMap((ref) => {
      const row = otherById.get(ref);
      return row ? [checklistElsewhere(row)] : [];
    }),
    notFound: [
      ...ambiguous,
      ...unmatched.filter((ref) => !otherById.has(ref)).map((ref) => unfoundChecklist(ref, scopeLabel)),
    ],
  };
}

export const orderChecklistsOperation: Operation = {
  name: "order_checklists",
  method: "POST",
  path: "/checklists/order",
  description:
    "Set the order of one issue's own checklists among themselves, or of the checklists spanning issues among themselves, as dragging them in the checklists editor does. The order is the collector's and it matters: the issue's first standard checklist is the one a single-checklist badge shows and the one a new stamp of the issue joins by default. The checklists sent take the places they held among themselves, in the order sent; every checklist not sent keeps its place — so sending only the standard ones leaves each specialised one where it stands. Send them all to set the whole order. This orders the checklists; `set_checklist_order` orders the stamps on one. Idempotent: a checklist of another issue, or an entry naming none, is reported and the rest are still placed; the order the checklists already have is answered with `changed` false and nothing written.",
  writes: true,
  parameters: [
    {
      name: "issue_id",
      in: "body",
      type: "string",
      required: false,
      description: "The issue whose own checklists to order, by id from `search_collection` or `get_stamp`. Send this or `spanning`.",
    },
    {
      name: "spanning",
      in: "body",
      type: "boolean",
      required: false,
      description: "true to order the checklists spanning issues among themselves. Send this or `issue_id`.",
    },
    {
      name: "checklists",
      in: "body",
      type: "string[]",
      required: true,
      description: "The checklists in the order they should read, each by id from `list_checklists` or by its name — a name two of them share is reported, send the id.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`issue` (absent for the spanning ones), `spansIssues`, `changed` — false when they already read so and nothing was written — `placed`, how many of those sent took their places, `checklists`: every one of them, specialised included, in their new order as `list_checklists` states each, `elsewhere`: checklists sent that belong to another issue or the other kind, and `notFound`, each entry that named none with the reason.",
  },
  handler: async (context, params) => orderChecklistsFromParams(context, params),
};

// ── Deleting ───────────────────────────────────────────────────────────────

export async function deleteChecklistFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ deleted: { checklistId: string; name: string }; stampsKept: number }> {
  const checklist = await loadChecklist(context, requiredString(params, "checklist_id"));
  const usage = await getChecklistUsage(context.ownerId, context.collectionId, checklist.id);
  if (usage.albums.length > 0) throw checklistInUse(checklist.name, usage.albums);
  const stampsKept = await collectionDb(context.collectionId).checklistStamp.count({ where: { checklistId: checklist.id } });
  await deleteChecklist(context.ownerId, context.collectionId, checklist.id);
  return { deleted: { checklistId: checklist.id, name: checklist.name }, stampsKept };
}

/**
 * A checklist a file import wrote, as the import keeps it and its revert (#3111) reads it back: its
 * name, type, translated names and stamps in order — or null when it is gone. `tx` is the apply's
 * writing transaction, so the state kept is the one the row's own writes left.
 */
export async function checklistImportState(
  context: OperationContext,
  checklistId: string,
  tx?: DbTransaction
): Promise<ChecklistState | null> {
  return readChecklistState(tx ?? collectionDb(context.collectionId), context.collectionId, checklistId);
}

/**
 * A checklist a file import created, deleted by the import's revert (#3111) — on `delete_checklist`'s
 * rule: one an album prints is refused, with the albums named, and stays.
 */
export async function deleteImportedChecklist(context: OperationContext, checklistId: string): Promise<void> {
  const checklist = await loadChecklist(context, checklistId);
  const usage = await getChecklistUsage(context.ownerId, context.collectionId, checklist.id);
  if (usage.albums.length > 0) throw checklistInUse(checklist.name, usage.albums);
  await deleteChecklist(context.ownerId, context.collectionId, checklist.id);
}

export const deleteChecklistOperation: Operation = {
  name: "delete_checklist",
  method: "DELETE",
  path: "/checklists/{checklist_id}",
  description:
    "Delete a checklist. Its stamps stay in the catalogue and in their issues; only the set and its completeness figures go. A checklist an album prints is refused with the albums named — `list_checklists` states them — and stays for the collector to take out of the album first.",
  writes: true,
  parameters: [
    CHECKLIST_ID_PARAMETER,
  ],
  result: { kind: "object", description: "`deleted`, the checklist's id and name, and `stampsKept`, how many stamps it held — every one still in the catalogue." },
  handler: async (context, params) => deleteChecklistFromParams(context, params),
};

// ── Many at once: update_checklists (#3106) ────────────────────────────────

// **Up to fifty checklist changes in one call, each the single tools' statement and nothing more**:
// a new checklist with its stamps (`create_checklist` + `add_checklist_stamps`), or a change to one —
// its name, translations and type (`update_checklist`), stamps added and taken off
// (`add_checklist_stamps`, `remove_checklist_stamps`) or its whole content (`set`). The rules and the
// writes are `checklist-updates.ts`', the core a file import of checklists reuses; this operation
// reads the entries, resolves their stamps once over the whole call, and names the stamps in the
// answer. **Without `apply` it is a preview** and writes nothing. **An entry is written whole or not
// at all, and a refused one stops nothing** (`batch.ts`). A stamp is named in the answer as its short
// number with its first catalogue number (`st 123 (Mi 12a)`), which every tool accepts back — the
// call is for large reworks, and a full stamp record per stamp would cost the agent's context what the
// call saves it.

export const MAX_CHECKLIST_UPDATES = 50;

const CHECKLIST_UPDATE_EXAMPLE =
  '"checklist_id=ck1\\nname=Basic set\\nadd=Mi 101\\nadd=Mi 102\\nremove=st 345", or a new one "issue_id=is1\\nname=Imperforate\\nstamps=Mi 101B"';

const STAMP_REF_SPELLING = "a stamp id, its short number (`st 123`) or a catalogue number naming only it (`Mi 123a`)";

const CHECKLIST_UPDATE_FIELDS: readonly ParameterSpec[] = [
  { name: "checklist_id", in: "body", type: "string", required: false, description: "The checklist to change." },
  { name: "issue_id", in: "body", type: "string", required: false, description: "The issue a new checklist belongs to." },
  { name: "spanning", in: "body", type: "boolean", required: false, description: "true for a new checklist spanning issues." },
  { name: "name", in: "body", type: "string", required: false, description: "The checklist's name in the collection's own language." },
  NAMES_PARAMETER,
  CLEAR_NAMES_PARAMETER,
  checklistTypeParameter("body", `Its type: ${CHECKLIST_TYPE_MEANING}.`),
  { name: "stamps", in: "body", type: "string[]", required: false, description: "A new checklist's stamps." },
  { name: "add", in: "body", type: "string[]", required: false, description: "Stamps to put on." },
  { name: "remove", in: "body", type: "string[]", required: false, description: "Stamps to take off." },
  { name: "set", in: "body", type: "string[]", required: false, description: "The whole new content." },
];

/** An entry read, before its stamps are resolved. */
export type ReadChecklistEntry = ReadEntry;

type ReadEntry =
  | { ok: false; reason: string; accepted?: readonly string[] }
  | {
      ok: true;
      kind: "create" | "change";
      checklistId: string | null;
      issueId: string | null;
      name: string | null;
      translations: TranslationValueMap | undefined;
      type: ChecklistKind | null;
      stamps: string[] | null;
      add: string[] | null;
      remove: string[] | null;
      set: string[] | null;
    };

const listOrNull = (params: ParsedParams, name: string): string[] | null =>
  params[name] === undefined ? null : [...stringList(params, name)];

async function readChecklistUpdate(context: OperationContext, entry: string): Promise<ReadEntry> {
  const fields = parseLineFields(entry, CHECKLIST_UPDATE_FIELDS, CHECKLIST_UPDATE_EXAMPLE);
  if (!fields.ok) return { ok: false, reason: fields.reason };
  return readChecklistUpdateFields(context, fields.body);
}

/**
 * One entry's fields, read and checked as `update_checklists` reads them — the entry of the call,
 * and a `checklists` row of a file import (#3109), which is the same entry written as JSON. Its
 * stamps stay as sent: each surface resolves them its own way.
 */
export async function readChecklistUpdateFields(context: OperationContext, body: Record<string, unknown>): Promise<ReadEntry> {
  try {
    const params = parseParameters(CHECKLIST_UPDATE_FIELDS, { path: {}, query: new URLSearchParams(), body });
    const checklistId = optionalString(params, "checklist_id");
    const issueId = optionalString(params, "issue_id");
    const spanning = optionalBoolean(params, "spanning");
    const read = {
      checklistId,
      issueId,
      name: optionalString(params, "name"),
      translations: await translationWrites(context, params),
      type: checklistTypeParam(params),
      stamps: listOrNull(params, "stamps"),
      add: listOrNull(params, "add"),
      remove: listOrNull(params, "remove"),
      set: listOrNull(params, "set"),
    };
    if (checklistId !== null) {
      if (issueId !== null || spanning !== null || read.stamps !== null) {
        return {
          ok: false,
          reason:
            "An entry with `checklist_id` changes that checklist: it takes no `issue_id`, `spanning` or `stamps`. Put stamps on it with `add` or `set`; leave `checklist_id` out to make a new one.",
        };
      }
      return { ok: true, kind: "change", ...read };
    }
    if (read.add !== null || read.remove !== null || read.set !== null) {
      return {
        ok: false,
        reason: "A new checklist's stamps are `stamps`; `add`, `remove` and `set` change one named by `checklist_id`.",
      };
    }
    if (read.name === null) {
      return { ok: false, reason: `A new checklist needs a \`name\`. Write it as ${CHECKLIST_UPDATE_EXAMPLE}.` };
    }
    if ((issueId !== null) === (spanning === true)) {
      return {
        ok: false,
        reason:
          "A new checklist names its issue with `issue_id`, or says `spanning=true` for one spanning issues — one of the two. To change a checklist, name it with `checklist_id`.",
      };
    }
    return { ok: true, kind: "create", ...read };
  } catch (err) {
    if (isApiError(err)) return { ok: false, reason: err.message, ...(err.accepted ? { accepted: err.accepted } : {}) };
    throw err;
  }
}

/** The update a read entry is, once its stamps are resolved to ids — what the core takes. */
export function checklistUpdateOf(
  r: Extract<ReadEntry, { ok: true }>,
  ids: { readonly stamps?: readonly string[]; readonly add?: readonly string[]; readonly remove?: readonly string[]; readonly set?: readonly string[] }
): ChecklistUpdate {
  const common = {
    ...(r.name !== null ? { name: r.name } : {}),
    ...(r.translations ? { translations: r.translations } : {}),
    ...(r.type !== null ? { type: r.type } : {}),
  };
  return r.kind === "create"
    ? { kind: "create", issueId: r.issueId, name: r.name ?? "", ...common, stampIds: ids.stamps ?? [] }
    : {
        kind: "change",
        checklistId: r.checklistId!,
        ...common,
        ...(ids.add !== undefined ? { add: ids.add } : {}),
        ...(ids.remove !== undefined ? { remove: ids.remove } : {}),
        ...(ids.set !== undefined ? { set: ids.set } : {}),
      };
}

/**
 * The many-checklists core for the `checklists` rows of a file import (#3109): the rows of the file
 * as one preview — every entry in order in one transaction that is rolled back, so a later row sees
 * what an earlier one would do — and one row at the apply, written with the import's own record of
 * it (`alongside`) or not at all. Here, and not in the import's module, because the core is this
 * module's alone (`agent-api-operation-boundary.test.ts`).
 */
export async function previewChecklistImportRows(
  context: OperationContext,
  updates: readonly ChecklistUpdate[]
): Promise<ChecklistUpdatesResult> {
  if (updates.length === 0) return { applied: false, outcomes: [], warnings: [] };
  return runChecklistUpdates(context.ownerId, context.collectionId, updates, { apply: false });
}

export async function applyChecklistImportRow(
  context: OperationContext,
  update: ChecklistUpdate,
  alongside: (tx: DbTransaction, outcome: ChecklistUpdateOutcome) => Promise<void>
): Promise<ChecklistUpdateOutcome> {
  const result = await runChecklistUpdates(context.ownerId, context.collectionId, [update], {
    apply: true,
    alongside: (tx, written) => alongside(tx, written.outcomes[0]),
  });
  return result.outcomes[0];
}

/** One entry of `update_checklists`, answered. Stamps are `st 123 (Mi 12a)`. */
export type AgentChecklistUpdateAnswer =
  | {
      readonly index: number;
      readonly status: "created" | "updated" | "unchanged";
      readonly checklistId?: string;
      readonly name: string;
      readonly changed?: readonly string[];
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly notOnChecklist?: readonly string[];
      readonly notFound?: readonly { readonly entry: string; readonly reason: string }[];
    }
  | BatchRefusal;

export type AgentChecklistUpdateWarning =
  | {
      readonly warning: "on_two_checklists";
      readonly stamp: string;
      readonly type: ChecklistKind;
      readonly issueId?: string;
      readonly checklists: readonly { readonly checklistId?: string; readonly name: string; readonly entry?: number }[];
    }
  | { readonly warning: "on_no_checklist"; readonly stamp: string };

export interface AgentChecklistUpdates {
  readonly applied: boolean;
  readonly created: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly refused: number;
  readonly entries: readonly AgentChecklistUpdateAnswer[];
  readonly warnings: readonly AgentChecklistUpdateWarning[];
}

export async function updateChecklistsFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentChecklistUpdates> {
  const entries = stringList(params, "entries");
  checkBatchSize(entries, "entries", MAX_CHECKLIST_UPDATES, "entry", CHECKLIST_UPDATE_EXAMPLE);
  const apply = optionalBoolean(params, "apply") ?? false;

  const read = await Promise.all(entries.map((entry) => readChecklistUpdate(context, entry)));
  const refs = read.flatMap((r) => (r.ok ? [...(r.stamps ?? []), ...(r.add ?? []), ...(r.remove ?? []), ...(r.set ?? [])] : []));
  const resolved = await resolveStampRefsEach(context, refs);

  const answers = new Map<number, AgentChecklistUpdateAnswer>();
  const notFoundOf = new Map<number, { entry: string; reason: string }[]>();
  const updates: ChecklistUpdate[] = [];
  const entryOf: number[] = [];
  for (const [index, r] of read.entries()) {
    if (!r.ok) {
      answers.set(index, refused(index, r.reason, r.accepted));
      continue;
    }
    // A stamp put on a checklist must be named exactly, as `add_checklist_stamps` refuses; one taken
    // off that names nothing is reported, as `remove_checklist_stamps` does.
    const strict = (list: string[] | null): string[] | undefined | { reason: string; accepted?: string[] } => {
      if (list === null) return undefined;
      const ids: string[] = [];
      for (const ref of list) {
        const answer = resolved.get(ref.trim());
        if (!answer || !("stampId" in answer)) {
          return answer ?? { reason: `"${ref}" names no stamp: send ${STAMP_REF_SPELLING}.` };
        }
        ids.push(answer.stampId);
      }
      return ids;
    };
    const stamps = strict(r.stamps);
    const add = strict(r.add);
    const set = strict(r.set);
    const failed = [stamps, add, set].find((x): x is { reason: string; accepted?: string[] } => x !== undefined && !Array.isArray(x));
    if (failed) {
      answers.set(index, refused(index, `${failed.reason} Nothing of this entry was written.`, failed.accepted));
      continue;
    }
    const remove: string[] = [];
    for (const ref of r.remove ?? []) {
      const answer = resolved.get(ref.trim());
      if (answer && "stampId" in answer) remove.push(answer.stampId);
      else notFoundOf.set(index, [...(notFoundOf.get(index) ?? []), { entry: ref, reason: answer?.reason ?? "It names no stamp." }]);
    }
    updates.push(
      checklistUpdateOf(r, {
        stamps: stamps as string[] | undefined,
        add: add as string[] | undefined,
        remove: r.remove !== null ? remove : undefined,
        set: set as string[] | undefined,
      })
    );
    entryOf.push(index);
  }

  const result =
    updates.length > 0
      ? await runChecklistUpdates(context.ownerId, context.collectionId, updates, { apply })
      : { applied: apply, outcomes: [], warnings: [] };

  const stampIds = new Set<string>();
  for (const outcome of result.outcomes) {
    if (outcome.status === "refused") {
      if ("stampIds" in outcome.refusal) for (const id of outcome.refusal.stampIds) stampIds.add(id);
    } else {
      for (const id of [...outcome.added, ...outcome.removed, ...outcome.notOnChecklist]) stampIds.add(id);
    }
  }
  for (const warning of result.warnings) stampIds.add(warning.stampId);
  const labels = await loadStampLabels(context, [...stampIds]);
  const label = (stampId: string) => {
    const found = labels.get(stampId);
    if (!found) return stampId;
    return found.catalogNumbers[0] ? `st ${found.stampNo} (${found.catalogNumbers[0]})` : `st ${found.stampNo}`;
  };

  for (const outcome of result.outcomes) {
    const index = entryOf[outcome.index];
    if (outcome.status === "refused") {
      const named = "stampIds" in outcome.refusal ? outcome.refusal.stampIds.map(label) : undefined;
      answers.set(index, refused(index, checklistRefusalSentence(outcome.refusal, label), named));
      continue;
    }
    const notFound = notFoundOf.get(index);
    answers.set(index, {
      index,
      status: outcome.status,
      ...(outcome.checklistId ? { checklistId: outcome.checklistId } : {}),
      name: outcome.name,
      ...(outcome.changed.length > 0 ? { changed: outcome.changed } : {}),
      added: outcome.added.map(label),
      removed: outcome.removed.map(label),
      ...(outcome.notOnChecklist.length > 0 ? { notOnChecklist: outcome.notOnChecklist.map(label) } : {}),
      ...(notFound ? { notFound } : {}),
    });
  }

  const answered = entries.map((_, index) => answers.get(index)!);
  return {
    applied: result.applied,
    ...countStatuses(answered, ["created", "updated", "unchanged", "refused"] as const),
    entries: answered,
    warnings: result.warnings.map((warning) =>
      warning.warning === "on_no_checklist"
        ? { warning: warning.warning, stamp: label(warning.stampId) }
        : {
            warning: warning.warning,
            stamp: label(warning.stampId),
            type: warning.type,
            ...(warning.issueId ? { issueId: warning.issueId } : {}),
            checklists: warning.checklists.map((c) => ({
              ...(c.checklistId ? { checklistId: c.checklistId } : {}),
              name: c.name,
              ...(c.entry !== undefined ? { entry: entryOf[c.entry] } : {}),
            })),
          }
    ),
  };
}

export const updateChecklistsOperation: Operation = {
  name: "update_checklists",
  method: "POST",
  path: "/checklists/batch",
  description: `Create and change up to ${MAX_CHECKLIST_UPDATES} checklists in one call — one call instead of a \`create_checklist\`, \`update_checklist\`, \`add_checklist_stamps\` and \`remove_checklist_stamps\` per checklist. **Without \`apply: true\` nothing is written**: the call answers what it would do — preview first, then send the same entries with \`apply: true\`. Entries run in the order sent, so a later one sees what an earlier one did. **Each entry is written whole or not at all, and a refused entry does not stop the others.** An entry is a field per line, \`name=value\`; a list field (\`names\`, \`clear_names\`, \`stamps\`, \`add\`, \`remove\`, \`set\`) takes one value a line, its line repeated. A **new** checklist: \`issue_id\` (or \`spanning=true\` for one spanning issues), \`name\`, and optionally \`names\`, \`type\` and \`stamps\`. A **change**: \`checklist_id\`, and optionally \`name\`, \`names\`, \`clear_names\`, \`type\`, and \`add\` / \`remove\` — or \`set\`, the checklist's whole new content, alone. The single tools' rules hold: an issue's own checklist holds only that issue's stamps, and a stamp put on one (\`stamps\`, \`add\`, \`set\`) that is not, or that names no single stamp, refuses the entry; a stamp to take off that is not on it, or names nothing, is reported and the rest still go. Stamps joining keep the checklist's order rule: appended in the order sent, or in the issue's order on a checklist following it; \`set_checklist_order\` sets an order. The answer **warns, without refusing**, when a stamp the call put on a checklist is on two checklists of one type of the same issue (or two spanning ones), and when a stamp it took off is now on no checklist at all.`,
  writes: true,
  parameters: [
    {
      name: "entries",
      in: "body",
      type: "string[]",
      required: true,
      description: `One checklist per entry, at most ${MAX_CHECKLIST_UPDATES}, a field per line as \`name=value\`: ${CHECKLIST_UPDATE_EXAMPLE}. A stamp is ${STAMP_REF_SPELLING}; \`names\` is \`language: name\` per line, \`clear_names\` a language; \`type\` is \`standard\` or \`specialised\`.`,
    },
    {
      name: "apply",
      in: "body",
      type: "boolean",
      required: false,
      description: "True to write. Left out or false, the call is a preview and writes nothing.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`applied` (false on a preview), the counts `created`, `updated`, `unchanged` and `refused`, and `entries` in the order sent, each with its `index` and `status` — on a preview, what `apply` would do. `created`, `updated` or `unchanged` carries `checklistId` (absent for one a preview would create), `name`, `changed` (its own fields the entry changed: `name`, `names`, `type`), `added` and `removed` — stamps as `st 123 (Mi 12a)`, which every tool takes back — and, where there are any, `notOnChecklist` (stamps to take off it did not hold) and `notFound` (entries to take off naming no stamp, with the reason). `refused` carries the `reason`, and the stamps it names in `accepted`; nothing of that entry was written. `warnings`: `on_two_checklists` — a `stamp` the call put on a checklist, now on `checklists` (each `checklistId`, `name`, and `entry` for one this call creates) of one `type` of the same issue (`issueId`), or two spanning ones; `on_no_checklist` — a `stamp` the call took off that is now on no checklist at all, so it counts towards nothing.",
  },
  handler: async (context, params) => updateChecklistsFromParams(context, params),
};

// ── find_checklist_gaps ──────────────────────────────────────────────────────

export async function readChecklistGaps(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentChecklistGaps> {
  const issueId = requiredString(params, "issueId");
  const issue = await collectionDb(context.collectionId).issue.findFirst({
    where: { id: issueId, collectionId: context.collectionId },
    select: { id: true, name: true, year: true },
  });
  if (!issue) {
    throw notFound(
      `No series with id "${issueId}" is in this token's collection. Use \`search_collection\` to find the right id.`
    );
  }

  // The specialised checklists only when asked (#1617) — the app's default.
  const [gaps, header, labelling] = await Promise.all([
    getIssueChecklistGaps(
      context.ownerId,
      context.collectionId,
      issue.id,
      includeSpecialisedParam(params)
    ),
    loadCollectionHeader(context),
    loadCatalogLabelling(context.collectionId),
  ]);

  const missingIds = [...new Set(gaps.flatMap((gap) => gap.missingStampIds))];
  const stamps = await collectionDb(context.collectionId).stamp.findMany({
    where: { id: { in: missingIds }, collectionId: context.collectionId },
    select: {
      id: true,
      stampNo: true,
      name: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
    },
  });
  const byId = new Map(stamps.map((stamp) => [stamp.id, stamp]));

  return {
    issueId: issue.id,
    ...(issue.name ? { issue: issue.name } : {}),
    ...(issue.year !== null ? { issueYear: issue.year } : {}),
    checklists: gaps.map((gap) =>
      checklistGap({
        checklistId: gap.checklistId,
        name: gap.name,
        kind: gap.kind,
        required: gap.required,
        missing: gap.missingStampIds.map((stampId) => {
          const stamp = byId.get(stampId);
          const link =
            stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0] ?? null;
          return {
            stampId,
            stampNo: stamp!.stampNo,
            stampName: stamp?.name ?? null,
            catalogNumbers: labelling.labelFor(
              link?.collectionAreaId ?? null,
              issue.id,
              stamp?.catalogNumbers ?? []
            ),
          };
        }),
      })
    ),
    path: collectionPath(header, `/issues/${encodeURIComponent(issue.id)}`),
  };
}

export const findChecklistGapsOperation: Operation = {
  name: "find_checklist_gaps",
  method: "GET",
  path: "/issues/{issueId}/checklist-gaps",
  description:
    "What a series' checklists are still missing. A checklist is a named set of stamps that counts as one complete unit, and a series may carry several — a basic set beside a specialized one — so the gap is stated per checklist and never over their union. Only its standard checklists are read unless `include_specialised` is sent.",
  writes: false,
  parameters: [
    {
      name: "issueId",
      in: "path",
      type: "string",
      required: true,
      description: "The series' id, from `search_collection` or `get_issue`.",
    },
    INCLUDE_SPECIALISED_PARAMETER,
  ],
  result: {
    kind: "object",
    description:
      "The series' checklists with their gaps, each with its `type` (`standard` or `specialised`). `required` is how many stamps the checklist names and `held` how many the collection has a copy of — read **through the variant tree**, so a copy filed under a variant of a listed stamp counts as a copy of it, exactly as the completeness card on the same screen counts it. `missing` names the rest, in the checklist's order. What a collecting goal still asks for among them is `list_goal_positions`. Which copies answer the held ones is `list_holdings` with this same `issue_id` — each of its rows states its own copy id, grade and filing place.",
  },
  handler: async (context, params) => readChecklistGaps(context, params),
};

/**
 * What a set is still missing: the first step of the exchange workflow.
 *
 * This module's operations sit in more than one place in the registry's order, so it exports one
 * list per place (#3304).
 */
export const checklistGapsOperations: readonly Operation[] = [
  findChecklistGapsOperation,
];

/**
 * The checklists themselves: after the areas.
 *
 * This module's operations sit in more than one place in the registry's order, so it exports one
 * list per place (#3304).
 */
export const checklistsOperations: readonly Operation[] = [
  listChecklistsOperation,
  listChecklistStampsOperation,
  createChecklistOperation,
  updateChecklistOperation,
  addChecklistStampsOperation,
  removeChecklistStampsOperation,
  setChecklistOrderOperation,
  followIssueOrderOperation,
  orderChecklistsOperation,
  updateChecklistsOperation,
  deleteChecklistOperation,
];
