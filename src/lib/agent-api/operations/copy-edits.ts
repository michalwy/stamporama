import "server-only";
import { collectionDb } from "../../db-handles";
import { CopyEditRefusedError, editCopyByApi, type CopyEditChanges } from "../../copy-edits-api";
import { getLocationRefUsage, locationRefSchemeInfo } from "../../locations";
import { checkBatchSize, countStatuses, parseLineFields, refusalOf, refused, type BatchRefusal } from "../batch";
import {
  COPY_UPDATE_EXAMPLE,
  MAX_COPY_UPDATES,
  MAX_FREE_REFS,
  NO_LOCATION,
  locationRefsAnswer,
  refWarning,
  type AgentLocationRefs,
} from "../copy-edit-reads";
import type { AgentCopyDetail } from "../collection-reads";
import { invalidRequest, isApiError, notFound } from "../errors";
import { optionalBoolean, optionalInteger, optionalString, parseParameters, requiredString, stringList } from "../params";
import { acceptedNames, resolveVocabularyValue, resolveVocabularyValues } from "../vocabulary";
import { resolveCopyCondition } from "./lot-copies";
import { readCopy } from "./records";
import { loadLocationPaths } from "./reads-shared";
import { readCollectionVocabulary } from "./vocabulary";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { logError } from "../../platform/server-log";

// A copy's condition, notes, flags and tags, and its filing into a location and ref (#2985).
//
// The collector lifted #1390's *no copies* for these fields on 2026-12-11 (#2985), so an
// assistant can tidy copies in bulk and file a run of them into a stockbook. Every write goes through
// `copy-edits-api.ts`, the narrow door onto the copy form's own write, which refuses what is not the
// assistant's and sets the *to review* marker in the same transaction; the screen's writers and
// whatever clears the marker stay on the boundary test's forbidden maps.
//
// Not here, and not by oversight: creating, deleting, writing off, restoring or selling a copy, its
// stamp (`set_copy_stamp`), format, certificate, photos or delivery state, and new tags — the tag
// dictionary is the collector's, as every vocabulary is (#708).

const COPY_ID_PARAMETER: ParameterSpec = {
  name: "copy_id",
  in: "path",
  type: "string",
  required: true,
  description: "The copy, as `list_holdings`, `search_collection` or `get_copy` reports it.",
};

/** The fields of one copy edit — `update_copy`'s body, and an `update_copies` entry's lines. */
const EDIT_PARAMETERS: readonly ParameterSpec[] = [
  {
    name: "condition",
    in: "body",
    type: "string",
    required: false,
    description:
      "The copy's condition, by id or name from `get_collection_vocabulary` — one a copy can take, never a `priceOnly` price column. Refused on a piece (a cover has none) and on a copy in a live listing.",
  },
  {
    name: "notes",
    in: "body",
    type: "string",
    required: false,
    description: "The copy's notes, replacing what is there. Send `clear_notes` to empty them.",
  },
  {
    name: "clear_notes",
    in: "body",
    type: "boolean",
    required: false,
    description: "true empties the copy's notes. Not with `notes`.",
  },
  {
    name: "in_collection",
    in: "body",
    type: "boolean",
    required: false,
    description: "Whether the copy is kept in the collection — one of three independent markers.",
  },
  {
    name: "for_sale",
    in: "body",
    type: "boolean",
    required: false,
    description: "Whether the copy is for sale. Marking it lists it nowhere: offers are drafted with `draft_offer`.",
  },
  {
    name: "for_trade",
    in: "body",
    type: "boolean",
    required: false,
    description: "Whether the copy is for trade.",
  },
  {
    name: "add_tags",
    in: "body",
    type: "string[]",
    required: false,
    description:
      "Tags to put on the copy, by id or name from `get_collection_vocabulary`'s `tags`. Only tags the collection has; a tag already on the copy stays as it is.",
  },
  {
    name: "remove_tags",
    in: "body",
    type: "string[]",
    required: false,
    description: "Tags to take off the copy, by id or name. A tag named in both lists ends on the copy.",
  },
  {
    name: "location",
    in: "body",
    type: "string",
    required: false,
    description: `Where the copy is filed: an assignable location by id or name from \`get_collection_vocabulary\`'s \`locations\`, or \`${NO_LOCATION}\` to take it out of storage (its ref goes with it). A copy still ordered or on its way is not filed. Moving it to another location without a \`ref\` leaves it with none.`,
  },
  {
    name: "ref",
    in: "body",
    type: "string",
    required: false,
    description: `The place inside the location — a stockbook strip such as \`K3-12-4\`, a card \`A147\` — or \`${NO_LOCATION}\` to clear it. \`get_location_refs\` names the free ones. A ref that does not read as a strip of the location's stockbook is written, with a warning.`,
  },
];

