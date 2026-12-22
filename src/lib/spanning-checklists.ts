import "server-only";
import { SERIES_FLAG_SELECT, stampCountsTowardsSeries } from "./issue-format-series";
import { collectionDb } from "./db-handles";
import { getSpanningChecklistsCompleteness } from "./checklist-completeness";
import { headlineCompleteness, type CompletenessRow } from "./checklist-completeness-rules";
import { getSpanningChecklistTotals } from "./issues";
import type { IssuePriceTotal } from "./catalog-price";
import { orderedChecklistStampIds } from "./checklists";
import { translationsByLanguage } from "./translations";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";

// Checklists that span issues (#1416) — the Checklists screen's read. A module of its own because it
// joins three that must not import one another: the checklist storage (`checklists.ts`), the
// completeness grids and the issue list's valuation, which already imports `checklists.ts`.
//
// Every figure is one an issue's checklist is read by, taken from the same reader: completeness from
// `checklist-completeness.ts`, summed by its any × any cell (`headlineCompleteness`, #1278), and the
// catalogue value from the issue list's own total. So a set spanning issues and a set of one issue
// read alike, which is the point of listing them the same way.

/** One checklist spanning issues, as its row on the Checklists screen draws it. */
export interface SpanningChecklistOverview {
  id: string;
  name: string;
  /** Standard or specialised (#1617) — set on the row, and marked when specialised. */
  kind: ChecklistKind;
  /** Per-language names (#1308), for the rename form's translations. */
  nameByLanguage: Record<string, string>;
  /** Its stamps, in the order the set reads (#764). */
  stampIds: string[];
  /** How many issues its stamps come from. */
  issueCount: number;
  /** The completeness grid's any × any cell — the figure the issue page's Checklists card shows. */
  completeness: CompletenessRow;
  priceTotal: IssuePriceTotal | null;
  priceStale: boolean;
  /** The albums it is an entry of (#767) — what the row says it is in, and what deleting it takes
   *  with it. */
  albums: { id: string; name: string }[];
}

/** Every checklist of the collection that spans issues, in their own order, with their figures —
 *  the specialised ones only when `includeSpecialised` (#1617). */
export async function getSpanningChecklistOverview(
  ownerId: string,
  collectionId: string,
  includeSpecialised: boolean
): Promise<SpanningChecklistOverview[]> {
  // Owner-checked by the completeness read, which runs first for exactly that reason.
  const completeness = await getSpanningChecklistsCompleteness(
    ownerId,
    collectionId,
    includeSpecialised
  );
  const rows = await collectionDb(collectionId).checklist.findMany({
    where: { collectionId, issueId: null, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      kind: true,
      translations: { select: { language: true, name: true } },
      stamps: { select: { stampId: true, sortOrder: true, stamp: { select: SERIES_FLAG_SELECT } } },
      albumEntries: {
        select: { album: { select: { id: true, name: true } } },
        orderBy: { album: { name: "asc" } },
      },
    },
  });
  if (rows.length === 0) return [];

  const lists = rows.map((r) => ({ id: r.id, stampIds: orderedChecklistStampIds(r.stamps) }));
  const allStampIds = [...new Set(lists.flatMap((l) => l.stampIds))];
  const [totals, memberships] = await Promise.all([
    // The total is the series'; `stampIds` below stays the whole membership, for its editor (#2470).
    getSpanningChecklistTotals(
      collectionId,
      rows.map((r) => ({
        id: r.id,
        stampIds: orderedChecklistStampIds(r.stamps.filter((s) => stampCountsTowardsSeries(s.stamp))),
      }))
    ),
    allStampIds.length === 0
      ? Promise.resolve([])
      : collectionDb(collectionId).issueMember.findMany({
          where: { stampId: { in: allStampIds }, issue: { collectionId } },
          select: { stampId: true, issueId: true },
        }),
  ]);
  const issuesOf = new Map<string, string[]>();
  for (const m of memberships) issuesOf.set(m.stampId, [...(issuesOf.get(m.stampId) ?? []), m.issueId]);
  const gridOf = new Map(completeness.checklists.map((g) => [g.checklistId, g]));

  return rows.map((row, i) => {
    const stampIds = lists[i].stampIds;
    const grid = gridOf.get(row.id);
    const total = totals.get(row.id);
    return {
      id: row.id,
      name: row.name,
      kind: asChecklistKind(row.kind),
      nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
      stampIds,
      issueCount: new Set(stampIds.flatMap((id) => issuesOf.get(id) ?? [])).size,
      completeness: grid
        ? headlineCompleteness(grid)
        : { disposition: "any", conditionId: null, owned: 0, completeSets: 0 },
      priceTotal: total?.priceTotal ?? null,
      priceStale: total?.priceStale ?? false,
      albums: row.albumEntries.map((e) => e.album),
    };
  });
}
