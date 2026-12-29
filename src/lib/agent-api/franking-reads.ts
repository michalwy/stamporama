// Postage stamps for franking letters through the agent API (#3746, #3747): the pure half — what an agent is told
// about a stamp, a suggestion and the stamps on a letter, and the small grammar it writes stamps in.
//
// Typed structurally, so it unit-tests without Prisma.

import {
  fromCents,
  postageStampLabel,
  toCents,
  type FrankingChoice,
  type FrankingPick,
  type FrankingSuggestion,
} from "../franking-rules";
import type { StampOutlook } from "../postage-stamp-use";
import { invalidRequest } from "./errors";
import { assertUnits, resolveNamedRow, type NamedRow } from "./shipping-reads";

interface StampRow {
  readonly id: string;
  readonly mark: string | null;
  readonly value: string;
  readonly currency: string;
}

/** A kind of postage stamp as `list_postage_stamps` lists it. */
export interface AgentPostageStamp {
  readonly stampId: string;
  /** What it is called: the printed value with its currency, or what is printed on it instead. */
  readonly stamp: string;
  readonly printedValue: boolean;
  /** What one pays now. */
  readonly value: string;
  readonly currency: string;
  /** The carrier service whose rate one without a printed value is worth, or null. */
  readonly worthOfService: string | null;
  /** Whether one without a printed value is suggested on letters abroad; null on a printed one, which always is. */
  readonly abroad: boolean | null;
  readonly onHand: number;
  readonly worthOnHand: string;
  /** How many went in the last twelve weeks, letters with nothing recorded estimated. */
  readonly usedIn12Weeks: number;
  /** How long those on hand last at that pace, one decimal; null for one that is not used. */
  readonly lastsWeeks: number | null;
  readonly runningLow: boolean;
  /** How many to buy so that they last eight weeks. */
  readonly buyFor8Weeks: number;
}

export function agentPostageStamp(
  stamp: StampRow &
    StampOutlook & { readonly abroad: boolean; readonly onHand: number; readonly service: { readonly label: string } | null }
): AgentPostageStamp {
  return {
    stampId: stamp.id,
    stamp: postageStampLabel(stamp),
    printedValue: stamp.mark === null,
    value: stamp.value,
    currency: stamp.currency,
    worthOfService: stamp.service?.label ?? null,
    abroad: stamp.mark === null ? null : stamp.abroad,
    onHand: stamp.onHand,
    worthOnHand: fromCents(toCents(stamp.value) * stamp.onHand),
    usedIn12Weeks: stamp.went,
    lastsWeeks: stamp.lastsWeeks === null ? null : Math.round(stamp.lastsWeeks * 10) / 10,
    runningLow: stamp.runningLow,
    buyFor8Weeks: stamp.toBuy,
  };
}

// ── Stamps on a letter ───────────────────────────────────────────────────────

export interface AgentStampLine {
  readonly stampId: string;
  readonly stamp: string;
  readonly value: string;
  readonly quantity: number;
}

/** What is known of the stamps on a letter, by `SaleFranking.kind`. */
const RECORDED = { stock: "from stock", past: "filled in afterwards", unknown: "not known" } as const;

/** The stamps stuck on a sale's letter, as `get_sale` and `record_franking` answer them. */
export interface AgentFranking {
  readonly recorded: (typeof RECORDED)[keyof typeof RECORDED];
  readonly stamps: readonly AgentStampLine[];
  readonly count: number;
  /** What they are worth together, which became the sale's postage where they came from stock; null where
   *  they are not known. */
  readonly total: string | null;
  readonly currency: string | null;
  readonly due: string | null;
  readonly over: string | null;
}

export function agentFranking(
  franking: {
    readonly kind: string;
    readonly lines: readonly (Omit<StampRow, "id"> & { readonly stampId: string; readonly quantity: number })[];
    readonly stamps: number;
    readonly total: string;
    readonly currency: string | null;
    readonly due: string | null;
    readonly over: string | null;
  } | null
): AgentFranking | null {
  if (!franking) return null;
  const known = franking.kind !== "unknown";
  return {
    recorded: RECORDED[franking.kind as keyof typeof RECORDED],
    stamps: franking.lines.map((line) => ({
      stampId: line.stampId,
      stamp: postageStampLabel(line),
      value: line.value,
      quantity: line.quantity,
    })),
    count: franking.stamps,
    total: known ? franking.total : null,
    currency: franking.currency,
    due: franking.due,
    over: known ? franking.over : null,
  };
}

