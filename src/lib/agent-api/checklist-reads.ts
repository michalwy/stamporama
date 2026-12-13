// What the checklist operations answer with, the order they list checklists in, and their refusals
// (#1512).
//
// A checklist (#531, ADR-0031) is a named list of stamps that counts as one complete unit, anchored
// to one issue or spanning several (#1416). What it *is*, and how complete it is, belong to
// `src/lib/checklists.ts` and `issue-completeness.ts`; this module only states one to an agent.
//
// Pure: no Prisma, typed structurally, so `pnpm test:unit` holds every rule here.

import { invalidRequest, type ApiError } from "./errors";
import { catalogLabels, compact } from "./collection-reads";
import type { CatalogLabelRow } from "./collection-reads";
import type { AgentCatalogResolution } from "./catalog-resolve";
import { asChecklistKind, type ChecklistKind } from "../checklist-kind";

/** An issue a checklist belongs to or reaches. */
export interface AgentChecklistIssue {
  readonly issueId: string;
  readonly name?: string;
  readonly year?: number;
}

/** One checklist, whole: a `list_checklists` row is everything but its stamps. */
export interface AgentChecklist {
  readonly checklistId: string;
  readonly name: string;
  /** `standard` or `specialised` (#1617) — always stated, so an agent never has to infer it. */
  readonly type: ChecklistKind;
  /** The name in other languages, language → name (#1308). Absent when it has none of its own. */
  readonly translatedNames?: Readonly<Record<string, string>>;
  /** Anchored to no issue (#1416). */
  readonly spansIssues: boolean;
  /** Its own issue; absent on a checklist spanning issues. */
  readonly issue?: AgentChecklistIssue;
  /** On a checklist spanning issues only: every issue one of its stamps is filed under. */
  readonly coversIssues?: readonly AgentChecklistIssue[];
  /** On an issue's own checklist only (#2208): its stamps read in the issue's stamp order and follow
   *  it when the issue is reordered — false once `set_checklist_order` gave it an order of its own. */
  readonly followsIssueOrder?: boolean;
  readonly stampCount: number;
  /** The albums printing it (#755) — why `delete_checklist` would refuse. Absent when none do. */
  readonly albums?: readonly string[];
  readonly path: string;
}

export interface ChecklistRow {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly nameByLanguage: Readonly<Record<string, string>>;
  readonly issue: { readonly id: string; readonly name: string | null; readonly year: number | null } | null;
  readonly coversIssues: readonly { readonly id: string; readonly name: string | null; readonly year: number | null }[];
  /** `Checklist.ownOrder` (#2208). */
  readonly ownOrder: boolean;
  readonly stampCount: number;
  readonly albums: readonly string[];
}

/** An issue as a checklist answer states it. */
export function issueOf(issue: { id: string; name: string | null; year: number | null }): AgentChecklistIssue {
  return compact({ issueId: issue.id, name: issue.name ?? undefined, year: issue.year ?? undefined });
}

export function agentChecklist(row: ChecklistRow, path: string): AgentChecklist {
  return compact({
    checklistId: row.id,
    name: row.name,
    type: asChecklistKind(row.kind),
    translatedNames: Object.keys(row.nameByLanguage).length > 0 ? { ...row.nameByLanguage } : undefined,
    spansIssues: row.issue === null,
    issue: row.issue ? issueOf(row.issue) : undefined,
    coversIssues: row.issue === null ? row.coversIssues.map(issueOf) : undefined,
    followsIssueOrder: row.issue !== null ? !row.ownOrder : undefined,
    stampCount: row.stampCount,
    albums: row.albums.length > 0 ? [...row.albums] : undefined,
    path,
  });
}

/** What a checklist is sorted by in `list_checklists`. */
export interface ChecklistOrderKey {
  readonly id: string;
  readonly sortOrder: number;
  readonly createdAt: Date;
  /** Null for a checklist spanning issues. */
  readonly issue: { readonly year: number | null; readonly issueNo: number; readonly id: string } | null;
}

/**
 * The order `list_checklists` reads in: the checklists spanning issues first, in the order the
 * Checklists screen shows them (#1416), then each issue's own in the order the Issues list reads —
 * by year, unknown last, then by issue number — and within an issue in the collector's order, which
 * is `sortOrder` then `createdAt` everywhere (`checklists.ts`).
 */
