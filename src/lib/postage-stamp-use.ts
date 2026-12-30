// How fast the postage stamps go, and which have to be bought (#3747, the owner, 2026-12-29). Pure: the
// *Postage stamps* tab, the dashboard, the agent API and the tests read one rule.
//
// **A letter with no stamps recorded is not known, never one without stamps**: the collector cannot fill in
// every past letter. It counts by what they stuck on letters of the same amount, and where there is none,
// by what would be suggested if they had enough of everything. So gaps do not lower the signal.
//
// **A stamp is to be bought only for a letter the others cannot pay** (#3770, the owner, 2026-12-31): the
// letters expected are paid one after another from the stamps on hand, so 2.00 and 1.00 stand in for a 4.00
// that ran out. How many stamps may go on one letter is the collector's setting.

import {
  fewestStamps,
  gcd,
  MAX_OF_ONE_STAMP,
  mayFrank,
  suggestFranking,
  toCents,
  type FrankingPick,
  type FrankingStamp,
  type StampLetter,
} from "./franking-rules";
import { isSaleSent } from "./sale-status";

/** How far back use is read. */
export const STAMP_USE_WEEKS = 12;
/** How long what is bought should last. */
export const STAMP_BUY_WEEKS = 8;
/** What the warning can be set to; the longest is what a purchase is counted for. */
export const STAMP_WARN_WEEKS = [1, 2, 3, 4, 6, 8] as const;
/** The setting *stamps on a letter* goes from 1 to this. */
export const MAX_STAMPS_PER_LETTER = 20;

export function isStampsPerLetter(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= MAX_STAMPS_PER_LETTER;
}

/** The average is of the latest so many letters of an amount: it follows a change of habit. */
const LETTERS_AVERAGED = 10;

const DAY_MS = 86_400_000;

export function stampUseSince(now: Date): Date {
  return new Date(now.getTime() - STAMP_USE_WEEKS * 7 * DAY_MS);
}

/** When a sale's letter went: when the sale became *Sent*. One that was entered already sent went before
 *  it was entered, so it takes the date of the sale. */
export function letterSentOn(sale: {
  soldAt: Date;
  statusEvents: readonly { status: string; changedAt: Date }[];
}): Date {
  const events = [...sale.statusEvents].sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const sent = events.findIndex((e) => isSaleSent(e.status));
  return sent > 0 ? events[sent].changedAt : sale.soldAt;
}

/** A letter whose stamps are recorded. */
export interface FrankedLetter {
  at: Date;
  dueCents: number | null;
  currency: string | null;
  lines: readonly FrankingPick[];
}

/** One whose stamps are not. */
export interface UnknownLetter {
  at: Date;
  dueCents: number;
  currency: string;
  to: StampLetter | null;
}

/** A kind of stamp, and whether it is one to count on. */
export interface KeptStamp extends FrankingStamp {
  /** It is one the collector keeps, on hand or run out, and not only an old value on a letter filled in later. */
  kept: boolean;
}

export interface StampUseInput {
  stamps: readonly KeptStamp[];
  /** Every letter with its stamps recorded, of any age. */
  franked: readonly FrankedLetter[];
  unknown: readonly UnknownLetter[];
  since: Date;
}

/** How many of each stamp went since then, by its id. A letter whose stamps are not known adds parts of a
 *  stamp, so these are not whole numbers. */
