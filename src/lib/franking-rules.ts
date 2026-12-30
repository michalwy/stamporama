// Which postage stamps to stick on a letter (#3746, the owner, 2026-12-29). Pure: the sale's card, the
// *Change stamps* window, the agent API and the tests read one rule.
//
// **Nothing here knows a country.** What a stamp is worth, its currency, whether one without a printed
// value may go abroad and which carrier services take stamps are all said by the collector.
//
// Amounts are whole cents throughout, so that nothing is ever a hair short.

/** Where a letter goes, as its carrier service says (`CarrierService.stampLetter`). */
export const STAMP_LETTERS = ["domestic", "abroad"] as const;
export type StampLetter = (typeof STAMP_LETTERS)[number];

export function isStampLetter(value: unknown): value is StampLetter {
  return STAMP_LETTERS.includes(value as StampLetter);
}

/** One kind of stamp, as the rule reads it. */
export interface FrankingStamp {
  id: string;
  /** What is on a stamp without a printed value; null on one that has it. */
  mark: string | null;
  /** What one pays now, two decimals: what is printed, or what the unprinted one is worth. */
  value: string;
  currency: string;
  /** A stamp without a printed value may go on letters abroad. */
  abroad: boolean;
  onHand: number;
}

/** So many of one stamp. */
export interface FrankingPick {
  stampId: string;
  quantity: number;
}

/** Stamps that together pay at least what is due. */
export interface FrankingChoice {
  lines: FrankingPick[];
  stamps: number;
  totalCents: number;
  overCents: number;
}

export type FrankingSuggestion =
  /** `fewer`: fewer stamps at a somewhat higher overpayment, where there is such a choice. */
  | { kind: "found"; best: FrankingChoice; fewer: FrankingChoice | null }
  /** The stamps that may be used do not add up to what is due. */
  | { kind: "short"; haveCents: number };

/** The most of one stamp a suggestion puts on a letter: no envelope takes more, and it bounds the work. */
export const MAX_OF_ONE_STAMP = 30;

/** More than any letter costs; a due amount above it is a typing slip. */
export const MAX_FRANKING_DUE_CENTS = 1_000_000;

/** How much more than the smallest overpayment *Fewer stamps* may cost: a tenth of what is due. */
const FEWER_STAMPS_EXTRA = 0.1;

export function toCents(amount: string | number): number {
  return Math.round(Number(amount) * 100);
}

export function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** What a stamp is called: its mark, or its printed value with the currency. */
export function postageStampLabel(stamp: Pick<FrankingStamp, "mark" | "value" | "currency">): string {
  return stamp.mark ?? `${stamp.value} ${stamp.currency}`;
}

/** What so many of a stamp pay: the price of a purchase line until one is given (#3764). Null in another
 *  currency than the purchase's, which nothing here converts, and while there is no value or no count. */
export function faceValueOf(
  stamp: Pick<FrankingStamp, "value" | "currency">,
  quantity: number,
  currency: string
): string | null {
  const cents = toCents(stamp.value);
  if (stamp.currency !== currency || !(cents > 0) || !(quantity > 0)) return null;
  return fromCents(cents * quantity);
}

/** The highest value first, and at one value a printed stamp before one without. */
export function comparePostageStamps(
  a: Pick<FrankingStamp, "mark" | "value" | "currency">,
  b: Pick<FrankingStamp, "mark" | "value" | "currency">
): number {
  return (
    a.currency.localeCompare(b.currency) ||
    toCents(b.value) - toCents(a.value) ||
    (a.mark ?? "").localeCompare(b.mark ?? "")
  );
}

/** Whether a stamp may be **suggested** for a letter: its currency is the one the letter is paid in, and
 *  one without a printed value goes within the country, or anywhere its switch says so. Where the letter
 *  goes is not known without a service, and then only the switch decides. */
export function mayFrank(stamp: FrankingStamp, letter: { currency: string; to: StampLetter | null }): boolean {
  if (stamp.currency !== letter.currency || toCents(stamp.value) <= 0) return false;
  return stamp.mark === null || stamp.abroad || letter.to === "domestic";
}

/** What chosen stamps add up to. A stamp not in the list counts nothing. */
export function frankingTotalCents(
  lines: readonly FrankingPick[],
  stamps: readonly Pick<FrankingStamp, "id" | "value">[]
): number {
  const value = new Map(stamps.map((s) => [s.id, toCents(s.value)]));
  return lines.reduce((sum, l) => sum + l.quantity * (value.get(l.stampId) ?? 0), 0);
}