/** The copy a call is about: a copy of the token's collection. */
async function assertCopy(context: OperationContext, copyId: string): Promise<void> {
  const copy = await collectionDb(context.collectionId).item.findFirst({
    where: { id: copyId, collectionId: context.collectionId, collection: { ownerId: context.ownerId } },
    select: { id: true },
  });
  if (!copy) {
    throw notFound(
      `No copy with id "${copyId}" is in this token's collection. Use \`list_holdings\` or \`search_collection\` to find the right id.`
    );
  }
}

/** A location the copy can be filed in: assignable, by id or name; `none` is no location. */
async function resolveFilingLocation(context: OperationContext, value: string): Promise<string | null> {
  if (value.trim().toLocaleLowerCase() === NO_LOCATION) return null;
  const vocabulary = await readCollectionVocabulary(context);
  const id = resolveVocabularyValue(value, vocabulary.locations, { vocabulary: "location", parameter: "location" });
  const entry = vocabulary.locations.find((location) => location.id === id);
  if (!entry?.assignable) {
    throw invalidRequest(
      `"${value}" is a grouping location — a cabinet or a shelf — that copies are not filed in directly; name one of the places inside it. Nothing was written.`,
      acceptedNames(vocabulary.locations.filter((location) => location.assignable))
    );
  }
  return id;
}

async function resolveTags(context: OperationContext, values: readonly string[], parameter: string): Promise<string[]> {
  if (values.length === 0) return [];
  const vocabulary = await readCollectionVocabulary(context);
  return [...resolveVocabularyValues(values, vocabulary.tags, { vocabulary: "tag", parameter })];
}

/** The changes one edit's parameters ask for, resolved to ids — refused before anything is written. */
async function changesFromParams(context: OperationContext, params: ParsedParams): Promise<CopyEditChanges> {
  const condition = optionalString(params, "condition");
  const notes = optionalString(params, "notes");
  const clearNotes = optionalBoolean(params, "clear_notes");
  const location = optionalString(params, "location");
  const ref = optionalString(params, "ref");
  const addTags = stringList(params, "add_tags");
  const removeTags = stringList(params, "remove_tags");
  if (notes !== null && clearNotes) {
    throw invalidRequest('Send "notes" to replace the notes or "clear_notes" to empty them, not both. Nothing was written.');
  }
  const flags = {
    inCollection: optionalBoolean(params, "in_collection"),
    forSale: optionalBoolean(params, "for_sale"),
    forTrade: optionalBoolean(params, "for_trade"),
  };
  const nothing =
    condition === null &&
    notes === null &&
    !clearNotes &&
    location === null &&
    ref === null &&
    addTags.length === 0 &&
    removeTags.length === 0 &&
    Object.values(flags).every((value) => value === null);
  if (nothing) {
    throw invalidRequest(
      'Nothing to change: send at least one of "condition", "notes", "clear_notes", "in_collection", "for_sale", "for_trade", "add_tags", "remove_tags", "location" or "ref".'
    );
  }
  return {
    ...(condition !== null ? { conditionId: await resolveCopyCondition(context, condition) } : {}),
    ...(notes !== null ? { notes } : clearNotes ? { notes: null } : {}),
    ...(flags.inCollection !== null ? { inCollection: flags.inCollection } : {}),
    ...(flags.forSale !== null ? { forSale: flags.forSale } : {}),
    ...(flags.forTrade !== null ? { forTrade: flags.forTrade } : {}),
    ...(addTags.length > 0 ? { addTagIds: await resolveTags(context, addTags, "add_tags") } : {}),
    ...(removeTags.length > 0 ? { removeTagIds: await resolveTags(context, removeTags, "remove_tags") } : {}),
    ...(location !== null ? { locationId: await resolveFilingLocation(context, location) } : {}),
    ...(ref !== null ? { locationRef: ref.trim().toLocaleLowerCase() === NO_LOCATION ? null : ref } : {}),
  };
}

