import "server-only";
import { toBidLines, type LineAnchor } from "../auction-lot-anchors";
import { recommendBidForLines } from "../bid-recommendations";
import { recommendBid, type BidBandPercents, type BidLevel } from "../bid-recommendation";
import { catalogSearchValueFromLabel } from "../catalog-number";
import { makeCatalogLabeller } from "../collection-search";
import {
  goalLineChipText,
  goalLineReadings,
  goalLineText,
  hintFormatNames,
  type GoalLineReading,
} from "../collecting-goal-line-rules";
import { getIntakeGoalHints } from "../collecting-goal-reads";
import { collectionDb } from "../db-handles";
import { generatedAmount, roundAmount } from "../decimal-input";
import { formatItemNo } from "../item-number";
import { VARIANT_FLAG_SELECT, childIsVariant } from "../variant-classification";
import {
  alternativesOf,
  conditionsAsSeen,
  judgePrice,
  judgeStamp,
  lotPriceText,
  lotReasonText,
  secondCopies,
  seenAgain,
  type LotGroup,
  type LotPriceVerdict,
  type LotReason,
  type Postmark,
  type StampVerdict,
  type ValueRange,
  type VariantTree,
} from "./lot-check-verdict";

// What a lot is to the collector (#3815; ADR-0089 §18): every stamp's group, its value, and the price asked
// against both what the collection needs and the whole lot. **Nothing is a second rule**: the goals answer
// through the goal hint the intake shows, the values through the function the auction lots screen bids with,
// and both are read at the moment of asking, so a copy bought since is in the answer. What a photo leaves
// open is `lot-check-verdict.ts`'s.
//
// It takes stamps however they were read — off a photo by the app's own AI, or by an assistant that looked at
// the picture itself (`judge_lot`) — and sends nothing anywhere.

export interface LotEntry {
  id: string;
  /** Which photo it is on; two photos may show the same stamp. */
  photoId: string;
  stampId: string | null;
  /** The others it may be. */
  candidateIds: readonly string[];
  postmark: Postmark;
  sure: boolean;
  doubt: string | null;
  chosenByHand: boolean;
  countedApart: boolean;
  leftOut: boolean;
  /** Its country is none of the catalogue's areas. */
  notCollected: boolean;
}

/** A catalogue stamp as the lot's screens and the assistant name it. */
export interface LotStampLabel {
  stampId: string;
  stampNo: number;
  /** The area's own catalogue first. */
  numbers: string[];
  /** The face value as the catalogue has it. */
  value: string | null;
  name: string | null;
  issue: string | null;
  year: number | null;
  colnectId: string | null;
  /** What Colnect is searched for where the stamp has no item there; null where it has no number either. */
  colnectSearch: string | null;
}

export interface LotEntryAnswer {
  id: string;
  group: LotGroup;
  reason: LotReason | null;
  reasonText: string | null;
  /** What the goal says: which goal, its short mark, and the sentence the intake would show. */
  goal: { goalId: string; name: string; verdict: GoalLineReading["verdict"]; mark: string; text: string } | null;
  /** The conditions it was judged in, by abbreviation. */
  conditions: string[];
  /** The same by id; empty when it may be in any of the collection's. */
  conditionIds: string[];
  value: ValueRange | null;
  /** Another photo's stamp seen again, and so counted there. */
  sameAs: string | null;
}

export interface LotPriceAnswer {
  currency: string;
  asked: number | null;
  /** The wanted and the better ones together. */
  needed: ValueRange | null;
  whole: ValueRange | null;
  walkAway: ValueRange | null;
  /** What the ones to check are worth, which is in `whole` only. */
  toCheck: ValueRange | null;
  /** Recognised stamps the catalogue and the market give no value for. */
  withoutValue: number;
  verdict: LotPriceVerdict | null;
  atBest: boolean;
  text: string | null;
}

export interface LotAnswer {
  entries: LotEntryAnswer[];
  /** Of the stamps that count: not left out, and none twice. */
  counts: Record<LotGroup, number>;
  price: LotPriceAnswer;
  stamps: Map<string, LotStampLabel>;
}

