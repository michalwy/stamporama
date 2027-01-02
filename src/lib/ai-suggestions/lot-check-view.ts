// A lot check as its screens draw it (#3816, #3817; ADR-0089 §18): how its stamps are numbered, in which
// order and under which heading they stand, and the words of its figures. Pure, and the same on the phone and
// at the desk; the verdicts themselves are `lot-check-verdict.ts`'s.

import { roundAmount } from "../decimal-input";
import type { LotCheckStampView, LotCheckSummary, LotCheckView } from "./lot-check";
import { LOT_GROUPS, judgePrice, lotPriceText, type LotGroup, type LotPriceVerdict, type ValueRange } from "./lot-check-verdict";

/** The same stamp on another photo of the lot: counted once. */
export interface SeenAgain {
  entryId: string;
  /** Its number, and the photo it is on. */
  number: number;
  photo: number;
}

export interface LotRow {
  entry: LotCheckStampView;
  /** Its number in the lot, which is the one on the photo: on from photo to photo, so none is there twice. */
  number: number;
  photo: number;
  again: SeenAgain[];
}

export interface LotRows {
  /** What counts, by group, in the order of the photos. */
  groups: Record<LotGroup, LotRow[]>;
  leftOut: LotRow[];
  /** Every stamp's number, the ones counted elsewhere included. */
  numberOf: ReadonlyMap<string, number>;
}

/** The lot's stamps as its list shows them. One seen again stands on the row it is counted in. */
export function lotRows(view: Pick<LotCheckView, "photos" | "stamps">): LotRows {
  const photoNo = new Map(view.photos.map((p, i) => [p.id, i + 1]));
  const order = [...view.stamps].sort(
    (a, b) => (photoNo.get(a.checkPhotoId) ?? 0) - (photoNo.get(b.checkPhotoId) ?? 0) || a.position - b.position
  );
  const numberOf = new Map(order.map((e, i) => [e.id, i + 1]));
  const again = new Map<string, SeenAgain[]>();
  for (const e of order) {
    if (e.sameAs === null || e.leftOut) continue;
    const seen = { entryId: e.id, number: numberOf.get(e.id)!, photo: photoNo.get(e.checkPhotoId) ?? 0 };
    again.set(e.sameAs, [...(again.get(e.sameAs) ?? []), seen]);
  }
  const groups = Object.fromEntries(LOT_GROUPS.map((g) => [g, [] as LotRow[]])) as Record<LotGroup, LotRow[]>;
  const leftOut: LotRow[] = [];
  for (const entry of order) {
    if (entry.sameAs !== null && !entry.leftOut) continue;
    const row: LotRow = {
      entry,
      number: numberOf.get(entry.id)!,
      photo: photoNo.get(entry.checkPhotoId) ?? 0,
      again: again.get(entry.id) ?? [],
    };
    (entry.leftOut ? leftOut : groups[entry.group]).push(row);
  }
  return { groups, leftOut, numberOf };
}

/** Why a stamp is not needed, as the heading its like are folded under. */
export function notNeededLabel(entry: Pick<LotCheckStampView, "reason" | "goal">): string {
  if (entry.reason?.kind === "second_copy") return "A second copy in this lot";
  if (entry.reason?.kind === "not_collected") return "Not an area you have";
  if (!entry.goal) return "None of your goals asks for it";
  const { verdict } = entry.goal;
  return verdict === "not_compared" || verdict === "not_collected" ? "Your goal does not compare it" : "You already have it";
}

/** The stamps not needed, folded by why, the largest fold first. */
export function notNeededFolds(rows: readonly LotRow[]): { label: string; rows: LotRow[] }[] {
  const folds = new Map<string, LotRow[]>();
  for (const row of rows) {
    const label = notNeededLabel(row.entry);
    folds.set(label, [...(folds.get(label) ?? []), row]);
  }
  return [...folds].map(([label, of]) => ({ label, rows: of })).sort((a, b) => b.rows.length - a.rows.length);
}

/** `10 gr · Józef Piłsudski`, or what was read off the photo where the catalogue has no such stamp. */
export function lotStampTitle(entry: Pick<LotCheckStampView, "stamp" | "seen">): string {
  const { stamp, seen } = entry;
  if (!stamp) return seen || "A stamp that could not be read";
  return [stamp.value, stamp.name ?? stamp.issue].filter(Boolean).join(" · ") || stamp.numbers[0] || `#${stamp.stampNo}`;
}

/** An estimate says no more than it knows: whole amounts from twenty on, and no `.00`. */
function estimate(value: number): string {
  return value >= 20 ? String(Math.round(value)) : roundAmount(value).replace(/\.00$/, "");
}