/** Write one edit, relaying the door's refusals as they are worded. Returns the changed fields and
 *  the stockbook warning for the ref the copy now carries, if any. */
async function applyEdit(
  context: OperationContext,
  copyId: string,
  changes: CopyEditChanges
): Promise<{ changed: string[]; warning?: string }> {
  let changed: string[];
  try {
    changed = await editCopyByApi(context.ownerId, context.collectionId, copyId, changes);
  } catch (err) {
    if (err instanceof CopyEditRefusedError) throw invalidRequest(`${err.message} Nothing was written.`);
    throw err;
  }
  if (!changed.includes("ref") && !changed.includes("location")) return { changed };
  const filed = await collectionDb(context.collectionId).item.findUniqueOrThrow({
    where: { id: copyId },
    select: {
      locationRef: true,
      location: {
        select: {
          refPrefix: true,
          refStripsPerPage: true,
          refCardCount: true,
          refScheme: { select: { name: true, stripsPerPage: true, cardCount: true } },
        },
      },
    },
  });
  const warning = refWarning(filed.locationRef, filed.location ? locationRefSchemeInfo(filed.location) : null);
  return warning ? { changed, warning } : { changed };
}

// ── update_copy ──────────────────────────────────────────────────────────────

export async function updateCopyFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<{ copy: AgentCopyDetail; changed: string[]; warning?: string }> {
  const copyId = requiredString(params, "copy_id");
  await assertCopy(context, copyId);
  const changes = await changesFromParams(context, params);
  const result = await applyEdit(context, copyId, changes);
  return { copy: await readCopy(context, Object.freeze({ copy_id: copyId })), ...result };
}

export const updateCopyOperation: Operation = {
  name: "update_copy",
  method: "PATCH",
  path: "/copies/{copy_id}",
  description:
    "Tidy one copy or file it away: its condition, its notes, whether it is in the collection, for sale or for trade, its tags, and where it is stored — a location and the ref inside it, such as a stockbook strip. Only what is sent changes. Everything changed waits for the collector to confirm it (the copy shows *To review · API*). A copy that has been sold, traded away or written off is refused, and so is filing a copy that has not arrived. Use `update_copies` for many copies, and `get_location_refs` to find free refs before filing.",
  writes: true,
  parameters: [COPY_ID_PARAMETER, ...EDIT_PARAMETERS],
  result: {
    kind: "object",
    description:
      "`copy` as `get_copy` now reads it, `changed` — the fields that actually changed (`condition`, `notes`, `inCollection`, `forSale`, `forTrade`, `tags`, `location`, `ref`), empty when everything sent was already so and nothing was written — and `warning` where the copy's ref does not read as a strip of its location's stockbook.",
  },
  handler: async (context, params) => updateCopyFromParams(context, params),
};

// ── update_copies ────────────────────────────────────────────────────────────

/** The fields an `update_copies` entry takes: the copy, then `update_copy`'s body. */
const ENTRY_PARAMETERS: readonly ParameterSpec[] = [
  { name: "copy", in: "body", type: "string", required: true, description: "The copy's id." },
  ...EDIT_PARAMETERS,
];

type CopyUpdateAnswer =
  | { readonly index: number; readonly status: "updated"; readonly copyId: string; readonly changed: string[]; readonly warning?: string }
  | { readonly index: number; readonly status: "unchanged"; readonly copyId: string }
  | BatchRefusal;

export async function updateCopiesFromParams(
  context: OperationContext,
  params: ParsedParams
): Promise<Record<"updated" | "unchanged" | "refused", number> & { copies: CopyUpdateAnswer[] }> {
  const entries = stringList(params, "updates");
  checkBatchSize(entries, "updates", MAX_COPY_UPDATES, "copy", COPY_UPDATE_EXAMPLE);
  const copies: CopyUpdateAnswer[] = [];
  for (const [index, entry] of entries.entries()) {
    const fields = parseLineFields(entry, ENTRY_PARAMETERS, COPY_UPDATE_EXAMPLE);
    if (!fields.ok) {
      copies.push(refused(index, fields.reason));
      continue;
    }
    try {
      // `update_copy`'s own parser and rules: an entry is exactly the body that call takes.
      const one = parseParameters(ENTRY_PARAMETERS, { path: {}, query: new URLSearchParams(), body: fields.body });
      const copyId = requiredString(one, "copy");
      await assertCopy(context, copyId);
      const result = await applyEdit(context, copyId, await changesFromParams(context, one));
      copies.push(
        result.changed.length === 0
          ? { index, status: "unchanged", copyId }
          : { index, status: "updated", copyId, ...result }
      );
    } catch (err) {
      if (!isApiError(err)) logError("[api/v1] update_copies entry failed", err);
      copies.push(refusalOf(index, err));
    }
  }
  return { ...countStatuses(copies, ["updated", "unchanged", "refused"] as const), copies };
}

