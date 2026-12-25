import "server-only";
import { collectionDb } from "../../db-handles";
import { clearColnectMatch, confirmColnectMatch, findColnectIdHolders, matchColnectItems, moveColnectMatch } from "../../colnect";
import { checkBatchSize, parsePairFields, refusalOf, refused } from "../batch";
import {
  COLNECT_MATCH_EXAMPLE,
  COLNECT_MATCH_FIELDS,
  COLNECT_PAIR_EXAMPLE,
  COLNECT_PAIR_FIELDS,
  MAX_COLNECT_ID_PAIRS,
  MAX_COLNECT_MATCH_ENTRIES,
  MAX_MATCH_CANDIDATES,
  classifyColnectMatches,
  parseColnectCodes,
  summarizeColnectMatches,
  type AgentColnectMatchAnswer,
  type AgentColnectMatchRow,
  type AgentColnectMatchStamp,
  type ColnectCode,
  type ColnectMatchInput,
  colnectIdHeld,
  parseAgentColnectId,
  stampNamedTwice,
  summarizeColnectIdPairs,
  type AgentColnectIdBatch,
  type AgentColnectIdPairAnswer,
  type AgentColnectIdWrite,
  colnectMoveNothingToMove,
  colnectMoveOvertaken,
  colnectMoveSameStamp,
  colnectMoveTargetHasId,
  type AgentColnectMove,
  type AgentColnectMoveStamp,
  type ColnectIdHolder,
} from "../colnect-ids";
import { invalidRequest, isApiError } from "../errors";
import { optionalBoolean, optionalString, requiredString, stringList } from "../params";
import { loadStampLabels, resolveStampRefs, resolveStampRefsEach, stampNoOf } from "./stamp-refs";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { logError } from "../../platform/server-log";

// A stamp's Colnect item-ID through the agent API (#1445) — the link listing on Colnect, the Colnect
// links and the list sync all read, supplied by an assistant that has the stamp's Colnect page or a
// Colnect export in front of it.
//
// **It is written the one way an item-ID is ever written**: `confirmColnectMatch`, the Assistant's
// match confirmation and the collector's own item-ID field (#741) alike, onto `Stamp.colnectId`
// (#247). So everything that reads an ID reads this one at once. A clear is `clearColnectMatch`, the
// same one field. Nothing else about the stamp is touched — a match made from a Colnect page also
// fills numbers and a date, and that is the Assistant's walk, not this.
//
// **One ID names one stamp**, and an ID another stamp carries is refused with the holder named rather
// than moved: which of the two is right is the collector's to say. Changing or clearing an ID the
// stamp already carries is allowed, and the answer names the ID it replaced.
//
// **On an umbrella the ID is a claim about the umbrella itself.** Listing an unknown-variant umbrella
// under its cheapest variant is resolved at listing time from the variant's own ID (#616) and is never
// written back here — nothing in this module reads a variant to decide what to write.
//
// **A forgery is written like any stamp.** #1445 proposed refusing one; #1007 was closed on
// 2026-09-08 because a forgery is an ordinary variant with no special treatment, and the collector
// confirmed that on 2026-09-28.

const STAMP_PARAMETER_DESCRIPTION =
  "The stamp: its id, its short number (`st 123`), or a catalogue number that names only it — `Mi 123a`, as `resolve_catalog_numbers` reads one. A number reaching several stamps is refused with their ids.";

async function writeColnectId(context: OperationContext, params: ParsedParams): Promise<AgentColnectIdWrite> {
  const raw = optionalString(params, "colnect_id");
  const clear = optionalBoolean(params, "clear") ?? false;
  if ((raw !== null) === clear) {
    throw invalidRequest(
      'Send exactly one of "colnect_id", to set or change the stamp\'s Colnect ID, and "clear": true, to take it off.',
      ["colnect_id", "clear"]
    );
  }
  const colnectId = raw === null ? null : parseAgentColnectId(raw, "colnect_id");
  const [stampId] = await resolveStampRefs(context, [requiredString(params, "stamp")], "stamp");
  return writeStampColnectId(context, stampId, colnectId);
}

/** One stamp's ID set, changed or — with null — cleared, on `set_stamp_colnect_id`'s rules. Also
 *  the write a `colnect_ids` row of a file import makes (#3108). */
