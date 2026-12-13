// The pure half of changing many checklists in one go (#3106): what an entry may ask, how its stamps
// change, and what is worth warning about afterwards. `checklist-updates.ts` reads and writes; this
// file decides, so `pnpm test:unit` holds every rule here.
//
// **An entry is a statement about one checklist** — a new one, or a change to one that exists — and
// it is applied whole or not at all. Its rules are the checklist tools' own (#1512): an add, and a
// `set`, are statements about what the set contains, so a stamp an issue's checklist may not hold
// refuses the entry; a remove is idempotent, a stamp not on the checklist reported, never refused.

import type { ChecklistKind } from "./checklist-kind";
import type { TranslationValueMap } from "./translations";

/** A new checklist, its stamps already resolved to ids. */
export interface ChecklistCreateUpdate {
  readonly kind: "create";
  /** The issue it belongs to; null for one spanning issues. */
  readonly issueId: string | null;
  readonly name: string;
  readonly translations?: TranslationValueMap;
  readonly type?: ChecklistKind;
  /** Its stamps, in the order they join. */
  readonly stampIds?: readonly string[];
}

/**
 * A checklist as an entry found it — its own fields and its stamps in their order. What a file
 * import keeps of its preview (#3109), so that the apply can tell whether the checklist is still the
 * one the preview judged.
 */
export interface ChecklistState {
  readonly name: string;
  readonly type: ChecklistKind;
  /** The translated names, by language; a language with no name is absent. */
  readonly names: Readonly<Record<string, string>>;
  readonly stampIds: readonly string[];
}

/** True when two readings of a checklist are the same checklist content: name, type, translated
 *  names, and the stamps **in their order** — a reordered checklist is a changed one, because a
 *  `set` written over it would undo the reordering. */
export function sameChecklistState(a: ChecklistState, b: ChecklistState): boolean {
  if (a.name !== b.name || a.type !== b.type) return false;
  if (a.stampIds.length !== b.stampIds.length || a.stampIds.some((id, i) => id !== b.stampIds[i])) return false;
  const languages = new Set([...Object.keys(a.names), ...Object.keys(b.names)]);
  return [...languages].every((language) => a.names[language] === b.names[language]);
}

/** A change to a checklist that exists. `set` is the whole new content and goes without `add` and
 *  `remove`. */
export interface ChecklistChangeUpdate {
  readonly kind: "change";
  readonly checklistId: string;
  readonly name?: string;
  readonly translations?: TranslationValueMap;
  readonly type?: ChecklistKind;
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
  readonly set?: readonly string[];
  /**
   * What the checklist must still be for the entry to be applied (#3109): an entry that carries one
   * is refused `changed` when the checklist differs, and nothing of it is written. Not a change in
   * itself — an entry with only this names nothing to change.
   */
  readonly expect?: ChecklistState;
  /**
   * The order the checklist's stamps must read in once the entry is written (#3111) — a file
   * import's revert putting a checklist back as it was, since a `set` keeps the places of the stamps
   * that stay. Not a change in itself, like {@link expect}.
   */
  readonly order?: readonly string[];
}

export type ChecklistUpdate = ChecklistCreateUpdate | ChecklistChangeUpdate;

/** Why an entry was not applied. A code, and the stamps it names where it names any; the sentence is
 *  {@link checklistRefusalSentence}'s, so each surface can name a stamp its own way. */
export type ChecklistUpdateRefusal =
  | { readonly code: "no_name" }
  | { readonly code: "nothing_to_change" }
  | { readonly code: "set_with_add_or_remove" }
  | { readonly code: "added_and_removed"; readonly stampIds: readonly string[] }
  | { readonly code: "unknown_checklist"; readonly checklistId: string }
  | { readonly code: "changed"; readonly checklistId: string; readonly checklistName: string }
  | { readonly code: "unknown_issue"; readonly issueId: string }
  | { readonly code: "not_in_collection"; readonly stampIds: readonly string[] }
  | {
      readonly code: "not_on_issue";
      readonly checklistName: string;
      readonly issueName: string | null;
      readonly stampIds: readonly string[];
    }
  | { readonly code: "failed" };

/** The refusals an entry earns before anything is read: its own shape. Null when it is well formed. */
export function checkChecklistUpdateShape(update: ChecklistUpdate): ChecklistUpdateRefusal | null {
  if (update.name !== undefined && update.name.trim() === "") return { code: "no_name" };
  if (update.kind === "create") return null;
  if (update.set !== undefined && (update.add !== undefined || update.remove !== undefined)) {
    return { code: "set_with_add_or_remove" };
  }
  const both = (update.add ?? []).filter((id) => (update.remove ?? []).includes(id));
  if (both.length > 0) return { code: "added_and_removed", stampIds: [...new Set(both)] };
  const changes = [update.name, update.translations, update.type, update.add, update.remove, update.set];
  if (changes.every((change) => change === undefined)) return { code: "nothing_to_change" };
  return null;
}

