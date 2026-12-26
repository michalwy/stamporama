import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { normalizeLanguage } from "./languages";
import { stampAttributeTranslationStore } from "./stamp-attributes";
import {
  TRANSLATABLE_ENTITY_FIELDS,
  type TranslatableEntity,
  type TranslationValueMap,
  syncEntityTranslations,
} from "./translations";
import { NotFoundError } from "./platform/not-found";

// Writing **one** translated field of **one** entity, outside that entity's own form (#299/#300).
//
// The eleven translatable entities (#293–#296, #338, #344, #738) are each edited through their own
// dialog, which stages every language and submits them along the entity's save. Filling a gap from an offer dialog is the
// opposite shape: one field, one language, saved on its own the moment it is typed, because a
// translation is entity data and must survive cancelling the offer dialog it was typed in.
//
// One module rather than a setter per domain module: the paths differ only in which table they
// resolve the owning collection through and which row they upsert, and the caller dispatches over
// `TranslatableEntity` anyway. The shared blank / delete / untouched rules still come from
// `syncEntityTranslations`, so a gap filled here and one filled in the entity's dialog store the
// same thing.

/** Locating one entity: the collection that owns it (for the owner check) and the translation rows
 * it already has for the language being written — needed because the multi-field entities upsert
 * their columns together, so writing a name must carry the stored abbreviation along. */
interface EntityAccess {
  collectionId: string;
  /** The stored values of this language's row, by field key. Empty when there is no row. */
  current: Record<string, string | null>;
}

async function loadEntity(
  tx: DbTransaction,
  entityType: TranslatableEntity,
  entityId: string,
  language: string
): Promise<EntityAccess | null> {
  switch (entityType) {
    case "stamp": {
      const row = await tx.stamp.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "issue": {
      const row = await tx.issue.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "checklist": {
      const row = await tx.checklist.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "condition": {
      const row = await tx.stampCondition.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true, abbreviation: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "certificateStatus": {
      const row = await tx.certificateStatus.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true, abbreviation: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "area": {
      const row = await tx.collectionArea.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { titleName: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "subtype": {
      const row = await tx.stampSubtype.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    case "format": {
      const row = await tx.stampFormat.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true, abbreviation: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    // The four stamp-attribute dictionaries (#72/#738), through their own module's delegates rather
    // than four more copies of the block above. `current` stays empty because these rows carry one
    // translatable column: there are no siblings for the write to preserve, and reading the row back
    // would be a query whose result is thrown away.
    case "color":
    case "watermark":
    case "paper":
    case "printing": {
      const row = await stampAttributeTranslationStore(entityType).find(tx, entityId);
      return row && { collectionId: row.collectionId, current: {} };
    }
    // Two columns, so the stored abbreviation is carried along when the name is written (#2442).
    case "issueFormat": {
      const row = await tx.stampIssueFormat.findUnique({
        where: { id: entityId },
        select: {
          collectionId: true,
          translations: { where: { language }, select: { name: true, abbreviation: true } },
        },
      });
      return row && { collectionId: row.collectionId, current: { ...row.translations[0] } };
    }
    // One translatable column, so — like the attributes above — nothing to carry along.
    case "fault": {
      const row = await tx.fault.findUnique({
        where: { id: entityId },
        select: { collectionId: true },
      });
      return row && { collectionId: row.collectionId, current: {} };
    }
  }
}

/** The entity's own upsert / delete pair, as {@link syncEntityTranslations} consumes them. Each
 * mirrors the one in the entity's domain module — same columns, same all-blank-deletes rule. */
function handlers(tx: DbTransaction, entityType: TranslatableEntity, entityId: string) {
  switch (entityType) {
    case "stamp":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const name = fields.name ?? null;
          await tx.stampTranslation.upsert({
            where: { stampId_language: { stampId: entityId, language } },
            create: { stampId: entityId, language, name },
            update: { name },
          });
        },
        remove: async (language: string) => {
          await tx.stampTranslation.deleteMany({ where: { stampId: entityId, language } });
        },
      };
    case "issue":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const name = fields.name ?? null;
          await tx.issueTranslation.upsert({
            where: { issueId_language: { issueId: entityId, language } },
            create: { issueId: entityId, language, name },
            update: { name },
          });
        },
        remove: async (language: string) => {
          await tx.issueTranslation.deleteMany({ where: { issueId: entityId, language } });
        },
      };
    case "checklist":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const name = fields.name ?? null;
          await tx.checklistTranslation.upsert({
            where: { checklistId_language: { checklistId: entityId, language } },
            create: { checklistId: entityId, language, name },
            update: { name },
          });
        },
        remove: async (language: string) => {
          await tx.checklistTranslation.deleteMany({
            where: { checklistId: entityId, language },
          });
        },
      };
    case "condition":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
          await tx.stampConditionTranslation.upsert({
            where: { stampConditionId_language: { stampConditionId: entityId, language } },
            create: { stampConditionId: entityId, language, ...data },
            update: data,
          });
        },
        remove: async (language: string) => {
          await tx.stampConditionTranslation.deleteMany({
            where: { stampConditionId: entityId, language },
          });
        },
      };
    case "certificateStatus":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
          await tx.certificateStatusTranslation.upsert({
            where: { certificateStatusId_language: { certificateStatusId: entityId, language } },
            create: { certificateStatusId: entityId, language, ...data },
            update: data,
          });
        },
        remove: async (language: string) => {
          await tx.certificateStatusTranslation.deleteMany({
            where: { certificateStatusId: entityId, language },
          });
        },
      };
    case "area":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const titleName = fields.titleName ?? null;
          await tx.collectionAreaTranslation.upsert({
            where: { collectionAreaId_language: { collectionAreaId: entityId, language } },
            create: { collectionAreaId: entityId, language, titleName },
            update: { titleName },
          });
        },
        remove: async (language: string) => {
          await tx.collectionAreaTranslation.deleteMany({
            where: { collectionAreaId: entityId, language },
          });
        },
      };
    case "subtype":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const name = fields.name ?? null;
          await tx.stampSubtypeTranslation.upsert({
            where: { stampSubtypeId_language: { stampSubtypeId: entityId, language } },
            create: { stampSubtypeId: entityId, language, name },
            update: { name },
          });
        },
        remove: async (language: string) => {
          await tx.stampSubtypeTranslation.deleteMany({
            where: { stampSubtypeId: entityId, language },
          });
        },
      };
    case "format":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
          await tx.stampFormatTranslation.upsert({
            where: { stampFormatId_language: { stampFormatId: entityId, language } },
            create: { stampFormatId: entityId, language, ...data },
            update: data,
          });
        },
        remove: async (language: string) => {
          await tx.stampFormatTranslation.deleteMany({
            where: { stampFormatId: entityId, language },
          });
        },
      };
    case "color":
    case "watermark":
    case "paper":
    case "printing": {
      const store = stampAttributeTranslationStore(entityType);
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          await store.upsertTranslation(tx, entityId, language, fields.name ?? null);
        },
        remove: async (language: string) => {
          await store.removeTranslation(tx, entityId, language);
        },
      };
    }
    case "issueFormat":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
          await tx.stampIssueFormatTranslation.upsert({
            where: { stampIssueFormatId_language: { stampIssueFormatId: entityId, language } },
            create: { stampIssueFormatId: entityId, language, ...data },
            update: data,
          });
        },
        remove: async (language: string) => {
          await tx.stampIssueFormatTranslation.deleteMany({
            where: { stampIssueFormatId: entityId, language },
          });
        },
      };
    case "fault":
      return {
        upsert: async (language: string, fields: Record<string, string | null>) => {
          const name = fields.name ?? null;
          await tx.faultTranslation.upsert({
            where: { faultId_language: { faultId: entityId, language } },
            create: { faultId: entityId, language, name },
            update: { name },
          });
        },
        remove: async (language: string) => {
          await tx.faultTranslation.deleteMany({ where: { faultId: entityId, language } });
        },
      };
  }
}

