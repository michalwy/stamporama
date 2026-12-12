// The pure half of setting a stamp's Colnect item-ID through the agent API (#1445): how an agent's
// value is read, what the answer says, and the refusal an ID another stamp holds earns.
//
// **The value is read the way the collector's own field reads it** (#741, `colnectItemIdInput`): a
// Colnect stamp address is reduced to its number and anything else is trimmed. It is deliberately not
// a validator — the item-ID is Colnect's identifier, not ours, and nothing here knows which numbers
// exist — so an agent holding the page's address can send it as readily as the bare number.
//
// **`set_stamp_colnect_ids` (#2173) is the same write a hundred pairs at a time**, each on these
// rules exactly and answered on its own (`batch.ts`); it sets and changes, and a clear stays the
// single call's.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import { colnectItemIdInput } from "../colnect-link";
import { countStatuses, type BatchRefusal } from "./batch";
import { invalidRequest, type ApiError } from "./errors";

/** What `set_stamp_colnect_id` answers. */
export interface AgentColnectIdWrite {
  /** `written` set or changed the ID, `cleared` took it off, `unchanged` found it already so. */
  readonly status: "written" | "cleared" | "unchanged";
  readonly stampId: string;
  readonly stampNo: number;
  readonly catalogNumbers: string[];
  /** The ID the stamp carries now; absent once cleared. */
  readonly colnectId?: string;
  /** The ID a change or a clear replaced, so the collector can put it back on the stamp's screen. */
  readonly replaced?: string;
}

/** The item-ID out of what the agent sent, or a refusal naming the two spellings accepted. */
export function parseAgentColnectId(raw: string, parameter: string): string {
  const id = colnectItemIdInput(raw);
  if (!id) {
    throw invalidRequest(
      `"${parameter}" must be a Colnect item-ID — the number in the stamp's Colnect address, such as \`1133075\` — or that address itself; a Colnect address with no item-ID in it names no stamp.`
    );
  }
  return id;
}

/** One stamp already carrying the ID being set. */
export interface ColnectIdHolder {
  readonly stampId: string;
  readonly name: string | null;
  readonly catalogNumbers: readonly string[];
}

function describeHolder(stamp: ColnectIdHolder): string {
  const name = stamp.name ? `"${stamp.name}"` : "a stamp";
  const numbers = stamp.catalogNumbers.length > 0 ? `${stamp.catalogNumbers.join(", ")}, ` : "";
  return `${name} (${numbers}id ${stamp.stampId})`;
}

/**
 * The refusal for an item-ID another stamp in the collection already carries. One Colnect ID names one
 * stamp — the matcher never writes one onto a second (#250), and the list sync joins on it (#686) — so
 * the holder is named and its id is in `accepted`, and nothing is moved off it on the agent's say.
 */
export function colnectIdHeld(colnectId: string, holders: readonly ColnectIdHolder[]): ApiError {
  return invalidRequest(
    `Colnect item-ID ${colnectId} already belongs to ${holders.map(describeHolder).join(" and ")}. Nothing was written. One Colnect ID names one stamp here, so either this is that stamp's ID and the one you meant to set is another, or it sits on the wrong stamp — then clear it there first, with "clear": true, and set it here.`,
    holders.map((holder) => holder.stampId)
  );
}

// -- Many at once (#2173) -------------------------------------------------------------------

/** The most pairs one `set_stamp_colnect_ids` call writes — the list cap, so the answer fits. */
export const MAX_COLNECT_ID_PAIRS = 100;

export const COLNECT_PAIR_FIELDS = ["stamp", "colnect_id"] as const;

export const COLNECT_PAIR_EXAMPLE = "`stamp=Mi 301; colnect_id=1133075`";

/** One pair of a batch, answered: `set_stamp_colnect_id`'s answer, or the refusal. */
export type AgentColnectIdPairAnswer =
  | ({ readonly index: number; readonly entry: string } & AgentColnectIdWrite & { readonly status: "written" | "unchanged" })
  | (BatchRefusal & { readonly entry: string });

/** What `set_stamp_colnect_ids` answers. */
export interface AgentColnectIdBatch {
  readonly written: number;
  readonly unchanged: number;
  readonly refused: number;
  readonly pairs: readonly AgentColnectIdPairAnswer[];
}

export function summarizeColnectIdPairs(pairs: readonly AgentColnectIdPairAnswer[]): AgentColnectIdBatch {
  return { ...countStatuses(pairs, ["written", "unchanged", "refused"] as const), pairs };
}

