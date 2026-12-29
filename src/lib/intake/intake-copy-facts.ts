// What the intake screen's figures are worked out from (#3759): of every copy in a scope only the
// fields that the summaries, the *unpriced* filter and the sort keys read, with its catalogue value
// where the reader needs one. A document can hold thousands of copies, and a full list row brings some
// thirty relations with it, so a read over the **whole** scope comes here and only the page on screen
// is read as list rows.

import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import {
  COPY_VALUATION_SELECT,
  copyValuationOf,
  valuateItemRows,
  type ValuationRow,
} from "../item-valuation";
import { readCopyApiReview } from "../copy-review";
import { lotCostInputs, lotIsOpeningBalance } from "../cost-basis";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "../variant-classification";
import type { ItemListItem } from "../holdings/copy-list";
import { itemCandidateIds } from "../holdings/value-summaries";

/** One copy, each field resolved as its list row resolves it (`toItemListItem`): the area is the
 * stamp's primary link, else its first, and the issue its first membership. */
export interface IntakeCopyFacts
  extends Pick<
    ItemListItem,
    | "id"
    | "stampId"
    | "stampName"
    | "issuedYear"
    | "catalogNumbers"
    | "areaId"
    | "issueId"
    | "issueName"
    | "issueYear"
    | "conditionId"
    | "certificateStatusId"
    | "formatId"
    | "inCollection"
    | "forSale"
    | "forTrade"
    | "lotId"
    | "lotStatus"
    | "lotValued"
    | "openingBalance"
    | "deliveryState"
    | "disposedAt"
    | "costBasis"
    | "faultReductionPercent"
  > {
  /** The stamps it may be (#1651), or null for a copy that is one stamp. */
  candidateStampIds: string[] | null;
  photoCount: number;
  /** Whether it carries the agent API's *to review* marker (#2551). */
  toReview: boolean;
}

/** The same copy with what it is worth in the catalogue. */
export type ValuedIntakeCopy = IntakeCopyFacts & Pick<ItemListItem, "value">;

const INTAKE_COPY_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  inCollection: true,
  forSale: true,
  forTrade: true,
  lotId: true,
  deliveryState: true,
  disposedAt: true,
  costBasis: true,
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewFields: true,
  _count: { select: { photos: true } },
  ...COPY_VALUATION_SELECT,
} satisfies Prisma.ItemSelect;

/** What hangs on the copies: read once per stamp and per lot, and handed over as one JSON text, for
 * the reason `readStamps` of `item-valuation.ts` gives. */
interface StampFacts
  extends Pick<
    IntakeCopyFacts,
    "stampName" | "issuedYear" | "catalogNumbers" | "issueId" | "issueName" | "issueYear"
  > {
  id: string;
  canBeMainType: boolean;
  areaLinks: { collectionAreaId: string; isPrimary: boolean }[];
}

async function readStampFacts(tx: DbTransaction, stampIds: string[]): Promise<StampFacts[]> {
  const [{ stamps }] = await tx.$queryRaw<[{ stamps: StampFacts[] }]>`
    SELECT coalesce(json_agg(q), '[]'::json) AS "stamps"
    FROM (
      SELECT s."id", s."name" AS "stampName", s."issuedYear", s."canBeMainType",
        (SELECT coalesce(json_agg(json_build_object(
            'catalogVendorId', n."catalogVendorId", 'number', n."number")), '[]'::json)
          FROM "stamp_catalog_number" n WHERE n."stampId" = s."id") AS "catalogNumbers",
        (SELECT coalesce(json_agg(json_build_object(
            'collectionAreaId', a."collectionAreaId", 'isPrimary', a."isPrimary")), '[]'::json)
          FROM "stamp_collection_area" a WHERE a."stampId" = s."id") AS "areaLinks",
        i."id" AS "issueId", i."name" AS "issueName", i."year" AS "issueYear"
      FROM "stamp" s
      -- The first membership, as FIRST_ISSUE_MEMBERSHIP has it.
      LEFT JOIN "issue" i ON i."id" = (
        SELECT m."issueId" FROM "issue_member" m WHERE m."stampId" = s."id"
        ORDER BY m."issueId" LIMIT 1)
      WHERE s."id" = ANY(${stampIds})
    ) q
  `;
  return stamps;
}

