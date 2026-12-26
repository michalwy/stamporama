import "server-only";
import { collectionDb } from "./db-handles";
import {
  readGoalsForStamps,
  readGoalsStock,
  type GoalHeldCopy,
  type GoalsStockReading,
  type GoalStockCopy,
} from "./collecting-goal-reads";
import type { GoalStandard } from "./collecting-goal-judging-rules";
import { certifyReading, positionSuggestions, rankedBest } from "./collecting-goal-suggestion-rules";
import { updateItem } from "./holdings/copies";
import { getCollectionBaseCurrency } from "./pricing";
import { REPLACING_DISPOSITION } from "./replacement-rules";
import {
  loadReplacementCopies,
  recordReplacement,
  type ReplacementCopyData,
} from "./replacements";
import { NotFoundError } from "./platform/not-found";

// The goals' work lists over the stock already held (#3127; ADR-0087 §9): what should be swapped,
// what should move into the collection, and what should go for expertising. **Derived on every
// read, never stored** — a row leaves its list when the pair is recorded, the copy is moved, or the
// held copy is marked *keep this one*. The rules are `collecting-goal-suggestion-rules.ts`.

/** A goal as a row is signed with it. */
export interface WorklistGoal {
  id: string;
  name: string;
}

/** A copy in stock that ranks above the one in the collection. */
export interface GoalReplaceSuggestion {
  /** `newItemId:oldItemId` — the pair the row would record. */
  key: string;
  /** Every goal that suggests this same pair. */
  goals: WorklistGoal[];
  by: "certificate" | "tier";
  newCopy: ReplacementCopyData;
  oldCopy: ReplacementCopyData;
}

/** A position held only outside the collection, and the best copy to move into it. */
export interface GoalToCollectionSuggestion {
  /** The copy's id: a copy is suggested once however many positions and goals it would fill. */
  key: string;
  goals: WorklistGoal[];
  copy: ReplacementCopyData;
}

/** A copy in the collection whose value calls for a certificate it lacks. */
export interface GoalToCertifyRow {
  /** `goalId:itemId`. */
  key: string;
  goal: WorklistGoal;
  copy: ReplacementCopyData;
  /** The stamp's value in the copy's condition, in base currency. */
  value: number;
  /** The year of the older edition that value was read on (#3207); null on the latest edition. */
  valueEdition: number | null;
  /** The threshold reached. */
  minValue: number;
  /** The certificate statuses that would meet it. */
  acceptedStatusIds: string[];
}

export interface GoalWorklists {
  /** False while the collection has no goal that speaks: nothing is drawn. */
  hasGoals: boolean;
  baseCurrency: string;
  replace: GoalReplaceSuggestion[];
  toCollection: GoalToCollectionSuggestion[];
  toCertify: GoalToCertifyRow[];
  /** The rows of each list before {@link WORKLIST_LIMIT} cut it. */
  totals: { replace: number; toCollection: number; toCertify: number };
  /** Copies in the collection a ladder could not be checked against: no price in their condition. */
  notChecked: number;
}

/** A work list is worked through from the top; the rest follows as rows leave it. */
export const WORKLIST_LIMIT = 100;

const NO_WORKLISTS: GoalWorklists = {
  hasGoals: false,
  baseCurrency: "",
  replace: [],
  toCollection: [],
  toCertify: [],
  totals: { replace: 0, toCollection: 0, toCertify: 0 },
  notChecked: 0,
};

/** The work lists before a limit cuts them and before a copy is loaded. */
interface CollectedWorklists {
  replace: Map<string, { newId: string; oldId: string; by: "certificate" | "tier"; goals: WorklistGoal[] }>;
  /** A copy suggested as a replacement is not also offered *to collection* for another position. */
  collectionRows: { itemId: string; goals: WorklistGoal[] }[];
  /** `goalId:itemId` with the row — the most valuable first: the order expertising is worth paying
   *  for. */
  certifyRows: [
    string,
    { goal: WorklistGoal; copy: GoalStockCopy; minValue: number; acceptedStatusIds: string[] },
  ][];
  notChecked: number;
}

