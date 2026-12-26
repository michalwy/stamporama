import "server-only";
import { collectionDb } from "./db-handles";
import {
  isTradeSide,
  isTradeStatus,
  TRADE_STATUS_LABEL,
  type TradeSide,
  type TradeStatus,
} from "./trade-rules";
import { NotFoundError } from "./platform/not-found";

// **Who may touch a trade, and when** (#646; #638; #642). Four guards, in a module *below* every half
// of the trade domain.
//
// They were `trades.ts`'s, and `trade-lines.ts` already called them there rather than restating the
// two open statuses — one lock, asked once. The balancing engine (`trade-valuation.ts`) needs them
// too, and `trades.ts` in turn needs the engine's gate before it will let a trade leave `preparing`.
// A module below both is what keeps that from being an import cycle, exactly as `item-valuation.ts`
// sits below `holdings/copy-list.ts` and `market-values.ts` for the same reason.
//
// `trades.ts` re-exports them, so nothing that already called them there had to change.
//
// The fourth, `assertLineOwner`, was `trade-lines.ts`'s own until #642: the realisation half needs the
// identical guard and cannot ask that module for it — `trades.ts` calls realisation for the closing
// gate, and realisation reaching back into the lines would close the loop. So it came down here with
// the other three, which is what this module is for.

/** Where a trade of this collection stands, asserting that the collection is `ownerId`'s and the trade its. */
export async function assertTradeOwner(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<{ status: TradeStatus }> {
  const trade = await collectionDb(collectionId).trade.findUnique({
    where: { id: tradeId, collectionId },
    select: { status: true, collection: { select: { ownerId: true } } },
  });
  if (!trade || trade.collection.ownerId !== ownerId) {
    throw new NotFoundError("Trade not found or access denied.");
  }
  return { status: isTradeStatus(trade.status) ? trade.status : "preparing" };
}

/** Resolve the owning trade of a section, asserting ownership. Sections hang off a trade, and lines
 *  off a section, so this is the guard the line half asks. */
export async function assertSectionOwner(
  ownerId: string,
  collectionId: string,
  sectionId: string
): Promise<{ tradeId: string; status: TradeStatus }> {
  const section = await collectionDb(collectionId).tradeSection.findUnique({
    where: { id: sectionId, trade: { collectionId } },
    select: {
      tradeId: true,
      trade: { select: { status: true, collection: { select: { ownerId: true } } } },
    },
  });
  if (!section || section.trade.collection.ownerId !== ownerId) {
    throw new NotFoundError("Trade section not found or access denied.");
  }
  return {
    tradeId: section.tradeId,
    status: isTradeStatus(section.trade.status) ? section.trade.status : "preparing",
  };
}

/** What one line's guard answers: whose trade it is on, where that trade stands, and which column the
 *  line sits in — the side, because half the rules about a line are worded per side. */
export interface TradeLineOwner {
  tradeId: string;
  status: TradeStatus;
  side: TradeSide;
}

/** Resolve a line's trade, asserting ownership — the per-line twin of {@link assertSectionOwner}. */
export async function assertLineOwner(
  ownerId: string,
  collectionId: string,
  lineId: string
): Promise<TradeLineOwner> {
  const line = await collectionDb(collectionId).tradeLine.findUnique({
    where: { id: lineId, trade: { collectionId } },
    select: {
      tradeId: true,
      side: true,
      trade: {
        select: { status: true, collection: { select: { ownerId: true } } },
      },
    },
  });
  if (!line || line.trade.collection.ownerId !== ownerId) {
    throw new NotFoundError("Trade line not found or access denied.");
  }
  return {
    tradeId: line.tradeId,
    status: isTradeStatus(line.trade.status) ? line.trade.status : "preparing",
    side: isTradeSide(line.side) ? line.side : "give",
  };
}

/** Refuse to touch the contents of a trade that has been agreed: the partner holds a copy of the
 *  list (#637). Recording that reality diverged is a different act (#642). */
export function assertContentEditable(status: TradeStatus): void {
  if (status === "preparing" || status === "shared") return;
  throw new Error(
    `A ${TRADE_STATUS_LABEL[status].toLowerCase()} trade's list cannot be changed.`
  );
}
