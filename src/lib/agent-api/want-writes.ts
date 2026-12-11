// Reading what a want write sends (#2981): an acceptance set named in words, and the figures a run of
// *Add missing to want list* answers with.
//
// **Pure, and structurally typed on purpose**, as every `*-reads.ts` beside it is and for their
// reason (`agent-api.md`, *The module layout is the Prisma-free split*): no Prisma, no `server-only`,
// so `pnpm test:unit` holds the one decision here worth a test.
//
// That decision is that **a write spells an acceptance set exactly as `list_wants` reads it back**.
// `(any)` is the empty set — the want takes anything on that axis (ADR-0032 §1) — and
// `(no certificate)` and `(single)` are the axes' null members, which have no dictionary row and so
// no name of their own. #712 told an agent to *leave the parameter out* to send those, which was
// enough while nothing wrote a want; a write has to say `{null, "PZF"}` — *uncertificated, or with a
// PZF certificate* — and leaving the parameter out cannot say that. So the read's own tokens are
// what a write takes, and an agent copies a set from one want to another without translating it.

import { invalidRequest } from "./errors";
import { ANY_VALUE, NO_CERTIFICATE, SINGLE_FORMAT } from "./want-reads";

export { ANY_VALUE, NO_CERTIFICATE, SINGLE_FORMAT };

/** One acceptance axis as a call sent it, before its names are resolved against the vocabulary. */
export interface AcceptanceAxisInput {
  /** The want takes anything on this axis: the empty set. */
  readonly any: boolean;
  /** The dictionary names or ids sent, each once, in the order sent. */
  readonly names: readonly string[];
  /** The axis's null member was named — no certificate, or the single. */
  readonly withNull: boolean;
}

/**
 * One axis of an acceptance set, read.
 *
 * - An **empty list** and `["(any)"]` both mean *any*: an agent that sends `[]` because a want it
 *   read came back `["(any)"]` meant the same thing, and refusing one of the two spellings would be a
 *   refusal over form.
 * - `(any)` beside anything else is refused rather than read either way: *any, and MNH* is a want
 *   that took two different decisions, and only the agent knows which one it meant.
 * - `nullMember` is the axis's own spelling of its null member, or null on the conditions axis, which
 *   has none — there a parenthesised token is refused with the names that would have been taken.
 */
export function readAcceptanceAxis(
  values: readonly string[],
  nullMember: string | null,
  parameter: string
): AcceptanceAxisInput {
  const sent = values.map((value) => value.trim());
  if (sent.length === 0) return { any: true, names: [], withNull: false };
  if (sent.includes(ANY_VALUE)) {
    if (sent.every((value) => value === ANY_VALUE)) return { any: true, names: [], withNull: false };
    throw invalidRequest(
      `"${parameter}" holds "${ANY_VALUE}" beside other values. Send ["${ANY_VALUE}"] alone for a want that takes anything here, or only the values it takes.`
    );
  }
  let withNull = false;
  const names: string[] = [];
  for (const value of sent) {
    if (nullMember !== null && value === nullMember) {
      withNull = true;
      continue;
    }
    if (value.startsWith("(") && value.endsWith(")")) {
      throw invalidRequest(
        `"${value}" is not a value "${parameter}" takes. Use names from \`get_collection_vocabulary\`, "${ANY_VALUE}"${nullMember !== null ? `, or "${nullMember}"` : ""}.`,
        nullMember !== null ? [ANY_VALUE, nullMember] : [ANY_VALUE]
      );
    }
    if (!names.includes(value)) names.push(value);
  }
  return { any: false, names, withNull };
}

/** What `preview_missing_wants` answers with, before the stamps are named. */
export interface AgentMissingWantsFigures {
  /** Issues the run reads. */
  readonly issues: number;
  /** …of which have no checklist it reads — none at all, or only specialised ones when they are
   *  not asked for. Counted, because an issue that adds nothing should be seen to. */
  readonly issuesWithoutChecklist: number;
  /** …of which have at least one stamp missing, wanted already or not. */
  readonly issuesWithGaps: number;
  /** Distinct stamps missing over the run, at its depth. */
  readonly missing: number;
  /** …of which carry no open want on these terms: what `add_missing_wants` would write. */
  readonly toCreate: number;
}

/** A stamp the run would want, named as the collector reads it. */
export interface AgentMissingWantStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly stamp?: string;
  readonly catalogNumbers: readonly string[];
}

export interface AgentMissingWantsPreview extends AgentMissingWantsFigures {
  /** The stamps `toCreate` counts, at most {@link MISSING_WANTS_LISTED} of them. */
  readonly stamps: readonly AgentMissingWantStamp[];
  /** `stamps` stops short of `toCreate`. */
  readonly stampsTruncated: boolean;
}

/** How many stamps a preview names: enough to check a run by eye, short of a page that would spend
 *  an agent's context on a list the figures already summarise. */
export const MISSING_WANTS_LISTED = 100;

/** How many issues one run may name — `list_issues`' own page cap (#2170), so one page of it is one
 *  run. */
export const MISSING_WANTS_MAX_ISSUES = 200;

/** The preview, its stamp list capped. Pure so the cap and its flag are held by a unit test. */
export function missingWantsPreview(
  figures: AgentMissingWantsFigures,
  stamps: readonly AgentMissingWantStamp[]
): AgentMissingWantsPreview {
  return {
    ...figures,
    stamps: stamps.slice(0, MISSING_WANTS_LISTED),
    stampsTruncated: stamps.length > MISSING_WANTS_LISTED,
  };
}