/** The refusal for a stamp a pair names after an earlier pair of the same call already did. */
export function stampNamedTwice(earlier: number): string {
  return `It names the same stamp as the pair at index ${earlier}, which was answered first. Send each stamp once.`;
}

// -- Matching Colnect items to stamps (#3042) ------------------------------------------------
//
// `match_colnect_ids` takes what an assistant reads off Colnect — an item-ID and the catalogue codes
// the item prints — and says which stamp each item is, with the matcher the Colnect Assistant already
// uses (`matchColnectItems`, #250), so the two cannot answer the same item differently. This half is
// how an entry is read and how the matcher's decision becomes the answer: **match**, **already
// linked**, **conflict** with its reason, or **miss** (the owner, 2026-12-12).
//
// **Only a match is ever written**, and only when the call says `apply`: the rule the Assistant's
// batch and `set_stamp_colnect_ids` already keep — one ID names one stamp, and a stamp's existing
// different ID is the collector's to change. So everything the matcher would ask the collector to
// confirm is a conflict here, and so is anything the call itself contradicts (the same ID, or the
// same stamp, twice).

/** The most entries one `match_colnect_ids` call takes — the batch cap, so the answer fits. */
export const MAX_COLNECT_MATCH_ENTRIES = 100;

export const COLNECT_MATCH_FIELDS = ["colnect_id", "numbers"] as const;

export const COLNECT_MATCH_EXAMPLE = "`colnect_id=1133075; numbers=Mi:PL 301, Sn:PL 250`";

/** One catalogue code as Colnect prints it: its abbreviation and the number, country prefix and all. */
export interface ColnectCode {
  readonly catalog: string;
  readonly number: string;
}

/**
 * The codes out of an entry's `numbers`: comma-separated, each `Mi:PL 301` as Colnect prints it — split
 * at its first colon, as the Colnect list import reads `Catalog Codes` (`parseColnectCatalogCodes`) —
 * or, without a colon, `Mi PL 301`, split at its first space. A code neither way reads is handed back
 * in `unread` rather than guessed at.
 */
export function parseColnectCodes(raw: string): { codes: ColnectCode[]; unread: string[] } {
  const codes: ColnectCode[] = [];
  const unread: string[] = [];
  for (const token of raw.split(",")) {
    const text = token.trim();
    if (text === "") continue;
    const colon = text.indexOf(":");
    const at = colon >= 0 ? colon : text.search(/\s/);
    const catalog = at < 0 ? "" : text.slice(0, at).trim();
    const number = at < 0 ? "" : text.slice(at + 1).trim();
    if (catalog && number) codes.push({ catalog, number });
    else unread.push(text);
  }
  return { codes, unread };
}

/** What the matcher said about one item — `ColnectMatchResult` narrowed to what is read here. */
export type ColnectMatcherDecision =
  | { readonly status: "auto"; readonly stampId: string; readonly alreadySet: boolean }
  | {
      readonly status: "needs-confirm";
      readonly reason: "multiple-candidates" | "partial-conflict" | "existing-different";
      readonly candidateStampIds: readonly string[];
    }
  | { readonly status: "skipped"; readonly reason: "unresolved-refs" | "no-candidates" };

/** One code of an item, as the matcher marked it against the stamp (#284's `ColnectRefView`). */
export interface ColnectMatcherRef {
  readonly catalog: string;
  readonly number: string;
  readonly status: "matched" | "missing" | "conflict" | "unmapped" | "unknown";
}

/** A stamp as a match answer names it. */
export interface AgentColnectMatchStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name?: string;
  readonly catalogNumbers: readonly string[];
  /** The Colnect ID it carries now, when any. */
  readonly colnectId?: string;
}

export type ColnectConflictReason =
  | "stamp_has_other_id"
  | "several_stamps"
  | "numbers_disagree"
  | "id_used_elsewhere"
  | "repeated_id"
  | "stamp_matched_twice";

export type ColnectMissReason = "no_stamp" | "no_known_catalogue";

/** The most candidate stamps a `several_stamps` conflict lists; `candidateCount` states them all. */
export const MAX_MATCH_CANDIDATES = 10;