/** Ask every position of every goal what it suggests — the rules of
 *  `collecting-goal-suggestion-rules.ts` over the copies filed once. */
function collectWorklists(reading: GoalsStockReading): CollectedWorklists {
  // The goals each copy answers a position in — what a swap must not worsen.
  const goalsOfCopy = new Map<string, Set<string>>();
  for (const [goalId, byPosition] of reading.positions) {
    for (const copies of byPosition.values()) {
      for (const copy of copies) {
        const set = goalsOfCopy.get(copy.itemId);
        if (set) set.add(goalId);
        else goalsOfCopy.set(copy.itemId, new Set([goalId]));
      }
    }
  }
  const standardOf = new Map<string, GoalStandard>(reading.goals.map((g) => [g.id, g.standard]));

  const replace: CollectedWorklists["replace"] = new Map();
  const toCollection = new Map<string, { itemId: string; goals: WorklistGoal[] }>();
  const toCertify = new Map<string, { goal: WorklistGoal; copy: GoalStockCopy; minValue: number; acceptedStatusIds: string[] }>();
  const notChecked = new Set<string>();
  const sign = (goals: WorklistGoal[], goal: WorklistGoal) => {
    if (!goals.some((g) => g.id === goal.id)) goals.push(goal);
  };

  for (const goal of reading.goals) {
    const signature = { id: goal.id, name: goal.name };
    for (const copies of reading.positions.get(goal.id)?.values() ?? []) {
      const suggested = positionSuggestions({
        standard: goal.standard,
        copies,
        othersOf: (oldCopy) =>
          [...(goalsOfCopy.get(oldCopy.itemId) ?? [])]
            .filter((id) => id !== goal.id)
            .flatMap((id) => standardOf.get(id) ?? []),
      });
      for (const s of suggested.replace) {
        const key = `${s.newCopy.itemId}:${s.oldCopy.itemId}`;
        const row = replace.get(key);
        if (row) sign(row.goals, signature);
        else replace.set(key, { newId: s.newCopy.itemId, oldId: s.oldCopy.itemId, by: s.by, goals: [signature] });
      }
      if (suggested.toCollection) {
        const row = toCollection.get(suggested.toCollection.itemId);
        if (row) sign(row.goals, signature);
        else toCollection.set(suggested.toCollection.itemId, { itemId: suggested.toCollection.itemId, goals: [signature] });
      }
      if (goal.standard.ladder.length === 0) continue;
      for (const copy of copies) {
        if (copy.place !== "collection") continue;
        const reading = certifyReading(goal.standard, copy);
        if (reading.kind === "not_checked") notChecked.add(copy.itemId);
        if (reading.kind !== "to_certify" || copy.value === null) continue;
        toCertify.set(`${goal.id}:${copy.itemId}`, {
          goal: signature,
          copy,
          minValue: reading.step.minValue,
          acceptedStatusIds: reading.acceptedStatusIds,
        });
      }
    }
  }

  const replacing = new Set([...replace.values()].map((r) => r.newId));
  return {
    replace,
    collectionRows: [...toCollection.values()].filter((r) => !replacing.has(r.itemId)),
    certifyRows: [...toCertify.entries()].sort(
      (a, b) => (b[1].copy.value ?? 0) - (a[1].copy.value ?? 0) || a[1].copy.itemNo - b[1].copy.itemNo
    ),
    notChecked: notChecked.size,
  };
}

/**
 * **The stock work lists of a collection**, one read for all goals: the copies in hand are filed
 * once (`readGoalsStock`), each position is asked what it suggests, and only the copies that end up
 * on a row are loaded with their pictures.
 */