/** The variants under and over some stamps, as far as the tree goes. */
async function readVariantTree(collectionId: string, stampIds: readonly string[]): Promise<VariantTree> {
  const variantOf = new Map<string, string>();
  const variants = new Map<string, string[]>();
  const mainTypes = new Set<string>();
  const read = async (where: { id: { in: string[] } } | { parentId: { in: string[] } }) => {
    const rows = await collectionDb(collectionId).stamp.findMany({
      where,
      orderBy: [{ primaryCatalogSortKey: "asc" }, { id: "asc" }],
      select: { id: true, parentId: true, ...VARIANT_FLAG_SELECT },
    });
    for (const r of rows) if (r.canBeMainType) mainTypes.add(r.id);
    return rows.map((r) => ({ id: r.id, over: r.parentId !== null && childIsVariant(r) ? r.parentId : null }));
  };
  const named = await read({ id: { in: [...stampIds] } });
  for (let level = named, depth = 0; level.length > 0 && depth < 10; depth += 1) {
    for (const r of level) if (r.over !== null) variantOf.set(r.id, r.over);
    const above = level.flatMap((r) => (r.over === null || variantOf.has(r.over) ? [] : [r.over]));
    level = above.length === 0 ? [] : await read({ id: { in: above } });
  }
  for (let level = named.map((r) => r.id), depth = 0; level.length > 0 && depth < 10; depth += 1) {
    const under = (await read({ parentId: { in: level.filter((id) => !variants.has(id)) } })).filter((r) => r.over !== null);
    for (const r of under) {
      variantOf.set(r.id, r.over!);
      variants.set(r.over!, [...(variants.get(r.over!) ?? []), r.id]);
    }
    level = under.map((r) => r.id);
  }
  return { variantOf, variants, mainTypes };
}

/** How each stamp is named, its Colnect item and what Colnect is searched for without one. */
export async function readLotStampLabels(collectionId: string, stampIds: readonly string[]): Promise<Map<string, LotStampLabel>> {
  if (stampIds.length === 0) return new Map();
  const db = collectionDb(collectionId);
  const [stamps, vendors] = await Promise.all([
    db.stamp.findMany({
      where: { id: { in: [...new Set(stampIds)] } },
      select: {
        id: true,
        stampNo: true,
        name: true,
        denomination: true,
        issuedYear: true,
        colnectId: true,
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        stampAreaLinks: { select: { collectionAreaId: true }, orderBy: { isPrimary: "desc" }, take: 1 },
        issueMemberships: { select: { issue: { select: { id: true, name: true, year: true } } }, orderBy: { issueId: "asc" }, take: 1 },
      },
    }),
    db.catalogVendor.findMany({ where: { collectionId }, select: { id: true, abbreviation: true } }),
  ]);
  const labeller = await makeCatalogLabeller(collectionId, vendors);
  return new Map(
    stamps.map((s) => {
      const issue = s.issueMemberships[0]?.issue ?? null;
      const labels = labeller.labelFor(s.stampAreaLinks[0]?.collectionAreaId ?? null, issue?.id ?? null, s.catalogNumbers);
      const numbers = labels.map((l) => l.label);
      return [
        s.id,
        {
          stampId: s.id,
          stampNo: s.stampNo,
          numbers,
          value: s.denomination,
          name: s.name,
          issue: issue?.name ?? null,
          year: s.issuedYear ?? issue?.year ?? null,
          colnectId: s.colnectId,
          colnectSearch: numbers.length > 0 ? catalogSearchValueFromLabel(numbers[0]) : null,
        },
      ];
    })
  );
}

/** What some of the lot's lines are worth together, and the most the collector's band pays for them. */
function worthOf(lines: LineAnchor[], band: BidBandPercents): { value: ValueRange | null; walkAway: ValueRange | null } {
  const { fair, walkAway, high } = recommendBid(toBidLines(lines), band);
  const range = (low: BidLevel | null, top: BidLevel | undefined): ValueRange | null =>
    low === null ? null : { low: Number(low.allIn), high: Number((top ?? low).allIn) };
  return { value: range(fair, high?.fair), walkAway: range(walkAway, high?.walkAway) };
}