/** One entry of `match_colnect_ids`, answered. */
export type AgentColnectMatchRow =
  | {
      readonly index: number;
      readonly colnectId: string;
      readonly status: "match" | "written" | "already_linked" | "conflict" | "miss";
      readonly reason?: ColnectConflictReason | ColnectMissReason;
      /** The one stamp the item is (match, already linked, and the conflicts about one stamp). */
      readonly stamp?: AgentColnectMatchStamp;
      /** On `several_stamps`: the stamps the codes reach, at most {@link MAX_MATCH_CANDIDATES}. */
      readonly candidates?: readonly AgentColnectMatchStamp[];
      readonly candidateCount?: number;
      /** Stamps that already carry this Colnect ID, other than {@link stamp}. */
      readonly heldBy?: readonly AgentColnectMatchStamp[];
      /** On `repeated_id` and `stamp_matched_twice`: the entry answered first. */
      readonly earlierIndex?: number;
      /** On `numbers_disagree`: the codes that differ from the stamp's number in the same catalogue. */
      readonly disagreeing?: readonly string[];
      /** Codes in a catalogue this collection does not keep (or map from Colnect), so not compared. */
      readonly unmapped?: readonly string[];
      /** Codes that could not be read as `catalogue:number`. */
      readonly unread?: readonly string[];
    }
  | (BatchRefusal & { readonly entry: string });

/** What `match_colnect_ids` answers. */
export interface AgentColnectMatchAnswer {
  /** True when the call wrote its matches (`apply`), false for a preview. */
  readonly applied: boolean;
  readonly matches: number;
  readonly written: number;
  readonly alreadyLinked: number;
  readonly conflicts: number;
  readonly misses: number;
  readonly refused: number;
  readonly entries: readonly AgentColnectMatchRow[];
}

/** One readable entry, with what the matcher said about it. */
export interface ColnectMatchInput {
  readonly index: number;
  readonly colnectId: string;
  readonly unread: readonly string[];
  readonly decision: ColnectMatcherDecision;
  readonly refs: readonly ColnectMatcherRef[];
}

function codeLabel(ref: ColnectCode): string {
  return `${ref.catalog}:${ref.number}`;
}

/**
 * The matcher's decisions as `match_colnect_ids` answers them, in the order sent. `holders` is every
 * stamp of the collection carrying each ID, as stored before the call; `describe` names a stamp.
 * Refused entries (unreadable) are the caller's and are merged by `index`.
 */
export function classifyColnectMatches(
  inputs: readonly ColnectMatchInput[],
  holders: ReadonlyMap<string, readonly string[]>,
  describe: (stampId: string) => AgentColnectMatchStamp
): AgentColnectMatchRow[] {
  const idSeen = new Map<string, number>();
  const stampSeen = new Map<string, number>();
  const rows: AgentColnectMatchRow[] = [];
  for (const input of inputs) {
    const { index, colnectId, decision } = input;
    const unmapped = input.refs.filter((ref) => ref.status === "unmapped").map(codeLabel);
    const extras = {
      ...(unmapped.length > 0 ? { unmapped } : {}),
      ...(input.unread.length > 0 ? { unread: input.unread } : {}),
    };
    const heldOther = (exceptStampId: string | null) => {
      const ids = (holders.get(colnectId) ?? []).filter((id) => id !== exceptStampId);
      return ids.length > 0 ? { heldBy: ids.map(describe) } : {};
    };

    const earlierId = idSeen.get(colnectId);
    if (earlierId !== undefined) {
      rows.push({ index, colnectId, status: "conflict", reason: "repeated_id", earlierIndex: earlierId, ...extras });
      continue;
    }
    idSeen.set(colnectId, index);

    if (decision.status === "skipped") {
      rows.push({
        index,
        colnectId,
        status: "miss",
        reason: decision.reason === "unresolved-refs" ? "no_known_catalogue" : "no_stamp",
        ...heldOther(null),
        ...extras,
      });
      continue;
    }

    if (decision.status === "needs-confirm") {
      if (decision.reason === "multiple-candidates") {
        rows.push({
          index,
          colnectId,
          status: "conflict",
          reason: "several_stamps",
          candidates: decision.candidateStampIds.slice(0, MAX_MATCH_CANDIDATES).map(describe),
          candidateCount: decision.candidateStampIds.length,
          ...heldOther(null),
          ...extras,
        });
        continue;
      }
      const stampId = decision.candidateStampIds[0];
      const disagreeing = input.refs.filter((ref) => ref.status === "conflict").map(codeLabel);
      rows.push({
        index,
        colnectId,
        status: "conflict",
        reason: decision.reason === "existing-different" ? "stamp_has_other_id" : "numbers_disagree",
        stamp: describe(stampId),
        ...(decision.reason === "partial-conflict" && disagreeing.length > 0 ? { disagreeing } : {}),
        ...heldOther(stampId),
        ...extras,
      });
      continue;
    }

    const stamp = describe(decision.stampId);
    const earlierStamp = stampSeen.get(decision.stampId);
    if (earlierStamp !== undefined) {
      rows.push({ index, colnectId, status: "conflict", reason: "stamp_matched_twice", stamp, earlierIndex: earlierStamp, ...extras });
      continue;
    }
    stampSeen.set(decision.stampId, index);
    if (decision.alreadySet) {
      rows.push({ index, colnectId, status: "already_linked", stamp, ...heldOther(decision.stampId), ...extras });
      continue;
    }
    const held = heldOther(decision.stampId);
    if ("heldBy" in held) {
      rows.push({ index, colnectId, status: "conflict", reason: "id_used_elsewhere", stamp, ...held, ...extras });
      continue;
    }
    rows.push({ index, colnectId, status: "match", stamp, ...extras });
  }
  return rows;
}