export function compareChecklistOrder(a: ChecklistOrderKey, b: ChecklistOrderKey): number {
  if ((a.issue === null) !== (b.issue === null)) return a.issue === null ? -1 : 1;
  if (a.issue && b.issue) {
    const byIssue =
      (a.issue.year ?? Number.MAX_SAFE_INTEGER) - (b.issue.year ?? Number.MAX_SAFE_INTEGER) ||
      a.issue.issueNo - b.issue.issueNo ||
      a.issue.id.localeCompare(b.issue.id);
    if (byIssue !== 0) return byIssue;
  }
  return (
    a.sortOrder - b.sortOrder ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

/** One stamp on a checklist, where it stands in the set's order (#764). */
export interface AgentChecklistStamp {
  /** 1 is the first stamp the set reads. */
  readonly position: number;
  readonly stampId: string;
  readonly stampNo: number;
  readonly catalogNumbers: readonly string[];
  readonly name?: string;
}

/** A stamp named by a call, as the collector reads it. */
export interface AgentNamedStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly catalogNumbers: readonly string[];
}

/** An entry a lenient call could not turn into one stamp, and why. */
export interface AgentUnfoundStamp {
  readonly input: string;
  readonly reason: string;
}

/**
 * Why a stamp reference named no single stamp, in a sentence — the three failures the resolver has,
 * worded as `unresolvedStamps` words them for the calls that refuse instead (`size-reads.ts`).
 */
export function unfoundStamp(resolution: AgentCatalogResolution): AgentUnfoundStamp {
  if (resolution.verdict === "ambiguous") {
    const candidates = resolution.stamps.map((stamp) => `${stamp.matchedNumber} (${stamp.stampId})`);
    return { input: resolution.input, reason: `matches ${resolution.stamps.length} stamps: ${candidates.join(", ")}; send the id` };
  }
  if (resolution.verdict === "unknown_vendor") {
    const kept = resolution.acceptedVendors?.join(", ") || "none";
    return { input: resolution.input, reason: `names a catalogue this collection does not keep (catalogues kept: ${kept})` };
  }
  return { input: resolution.input, reason: "is no stamp id and no catalogue number of a stamp in this collection" };
}

/** A shortened list of stamps for a sentence: their first catalogue number, else their id. */
function describeStamps(stamps: readonly AgentNamedStamp[], limit = 10): string {
  const shown = stamps.slice(0, limit).map((stamp) => stamp.catalogNumbers[0] ?? stamp.stampId);
  const more = stamps.length > shown.length ? ` and ${stamps.length - shown.length} more` : "";
  return `${shown.join(", ")}${more}`;
}

/**
 * The refusal for stamps that are not filed under the issue a checklist belongs to. An issue's own
 * checklist holds that issue's stamps — its editor offers nothing else (ADR-0020 §7, ADR-0031 §5) —
 * and a stamp of another publication counted in its set is exactly what the anchor prevents.
 */
export function stampsNotOnIssue(
  checklistName: string,
  issueName: string | null,
  stamps: readonly AgentNamedStamp[]
): ApiError {
  const issue = issueName ? `"${issueName}"` : "its issue";
  return invalidRequest(
    `"${checklistName}" is ${issue}'s own checklist and holds only stamps filed under that issue; ${describeStamps(stamps)} ${stamps.length === 1 ? "is" : "are"} not. Nothing was added. Add ${stamps.length === 1 ? "it" : "them"} to a checklist spanning issues instead, or leave filing ${stamps.length === 1 ? "it" : "them"} under the issue to the collector.`
  );
}

/**
 * The refusal for deleting a checklist an album prints. On the screen the confirmation names the
 * albums and the delete takes each one's card with it (#1416); through the API it is refused, so no
 * printed page loses its block without the collector having looked.
 */
export function checklistInUse(checklistName: string, albums: readonly { id: string; name: string }[]): ApiError {
  const names = albums.map((album) => `"${album.name}"`).join(", ");
  return invalidRequest(
    `"${checklistName}" is printed in ${albums.length === 1 ? "the album" : `${albums.length} albums`} ${names}, and deleting it would take its card out of ${albums.length === 1 ? "it" : "each"}. Nothing was deleted. The collector takes it out of ${albums.length === 1 ? "that album" : "those albums"} first, or deletes it on the screen.`
  );
}

// ── The order of the checklists themselves (#2679) ─────────────────────────

/** An entry `order_checklists` could not turn into one checklist of the issue, and why. */
export interface AgentUnfoundChecklist {
  readonly input: string;
  readonly reason: string;
}

/** A checklist `order_checklists` was sent that is not among the ones it orders — another issue's,
 *  a spanning one sent for an issue, or an issue's sent for the spanning ones. Reported, not placed. */
export interface AgentChecklistElsewhere {
  readonly checklistId: string;
  readonly name: string;
  readonly spansIssues: boolean;
  readonly issue?: AgentChecklistIssue;
}

/**
 * The checklists of one issue — or the spanning ones — that `refs` name, in the order sent. An entry
 * is a checklist's id, or its name compared trimmed and case-folded as a repeated name is
 * (`sameNameAs`); an id wins over a name. A name two of them share is reported with both ids rather
 * than guessed. What names none of them is handed back in `unmatched`, for the caller to tell a
 * checklist of somewhere else from one that does not exist. A repeat is placed once.
 */
export function resolveChecklistRefs(
  refs: readonly string[],
  scope: readonly { readonly id: string; readonly name: string }[]
): { placing: string[]; ambiguous: AgentUnfoundChecklist[]; unmatched: string[] } {
  const byId = new Set(scope.map((row) => row.id));
  const byName = new Map<string, string[]>();
  for (const row of scope) {
    const key = row.name.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), row.id]);
  }
  const placing: string[] = [];
  const ambiguous: AgentUnfoundChecklist[] = [];
  const unmatched: string[] = [];
  for (const raw of refs) {
    const ref = raw.trim();
    if (ref === "") continue;
    if (byId.has(ref)) {
      if (!placing.includes(ref)) placing.push(ref);
      continue;
    }
    const named = byName.get(ref.toLowerCase()) ?? [];
    if (named.length === 1) {
      if (!placing.includes(named[0])) placing.push(named[0]);
    } else if (named.length > 1) {
      ambiguous.push({ input: raw, reason: `${named.length} of them are called that: ${named.join(", ")}; send the id` });
    } else if (!unmatched.includes(ref)) {
      unmatched.push(ref);
    }
  }
  return { placing, ambiguous, unmatched };
}

