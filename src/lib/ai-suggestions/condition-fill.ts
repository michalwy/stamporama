import "server-only";
import { collectionDb } from "../db-handles";
import { COPY_CONDITION_WHERE } from "../condition-price-only";
import type { ConditionExpectations } from "../condition-traits";
import {
  FILL_FROM_NAMES_SCHEMA,
  FILL_FROM_NAMES_SYSTEM_PROMPT,
  fillAnswerOf,
  fillRequestText,
  type FillCondition,
} from "./condition-read-rules";
import { callStructured } from "./structured-call";

// **✦ Fill from names** (#3425; ADR-0089 §17): one schema-forced Haiku call that reads the
// collection's condition names, abbreviations and symbols, and proposes what each says about the
// traits the condition check can see. Nothing is written: Settings → Conditions shows the proposal
// in its table, and the collector saves it — or changes it first, or leaves it.

export interface ConditionTraitsProposal {
  conditionId: string;
  expectations: ConditionExpectations;
}

export type ConditionTraitsProposalResult =
  | { ok: true; proposals: ConditionTraitsProposal[]; costMicroUsd: number }
  | { ok: false; message: string };

export async function proposeConditionTraits(ownerId: string, collectionId: string): Promise<ConditionTraitsProposalResult> {
  const owned = await collectionDb(collectionId).collection.findFirst({ where: { id: collectionId, ownerId }, select: { id: true } });
  if (!owned) throw new Error("Collection not found or access denied.");
  // A price column only (#2374) is never a copy's or a tile's condition, so it is never checked.
  const rows = await collectionDb(collectionId).stampCondition.findMany({
    where: { collectionId, ...COPY_CONDITION_WHERE },
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, abbreviation: true, symbol: true, translations: { select: { name: true } } },
  });
  if (rows.length === 0) return { ok: false, message: "There are no conditions to fill." };
  const conditions: FillCondition[] = rows.map((r, i) => ({
    index: i + 1,
    name: r.name,
    abbreviation: r.abbreviation,
    symbol: r.symbol,
    otherNames: [...new Set(r.translations.map((t) => t.name?.trim()).filter((n): n is string => Boolean(n) && n !== r.name))],
  }));
  const answer = await callStructured<unknown>({
    collectionId,
    purpose: "condition",
    system: FILL_FROM_NAMES_SYSTEM_PROMPT,
    content: [{ type: "text", text: fillRequestText(conditions) }],
    schema: FILL_FROM_NAMES_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 4_000,
  });
  if (!answer.ok) return { ok: false, message: answer.message };
  const byIndex = fillAnswerOf(answer.value, conditions.length);
  if (byIndex.size === 0) return { ok: false, message: "The model's answer could not be read." };
  const proposals = rows.flatMap((r, i) => {
    const expectations = byIndex.get(i + 1);
    return expectations ? [{ conditionId: r.id, expectations }] : [];
  });
  return { ok: true, proposals, costMicroUsd: answer.costMicroUsd };
}
