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
import { costOfOldest, stampsCost, stampsCostBase, type StampsOnHand } from "../postage-stock";
import { formatUnitCost } from "../supply-stock";
import { invalidRequest } from "./errors";
import { assertUnits, resolveNamedRow, type NamedRow } from "./shipping-reads";

interface StampRow {
  readonly id: string;
  readonly mark: string | null;
  readonly value: string;
  readonly currency: string;
}

export interface AgentPostageBatch {
  readonly purchaseId: string | null;
  readonly purchaseNo: number | null;
  readonly from: string | null;
  readonly date: string;
  readonly left: number;
  readonly onLetters: number;
  /** What one cost with its share of the shipping, in `costCurrency`; null without a purchase, and where the
   *  purchase has no exchange rate. */
  readonly unitCost: string | null;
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
  /** What those on hand cost the collector, in `costCurrency`: those without a purchase at what they pay.
   *  Null where a part of it has no exchange rate. */
  readonly costOnHand: string | null;
  readonly costCurrency: string;
  /** Of those on hand, how many came without a purchase. */
  readonly withoutPurchase: number;
  /** Those left of each purchase, or added on a day without one, oldest first, as letters take them. */
  readonly batches: readonly AgentPostageBatch[];
  /** How many went in the last twelve weeks, letters with nothing recorded estimated. */
  readonly usedIn12Weeks: number;
  /** How long those on hand last at that pace, or until a letter needs one that is not there, one decimal;
   *  null for one neither used nor needed. */
  readonly lastsWeeks: number | null;
  readonly runningLow: boolean;
  /** How many to buy for the letters of the next eight weeks that the other stamps cannot pay (#3770). */
  readonly buyFor8Weeks: number;
}

export function agentPostageStamp(
  stamp: StampRow &
    StampOutlook & {
      readonly abroad: boolean;
      readonly onHand: number;
      readonly service: { readonly label: string } | null;
      readonly costOnHand: string | null;
      readonly withoutPurchase: number;
      readonly batches: readonly {
        readonly purchase: { readonly id: string; readonly purchaseNo: number; readonly name: string | null } | null;
        readonly on: string;
        readonly left: number;
        readonly onLetters: number;
        readonly unitCostBase: number | null;
      }[];
    },
  baseCurrency: string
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
    costOnHand: stamp.costOnHand,
    costCurrency: baseCurrency,
    withoutPurchase: stamp.withoutPurchase,
    batches: stamp.batches
      .filter((b) => b.left > 0)
      .map((b) => ({
        purchaseId: b.purchase?.id ?? null,
        purchaseNo: b.purchase?.purchaseNo ?? null,
        from: b.purchase?.name ?? null,
        date: b.on,
        left: b.left,
        onLetters: b.onLetters,
        unitCost: b.unitCostBase === null ? null : formatUnitCost(b.unitCostBase),
      })),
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
  /** What they cost the collector, in `costCurrency`: the figure the sale's net counts. Null where the sale's
   *  postage is not these stamps'. */
  readonly cost: string | null;
  readonly costCurrency: string | null;
  /** How many of them `cost` leaves out, having no exchange rate. */
  readonly stampsWithoutCost: number;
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
    readonly cost: { readonly base: string; readonly unratedStamps: number } | null;
  } | null,
  baseCurrency: string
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
    cost: franking.cost?.base ?? null,
    costCurrency: franking.cost && baseCurrency,
    stampsWithoutCost: franking.cost?.unratedStamps ?? 0,
  };
}

// ── A suggestion ─────────────────────────────────────────────────────────────

export interface AgentFrankingChoice {
  readonly stamps: readonly AgentStampLine[];
  readonly count: number;
  readonly total: string;
  readonly over: string;
  /** What they would cost the collector, in `costCurrency`, the oldest going first; null where not known. */
  readonly cost: string | null;
  readonly costCurrency: string;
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
  stamps: readonly (StampRow & StampsOnHand)[],
  baseCurrency: string
): AgentFrankingSuggestion {
  if (suggestion.kind === "short") {
    return {
      suggested: null,
      fewerStamps: null,
      short: { have: fromCents(suggestion.haveCents), missing: fromCents(dueCents - suggestion.haveCents) },
    };
  }
  const byId = new Map(stamps.map((s) => [s.id, s]));
  const costOf = (c: FrankingChoice): string | null => {
    const chosen = c.lines.flatMap(({ stampId, quantity }) => {
      const stamp = byId.get(stampId);
      return stamp ? [{ stamp, cost: costOfOldest(stamp, quantity) }] : [];
    });
    return stampsCostBase(
      stampsCost(chosen.map((s) => s.cost)),
      chosen.every((s) => s.stamp.currency === baseCurrency) ? 1 : null
    );
  };
  const choice = (c: FrankingChoice): AgentFrankingChoice => ({
    stamps: c.lines.flatMap(({ stampId, quantity }) => {
      const stamp = byId.get(stampId);
      return stamp ? [{ stampId, stamp: postageStampLabel(stamp), value: stamp.value, quantity }] : [];
    }),
    count: c.stamps,
    total: fromCents(c.totalCents),
    over: fromCents(c.overCents),
    cost: costOf(c),
    costCurrency: baseCurrency,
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

/** A printed value as it is typed. */
export const AMOUNT = /^\d+(\.\d{1,2})?$/;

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
