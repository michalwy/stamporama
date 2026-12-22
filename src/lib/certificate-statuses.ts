import "server-only";
import { collectionDb } from "./db-handles";
import { isTagColor, type TagColor } from "./tag-colors";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";

/** The certificate status's translatable fields (#294), in dialog render order. */
export const CERTIFICATE_STATUS_TRANSLATION_FIELDS = ["name", "abbreviation"] as const;

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertStatusInCollection(collectionId: string, statusId: string): Promise<void> {
  const status = await collectionDb(collectionId).certificateStatus.findFirst({
    where: { id: statusId, collectionId },
    select: { id: true },
  });
  if (!status) throw new Error("Certificate status not found.");
}

export interface CertificateStatusData {
  id: string;
  /** Default-language name (#294); {@link nameByLanguage} overrides it per language. */
  name: string;
  /** Default-language abbreviation; {@link abbreviationByLanguage} overrides it per language. */
  abbreviation: string;
  /** Per-language overrides of {@link name} (#294), keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear. */
  nameByLanguage: Record<string, string>;
  /** Per-language overrides of {@link abbreviation} (#294); falls back independently of the name. */
  abbreviationByLanguage: Record<string, string>;
  sortOrder: number;
  /** The chip colour (#728), or null for the neutral chip — read exactly as a condition's is. */
  color: TagColor | null;
  /** Whole percent of the plain price a copy with this certificate is worth (#1242), or null when
   * none is set — the catalogue value grids' fill action then leaves this status's cells empty. */
  pricePercent: number | null;
}

// Certificate status is optional: a stamp with no status selected is treated as
// "none", so collections start with an empty list rather than a seeded "None"
// row. See #94. Users add their own statuses (e.g. Certificate, Guarantee).

export async function getCertificateStatuses(
  ownerId: string,
  collectionId: string
): Promise<CertificateStatusData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).certificateStatus.findMany({
    where: { collectionId },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      abbreviation: true,
      color: true,
      pricePercent: true,
      sortOrder: true,
      translations: { select: { language: true, name: true, abbreviation: true } },
    },
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    abbreviation: s.abbreviation,
    nameByLanguage: translationsByLanguage(s.translations, (t) => t.name),
    abbreviationByLanguage: translationsByLanguage(s.translations, (t) => t.abbreviation),
    sortOrder: s.sortOrder,
    color: isTagColor(s.color) ? s.color : null,
    pricePercent: s.pricePercent,
  }));
}

/** Per-language `name` / `abbreviation` rows for a certificate status (#294); see
 * {@link syncEntityTranslations} for the shared blank / delete / untouched rules. */
async function syncCertificateStatusTranslations(
  collectionId: string,
  certificateStatusId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const data = { name: fields.name ?? null, abbreviation: fields.abbreviation ?? null };
      await collectionDb(collectionId).certificateStatusTranslation.upsert({
        where: { certificateStatusId_language: { certificateStatusId, language } },
        create: { certificateStatusId, language, ...data },
        update: data,
      });
    },
    remove: async (language) => {
      await collectionDb(collectionId).certificateStatusTranslation.deleteMany({
        where: { certificateStatusId, language },
      });
    },
  });
}

export async function createCertificateStatus(
  ownerId: string,
  collectionId: string,
  data: {
    name: string;
    abbreviation: string;
    color?: TagColor | null;
    pricePercent?: number | null;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const last = await collectionDb(collectionId).certificateStatus.findFirst({
    where: { collectionId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const sortOrder = last ? last.sortOrder + 1 : 0;
  const created = await collectionDb(collectionId).certificateStatus.create({
    data: {
      collectionId,
      name: data.name,
      abbreviation: data.abbreviation,
      color: data.color ?? null,
      pricePercent: data.pricePercent ?? null,
      sortOrder,
    },
    select: { id: true },
  });
  await syncCertificateStatusTranslations(collectionId, created.id, data.translations);
}

export async function updateCertificateStatus(
  ownerId: string,
  collectionId: string,
  statusId: string,
  data: {
    name: string;
    abbreviation: string;
    color?: TagColor | null;
    pricePercent?: number | null;
    translations?: TranslationValueMap;
  }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertStatusInCollection(collectionId, statusId);
  await collectionDb(collectionId).certificateStatus.update({
    where: { id: statusId },
    data: {
      name: data.name,
      abbreviation: data.abbreviation,
      color: data.color ?? null,
      pricePercent: data.pricePercent ?? null,
    },
  });
  await syncCertificateStatusTranslations(collectionId, statusId, data.translations);
}

/**
 * Whether a certificate status is referenced by any catalog price and therefore
 * cannot be deleted. The database also enforces this via an onDelete: Restrict
 * FK; this check surfaces a friendly error before we hit that constraint.
 */
export async function isCertificateStatusInUse(collectionId: string, statusId: string): Promise<boolean> {
  // An umbrella's unsettled prices (#2873) are catalogue prices too.
  const [count, unsettled] = await Promise.all([
    collectionDb(collectionId).stampCatalogPrice.count({ where: { certificateStatusId: statusId } }),
    collectionDb(collectionId).stampUnsettledPrice.count({ where: { certificateStatusId: statusId } }),
  ]);
  return count + unsettled > 0;
}

export async function deleteCertificateStatus(
  ownerId: string,
  collectionId: string,
  statusId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertStatusInCollection(collectionId, statusId);
  if (await isCertificateStatusInUse(collectionId, statusId)) {
    throw new CertificateStatusInUseError();
  }
  await collectionDb(collectionId).certificateStatus.delete({ where: { id: statusId } });
}

export class CertificateStatusInUseError extends Error {
  constructor() {
    super("Certificate status is in use by catalog prices.");
    this.name = "CertificateStatusInUseError";
  }
}

/**
 * Persists a new display order. `orderedIds` must contain exactly the
 * collection's certificate-status ids. Rewrites `sortOrder` to match array
 * position.
 */
export async function reorderCertificateStatuses(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).certificateStatus.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((s) => s.id));
  if (
    orderedIds.length !== existingIds.size ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's certificate statuses.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.certificateStatus.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
