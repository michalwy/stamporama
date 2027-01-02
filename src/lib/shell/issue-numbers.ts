// Which catalogue numbers an issue reaches (#3822) — the number half of the Issues list's rail, split
// out of `issue-reads.ts`. An issue has no single number: it has its own, the last one it declares and
// its stamps', so it is in **every** range one of those falls in, and the filter and the counts below
// are the same reading of that.

import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { catalogSortKeyOf } from "../catalog-sort-key";
import {
  numberKeyWhere,
  placeOfKey,
  placesUpTo,
  spanEndOf,
  type NumberPlace,
  type NumberSelection,
} from "../catalog-number-ranges";
import { collectionDb } from "../db-handles";

/** The issues of each declared *first – last* (issue id to its first key and its last number). Of
 *  several catalogues the range counts whose first number is the issue's own sort key — the one the
 *  list orders by — and the longest of them, should two start alike. */
async function declaredSpans(
  collectionId: string,
  issue: Prisma.IssueWhereInput
): Promise<Map<string, { firstKey: string; end: number }>> {
  const rows = await collectionDb(collectionId).issueCatalogNumber.findMany({
    where: { collectionId, lastNumber: { not: null }, issue },
    select: {
      issueId: true,
      firstNumber: true,
      lastNumber: true,
      issue: { select: { primaryCatalogSortKey: true } },
    },
  });
  const spans = new Map<string, { firstKey: string; end: number }>();
  for (const row of rows) {
    const firstKey = catalogSortKeyOf(row.firstNumber);
    if (firstKey === null || firstKey !== row.issue.primaryCatalogSortKey) continue;
    const end = spanEndOf(firstKey, catalogSortKeyOf(row.lastNumber));
    if (end !== null && end > (spans.get(row.issueId)?.end ?? -1)) spans.set(row.issueId, { firstKey, end });
  }
  return spans;
}

/** The issues that start below the selection and whose declared range runs into it, which no
 *  comparison on a stored column can say: the last number is text. */
export async function issuesSpanningInto(
  collectionId: string,
  selection: NumberSelection
): Promise<string[]> {
  const where = numberKeyWhere(selection);
  if (selection.kind === "none" || where === null || selection.from === null) return [];
  const { series, from } = selection;
  const spans = await declaredSpans(collectionId, {
    primaryCatalogSortKey: { gte: `${series}0`, lt: where.gte },
  });
  return [...spans].filter(([, { end }]) => end >= from).map(([id]) => id);
}

/** The issues reaching the selection: by their own number, a stamp's, or `spanningIds`. Without a
 *  number is an issue none of whose stamps has one either. */
export function issueNumbersWhere(
  selection: NumberSelection,
  spanningIds: readonly string[] = []
): Prisma.IssueWhereInput {
  const key = numberKeyWhere(selection);
  if (key === null) {
    return {
      primaryCatalogSortKey: null,
      members: { none: { stamp: { primaryCatalogSortKey: { not: null } } } },
    };
  }
  return {
    OR: [
      { primaryCatalogSortKey: key },
      { members: { some: { stamp: { primaryCatalogSortKey: key } } } },
      ...(spanningIds.length > 0 ? [{ id: { in: [...spanningIds] } }] : []),
    ],
  };
}

/** Every ten each of `issues` reaches, `[null]` for one without a number — what the rail counts. The
 *  stamps are read as the tens they fall in, one row per issue and ten, since an issue's stamps
 *  mostly share one. */
export async function issueNumberPlaces(
  collectionId: string,
  issues: readonly { id: string; primaryCatalogSortKey: string | null }[]
): Promise<Map<string, (NumberPlace | null)[]>> {
  const [spans, members] = await Promise.all([
    declaredSpans(collectionId, {}),
    collectionDb(collectionId).$queryRaw<{ issueId: string; ten: string }[]>`
      SELECT DISTINCT m."issueId", substring(s."primaryCatalogSortKey" FROM '^[a-z]*[0-9]{9}') AS "ten"
      FROM "issue_member" m
      JOIN "stamp" s ON s."id" = m."stampId"
      WHERE m."collectionId" = ${collectionId}
        AND s."collectionId" = ${collectionId}
        AND s."primaryCatalogSortKey" IS NOT NULL`,
  ]);
  const places = new Map<string, (NumberPlace | null)[]>();
  for (const { id, primaryCatalogSortKey } of issues) {
    const own = placeOfKey(primaryCatalogSortKey);
    const span = spans.get(id);
    places.set(id, span ? placesUpTo(span.firstKey, span.end) : own ? [own] : []);
  }
  for (const { issueId, ten } of members) {
    const place = placeOfKey(`${ten}0`);
    if (place) places.get(issueId)?.push(place);
  }
  for (const [id, reached] of places) if (reached.length === 0) places.set(id, [null]);
  return places;
}