/** A checklist sent to `order_checklists` that belongs somewhere else, as the answer states it. */
export function checklistElsewhere(row: {
  readonly id: string;
  readonly name: string;
  readonly issue: { readonly id: string; readonly name: string | null; readonly year: number | null } | null;
}): AgentChecklistElsewhere {
  return compact({
    checklistId: row.id,
    name: row.name,
    spansIssues: row.issue === null,
    issue: row.issue ? issueOf(row.issue) : undefined,
  });
}

/** Why an entry named none of the checklists `order_checklists` was ordering, nor any checklist. */
export function unfoundChecklist(input: string, scope: string): AgentUnfoundChecklist {
  return { input, reason: `is no checklist id in this collection and the name of none of ${scope}` };
}

// ── find_checklist_gaps ──────────────────────────────────────────────────────

/** One stamp a checklist names and the collection has no copy of. */
export interface AgentChecklistGapStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
}

/**
 * One checklist's gap.
 *
 * **Per checklist, never over an issue's merged membership**, and that is #531/#661's rule rather
 * than an arrangement: which member a variant copy answers for is a question about *one*
 * membership, so a `226yw` copy answers the basic list as `226` and the specialized one as itself.
 * Asked of the union it would answer for the specialized list and leave the basic list's umbrella
 * looking missing — naming a stamp the completeness card on the same screen calls held.
 */
export interface AgentChecklistGap {
  readonly checklistId: string;
  readonly name: string;
  /** `standard` or `specialised` (#1617). */
  readonly type: ChecklistKind;
  /** Stamps on the checklist — the denominator of everything else here. */
  readonly required: number;
  /** Members the collection has a counted copy of, **through the variant tree**: a copy filed under
   *  a variant of a listed stamp is a copy of it (#661). `required` minus `missing.length`. */
  readonly held: number;
  readonly missing: AgentChecklistGapStamp[];
}

export interface AgentChecklistGaps {
  readonly issueId: string;
  readonly issue?: string;
  readonly issueYear?: number;
  readonly checklists: AgentChecklistGap[];
  readonly path: string;
}

export interface ChecklistGapRow {
  readonly checklistId: string;
  readonly name: string;
  readonly kind: string;
  readonly required: number;
  readonly missing: readonly {
    readonly stampId: string;
    readonly stampNo: number;
    readonly stampName: string | null;
    readonly catalogNumbers: readonly CatalogLabelRow[];
  }[];
}

export function checklistGap(row: ChecklistGapRow): AgentChecklistGap {
  return {
    checklistId: row.checklistId,
    name: row.name,
    type: asChecklistKind(row.kind),
    required: row.required,
    held: row.required - row.missing.length,
    missing: row.missing.map((stamp) =>
      compact({
        stampId: stamp.stampId,
        stampNo: stamp.stampNo,
        stamp: stamp.stampName ?? undefined,
        catalogNumbers: catalogLabels(stamp.catalogNumbers),
      })
    ),
  };
}
