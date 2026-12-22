import "server-only";
import { collectionDb } from "./db-handles";
import { NOT_TRADED_AWAY } from "./trade-exit";
import { NOT_PIECE } from "./multi-stamp";
import { ACROSS_TREES, NOT_ACROSS_TREES } from "./candidate-set-predicates";
import { UNAVAILABLE_DELIVERY_STATES, type DeliveryState } from "./delivery-state";
import type { HeldCopyRow } from "./held-copies";
import { buildDescendantMap } from "./pricing";
import { childIsVariant, VARIANT_FLAG_SELECT } from "./variant-classification";
import { mergeCopyLines, type StampCopyLine } from "./copy-breakdown";

// How many copies of a stamp you hold (#348), for the badge the catalog screens show beside a
// stamp — the Issues list stamp tree and the flat Stamps list. Kept out of `holdings/copy-list.ts` because
// both readers (`issues.ts`, `stamps.ts`) only want the counts, not the copy read model.

/** Copies held of one stamp. `total` is the whole; the disposition figures are **markers**, not
 * a partition — a copy can be in the collection *and* for sale, so they may overlap and may sum
 * to more (or, for a copy carrying no marker, less) than `total`. */
export interface StampCopyCounts {
  total: number;
  inCollection: number;
  forSale: number;
  forTrade: number;
  /** Copies carrying **no** marker at all. Not derivable from the three figures above, precisely
   * because they overlap — 3 copies with 2 in the collection and 2 for sale is either 0 or 1
   * unmarked depending on how they pair up — so it is counted rather than subtracted. It is what
   * lets a breakdown stand on its own without the total beside it. */
  unmarked: number;
  /** The same copies by **condition × certificate × format** and the markers each combination
   * carries (#1243) — what the chip's hover panel lists under each disposition. Off the same
   * `groupBy` as the figures above, so a line and a total cannot be taken over different sets. */
  lines: StampCopyLine[];
}

/**
 * What "held" means, in one place: not sold, not disposed of (#396), and not one of the two
 * exception outcomes that mean it never usably arrived. The in-flight states pass — a copy in
 * transit is bought.
 *
 * Shared by every count in this module rather than restated per query. Three `groupBy` calls
 * answering "how many of this do I have" along three different axes must not be able to disagree
 * about which copies they are counting.
 *
 * A **multi-stamp copy** is not held *of this stamp* at all (#745, ADR-0044 §3): a cover franked
 * with three positions is a copy of none of them, so the badge beside Mi 200 must not count it. That
 * is one flat column rather than a join because `Item.stampCount` is materialised for exactly this
 * spread.
 *
 * Exported for the one reader that lists the copies rather than counting them — the pictures the
 * intake step compares against (#1207) — so the copies shown beside a *you hold 2* are the two it
 * counted and not a second opinion about which those are.
 */
export function heldCopiesWhere(collectionId: string, stampIds: string[]) {
  return { ...anyHeldCopiesWhere(collectionId), stampId: { in: stampIds } };
}

/** {@link heldCopiesWhere} over every stamp — the duplicate review's starting set (#1938). */
export function anyHeldCopiesWhere(collectionId: string) {
  return {
    collectionId,
    saleLineItems: { none: {} },
    // …and given to a partner, which is the third way (#644).
    ...NOT_TRADED_AWAY,
    ...NOT_PIECE,
    // …nor a copy whose candidates span several variant trees (#1651, ADR-0065): it is *possibly*
    // each of them and certainly none, until it is settled.
    ...NOT_ACROSS_TREES,
    disposedAt: null,
    deliveryState: { notIn: [...UNAVAILABLE_DELIVERY_STATES] },
  };
}

/** Read-only: a caller building counts starts from {@link noCopies}, which hands out its own `lines`. */
export const NO_COPIES: StampCopyCounts = Object.freeze({
  total: 0,
  inCollection: 0,
  forSale: 0,
  forTrade: 0,
  unmarked: 0,
  lines: Object.freeze([]) as unknown as StampCopyLine[],
});

function noCopies(): StampCopyCounts {
  return { ...NO_COPIES, lines: [] };
}

/**
 * Copies held per stamp, for the given stamp ids. Stamps with no copies are absent from the
 * map — a caller reads them as {@link NO_COPIES}.
 *
 * Counted **per stamp exactly**, never rolled up from variant children: a copy is linked to one
 * stamp at one level of the variant tree, and the tree already shows the children's own badges,
 * so rolling up would show the same copy twice on one screen.
 *
 * Copies that have **sold** are excluded, matching the *View copies* popup the badge sits next to
 * (#207) — a badge that disagreed with the list it opens would be worse than no badge.
 *
 * So are copies no longer **held** (#396): disposed of after delivery (#394), or never arrived in
 * usable form (`not_delivered` / `damaged`). The badge answers "how many of this do I have", and a
 * copy that is gone is not one of them. The in-flight states are deliberately still counted — a
 * copy in transit is bought, and its state is visible on the copy row itself (#272).
 *
 * One `groupBy` over the disposition flags and the three axes a copy is described on: at most a
 * handful of rows per stamp, so the whole page's counts cost a single aggregate query rather than a
 * count per row. The rows are kept as `lines` (#1243), and the figures are their sums.
 */