export interface EntityTranslationWrite {
  entityType: TranslatableEntity;
  entityId: string;
  /** One of the entity's own translatable columns — see `TRANSLATABLE_ENTITY_FIELDS`. */
  entityField: string;
  /** ISO 639-1 code. The collection's default language is rejected: text in it lives in the
   * entity's own column, which this path deliberately never touches. */
  language: string;
  /** Blank clears the field — and drops the row when it leaves the language with nothing. */
  value: string;
}

/**
 * Write one translated field of one entity, owner-scoped (#299).
 *
 * `collectionId` is the collection the caller believes the entity belongs to — the entity's real
 * one is looked up and compared, so a guessed id cannot reach another collection's rows even when
 * the owner check on the caller's collection passes. Fields the entity does not have, and the
 * collection's own default language, are rejected rather than silently written.
 *
 * The entity's other fields and its other languages are left exactly as they were: a multi-field
 * entity's siblings are read back and rewritten unchanged, so filling a condition's Polish name
 * never clears its Polish abbreviation.
 */
export async function saveEntityTranslation(
  ownerId: string,
  collectionId: string,
  write: EntityTranslationWrite
): Promise<void> {
  const language = normalizeLanguage(write.language);
  if (!language) throw new Error("A language is required.");
  const fields = TRANSLATABLE_ENTITY_FIELDS[write.entityType];
  if (!fields?.includes(write.entityField)) {
    throw new Error("Unknown translatable field.");
  }
  const collection = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, defaultLanguage: true },
  });
  if (!collection || collection.ownerId !== ownerId) {
    throw new NotFoundError("Collection not found or access denied.");
  }
  if (language === normalizeLanguage(collection.defaultLanguage)) {
    throw new Error("That is the collection's default language — edit the entity's own text.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    const entity = await loadEntity(tx, write.entityType, write.entityId, language);
    if (!entity || entity.collectionId !== collectionId) {
      throw new NotFoundError("Entity not found or access denied.");
    }
    // Every field of the language, so the all-blank-deletes rule sees the whole row: the target
    // field as typed, its siblings as stored.
    const values: TranslationValueMap = {
      [language]: Object.fromEntries(
        fields.map((f) => [f, f === write.entityField ? write.value : (entity.current[f] ?? null)])
      ),
    };
    await syncEntityTranslations(values, handlers(tx, write.entityType, write.entityId));
  });
}