/** The sentence a refusal is answered with; `label` names a stamp the way the surface names one. */
export function checklistRefusalSentence(refusal: ChecklistUpdateRefusal, label: (stampId: string) => string): string {
  const stamps = (ids: readonly string[]) => ids.map(label).join(", ");
  switch (refusal.code) {
    case "no_name":
      return "A checklist needs a name; send a name with text in it, or leave `name` out to keep the one it has.";
    case "nothing_to_change":
      return "The entry names a checklist and nothing to change. Add `name`, `names`, `clear_names`, `type`, `add`, `remove` or `set`, or leave the entry out.";
    case "set_with_add_or_remove":
      return "`set` is the checklist's whole new content and goes alone; send `set`, or `add` and `remove`, not both.";
    case "added_and_removed":
      return `The entry both adds and removes ${stamps(refusal.stampIds)}. Name each stamp in one of the two.`;
    case "unknown_checklist":
      return `No checklist with id "${refusal.checklistId}" is in this collection. Use \`list_checklists\` to find the right id.`;
    case "changed":
      return `"${refusal.checklistName}" is not as it was when this entry was worked out: its name, type, translated names or stamps have changed since. Nothing of this entry was written; read the checklist again and decide anew.`;
    case "unknown_issue":
      return `No issue with id "${refusal.issueId}" is in this collection. Use \`search_collection\` or \`list_issues\` to find the right id.`;
    case "not_in_collection":
      return `${stamps(refusal.stampIds)} ${refusal.stampIds.length === 1 ? "is" : "are"} not a stamp of this collection.`;
    case "not_on_issue":
      return `"${refusal.checklistName}" belongs to ${refusal.issueName ? `the issue "${refusal.issueName}"` : "one issue"} and holds only that issue's stamps; ${stamps(refusal.stampIds)} ${refusal.stampIds.length === 1 ? "is" : "are"} filed under another. Use a checklist spanning issues for a set across several. Nothing of this entry was written.`;
    case "failed":
      return "It failed inside Stamporama and nothing of this entry was written. Send it again alone; if that fails too, report it.";
  }
}

/** What an entry does to a checklist's stamps, worked out from what it holds now. */
export interface ChecklistStampPlan {
  /** The stamps it takes off, of those it holds. */
  readonly remove: readonly string[];
  /** The stamps it puts on, in the order sent, none it already holds. */
  readonly add: readonly string[];
  /** For a `set`: the whole content to write. Absent for `add` / `remove`. */
  readonly set?: readonly string[];
  /** Stamps the entry asked to take off that it did not hold — reported, not refused. */
  readonly notOnChecklist: readonly string[];
}

/** How a change entry moves a checklist's stamps, given those it holds in order. Repeats are dropped;
 *  a stamp already on it is not added again, and one not on it is not removed. */
export function planChecklistStamps(
  held: readonly string[],
  change: Pick<ChecklistChangeUpdate, "add" | "remove" | "set">
): ChecklistStampPlan {
  const on = new Set(held);
  if (change.set !== undefined) {
    const wanted = [...new Set(change.set)];
    const keep = new Set(wanted);
    const remove = held.filter((id) => !keep.has(id));
    const add = wanted.filter((id) => !on.has(id));
    return { remove, add, ...(remove.length > 0 || add.length > 0 ? { set: wanted } : {}), notOnChecklist: [] };
  }
  const removing = [...new Set(change.remove ?? [])];
  return {
    remove: removing.filter((id) => on.has(id)),
    add: [...new Set(change.add ?? [])].filter((id) => !on.has(id)),
    notOnChecklist: removing.filter((id) => !on.has(id)),
  };
}

/** True when writing `writes` would change the translated names a checklist has now. A null value
 *  takes a language off. */
export function translationsChange(current: Readonly<Record<string, string>>, writes: TranslationValueMap | undefined): boolean {
  if (!writes) return false;
  return Object.entries(writes).some(([language, fields]) => {
    const next = fields.name ?? null;
    return (current[language] ?? null) !== next;
  });
}

/** A checklist a stamp is on, as the warnings read it. `entry` names the call's entry that created it,
 *  for a checklist a preview made and took back again, whose id means nothing afterwards. */
export interface ChecklistMembership {
  /** Absent for a checklist a preview created and took back. */
  readonly checklistId?: string;
  readonly name: string;
  readonly type: ChecklistKind;
  readonly issueId: string | null;
  readonly entry?: number;
}

/** What is worth telling the agent after the call, though nothing was refused for it. */
export type ChecklistUpdateWarning =
  | {
      readonly warning: "on_two_checklists";
      readonly stampId: string;
      readonly type: ChecklistKind;
      /** The issue the checklists belong to; absent for two spanning issues. */
      readonly issueId?: string;
      readonly checklists: readonly ChecklistMembership[];
    }
  | { readonly warning: "on_no_checklist"; readonly stampId: string };

/**
 * The warnings over the stamps a call touched, read off where they are afterwards.
 *
 * **On two checklists of the same type** is read among one issue's own checklists, or among the
 * checklists spanning issues — never an issue's against a spanning one, because a set across issues
 * (a thematic set, all Grosik 1928–1932) repeats its stamps' own issue checklists by design.
 * **On no checklist** is a stamp a call took off something that is now on none at all: it no longer
 * counts towards anything (ADR-0031 — membership is required-ness).
 */
export function checklistUpdateWarnings(
  added: Iterable<string>,
  removed: Iterable<string>,
  membership: ReadonlyMap<string, readonly ChecklistMembership[]>
): ChecklistUpdateWarning[] {
  const warnings: ChecklistUpdateWarning[] = [];
  for (const stampId of new Set(added)) {
    const groups = new Map<string, ChecklistMembership[]>();
    for (const checklist of membership.get(stampId) ?? []) {
      const key = `${checklist.issueId ?? ""}|${checklist.type}`;
      groups.set(key, [...(groups.get(key) ?? []), checklist]);
    }
    for (const checklists of groups.values()) {
      if (checklists.length < 2) continue;
      const { issueId, type } = checklists[0];
      warnings.push({ warning: "on_two_checklists", stampId, type, ...(issueId ? { issueId } : {}), checklists });
    }
  }
  for (const stampId of new Set(removed)) {
    if ((membership.get(stampId) ?? []).length === 0) warnings.push({ warning: "on_no_checklist", stampId });
  }
  return warnings;
}