export function stampCount(lines: readonly FrankingPick[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

/** The largest amount both are a multiple of. */
export function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * What to stick on a letter that `dueCents` is due on: **never less than due; the smallest overpayment;
 * the fewest stamps; then the stamps there are most of**, so that what runs out is spared. `fewer` is the
 * next overpayment that needs fewer stamps, up to a tenth of the due amount above the first.
 *
 * `stamps` are those that may be used ({@link mayFrank}); no more than `onHand` of each is taken.
 */
export function suggestFranking(dueCents: number, stamps: readonly FrankingStamp[]): FrankingSuggestion {
  const usable = stamps
    .map((s) => ({ id: s.id, cents: toCents(s.value), most: Math.min(s.onHand, MAX_OF_ONE_STAMP), onHand: s.onHand }))
    .filter((s) => s.cents > 0 && s.most > 0)
    .sort((a, b) => b.cents - a.cents || (a.id < b.id ? -1 : 1));
  const haveCents = usable.reduce((sum, s) => sum + s.cents * s.most, 0);
  if (dueCents <= 0) return { kind: "found", best: choiceOf([], [], 0), fewer: null };
  if (haveCents < dueCents) return { kind: "short", haveCents };

  // Counted in the largest amount every value is a multiple of. The best choice never overpays by a whole
  // stamp — that stamp would be left off — so the highest value bounds the search.
  const unit = usable.reduce((g, s) => gcd(g, s.cents), 0);
  const due = Math.ceil(dueCents / unit);
  const limit = due + usable[0].cents / unit + Math.ceil((dueCents * FEWER_STAMPS_EXTRA) / unit);

  const ways = fewestStamps(usable, unit, limit);
  const { count } = ways;
  const choiceAt = (total: number): FrankingChoice => choiceOf(ways.linesAt(total), usable, dueCents);

  let first = due;
  while (first <= limit && count[first] === Infinity) first++;
  const best = choiceAt(first);
  let fewer: FrankingChoice | null = null;
  const furthest = Math.min(limit, Math.floor((best.totalCents + dueCents * FEWER_STAMPS_EXTRA) / unit));
  for (let total = first + 1; total <= furthest && !fewer; total++) {
    if (count[total] < count[first]) fewer = choiceAt(total);
  }
  return { kind: "found", best, fewer };
}

/** The best way to each total up to `limit`, in `unit`s of cents. */
export interface WaysToPay {
  /** How many stamps the total takes; Infinity where they cannot pay it exactly. */
  count: Float64Array;
  linesAt: (total: number) => FrankingPick[];
}

/** For each total: the fewest stamps, then the smallest share of the stocks. `most` of each stamp is there,
 *  and every value is a multiple of `unit`. */
export function fewestStamps(
  stamps: readonly { id: string; cents: number; most: number; onHand: number }[],
  unit: number,
  limit: number
): WaysToPay {
  // `used[i][t]` is how many of stamp `i` the best way to total `t` takes with the stamps up to `i`.
  let count = new Float64Array(limit + 1).fill(Infinity);
  let share = new Float64Array(limit + 1).fill(Infinity);
  count[0] = 0;
  share[0] = 0;
  const used: Uint8Array[] = [];
  for (const stamp of stamps) {
    const step = stamp.cents / unit;
    const nextCount = count.slice();
    const nextShare = share.slice();
    const taken = new Uint8Array(limit + 1);
    for (let total = step; total <= limit; total++) {
      for (let n = 1; n <= stamp.most && n * step <= total; n++) {
        const before = total - n * step;
        if (count[before] === Infinity) continue;
        const c = count[before] + n;
        const s = share[before] + n / stamp.onHand;
        if (c < nextCount[total] || (c === nextCount[total] && s < nextShare[total] - 1e-9)) {
          nextCount[total] = c;
          nextShare[total] = s;
          taken[total] = n;
        }
      }
    }
    used.push(taken);
    count = nextCount;
    share = nextShare;
  }

  const linesAt = (total: number): FrankingPick[] => {
    const lines: FrankingPick[] = [];
    let left = total;
    for (let i = stamps.length - 1; i >= 0; i--) {
      const quantity = used[i][left];
      if (quantity > 0) lines.push({ stampId: stamps[i].id, quantity });
      left -= quantity * (stamps[i].cents / unit);
    }
    return lines.reverse();
  };
  return { count, linesAt };
}

function choiceOf(
  lines: FrankingPick[],
  stamps: readonly { id: string; cents: number }[],
  dueCents: number
): FrankingChoice {
  const cents = new Map(stamps.map((s) => [s.id, s.cents]));
  const totalCents = lines.reduce((sum, l) => sum + l.quantity * cents.get(l.stampId)!, 0);
  return { lines, stamps: stampCount(lines), totalCents, overCents: totalCents - dueCents };
}

/** *Fill the rest for me*: what was chosen by hand stays, and the suggestion adds what is missing from
 *  what is left of the stock. Null where that is not enough. */
export function fillFranking(
  dueCents: number,
  chosen: readonly FrankingPick[],
  stamps: readonly FrankingStamp[]
): FrankingPick[] | null {
  const have = new Map(chosen.map((l) => [l.stampId, l.quantity]));
  const rest = suggestFranking(
    dueCents - frankingTotalCents(chosen, stamps),
    stamps.map((s) => ({ ...s, onHand: s.onHand - (have.get(s.id) ?? 0) }))
  );
  if (rest.kind === "short") return null;
  for (const line of rest.best.lines) have.set(line.stampId, (have.get(line.stampId) ?? 0) + line.quantity);
  return [...have].filter(([, quantity]) => quantity > 0).map(([stampId, quantity]) => ({ stampId, quantity }));
}