export async function getGoalWorklists(ownerId: string, collectionId: string): Promise<GoalWorklists> {
  const reading = await readGoalsStock(ownerId, collectionId);
  if (reading.goals.length === 0) return NO_WORKLISTS;

  const { replace, collectionRows, certifyRows, notChecked } = collectWorklists(reading);
  const replaceRows = [...replace.entries()].slice(0, WORKLIST_LIMIT);
  const shownCollection = collectionRows.slice(0, WORKLIST_LIMIT);
  const shownCertify = certifyRows.slice(0, WORKLIST_LIMIT);
  const [copies, baseCurrency] = await Promise.all([
    loadReplacementCopies(collectionId, [
      ...replaceRows.flatMap(([, r]) => [r.newId, r.oldId]),
      ...shownCollection.map((r) => r.itemId),
      ...shownCertify.map(([, r]) => r.copy.itemId),
    ]),
    getCollectionBaseCurrency(collectionId),
  ]);

  return {
    hasGoals: true,
    baseCurrency,
    replace: replaceRows.flatMap(([key, r]) => {
      const newCopy = copies.get(r.newId);
      const oldCopy = copies.get(r.oldId);
      return newCopy && oldCopy ? [{ key, goals: r.goals, by: r.by, newCopy, oldCopy }] : [];
    }),
    toCollection: shownCollection.flatMap((r) => {
      const copy = copies.get(r.itemId);
      return copy ? [{ key: r.itemId, goals: r.goals, copy }] : [];
    }),
    toCertify: shownCertify.flatMap(([key, r]) => {
      const copy = copies.get(r.copy.itemId);
      return copy
        ? [
            {
              key,
              goal: r.goal,
              copy,
              value: r.copy.value as number,
              valueEdition: r.copy.valueEdition,
              minValue: r.minValue,
              acceptedStatusIds: r.acceptedStatusIds,
            },
          ]
        : [];
    }),
    totals: { replace: replace.size, toCollection: collectionRows.length, toCertify: certifyRows.length },
    notChecked,
  };
}

/** One *To certify* row before its copy is loaded (#3132). */
export interface GoalToCertifyEntry {
  goal: WorklistGoal;
  itemId: string;
  /** The stamp's value in the copy's condition, in base currency. */
  value: number;
  /** The year of the older edition that value was read on (#3207); null on the latest edition. */
  valueEdition: number | null;
  /** The threshold reached. */
  minValue: number;
  /** The certificate statuses that would meet it. */
  acceptedStatusIds: string[];
}

export interface GoalToCertifyList {
  /** Empty while the collection has no goal that speaks. */
  baseCurrency: string;
  entries: GoalToCertifyEntry[];
  /** Copies in the collection a ladder could not be checked against: no price in their condition. */
  notChecked: number;
}

/**
 * **The whole *To certify* list** (#3132): the rows {@link getGoalWorklists} derives, in its order,
 * without the screen's limit and without the copies' pictures — for a reader that pages the list
 * and loads the copies of its own page.
 */
export async function getGoalToCertifyList(ownerId: string, collectionId: string): Promise<GoalToCertifyList> {
  const reading = await readGoalsStock(ownerId, collectionId);
  if (reading.goals.length === 0) return { baseCurrency: "", entries: [], notChecked: 0 };
  const { certifyRows, notChecked } = collectWorklists(reading);
  return {
    baseCurrency: await getCollectionBaseCurrency(collectionId),
    entries: certifyRows.map(([, r]) => ({
      goal: r.goal,
      itemId: r.copy.itemId,
      value: r.copy.value as number,
      valueEdition: r.copy.valueEdition,
      minValue: r.minValue,
      acceptedStatusIds: r.acceptedStatusIds,
    })),
    notChecked,
  };
}

async function assertCopyInCollection(collectionId: string, itemId: string): Promise<void> {
  const row = await collectionDb(collectionId).item.findFirst({ where: { id: itemId, collectionId }, select: { id: true } });
  if (!row) throw new NotFoundError("Copy not found.");
}