export async function writeStampColnectId(
  context: OperationContext,
  stampId: string,
  colnectId: string | null
): Promise<AgentColnectIdWrite> {
  const before = (
    await collectionDb(context.collectionId).stamp.findUniqueOrThrow({ where: { id: stampId }, select: { colnectId: true } })
  ).colnectId;

  let status: AgentColnectIdWrite["status"];
  if (colnectId === null) {
    const removed = await clearColnectMatch(context.ownerId, context.collectionId, stampId);
    status = removed === null ? "unchanged" : "cleared";
  } else if (before === colnectId) {
    status = "unchanged";
  } else {
    const holders = await findColnectIdHolders(context.ownerId, context.collectionId, colnectId, stampId);
    if (holders.length > 0) {
      const labels = await loadStampLabels(context, holders);
      throw colnectIdHeld(
        colnectId,
        holders.map((id) => ({
          stampId: id,
          name: labels.get(id)?.name ?? null,
          catalogNumbers: labels.get(id)?.catalogNumbers ?? [],
        }))
      );
    }
    await confirmColnectMatch(context.ownerId, context.collectionId, { colnectId, stampId, allowOverwrite: true });
    status = "written";
  }

  const labels = await loadStampLabels(context, [stampId]);
  const now = colnectId ?? (status === "unchanged" ? before : null);
  return {
    status,
    stampId,
    stampNo: stampNoOf(labels, stampId),
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
    ...(now !== null ? { colnectId: now } : {}),
    ...(status !== "unchanged" && before !== null ? { replaced: before } : {}),
  };
}

export const setStampColnectIdOperation: Operation = {
  name: "set_stamp_colnect_id",
  method: "POST",
  path: "/stamp-colnect-id",
  description:
    "Set, change or clear one stamp's Colnect ID — the item-ID in its Colnect address, which listing on Colnect, the Colnect links and the Colnect list sync all read, and which `get_stamp` reports as `colnectId`. Send `colnect_id` to set or change it, or `clear` to take it off. An ID another stamp already has is refused with that stamp named: one Colnect ID names one stamp. On a stamp with variants the ID is a claim about that stamp itself — never set a variant's ID on its parent to list it; listing picks the cheapest variant on its own. Nothing else about the stamp changes.",
  writes: true,
  parameters: [
    { name: "stamp", in: "body", type: "string", required: true, description: STAMP_PARAMETER_DESCRIPTION },
    {
      name: "colnect_id",
      in: "body",
      type: "string",
      required: false,
      description:
        "The Colnect item-ID — `1133075` — or the stamp's Colnect address, from which the ID is read. Replaces an ID the stamp already carries.",
    },
    {
      name: "clear",
      in: "body",
      type: "boolean",
      required: false,
      description: "True to take the stamp's Colnect ID off. Send it instead of `colnect_id`.",
    },
  ],
  result: {
    kind: "object",
    description:
      "`status` is `written`, `cleared`, or `unchanged` when the stamp already carried exactly this (or, on a clear, none). `colnectId` is the ID the stamp carries now, and `replaced` the one a change or a clear took off — the collector can restore it on the stamp's screen.",
  },
  handler: async (context, params) => writeColnectId(context, params),
};

// ── set_stamp_colnect_ids (#2173) ──────────────────────────────────────────

// **The single write, a pair at a time, in the order sent.** Each pair is `set_stamp_colnect_id`'s
// rules exactly — the same reading of the ID, the same refusal of one another stamp holds — so a pair
// later in the call sees what an earlier one wrote: two pairs giving one ID to two stamps write the
// first and refuse the second, naming it. A stamp named twice is refused the second time rather than
// written twice. A clear stays the single call's: nobody clears a catalogue's IDs in bulk.

