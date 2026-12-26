import "server-only";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { STAMP_ATTRIBUTE_KINDS, type StampAttributeInput } from "../stamp-attribute-kinds";
import { NotFoundError } from "../platform/not-found";

// The rows a catalogue write points at — a catalogue's vendor, a condition, a colour — checked to be
// in the collection the write is for. A foreign key only says that the row exists; which collection
// it is in is said here, before anything is written, so that a refused write leaves nothing behind.

/** Ids by what they name. Blanks are "none given" and are passed over. */
export interface CollectionReferences {
  catalogVendor?: readonly (string | null | undefined)[];
  catalogName?: readonly (string | null | undefined)[];
  catalogEdition?: readonly (string | null | undefined)[];
  condition?: readonly (string | null | undefined)[];
  certificateStatus?: readonly (string | null | undefined)[];
  format?: readonly (string | null | undefined)[];
  area?: readonly (string | null | undefined)[];
  issue?: readonly (string | null | undefined)[];
  color?: readonly (string | null | undefined)[];
  watermark?: readonly (string | null | undefined)[];
  paper?: readonly (string | null | undefined)[];
  printing?: readonly (string | null | undefined)[];
}

type Reference = keyof CollectionReferences;

/** What each is called when it is missing, and how many of some ids this collection has. */
const REFERENCES: Readonly<
  Record<Reference, { label: string; count: (tx: DbTransaction, collectionId: string, ids: string[]) => Promise<number> }>
> = {
  catalogVendor: {
    label: "Catalog vendor",
    count: (tx, collectionId, ids) => tx.catalogVendor.count({ where: { id: { in: ids }, collectionId } }),
  },
  catalogName: {
    label: "Catalog name",
    count: (tx, collectionId, ids) => tx.catalogName.count({ where: { id: { in: ids }, vendor: { collectionId } } }),
  },
  catalogEdition: {
    label: "Catalog edition",
    count: (tx, collectionId, ids) =>
      tx.catalogEdition.count({ where: { id: { in: ids }, catalogName: { vendor: { collectionId } } } }),
  },
  condition: {
    label: "Condition",
    count: (tx, collectionId, ids) => tx.stampCondition.count({ where: { id: { in: ids }, collectionId } }),
  },
  certificateStatus: {
    label: "Certificate status",
    count: (tx, collectionId, ids) => tx.certificateStatus.count({ where: { id: { in: ids }, collectionId } }),
  },
  format: {
    label: "Format",
    count: (tx, collectionId, ids) => tx.stampFormat.count({ where: { id: { in: ids }, collectionId } }),
  },
  area: {
    label: "Collection area",
    count: (tx, collectionId, ids) => tx.collectionArea.count({ where: { id: { in: ids }, collectionId } }),
  },
  issue: {
    label: "Issue",
    count: (tx, collectionId, ids) => tx.issue.count({ where: { id: { in: ids }, collectionId } }),
  },
  color: {
    label: "Colour",
    count: (tx, collectionId, ids) => tx.stampColor.count({ where: { id: { in: ids }, collectionId } }),
  },
  watermark: {
    label: "Watermark",
    count: (tx, collectionId, ids) => tx.stampWatermark.count({ where: { id: { in: ids }, collectionId } }),
  },
  paper: {
    label: "Paper",
    count: (tx, collectionId, ids) => tx.stampPaper.count({ where: { id: { in: ids }, collectionId } }),
  },
  printing: {
    label: "Printing method",
    count: (tx, collectionId, ids) => tx.stampPrinting.count({ where: { id: { in: ids }, collectionId } }),
  },
};

/** Refuse unless every row named is in this collection. */
export async function assertCollectionReferences(
  collectionId: string,
  references: CollectionReferences
): Promise<void> {
  const named = (Object.keys(references) as Reference[]).flatMap((reference) => {
    const ids = [...new Set((references[reference] ?? []).filter((id): id is string => !!id))];
    return ids.length === 0 ? [] : [{ ...REFERENCES[reference], ids }];
  });
  if (named.length === 0) return;
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const { label, count, ids } of named) {
      if ((await count(tx, collectionId, ids)) !== ids.length) {
        throw new NotFoundError(`${label} not found in this collection.`);
      }
    }
  });
}

/** What a stamp's form names (#736): its catalogue numbers' vendors, its prices' edition, condition,
 *  certificate and format, and its attributes. The issue format has a check of its own
 *  (`assertIssueFormatInCollection`). */
export async function assertStampFormReferences(
  collectionId: string,
  data: {
    catalogNumbers: readonly { catalogVendorId: string }[];
    catalogPrices?: readonly {
      catalogEditionId: string;
      conditionId: string;
      certificateStatusId: string | null;
      formatId?: string | null;
    }[];
  } & StampAttributeInput
): Promise<void> {
  const prices = data.catalogPrices ?? [];
  await assertCollectionReferences(collectionId, {
    catalogVendor: data.catalogNumbers.map((n) => n.catalogVendorId),
    catalogEdition: prices.map((p) => p.catalogEditionId),
    condition: prices.map((p) => p.conditionId),
    certificateStatus: prices.map((p) => p.certificateStatusId),
    format: prices.map((p) => p.formatId),
    ...Object.fromEntries(STAMP_ATTRIBUTE_KINDS.map((kind) => [kind, [data[`${kind}Id`]]])),
  });
}