export async function countCopiesByStamp(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, StampCopyCounts>> {
  const counts = new Map<string, StampCopyCounts>();
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return counts;

  const rows = await collectionDb(collectionId).item.groupBy({
    by: [
      "stampId",
      "conditionId",
      "certificateStatusId",
      "formatId",
      "inCollection",
      "forSale",
      "forTrade",
    ],
    where: heldCopiesWhere(collectionId, ids),
    _count: { _all: true },
  });

  for (const row of rows) {
    // A piece has no condition and is no stamp's copy (#2383); `heldCopiesWhere` has left it out.
    if (row.conditionId === null) continue;
    const n = row._count._all;
    const entry = counts.get(row.stampId) ?? noCopies();
    entry.lines.push({
      conditionId: row.conditionId,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
      inCollection: row.inCollection,
      forSale: row.forSale,
      forTrade: row.forTrade,
      count: n,
    });
    entry.total += n;
    if (row.inCollection) entry.inCollection += n;
    if (row.forSale) entry.forSale += n;
    if (row.forTrade) entry.forTrade += n;
    if (!row.inCollection && !row.forSale && !row.forTrade) entry.unmarked += n;
    counts.set(row.stampId, entry);
  }
  return counts;
}

/**
 * Copies held under each stamp's **variant** descendants, for the given stamp ids. Stamps with no
 * such copies are absent from the map — a caller reads them as zero.
 *
 * The counterpart of {@link countCopiesByStamp}, which counts a stamp exactly (#348): together they
 * are the two numbers a catalog row shows (#528) — what you hold *of this stamp*, and what you hold
 * of the specific variants under it. Two numbers rather than one sum, because they answer different
 * questions and the tree already shows each child's own badge one line down.
 *
 * Which descendants count is ADR-0010 §3's rule exactly, as the unknown-variant valuation
 * (#101/#130) and the headline-price rollup (#238) apply it: **every** descendant, at any depth,
 * whose own effective `actsAsVariant` is true (#239 — an intermediate node is as much a variant as
 * a direct child). A descendant that is a distinct entry — an error, a plate flaw, an overprint —
 * is its own thing to collect, not another way of holding this stamp, so it and nothing else is
 * left out; a variant filed under one still counts, since it is a variant of this stamp all the
 * same.
 *
 * The totals come from {@link countCopiesByStamp} rather than a second `groupBy`, so "a copy you
 * hold" cannot come to mean one thing in the first number and another in the second — including
 * the **disposition markers**, which are summed across the counting descendants the same way the
 * total is, so the badge can say what the variant copies are held *for* and not only how many
 * there are — and the **lines**, merged per combination the same way, so the panel's variant figures
 * are the same copies broken down.
 */
export async function countVariantDescendantCopies(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, StampCopyCounts>> {
  const totals = new Map<string, StampCopyCounts>();
  const ids = new Set(stampIds);
  if (ids.size === 0) return totals;

  // One recursive CTE for the whole page's subtrees, then one read of their variant flags: the
  // depth is a handful of levels, so this is two queries regardless of how many rows are on screen.
  const descendantsByStamp = await buildDescendantMap(collectionId, ids);
  if (descendantsByStamp.size === 0) return totals;

  const descendantIds = new Set<string>();
  for (const set of descendantsByStamp.values()) for (const id of set) descendantIds.add(id);

  const descendants = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: [...descendantIds] } },
    select: { id: true, ...VARIANT_FLAG_SELECT },
  });
  const isVariant = new Map(descendants.map((s) => [s.id, childIsVariant(s)]));

  const counts = await countCopiesByStamp(
    collectionId,
    descendants.filter(childIsVariant).map((s) => s.id)
  );

  for (const [stampId, set] of descendantsByStamp) {
    const summed = noCopies();
    const lineLists: StampCopyLine[][] = [];
    for (const id of set) {
      if (!isVariant.get(id)) continue;
      const c = counts.get(id);
      if (!c) continue;
      summed.total += c.total;
      summed.inCollection += c.inCollection;
      summed.forSale += c.forSale;
      summed.forTrade += c.forTrade;
      summed.unmarked += c.unmarked;
      lineLists.push(c.lines);
    }
    summed.lines = mergeCopyLines(lineLists);
    if (summed.total > 0) totals.set(stampId, summed);
  }
  return totals;
}

/** The two copy figures a catalog row shows for one stamp: its own copies (#348) and the copies
 * under its variant descendants (#528). Absent ids read as {@link NO_COPIES} on both sides. */
export interface StampCopyCountMaps {
  direct: Map<string, StampCopyCounts>;
  variant: Map<string, StampCopyCounts>;
  /** Copies that **might be** the stamp (#1651, ADR-0065 §8): one of several candidates across
   *  variant trees, so in neither figure above. Absent ids hold none. */
  possible: Map<string, number>;
}