export async function writeColnectIdPairs(context: OperationContext, params: ParsedParams): Promise<AgentColnectIdBatch> {
  const entries = stringList(params, "pairs");
  checkBatchSize(entries, "pairs", MAX_COLNECT_ID_PAIRS, "pair", COLNECT_PAIR_EXAMPLE);
  const parsed = entries.map((entry) => parsePairFields(entry, COLNECT_PAIR_FIELDS, COLNECT_PAIR_EXAMPLE));
  const stamps = await resolveStampRefsEach(
    context,
    parsed.flatMap((p) => (p.ok ? [p.fields.get("stamp")!] : []))
  );

  const seen = new Map<string, number>();
  const pairs: AgentColnectIdPairAnswer[] = [];
  for (const [index, entry] of entries.entries()) {
    const p = parsed[index];
    if (!p.ok) {
      pairs.push({ ...refused(index, p.reason), entry });
      continue;
    }
    const stamp = stamps.get(p.fields.get("stamp")!.trim())!;
    if ("reason" in stamp) {
      pairs.push({ ...refused(index, stamp.reason, stamp.accepted), entry });
      continue;
    }
    const earlier = seen.get(stamp.stampId);
    if (earlier !== undefined) {
      pairs.push({ ...refused(index, stampNamedTwice(earlier), [stamp.stampId]), entry });
      continue;
    }
    seen.set(stamp.stampId, index);
    try {
      const colnectId = parseAgentColnectId(p.fields.get("colnect_id")!, "colnect_id");
      const answer = await writeStampColnectId(context, stamp.stampId, colnectId);
      pairs.push({ index, entry, ...answer, status: answer.status === "unchanged" ? "unchanged" : "written" });
    } catch (err) {
      if (!isApiError(err)) logError("[api/v1] set_stamp_colnect_ids pair failed", err);
      pairs.push({ ...refusalOf(index, err), entry });
    }
  }
  return summarizeColnectIdPairs(pairs);
}

