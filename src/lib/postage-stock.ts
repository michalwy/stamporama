import { fromCents, toCents } from "./franking-rules";
import { fifoOrder } from "./supply-stock";

// The batches of one kind of postage stamp (#3753, ADR-0105): which stamps leave the stock first, and what
// those on a letter cost. Pure, so that the order and the money are unit-tested.
//
// A batch is a purchase's postage line, or stamps added without a purchase. **What is on hand and in no
// batch is `loose`**: stamps without a purchase, older than any batch. That is all there was before batches
// were kept, and whatever the release before them still adds or takes back.
//
// A stamp from a purchase costs what was paid for it. One without costs its face value. What a stamp *pays*
// on a letter is always its face value (`franking-rules.ts`), whatever it cost.

export interface PostageBatch {
  id: string;
  /** From a purchase's postage line. */
  bought: boolean;
  /** yyyy-mm-dd: the purchase's date, or the day the stamps were added. What "oldest" means. */
  boughtOn: string;
  /** ISO; the order of two batches of one day. */
  createdAt: string;
  /** What the stock had or has of it: those on letters and those left. */
  quantity: number;
  /** Those on letters. */
  used: number;
}

export interface PostageStock {
  /** On hand and in no batch. */
  loose: number;
  /** Oldest first. */
  batches: PostageBatch[];
}

export function leftOf(batch: Pick<PostageBatch, "quantity" | "used">): number {
  return Math.max(0, batch.quantity - batch.used);
}

/** How many are on hand without a purchase: what a postage line *already counted* can take over. */
export function withoutPurchase(stock: PostageStock): number {
  return stock.loose + stock.batches.reduce((sum, b) => sum + (b.bought ? 0 : leftOf(b)), 0);
}

/**
 * The stock as `onHand` says it. Where the batches hold more than is on hand (only the release before them
 * leaves it so), what is missing went by the rule of a corrected count ({@link lowerStock}).
 */
export function postageStock(onHand: number, batches: readonly PostageBatch[]): PostageStock {
  const ordered = fifoOrder(batches);
  const loose = onHand - ordered.reduce((sum, b) => sum + leftOf(b), 0);
  const stock = { loose: Math.max(0, loose), batches: ordered };
  return loose < 0 ? lowerStock(stock, -loose) : stock;
}

/**
 * Take `count` stamps out of stock that went on no letter: those **without a purchase first**, then the
 * oldest bought. With `boughtToo` off only the first, for stamps a postage line takes over.
 */
export function lowerStock(stock: PostageStock, count: number, { boughtToo = true } = {}): PostageStock {
  let missing = count;
  const give = (has: number) => {
    const n = Math.min(missing, has);
    missing -= n;
    return n;
  };
  const loose = stock.loose - give(stock.loose);
  const lowered = new Map<string, number>();
  for (const bought of boughtToo ? [false, true] : [false]) {
    for (const batch of stock.batches) {
      if (batch.bought === bought) lowered.set(batch.id, give(leftOf(batch)));
    }
  }
  return { loose, batches: stock.batches.map((b) => ({ ...b, quantity: b.quantity - (lowered.get(b.id) ?? 0) })) };
}

/** The stamps of a letter, **oldest first**: how many from each batch, null for those in none. No more than
 *  are on hand. */
export function takeOldest(stock: PostageStock, count: number): { batchId: string | null; quantity: number }[] {
  let missing = count;
  const takes: { batchId: string | null; quantity: number }[] = [];
  for (const { batchId, has } of [
    { batchId: null, has: stock.loose },
    ...stock.batches.map((b) => ({ batchId: b.id, has: leftOf(b) })),
  ]) {
    const quantity = Math.min(missing, has);
    if (quantity > 0) takes.push({ batchId, quantity });
    missing -= quantity;
  }
  return takes;
}

/** A line on a letter as its cost needs it. */
export interface CostedStamps {
  quantity: number;
  /** Face value of one. */
  value: string;
  /** Those from a purchase, at what one cost in the base currency; null where that has no rate into it. The
   *  rest of `quantity` were not bought on one. */
  bought: readonly { quantity: number; unitCostBase: number | null }[];
}

/** What stamps cost, in two parts, since the face value is in the stamps' currency. */
export interface StampsCost {
  /** Face value of those without a purchase, in cents of the stamps' currency. */
  faceCents: number;
  /** Cost of those from purchases, base currency, whole cents. */
  boughtBaseCents: number;
  /** From purchases. */
  boughtStamps: number;
  /** From a purchase with no rate into the base currency: their cost is left out, never zero. */
  unratedStamps: number;
}

export function stampsCost(lines: readonly CostedStamps[]): StampsCost {
  let faceCents = 0;
  let bought = 0;
  let boughtStamps = 0;
  let unratedStamps = 0;
  for (const line of lines) {
    let free = line.quantity;
    for (const { quantity, unitCostBase } of line.bought) {
      free -= quantity;
      boughtStamps += quantity;
      if (unitCostBase === null) unratedStamps += quantity;
      else bought += unitCostBase * quantity;
    }
    faceCents += Math.max(0, free) * toCents(line.value);
  }
  // Rounded once for the letter: three stamps of a third of a cent each are one cent, not none.
  return { faceCents, boughtBaseCents: toCents(bought), boughtStamps, unratedStamps };
}

/** A kind's stamps on hand, as they are listed: its batches oldest first, after those in none. */
export interface StampsOnHand {
  value: string;
  loose: number;
  batches: readonly { purchase: object | null; left: number; unitCostBase: number | null }[];
}

/** What `count` of those on hand cost, the oldest going first: a suggestion before it is stuck on, or all. */
export function costOfOldest({ value, loose, batches }: StampsOnHand, count: number): CostedStamps {
  let missing = count - Math.min(count, loose);
  const bought: { quantity: number; unitCostBase: number | null }[] = [];
  for (const { purchase, left, unitCostBase } of batches) {
    const quantity = Math.min(missing, left);
    missing -= quantity;
    if (purchase && quantity > 0) bought.push({ quantity, unitCostBase });
  }
  return { quantity: count, value, bought };
}

/** A cost in the base currency, 2 dp; null where a part of it cannot be said in it. `rate` is the stamps'
 *  currency's into the base one, null where there is none. */
export function stampsCostBase(cost: StampsCost, rate: number | null): string | null {
  if (cost.unratedStamps > 0 || (cost.faceCents > 0 && rate === null)) return null;
  return fromCents(cost.boughtBaseCents + Math.round(cost.faceCents * (rate ?? 0)));
}

/** *2 stamps bought without a rate into the base currency*, beside a figure that leaves them out. */
export function describeUnratedStamps(unratedStamps: number): string | null {
  if (unratedStamps === 0) return null;
  return `${unratedStamps} ${unratedStamps === 1 ? "stamp" : "stamps"} bought without a rate into the base currency`;
}