/**
 * The held copies that might be each of these stamps (#1651): a copy identified as one of several
 * stamps whose candidates span variant trees is certainly none of them, so no {@link heldCopiesWhere}
 * count includes it — and it is counted here instead, once under every candidate. Held on exactly
 * the terms the other figures are; only the pointer and the across-trees guard are swapped out.
 */
export async function countPossibleCopiesByStamp(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, number>> {
  const ids = [...new Set(stampIds)];
  const counts = new Map<string, number>();
  if (ids.length === 0) return counts;
  const rows = await collectionDb(collectionId).itemCandidate.groupBy({
    by: ["stampId"],
    where: {
      stampId: { in: ids },
      item: { ...heldCopiesWhere(collectionId, ids), stampId: undefined, ...ACROSS_TREES },
    },
    _count: { _all: true },
  });
  for (const row of rows) counts.set(row.stampId, row._count._all);
  return counts;
}

/** Both figures for a page of stamps, loaded together — every surface that shows one shows the
 * other, and a single entry point keeps the pair from drifting apart at the call sites. */
export async function loadStampCopyCounts(
  collectionId: string,
  stampIds: string[]
): Promise<StampCopyCountMaps> {
  const [direct, variant, possible] = await Promise.all([
    countCopiesByStamp(collectionId, stampIds),
    countVariantDescendantCopies(collectionId, stampIds),
    countPossibleCopiesByStamp(collectionId, stampIds),
  ]);
  return { direct, variant, possible };
}

/**
 * Counted copies per stamp, split by **condition, delivery state and disposition at once** (#562),
 * for the intake step's *what you already hold* line. Stamps with no copies are absent from the map.
 *
 * The axes come off one `groupBy` rather than three reads, because the line states them together —
 * *1 in collection (MNH) · 1 on its way (U)* — and a disposition figure taken over one set beside a
 * condition figure taken over another is a sentence whose halves describe different copies.
 *
 * The counting set is {@link countCopiesByStamp}'s exactly, through the same filter, so the line and
 * the catalogue badge cannot disagree about which copies exist. What differs is the **sentence**:
 * the badge says *2 copies* about a set that includes copies still in the post, which is right for a
 * badge and wrong as a claim about what is in hand, so `summarizeHeldCopies` puts the delivery axis
 * to work and states those separately. The rows are handed on raw for exactly that reason — the
 * rolling up is pure, and shared with the client component that draws the line.
 */
export async function countHeldCopyRowsByStamp(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, HeldCopyRow[]>> {
  const byStamp = new Map<string, HeldCopyRow[]>();
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return byStamp;

  const rows = await collectionDb(collectionId).item.groupBy({
    by: ["stampId", "conditionId", "deliveryState", "inCollection", "forSale", "forTrade"],
    where: heldCopiesWhere(collectionId, ids),
    _count: { _all: true },
  });

  for (const row of rows) {
    if (row.conditionId === null) continue; // a piece (#2383), left out by `heldCopiesWhere`
    const entry: HeldCopyRow = {
      conditionId: row.conditionId,
      deliveryState: row.deliveryState,
      inCollection: row.inCollection,
      forSale: row.forSale,
      forTrade: row.forTrade,
      count: row._count._all,
    };
    const list = byStamp.get(row.stampId);
    if (list) list.push(entry);
    else byStamp.set(row.stampId, [entry]);
  }
  return byStamp;
}

/** How a `stamp × condition` count is keyed. The separator cannot occur in a cuid, so the two
 * segments are unambiguous — the same trick `marketKeyOf` uses. */
export function stampConditionKey(stampId: string, conditionId: string): string {
  return `${stampId}~${conditionId}`;
}

/**
 * Copies held per `stamp × condition`, keyed by {@link stampConditionKey}. Pairs with no copies are
 * absent from the map — a caller reads them as zero.
 *
 * The condition axis is what an auction lot line is described at (ADR-0021 §7), so this is the
 * figure a bid recommendation states as evidence: *"you already hold 2 of these"* (ADR-0029 §7). It
 * is **shown, never computed with** — an automatic duplicate discount is wrong precisely where this
 * app is strongest, since duplicates are bought deliberately for trade and resale.
 *
 * Exclusions are `countCopiesByStamp`'s exactly — sold, disposed and never-usably-delivered copies
 * are not held — so the two counts cannot disagree about what "having one" means.
 */
export async function countCopiesByStampAndCondition(
  collectionId: string,
  stampIds: string[],
  /** Narrows the count to copies in these delivery states — the copies *on the way* (#2543) the
   *  popover states apart from those held. Every held copy when absent. */
  onlyDeliveryStates?: readonly DeliveryState[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return counts;

  const held = heldCopiesWhere(collectionId, ids);
  const rows = await collectionDb(collectionId).item.groupBy({
    by: ["stampId", "conditionId"],
    where: onlyDeliveryStates
      ? { ...held, deliveryState: { ...held.deliveryState, in: [...onlyDeliveryStates] } }
      : held,
    _count: { _all: true },
  });

  for (const row of rows) {
    if (row.conditionId === null) continue; // a piece (#2383), left out by `heldCopiesWhere`
    counts.set(stampConditionKey(row.stampId, row.conditionId), row._count._all);
  }
  return counts;
}