// ── A suggestion ─────────────────────────────────────────────────────────────

export interface AgentFrankingChoice {
  readonly stamps: readonly AgentStampLine[];
  readonly count: number;
  readonly total: string;
  readonly over: string;
}

export interface AgentFrankingSuggestion {
  /** The stamps to stick on, or null where those on hand do not reach what is due. */
  readonly suggested: AgentFrankingChoice | null;
  /** Fewer stamps for a somewhat higher overpayment, where there is such a choice. */
  readonly fewerStamps: AgentFrankingChoice | null;
  /** What is missing, where the stamps that may be used do not reach what is due. */
  readonly short: { readonly have: string; readonly missing: string } | null;
}

export function agentSuggestion(
  suggestion: FrankingSuggestion,
  dueCents: number,
  stamps: readonly StampRow[]
): AgentFrankingSuggestion {
  if (suggestion.kind === "short") {
    return {
      suggested: null,
      fewerStamps: null,
      short: { have: fromCents(suggestion.haveCents), missing: fromCents(dueCents - suggestion.haveCents) },
    };
  }
  const byId = new Map(stamps.map((s) => [s.id, s]));
  const choice = (c: FrankingChoice): AgentFrankingChoice => ({
    stamps: c.lines.flatMap(({ stampId, quantity }) => {
      const stamp = byId.get(stampId);
      return stamp ? [{ stampId, stamp: postageStampLabel(stamp), value: stamp.value, quantity }] : [];
    }),
    count: c.stamps,
    total: fromCents(c.totalCents),
    over: fromCents(c.overCents),
  });
  return { suggested: choice(suggestion.best), fewerStamps: suggestion.fewer && choice(suggestion.fewer), short: null };
}

// ── Naming stamps ────────────────────────────────────────────────────────────

const ENTRY = /^(.*\S)\s*:\s*(\d+)\s*$/;

function entryOf(text: string, parameter: string): { stamp: string; quantity: number } {
  const match = ENTRY.exec(text.trim());
  if (!match) {
    throw invalidRequest(
      `"${text}" in "${parameter}" is not a stamp and a quantity. Write each as "stamp: quantity": "5.00: 2", "A: 1".`
    );
  }
  return { stamp: match[1].trim(), quantity: Number(match[2]) };
}

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** Stamps to add: a number is a printed value, anything else what is on a stamp without one. */
export function parseStampsToAdd(
  texts: readonly string[]
): ({ kind: "printed"; value: string; count: number } | { kind: "mark"; mark: string; count: number })[] {
  return texts.map((text) => {
    const { stamp, quantity } = entryOf(text, "stamps");
    const count = assertUnits(quantity, "stamps");
    return AMOUNT.test(stamp)
      ? { kind: "printed", value: Number(stamp).toFixed(2), count }
      : { kind: "mark", mark: stamp, count };
  });
}

/** A stamp answers to its mark, or to its value with and without the currency: "5.00 PLN", "5.00", "5". */
export function stampRows(stamps: readonly StampRow[]): NamedRow[] {
  return stamps.map((stamp) => ({
    id: stamp.id,
    names: [
      ...new Set(
        stamp.mark === null
          ? [postageStampLabel(stamp), stamp.value, String(Number(stamp.value)), `${Number(stamp.value)} ${stamp.currency}`]
          : [stamp.mark]
      ),
    ],
  }));
}

/** The stamps on a letter as the agent wrote them, each named or by its id. */
export function parseStampsOnLetter(texts: readonly string[], stamps: readonly StampRow[]): FrankingPick[] {
  const rows = stampRows(stamps);
  return texts.map((text) => {
    const { stamp, quantity } = entryOf(text, "stamps");
    return {
      stampId: resolveNamedRow(stamp, rows, { what: "postage stamp", parameter: "stamps", listedBy: "list_postage_stamps" }),
      quantity: assertUnits(quantity, "stamps"),
    };
  });
}
