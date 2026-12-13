// A collecting goal's positions (#3124; ADR-0087 §5) — the pure rules: what a goal consists of, and
// which position or positions a copy answers for. No Prisma, no I/O.
//
// **A position is a stamp named on a checklist the goal counts**, and a copy fills it exactly as
// Completeness counts a copy (#661): through `satisfiedMember`, the nearest stamp of its variant
// chain a checklist names. There is no variant depth of the goal's own — *every variant separately*
// is a specialised checklist naming every variant.
//
// So nothing here decides what a variant is or which copies count; the chain comes from
// `checklist-variant-rollup.ts` and the memberships from the checklists, read as a series
// (`COUNTING_CHECKLIST_MEMBER`). What this adds is the goal: which checklists count for which stamp.

import { satisfiedMember, type VariantChain } from "./checklist-completeness-rules";
import type { ChecklistKind } from "./checklist-kind";

/** A checklist as a goal reads it: its kind and the stamps it names as members of the series. */
export interface CountedChecklist {
  id: string;
  kind: ChecklistKind;
  members: ReadonlySet<string>;
}

/**
 * The kinds of checklists that apply to a stamp in the goal — empty for a stamp outside its scope.
 * `checklistKindsFor` (`collecting-goal-scope-rules.ts`) over the stamp's areas and year.
 */
export type ChecklistKindsOf = (stampId: string) => readonly ChecklistKind[];

/** Whether `checklist` counts for `stampId` in the goal: the stamp is in scope, and the checklist's
 *  kind is one of those that apply to it there. */
function counts(checklist: CountedChecklist, stampId: string, kindsOf: ChecklistKindsOf): boolean {
  return kindsOf(stampId).includes(checklist.kind);
}

/**
 * The goal's positions: every stamp in scope that a checklist of a kind applying to it names — each
 * **once**, however many counted checklists name it — with the checklists that make it one.
 *
 * A stamp in scope that no counted checklist names is not here: it has no position, so it is not
 * *missing* (ADR-0031 §3 — membership is required-ness).
 */
export function goalPositions(
  checklists: readonly CountedChecklist[],
  kindsOf: ChecklistKindsOf
): Map<string, string[]> {
  const positions = new Map<string, string[]>();
  for (const checklist of checklists) {
    for (const stampId of checklist.members) {
      if (!counts(checklist, stampId, kindsOf)) continue;
      const named = positions.get(stampId);
      if (named) named.push(checklist.id);
      else positions.set(stampId, [checklist.id]);
    }
  }
  return positions;
}

/**
 * The positions a copy answers for, **finest first** — nearest to the copy's own stamp along its
 * variant chain.
 *
 * Each counted checklist is asked on its own, as Completeness asks it: the copy fills the nearest
 * member of *that* checklist (`satisfiedMember`), and it is a position when that checklist counts
 * for that stamp. So a `226y` copy answers a specialised checklist naming `226y` as itself and a
 * standard one naming `226` as `226` — two positions, `226y` the finest — while an unsettled copy of
 * the umbrella `226` answers only `226`. A copy whose stamp no counted checklist names, itself or
 * through a stamp it is a variant of, answers none.
 */
export function positionsAnswered(
  chain: VariantChain,
  checklists: readonly CountedChecklist[],
  kindsOf: ChecklistKindsOf
): string[] {
  const answered = new Set<string>();
  for (const checklist of checklists) {
    const member = satisfiedMember(chain, checklist.members);
    if (member !== null && counts(checklist, member, kindsOf)) answered.add(member);
  }
  return chain.filter((stampId) => answered.has(stampId));
}

/** The finest position a copy answers for — the one a hint about it is worked out at — or null. */
export function finestPosition(
  chain: VariantChain,
  checklists: readonly CountedChecklist[],
  kindsOf: ChecklistKindsOf
): string | null {
  return positionsAnswered(chain, checklists, kindsOf)[0] ?? null;
}
