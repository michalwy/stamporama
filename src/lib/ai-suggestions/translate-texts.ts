import "server-only";
import { collectionDb } from "../db-handles";
import { getCollectionTranslationContext } from "../contacts";
import { callStructured } from "./structured-call";
import {
  TRANSLATE_SCHEMA,
  TRANSLATE_SYSTEM_PROMPT,
  checkTranslations,
  cleanTranslateItems,
  translateRequestText,
  type SuggestedTranslation,
  type TranslateItem,
} from "./translate-rules";

// Suggesting translations of the collection's own texts (#3268; ADR-0089 §9). The answer goes back
// to the field it was asked for, unsaved: the collector's own save — Enter, leaving the field, the
// dialog's Done and the form's Save — is what writes it, on the path a typed translation takes.

export type SuggestTranslationsResult =
  | { ok: true; translations: SuggestedTranslation[] }
  | { ok: false; message: string };

export async function suggestTranslations(
  ownerId: string,
  collectionId: string,
  items: readonly TranslateItem[]
): Promise<SuggestTranslationsResult> {
  const collection = await collectionDb(collectionId).collection.findFirst({ where: { id: collectionId, ownerId }, select: { id: true } });
  if (!collection) throw new Error("Collection not found");
  const context = await getCollectionTranslationContext(ownerId, collectionId);
  const clean = cleanTranslateItems(items, context.titleLanguages, context.defaultLanguage);
  if (clean.length === 0) return { ok: true, translations: [] };
  const result = await callStructured<unknown>({
    collectionId,
    purpose: "translate",
    system: TRANSLATE_SYSTEM_PROMPT,
    content: [{ type: "text", text: translateRequestText(clean, context.defaultLanguage) }],
    schema: TRANSLATE_SCHEMA,
  });
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, translations: checkTranslations(result.value, clean) };
}
