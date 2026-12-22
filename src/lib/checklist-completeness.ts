import "server-only";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import { NOT_TRADED_AWAY } from "./trade-exit";
import { NOT_PIECE } from "./multi-stamp";
import { NOT_ACROSS_TREES } from "./candidate-set-predicates";
import { UNAVAILABLE_DELIVERY_STATES } from "./delivery-state";
import {
  computeChecklistCompleteness,
  type CompletenessCount,
  type ChecklistCompletenessGrid,
} from "./checklist-completeness-rules";
import { loadChecklistVariantRollup, rollUpCounts } from "./checklist-variant-rollup";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";

// The I/O half of #519's completeness card, per checklist since #531: one `groupBy` over every
// stamp on the issue's checklists, split back out into one pure grid each. Deliberately **not** on
// the issues list — this is one issue's question, and the list keeps #54's lightweight indicator
// (the reasoning #133 wrote down). The format axis rides on the same `groupBy` — one more `by`
// column, no second query — because a format breakdown is a regrouping of the copies already read,
// never a different set of them.
//
// The `groupBy` reaches **below** the membership (#661): a copy filed under a variant of a listed
// stamp is a copy of it, so `checklist-variant-rollup.ts` widens the read to those children and
// says which member each row answers for.

/**
 * The copies a checklist's completeness counts: not sold, not given to a partner (#644), not
 * disposed of, not lost on the way — `copy-counts.ts`' exclusions — and neither a carrier of several
 * catalogue positions, which is a copy of none of them (#745, ADR-0044 §3: a cover franked with
 * three of an issue's stamps completes no square of its grid, because the collector cannot supply
 * any one of them off it), nor a copy whose candidates span several variant trees (#1651), which
 * counts towards no completeness until it is settled. Exported for the Completeness screen
 * (#2266), whose figures must agree with this grid's.
 */
export const COUNTED_COPY_WHERE = {
  saleLineItems: { none: {} },
  ...NOT_TRADED_AWAY,
  ...NOT_PIECE,
  ...NOT_ACROSS_TREES,
  disposedAt: null,
  deliveryState: { notIn: [...UNAVAILABLE_DELIVERY_STATES] },
};

/** One checklist's grid, named so the card can label it. */
export interface ChecklistCompleteness extends ChecklistCompletenessGrid {
  checklistId: string;
  name: string;
  /** Standard or specialised (#1617) — the card marks a specialised one. */
  kind: ChecklistKind;
}

/** Every checklist of one issue, plus the dictionaries they are laid out against. */
export interface IssueCompleteness {
  checklists: ChecklistCompleteness[];
  conditions: { id: string; name: string; abbreviation: string }[];
  /** The multiples only — a single has no row (ADR-0020) and the card names it itself. Sent whole
   *  so the card can label a format grid; which ones it draws is the grid's own sparse answer. */
  formats: { id: string; name: string; abbreviation: string }[];
}

/**
 * How complete each of an issue's checklists is, from the copies actually held. Exclusions are
 * `copy-counts.ts`'s exactly — sold, disposed and never-usably-delivered copies are not held — so
 * this card and the copy-count badge beside it cannot disagree about what "having one" means.
 */
export async function getIssueCompleteness(
  ownerId: string,
  collectionId: string,
  issueId: string,
  /** Whether the issue's specialised checklists are counted too (#1617). */
  includeSpecialised: boolean
): Promise<IssueCompleteness> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).$transaction((tx) =>
    completenessOf(tx, collectionId, { issueId }, includeSpecialised)
  );
}

/**
 * The same grids for the collection's checklists that span issues (#1416) — the Checklists screen's
 * figures, read by the rule an issue's own checklists are, so the two kinds cannot count a held copy
 * differently. One `groupBy` for all of them, as for an issue's several.
 */
export async function getSpanningChecklistsCompleteness(
  ownerId: string,
  collectionId: string,
  includeSpecialised: boolean
): Promise<IssueCompleteness> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).$transaction((tx) =>
    completenessOf(tx, collectionId, { issueId: null }, includeSpecialised)
  );
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const collection = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!collection || collection.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function completenessOf(
  tx: DbTransaction,
  collectionId: string,
  scope: { issueId: string | null },
  includeSpecialised: boolean
): Promise<IssueCompleteness> {
  const checklists = await tx.checklist.findMany({
    where: { collectionId, issueId: scope.issueId, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, kind: true, stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } },
  });
  const conditions = await tx.stampCondition.findMany({
    where: { collectionId, ...COPY_CONDITION_WHERE },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, abbreviation: true },
  });
  const formats = await tx.stampFormat.findMany({
    where: { collectionId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, abbreviation: true },
  });

  // One `groupBy` for the whole scope, however many checklists it carries — the overlap between a
  // basic set and its specialized counterpart is exactly the case that must not be counted twice.
  const stampIds = [...new Set(checklists.flatMap((c) => c.stamps.map((s) => s.stampId)))];
  const rollup = await loadChecklistVariantRollup(collectionId, stampIds, tx);
  const rows =
    rollup.countingStampIds.length === 0
      ? []
      : await tx.item.groupBy({
          by: ["stampId", "conditionId", "formatId", "inCollection", "forSale", "forTrade"],
          where: {
            collectionId,
            stampId: { in: rollup.countingStampIds },
            ...COUNTED_COPY_WHERE,
          },
          _count: { _all: true },
        });

  const counts: CompletenessCount[] = rows.map((r) => ({
    stampId: r.stampId,
    conditionId: r.conditionId,
    formatId: r.formatId,
    inCollection: r.inCollection,
    forSale: r.forSale,
    forTrade: r.forTrade,
    count: r._count._all,
  }));
  const conditionIds = conditions.map((c) => c.id);
  const formatIds = formats.map((f) => f.id);

  return {
    checklists: checklists.map((c) => {
      // Per checklist, because the member a copy answers for is a question about *this*
      // membership: the same variant copy is its umbrella on the basic list and itself on the
      // specialized one (#661).
      const members = new Set(c.stamps.map((s) => s.stampId));
      return {
        checklistId: c.id,
        name: c.name,
        kind: asChecklistKind(c.kind),
        ...computeChecklistCompleteness(
          [...members],
          rollUpCounts(counts, rollup, members),
          conditionIds,
          formatIds
        ),
      };
    }),
    conditions,
    formats,
  };
}
