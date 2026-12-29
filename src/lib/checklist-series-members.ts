import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { asChecklistKind, type ChecklistKind } from "./checklist-kind";

/** One checklist read as a series: the stamps it names that count towards it. */
export interface SeriesMembers {
  checklistId: string;
  kind: ChecklistKind;
  /** In the order the set reads (`CHECKLIST_STAMP_ORDER`). */
  stampIds: string[];
}

/**
 * The checklists of the kinds asked for with the stamps each names **as a member of the series**, in
 * order of their ids; one that names none, or none of the stamps asked about, is absent.
 *
 * For a reader of very many (#3760): the goal board and the Overview read every checklist of the
 * collection, tens of thousands of memberships, which cost a tenth of the processor time handed over as
 * JSON. The condition on the stamp is `COUNTING_CHECKLIST_MEMBER`'s (`issue-format-series.ts`), written
 * out: a change there belongs here too, and `checklist-series-members.test.ts` holds the two together.
 */
export async function readSeriesMembers(
  db: DbTransaction,
  collectionId: string,
  asked: {
    kinds: readonly string[];
    /** Only the checklists of these issues. */
    issueIds?: readonly string[];
    /** Only these stamps. */
    stampIds?: readonly string[];
    /** Only stamps linked to one of these areas. */
    areaIds?: readonly string[];
  }
): Promise<SeriesMembers[]> {
  const [{ checklists }] = await db.$queryRaw<
    [{ checklists: (Omit<SeriesMembers, "kind"> & { kind: string })[] }]
  >`
    SELECT coalesce(json_agg(q ORDER BY q."checklistId"), '[]'::json) AS "checklists"
    FROM (
      SELECT m."checklistId", c."kind",
        json_agg(m."stampId" ORDER BY m."sortOrder", m."stampId") AS "stampIds"
      FROM "checklist_stamp" m
      JOIN "checklist" c ON c."id" = m."checklistId"
      JOIN "stamp" s ON s."id" = m."stampId"
      LEFT JOIN "stamp_issue_format" f ON f."id" = s."issueFormatId"
      WHERE c."collectionId" = ${collectionId} AND s."collectionId" = ${collectionId}
        AND c."kind" = ANY(${asked.kinds})
        AND (s."issueFormatId" IS NULL OR f."countsTowardsSeries")
        ${asked.issueIds ? Prisma.sql`AND c."issueId" = ANY(${asked.issueIds})` : Prisma.empty}
        ${asked.stampIds ? Prisma.sql`AND m."stampId" = ANY(${asked.stampIds})` : Prisma.empty}
        ${
          asked.areaIds
            ? Prisma.sql`AND EXISTS (SELECT 1 FROM "stamp_collection_area" a
                WHERE a."stampId" = s."id" AND a."collectionAreaId" = ANY(${asked.areaIds}))`
            : Prisma.empty
        }
      GROUP BY m."checklistId", c."kind"
    ) q
  `;
  return checklists.map((c) => ({ ...c, kind: asChecklistKind(c.kind) }));
}