export const setStampColnectIdsOperation: Operation = {
  name: "set_stamp_colnect_ids",
  method: "POST",
  path: "/stamp-colnect-ids",
  description:
    "Set or change the Colnect IDs of many stamps in one call — up to 100 `stamp → colnect_id` pairs, as when a Colnect export or a catalogue's Colnect pages are matched to the stamps here. Each pair follows `set_stamp_colnect_id`'s rules exactly and is answered on its own: written, unchanged when the stamp already carries that ID, or refused with the reason — an ID another stamp has, a stamp no reference names, the same stamp twice. A refused pair does not stop the others. Pairs are applied in the order sent, so an ID given to two stamps in one call goes to the first. To take an ID off, use `set_stamp_colnect_id` with `clear`.",
  writes: true,
  parameters: [
    {
      name: "pairs",
      in: "body",
      type: "string[]",
      required: true,
      description: `One pair per entry, at most ${MAX_COLNECT_ID_PAIRS}, as \`name=value\` pairs separated by \`;\`: ${COLNECT_PAIR_EXAMPLE}. \`stamp\` is the stamp's id, its short number (\`st 123\`) or a catalogue number naming only it; \`colnect_id\` the Colnect item-ID or the stamp's Colnect address.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The counts `written`, `unchanged` and `refused`, and `pairs` in the order sent — each with its `index` and the `entry` as sent, and then `set_stamp_colnect_id`'s answer (`status` `written` or `unchanged`, `stampId`, `stampNo`, `catalogNumbers`, `colnectId`, `replaced` with the ID a change took off), or `status: refused` with the `reason` and, where it names stamps, their ids in `accepted`.",
  },
  handler: async (context, params) => writeColnectIdPairs(context, params),
};

// ── match_colnect_ids (#3042) ──────────────────────────────────────────────

// **The Colnect Assistant's matcher, asked by the agent.** Each entry is an item-ID and the codes the
// item prints; `matchColnectItems` — always as a dry run here — resolves the Colnect abbreviations
// through the collection's mappings (#248) and compares full keys (#250), exactly as when the
// collector matches a Colnect page. The answer is `classifyColnectMatches`'; a write, on `apply`, is
// `writeStampColnectId` for each match, `set_stamp_colnect_ids`' own write a pair at a time — so an ID
// that reached another stamp since the preview is refused, not moved. Nothing else is filled from the
// codes (the Assistant's backfill of numbers, dates and attributes stays the Assistant's), and
// nothing is sent to Colnect.

interface ReadEntry {
  readonly index: number;
  readonly colnectId: string;
  readonly codes: ColnectCode[];
  readonly unread: string[];
}

export async function matchColnectIds(context: OperationContext, params: ParsedParams): Promise<AgentColnectMatchAnswer> {
  const entries = stringList(params, "entries");
  checkBatchSize(entries, "entries", MAX_COLNECT_MATCH_ENTRIES, "entry", COLNECT_MATCH_EXAMPLE);
  const apply = optionalBoolean(params, "apply") ?? false;

  const refusedRows: AgentColnectMatchRow[] = [];
  const readable: ReadEntry[] = [];
  for (const [index, entry] of entries.entries()) {
    const p = parsePairFields(entry, COLNECT_MATCH_FIELDS, COLNECT_MATCH_EXAMPLE);
    if (!p.ok) {
      refusedRows.push({ ...refused(index, p.reason), entry });
      continue;
    }
    let colnectId: string;
    try {
      colnectId = parseAgentColnectId(p.fields.get("colnect_id")!, "colnect_id");
    } catch (err) {
      refusedRows.push({ ...refusalOf(index, err), entry });
      continue;
    }
    const { codes, unread } = parseColnectCodes(p.fields.get("numbers")!);
    if (codes.length === 0) {
      refusedRows.push({
        ...refused(index, `No catalogue code in "numbers" could be read. Write each as Colnect prints it, \`Mi:PL 301\`, separated by commas — ${COLNECT_MATCH_EXAMPLE}.`),
        entry,
      });
      continue;
    }
    readable.push({ index, colnectId, codes, unread });
  }

  const results =
    readable.length === 0
      ? []
      : await matchColnectItems(
          context.ownerId,
          context.collectionId,
          readable.map((entry) => ({ colnectId: entry.colnectId, catalogRefs: entry.codes })),
          { dryRun: true }
        );

  const holderRows =
    readable.length === 0
      ? []
      : await collectionDb(context.collectionId).stamp.findMany({
          where: { collectionId: context.collectionId, colnectId: { in: [...new Set(readable.map((e) => e.colnectId))] } },
          select: { id: true, colnectId: true },
          orderBy: { id: "asc" },
        });
  const holders = new Map<string, string[]>();
  for (const row of holderRows) {
    if (row.colnectId === null) continue;
    holders.set(row.colnectId, [...(holders.get(row.colnectId) ?? []), row.id]);
  }

  const inputs: ColnectMatchInput[] = readable.map((entry, i) => {
    const result = results[i];
    return {
      index: entry.index,
      colnectId: entry.colnectId,
      unread: entry.unread,
      refs: result.refs,
      decision:
        result.status === "auto"
          ? { status: "auto", stampId: result.stampId, alreadySet: result.alreadySet }
          : result.status === "needs-confirm"
            ? {
                status: "needs-confirm",
                reason: result.reason,
                candidateStampIds: result.candidates.map((candidate) => candidate.stampId),
              }
            : { status: "skipped", reason: result.reason },
    };
  });

  // Every stamp the answer will name, labelled once.
  const named = new Set<string>();
  for (const input of inputs) {
    const d = input.decision;
    if (d.status === "auto") named.add(d.stampId);
    if (d.status === "needs-confirm") d.candidateStampIds.slice(0, MAX_MATCH_CANDIDATES).forEach((id) => named.add(id));
    holders.get(input.colnectId)?.forEach((id) => named.add(id));
  }
  const [labels, current] = await Promise.all([
    loadStampLabels(context, [...named]),
    named.size === 0
      ? []
      : collectionDb(context.collectionId).stamp.findMany({
          where: { id: { in: [...named] }, collectionId: context.collectionId },
          select: { id: true, colnectId: true },
        }),
  ]);
  const colnectIdOf = new Map(current.map((row) => [row.id, row.colnectId]));
  const describe = (stampId: string): AgentColnectMatchStamp => {
    const label = labels.get(stampId);
    const colnectId = colnectIdOf.get(stampId) ?? null;
    return {
      stampId,
      stampNo: stampNoOf(labels, stampId),
      ...(label?.name ? { name: label.name } : {}),
      catalogNumbers: label?.catalogNumbers ?? [],
      ...(colnectId !== null ? { colnectId } : {}),
    };
  };

  let rows = classifyColnectMatches(inputs, holders, describe);
  if (apply) {
    const applied: AgentColnectMatchRow[] = [];
    for (const row of rows) {
      if (row.status !== "match" || !row.stamp) {
        applied.push(row);
        continue;
      }
      try {
        const answer = await writeStampColnectId(context, row.stamp.stampId, row.colnectId);
        applied.push({ ...row, status: "written", stamp: { ...row.stamp, colnectId: answer.colnectId } });
      } catch (err) {
        if (!isApiError(err)) logError("[api/v1] match_colnect_ids write failed", err);
        applied.push({ ...refusalOf(row.index, err), entry: entries[row.index] });
      }
    }
    rows = applied;
  }

  const all = [...rows, ...refusedRows].sort((a, b) => a.index - b.index);
  return summarizeColnectMatches(apply, all);
}

