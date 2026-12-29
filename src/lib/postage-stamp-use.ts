// How fast the postage stamps go, and which have to be bought (#3747, the owner, 2026-12-29). Pure: the
// *Postage stamps* tab, the dashboard, the agent API and the tests read one rule.
//
// **A letter with no stamps recorded is not known, never one without stamps**: the collector cannot fill in
// every past letter. It counts by what they stuck on letters of the same amount, and where there is none,
// by what would be suggested if they had enough of everything. So gaps do not lower the signal.

import { MAX_OF_ONE_STAMP, mayFrank, suggestFranking, type FrankingPick, type FrankingStamp, type StampLetter } from "./franking-rules";
import { isSaleSent } from "./sale-status";

/** How far back use is read. */
export const STAMP_USE_WEEKS = 12;
/** How long what is bought should last. */
export const STAMP_BUY_WEEKS = 8;
/** What the warning can be set to; the longest is what a purchase is counted for, so a stamp running low
 *  always has something to buy. */
export const STAMP_WARN_WEEKS = [1, 2, 3, 4, 6, 8] as const;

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

export interface StampUseInput {
  stamps: readonly (FrankingStamp & {
    /** It is one the collector keeps, on hand or run out, and not only an old value on a letter filled in later. */
    kept: boolean;
  })[];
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

  const plenty = stamps.filter((s) => s.kept).map((s) => ({ ...s, onHand: MAX_OF_ONE_STAMP }));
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

/** What one stamp's stock comes to at the pace it goes. */
export interface StampOutlook {
  /** In {@link STAMP_USE_WEEKS} weeks, to the nearest whole stamp. */
  went: number;
  /** Null for one that is not used. */
  lastsWeeks: number | null;
  runningLow: boolean;
  /** To last {@link STAMP_BUY_WEEKS} weeks; 0 where there are enough. */
  toBuy: number;
}

// Thirds of a stamp added up are a hair off a whole one.
const HAIR = 1e-6;

export function stampOutlook(onHand: number, used: number, warnWeeks: number): StampOutlook {
  if (used <= HAIR) return { went: 0, lastsWeeks: null, runningLow: false, toBuy: 0 };
  const lastsWeeks = (onHand * STAMP_USE_WEEKS) / used;
  return {
    went: Math.max(1, Math.round(used)),
    lastsWeeks,
    runningLow: lastsWeeks < warnWeeks - HAIR,
    toBuy: Math.max(0, Math.ceil((used * STAMP_BUY_WEEKS) / STAMP_USE_WEEKS - onHand - HAIR)),
  };
}

/** How long the stock lasts, in words. */
export function lastsText(outlook: Pick<StampOutlook, "lastsWeeks">): string {
  const { lastsWeeks } = outlook;
  if (lastsWeeks === null) return "not used";
  if (lastsWeeks === 0) return "none left";
  const weeks = Math.floor(lastsWeeks + HAIR);
  if (weeks < 1) return "less than a week";
  if (weeks > 52) return "over a year";
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}