export const updateCopiesOperation: Operation = {
  name: "update_copies",
  method: "PATCH",
  path: "/copies/batch",
  description: `Tidy or file up to ${MAX_COPY_UPDATES} copies in one call — a run of copies filed strip by strip into a stockbook, or a drawer's copies marked for sale. Each entry is \`update_copy\` for one copy, a field per line, and follows its rules; each is applied on its own, in the order sent, and answered on its own — updated, unchanged, or refused with the reason — and a refused entry does not stop the others. Everything changed waits for the collector to confirm it.`,
  writes: true,
  parameters: [
    {
      name: "updates",
      in: "body",
      type: "string[]",
      required: true,
      description: `One copy per entry, at most ${MAX_COPY_UPDATES}, a field per line as \`name=value\`: ${COPY_UPDATE_EXAMPLE}. The fields are \`update_copy\`'s — \`condition\`, \`notes\` (one line here), \`clear_notes\`, \`in_collection\`, \`for_sale\`, \`for_trade\`, \`add_tags\` and \`remove_tags\` (a line per tag), \`location\`, \`ref\`.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "How many entries were `updated`, `unchanged` and `refused`, and `copies`: one answer per entry by its 0-based `index` — `updated` with the `copyId`, the fields `changed` and any `warning` about the ref, `unchanged` when everything sent was already so, or `refused` with the `reason` and, where a value was rejected, the `accepted` ones. `get_copy` reads a copy in full.",
  },
  handler: async (context, params) => updateCopiesFromParams(context, params),
};

// ── get_location_refs ────────────────────────────────────────────────────────

export async function readLocationRefs(
  context: OperationContext,
  params: ParsedParams
): Promise<AgentLocationRefs> {
  const value = requiredString(params, "location");
  const count = optionalInteger(params, "count") ?? 10;
  if (count < 1 || count > MAX_FREE_REFS) {
    throw invalidRequest(`"count" is how many free refs to name, from 1 to ${MAX_FREE_REFS}.`);
  }
  const vocabulary = await readCollectionVocabulary(context);
  const locationId = resolveVocabularyValue(value, vocabulary.locations, { vocabulary: "location", parameter: "location" });
  const [usage, paths] = await Promise.all([
    getLocationRefUsage(context.ownerId, context.collectionId, locationId),
    loadLocationPaths(context.collectionId),
  ]);
  return locationRefsAnswer({ id: locationId, path: paths.pathFor(locationId) ?? locationId }, usage, count);
}

export const getLocationRefsOperation: Operation = {
  name: "get_location_refs",
  method: "GET",
  path: "/locations/{location}/refs",
  description:
    "Before filing copies into a location, read how its refs are numbered and which are free: a stockbook numbered by page and strip (`K3-12-4`, strip 4 of page 12) or a running counter of cards (`A147`). Names the strip being packed, the next free refs in order — a stockbook's first free strips, refilling gaps a sale left — and the refs that already hold copies, with how many each holds. Read only.",
  writes: false,
  parameters: [
    {
      name: "location",
      in: "path",
      type: "string",
      required: true,
      description: "The location, by id or name from `get_collection_vocabulary`'s `locations`.",
    },
    {
      name: "count",
      in: "query",
      type: "integer",
      required: false,
      description: `How many free refs to name, 1 to ${MAX_FREE_REFS}; 10 when left out.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`location` is the full path; `numbering` is `stockbook` or `counter`, and a stockbook's `stockbook` gives its `prefix`, the ref `shape`, `stripsPerPage` and `cards` where it has a limit. `current` is the strip being packed (the latest filed into) or the counter's highest card. `free` are the next free refs, fewer than asked when a stockbook is full. `refsInUse` is how many refs hold copies, and `refs` lists them with their `copies`, at most 200.",
  },
  handler: async (context, params) => readLocationRefs(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const copyEditsOperations: readonly Operation[] = [
  updateCopyOperation,
  updateCopiesOperation,
  getLocationRefsOperation,
];