/**
 * **Take a suggested replacement**: record the pair exactly as the *Replaces* button does at intake
 * (ADR-0070, `recordReplacement` — its refusals are this call's), and give the copy from stock the
 * disposition a replacing copy takes there: *In collection* alone (`REPLACING_DISPOSITION`).
 * Nothing moves — the old copy stays where it lies until the pair is done on Replacements.
 *
 * The pair is recorded first, so a refusal leaves both copies as they were.
 */
export async function acceptGoalReplacement(
  ownerId: string,
  collectionId: string,
  input: { newItemId: string; oldItemId: string }
): Promise<{ id: string }> {
  const pair = await recordReplacement(ownerId, collectionId, input);
  await updateItem(ownerId, collectionId, input.newItemId, { ...REPLACING_DISPOSITION });
  return pair;
}

/**
 * **Move a copy from stock into the collection**: *In collection* alone — the copy's form would
 * write the same three flags. Its place in storage is not touched.
 */
export async function moveCopyToCollection(
  ownerId: string,
  collectionId: string,
  itemId: string
): Promise<void> {
  await assertCopyInCollection(collectionId, itemId);
  await updateItem(ownerId, collectionId, itemId, { ...REPLACING_DISPOSITION });
}

/** The copies of one stack of duplicates a goal ranks best. */
export interface StackGoalBest {
  goal: WorklistGoal;
  itemIds: string[];
}

/**
 * **Which copies the goals rank best in each stack of the duplicate review** (#3127) — a hint, read
 * for the stacks of a page at once. A stack is the copies of one stamp; each goal with a position
 * for that stamp is asked at the finest one, and answers only where it tells the copies apart
 * (`rankedBest`). Stacks no goal speaks about are absent. It changes nothing: *Keep this*, *Keep
 * all* and *Split by…* are as they were.
 */
export async function getStackGoalBests(
  ownerId: string,
  collectionId: string,
  stacks: readonly { key: string; itemIds: readonly string[] }[]
): Promise<Record<string, StackGoalBest[]>> {
  const itemIds = [...new Set(stacks.flatMap((s) => s.itemIds))];
  if (itemIds.length === 0) return {};
  const rows = await collectionDb(collectionId).item.findMany({
    where: { id: { in: itemIds }, collectionId },
    select: { id: true, stampId: true },
  });
  const stampOf = new Map(rows.map((row) => [row.id, row.stampId]));
  const reading = await readGoalsForStamps(ownerId, collectionId, [...new Set(stampOf.values())]);
  if (reading.goals.length === 0) return {};

  const out: Record<string, StackGoalBest[]> = {};
  for (const stack of stacks) {
    const inStack = new Set(stack.itemIds);
    const stampIds = new Set(stack.itemIds.flatMap((id) => stampOf.get(id) ?? []));
    const bests: StackGoalBest[] = [];
    for (const goal of reading.goals) {
      // The copies of the stack as this goal holds them, at the finest position of their stamp —
      // in each format row apart (#3173): copies of two rows are never compared.
      const byRow = new Map<string | null, Map<string, GoalHeldCopy>>();
      for (const stampId of stampIds) {
        const positionId = reading.byStamp.get(stampId)?.find((c) => c.goalId === goal.id)?.positionIds[0];
        if (!positionId) continue;
        for (const rowReading of reading.positions.get(goal.id)?.get(positionId) ?? []) {
          let copies = byRow.get(rowReading.rowId);
          if (!copies) {
            copies = new Map();
            byRow.set(rowReading.rowId, copies);
          }
          for (const copy of rowReading.copies) {
            if (inStack.has(copy.itemId)) copies.set(copy.itemId, copy);
          }
        }
      }
      const best = [...byRow.values()].flatMap((copies) => rankedBest(goal.standard, [...copies.values()]));
      if (best.length > 0) {
        bests.push({ goal: { id: goal.id, name: goal.name }, itemIds: best.map((c) => c.itemId) });
      }
    }
    if (bests.length > 0) out[stack.key] = bests;
  }
  return out;
}