/** `60 to 95 PLN`, or the one figure where both ends are the same. */
export function lotRangeText(range: ValueRange, currency: string): string {
  const [low, high] = [estimate(range.low), estimate(range.high)];
  return low === high ? `${low} ${currency}` : `${low} to ${high} ${currency}`;
}

const stampsText = (n: number) => `${n} ${n === 1 ? "stamp" : "stamps"}`;

export interface PriceSaid {
  verdict: LotPriceVerdict;
  /** The verdict, and below it what it rests on. */
  title: string;
  detail: string;
}

/** What the price typed comes to, worked out as it is typed; null until there is one. */
export function priceSaid(asked: number | null, view: Pick<LotCheckView, "price" | "counts">): PriceSaid | null {
  if (asked === null) return null;
  const { price, counts } = view;
  const { verdict, atBest } = judgePrice(asked, price);
  const needed = counts.wanted + counts.better;
  const all = needed + counts.check + counts.no;
  const detail: Record<LotPriceVerdict, string> = {
    collection: `${stampsText(needed)} you need ${needed === 1 ? "covers" : "cover"} it${all > needed ? "; the rest comes on top" : ""}.`,
    with_rest:
      needed === 0
        ? all === 1
          ? "It is not needed for sure, and worth the price."
          : `Nothing in it is needed for sure; all ${all} together are worth it.`
        : `Too dear for the ${stampsText(needed)} you need, fair for all ${all}.`,
    stretch: `More than all ${all} are worth, within what you let yourself pay.`,
    too_dear: `More than you would pay for all ${all}.`,
    unknown: "Neither your catalogue nor your results price these stamps.",
  };
  return { verdict, title: lotPriceText(verdict, atBest), detail: detail[verdict] };
}

/** One earlier check in one line: `22 stamps on 2 photos · 120.00 PLN · 2027-01-02`. */
export function lotCheckLine(check: Pick<LotCheckSummary, "stamps" | "photos" | "reading" | "asked" | "currency" | "purchaseId" | "createdAt">): string {
  const on = check.photos === 1 ? "one photo" : `${check.photos} photos`;
  return [
    check.reading ? `Reading ${on}` : `${stampsText(check.stamps)} on ${on}`,
    check.asked === null ? null : `${check.asked} ${check.currency}`,
    check.purchaseId ? "bought" : null,
    check.createdAt.slice(0, 10),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A lot that is being bought, as the purchase's form starts out with it. */
export interface BoughtLot {
  checkId: string;
  /** What was asked, as typed into the form; empty when no price was given. */
  amount: string;
  currency: string;
  /** What was recognised, what is needed first, each stamp once. */
  stamps: { stampId: string; title: string; numbers: string }[];
  /** Recognised stamps past the number a purchase notes. */
  more: number;
  /** The stored pictures, which become the purchase's. */
  photoIds: string[];
}

export function boughtLot(view: LotCheckView, limit: number): BoughtLot {
  const { groups } = lotRows(view);
  const stamps = new Map<string, BoughtLot["stamps"][number]>();
  for (const { entry } of LOT_GROUPS.flatMap((g) => groups[g])) {
    if (!entry.stamp || stamps.has(entry.stamp.stampId)) continue;
    stamps.set(entry.stamp.stampId, {
      stampId: entry.stamp.stampId,
      title: lotStampTitle(entry),
      numbers: [entry.stamp.numbers.join(" · "), entry.stamp.year].filter(Boolean).join(" · "),
    });
  }
  return {
    checkId: view.id,
    amount: view.price.asked?.toFixed(2) ?? "",
    currency: view.price.currency,
    stamps: [...stamps.values()].slice(0, limit),
    more: Math.max(0, stamps.size - limit),
    photoIds: view.photos.flatMap((p) => p.photoId ?? []),
  };
}

/** One line of an auction lot: a stamp of the checked lot, with the others that are the same in the same condition. */
export interface CheckedLotLine {
  stampId: string;
  /** Empty when the photo did not say. */
  conditionIds: string[];
  quantity: number;
  title: string;
  numbers: string[];
}

/** What a checked lot holds, as an auction lot's lines. `unknown` counts the stamps no line can be made of. */
export function checkedLotLines(view: LotCheckView): { lines: CheckedLotLine[]; unknown: number } {
  const { groups } = lotRows(view);
  const lines = new Map<string, CheckedLotLine>();
  let unknown = 0;
  for (const { entry } of LOT_GROUPS.flatMap((g) => groups[g])) {
    const { stamp, conditionIds } = entry;
    if (!stamp) {
      unknown += 1;
      continue;
    }
    const key = [stamp.stampId, ...conditionIds].join(" ");
    const line = lines.get(key);
    if (line) line.quantity += 1;
    else lines.set(key, { stampId: stamp.stampId, conditionIds, quantity: 1, title: lotStampTitle(entry), numbers: stamp.numbers });
  }
  return { lines: [...lines.values()], unknown };
}