export function stampsUsed({ stamps, franked, unknown, since }: StampUseInput): Map<string, number> {
  const used = new Map<string, number>();
  const add = (stampId: string, quantity: number) => used.set(stampId, (used.get(stampId) ?? 0) + quantity);

  for (const letter of franked) {
    if (letter.at >= since) for (const line of letter.lines) add(line.stampId, line.quantity);
  }

  const amount = (dueCents: number, currency: string) => `${dueCents} ${currency}`;
  const alike = new Map<string, FrankedLetter[]>();
  for (const letter of [...franked].sort((a, b) => b.at.getTime() - a.at.getTime())) {
    if (letter.dueCents === null || letter.currency === null) continue;
    const key = amount(letter.dueCents, letter.currency);
    const letters = alike.get(key) ?? [];
    if (letters.length < LETTERS_AVERAGED) alike.set(key, [...letters, letter]);
  }

  const plenty = plentyOf(stamps);
  const suggested = new Map<string, readonly FrankingPick[]>();
  const suggestionFor = (letter: UnknownLetter): readonly FrankingPick[] => {
    const key = `${amount(letter.dueCents, letter.currency)} ${letter.to}`;
    let lines = suggested.get(key);
    if (!lines) {
      const suggestion = suggestFranking(letter.dueCents, plenty.filter((s) => mayFrank(s, letter)));
      lines = suggestion.kind === "found" ? suggestion.best.lines : [];
      suggested.set(key, lines);
    }
    return lines;
  };

  for (const letter of unknown) {
    if (letter.at < since) continue;
    const letters = alike.get(amount(letter.dueCents, letter.currency));
    if (letters) {
      for (const { lines } of letters) for (const line of lines) add(line.stampId, line.quantity / letters.length);
    } else {
      for (const line of suggestionFor(letter)) add(line.stampId, line.quantity);
    }
  }
  return used;
}

function plentyOf(stamps: readonly KeptStamp[]): FrankingStamp[] {
  return stamps.filter((s) => s.kept).map((s) => ({ ...s, onHand: MAX_OF_ONE_STAMP }));
}

/** So many letters alike in the last {@link STAMP_USE_WEEKS} weeks. */
export interface RecentLetters {
  dueCents: number;
  currency: string;
  to: StampLetter | null;
  count: number;
}

/** How many of a stamp have to be bought, and in how many weeks the first letter needs one. */
export interface StampNeed {
  toBuy: number;
  fromWeek: number;
}

/**
 * Which stamps have to be bought for the letters of the next {@link STAMP_BUY_WEEKS} weeks, by their ids.
 *
 * Each amount goes on at its pace, the next letter of it now. They are paid in that order from what is left on
 * hand, by the suggestion the sale's card makes. One it cannot pay as exactly as the kinds kept allow, or
 * only with more than `mostOnLetter` stamps, takes **the fewest stamps bought**, beside those still there.
 */
export function stampsToBuy({
  stamps,
  letters,
  mostOnLetter,
}: {
  stamps: readonly KeptStamp[];
  letters: readonly RecentLetters[];
  mostOnLetter: number;
}): Map<string, StampNeed> {
  const left = new Map(stamps.map((s) => [s.id, s.onHand]));
  const plenty = plentyOf(stamps);
  const needs = new Map<string, StampNeed>();

  const expected = letters
    .flatMap((letter) => {
      const usable = plenty.filter((s) => mayFrank(s, letter));
      const ideal = suggestFranking(letter.dueCents, usable);
      // No stamps of the kinds kept can pay it, so there is none of them to buy for it.
      if (ideal.kind === "short") return [];
      const each = { usable, dueCents: letter.dueCents, count: letter.count, ideal: ideal.best };
      const times = Math.ceil((letter.count * STAMP_BUY_WEEKS) / STAMP_USE_WEEKS);
      return Array.from({ length: times }, (_, i) => ({ ...each, week: (i * STAMP_USE_WEEKS) / letter.count }));
    })
    .sort((a, b) => a.week - b.week || b.count - a.count || b.dueCents - a.dueCents);

  for (const { usable, dueCents, ideal, week } of expected) {
    const onHand = usable.map((s) => ({ ...s, onHand: left.get(s.id)! }));
    // An amount the kinds kept pay only with more stamps than the setting is not a reason to buy for ever.
    const most = Math.max(mostOnLetter, ideal.stamps);
    const own = suggestFranking(dueCents, onHand);
    let lines: readonly FrankingPick[];
    if (own.kind === "found" && own.best.overCents <= ideal.overCents && own.best.stamps <= most) {
      lines = own.best.lines;
    } else {
      const choice = withFewestBought(ideal.totalCents, onHand, most);
      lines = choice.own;
      for (const { stampId, quantity } of choice.bought) {
        const need = needs.get(stampId);
        needs.set(stampId, { toBuy: (need?.toBuy ?? 0) + quantity, fromWeek: need?.fromWeek ?? week });
      }
    }
    for (const line of lines) left.set(line.stampId, left.get(line.stampId)! - line.quantity);
  }
  return needs;
}