export const matchColnectIdsOperation: Operation = {
  name: "match_colnect_ids",
  method: "POST",
  path: "/colnect-id-matches",
  description:
    "Find which stamp each Colnect item is, for up to 100 items at once — each a Colnect item-ID with the catalogue codes the item prints on Colnect — and, only when `apply` is true, link the clear matches by setting their Colnect ID. Matched as the Colnect Assistant matches a Colnect page: Colnect's catalogue abbreviations through the collection's Colnect catalogue mappings, and a code must equal the stamp's number exactly, country prefix included. Each entry is answered on its own: `match` (one stamp, carrying no Colnect ID, and no other stamp carries this ID), `already_linked`, `conflict` with a `reason`, or `miss`. **Without `apply` nothing is written** — preview first, show the collector the conflicts, then send the same entries with `apply: true`; that writes the matches only, as `set_stamp_colnect_ids` would, and leaves every conflict and miss alone. Settle a conflict with `set_stamp_colnect_id`. Nothing is sent to Colnect and nothing else about a stamp changes. `list_stamps` with `colnect_id=none` lists the stamps still unlinked.",
  writes: true,
  parameters: [
    {
      name: "entries",
      in: "body",
      type: "string[]",
      required: true,
      description: `One Colnect item per entry, at most ${MAX_COLNECT_MATCH_ENTRIES}, as \`name=value\` pairs separated by \`;\`: ${COLNECT_MATCH_EXAMPLE}. \`colnect_id\` is the item-ID or the item's Colnect address; \`numbers\` the item's catalogue codes, comma-separated, each as Colnect prints it (\`Mi:PL 301\` — catalogue, colon, number with its country prefix; \`Mi PL 301\` is read the same).`,
    },
    {
      name: "apply",
      in: "body",
      type: "boolean",
      required: false,
      description: "True to write the matches. Left out or false, the call is a preview and writes nothing.",
    },
  ],
  result: {
    kind: "object",
    description: `\`applied\` (false on a preview), the counts \`matches\`, \`written\`, \`alreadyLinked\`, \`conflicts\`, \`misses\` and \`refused\`, and \`entries\` in the order sent, each with its \`index\`, \`colnectId\` and \`status\`: \`match\` (would be written), \`written\` (on apply), \`already_linked\`, \`conflict\` or \`miss\` with a \`reason\`, or \`refused\` with the sentence and the \`entry\` as sent. A conflict's reason is \`stamp_has_other_id\` (the stamp carries another ID — its \`colnectId\`), \`several_stamps\` (\`candidates\`, at most ${MAX_MATCH_CANDIDATES}, and \`candidateCount\`), \`numbers_disagree\` (the codes reach one stamp but another of its numbers differs — \`disagreeing\`), \`id_used_elsewhere\` (\`heldBy\` already carries this ID), \`repeated_id\` or \`stamp_matched_twice\` (\`earlierIndex\` names the entry answered first). A miss's reason is \`no_stamp\` or \`no_known_catalogue\` (no code is in a catalogue the collection keeps). A stamp is \`stampId\`, \`stampNo\`, \`name\`, \`catalogNumbers\` and its current \`colnectId\`; \`unmapped\` lists codes in catalogues the collection does not keep, \`unread\` codes that could not be read.`,
  },
  handler: async (context, params) => matchColnectIds(context, params),
};

// ── move_colnect_id (#3103) ────────────────────────────────────────────────