/** Judge the stamps of a lot, and the price asked for it. `entries` stand in the order of the photos. */
export async function assessLot(
  ownerId: string,
  collectionId: string,
  lot: { entries: readonly LotEntry[]; amount: number | null; currency: string; conditionId: string | null }
): Promise<LotAnswer> {
  const { entries } = lot;
  const db = collectionDb(collectionId);
  const taken = entries.filter((e): e is LotEntry & { stampId: string } => e.stampId !== null);
  const named = [...new Set(entries.flatMap((e) => [...(e.stampId === null ? [] : [e.stampId]), ...e.candidateIds]))];
  const [tree, conditions, certificates] = await Promise.all([
    readVariantTree(collectionId, named),
    db.stampCondition.findMany({
      where: { collectionId, priceOnly: false },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, abbreviation: true, expectPostmark: true, expectPerfin: true, expectOnPiece: true },
    }),
    db.certificateStatus.findMany({ where: { collectionId }, select: { id: true, name: true } }),
  ]);
  const conditionsOf = new Map(entries.map((e) => [e.id, conditionsAsSeen(conditions, lot.conditionId, e.postmark)]));
  const alternatives = new Map(taken.map((e) => [e.id, alternativesOf(e, tree)]));
  const everyStamp = [...new Set([...named, ...[...alternatives.values()].flat()])];
  const again = seenAgain(entries.filter((e) => !e.leftOut), tree);
  const counted = (e: LotEntry) => !e.leftOut && !again.has(e.id);

  const [hints, stamps, bid] = await Promise.all([
    getIntakeGoalHints(ownerId, collectionId, [...new Set([...alternatives.values()].flat())]),
    readLotStampLabels(collectionId, everyStamp),
    recommendBidForLines(
      collectionId,
      lot.currency,
      taken.map((e) => {
        const ids = conditionsOf.get(e.id)!;
        return {
          stampId: e.stampId,
          conditionId: ids.length === 1 ? ids[0] : null,
          possibleConditionIds: ids.length > 1 ? ids : [],
          certificateStatusId: null,
          formatId: null,
          quantity: 1,
        };
      }),
      {}
    ),
  ]);
  // The lines answered are those asked, in their order, less a stamp deleted in between.
  const unknown = new Set(bid.unknownStampIds);
  const lineOf = new Map(taken.filter((e) => !unknown.has(e.stampId)).map((e, i) => [e.id, bid.lines[i]]));

  const abbreviation = new Map(conditions.map((c) => [c.id, c.abbreviation || c.name]));
  const certificate = new Map(certificates.map((c) => [c.id, c.name]));
  const names = {
    condition: (id: string) => abbreviation.get(id) ?? "?",
    stamp: (id: string) => {
      const s = stamps.get(id);
      return s?.numbers[0] ?? s?.name ?? (s ? `#${s.stampNo}` : "a stamp since deleted");
    },
    certificateStatus: (id: string) => certificate.get(id) ?? "a certificate",
    amount: (value: number) => `${generatedAmount(roundAmount(value))} ${hints.baseCurrency}`,
    itemNo: formatItemNo,
    ...hintFormatNames(hints),
  };

  const verdicts = new Map<string, StampVerdict>();
  const nothing = (group: LotGroup, reason: LotReason): StampVerdict => ({ group, reason, reading: null, readingOf: null });
  for (const e of entries) {
    if (e.stampId !== null) {
      verdicts.set(
        e.id,
        judgeStamp(e, alternatives.get(e.id)!, conditionsOf.get(e.id)!, (stampId, conditionId) =>
          goalLineReadings(hints, stampId, { conditionId, certificateStatusId: null, formatId: null })
        )
      );
    } else if (e.notCollected) verdicts.set(e.id, nothing("no", { kind: "not_collected" }));
    else {
      const stampIds = e.candidateIds.filter((id) => stamps.has(id));
      verdicts.set(e.id, nothing("check", stampIds.length > 0 ? { kind: "several", stampIds } : { kind: "not_recognised" }));
    }
  }
  const second = secondCopies(entries.filter(counted).map((e) => ({ id: e.id, stampId: e.stampId, verdict: verdicts.get(e.id)! })));
  for (const [id, verdict] of second) verdicts.set(id, verdict);

  const counts: Record<LotGroup, number> = { wanted: 0, better: 0, check: 0, no: 0 };
  for (const e of entries) if (counted(e)) counts[verdicts.get(e.id)!.group] += 1;
  const linesOf = (keep: (group: LotGroup) => boolean) =>
    entries.filter((e) => counted(e) && keep(verdicts.get(e.id)!.group)).flatMap((e) => lineOf.get(e.id) ?? []);
  const everyLine = linesOf(() => true);
  const whole = worthOf(everyLine, bid.band);
  const figures = {
    needed: worthOf(linesOf((g) => g === "wanted" || g === "better"), bid.band).value,
    whole: whole.value,
    walkAway: whole.walkAway,
  };
  const said = lot.amount === null ? null : judgePrice(lot.amount, figures);

  return {
    counts,
    stamps,
    price: {
      currency: lot.currency,
      asked: lot.amount,
      ...figures,
      toCheck: worthOf(linesOf((g) => g === "check"), bid.band).value,
      withoutValue: everyLine.filter((line) => line.anchor === null).length,
      verdict: said?.verdict ?? null,
      atBest: said?.atBest ?? false,
      text: said && lotPriceText(said.verdict, said.atBest),
    },
    entries: entries.map((e) => {
      const { group, reason, reading, readingOf } = verdicts.get(e.id)!;
      const line = lineOf.get(e.id);
      return {
        id: e.id,
        group,
        reason,
        reasonText: reason && lotReasonText(reason, names),
        goal:
          reading && readingOf
            ? {
                goalId: reading.goalId,
                name: reading.goalName,
                verdict: reading.verdict,
                mark: goalLineChipText(reading),
                text: goalLineText(reading, { conditionId: readingOf.conditionId, certificateStatusId: null, formatId: null }, names).line,
              }
            : null,
        conditions: conditionsOf.get(e.id)!.map(names.condition),
        conditionIds: conditionsOf.get(e.id)!.length === conditions.length ? [] : conditionsOf.get(e.id)!,
        value: line && line.anchor !== null ? { low: line.anchor, high: line.anchorHigh ?? line.anchor } : null,
        sameAs: again.get(e.id) ?? null,
      };
    }),
  };
}
