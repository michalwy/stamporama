import "server-only";
import { collectionDb } from "./db-handles";
import { normalizeLanguage } from "./languages";
import {
  BUYER_INVITATION_MAX_LENGTH,
  isBuyerInvitationLanguage,
  type BuyerInvitationTemplates,
} from "./buyer-invitation-rules";

// The collector's own wording of the copy-choice invitation (#2926), one per buyer language, kept per
// collection. The rules — which text a language reads, the placeholders — are
// `buyer-invitation-rules.ts`; this file only stores and reads.

async function assertOwner(ownerId: string, collectionId: string): Promise<void> {
  const found = await collectionDb(collectionId).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { id: true },
  });
  if (!found) throw new Error("Collection not found or access denied.");
}

/** The collection's own invitation texts by language; a language with none is not in the map. */
export async function readBuyerInvitationTemplates(
  ownerId: string,
  collectionId: string
): Promise<BuyerInvitationTemplates> {
  const rows = await collectionDb(collectionId).buyerInvitationTemplate.findMany({
    where: { collectionId, collection: { ownerId } },
    select: { language: true, text: true },
  });
  return Object.fromEntries(rows.map((r) => [r.language, r.text]));
}

/**
 * Save the collector's invitation for one language. An empty text removes it, so the language reads
 * the built-in text again — there is no stored empty template.
 */
export async function setBuyerInvitationTemplate(
  ownerId: string,
  collectionId: string,
  language: string,
  text: string
): Promise<void> {
  await assertOwner(ownerId, collectionId);
  const code = normalizeLanguage(language);
  if (!code || !isBuyerInvitationLanguage(code)) {
    throw new Error("The copy-choice page has no words in this language.");
  }
  const trimmed = text.trim();
  if (trimmed.length > BUYER_INVITATION_MAX_LENGTH) {
    throw new Error(`The message is too long: at most ${BUYER_INVITATION_MAX_LENGTH} characters.`);
  }
  if (trimmed === "") {
    await collectionDb(collectionId).buyerInvitationTemplate.deleteMany({ where: { collectionId, language: code } });
    return;
  }
  await collectionDb(collectionId).buyerInvitationTemplate.upsert({
    where: { collectionId_language: { collectionId, language: code } },
    create: { collectionId, language: code, text: trimmed },
    update: { text: trimmed },
  });
}