type IntakeCopyRow = Prisma.ItemGetPayload<{ select: typeof INTAKE_COPY_SELECT }>;

/** The copies matching `query` as facts, and as what values them. */
async function readCopies(
  collectionId: string,
  query: Pick<Prisma.ItemFindManyArgs, "where" | "orderBy">
): Promise<{ facts: IntakeCopyFacts[]; toValue: ValuationRow[] }> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    const rows: IntakeCopyRow[] = await tx.item.findMany({ ...query, select: INTAKE_COPY_SELECT });
    const stampIds = [...new Set(rows.map((row) => row.stampId))];
    const stamps = new Map((await readStampFacts(tx, stampIds)).map((s) => [s.id, s]));
    const lots = new Map(
      (
        await tx.purchaseLot.findMany({
          where: { id: { in: [...new Set(rows.map((r) => r.lotId))].filter((id) => id !== null) } },
          select: { id: true, status: true, price: true, purchase: { select: { kind: true } } },
        })
      ).map((lot) => [lot.id, lot])
    );
    const children = await tx.stamp.findMany({
      where: { parentId: { in: stampIds } },
      select: { parentId: true, ...VARIANT_FLAG_SELECT },
    });
    const variants = new Map<string | null, typeof children>();
    for (const child of children) {
      variants.set(child.parentId, [...(variants.get(child.parentId) ?? []), child]);
    }

    const facts = rows.map((row): IntakeCopyFacts => {
      const stamp = stamps.get(row.stampId)!;
      const { areaLinks } = stamp;
      const lot = row.lotId ? lots.get(row.lotId) : null;
      return {
        id: row.id,
        stampId: row.stampId,
        stampName: stamp.stampName,
        issuedYear: stamp.issuedYear,
        catalogNumbers: stamp.catalogNumbers,
        issueId: stamp.issueId,
        issueName: stamp.issueName,
        issueYear: stamp.issueYear,
        areaId: (areaLinks.find((l) => l.isPrimary) ?? areaLinks[0])?.collectionAreaId ?? null,
        conditionId: row.conditionId,
        certificateStatusId: row.certificateStatusId,
        formatId: row.formatId,
        inCollection: row.inCollection,
        forSale: row.forSale,
        forTrade: row.forTrade,
        lotId: row.lotId,
        ...lotCostInputs(lot),
        openingBalance: lotIsOpeningBalance(lot),
        deliveryState: row.deliveryState,
        disposedAt: row.disposedAt,
        costBasis: row.costBasis == null ? null : row.costBasis.toString(),
        faultReductionPercent: row.faultReductionPercent,
        candidateStampIds: itemCandidateIds(row),
        photoCount: row._count.photos,
        toReview: readCopyApiReview(row) !== null,
      };
    });
    const toValue = rows.map((row): ValuationRow => ({
      id: row.id,
      stampId: row.stampId,
      conditionId: row.conditionId,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
      unknownVariant: isUnknownVariantCopy(
        {
          canBeMainType: stamps.get(row.stampId)!.canBeMainType,
          variants: variants.get(row.stampId) ?? [],
        },
        row.asMainType
      ),
      ...copyValuationOf(row),
    }));
    return { facts, toValue };
  });
}

/** Every copy matching `query`, in its order. Caller must have asserted collection ownership. */
export async function readIntakeCopyFacts(
  collectionId: string,
  query: Pick<Prisma.ItemFindManyArgs, "where" | "orderBy">
): Promise<IntakeCopyFacts[]> {
  return (await readCopies(collectionId, query)).facts;
}

/** {@link readIntakeCopyFacts} with each copy valued, exactly as its list row is. */
export async function readValuedIntakeCopies(
  collectionId: string,
  query: Pick<Prisma.ItemFindManyArgs, "where" | "orderBy">
): Promise<ValuedIntakeCopy[]> {
  const { facts, toValue } = await readCopies(collectionId, query);
  const values = await valuateItemRows(collectionId, toValue);
  return facts.map((copy) => ({ ...copy, value: values.get(copy.id)! }));
}