// **An ID moved from one stamp to another in one write** — the umbrella's ID onto its variant, in the
// owner's example. The refusals are pure in `colnect-ids.ts`; the write is `moveColnectMatch`, one
// transaction, so the ID is on one of the two stamps whatever happens. Nothing else about either
// stamp is touched.

async function moveColnectId(context: OperationContext, params: ParsedParams): Promise<AgentColnectMove> {
  const [fromId] = await resolveStampRefs(context, [requiredString(params, "from_stamp")], "from_stamp");
  const [toId] = await resolveStampRefs(context, [requiredString(params, "to_stamp")], "to_stamp");
  if (fromId === toId) throw colnectMoveSameStamp();

  const select = { id: true, colnectId: true } as const;
  const [source, target] = await Promise.all([
    collectionDb(context.collectionId).stamp.findUniqueOrThrow({ where: { id: fromId }, select }),
    collectionDb(context.collectionId).stamp.findUniqueOrThrow({ where: { id: toId }, select }),
  ]);
  const labels = await loadStampLabels(context, [fromId, toId]);
  const holder = (stampId: string): ColnectIdHolder => ({
    stampId,
    name: labels.get(stampId)?.name ?? null,
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
  });

  if (source.colnectId === null) throw colnectMoveNothingToMove(holder(fromId), target.colnectId);
  const colnectId = source.colnectId;
  if (target.colnectId !== null && target.colnectId !== colnectId) {
    throw colnectMoveTargetHasId(holder(toId), target.colnectId, colnectId);
  }

  const moved = await moveColnectMatch(context.ownerId, context.collectionId, {
    colnectId,
    fromStampId: fromId,
    toStampId: toId,
  });
  if (!moved) throw colnectMoveOvertaken();

  // The source's variants listed on Colnect under its ID (#3053) lose it with the move: say so.
  const flagged = await collectionDb(context.collectionId).stamp.findMany({
    where: {
      collectionId: context.collectionId,
      parentId: fromId,
      colnectAsParent: true,
      colnectId: null,
      id: { not: toId },
    },
    select: { stampNo: true },
    orderBy: { stampNo: "asc" },
  });

  const named = (stampId: string): AgentColnectMoveStamp => ({
    stampId,
    stampNo: stampNoOf(labels, stampId),
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
  });
  return {
    status: "moved",
    colnectId,
    from: named(fromId),
    to: named(toId),
    ...(flagged.length > 0 ? { parentItemVariants: flagged.map((row) => row.stampNo) } : {}),
  };
}

const STAMP_REF_TAIL = STAMP_PARAMETER_DESCRIPTION.replace("The stamp: its", "Its");

export const moveColnectIdOperation: Operation = {
  name: "move_colnect_id",
  method: "POST",
  path: "/stamp-colnect-id/move",
  description:
    "Move a stamp's Colnect ID to another stamp in one step: it is taken off `from_stamp` and set on `to_stamp` together, or nothing is written. Use it when an ID sits on the wrong stamp — typically set on a stamp with variants (an umbrella) when Colnect's item is one of its variants — instead of clearing it with `set_stamp_colnect_id` and setting it again. Refused, with nothing written, when `from_stamp` carries no ID or when `to_stamp` already carries a different one. Nothing else about either stamp changes.",
  writes: true,
  parameters: [
    {
      name: "from_stamp",
      in: "body",
      type: "string",
      required: true,
      description: `The stamp carrying the ID now, such as the umbrella. ${STAMP_REF_TAIL}`,
    },
    {
      name: "to_stamp",
      in: "body",
      type: "string",
      required: true,
      description: `The stamp the ID belongs to, such as the variant. ${STAMP_REF_TAIL}`,
    },
  ],
  result: {
    kind: "object",
    description:
      "`status` is `moved`; `colnectId` is the ID moved, `from` and `to` the two stamps (`stampId`, `stampNo`, `catalogNumbers`). `parentItemVariants` lists the short numbers of `from_stamp`'s variants that are flagged to list on Colnect as their parent item and carry no ID of their own — they were listed under the moved ID and now find none; absent when there are none.",
  },
  handler: async (context, params) => moveColnectId(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const colnectIdsOperations: readonly Operation[] = [
  setStampColnectIdOperation,
  setStampColnectIdsOperation,
  matchColnectIdsOperation,
  moveColnectIdOperation,
];