/** `totalCents` paid exactly with at most `most` stamps: the fewest bought, then the fewest stamps, then the
 *  highest values bought. The kinds have to be able to pay it with `most` stamps if all are bought. */
function withFewestBought(
  totalCents: number,
  stamps: readonly FrankingStamp[],
  most: number
): { own: FrankingPick[]; bought: FrankingPick[] } {
  const kinds = stamps
    .map((s) => ({ id: s.id, cents: toCents(s.value), most: Math.min(s.onHand, MAX_OF_ONE_STAMP), onHand: s.onHand }))
    .sort((a, b) => b.cents - a.cents || (a.id < b.id ? -1 : 1));
  const unit = kinds.reduce((g, s) => gcd(g, s.cents), 0);
  const total = totalCents / unit;
  const own = fewestStamps(kinds.filter((s) => s.most > 0), unit, total);

  // `last[n][t]`: the kind bought last on the way to `t` with exactly `n` bought, -1 where there is no way.
  const last: Int32Array[] = [];
  for (let bought = 1; bought <= most; bought++) {
    const reached = new Int32Array(total + 1).fill(-1);
    let best = -1;
    for (let paid = 1; paid <= total; paid++) {
      reached[paid] = kinds.findIndex(({ cents }) => {
        const before = paid - cents / unit;
        return bought === 1 ? before === 0 : before > 0 && last[bought - 2][before] !== -1;
      });
      if (reached[paid] === -1 || own.count[total - paid] + bought > most) continue;
      if (best === -1 || own.count[total - paid] <= own.count[total - best]) best = paid;
    }
    last.push(reached);
    if (best === -1) continue;

    const picks = new Map<string, number>();
    for (let n = bought, paid = best; n > 0; n--) {
      const kind = kinds[last[n - 1][paid]];
      picks.set(kind.id, (picks.get(kind.id) ?? 0) + 1);
      paid -= kind.cents / unit;
    }
    return { own: own.linesAt(total - best), bought: [...picks].map(([stampId, quantity]) => ({ stampId, quantity })) };
  }
  return { own: [], bought: [] };
}

/** What one stamp's stock comes to. */
export interface StampOutlook {
  /** In {@link STAMP_USE_WEEKS} weeks, to the nearest whole stamp. */
  went: number;
  /** At the pace it goes, or until a letter needs one that is not there, where that is sooner. Null for one
   *  that is neither used nor needed. */
  lastsWeeks: number | null;
  /** Such a letter comes within the weeks of the warning. */
  runningLow: boolean;
  /** For the letters of the next {@link STAMP_BUY_WEEKS} weeks; 0 where the stamps on hand pay them. */
  toBuy: number;
}

// Thirds of a stamp added up are a hair off a whole one.
const HAIR = 1e-6;

export function stampOutlook(onHand: number, used: number, need: StampNeed | undefined, warnWeeks: number): StampOutlook {
  const isUsed = used > HAIR;
  const pace = isUsed ? (onHand * STAMP_USE_WEEKS) / used : null;
  return {
    went: isUsed ? Math.max(1, Math.round(used)) : 0,
    lastsWeeks: need ? Math.min(pace ?? need.fromWeek, need.fromWeek) : pace,
    runningLow: need !== undefined && need.fromWeek < warnWeeks - HAIR,
    toBuy: need?.toBuy ?? 0,
  };
}

/** How long the stock lasts, in words. */
export function lastsText({ onHand, lastsWeeks }: Pick<StampOutlook, "lastsWeeks"> & { onHand: number }): string {
  if (lastsWeeks === null) return "not used";
  if (onHand === 0) return "none left";
  const weeks = Math.floor(lastsWeeks + HAIR);
  if (weeks < 1) return "less than a week";
  if (weeks > 52) return "over a year";
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}