/** The answer's counts over its rows. */
export function summarizeColnectMatches(applied: boolean, entries: readonly AgentColnectMatchRow[]): AgentColnectMatchAnswer {
  const count = (...statuses: string[]) => entries.filter((row) => statuses.includes(row.status)).length;
  return {
    applied,
    matches: count("match", "written"),
    written: count("written"),
    alreadyLinked: count("already_linked"),
    conflicts: count("conflict"),
    misses: count("miss"),
    refused: count("refused"),
    entries,
  };
}

// -- Moving an ID from one stamp to another (#3103) ----------------------------------------

// An ID set on an umbrella that belongs to one of its variants (102A → 102Ax, the owner's example)
// used to take two calls — a clear on the umbrella, then a set on the variant — with a moment between
// them where the ID was on neither stamp, lost if the second call was refused. `move_colnect_id` is
// the two in one transaction.
//
// **Any two stamps of the collection**, not only an umbrella and its variant: the owner's spec
// (2026-12-12) names the umbrella case as the reason and sets one refusal, a target carrying another
// ID. A move adds no second holder of the ID, so *one ID names one stamp* holds either way.
// **A different ID on the target is refused, never replaced** — which of the two is right is the
// collector's to say, as `set_stamp_colnect_id`'s refusal of a held ID is.

/** A stamp as `move_colnect_id`'s answer names it. */
export interface AgentColnectMoveStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly catalogNumbers: readonly string[];
}

/** What `move_colnect_id` answers. */
export interface AgentColnectMove {
  readonly status: "moved";
  readonly colnectId: string;
  readonly from: AgentColnectMoveStamp;
  readonly to: AgentColnectMoveStamp;
  /** The source's direct variants flagged *on Colnect as its parent item* (#3053) and carrying no ID
   *  of their own: they were listed under the moved ID and now find none on the source. Their short
   *  numbers; absent when there are none. */
  readonly parentItemVariants?: readonly number[];
}

/** The refusal for a stamp named as both ends of the move. */
export function colnectMoveSameStamp(): ApiError {
  return invalidRequest(
    '"from_stamp" and "to_stamp" name the same stamp. Name the stamp carrying the ID as "from_stamp" and the one it belongs to as "to_stamp".',
    ["from_stamp", "to_stamp"]
  );
}

/** The refusal for a source carrying no ID. */
export function colnectMoveNothingToMove(source: ColnectIdHolder, targetColnectId: string | null): ApiError {
  const already =
    targetColnectId !== null
      ? ` The stamp named as "to_stamp" carries ${targetColnectId} — if that is the ID you meant, it has already been moved.`
      : "";
  return invalidRequest(
    `${describeHolder(source)} carries no Colnect ID, so there is nothing to move. Nothing was written.${already} To set an ID, use set_stamp_colnect_id.`
  );
}

/** The refusal for a target already carrying another ID. */
export function colnectMoveTargetHasId(target: ColnectIdHolder, targetColnectId: string, colnectId: string): ApiError {
  return invalidRequest(
    `${describeHolder(target)} already carries Colnect ID ${targetColnectId}, so ${colnectId} was not moved onto it. Nothing was written. If ${targetColnectId} is wrong, clear it with set_stamp_colnect_id ("clear": true) first.`,
    [target.stampId]
  );
}

/** The refusal for a move another write overtook between the read and the transaction. */
export function colnectMoveOvertaken(): ApiError {
  return invalidRequest(
    "The Colnect ID changed on one of the two stamps while it was being moved, so nothing was written. Read both stamps with get_stamp and try again."
  );
}
